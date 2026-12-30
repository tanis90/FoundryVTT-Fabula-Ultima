/**
 * Arcane Family host integration: card-slot adapter for the ProjectFU wizard live preview
 * (FF10 Spira Slate & Pearl + 16-bit pixel skin, `.fu-wiz-preview*` contract shared with
 * `styles/css/spira-slate/01-host-shell.css`).
 *
 * Pure ESM with zero DOM / Foundry runtime dependencies: every input is a plain object so
 * the adapter can be exercised directly from Node or Vitest. All dynamic text coming from
 * drafts, compendium entries and actors is escaped through `esc()` before being joined into
 * HTML — never interpolate raw values. Images never use inline JS handlers (`onerror`, etc.)
 * so they stay compatible with strict host CSP; every `src` is escaped via `esc()` and falls
 * back to a verified local pixel icon under `systems/projectfu/styles/static/`.
 *
 * Snapshot shape consumed by the host card slot:
 *   { id, kind, contentHash, mode, ...previewDoc fields }
 * Preview doc shapes come from `buildPreviewDoc()` in `module/wizard/steps.mjs`
 * (`kind: "projectfu-wizard-preview"`, `mode: "create" | "advance"`).
 */

import { formatBilingualClassName, formatBilingualItemName, formatBilingualName } from '../helpers/display-names.mjs';

const ADAPTER_ID = 'projectfu';
const PREVIEW_KIND = 'projectfu-wizard-preview';
const DEFAULT_NAME = '未命名英雄';

const STATIC_ROOT = 'systems/projectfu/styles/static';

/** Verified local pixel icons served by Foundry / ArcaneMap from the system static folder. */
const ICONS = Object.freeze({
	hp: `${STATIC_ROOT}/icons/resources/hp.png`,
	mp: `${STATIC_ROOT}/icons/resources/mp.png`,
	ip: `${STATIC_ROOT}/icons/resources/ip.png`,
	fp: `${STATIC_ROOT}/icons/resources/fp.png`,
	zenit: `${STATIC_ROOT}/icons/resources/zenit.png`,
	xp: `${STATIC_ROOT}/icons/resources/xp.png`,
	def: `${STATIC_ROOT}/compendium/armor/bronze-shield.png`,
	mdef: `${STATIC_ROOT}/compendium/armor/runic-shield.png`,
	init: `${STATIC_ROOT}/statuses/Accelerated.webp`,
	attribute: Object.freeze({
		dex: `${STATIC_ROOT}/icons/attributes/dex.png`,
		ins: `${STATIC_ROOT}/icons/attributes/ins.png`,
		mig: `${STATIC_ROOT}/icons/attributes/mig.png`,
		wlp: `${STATIC_ROOT}/icons/attributes/wlp.png`,
	}),
	class: `${STATIC_ROOT}/icons/checks/check_attribute.png`,
	armor: `${STATIC_ROOT}/compendium/armor/no-armor.png`,
	shield: `${STATIC_ROOT}/compendium/armor/bronze-shield.png`,
	weapon: `${STATIC_ROOT}/icons/actions/action_attack.png`,
	skill: `${STATIC_ROOT}/icons/actions/action_skill.png`,
	spell: `${STATIC_ROOT}/icons/actions/action_spell.png`,
	heroic: `${STATIC_ROOT}/icons/resources/levelup.png`,
	arcanum: `${STATIC_ROOT}/compendium/classes/arcanist/arcanum_v2.png`,
});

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
const GADGET_TRACKS = Object.freeze([
	Object.freeze({ key: 'alchemy', label: '炼金', icon: `${STATIC_ROOT}/compendium/classes/tinkerer/gadget/alchemy.png` }),
	Object.freeze({ key: 'infusion', label: '灌注', icon: `${STATIC_ROOT}/compendium/classes/tinkerer/gadget/infusion-basic.png` }),
	Object.freeze({ key: 'magitech', label: '魔科技', icon: `${STATIC_ROOT}/compendium/classes/tinkerer/gadget/magitech.png` }),
]);
const SLOT_SPECS = Object.freeze([
	Object.freeze({ key: 'mainHand', label: '主手', emptyText: '空', emptyIcon: ICONS.weapon, fallbackIcon: ICONS.weapon }),
	Object.freeze({ key: 'offHand', label: '副手', emptyText: '空', emptyIcon: ICONS.shield, fallbackIcon: ICONS.weapon }),
	Object.freeze({ key: 'armor', label: '防具', emptyText: '无甲', emptyIcon: ICONS.armor, fallbackIcon: ICONS.armor }),
]);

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
 * Whether a value is a non-array plain-ish object.
 * @param {unknown} value
 * @returns {boolean}
 */
