/**
 * Arcane Family host integration: card-slot adapter for the ProjectFU wizard live preview
 * (FF10 Spira Slate skin, `.fu-wiz-preview-*` contract defined in `01-host-shell.css`).
 *
 * Pure ESM with zero DOM / Foundry runtime dependencies: every input is a plain object so
 * the adapter can be exercised directly from Node or Vitest. All dynamic text coming from
 * drafts, compendium entries and actors is escaped through `esc()` before being joined into
 * HTML — never interpolate raw values.
 *
 * Snapshot shape consumed by the host card slot:
 *   { id, kind, contentHash, mode, ...previewDoc fields }
 * Preview doc shapes come from `buildPreviewDoc()` in `module/wizard/steps.mjs`
 * (`kind: "projectfu-wizard-preview"`, `mode: "create" | "advance"`).
 */

const ADAPTER_ID = 'projectfu';
const PREVIEW_KIND = 'projectfu-wizard-preview';
const DEFAULT_NAME = '未命名英雄';
const ATTRIBUTE_ORDER = Object.freeze(['dex', 'ins', 'mig', 'wlp']);
const ATTRIBUTE_LABELS = Object.freeze({
	dex: 'DEX',
	ins: 'INS',
	mig: 'MIG',
	wlp: 'WLP',
});
const EMOTION_LABELS = Object.freeze({
	admiration: '仰慕',
	inferiority: '劣等',
	loyalty: '忠诚',
	mistrust: '猜忌',
	affection: '爱慕',
	hatred: '憎恨',
});
const BOND_AXES = Object.freeze(['admInf', 'loyMis', 'affHat']);
const EQUIPMENT_TYPE_LABELS = Object.freeze({
	weapon: '武器',
	armor: '防具',
	shield: '盾牌',
});

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

/**
 * Escape a value for safe HTML text / attribute interpolation.
 * @param {unknown} value
 * @returns {string}
 */