function isRecord(value) {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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
 * @returns {any[]}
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
 * Build a deterministic content hash for a normalized preview document.
 * Every normalized field (portraits, icons, slots, arcana, gadgets, magisphere spells,
 * DEF/M.DEF, gains, identity/theme changes, etc.) participates in this hash so the host
 * preview refreshes whenever any visual or numeric input changes.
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
 * Sanitize an icon URL/path for `<img src>`: trims whitespace and rejects script schemes.
 * Output is still escaped with `esc()` at interpolation time.
 * @param {unknown} value
 * @returns {string}
 */
function safeIconUrl(value) {
	const text = toText(value);
	if (!text) return '';
	if (/^(?:javascript|vbscript)\s*:/i.test(text)) return '';
	return text;
}

/**
 * Resolve an icon path or fall back to a verified local pixel icon.
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
function iconOr(value, fallback) {
	return safeIconUrl(value) || toText(fallback);
}

/**
 * Category fallback icon for equipment items.
 * @param {string} type
 * @returns {string}
 */
function equipmentFallbackIcon(type) {
	if (type === 'armor') return ICONS.armor;
	if (type === 'shield') return ICONS.shield;
	return ICONS.weapon;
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

/**
 * Normalize a `{ name, icon }` slot entry, returning `null` when unoccupied.
 * @param {unknown} value
 * @param {string} fallbackIcon
 * @returns {{ name: string, icon: string } | null}
 */
function normalizeSlot(value, fallbackIcon) {
	if (!isRecord(value)) return null;
	const name = toText(value.name);
	if (!name) return null;
	return { name, icon: iconOr(value.icon, fallbackIcon) };
}

/**
 * Normalize a `{ before, after }` change entry (identity / theme).
 * @param {unknown} value
 * @returns {{ before: string, after: string } | null}
 */
function normalizeChange(value) {
	if (!isRecord(value)) return null;
	const before = toText(value.before);
	const after = toText(value.after);
	if (!before && !after) return null;
	return { before, after };
}

// ---------------------------------------------------------------------------
// snapshot normalization
// ---------------------------------------------------------------------------

/**
 * Normalize a create-mode preview document into a complete, defensive snapshot.
 * @param {Object} doc
 * @returns {Object}
 */
function normalizeCreateDoc(doc) {
	const concept = isRecord(doc?.concept) ? doc.concept : {};
	const stats = isRecord(doc?.stats) ? doc.stats : {};
	const attributes = isRecord(doc?.attributes) ? doc.attributes : {};

	const classes = toArray(doc?.classes)
		.filter((entry) => isRecord(entry))
		.map((entry) => ({
			name: toText(entry.name),
			level: toInt(entry.level, 0),
			sourceLabel: toText(entry.sourceLabel),
			icon: iconOr(entry.icon, ICONS.class),
		}));

	const skills = toArray(doc?.skills)
		.filter((entry) => isRecord(entry))
		.map((entry) => ({
			name: toText(entry.name),
			level: toInt(entry.level, 0),
			className: toText(entry.className),
			icon: iconOr(entry.icon, ICONS.skill),
		}));

	const spells = toArray(doc?.spells)
		.filter((entry) => isRecord(entry))
		.map((entry) => ({
			name: toText(entry.name),
			className: toText(entry.className),
			icon: iconOr(entry.icon, ICONS.spell),
			mpCost: toInt(entry.mpCost, 0),
		}));

	const arcana = (() => {
		if (!isRecord(doc?.arcana)) return null;
		const name = toText(doc.arcana.name);
		const rawIcon = safeIconUrl(doc.arcana.icon);
		if (!name && !rawIcon) return null;
		return { name, icon: iconOr(rawIcon, ICONS.arcanum) };
	})();

	const gadgets = isRecord(doc?.gadgets)
		? {
				alchemy: toInt(doc.gadgets.alchemy, 0),
				infusion: toInt(doc.gadgets.infusion, 0),
				magitech: toInt(doc.gadgets.magitech, 0),
			}
		: null;

	const magisphereSpells = toArray(doc?.magisphereSpells)
		.filter((entry) => isRecord(entry) || toText(entry))
		.map((entry) => (isRecord(entry) ? { name: toText(entry.name), icon: iconOr(entry.icon, ICONS.spell) } : { name: toText(entry), icon: ICONS.spell }))
		.filter((entry) => entry.name);

	const equipment = toArray(doc?.equipment)
		.filter((entry) => isRecord(entry))
		.map((entry) => {
			const type = toText(entry.type);
			return {
				name: toText(entry.name),
				type,
				cost: toInt(entry.cost, 0),
				icon: iconOr(entry.icon, equipmentFallbackIcon(type)),
			};
		});

	const rawSlots = isRecord(doc?.equippedSlots) ? doc.equippedSlots : {};
	const equippedSlots = {
		mainHand: normalizeSlot(rawSlots.mainHand, ICONS.weapon),
		offHand: normalizeSlot(rawSlots.offHand, ICONS.weapon),
		armor: normalizeSlot(rawSlots.armor, ICONS.armor),
	};

	const rawSkillBonuses = isRecord(doc?.skillBonuses) ? doc.skillBonuses : {};
	const skillBonuses = {
		hp: toInt(rawSkillBonuses.hp, 0),
		mp: toInt(rawSkillBonuses.mp, 0),
		def: toInt(rawSkillBonuses.def, 0),
	};

	const bonds = toArray(doc?.bonds)
		.filter((entry) => isRecord(entry))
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
		portraitIcon: iconOr(doc?.portraitIcon, firstText(classes[0]?.icon, ICONS.class)),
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
		benefits: isRecord(doc?.benefits) ? doc.benefits : {},
		skillBonuses,
		classes,
		skills,
		spells,
		arcana,
		gadgets,
		magisphereSpells,
		equipment,
		equippedSlots,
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
	const defBefore = toInt(doc?.defBefore, 0);
	const mdefBefore = toInt(doc?.mdefBefore, 0);

	const targetClass = isRecord(doc?.targetClass)
		? {
				name: toText(doc.targetClass.name),
				fromLevel: toInt(doc.targetClass.fromLevel, 0),
				toLevel: toInt(doc.targetClass.toLevel, 1),
				mastered: Boolean(doc.targetClass.mastered) || toInt(doc.targetClass.toLevel, 0) >= 10,
				isNew: Boolean(doc.targetClass.isNew),
				icon: iconOr(doc.targetClass.icon, ICONS.class),
			}
		: null;

	const targetSkill = isRecord(doc?.targetSkill)
		? {
				name: toText(doc.targetSkill.name),
				fromLevel: toInt(doc.targetSkill.fromLevel, 0),
				toLevel: toInt(doc.targetSkill.toLevel, 1),
				isNew: Boolean(doc.targetSkill.isNew),
				icon: iconOr(doc.targetSkill.icon, ICONS.skill),
			}
		: null;

	const newSpell = isRecord(doc?.newSpell)
		? {
				name: toText(doc.newSpell.name),
				icon: iconOr(doc.newSpell.icon, ICONS.spell),
				mpCost: toInt(doc.newSpell.mpCost, 0),
			}
		: null;

	const heroicSkill = isRecord(doc?.heroicSkill)
		? {
				name: toText(doc.heroicSkill.name),
				sourceLabel: toText(doc.heroicSkill.sourceLabel),
				icon: iconOr(doc.heroicSkill.icon, ICONS.heroic),
			}
		: null;

	const attributeUpgrade = isRecord(doc?.attributeUpgrade)
		? {
				key: toText(doc.attributeUpgrade.key),
				label: toText(doc.attributeUpgrade.label),
				fromDie: toInt(doc.attributeUpgrade.fromDie, 0),
				toDie: toInt(doc.attributeUpgrade.toDie, 0),
			}
		: null;

	const gains = toArray(doc?.gains)
		.map((entry) => toText(entry))
		.filter(Boolean);

	return {
		kind: PREVIEW_KIND,
		mode: 'advance',
		portraitIcon: iconOr(doc?.portraitIcon, firstText(targetClass?.icon, ICONS.class)),
		actorName: toText(doc?.actorName),
		fromLevel,
		toLevel,
		hpBefore: toInt(doc?.hpBefore, 0),
		hpAfter: toInt(doc?.hpAfter, 0),
		mpBefore: toInt(doc?.mpBefore, 0),
		mpAfter: toInt(doc?.mpAfter, 0),
		defBefore,
		defAfter: toInt(doc?.defAfter, defBefore),
		mdefBefore,
		mdefAfter: toInt(doc?.mdefAfter, mdefBefore),
		expBefore: toInt(doc?.expBefore, 0),
		expAfter: toInt(doc?.expAfter, 0),
		spendExp: Boolean(doc?.spendExp),
		identity: toText(doc?.identity),
		theme: toText(doc?.theme),
		origin: toText(doc?.origin),
		targetClass,
		targetSkill,
		newSpell,
		heroicSkill,
		attributeUpgrade,
		gains,
		identityChange: normalizeChange(doc?.identityChange),
		themeChange: normalizeChange(doc?.themeChange),
	};
}

/**
 * Whether an item system block marks an item as currently equipped.
 * @param {Object} itemSystem
 * @returns {boolean}
 */
function isItemEquipped(itemSystem) {
	return Boolean(itemSystem?.equipped === true || itemSystem?.equipped?.value === true || itemSystem?.isEquipped === true || itemSystem?.isEquipped?.value === true);
}

/**
 * Convert a plain `FUActor` document into a create-mode preview snapshot (fallback path).
 * Never throws: every field is defensively read.
 * @param {Object} actor
 * @returns {Object}
 */
function snapshotFromActor(actor) {
	const system = isRecord(actor?.system) ? actor.system : {};
	const items = toArray(actor?.items);
	const attributes = {};
	for (const key of ATTRIBUTE_ORDER) attributes[key] = readActorAttribute(system, key);

	const stats = {
		hpMax: readResource(system, 'hp', 'max'),
		crisis: Math.floor(readResource(system, 'hp', 'max') / 2),
		mpMax: readResource(system, 'mp', 'max'),
		ipMax: readResource(system, 'ip', 'max') || 6,
		def: readNumber(system?.attributes?.def?.value ?? system?.derived?.def?.value ?? system?.stats?.def?.value ?? system?.stats?.def, 0),
		mdef: readNumber(system?.attributes?.mdef?.value ?? system?.derived?.mdef?.value ?? system?.stats?.mdef?.value ?? system?.stats?.mdef, 0),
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
	const gearBySlot = { weapon: [], armor: [], shield: [] };

	for (const item of items) {
		if (!isRecord(item)) continue;
		const itemSystem = isRecord(item.system) ? item.system : {};
		const type = toText(item.type ?? itemSystem.type);
		const name = formatBilingualItemName(item);
		if (!name) continue;
		const rawImg = item.img ?? itemSystem.img;

		if (type === 'class') {
			classes.push({
				name,
				level: readNumber(itemSystem.level, 0),
				sourceLabel: firstText(itemSystem.sourceLabel, itemSystem.source, ''),
				icon: iconOr(rawImg, ICONS.class),
			});
		} else if (type === 'skill') {
			skills.push({
				name,
				level: readNumber(itemSystem.level, 0),
				className: formatBilingualClassName(firstText(itemSystem.class?.value, itemSystem.class, '')),
				icon: iconOr(rawImg, ICONS.skill),
			});
		} else if (type === 'spell') {
			spells.push({
				name,
				className: formatBilingualClassName(firstText(itemSystem.class?.value, itemSystem.class, '')),
				icon: iconOr(rawImg, ICONS.spell),
				mpCost: readNumber(itemSystem.mpCost ?? itemSystem.cost?.amount, 0),
			});
		} else if (type === 'weapon' || type === 'armor' || type === 'shield') {
			const icon = iconOr(rawImg, equipmentFallbackIcon(type));
			const equipped = isItemEquipped(itemSystem);
			equipment.push({ name, type, cost: readNumber(itemSystem.cost, 0), icon });
			if (gearBySlot[type]) gearBySlot[type].push({ name, icon, equipped });
		}
	}

	const pickGear = (list, preferEquipped = true) => {
		if (!list.length) return null;
		const chosen = (preferEquipped ? list.find((entry) => entry.equipped) : null) ?? list[0];
		return { name: chosen.name, icon: chosen.icon };
	};

	const weapons = gearBySlot.weapon;
	const mainWeapon = weapons.find((entry) => entry.equipped) ?? weapons[0] ?? null;
	const offWeapon = mainWeapon ? weapons.find((entry) => entry !== mainWeapon && entry.equipped) ?? weapons.find((entry) => entry !== mainWeapon) ?? null : null;
	const mainHandEntry = mainWeapon ? { name: mainWeapon.name, icon: mainWeapon.icon } : null;
	const offHandEntry = pickGear(gearBySlot.shield) ?? (offWeapon ? { name: offWeapon.name, icon: offWeapon.icon } : null);
	const armorEntry = pickGear(gearBySlot.armor);

	const level = readNumber(system?.level, 0) || classes.reduce((sum, entry) => sum + entry.level, 0) || 1;

	const bonds = [];
	for (const bond of toArray(system?.bonds)) {
		if (!isRecord(bond)) continue;
		const name = toText(bond.name ?? bond.label);
		if (!name) continue;
		bonds.push({ name, emotions: BOND_AXES.map((axis) => toText(bond[axis])).filter(Boolean) });
	}

	return normalizeCreateDoc({
		kind: PREVIEW_KIND,
		mode: 'create',
		portraitIcon: firstText(classes[0]?.icon, ICONS.class),
		concept: {
			name: toText(actor?.name),
			pronouns: '',
			identity: firstText(system?.concept?.identity, system?.traits?.identity?.value, ''),
			theme: firstText(system?.concept?.theme, system?.traits?.theme?.value, ''),
			origin: firstText(system?.concept?.origin, system?.traits?.origin?.value, ''),
		},
		level,
		attributes,
		stats,
		classes,
		skills,
		spells,
		equipment,
		equippedSlots: { mainHand: mainHandEntry, offHand: offHandEntry, armor: armorEntry },
		bonds,
	});
}

/**
 * Normalize any incoming document into a preview snapshot.
 * @param {Object} doc
 * @returns {Object}
 */
function normalizeSnapshot(doc) {
	if (isRecord(doc) && doc.kind === PREVIEW_KIND) {
		return doc.mode === 'advance' ? normalizeAdvanceDoc(doc) : normalizeCreateDoc(doc);
	}
	if (isRecord(doc)) return snapshotFromActor(doc);
	return normalizeCreateDoc({});
}

// ---------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------

/**
 * Render a pixel `<img>` with safe escaped `src`, fixed aspect dimensions and no inline JS.
 * Returns `''` when no usable icon path exists.
 * @param {string} className
 * @param {unknown} src
 * @param {number} size
 * @returns {string}
 */
function renderPixelImg(className, src, size) {
	const cleanSrc = safeIconUrl(src);
	if (!cleanSrc) return '';
	return `<img class="${esc(className)}" data-fu-pixel="true" src="${esc(cleanSrc)}" alt="" width="${esc(size)}" height="${esc(size)}" decoding="async">`;
}

/**
 * Render the FF10 banner (pixel portrait + body name/traits + obsidian medallion).
 * @param {Object} options
 * @returns {string}
 */
function renderBanner({ mode, name, portraitIcon, medallionLevel, fromLevel, toLevel, identity, theme, origin }) {
	const identityText = toText(identity);
	const themeText = toText(theme);
	const originText = toText(origin);
	const traits =
		(identityText ? `<span class="fu-wiz-preview-identity">${esc(identityText)}</span>` : '') +
		(themeText ? `<span class="fu-wiz-preview-theme">${esc(themeText)}</span>` : '') +
		(originText ? `<span class="fu-wiz-preview-origin">${esc(originText)}</span>` : '');

	const lvRange = mode === 'advance' ? `<span class="fu-wiz-preview-lv-range">LV ${esc(fromLevel)} → LV ${esc(toLevel)}</span>` : '';

	return (
		`<div class="fu-wiz-preview-banner">` +
		`<div class="fu-wiz-preview-portrait">${renderPixelImg('fu-wiz-preview-portrait-img', iconOr(portraitIcon, ICONS.class), 64)}</div>` +
		`<div class="fu-wiz-preview-banner-body">` +
		`<h3 class="fu-wiz-preview-name">${esc(name)}</h3>` +
		lvRange +
		`<div class="fu-wiz-preview-traits">${traits}</div>` +
		`</div>` +
		`<div class="fu-wiz-preview-medallion"><span class="fu-wiz-preview-medallion-label">LV</span><span class="fu-wiz-preview-medallion-val">${esc(medallionLevel)}</span></div>` +
		`</div>`
	);
}

/**
 * Render create-mode HP / MP bars and segmented IP gauge.
 * @param {Object} stats
 * @returns {string}
 */
function renderCreateBars(stats) {
	const hpMax = Math.max(0, toInt(stats.hpMax, 0));
	const crisis = toInt(stats.crisis, Math.floor(hpMax / 2));
	const mpMax = Math.max(0, toInt(stats.mpMax, 0));
	const ipMax = Math.max(0, toInt(stats.ipMax, 0));
	const segmentCount = Math.max(6, Math.min(12, ipMax));

	const barRow = (modifier, iconSrc, label, trackHtml, valueText) =>
		`<div class="fu-wiz-bar ${modifier}">` +
		renderPixelImg('fu-wiz-icon', iconSrc, 32) +
		`<span class="fu-wiz-bar-label">${esc(label)}</span>` +
		trackHtml +
		`<span class="fu-wiz-bar-value">${esc(valueText)}</span>` +
		`</div>`;

	const gaugeTrack = (modifier, max) =>
		`<div class="fu-wiz-bar-track" role="progressbar" aria-valuemin="0" aria-valuemax="${esc(max)}" aria-valuenow="${esc(max)}">` +
		`<div class="fu-wiz-bar-fill ${modifier}" style="width:${max > 0 ? 100 : 0}%"></div>` +
		`</div>`;

	const segments = Array.from({ length: segmentCount }, () => '<span class="fu-wiz-ip-seg is-filled"></span>').join('');

	return (
		`<div class="fu-wiz-preview-bars">` +
		barRow('is-hp', ICONS.hp, 'HP', gaugeTrack('is-hp', hpMax), `${hpMax} / ${hpMax} (危机 ${crisis})`) +
		barRow('is-mp', ICONS.mp, 'MP', gaugeTrack('is-mp', mpMax), `${mpMax} / ${mpMax}`) +
		barRow('is-ip', ICONS.ip, 'IP', `<div class="fu-wiz-ip-segments">${segments}</div>`, `${ipMax} / ${ipMax}`) +
		`</div>`
	);
}

/**
 * Render one compact stat chip with a pixel icon.
 * @param {string} iconSrc
 * @param {string} label
 * @param {string|number} value
 * @returns {string}
 */
function renderStatChip(iconSrc, label, value) {
	return (
		`<div class="fu-wiz-stat-chip">` +
		renderPixelImg('fu-wiz-icon', iconSrc, 32) +
		`<span class="fu-wiz-stat-chip-label">${esc(label)}</span> ` +
		`<strong class="fu-wiz-stat-chip-value">${esc(value)}</strong>` +
		`</div>`
	);
}

/**
 * Render the 5-chip compact derived stat strip.
 * @param {Object} stats
 * @returns {string}
 */
function renderCreateStatStrip(stats) {
	const totalZenit = toInt(stats.totalZenit, 0);
	return (
		`<div class="fu-wiz-preview-stat-strip">` +
		renderStatChip(ICONS.def, '物防', toInt(stats.def, 0)) +
		renderStatChip(ICONS.mdef, '魔防', toInt(stats.mdef, 0)) +
		renderStatChip(ICONS.init, '先攻', toInt(stats.init, 0)) +
		renderStatChip(ICONS.fp, '物语点', 3) +
		renderStatChip(ICONS.zenit, '资金', `${totalZenit}Z`) +
		`</div>`
	);
}

/**
 * Render the 2×2 attribute grid (DEX / INS / MIG / WLP).
 * @param {Object} attributes
 * @returns {string}
 */
function renderCreateAttributeGrid(attributes) {
	const cells = ATTRIBUTE_ORDER.map((key) => {
		const die = toInt(attributes?.[key], 0);
		const dieLabel = die > 0 ? `d${die}` : '—';
		return (
			`<div class="fu-wiz-attr-cell">` +
			renderPixelImg('fu-wiz-icon', ICONS.attribute[key], 32) +
			`<span class="fu-wiz-attr-code">${esc(ATTRIBUTE_LABELS[key])}</span> ` +
			`<strong class="fu-wiz-attr-die">${esc(dieLabel)}</strong>` +
			`</div>`
		);
	});
	return `<div class="fu-wiz-preview-grid is-attrs">${cells.join('')}</div>`;
}

/**
 * Render the equipped slots block (主手 / 副手 / 防具).
 * @param {Object} equippedSlots
 * @returns {string}
 */
function renderCreateSlots(equippedSlots) {
	const slots = isRecord(equippedSlots) ? equippedSlots : {};
	const rows = SLOT_SPECS.map((spec) => {
		const slot = slots[spec.key];
		const occupied = isRecord(slot) && Boolean(toText(slot.name));
		const iconSrc = occupied ? iconOr(slot.icon, spec.fallbackIcon) : spec.emptyIcon;
		const text = occupied ? toText(slot.name) : spec.emptyText;
		const rowClass = occupied ? 'fu-wiz-slot-row' : 'fu-wiz-slot-row is-empty';
		const nameClass = occupied ? 'fu-wiz-slot-name' : 'fu-wiz-slot-name is-muted';
		return (
			`<div class="${rowClass}">` +
			`<span class="fu-wiz-slot-label">${esc(spec.label)}</span>` +
			renderPixelImg('fu-wiz-icon', iconSrc, 32) +
			` <span class="${nameClass}">${esc(text)}</span>` +
			`</div>`
		);
	});
	return `<div class="fu-wiz-preview-slots">${rows.join('')}</div>`;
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
 * Render a `<ul class="fu-wiz-preview-list">` of pre-built `<li>` rows, or `''` when empty.
 * @param {string[]} rows
 * @returns {string}
 */
function renderRowList(rows) {
	const clean = (rows ?? []).filter((row) => typeof row === 'string' && row.length > 0);
	if (!clean.length) return '';
	return `<ul class="fu-wiz-preview-list">${clean.join('')}</ul>`;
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
 * Render one `<li class="fu-wiz-preview-row">` entry with optional pixel icon, name and badges.
 * @param {Object} options
 * @returns {string}
 */
function renderBuildRow({ icon, name, badges }) {
	const iconHtml = icon ? renderPixelImg('fu-wiz-row-icon', icon, 32) : '';
	const badgeHtml = (badges ?? []).filter(Boolean).join('');
	return `<li class="fu-wiz-preview-row">${iconHtml}<span class="fu-wiz-preview-row-name">${esc(firstText(name, '—'))}</span>${badgeHtml}</li>`;
}

/**
 * Render the build summary sections (classes, skills, spells, arcana, gadgets, magisphere, equipment).
 * @param {Object} snap
 * @returns {string}
 */
function renderCreateBuildSections(snap) {
	const classes = toArray(snap?.classes);
	const skills = toArray(snap?.skills);
	const spells = toArray(snap?.spells);
	const magisphereSpells = toArray(snap?.magisphereSpells);
	const equipment = toArray(snap?.equipment);

	const classRows = classes.map((entry) => {
		const item = isRecord(entry) ? entry : {};
		return renderBuildRow({
			icon: iconOr(item.icon, ICONS.class),
			name: formatBilingualName(item.name),
			badges: [renderBadge(`Lv.${toInt(item.level, 0)}`, 'is-level'), item.sourceLabel ? renderBadge(item.sourceLabel, 'is-source') : ''],
		});
	});

	const skillRows = skills.map((entry) => {
		const item = isRecord(entry) ? entry : {};
		return renderBuildRow({
			icon: iconOr(item.icon, ICONS.skill),
			name: formatBilingualName(item.name),
			badges: [renderBadge(`SL ${toInt(item.level, 0)}`, 'is-skill'), item.className ? renderBadge(formatBilingualClassName(item.className), 'is-class') : ''],
		});
	});

	const spellRows = spells.map((entry) => {
		const item = isRecord(entry) ? entry : {};
		const mpCost = toInt(item.mpCost, 0);
		return renderBuildRow({
			icon: iconOr(item.icon, ICONS.spell),
			name: formatBilingualName(item.name),
			badges: [renderBadge(`${mpCost} MP`, 'is-mp'), item.className ? renderBadge(formatBilingualClassName(item.className), 'is-class') : ''],
		});
	});

	const arcanaRows = isRecord(snap?.arcana) && toText(snap.arcana.name)
		? [
				renderBuildRow({
					icon: iconOr(snap.arcana.icon, ICONS.arcanum),
					name: formatBilingualName(snap.arcana.name),
					badges: [],
				}),
			]
		: [];

	const gadgetRows = snap?.gadgets && isRecord(snap.gadgets)
		? GADGET_TRACKS.map((track) => ({ track, value: toInt(snap.gadgets[track.key], 0) }))
				.filter(({ value }) => value > 0)
				.map(({ track, value }) =>
					renderBuildRow({
						icon: track.icon,
						name: track.label,
						badges: [renderBadge(`Lv.${value}`, 'is-gadget')],
					}),
				)
		: [];

	const magisphereRows = magisphereSpells.map((entry) => {
		const item = isRecord(entry) ? entry : { name: entry };
		return renderBuildRow({
			icon: iconOr(item.icon, ICONS.spell),
			name: item.name,
			badges: [],
		});
	});

	const equipRows = equipment.map((entry) => {
		const item = isRecord(entry) ? entry : {};
		const type = toText(item.type);
		const cost = toInt(item.cost, 0);
		const typeLabel = EQUIPMENT_TYPE_LABELS[type] ?? type;
		return renderBuildRow({
			icon: iconOr(item.icon, equipmentFallbackIcon(type)),
			name: formatBilingualName(item.name),
			badges: [typeLabel ? renderBadge(typeLabel, 'is-equip') : '', cost > 0 ? renderBadge(`${cost} Z`, 'is-cost') : ''],
		});
	});

	return (
		renderSection('职业', renderRowList(classRows)) +
		renderSection('技能', renderRowList(skillRows)) +
		renderSection('法术', renderRowList(spellRows)) +
		(arcanaRows.length ? renderSection('契约秘术', renderRowList(arcanaRows)) : '') +
		(gadgetRows.length ? renderSection('小发明', renderRowList(gadgetRows)) : '') +
		(magisphereRows.length ? renderSection('魔球法术', renderRowList(magisphereRows)) : '') +
		renderSection('装备', renderRowList(equipRows))
	);
}

/**
 * Render the Zenit wallet strip.
 * @param {Object} stats
 * @returns {string}
 */
function renderWallet(stats) {
	const spentZenit = toInt(stats?.spentZenit, 0);
	const remainingBudget = toInt(stats?.remainingBudget, 0);
	const totalZenit = toInt(stats?.totalZenit, 0);
	return (
		`<div class="fu-wiz-preview-wallet">` +
		`<span class="fu-wiz-preview-wallet-item">已花 <strong>${esc(spentZenit)}</strong> Z</span>` +
		`<span class="fu-wiz-preview-wallet-item">预算余 <strong>${esc(remainingBudget)}</strong> Z</span>` +
		`<span class="fu-wiz-preview-wallet-item">起始合计 <strong>${esc(totalZenit)}</strong> Z</span>` +
		`</div>`
	);
}

/**
 * Render optional legacy bonds (only when non-empty).
 * @param {unknown} bonds
 * @returns {string}
 */
function renderBondsSection(bonds) {
	const list = toArray(bonds).filter((bond) => isRecord(bond) && toText(bond.name));
	if (!list.length) return '';
	const rows = list.map((bond) => {
		const emotions = toArray(bond.emotions)
			.map((emotion) => EMOTION_LABELS[toText(emotion).toLowerCase()] ?? toText(emotion))
			.filter(Boolean)
			.map((label) => renderBadge(label, 'is-bond'));
		return renderBuildRow({ icon: '', name: bond.name, badges: emotions });
	});
	return renderSection('羁绊', renderRowList(rows));
}

/**
 * Render create-mode HTML for the given tab. The default `overview` tab is a complete
 * live character card (banner, gauges, stats, attributes, equipped slots and full build
 * summary) so users do not need to switch tabs to see their build.
 * @param {string} tabId
 * @param {Object} snap
 * @returns {string}
 */
function renderCreateHtml(tabId, snap) {
	const safeSnap = isRecord(snap) ? snap : {};
	const concept = isRecord(safeSnap.concept) ? safeSnap.concept : {};
	const stats = isRecord(safeSnap.stats) ? safeSnap.stats : {};
	const classes = toArray(safeSnap.classes);
	const firstClassIcon = isRecord(classes[0]) ? classes[0].icon : '';

	const banner = renderBanner({
		mode: 'create',
		name: firstText(concept.name, DEFAULT_NAME),
		portraitIcon: iconOr(safeSnap.portraitIcon, firstText(firstClassIcon, ICONS.class)),
		medallionLevel: toInt(safeSnap.level, 0),
		identity: concept.identity,
		theme: concept.theme,
		origin: concept.origin,
	});

	const buildSections = renderCreateBuildSections(safeSnap);
	const wallet = renderWallet(stats);
	const bondsSection = renderBondsSection(safeSnap.bonds);

	if (tabId === 'build') {
		return `<div class="fu-wiz-preview" data-mode="create">${banner}${buildSections}${wallet}${bondsSection}</div>`;
	}

	const heroBlocks =
		renderCreateBars(stats) +
		renderCreateStatStrip(stats) +
		renderCreateAttributeGrid(isRecord(safeSnap.attributes) ? safeSnap.attributes : {}) +
		renderCreateSlots(safeSnap.equippedSlots);

	return `<div class="fu-wiz-preview" data-mode="create">${banner}${heroBlocks}${buildSections}${wallet}${bondsSection}</div>`;
}

/**
 * Render one advancement diff row with an optional leading pixel icon.
 * @param {Object} options
 * @returns {string}
 */
function renderDiffRow({ icon, modifier, label, detail, delta, deltaSign, deltaClass }) {
	const sign = deltaSign === '+' ? '+' : deltaSign === '-' ? '-' : '';
	const classes = ['fu-wiz-diff-row', modifier].filter(Boolean).join(' ');
	const deltaClasses = ['fu-wiz-diff-delta', deltaClass].filter(Boolean).join(' ');
	const deltaAttrs = sign ? ` data-sign="${esc(sign)}"` : '';
	const iconHtml = icon ? renderPixelImg('fu-wiz-icon', icon, 32) : '';
	return (
		`<div class="${classes}">` +
		`<span class="fu-wiz-diff-main">${iconHtml}<span class="fu-wiz-diff-label">${esc(label)}</span> <span class="fu-wiz-diff-detail">${detail}</span></span>` +
		`<span class="${deltaClasses}"${deltaAttrs}>${esc(delta)}</span>` +
		`</div>`
	);
}

/**
 * Format a signed delta text from before/after numbers.
 * @param {number} before
 * @param {number} after
 * @returns {{ delta: number, sign: '+'|'-'|'', text: string, deltaClass: string }}
 */
function signedDelta(before, after) {
	const delta = toInt(after, 0) - toInt(before, 0);
	if (delta === 0) return { delta, sign: '', text: '±0', deltaClass: 'is-zero' };
	if (delta > 0) return { delta, sign: '+', text: `+${delta}`, deltaClass: 'is-positive' };
	return { delta, sign: '-', text: `${delta}`, deltaClass: 'is-negative' };
}

/**
 * Render a numeric before → after resource diff row.
 * @param {string} icon
 * @param {string} label
 * @param {number} before
 * @param {number} after
 * @returns {string}
 */
function renderResourceDiffRow(icon, label, before, after) {
	const d = signedDelta(before, after);
	return renderDiffRow({
		icon,
		modifier: d.sign === '+' ? 'is-up' : d.sign === '-' ? 'is-spend' : '',
		label,
		detail: `${esc(toInt(before, 0))} → ${esc(toInt(after, 0))}`,
		delta: d.text,
		deltaSign: d.sign,
		deltaClass: d.deltaClass,
	});
}

/**
 * Render the advance-mode diff + gains summary HTML.
 * @param {Object} snap
 * @returns {string}
 */
function renderAdvanceHtml(snap) {
	const safeSnap = isRecord(snap) ? snap : {};
	const identityChange = normalizeChange(safeSnap.identityChange);
	const themeChange = normalizeChange(safeSnap.themeChange);

	const banner = renderBanner({
		mode: 'advance',
		name: firstText(safeSnap.actorName, DEFAULT_NAME),
		portraitIcon: iconOr(safeSnap.portraitIcon, firstText(safeSnap.targetClass?.icon, ICONS.class)),
		medallionLevel: toInt(safeSnap.toLevel, 0),
		fromLevel: toInt(safeSnap.fromLevel, 0),
		toLevel: toInt(safeSnap.toLevel, 0),
		identity: firstText(safeSnap.identity, identityChange?.after),
		theme: firstText(safeSnap.theme, themeChange?.after),
		origin: safeSnap.origin,
	});

	const rows = [];

	rows.push(renderResourceDiffRow(ICONS.hp, 'HP 最大值', toInt(safeSnap.hpBefore, 0), toInt(safeSnap.hpAfter, 0)));
	rows.push(renderResourceDiffRow(ICONS.mp, 'MP 最大值', toInt(safeSnap.mpBefore, 0), toInt(safeSnap.mpAfter, 0)));

	const defBefore = toInt(safeSnap.defBefore, 0);
	const defAfter = toInt(safeSnap.defAfter, defBefore);
	if (defAfter !== defBefore) {
		rows.push(renderResourceDiffRow(ICONS.def, '物防 DEF', defBefore, defAfter));
	}

	const mdefBefore = toInt(safeSnap.mdefBefore, 0);
	const mdefAfter = toInt(safeSnap.mdefAfter, mdefBefore);
	if (mdefAfter !== mdefBefore) {
		rows.push(renderResourceDiffRow(ICONS.mdef, '魔防 M.DEF', mdefBefore, mdefAfter));
	}

	const expBefore = toInt(safeSnap.expBefore, 0);
	const expAfter = toInt(safeSnap.expAfter, 0);
	const exp = signedDelta(expBefore, expAfter);
	rows.push(
		renderDiffRow({
			icon: ICONS.xp,
			modifier: 'is-exp',
			label: '经验值 EXP',
			detail: `${esc(expBefore)} → ${esc(expAfter)}`,
			delta: exp.text,
			deltaSign: exp.sign,
			deltaClass: exp.sign === '-' ? 'is-deduct is-exp' : exp.sign === '+' ? 'is-positive' : 'is-zero is-exp',
		}),
	);

	if (isRecord(safeSnap.targetClass)) {
		const cls = safeSnap.targetClass;
		const fromLevel = toInt(cls.fromLevel, 0);
		const toLevel = toInt(cls.toLevel, 1);
		const mastered = Boolean(cls.mastered) || toLevel >= 10;
		const detail =
			`<span class="fu-wiz-diff-target">${esc(firstText(cls.name, '—'))}</span>` +
			` <span class="fu-wiz-diff-levels">Lv.${esc(fromLevel)} → Lv.${esc(toLevel)}</span>` +
			(cls.isNew ? ` ${renderBadge('新职业', 'is-class')}` : '') +
			(mastered ? ` ${renderBadge('★ 精通', 'is-class')}` : '');
		const d = signedDelta(fromLevel, toLevel);
		rows.push(
			renderDiffRow({
				icon: iconOr(cls.icon, ICONS.class),
				modifier: 'is-gain',
				label: '职业',
				detail,
				delta: d.text,
				deltaSign: d.sign,
				deltaClass: d.deltaClass,
			}),
		);
	}

	if (isRecord(safeSnap.targetSkill)) {
		const skill = safeSnap.targetSkill;
		const fromLevel = toInt(skill.fromLevel, 0);
		const toLevel = toInt(skill.toLevel, 1);
		const detail =
			`<span class="fu-wiz-diff-target">${esc(firstText(skill.name, '—'))}</span>` +
			` <span class="fu-wiz-diff-levels">SL ${esc(fromLevel)} → ${esc(toLevel)}</span>` +
			(skill.isNew ? ` ${renderBadge('新技能', 'is-skill')}` : '');
		const d = signedDelta(fromLevel, toLevel);
		rows.push(
			renderDiffRow({
				icon: iconOr(skill.icon, ICONS.skill),
				modifier: 'is-gain',
				label: '技能',
				detail,
				delta: d.text,
				deltaSign: d.sign,
				deltaClass: d.deltaClass,
			}),
		);
	}

	if (isRecord(safeSnap.newSpell)) {
		const mpCost = toInt(safeSnap.newSpell.mpCost, 0);
		rows.push(
			renderDiffRow({
				icon: iconOr(safeSnap.newSpell.icon, ICONS.spell),
				modifier: 'is-gain',
				label: '法术',
				detail:
					`<span class="fu-wiz-diff-target">${esc(firstText(safeSnap.newSpell.name, '—'))}</span>` +
					` ${renderBadge('新法术', 'is-skill')}` +
					(mpCost > 0 ? ` ${renderBadge(`${mpCost} MP`, 'is-mp')}` : ''),
				delta: '+1',
				deltaSign: '+',
				deltaClass: 'is-positive',
			}),
		);
	}

	if (isRecord(safeSnap.heroicSkill)) {
		const heroic = safeSnap.heroicSkill;
		const detail =
			`<span class="fu-wiz-diff-target">${esc(firstText(heroic.name, '—'))}</span>` +
			` ${renderBadge('英雄技能', 'is-skill')}` +
			(heroic.sourceLabel ? ` ${renderBadge(heroic.sourceLabel, 'is-source')}` : '');
		rows.push(
			renderDiffRow({
				icon: iconOr(heroic.icon, ICONS.heroic),
				modifier: 'is-gain',
				label: '里程碑',
				detail,
				delta: '★',
				deltaSign: '',
				deltaClass: 'is-positive',
			}),
		);
	}

	if (isRecord(safeSnap.attributeUpgrade)) {
		const upgrade = safeSnap.attributeUpgrade;
		const attrLabel = firstText(upgrade.label, ATTRIBUTE_LABELS[upgrade.key], upgrade.key, '属性');
		const fromDie = toInt(upgrade.fromDie, 0);
		const toDie = toInt(upgrade.toDie, 0);
		const up = toDie > fromDie;
		rows.push(
			renderDiffRow({
				icon: ICONS.attribute[upgrade.key] ?? ICONS.skill,
				modifier: 'is-gain',
				label: '里程碑',
				detail:
					`<span class="fu-wiz-diff-target">${esc(attrLabel)}</span> ` +
					`<span class="fu-wiz-diff-levels">d${esc(fromDie)} → d${esc(toDie)}</span>` +
					` ${renderBadge('属性升阶', 'is-class')}`,
				delta: up ? `+${toDie - fromDie}` : '±0',
				deltaSign: up ? '+' : '',
				deltaClass: up ? 'is-positive' : 'is-zero',
			}),
		);
	}

	const gains = toArray(safeSnap.gains)
		.map((gain) => toText(gain))
		.filter(Boolean);
	const gainItemsHtml = gains.length
		? `<ul class="fu-wiz-preview-gains-list">${gains.map((gain) => `<li class="fu-wiz-preview-gain-item">${esc(gain)}</li>`).join('')}</ul>`
		: '';

	const changeHighlight = (change, label, modifier) => {
		if (!change) return '';
		const beforeText = change.before || '—';
		const afterText = change.after || '—';
		return (
			`<div class="fu-wiz-preview-gain-change ${modifier}">` +
			`<span class="fu-wiz-preview-gain-change-label">${esc(label)}</span> ` +
			`<span class="fu-wiz-preview-gain-change-value">${esc(beforeText)} → ${esc(afterText)}</span>` +
			`</div>`
		);
	};
	const changesHtml =
		changeHighlight(identityChange, '身份', 'is-identity') + changeHighlight(themeChange, '主题', 'is-theme');

	const gainsSection =
		gainItemsHtml || changesHtml
			? `<section class="fu-wiz-preview-gains"><h4 class="fu-wiz-preview-gains-title">本次升级获得</h4>${gainItemsHtml}${changesHtml}</section>`
			: '';

	return `<div class="fu-wiz-preview" data-mode="advance">${banner}<div class="fu-wiz-diff"><h4 class="fu-wiz-diff-title">升级对比</h4>${rows.join('')}</div>${gainsSection}</div>`;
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
			 * Concise header subtitle: character name + remaining Zenit (plain text, not HTML).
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
				const safeSnap = isRecord(snap) ? snap : {};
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