function esc(value) {
	if (value === null || value === undefined) return '';
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/**
 * Coerce a value to a finite integer, or return the fallback.
 * @param {unknown} value
 * @param {number} [fallback]
 * @returns {number}
 */
function toInt(value, fallback = 0) {
	if (value !== null && typeof value === 'object' && 'value' in value) return toInt(value.value, fallback);
	const num = Number(value);
	return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

/**
 * Read a Foundry-style numeric field (`{ value }` or a plain number).
 * @param {unknown} field
 * @param {number} [fallback]
 * @returns {number}
 */
function readNumber(field, fallback = 0) {
	return toInt(field, fallback);
}

/**
 * Trim a value to text.
 * @param {unknown} value
 * @returns {string}
 */
function toText(value) {
	if (value === null || value === undefined) return '';
	return String(value).trim();
}

/**
 * Read a collection (Array / Iterable / Set / Map / plain object) as an array.
 * @param {unknown} collection
 * @returns {Object[]}
 */
function toArray(collection) {
	if (!collection) return [];
	if (Array.isArray(collection)) return collection;
	if (typeof collection.values === 'function') return Array.from(collection.values());
	if (typeof collection[Symbol.iterator] === 'function') return Array.from(collection);
	if (typeof collection === 'object') return Object.values(collection);
	return [];
}

/**
 * Serialize an object deterministically (keys sorted recursively) so content hashes are
 * stable regardless of key insertion order.
 * @param {unknown} value
 * @returns {string}
 */
function stableStringify(value) {
	if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
	if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
	const keys = Object.keys(value).sort();
	return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

/**
 * Deterministic 32-bit FNV-1a hash rendered as an 8-char hex string.
 * @param {string} input
 * @returns {string}
 */
function fnv1a(input) {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Build a deterministic content hash for a preview document.
 * @param {Object} doc
 * @returns {string}
 */
function contentHashOf(doc) {
	try {
		return fnv1a(stableStringify(doc));
	} catch {
		return fnv1a(String(doc?.kind ?? '') + String(doc?.mode ?? ''));
	}
}

/**
 * Pick the first non-empty text among candidates.
 * @param {...unknown} candidates
 * @returns {string}
 */
function firstText(...candidates) {
	for (const candidate of candidates) {
		const text = toText(candidate);
		if (text) return text;
	}
	return '';
}

/**
 * Read an attribute die size from a FUActor system block.
 * @param {Object} system
 * @param {string} key
 * @returns {number}
 */
function readActorAttribute(system, key) {
	const attr = system?.attributes?.[key];
	const candidates = [attr?.current, attr?.base, attr?.value, attr];
	for (const candidate of candidates) {
		const value = readNumber(candidate, NaN);
		if (Number.isFinite(value) && value > 0) return value;
	}
	return 8;
}

/**
 * Read a numeric actor resource max / value.
 * @param {Object} system
 * @param {string} key
 * @param {string} sub
 * @returns {number}
 */
function readResource(system, key, sub) {
	return readNumber(system?.resources?.[key]?.[sub], 0);
}

// ---------------------------------------------------------------------------
// snapshot normalization
// ---------------------------------------------------------------------------

/**
 * Normalize a preview document into a complete, defensive snapshot.
 * @param {Object} doc
 * @returns {Object}
 */
function normalizeCreateDoc(doc) {
	const concept = doc?.concept && typeof doc.concept === 'object' ? doc.concept : {};
	const stats = doc?.stats && typeof doc.stats === 'object' ? doc.stats : {};
	const attributes = doc?.attributes && typeof doc.attributes === 'object' ? doc.attributes : {};

	const classes = toArray(doc?.classes)
		.filter((entry) => entry && typeof entry === 'object')
		.map((entry) => ({
			name: toText(entry.name),
			level: toInt(entry.level, 0),
			sourceLabel: toText(entry.sourceLabel),
		}));

	const skills = toArray(doc?.skills)
		.filter((entry) => entry && typeof entry === 'object')
		.map((entry) => ({
			name: toText(entry.name),
			level: toInt(entry.level, 0),
			className: toText(entry.className),
		}));

	const spells = toArray(doc?.spells)
		.filter((entry) => entry && typeof entry === 'object')
		.map((entry) => ({
			name: toText(entry.name),
			className: toText(entry.className),
		}));

	const equipment = toArray(doc?.equipment)
		.filter((entry) => entry && typeof entry === 'object')
		.map((entry) => ({
			name: toText(entry.name),
			type: toText(entry.type),
			cost: toInt(entry.cost, 0),
		}));

	const bonds = toArray(doc?.bonds)
		.filter((entry) => entry && typeof entry === 'object')
		.map((entry) => ({
			name: toText(entry.name),
			emotions: toArray(entry.emotions)
				.map((emotion) => toText(emotion))
				.filter(Boolean),
		}));

	const hpMax = toInt(stats.hpMax, 0);
	const mpMax = toInt(stats.mpMax, 0);
	const level = toInt(doc?.level, 0);

	return {
		kind: PREVIEW_KIND,
		mode: 'create',
		concept: {
			name: toText(concept.name),
			pronouns: toText(concept.pronouns),
			identity: toText(concept.identity),
			theme: toText(concept.theme),
			origin: toText(concept.origin),
		},
		level,
		attributes: {
			dex: toInt(attributes.dex, 0),
			ins: toInt(attributes.ins, 0),
			mig: toInt(attributes.mig, 0),
			wlp: toInt(attributes.wlp, 0),
		},
		stats: {
			hpMax,
			crisis: toInt(stats.crisis, Math.floor(hpMax / 2)),
			mpMax,
			ipMax: toInt(stats.ipMax, 0),
			def: toInt(stats.def, 0),
			mdef: toInt(stats.mdef, 0),
			init: toInt(stats.init, 0),
			spentZenit: toInt(stats.spentZenit, 0),
			remainingBudget: toInt(stats.remainingBudget, 0),
			startingRoll: stats.startingRoll === null || stats.startingRoll === undefined ? null : toInt(stats.startingRoll, 0),
			totalZenit: toInt(stats.totalZenit, 0),
		},
		benefits: doc?.benefits && typeof doc.benefits === 'object' ? doc.benefits : {},
		classes,
		skills,
		spells,
		equipment,
		bonds,
	};
}

/**
 * Normalize an advancement preview document.
 * @param {Object} doc
 * @returns {Object}
 */
function normalizeAdvanceDoc(doc) {
	const fromLevel = toInt(doc?.fromLevel, 1);
	const toLevel = toInt(doc?.toLevel, fromLevel + 1);

	const targetClass = doc?.targetClass && typeof doc.targetClass === 'object'
		? {
				name: toText(doc.targetClass.name),
				fromLevel: toInt(doc.targetClass.fromLevel, 0),
				toLevel: toInt(doc.targetClass.toLevel, 1),
				mastered: Boolean(doc.targetClass.mastered) || toInt(doc.targetClass.toLevel, 0) >= 10,
				isNew: Boolean(doc.targetClass.isNew),
			}
		: null;

	const targetSkill = doc?.targetSkill && typeof doc.targetSkill === 'object'
		? {
				name: toText(doc.targetSkill.name),
				fromLevel: toInt(doc.targetSkill.fromLevel, 0),
				toLevel: toInt(doc.targetSkill.toLevel, 1),
				isNew: Boolean(doc.targetSkill.isNew),
			}
		: null;

	const newSpell = doc?.newSpell && typeof doc.newSpell === 'object' ? { name: toText(doc.newSpell.name) } : null;

	const heroicSkill = doc?.heroicSkill && typeof doc.heroicSkill === 'object'
		? { name: toText(doc.heroicSkill.name), sourceLabel: toText(doc.heroicSkill.sourceLabel) }
		: null;

	const attributeUpgrade = doc?.attributeUpgrade && typeof doc.attributeUpgrade === 'object'
		? {
				key: toText(doc.attributeUpgrade.key),
				label: toText(doc.attributeUpgrade.label),
				fromDie: toInt(doc.attributeUpgrade.fromDie, 0),
				toDie: toInt(doc.attributeUpgrade.toDie, 0),
			}
		: null;

	return {
		kind: PREVIEW_KIND,
		mode: 'advance',
		actorName: toText(doc?.actorName),
		fromLevel,
		toLevel,
		hpBefore: toInt(doc?.hpBefore, 0),
		hpAfter: toInt(doc?.hpAfter, 0),
		mpBefore: toInt(doc?.mpBefore, 0),
		mpAfter: toInt(doc?.mpAfter, 0),
		expBefore: toInt(doc?.expBefore, 0),
		expAfter: toInt(doc?.expAfter, 0),
		spendExp: Boolean(doc?.spendExp),
		targetClass,
		targetSkill,
		newSpell,
		heroicSkill,
		attributeUpgrade,
	};
}

/**
 * Convert a plain `FUActor` document into a create-mode preview snapshot (fallback path).
 * Never throws: every field is defensively read.
 * @param {Object} actor
 * @returns {Object}
 */
function snapshotFromActor(actor) {
	const system = actor?.system && typeof actor.system === 'object' ? actor.system : {};
	const items = toArray(actor?.items);
	const attributes = {};
	for (const key of ATTRIBUTE_ORDER) attributes[key] = readActorAttribute(system, key);

	const stats = {
		hpMax: readResource(system, 'hp', 'max'),
		crisis: Math.floor(readResource(system, 'hp', 'max') / 2),
		mpMax: readResource(system, 'mp', 'max'),
		ipMax: readResource(system, 'ip', 'max') || 6,
		def: readNumber(system?.attributes?.def?.value ?? system?.stats?.def?.value ?? system?.stats?.def, 0),
		mdef: readNumber(system?.attributes?.mdef?.value ?? system?.stats?.mdef?.value ?? system?.stats?.mdef, 0),
		init: readNumber(system?.attributes?.init?.value ?? system?.stats?.init?.value ?? system?.stats?.init, 0),
		spentZenit: 0,
		remainingBudget: 0,
		startingRoll: null,
		totalZenit: Math.max(0, readNumber(system?.resources?.zenit?.value, 0)),
	};

	const classes = [];
	const skills = [];
	const spells = [];
	const equipment = [];

	for (const item of items) {
		if (!item || typeof item !== 'object') continue;
		const itemSystem = item.system && typeof item.system === 'object' ? item.system : {};
		const type = toText(item.type ?? itemSystem.type);
		const name = toText(item.name);
		if (!name) continue;

		if (type === 'class') {
			classes.push({
				name,
				level: readNumber(itemSystem.level, 0),
				sourceLabel: firstText(itemSystem.sourceLabel, itemSystem.source, ''),
			});
		} else if (type === 'skill') {
			skills.push({
				name,
				level: readNumber(itemSystem.level, 0),
				className: firstText(itemSystem.class?.value, itemSystem.class, ''),
			});
		} else if (type === 'spell') {
			spells.push({ name, className: firstText(itemSystem.class?.value, itemSystem.class, '') });
		} else if (type === 'weapon' || type === 'armor' || type === 'shield') {
			equipment.push({ name, type, cost: readNumber(itemSystem.cost, 0) });
		}
	}

	const level = readNumber(system?.level, 0) || classes.reduce((sum, entry) => sum + entry.level, 0) || 1;

	const bonds = [];
	for (const bond of toArray(system?.bonds)) {
		if (!bond || typeof bond !== 'object') continue;
		const name = toText(bond.name ?? bond.label);
		if (!name) continue;
		bonds.push({ name, emotions: BOND_AXES.map((axis) => toText(bond[axis])).filter(Boolean) });
	}

	return normalizeCreateDoc({
		kind: PREVIEW_KIND,
		mode: 'create',
		concept: {
			name: toText(actor?.name),
			pronouns: '',
			identity: firstText(system?.concept?.identity, ''),
			theme: firstText(system?.concept?.theme, ''),
			origin: firstText(system?.concept?.origin, ''),
		},
		level,
		attributes,
		stats,
		classes,
		skills,
		spells,
		equipment,
		bonds,
	});
}

/**
 * Normalize any incoming document into a preview snapshot.
 * @param {Object} doc
 * @returns {Object}
 */
function normalizeSnapshot(doc) {
	if (doc && typeof doc === 'object' && doc.kind === PREVIEW_KIND) {
		return doc.mode === 'advance' ? normalizeAdvanceDoc(doc) : normalizeCreateDoc(doc);
	}
	if (doc && typeof doc === 'object') return snapshotFromActor(doc);
	return normalizeCreateDoc({});
}

// ---------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------

/**
 * Render one clumped resource bar row.
 * @param {Object} options
 * @returns {string}
 */
function renderBarRow({ modifier, label, value, fillPercent }) {
	const width = Math.max(0, Math.min(100, fillPercent));
	return (
		`<div class="fu-wiz-bar-row ${modifier}">` +
		`<span class="fu-wiz-bar-label">${esc(label)}</span>` +
		`<span class="fu-wiz-bar-value">${esc(value)}</span>` +
		`<span class="fu-wiz-bar-track" role="progressbar" aria-hidden="true">` +
		`<span class="fu-wiz-bar-fill ${modifier}" style="width:${width}%"></span>` +
		`</span>` +
		`</div>`
	);
}

/**
 * Render a stat cell for the 4-attribute grid / derived stats.
 * @param {string} label
 * @param {string} value
 * @returns {string}
 */
function renderStatCell(label, value) {
	return (
		`<div class="fu-wiz-stat-cell">` +
		`<span class="fu-wiz-stat-label">${esc(label)}</span>` +
		`<strong class="fu-wiz-stat-value">${esc(value)}</strong>` +
		`</div>`
	);
}

/**
 * Render the preview banner.
 * @param {Object} options
 * @returns {string}
 */
function renderBanner({ name, lvLabel, identity, theme, origin }) {
	const meta = [identity, theme, origin]
		.filter((part) => toText(part))
		.map((part) => esc(part))
		.join(' · ');
	return (
		`<div class="fu-wiz-preview-banner">` +
		`<h3 class="fu-wiz-preview-name">${esc(name)}</h3>` +
		`<span class="fu-wiz-preview-lv">${esc(lvLabel)}</span>` +
		(meta ? `<div class="fu-wiz-preview-identity">${meta}</div>` : '') +
		`</div>`
	);
}

/**
 * Render a preview section with a title and list content.
 * @param {string} title
 * @param {string} content
 * @returns {string}
 */
function renderSection(title, content) {
	if (!content) return '';
	return `<section class="fu-wiz-preview-section"><h4 class="fu-wiz-preview-section-title">${esc(title)}</h4>${content}</section>`;
}

/**
 * Render a list of `li` items, or empty string when there are none.
 * @param {string[]} items
 * @returns {string}
 */
function renderList(items) {
	const clean = items.filter((item) => typeof item === 'string' && item.length > 0);
	if (!clean.length) return '';
	return `<ul class="fu-wiz-preview-list">${clean.map((item) => `<li>${item}</li>`).join('')}</ul>`;
}

/**
 * Render a badge element.
 * @param {string} text
 * @param {string} [modifier]
 * @returns {string}
 */
function renderBadge(text, modifier) {
	const cls = modifier ? `fu-wiz-badge ${modifier}` : 'fu-wiz-badge';
	return `<span class="${cls}">${esc(text)}</span>`;
}

/**
 * Render the shared banner + bars + grid block for create mode.
 * @param {Object} snap
 * @returns {string}
 */
function renderCreateHero(snap) {
	const name = firstText(snap.concept.name, DEFAULT_NAME);
	const identity = firstText(snap.concept.identity, '');
	const theme = firstText(snap.concept.theme, '');
	const origin = firstText(snap.concept.origin, '');
	const stats = snap.stats;

	const hpMax = Math.max(0, toInt(stats.hpMax, 0));
	const mpMax = Math.max(0, toInt(stats.mpMax, 0));
	const ipMax = Math.max(0, toInt(stats.ipMax, 0));

	const banner = renderBanner({
		name,
		lvLabel: `LV ${toInt(snap.level, 0)}`,
		identity,
		theme,
		origin,
	});

	const bars =
		`<div class="fu-wiz-preview-bars">` +
		renderBarRow({
			modifier: 'is-hp',
			label: `HP · 危机 ${toInt(stats.crisis, Math.floor(hpMax / 2))}`,
			value: `${hpMax}`,
			fillPercent: hpMax > 0 ? 100 : 0,
		}) +
		renderBarRow({ modifier: 'is-mp', label: 'MP', value: `${mpMax}`, fillPercent: mpMax > 0 ? 100 : 0 }) +
		renderBarRow({ modifier: 'is-ip', label: 'IP', value: `${ipMax}`, fillPercent: ipMax > 0 ? 100 : 0 }) +
		`</div>`;

	const cells = [];
	for (const key of ATTRIBUTE_ORDER) {
		const die = toInt(snap.attributes[key], 0);
		cells.push(renderStatCell(ATTRIBUTE_LABELS[key], die > 0 ? `d${die}` : '—'));
	}
	cells.push(renderStatCell('DEF', `${toInt(stats.def, 0)}`));
	cells.push(renderStatCell('M.DEF', `${toInt(stats.mdef, 0)}`));
	cells.push(renderStatCell('先攻', `${toInt(stats.init, 0)}`));

	const grid = `<div class="fu-wiz-preview-grid">${cells.join('')}</div>`;

	return `${banner}${bars}${grid}`;
}

/**
 * Render the "职业与装备" body sections for create mode.
 * @param {Object} snap
 * @returns {string}
 */
function renderCreateBuild(snap) {
	const stats = snap.stats;
	const sections = [];

	const classItems = (snap.classes ?? []).map((entry) => {
		const name = firstText(entry.name, '—');
		const level = toInt(entry.level, 0);
		let out = `${esc(name)} Lv.${esc(level)}`;
		if (entry.sourceLabel) out += ` ${renderBadge(entry.sourceLabel, 'is-source')}`;
		return out;
	});
	const classSection = renderSection('职业', renderList(classItems));

	const skillItems = (snap.skills ?? []).map((entry) => {
		const level = toInt(entry.level, 0);
		const owner = entry.className ? ` ${renderBadge(entry.className, 'is-class')}` : '';
		return `${esc(firstText(entry.name, '—'))} <span class="fu-wiz-preview-skill-level">SL ${esc(level)}</span>${owner}`;
	});
	const spellItems = (snap.spells ?? []).map((entry) => {
		const owner = entry.className ? ` ${renderBadge(entry.className, 'is-class')}` : '';
		return `${esc(firstText(entry.name, '—'))}${owner}`;
	});
	const skillSpellItems = [...skillItems, ...spellItems];
	const skillSection = renderSection('技能与法术', renderList(skillSpellItems));

	const equipItems = (snap.equipment ?? []).map((entry) => {
		const cost = toInt(entry.cost, 0);
		const costText = cost > 0 ? ` <span class="fu-wiz-preview-cost">${esc(cost)} Z</span>` : '';
		const typeBadge = entry.type ? ` ${renderBadge(EQUIPMENT_TYPE_LABELS[entry.type] ?? entry.type, 'is-equip')}` : '';
		return `${esc(firstText(entry.name, '—'))}${typeBadge}${costText}`;
	});
	const equipSection = renderSection('装备', renderList(equipItems));

	const spentZenit = toInt(stats.spentZenit, 0);
	const remainingBudget = toInt(stats.remainingBudget, 0);
	const totalZenit = toInt(stats.totalZenit, 0);
	const zenitLine =
		`<div class="fu-wiz-preview-wallet">` +
		`<span class="fu-wiz-preview-wallet-item">已花 <strong>${esc(spentZenit)}</strong> Z</span>` +
		`<span class="fu-wiz-preview-wallet-item">预算余 <strong>${esc(remainingBudget)}</strong> Z</span>` +
		`<span class="fu-wiz-preview-wallet-item">起始合计 <strong>${esc(totalZenit)}</strong> Z</span>` +
		`</div>`;

	const bondItems = (snap.bonds ?? []).map((bond) => {
		const emotions = (bond.emotions ?? [])
			.map((emotion) => EMOTION_LABELS[toText(emotion).toLowerCase()] ?? toText(emotion))
			.filter(Boolean)
			.map((label) => renderBadge(label, 'is-bond'))
			.join(' ');
		return `${esc(firstText(bond.name, '—'))}${emotions ? ` ${emotions}` : ''}`;
	});
	const bondSection = renderSection('羁绊', renderList(bondItems));

	sections.push(classSection, skillSection, `${equipSection}${zenitLine}`, bondSection);
	return sections.join('');
}

/**
 * Render the create-mode tabs.
 * @param {string} tabId
 * @param {Object} snap
 * @returns {string}
 */
function renderCreateHtml(tabId, snap) {
	const hero = renderCreateHero(snap);
	const isBuild = tabId === 'build';
	if (isBuild) {
		return `<div class="fu-wiz-preview">${hero}${renderCreateBuild(snap)}</div>`;
	}
	return `<div class="fu-wiz-preview">${hero}</div>`;
}

/**
 * Render one advancement diff row.
 * @param {Object} options
 * @returns {string}
 */
function renderDiffRow({ modifier, label, detail, delta, deltaSign, deltaClass }) {
	const sign = deltaSign === '+' ? '+' : deltaSign === '-' ? '-' : '';
	const classes = ['fu-wiz-diff-row', modifier].filter(Boolean).join(' ');
	const deltaClasses = ['fu-wiz-diff-delta', deltaClass].filter(Boolean).join(' ');
	const deltaAttrs = sign ? ` data-sign="${esc(sign)}"` : '';
	return (
		`<div class="${classes}">` +
		`<span class="fu-wiz-diff-main"><span class="fu-wiz-diff-label">${esc(label)}</span> <span class="fu-wiz-diff-detail">${detail}</span></span>` +
		`<span class="${deltaClasses}"${deltaAttrs}>${esc(delta)}</span>` +
		`</div>`
	);
}

/**
 * Format a signed delta text from before/after numbers.
 * @param {number} before
 * @param {number} after
 * @returns {{ delta: number, sign: '+'|'-'|'', text: string }}
 */
function signedDelta(before, after) {
	const delta = toInt(after, 0) - toInt(before, 0);
	if (delta === 0) return { delta, sign: '', text: '±0' };
	if (delta > 0) return { delta, sign: '+', text: `+${delta}` };
	return { delta, sign: '-', text: `${delta}` };
}

/**
 * Render the advance-mode diff body.
 * @param {Object} snap
 * @returns {string}
 */
function renderAdvanceHtml(snap) {
	const name = firstText(snap.actorName, DEFAULT_NAME);
	const banner = renderBanner({
		name,
		lvLabel: `LV ${toInt(snap.fromLevel, 0)} → LV ${toInt(snap.toLevel, 0)}`,
	});

	const rows = [];

	const hp = signedDelta(snap.hpBefore, snap.hpAfter);
	rows.push(
		renderDiffRow({
			modifier: hp.sign === '+' ? 'is-up' : hp.sign === '-' ? 'is-spend' : '',
			label: 'HP 最大值',
			detail: `${esc(toInt(snap.hpBefore, 0))} → ${esc(toInt(snap.hpAfter, 0))}`,
			delta: hp.text,
			deltaSign: hp.sign,
			deltaClass: hp.sign === '+' ? 'is-positive' : hp.sign === '-' ? 'is-negative' : '',
		}),
	);

	const mp = signedDelta(snap.mpBefore, snap.mpAfter);
	rows.push(
		renderDiffRow({
			modifier: mp.sign === '+' ? 'is-up' : mp.sign === '-' ? 'is-spend' : '',
			label: 'MP 最大值',
			detail: `${esc(toInt(snap.mpBefore, 0))} → ${esc(toInt(snap.mpAfter, 0))}`,
			delta: mp.text,
			deltaSign: mp.sign,
			deltaClass: mp.sign === '+' ? 'is-positive' : mp.sign === '-' ? 'is-negative' : '',
		}),
	);

	const exp = signedDelta(snap.expBefore, snap.expAfter);
	rows.push(
		renderDiffRow({
			modifier: 'is-exp',
			label: '经验值 EXP',
			detail: `${esc(toInt(snap.expBefore, 0))} → ${esc(toInt(snap.expAfter, 0))}`,
			delta: exp.sign === '-' ? `${exp.delta}` : exp.text,
			deltaSign: exp.sign,
			deltaClass: 'is-deduct is-exp',
		}),
	);

	if (snap.targetClass) {
		const cls = snap.targetClass;
		const mastered = Boolean(cls.mastered) || toInt(cls.toLevel, 0) >= 10;
		const detail =
			`<span class="fu-wiz-diff-target">${esc(firstText(cls.name, '—'))}</span>` +
			` <span class="fu-wiz-diff-levels">Lv.${esc(toInt(cls.fromLevel, 0))} → Lv.${esc(toInt(cls.toLevel, 0))}</span>` +
			(cls.isNew ? ` ${renderBadge('新职业', 'is-class')}` : '') +
			(mastered ? ` ${renderBadge('★ 精通', 'is-class')}` : '');
		rows.push(
			renderDiffRow({
				modifier: 'is-gain',
				label: '职业',
				detail,
				delta: `+${Math.max(0, toInt(cls.toLevel, 0) - toInt(cls.fromLevel, 0))}`,
				deltaSign: '+',
				deltaClass: 'is-positive',
			}),
		);
	}

	if (snap.targetSkill) {
		const skill = snap.targetSkill;
		const detail =
			`<span class="fu-wiz-diff-target">${esc(firstText(skill.name, '—'))}</span>` +
			` <span class="fu-wiz-diff-levels">SL ${esc(toInt(skill.fromLevel, 0))} → ${esc(toInt(skill.toLevel, 0))}</span>` +
			(skill.isNew ? ` ${renderBadge('新技能', 'is-skill')}` : '');
		rows.push(
			renderDiffRow({
				modifier: 'is-gain',
				label: '技能',
				detail,
				delta: `+${Math.max(0, toInt(skill.toLevel, 0) - toInt(skill.fromLevel, 0))}`,
				deltaSign: '+',
				deltaClass: 'is-positive',
			}),
		);
	}

	if (snap.newSpell) {
		rows.push(
			renderDiffRow({
				modifier: 'is-gain',
				label: '法术',
				detail: `<span class="fu-wiz-diff-target">${esc(firstText(snap.newSpell.name, '—'))}</span> ${renderBadge('新法术', 'is-skill')}`,
				delta: '+1',
				deltaSign: '+',
				deltaClass: 'is-positive',
			}),
		);
	}

	if (snap.heroicSkill) {
		const heroic = snap.heroicSkill;
		const detail =
			`<span class="fu-wiz-diff-target">${esc(firstText(heroic.name, '—'))}</span>` +
			(heroic.sourceLabel ? ` ${renderBadge(heroic.sourceLabel, 'is-source')}` : '');
		rows.push(
			renderDiffRow({
				modifier: 'is-gain',
				label: '里程碑 · 英雄技能',
				detail,
				delta: '★',
				deltaSign: '',
				deltaClass: '',
			}),
		);
	}

	if (snap.attributeUpgrade) {
		const upgrade = snap.attributeUpgrade;
		const label = firstText(upgrade.label, ATTRIBUTE_LABELS[upgrade.key] ?? upgrade.key, '属性');
		const fromDie = toInt(upgrade.fromDie, 0);
		const toDie = toInt(upgrade.toDie, 0);
		rows.push(
			renderDiffRow({
				modifier: 'is-gain',
				label: `里程碑 · ${label}`,
				detail: `<span class="fu-wiz-diff-levels">d${esc(fromDie)} → d${esc(toDie)}</span>`,
				delta: toDie > fromDie ? `+${toDie - fromDie}` : '±0',
				deltaSign: toDie > fromDie ? '+' : '',
				deltaClass: toDie > fromDie ? 'is-positive' : '',
			}),
		);
	}

	return (
		`<div class="fu-wiz-preview fu-wiz-preview--advance">` +
		banner +
		`<div class="fu-wiz-diff"><h4 class="fu-wiz-diff-title">升级对比</h4>${rows.join('')}</div>` +
		`</div>`
	);
}

// ---------------------------------------------------------------------------
// adapter
// ---------------------------------------------------------------------------

/**
 * Create the ProjectFU card-slot adapter for `validateCardAdapter("projectfu", adapter)`.
 *
 * @returns {{
 *   id: string,
 *   card: {
 *     snapshot: (doc: Object, opts?: Object) => Object,
 *     tabs: (snap: Object, opts?: Object) => Array<{ id: string, label: string }>,
 *     headerBadges: (snap: Object) => Array<{ label: string }>,
 *     headerSub: (snap: Object) => string,
 *     html: (tabId: string, snap: Object, opts?: Object) => string,
 *   },
 * }}
 */
export function createProjectFuCardAdapter() {
	return {
		id: ADAPTER_ID,
		card: {
			/**
			 * Normalize a preview doc (or FUActor fallback) into a stable snapshot.
			 * @param {Object} doc
			 * @param {Object} [opts]
			 * @returns {Object}
			 */
			snapshot(doc, opts) {
				const normalized = normalizeSnapshot(doc);
				return {
					id: ADAPTER_ID,
					kind: PREVIEW_KIND,
					contentHash: contentHashOf(normalized),
					...normalized,
				};
			},

			/**
			 * Tab list for the preview card. Create mode exposes at most two tabs.
			 * @param {Object} snap
			 * @param {Object} [opts]
			 * @returns {Array<{ id: string, label: string }>}
			 */
			tabs(snap, opts) {
				if (snap?.mode === 'advance') return [{ id: 'diff', label: '升级对比' }];
				return [
					{ id: 'overview', label: '概览' },
					{ id: 'build', label: '职业与装备' },
				];
			},

			/**
			 * Header badges for the preview card.
			 * @param {Object} snap
			 * @returns {Array<{ label: string }>}
			 */
			headerBadges(snap) {
				if (snap?.mode === 'advance') {
					return [{ label: `LV ${toInt(snap.fromLevel, 0)} → ${toInt(snap.toLevel, 0)}` }];
				}
				const stats = snap?.stats ?? {};
				return [
					{ label: `LV ${toInt(snap?.level, 0)}` },
					{ label: `HP ${toInt(stats.hpMax, 0)}` },
					{ label: `MP ${toInt(stats.mpMax, 0)}` },
				];
			},

			/**
			 * Concise header subtitle: character name + remaining Zenit.
			 * @param {Object} snap
			 * @returns {string}
			 */
			headerSub(snap) {
				if (snap?.mode === 'advance') {
					return firstText(snap.actorName, DEFAULT_NAME);
				}
				const name = firstText(snap?.concept?.name, DEFAULT_NAME);
				const zenit = toInt(snap?.stats?.totalZenit, 0);
				return `${name} · 余 ${zenit} 泽尼特`;
			},

			/**
			 * Render the tab body HTML (already escaped).
			 * @param {string} tabId
			 * @param {Object} snap
			 * @param {Object} [opts]
			 * @returns {string}
			 */
			html(tabId, snap, opts) {
				const safeSnap = snap && typeof snap === 'object' ? snap : {};
				if (safeSnap.mode === 'advance') return renderAdvanceHtml(safeSnap);
				return renderCreateHtml(tabId, safeSnap);
			},
		},
	};
}

/**
 * Register the ProjectFU card-slot adapter on the Arcane Family host bus.
 * @param {Object} bus
 * @returns {boolean} true when the adapter was registered, false when the bus is incompatible.
 */
export function registerProjectFuCardAdapter(bus) {
	if (!bus || typeof bus.registerCardAdapter !== 'function') {
		return false;
	}
	bus.registerCardAdapter(ADAPTER_ID, createProjectFuCardAdapter());
	return true;
}
