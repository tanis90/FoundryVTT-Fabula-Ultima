/**
 * Character creation / advancement step views for the host wizard (host.wizard protocol 1).
 *
 * Pure ESM: zero DOM / Foundry runtime dependency. Every block is a read-only view model
 * plus an intent; all parameter payloads are encoded inside the `actionId` string because the
 * host adapter invokes `perform(actionId, draft, mode, ref, ctx)` without a payload argument.
 *
 * TPL 1.0 compliance: Chinese UI chrome only. Official entry names and descriptions are read
 * dynamically from the enabled compendiums via `catalog.mjs` and never embedded here.
 */

import { CUSTOM_CLASS_BUCKET, findEntryByFuid, normalizeFuid, resolveIconProps } from './catalog.mjs';
import { CLASSIC_ARCHETYPES, resolveArchetype } from './archetypes.mjs';
import { formatBilingualClassName, formatBilingualItemName } from '../helpers/display-names.mjs';
import {
	ATTRIBUTE_KEYS,
	ATTRIBUTE_LABELS,
	ATTRIBUTE_PRESETS,
	CREATE_DIE_SIZES,
	DIE_SIZES,
	GADGET_TRACKS,
	RECOMMENDED_THEMES,
	SPELLCASTING_SKILL_FUIDS,
	STARTING_BUDGET,
	applyPatch,
	assignAttributeDie,
	checkHeroicPrerequisites,
	computeDerivedStats,
	computeFreeBenefits,
	extractActorAdvanceContext,
	isMartialEquipment,
	normalizeAdvanceDraft,
	normalizeCreateDraft,
	validateAdvanceDraft,
	validateCreateDraft,
} from './rules.mjs';

export { applyPatch } from './rules.mjs';

const displayEntryName = (entry) => formatBilingualItemName(entry);
const displayClassName = (classEntryOrName, fallback = '') => {
	if (classEntryOrName && typeof classEntryOrName === 'object') {
		return formatBilingualItemName(classEntryOrName) || fallback;
	}
	return formatBilingualClassName(classEntryOrName || fallback);
};

// ---------------------------------------------------------------------------
// plain-text hover rule tooltips (no raw HTML; CompatTooltipManager renders text)
// ---------------------------------------------------------------------------

/**
 * Strip HTML tags & Foundry enrichers into concise plain multiline text.
 * @param {unknown} raw
 * @param {number} [maxLen]
 * @returns {string}
 */
function stripRuleHtml(raw, maxLen = 460) {
	let text = String(raw ?? '');
	if (!text.trim()) return '';
	text = text
		.replace(/<\s*br\s*\/?>/gi, '\n')
		.replace(/<\s*hr\s*\/?>/gi, '\n')
		.replace(/<\s*li\b[^>]*>/gi, '\n• ')
		.replace(/<\/\s*(?:p|div|h[1-6]|li|tr)\s*>/gi, '\n')
		.replace(/<[^>]+>/g, '');
	text = text
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '‹')
		.replace(/&gt;/gi, '›')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'");
	text = text
		.replace(/@UUID\[[^\]]+\]\{([^}]+)\}/gi, '$1')
		.replace(/@UUID\[[^\]]+\]/gi, '')
		.replace(/@LOSS\[\s*([^\]]+?)\s*\]/gi, (_, inner) => `失去 ${inner.toUpperCase()}`)
		.replace(/@GAIN\[\s*([^\]]+?)\s*\]/gi, (_, inner) => `回复 ${inner.toUpperCase()}`)
		.replace(/@DMG\[\s*([^\]]+?)\s*\]/gi, (_, inner) => `${inner} 伤害`)
		.replace(/@EFFECT\[\s*([^\]]+?)\s*\]/gi, (_, inner) => `[${inner}]`)
		.replace(/@ICON\[[^\]]+\]/gi, '');
	text = text
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n[ \t]+/g, '\n')
		.replace(/[ \t]{2,}/g, ' ')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	if (text.length > maxLen) {
		text = `${text.slice(0, maxLen).trimEnd()}…`;
	}
	return text;
}

function joinTooltipLines(lines) {
	return lines
		.map((line) => String(line ?? '').trim())
		.filter(Boolean)
		.join('\n')
		.replace(/[<>]/g, '');
}

function readSummaryText(entry) {
	return stripRuleHtml(entry?.system?.summary?.value ?? entry?.system?.summary ?? '', 220);
}

function readDescText(entry, maxLen = 420) {
	const raw =
		entry?.system?.description ??
		entry?.doc?.system?.description ??
		entry?.system?.data?.description ??
		entry?.doc?.system?.data?.description ??
		'';
	return stripRuleHtml(raw, maxLen);
}

function buildClassTooltip(entry) {
	if (!entry) return '';
	const benefits = classBenefitTags(entry).map((tag) => (typeof tag === 'string' ? tag : tag.label));
	const lines = [displayEntryName(entry)];
	if (benefits.length > 0) lines.push(`免费增益：${benefits.join(' · ')}`);
	const summary = readSummaryText(entry);
	const desc = readDescText(entry, 340);
	if (summary) lines.push(summary);
	if (desc && desc !== summary) lines.push(desc);
	return joinTooltipLines(lines);
}

function buildSkillTooltip(entry, max = 10) {
	if (!entry) return '';
	const lines = [displayEntryName(entry), `技能上限：SL ${max}`];
	const summary = readSummaryText(entry);
	const desc = readDescText(entry, 420);
	if (summary) lines.push(summary);
	if (desc && desc !== summary) lines.push(desc);
	return joinTooltipLines(lines);
}

function buildSpellTooltip(entry) {
	if (!entry) return '';
	const system = entry.system ?? {};
	const mpCost = readNumberField(system.mpCost !== undefined ? system.mpCost : system.cost?.amount);
	const meta = [];
	if (mpCost > 0) meta.push(`消耗：${mpCost} MP`);
	const duration = readStringField(system.duration);
	if (duration) meta.push(`持续：${duration}`);
	const maxTargets = readNumberField(system.maxTargets);
	if (maxTargets > 0) meta.push(`目标：最多 ${maxTargets}`);
	if (readBoolField(system.isOffensive ?? system.hasRoll)) meta.push('攻击法术（需魔法检定）');
	const lines = [displayEntryName(entry)];
	if (meta.length > 0) lines.push(meta.join(' · '));
	const opportunity = stripRuleHtml(system.opportunity, 160);
	if (opportunity) lines.push(`机会：${opportunity}`);
	const summary = readSummaryText(entry);
	const desc = readDescText(entry, 360);
	if (summary) lines.push(summary);
	if (desc && desc !== summary) lines.push(desc);
	return joinTooltipLines(lines);
}

function buildWeaponTooltip(weapon) {
	if (!weapon) return '';
	const cost = equipmentCostOf(weapon);
	const group = WEAPON_GROUP_LABELS[readStringField(weapon.system?.category)] ?? '武器';
	const hands = isTwoHanded(weapon) ? '双手' : '单手';
	const range = readStringField(weapon.system?.type) === 'ranged' ? '远程' : '近战';
	const martial = isMartial(weapon) ? ' · 武艺 ♦' : '';
	const { accuracyLabel, damageLabel } = weaponFormulaLabels(weapon);
	const lines = [
		displayEntryName(weapon),
		`${cost}Z · ${group} · ${hands}${range}${martial}`,
		`命中：${accuracyLabel}  |  伤害：${damageLabel}`,
	];
	const quality = stripRuleHtml(weapon.system?.quality?.value ?? weapon.system?.quality, 220);
	if (quality) lines.push(`品质：${quality}`);
	const desc = readDescText(weapon, 260);
	if (desc && desc !== quality) lines.push(desc);
	return joinTooltipLines(lines);
}

function buildArmorTooltip(armor) {
	if (!armor) return '';
	const cost = equipmentCostOf(armor);
	const martial = isMartial(armor);
	const defObj = armor.system?.def ?? {};
	const defVal = readNumberField(defObj);
	const defFixed = martial || defObj.attribute === '' || defObj.attribute === undefined || defObj.attribute === null;
	const mdefVal = readNumberField(armor.system?.mdef);
	const initVal = readNumberField(armor.system?.init);
	const lines = [
		displayEntryName(armor),
		`${cost}Z · ${martial ? '重甲 ♦（需武艺防具权限）' : '轻甲'}`,
		`物防：${defFixed ? `${defVal}（固定）` : `DEX${defVal >= 0 ? `+${defVal}` : defVal}`}  |  魔防：INS${mdefVal >= 0 ? `+${mdefVal}` : mdefVal}  |  先攻：${initVal >= 0 ? `+${initVal}` : initVal}`,
	];
	const quality = stripRuleHtml(armor.system?.quality?.value ?? armor.system?.quality, 220);
	if (quality) lines.push(`品质：${quality}`);
	const desc = readDescText(armor, 260);
	if (desc && desc !== quality) lines.push(desc);
	return joinTooltipLines(lines);
}

function buildShieldTooltip(shield) {
	if (!shield) return '';
	const cost = equipmentCostOf(shield);
	const martial = isMartial(shield);
	const defVal = readNumberField(shield.system?.def);
	const mdefVal = readNumberField(shield.system?.mdef);
	const initVal = readNumberField(shield.system?.init);
	const lines = [
		displayEntryName(shield),
		`${cost}Z · ${martial ? '武艺盾牌 ♦（需武艺盾牌权限）' : '盾牌'}`,
		`物防 +${defVal}  |  魔防 +${mdefVal}  |  先攻 ${initVal >= 0 ? `+${initVal}` : initVal}`,
	];
	const quality = stripRuleHtml(shield.system?.quality?.value ?? shield.system?.quality, 220);
	if (quality) lines.push(`品质：${quality}`);
	const desc = readDescText(shield, 260);
	if (desc && desc !== quality) lines.push(desc);
	return joinTooltipLines(lines);
}

function buildFeatureTooltip(entry, fallbackHint = '') {
	if (!entry) return fallbackHint ? joinTooltipLines([fallbackHint]) : '';
	const lines = [displayEntryName(entry)];
	const req = stripRuleHtml(entry.system?.requirements?.value ?? entry.system?.requirements, 180);
	if (req) lines.push(`前置要求：${req}`);
	const summary = readSummaryText(entry);
	if (summary) lines.push(summary);
	const desc = readDescText(entry, 380);
	if (desc && desc !== summary) lines.push(desc);
	const data = entry.system?.data ?? entry.doc?.system?.data ?? {};
	const merge = stripRuleHtml(data?.merge, 180);
	const pulse = stripRuleHtml(data?.pulse, 180);
	const dismiss = stripRuleHtml(data?.dismiss, 180);
	if (merge) lines.push(`融合：${merge}`);
	if (pulse) lines.push(`脉动：${pulse}`);
	if (dismiss) lines.push(`解除：${dismiss}`);
	if (lines.length === 1 && fallbackHint) lines.push(fallbackHint);
	return joinTooltipLines(lines);
}

function buildArchetypeTooltip(archetype, allClasses) {
	const classParts = (archetype.classes ?? []).map((classRef) => {
		const entry = findEntryByFuid(allClasses, classRef.fuid);
		return `${entry ? displayEntryName(entry) : classRef.fuid} Lv.${classRef.level}`;
	});
	const presetLabel = ATTRIBUTE_PRESETS.find((p) => p.id === archetype.preset)?.label ?? archetype.preset;
	return joinTooltipLines([
		`${archetype.labelZh}（${archetype.labelEn}）`,
		`职业：${classParts.join(' + ')}`,
		`属性阵型：${presetLabel}`,
		'点击一键套用（保留已有角色姓名与背景）',
	]);
}

// ---------------------------------------------------------------------------
// constants
// ---------------------------------------------------------------------------

/** System id registered with the host wizard bus. */
export const WIZARD_SYSTEM_ID = 'projectfu';

/** Localized wizard title shown by the host shell. */
export const WIZARD_TITLE = 'FinalFall · 角色创建与升级';

const STARTING_LEVEL = 5;
const CLASS_MAX_LEVEL = 10;
const MAX_CLASS_LEVEL = 4;
const MAX_CLASSES = 3;
const EXP_PER_LEVEL = 10;

const STATIC_ROOT = 'systems/projectfu/styles/static';

/** Verified pixel attribute icons (`64x64` PNGs under `styles/static/`). */
const ATTRIBUTE_ICON_PATHS = Object.freeze({
	dex: `${STATIC_ROOT}/icons/attributes/dex.png`,
	ins: `${STATIC_ROOT}/icons/attributes/ins.png`,
	mig: `${STATIC_ROOT}/icons/attributes/mig.png`,
	wlp: `${STATIC_ROOT}/icons/attributes/wlp.png`,
});

/** Gadget track fallback icons (used when gadget feature entries are not in the catalog). */
const GADGET_TRACK_ICON_PATHS = Object.freeze({
	alchemy: `${STATIC_ROOT}/compendium/classes/tinkerer/gadget/alchemy.png`,
	infusion: `${STATIC_ROOT}/compendium/classes/tinkerer/gadget/infusion-basic.png`,
	magitech: `${STATIC_ROOT}/compendium/classes/tinkerer/gadget/magitech.png`,
});

const GADGET_TRACK_LABELS = Object.freeze({
	alchemy: '炼金 Alchemy',
	infusion: '注入 Infusion',
	magitech: '魔科 Magitech',
});

/** The 15 core rulebook classes surfaced in the primary class allocation block. */
const CORE_CLASS_FUIDS = Object.freeze(
	new Set([
		'arcanist',
		'chimerist',
		'darkblade',
		'elementalist',
		'entropist',
		'fury',
		'guardian',
		'loremaster',
		'orator',
		'rogue',
		'sharpshooter',
		'spiritist',
		'tinkerer',
		'wayfarer',
		'weaponmaster',
	]),
);

/** Weapon `category` FUIDs mapped to Chinese group headers for the allocate list. */
const WEAPON_GROUP_LABELS = Object.freeze({
	sword: '剑类别',
	dagger: '匕首类别',
	arcane: '奥术类别',
	brawling: '格斗类别',
	heavy: '重型类别',
	spear: '矛类别',
	bow: '弓类别',
	firearm: '火器类别',
	flail: '连枷类别',
	thrown: '投掷类别',
});

const CHIMERIST_ATTR_OPTIONS = Object.freeze([
	Object.freeze({ id: 'ins', label: '[INS + WLP]', detail: '洞察 INS + 意志 WLP 作为奇美拉魔法检定属性' }),
	Object.freeze({ id: 'mig', label: '[MIG + WLP]', detail: '力量 MIG + 意志 WLP 作为奇美拉魔法检定属性' }),
]);

/** Attribute preset short Chinese labels for the preset row. */
const PRESET_SHORT_LABELS = Object.freeze({
	'all-rounder': '万事通',
	standard: '标准',
	specialized: '特化型',
});

/** New 5-step creation flow (no bonds step). */
export const CREATE_STEPS = Object.freeze([
	Object.freeze({ id: 'classes', title: '职业' }),
	Object.freeze({ id: 'skills', title: '技能与子项' }),
	Object.freeze({ id: 'attributes', title: '属性' }),
	Object.freeze({ id: 'equipment', title: '装备' }),
	Object.freeze({ id: 'concept', title: '人设' }),
]);

/** Advance-mode step metadata (milestone step is appended conditionally). */
const ADVANCE_STEP_CLASS = Object.freeze({ id: 'advance-class', title: '选职业 (+1)' });
const ADVANCE_STEP_SKILL = Object.freeze({ id: 'advance-skill', title: '选技能/法术' });
const ADVANCE_STEP_MILESTONE = Object.freeze({ id: 'advance-milestone', title: '里程碑' });

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

/**
 * @param {unknown} value
 * @returns {string}
 */
function toText(value) {
	if (value === null || value === undefined) return '';
	return String(value).trim();
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function toInt(value, fallback = 0) {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.trunc(num);
}

/**
 * Deep clone plain data (arrays / plain objects / primitives).
 * @param {unknown} value
 * @returns {unknown}
 */
function cloneDeep(value) {
	if (Array.isArray(value)) return value.map(cloneDeep);
	if (value && typeof value === 'object' && !(value instanceof Date)) {
		const out = {};
		for (const [key, entry] of Object.entries(value)) out[key] = cloneDeep(entry);
		return out;
	}
	return value;
}

/**
 * Read a numeric field (`{ value }` or plain number).
 * @param {unknown} field
 * @returns {number}
 */
function readNumberField(field) {
	if (field && typeof field === 'object' && 'value' in field) return toInt(field.value, 0);
	return toInt(field, 0);
}

/**
 * Read a string field (`{ value }` or plain string).
 * @param {unknown} field
 * @returns {string}
 */
function readStringField(field) {
	if (field && typeof field === 'object' && 'value' in field) return toText(field.value);
	return toText(field);
}

/**
 * Read a boolean-ish field (`{ value }` or plain).
 * @param {unknown} field
 * @returns {boolean}
 */
function readBoolField(field) {
	if (field && typeof field === 'object' && 'value' in field) return Boolean(field.value);
	return Boolean(field);
}

/**
 * Cost in Zenit of an equipment entry (0 when unknown).
 * @param {Object | null | undefined} entry
 * @returns {number}
 */
function equipmentCostOf(entry) {
	if (!entry) return 0;
	return readNumberField(entry.system?.cost);
}

/**
 * Whether a weapon's handedness is two-handed.
 * @param {Object | null | undefined} weapon
 * @returns {boolean}
 */
function isTwoHanded(weapon) {
	return readStringField(weapon?.system?.hands) === 'two-handed';
}

/**
 * Whether an equipment entry is a "martial" (武艺 ♦) item.
 * @param {Object | null | undefined} entry
 * @returns {boolean}
 */
function isMartial(entry) {
	return isMartialEquipment(entry);
}

/**
 * Required martial benefit key for an equipment entry.
 * @param {Object | null | undefined} entry
 * @returns {"melee"|"ranged"|"armor"|"shields"|null}
 */
function requiredMartialBenefit(entry) {
	if (!isMartial(entry)) return null;
	if (entry.type === 'armor') return 'armor';
	if (entry.type === 'shield') return 'shields';
	if (entry.type === 'weapon') return readStringField(entry.system?.type) === 'ranged' ? 'ranged' : 'melee';
	return null;
}

/**
 * Free benefit tags (`HP+5`, `MP+5`, `IP+2`, martial & ritual tags) for a class entry.
 * @param {Object} entry
 * @returns {string[]}
 */
function classBenefitTags(entry) {
	const benefits = computeFreeBenefits([entry]);
	const tags = [];
	if (benefits.hp) tags.push(`HP+${benefits.hp}`);
	if (benefits.mp) tags.push(`MP+${benefits.mp}`);
	if (benefits.ip) tags.push(`IP+${benefits.ip}`);
	if (benefits.martials.melee) tags.push('武艺·近战');
	if (benefits.martials.shields) tags.push('武艺·盾牌');
	if (benefits.martials.ranged) tags.push('武艺·远程');
	if (benefits.martials.armor) tags.push('武艺·防具');
	if (benefits.rituals.length) tags.push('仪式学派');
	return tags;
}

/**
 * Group skills keyed by class bucket.
 * @param {Object} catalog
 * @returns {Map<string, Object[]>}
 */
function skillsByClassOf(catalog) {
	return catalog?.skillsByClass instanceof Map ? catalog.skillsByClass : new Map();
}

/**
 * Group spells keyed by class bucket.
 * @param {Object} catalog
 * @returns {Map<string, Object[]>}
 */
function spellsByClassOf(catalog) {
	return catalog?.spellsByClass instanceof Map ? catalog.spellsByClass : new Map();
}

/**
 * Resolve the bucket key used by `skillsByClass` for a class entry.
 * @param {Object} classEntry
 * @param {Object} catalog
 * @returns {string}
 */
function bucketOfClassEntry(classEntry, catalog) {
	const candidate = normalizeFuid(classEntry?.fuid || classEntry?.name || '');
	const map = skillsByClassOf(catalog);
	if (candidate && map.has(candidate)) return candidate;
	const slug = candidate.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
	if (slug && map.has(slug)) return slug;
	return candidate;
}

/**
 * Skills belonging to a selected class (prefers `skillsByClass`, falls back to `classValue`).
 * @param {Object} catalog
 * @param {Object | null | undefined} classEntry
 * @returns {Object[]}
 */
function skillsForClassEntry(catalog, classEntry) {
	if (!classEntry) return [];
	const bucket = bucketOfClassEntry(classEntry, catalog);
	const grouped = bucket ? (skillsByClassOf(catalog).get(bucket) ?? []) : [];
	if (grouped.length) return grouped.filter((skill) => skill.type === 'skill');
	const fuid = normalizeFuid(classEntry.fuid);
	return (catalog?.skills ?? []).filter((skill) => skill.type === 'skill' && normalizeFuid(skill.classValue) === fuid);
}

/**
 * Spells belonging to a selected class (prefers `spellsByClass`, falls back to `classValue`).
 * @param {Object} catalog
 * @param {Object | null | undefined} classEntry
 * @returns {Object[]}
 */
function spellsForClassEntry(catalog, classEntry) {
	if (!classEntry) return [];
	const bucket = bucketOfClassEntry(classEntry, catalog);
	const grouped = bucket ? (spellsByClassOf(catalog).get(bucket) ?? []) : [];
	if (grouped.length) return grouped;
	const fuid = normalizeFuid(classEntry.fuid);
	return (catalog?.spells ?? []).filter((spell) => normalizeFuid(spell.classValue) === fuid);
}

/**
 * Pool of spells for the Tinkerer Magisphere sub-choice (Elementalist / Entropist / Spiritist).
 * @param {Object} catalog
 * @returns {Object[]}
 */
function magisphereSpellPool(catalog) {
	const allowed = new Set(['elementalist', 'entropist', 'spiritist']);
	const seen = new Set();
	const out = [];
	const pushFrom = (entry) => {
		if (!entry || seen.has(entry.key)) return;
		const classFuid = normalizeFuid(entry.classValue);
		if (!allowed.has(classFuid)) return;
		seen.add(entry.key);
		out.push(entry);
	};
	const spells = Array.isArray(catalog?.spells) ? catalog.spells : [];
	for (const spell of spells) pushFrom(spell);
	return out;
}

/**
 * Resolve a catalog entry from a draft key or FUID (`byKey` first, then FUID lookup).
 * @param {Object} catalog
 * @param {string} key
 * @param {string} [listName]
 * @returns {Object | undefined}
 */
function resolveEntry(catalog, key, listName) {
	const clean = toText(key);
	if (!clean) return undefined;
	const direct = catalog?.byKey?.get(clean);
	if (direct) return direct;
	const target = normalizeFuid(clean);
	const pools = listName
		? [catalog?.[listName] ?? []]
		: [
				catalog?.classes ?? [],
				catalog?.skills ?? [],
				catalog?.spells ?? [],
				catalog?.arcana ?? [],
				catalog?.gadgets ?? [],
				catalog?.heroics ?? [],
				catalog?.weapons ?? [],
				catalog?.armors ?? [],
				catalog?.shields ?? [],
			];
	for (const pool of pools) {
		const found = findEntryByFuid(pool, target);
		if (found) return found;
	}
	return undefined;
}

/**
 * Resolve an Arcanum entry from a catalog key or FUID.
 * @param {Object} catalog
 * @param {string} keyOrFuid
 * @returns {Object | undefined}
 */
function resolveArcanaEntry(catalog, keyOrFuid) {
	const direct = resolveEntry(catalog, keyOrFuid, 'arcana');
	if (direct) return direct;
	return resolveEntry(catalog, keyOrFuid, 'skills');
}

/**
 * Find a gadget track's `classFeature` entry in the catalog.
 * @param {Object} catalog
 * @param {string} track
 * @returns {Object | undefined}
 */
function gadgetEntryForTrack(catalog, track) {
	const targetFuid = `gadget-${track}`;
	const pool = Array.isArray(catalog?.gadgets) ? catalog.gadgets : [];
	return (
		pool.find((entry) => normalizeFuid(entry?.fuid) === targetFuid) ??
		pool.find((entry) => normalizeFuid(entry?.name) === `${track}`)
	);
}

/**
 * Arcanum domain tags (`domains` string in `system.data.domains`, comma separated).
 * @param {Object} arcEntry
 * @returns {string[]}
 */
function arcanaDomainTags(arcEntry) {
	const raw = arcEntry?.system?.data?.domains ?? arcEntry?.system?.domains ?? '';
	const list = Array.isArray(raw) ? raw : String(raw).split(',');
	const tags = list
		.map((part) => toText(part))
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1));
	return tags.length ? tags : ['秘术契约'];
}

/**
 * Format a Chinese tags summary for a spell option: MP cost, target, duration, roll style.
 * @param {Object} spell
 * @returns {string[]}
 */
function spellTags(spell) {
	const system = spell?.system ?? {};
	const mpCost = system.mpCost !== undefined ? readNumberField(system.mpCost) : readNumberField(system.cost?.amount);
	const targetRule = readStringField(system.targeting?.rule) || readStringField(system.target) || toText(system.target);
	const maxTargets = readNumberField(system.maxTargets !== undefined ? system.maxTargets : system.targeting?.max);
	let targetLabel = '单体';
	if (targetRule === 'self') targetLabel = '自身';
	else if (targetRule === 'special') targetLabel = '特殊';
	else if (maxTargets > 1) targetLabel = `至多${maxTargets}目标`;
	else if (targetRule === 'multiple') targetLabel = '群体';
	const durationRaw = readStringField(system.duration).toLowerCase();
	const durationLabel = durationRaw === 'scene' ? '场景' : '瞬间';
	const offensive = readBoolField(system.isOffensive) || readBoolField(system.hasRoll);
	return [`MP ${mpCost}`, targetLabel, durationLabel, offensive ? '⚡攻' : '辅助免骰'];
}

/**
 * Concise formula summary for a spell option `detail`.
 * @param {Object} spell
 * @returns {string}
 */
function spellFormulaSummary(spell) {
	const system = spell?.system ?? {};
	const rollDamage = readNumberField(system.rollInfo?.damage?.value ?? system.damage);
	const attrPrimary = readStringField(system.rollInfo?.attributes?.primary).toUpperCase() || 'INS';
	const attrSecondary = readStringField(system.rollInfo?.attributes?.secondary).toUpperCase() || 'WLP';
	if (rollDamage > 0) return `${attrPrimary}+${attrSecondary} · 伤害 +${rollDamage}`;
	if (readBoolField(system.isOffensive)) return `${attrPrimary}+${attrSecondary} · 魔法攻击`;
	return spell?.sourceLabel ?? '';
}

/**
 * Compute skill SL for a specific FUID inside a class's skill map.
 * @param {Object} skillMap
 * @param {Object} catalog
 * @param {string[]} fuidList
 * @returns {number}
 */
function classSkillSlForFuids(skillMap, catalog, fuidList) {
	let sl = 0;
	for (const [skillKey, value] of Object.entries(skillMap ?? {})) {
		const num = toInt(value, 0);
		if (num <= 0) continue;
		const skillEntry = catalog?.byKey?.get(skillKey);
		const fuid = normalizeFuid(skillEntry?.fuid ?? (!String(skillKey).includes(':') ? skillKey : ''));
		if (fuidList.includes(fuid)) sl = Math.max(sl, num);
	}
	return sl;
}

/**
 * Legal creation dice sizes for a preset (`standard` -> [6,8,10], `specialized` -> [6,10],
 * `all-rounder` -> [8], unset -> [6,8,10]). Never includes 12.
 * @param {string} presetId
 * @returns {number[]}
 */
function legalCreateDiceForPreset(presetId) {
	const preset = ATTRIBUTE_PRESETS.find((entry) => entry.id === normalizeFuid(presetId));
	if (!preset) return [...CREATE_DIE_SIZES];
	const unique = [...new Set(preset.dice.filter((die) => CREATE_DIE_SIZES.includes(die)))].sort((a, b) => a - b);
	return unique.length ? unique : [...CREATE_DIE_SIZES];
}

// ---------------------------------------------------------------------------
// step lists
// ---------------------------------------------------------------------------

/**
 * Build the step metadata list for the given mode.
 *
 * @param {Object | null | undefined} rawDraft
 * @param {"create"|"advance"} mode
 * @param {Object | null | undefined} actor
 * @param {Object} catalog
 * @returns {Array<{ id: string, title: string, optional?: boolean, state?: "done"|"todo"|"blocked" }>}
 */
export function getSteps(rawDraft, mode, actor, catalog) {
	if (mode === 'advance' && actor) {
		const base = [ADVANCE_STEP_CLASS, ADVANCE_STEP_SKILL];
		if (advanceNeedsMilestone(rawDraft, actor, catalog)) base.push(ADVANCE_STEP_MILESTONE);
		const issues = validateAdvanceDraft(rawDraft, actor, catalog);
		return base.map((step) => {
			const stepIssues = issues.filter((issue) => issue.stepId === step.id);
			const state = stepIssues.some((issue) => issue.severity === 'error')
				? 'blocked'
				: stepIssues.some((issue) => issue.severity === 'warning')
					? 'todo'
					: 'done';
			return { ...step, state };
		});
	}

	const draft = normalizeCreateDraft(rawDraft);
	const issues = validateCreateDraft(draft, catalog);
	return CREATE_STEPS.map((step) => {
		const stepIssues = issues.filter((issue) => issue.stepId === step.id);
		const state = stepIssues.some((issue) => issue.severity === 'error')
			? 'blocked'
			: stepIssues.some((issue) => issue.severity === 'warning')
				? 'todo'
				: 'done';
		return { ...step, state };
	});
}

/**
 * Whether the advancement flow needs the milestone step.
 * @param {unknown} draft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {boolean}
 */
function advanceNeedsMilestone(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const normalized = normalizeAdvanceDraft(draft, actor);
	const target = resolveAdvanceTargetClass(actorCtx, normalized, catalog);
	return target.nextClassLevel >= CLASS_MAX_LEVEL || actorCtx.nextLevel === 20 || actorCtx.nextLevel === 40;
}

// ---------------------------------------------------------------------------
// shared note / resolution helpers
// ---------------------------------------------------------------------------

/**
 * @param {"info"|"warn"} tone
 * @param {string} text
 */
function note(tone, text) {
	return { tone, text };
}

/**
 * Resolve an advance-draft skill reference against the actor's skills.
 * @param {Object} actorCtx
 * @param {Object} draft Normalized advance draft.
 * @param {Object} catalog
 * @returns {{ mode: "existing"|"new"|"none", skill: Object | null, entry: Object | null }}
 */
function resolveAdvanceSkill(actorCtx, draft, catalog) {
	if (draft.targetSkillId && draft.skillMode !== 'new') {
		const existing = (actorCtx.skills ?? []).find((skill) => skill.id === draft.targetSkillId);
		if (existing) {
			return {
				mode: 'existing',
				skill: existing,
				entry: resolveEntry(catalog, existing.fuid, 'skills') ?? resolveEntry(catalog, existing.name, 'skills') ?? null,
			};
		}
	}
	if (draft.newSkillKey) {
		return { mode: 'new', skill: null, entry: resolveEntry(catalog, draft.newSkillKey, 'skills') ?? null };
	}
	if (draft.targetSkillId) {
		const existing = (actorCtx.skills ?? []).find((skill) => skill.id === draft.targetSkillId);
		if (existing) {
			return {
				mode: 'existing',
				skill: existing,
				entry: resolveEntry(catalog, existing.fuid, 'skills') ?? null,
			};
		}
	}
	return { mode: 'none', skill: null, entry: null };
}

/**
 * Resolve the class targeted by an advance draft.
 * @param {Object} actorCtx
 * @param {Object} draft Normalized advance draft.
 * @param {Object} catalog
 * @returns {{ existingClass: Object | null, newClassEntry: Object | null, effective: Object | null, nextClassLevel: number }}
 */
function resolveAdvanceTargetClass(actorCtx, draft, catalog) {
	const existingClass = (actorCtx.classes ?? []).find((cls) => cls.id === draft.targetClassId) ?? null;
	const newClassEntry = draft.newClassKey ? (resolveEntry(catalog, draft.newClassKey, 'classes') ?? null) : null;
	if (existingClass) {
		const catalogEntry = (catalog?.classes ?? []).find((entry) => normalizeFuid(entry.fuid) === normalizeFuid(existingClass.fuid));
		return {
			existingClass,
			newClassEntry: null,
			effective: { fuid: existingClass.fuid, name: existingClass.name, icon: catalogEntry?.img ?? '' },
			nextClassLevel: existingClass.level + 1,
		};
	}
	if (newClassEntry) {
		return { existingClass: null, newClassEntry, effective: { fuid: newClassEntry.fuid, name: newClassEntry.name }, nextClassLevel: 1 };
	}
	return { existingClass: null, newClassEntry: null, effective: null, nextClassLevel: 0 };
}

// ---------------------------------------------------------------------------
// describeStep — create
// ---------------------------------------------------------------------------

/**
 * Step 1: classes (collapsible 20 classic archetypes + 15-class allocation).
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeClassesStep(draft, catalog) {
	const allClasses = Array.isArray(catalog?.classes) ? catalog.classes : [];
	const splitCore = allClasses.length > 15;
	const primaryClasses = splitCore ? allClasses.filter((entry) => CORE_CLASS_FUIDS.has(normalizeFuid(entry.fuid))) : allClasses;
	const extraClasses = splitCore ? allClasses.filter((entry) => !CORE_CLASS_FUIDS.has(normalizeFuid(entry.fuid))) : [];

	const selectedMap = draft.classes ?? {};
	const totalAssigned = Object.values(selectedMap).reduce((sum, value) => sum + Math.max(0, toInt(value, 0)), 0);
	const remaining = STARTING_LEVEL - totalAssigned;
	const selectedEntries = Object.keys(selectedMap)
		.map((key) => catalog?.byKey?.get(key))
		.filter((entry) => entry && toInt(selectedMap[entry.key], 0) > 0);
	const selectedClassKeys = new Set(selectedEntries.map((entry) => entry.key));

	const archetypeOptions = CLASSIC_ARCHETYPES.map((archetype) => {
		const resolved = resolveArchetype(archetype.id, catalog);
		const isActive = archetype.id === draft.archetypeId;
		const hasAllClasses = Object.keys(resolved.patch.classes).length === archetype.classes.length;
		const archetypeIcon = `${STATIC_ROOT}/compendium/archetypes/${archetype.id}.png`;
		const iconProps = resolveIconProps({ img: archetypeIcon, name: archetype.labelEn, fuid: archetype.id }, 'class');
		const tags = archetype.classes.map((classRef) => {
			const entry = findEntryByFuid(allClasses, classRef.fuid);
			return `${entry?.name ?? classRef.fuid} ${classRef.level}`;
		});
		const option = {
			id: archetype.id,
			label: `${archetype.labelZh}（${archetype.labelEn}）`,
			detail: ATTRIBUTE_PRESETS.find((p) => p.id === archetype.preset)?.label ?? archetype.preset,
			tags,
			tooltip: buildArchetypeTooltip(archetype, allClasses),
			...iconProps,
			intent: { actionId: `apply-archetype:${archetype.id}` },
			...(isActive ? { badge: '已套用' } : {}),
		};
		if (!hasAllClasses) {
			option.disabled = true;
			option.reason = '当前合集包缺少该搭配的职业，无法套用';
		}
		return option;
	});

	const buildClassItems = (list) =>
		list.map((entry) => {
			const value = toInt(selectedMap[entry.key], 0);
			const atMax = value >= MAX_CLASS_LEVEL;
			const atBudget = remaining <= 0 && value === 0;
			const atClassCountLimit = value === 0 && selectedClassKeys.size >= MAX_CLASSES;
			let reason = '';
			if (atMax) reason = '单职业最多 4 级';
			else if (!atBudget && atClassCountLimit) reason = '起始最多选择 3 个职业';
			return {
				id: entry.key,
				label: displayEntryName(entry),
				detail: entry.sourceLabel,
				tooltip: buildClassTooltip(entry),
				...resolveIconProps(entry, 'class'),
				tags: classBenefitTags(entry),
				value,
				cost: 1,
				max: MAX_CLASS_LEVEL,
				canInc: !atMax && remaining > 0 && !atClassCountLimit,
				canDec: value > 0,
				reason,
			};
		});

	const blocks = [
		{
			kind: 'choice',
			path: 'archetypeId',
			title: '经典职业搭配（20 套）',
			variant: 'archetypes',
			collapsible: { key: 'classic-archetypes', defaultCollapsed: true },
			queryKey: 'archetypes',
			selected: draft.archetypeId ? [String(draft.archetypeId)] : [],
			options: archetypeOptions,
		},
		{
			kind: 'allocate',
			path: 'classes',
			title: '职业等级分配',
			budget: { label: '职业等级', mode: 'slots', remaining, total: STARTING_LEVEL, text: `已选 ${totalAssigned} / ${STARTING_LEVEL} 级` },
			items: buildClassItems(primaryClasses),
		},
	];

	if (extraClasses.length > 0) {
		blocks.push({
			kind: 'allocate',
			path: 'classes',
			title: '扩展 / 自定义职业（可选）',
			budget: { label: '职业等级', mode: 'slots', remaining, total: STARTING_LEVEL, text: `已选 ${totalAssigned} / ${STARTING_LEVEL} 级` },
			items: buildClassItems(extraClasses),
		});
	}

	const notes = [];
	if (selectedEntries.length > 0) {
		const totalLv = Object.values(draft.classes ?? {}).reduce((sum, lv) => sum + toInt(lv, 0), 0);
		if (totalLv !== STARTING_LEVEL) notes.push(note('info', `当前职业总等级 ${totalLv} / ${STARTING_LEVEL}。`));
	} else {
		notes.push(note('info', '尚未选择职业：分配 5 级到 2–3 个职业，或展开套用经典搭配。'));
	}

	return { blocks, notes };
}

/**
 * Step 2: skills per selected class with nested class sub-choices (spells, arcanum, chimerist
 * attribute, tinkerer gadgets + magisphere spells, faithful companion note).
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeSkillsStep(draft, catalog) {
	const skillsByClass = skillsByClassOf(catalog);
	const blocks = [];
	const notes = [];
	const selectedClassKeys = Object.entries(draft.classes ?? {})
		.filter(([, level]) => toInt(level, 0) > 0)
		.map(([key]) => key);

	for (const classKey of selectedClassKeys) {
		const classEntry = catalog?.byKey?.get(classKey);
		const classLevel = toInt(draft.classes[classKey], 0);
		const className = classEntry ? displayEntryName(classEntry) : classKey;
		const classSkills = skillsForClassEntry(catalog, classEntry);
		const skillMap = draft.skills?.[classKey] ?? {};
		const usedSl = Object.values(skillMap).reduce((sum, value) => sum + Math.max(0, toInt(value, 0)), 0);
		const remaining = classLevel - usedSl;

		blocks.push({
			kind: 'allocate',
			path: `skills.${classKey}`,
			title: `${className} · 技能`,
			budget: { label: `${className} 技能点`, mode: 'slots', remaining, total: classLevel, text: `已分配 ${usedSl} / ${classLevel} 点` },
			items: classSkills.map((skill) => {
				const value = toInt(skillMap[skill.key], 0);
				const max = readNumberField(skill.system?.level?.max) || 10;
				const atMax = value >= max;
				const skillFuid = normalizeFuid(skill.fuid);
				const tags = [`★${max}`];
				if (SPELLCASTING_SKILL_FUIDS.has(skillFuid)) tags.push('施法');
				if (skillFuid.startsWith('ritual-')) tags.push('仪式');
				return {
					id: skill.key,
					label: displayEntryName(skill),
					detail: skill.sourceLabel,
					tooltip: buildSkillTooltip(skill, max),
					...resolveIconProps(skill, 'skill'),
					tags,
					value,
					cost: 1,
					max,
					canInc: !atMax && remaining > 0,
					canDec: value > 0,
					reason: atMax ? '已达技能等级上限' : '',
				};
			}),
		});

		// Sub-choice: spellcasting spells.
		const spellcastingSl = classSkillSlForFuids(skillMap, catalog, [...SPELLCASTING_SKILL_FUIDS]);
		if (spellcastingSl > 0) {
			const pool = spellsForClassEntry(catalog, classEntry);
			const classSpellKeys = new Set(pool.map((spell) => spell.key));
			const selectedSpells = (draft.spells ?? [])
				.map((key) => resolveEntry(catalog, key, 'spells')?.key ?? key)
				.filter((key) => classSpellKeys.has(key));
			blocks.push({
				kind: 'choice',
				path: 'spells',
				variant: 'nested spells',
				title: `${className} · 法术`,
				multiple: true,
				max: spellcastingSl,
				queryKey: `spells:${classKey}`,
				selected: [...new Set(selectedSpells)],
				options: pool.map((spell) => ({
					id: spell.key,
					label: displayEntryName(spell),
					detail: spellFormulaSummary(spell),
					tooltip: buildSpellTooltip(spell),
					...resolveIconProps(spell, 'spell'),
					tags: spellTags(spell),
					intent: { actionId: `toggle-spell:${spell.key}` },
				})),
			});
		}

		// Sub-choice: Arcanist Arcanum pick (bind-and-summon SL >= 1).
		if (classSkillSlForFuids(skillMap, catalog, ['bind-and-summon']) >= 1) {
			const arcanaPool = Array.isArray(catalog?.arcana) ? catalog.arcana : [];
			const selectedArc = draft.arcanumKey ? resolveArcanaEntry(catalog, draft.arcanumKey) : undefined;
			blocks.push({
				kind: 'choice',
				path: 'arcanumKey',
				variant: 'nested',
				title: `${className} · 契约秘术（Arcanum）`,
				selected: selectedArc?.key ? [selectedArc.key] : draft.arcanumKey ? [draft.arcanumKey] : [],
				options: arcanaPool.map((arc) => ({
					id: arc.key,
					label: displayEntryName(arc),
					detail: arc.sourceLabel,
					tooltip: buildFeatureTooltip(arc, '秘术师契约秘术'),
					...resolveIconProps(arc, 'arcanum'),
					tags: arcanaDomainTags(arc),
					intent: { actionId: `set-arcanum:${arc.key}` },
				})),
			});
		}

		// Sub-choice: Chimerist casting attribute (spell-mimic / ritual-chimerism SL >= 1).
		if (classSkillSlForFuids(skillMap, catalog, ['spell-mimic', 'ritual-chimerism']) >= 1) {
			blocks.push({
				kind: 'choice',
				path: 'chimeristAttr',
				variant: 'nested',
				title: `${className} · 奇美拉施法属性`,
				selected: draft.chimeristAttr ? [draft.chimeristAttr] : [],
				options: CHIMERIST_ATTR_OPTIONS.map((option) => ({
					id: option.id,
					label: option.label,
					detail: option.detail,
					icon: ATTRIBUTE_ICON_PATHS[option.id],
					intent: { actionId: `set-chimerist-attr:${option.id}` },
				})),
			});
		}

		// Sub-choice: Tinkerer Gadget tracks (gadgets SL >= 1) + Magisphere spells when Magitech >= 3.
		const gadgetsSl = classSkillSlForFuids(skillMap, catalog, ['gadgets']);
		if (gadgetsSl >= 1) {
			const alchemy = toInt(draft.gadgets?.alchemy, 0);
			const infusion = toInt(draft.gadgets?.infusion, 0);
			const magitech = toInt(draft.gadgets?.magitech, 0);
			const usedGadgets = alchemy + infusion + magitech;
			const gadgetsRem = gadgetsSl - usedGadgets;
			const trackHints = { alchemy: '药水调配', infusion: '武器/防具临时注入', magitech: '3 点解锁魔球法术' };
			blocks.push({
				kind: 'allocate',
				path: 'gadgets',
				variant: 'nested',
				title: `${className} · 小发明分支（Gadgets）`,
				budget: { label: '小发明点数', mode: 'slots', remaining: gadgetsRem, total: gadgetsSl, text: `已投入 ${usedGadgets} / ${gadgetsSl} 点` },
				items: GADGET_TRACKS.map((track) => {
					const value = toInt(draft.gadgets?.[track], 0);
					const gadgetEntry = gadgetEntryForTrack(catalog, track);
					const iconProps = gadgetEntry
						? resolveIconProps(gadgetEntry, 'gadget')
						: { icon: GADGET_TRACK_ICON_PATHS[track] };
					return {
						id: track,
						label: GADGET_TRACK_LABELS[track],
						detail: trackHints[track],
						tooltip: buildFeatureTooltip(gadgetEntry, `${GADGET_TRACK_LABELS[track]}：${trackHints[track]}`),
						...iconProps,
						tags: [],
						value,
						cost: 1,
						max: 3,
						canInc: value < 3 && gadgetsRem > 0,
						canDec: value > 0,
						reason: value >= 3 ? '单项最多投入 3 点' : '',
					};
				}),
			});

			if (magitech >= 3) {
				const pool = magisphereSpellPool(catalog);
				const poolKeys = new Set(pool.map((spell) => spell.key));
				const selectedMagi = (draft.magisphereSpells ?? [])
					.map((key) => resolveEntry(catalog, key, 'spells')?.key ?? key)
					.filter((key) => poolKeys.has(key));
				blocks.push({
					kind: 'choice',
					path: 'magisphereSpells',
					multiple: true,
					max: 3,
					variant: 'nested spells',
					title: `${className} · 魔球法术（选 3 个）`,
					queryKey: 'magisphere-spells',
					selected: [...new Set(selectedMagi)],
					options: pool.map((spell) => ({
						id: spell.key,
						label: displayEntryName(spell),
						detail: spellFormulaSummary(spell),
						tooltip: buildSpellTooltip(spell),
						...resolveIconProps(spell, 'spell'),
						tags: spellTags(spell),
					})),
				});
			}
		}

		// Wayfarer Faithful Companion note (companion built together after creation).
		if (classSkillSlForFuids(skillMap, catalog, ['faithful-companion']) >= 1) {
			notes.push(note('info', `${className}：忠实伙伴（Faithful Companion）的 Lv.5 伙伴将在角色创建完成后与全队一起构建。`));
		}
	}

	// Custom user/world skills without a class bucket (exclude arcana/gadgets/handouts handled above).
	const arcanaAndGadgetKeys = new Set([...(catalog?.arcana ?? []), ...(catalog?.gadgets ?? [])].map((entry) => entry.key));
	const customSkills = (skillsByClass.get(CUSTOM_CLASS_BUCKET) ?? []).filter(
		(skill) => skill.type === 'skill' && !arcanaAndGadgetKeys.has(skill.key) && !/^\[handout/i.test(skill.name),
	);
	if (customSkills.length > 0) {
		const selectedCustom = [];
		for (const skill of customSkills) {
			for (const map of Object.values(draft.skills ?? {})) {
				if (map && toInt(map[skill.key], 0) > 0) {
					selectedCustom.push(skill.key);
					break;
				}
			}
		}
		blocks.push({
			kind: 'choice',
			path: 'skills.__custom__',
			title: '未归类自定义技能',
			collapsible: { key: 'custom-skills', defaultCollapsed: true },
			multiple: true,
			selected: selectedCustom,
			options: customSkills.map((skill) => ({
				id: skill.key,
				label: displayEntryName(skill),
				detail: skill.sourceLabel,
				tooltip: buildSkillTooltip(skill, readNumberField(skill.system?.level?.max) || 10),
				...resolveIconProps(skill, 'skill'),
			})),
		});
	}

	if (selectedClassKeys.length === 0) {
		notes.push(note('warn', '请先在「职业」步骤选择职业，再分配技能点。'));
	} else {
		for (const classKey of selectedClassKeys) {
			const classEntry = catalog?.byKey?.get(classKey);
			const classLevel = toInt(draft.classes[classKey], 0);
			const used = Object.values(draft.skills?.[classKey] ?? {}).reduce((sum, value) => sum + Math.max(0, toInt(value, 0)), 0);
			if (used !== classLevel) {
				notes.push(note('warn', `${classEntry ? displayEntryName(classEntry) : classKey}：技能点已用 ${used} / ${classLevel}。`));
			}
		}
	}

	return { blocks, notes };
}

/**
 * Derive short attribute cues from chosen classes, skills and spells.
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {string}
 */
function buildAttributeCues(draft, catalog) {
	const scores = { dex: 0, ins: 0, mig: 0, wlp: 0 };
	const reasons = { dex: new Set(), ins: new Set(), mig: new Set(), wlp: new Set() };
	const add = (key, weight, why) => {
		scores[key] += weight;
		reasons[key].add(why);
	};

	for (const classKey of Object.keys(draft.classes ?? {})) {
		if (toInt(draft.classes[classKey], 0) <= 0) continue;
		const classEntry = catalog?.byKey?.get(classKey);
		const fuid = normalizeFuid(classEntry?.fuid);
		if (['elementalist', 'entropist', 'spiritist', 'arcanist', 'orator', 'loremaster'].includes(fuid)) {
			add('ins', 2, '施法/学识');
			add('wlp', 1, 'MP 与魔防');
		} else if (fuid === 'chimerist') {
			add(draft.chimeristAttr === 'mig' ? 'mig' : 'ins', 2, '奇美拉施法');
			add('wlp', 2, '奇美拉施法');
		} else if (['sharpshooter', 'rogue'].includes(fuid)) {
			add('dex', 2, '远程/灵巧');
		} else if (fuid === 'tinkerer') {
			add('ins', 1, '魔科');
			add('dex', 1, '器械');
		} else if (fuid && fuid !== 'wayfarer') {
			add('mig', 2, '近战/生命');
		}
	}

	for (const skillMap of Object.values(draft.skills ?? {})) {
		for (const [skillKey, slRaw] of Object.entries(skillMap ?? {})) {
			if (toInt(slRaw, 0) <= 0) continue;
			const skillEntry = catalog?.byKey?.get(skillKey);
			const fuid = normalizeFuid(skillEntry?.fuid);
			if (SPELLCASTING_SKILL_FUIDS.has(fuid)) {
				add('ins', 1, '魔法检定');
				add('wlp', 1, 'MP');
			}
			if (fuid === 'fortress') add('mig', 1, 'HP 加成');
			if (fuid === 'dodge') add('dex', 1, '物防加成');
		}
	}

	if ((draft.spells ?? []).length > 0 || (draft.magisphereSpells ?? []).length > 0) {
		add('ins', 1, '法术');
		add('wlp', 1, '法术');
	}

	const ranked = ATTRIBUTE_KEYS.filter((key) => scores[key] > 0).sort((a, b) => scores[b] - scores[a]);
	if (!ranked.length) {
		return '属性提示：近战看力量 MIG / 灵巧 DEX，远程看灵巧 DEX，施法看洞察 INS 与意志 WLP；可选标准、万事通或特化型阵型。';
	}
	const parts = ranked.slice(0, 3).map((key) => `${ATTRIBUTE_LABELS[key]}（${[...reasons[key]].slice(0, 2).join('、')}）`);
	return `属性提示（按所选职业/技能/法术）：${parts.join('、')}。`;
}

/**
 * Step 3: attributes (cues + 3-preset choice + 4 preset-legal attribute rows, never d12).
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeAttributesStep(draft, catalog) {
	const selectedPreset = toText(draft.attributes?.preset);
	const diceOptions = legalCreateDiceForPreset(selectedPreset);
	const blocks = [
		{
			kind: 'choice',
			path: 'attributes.preset',
			title: '属性阵型',
			variant: 'attr-presets',
			selected: selectedPreset ? [selectedPreset] : [],
			options: ATTRIBUTE_PRESETS.map((preset) => ({
				id: preset.id,
				label: PRESET_SHORT_LABELS[preset.id] ?? preset.label,
				detail: `d${preset.dice[0]} / d${preset.dice[1]} / d${preset.dice[2]} / d${preset.dice[3]}`,
				intent: { actionId: `apply-preset:${preset.id}` },
			})),
			actions: [{ id: 'reset-attr-preset', label: '恢复默认' }],
		},
	];

	for (const key of ATTRIBUTE_KEYS) {
		const current = toInt(draft.attributes?.[key], 0);
		blocks.push({
			kind: 'choice',
			path: `attributes.${key}`,
			title: ATTRIBUTE_LABELS[key] ?? key,
			variant: 'attr-row',
			selected: current > 0 ? [String(current)] : [],
			options: diceOptions.map((die) => ({
				id: String(die),
				label: `d${die}`,
				detail: `${ATTRIBUTE_LABELS[key]} 基础骰 d${die}`,
				icon: ATTRIBUTE_ICON_PATHS[key],
				intent: { actionId: `set-attr:${key}:${die}` },
			})),
		});
	}

	const notes = [note('info', buildAttributeCues(draft, catalog))];
	if (!selectedPreset) notes.push(note('warn', '尚未选择属性阵型。'));

	return { blocks, notes };
}

/**
 * Build accuracy / damage tags for a weapon.
 * @param {Object} weapon
 * @returns {{ accuracyLabel: string, damageLabel: string }}
 */
function weaponFormulaLabels(weapon) {
	const system = weapon?.system ?? {};
	const primary = readStringField(system.attributes?.primary).toUpperCase() || 'MIG';
	const secondary = readStringField(system.attributes?.secondary).toUpperCase() || 'DEX';
	const accuracy = readNumberField(system.accuracy);
	const accSuffix = accuracy === 0 ? '' : accuracy > 0 ? `+${accuracy}` : `${accuracy}`;
	const damage = readNumberField(system.damage);
	return {
		accuracyLabel: `【${primary}+${secondary}】${accSuffix}`,
		damageLabel: `+${damage} 伤害`,
	};
}

/**
 * Step 4: equipment (500Z budget, weapon allocate with dual-wield, armor/shield cards, starting roll).
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeEquipmentStep(draft, catalog) {
	const stats = computeDerivedStats(draft, catalog);
	const benefits = stats.benefits ?? computeFreeBenefits([]);
	const selectedWeaponSet = new Set(draft.equipment?.weapons ?? []);
	const isStartingShopEntry = (entry, selectedKey) => {
		if (selectedKey && entry?.key === selectedKey) return true;
		if (entry?.source && entry.source !== 'system') return true;
		const packId = String(entry?.packId ?? '').toLowerCase();
		if (packId.endsWith('rare-equipment') || packId.endsWith('skills')) return false;
		return true;
	};
	const weapons = (Array.isArray(catalog?.weapons) ? catalog.weapons : []).filter(
		(weapon) => !normalizeFuid(weapon.fuid).startsWith('unarmed-strike') && (selectedWeaponSet.has(weapon.key) || isStartingShopEntry(weapon, null)),
	);
	const armors = (Array.isArray(catalog?.armors) ? catalog.armors : []).filter((armor) => isStartingShopEntry(armor, draft.equipment?.armor));
	const shields = (Array.isArray(catalog?.shields) ? catalog.shields : []).filter((shield) => isStartingShopEntry(shield, draft.equipment?.shield));

	const selectedWeapons = draft.equipment?.weapons ?? [];
	const weaponCounts = new Map();
	for (const key of selectedWeapons) weaponCounts.set(key, (weaponCounts.get(key) ?? 0) + 1);

	const remaining = stats.remainingBudget;
	const spent = stats.spentZenit;

	const weaponsBlock = {
		kind: 'allocate',
		path: 'equipment.weapons',
		title: '武器',
		variant: 'weapons',
		budget: {
			label: '预算 500Z',
			remaining,
			total: STARTING_BUDGET,
			text: `预算 500Z · 已花 ${spent}Z · 剩余 ${Math.max(0, remaining)}Z`,
		},
		items: weapons.map((weapon) => {
			const weaponCost = equipmentCostOf(weapon);
			const required = requiredMartialBenefit(weapon);
			const blocked = Boolean(required) && !benefits.martials[required];
			const value = weaponCounts.get(weapon.key) ?? 0;
			const max = isTwoHanded(weapon) ? 1 : 2;
			const handsLabel = `${isTwoHanded(weapon) ? '双手' : '单手'}·${readStringField(weapon.system?.type) === 'ranged' ? '远程' : '近战'}`;
			const { accuracyLabel, damageLabel } = weaponFormulaLabels(weapon);
			const tags = [
				{ label: `${weaponCost}Z`, tone: 'price' },
				{ label: handsLabel },
				{ label: accuracyLabel, tone: 'formula' },
				{ label: damageLabel, tone: 'damage' },
			];
			if (isMartial(weapon)) tags.push({ label: '武艺 ♦' });

			let reason = '';
			if (blocked) reason = required === 'ranged' ? '需要武艺远程权限（远程 ♦）' : '需要武艺近战权限（近战 ♦）';
			else if (value >= max) reason = isTwoHanded(weapon) ? '双手武器限购 1 件' : '该武器最多购买 2 件';
			else if (remaining < weaponCost) reason = `预算不足（还需 ${weaponCost}Z）`;

			return {
				id: weapon.key,
				label: displayEntryName(weapon),
				group: WEAPON_GROUP_LABELS[readStringField(weapon.system?.category)] ?? '其他武器',
				detail: weapon.sourceLabel,
				tooltip: buildWeaponTooltip(weapon),
				...resolveIconProps(weapon, 'weapon'),
				value,
				cost: 1,
				max,
				canInc: !blocked && value < max && remaining >= weaponCost,
				canDec: value > 0,
				tags,
				reason,
			};
		}),
		actions: [{ id: 'clear-weapons', label: '清空武器' }],
	};

	const armorBlock = {
		kind: 'choice',
		path: 'equipment.armor',
		title: '防具',
		variant: 'equipment-cards',
		selected: [draft.equipment?.armor ?? 'none'],
		options: [
			{
				id: 'none',
				label: '无甲',
				icon: resolveIconProps(null, 'armor').icon,
				tags: ['0Z', '轻甲', 'DEF=DEX', 'M.DEF=INS'],
				intent: { actionId: 'set-armor:none' },
			},
			...armors.map((armor) => {
				const cost = equipmentCostOf(armor);
				const martial = isMartial(armor);
				const blocked = martial && !benefits.martials.armor;
				const defObj = armor.system?.def ?? {};
				const defVal = readNumberField(defObj);
				const defFixed = martial || defObj.attribute === '' || defObj.attribute === undefined || defObj.attribute === null;
				const mdefVal = readNumberField(armor.system?.mdef);
				const initVal = readNumberField(armor.system?.init);
				const tags = [
					`${cost}Z`,
					martial ? '重甲 ♦' : '轻甲',
					defFixed ? `固定 DEF ${defVal}` : `DEF=DEX${defVal === 0 ? '' : defVal > 0 ? `+${defVal}` : defVal}`,
					`M.DEF=INS${mdefVal === 0 ? '' : mdefVal > 0 ? `+${mdefVal}` : mdefVal}`,
				];
				if (initVal !== 0) tags.push(`先攻 ${initVal > 0 ? `+${initVal}` : initVal}`);
				const option = {
					id: armor.key,
					label: displayEntryName(armor),
					detail: armor.sourceLabel,
					tooltip: buildArmorTooltip(armor),
					...resolveIconProps(armor, 'armor'),
					tags,
					intent: { actionId: `set-armor:${armor.key}` },
				};
				if (blocked) {
					option.disabled = true;
					option.reason = '需要武艺防具权限（防具 ♦）';
				}
				return option;
			}),
		],
	};

	const shieldBlock = {
		kind: 'choice',
		path: 'equipment.shield',
		title: '盾牌',
		variant: 'equipment-cards',
		selected: [draft.equipment?.shield ?? 'none'],
		options: [
			{
				id: 'none',
				label: '无盾',
				icon: `${STATIC_ROOT}/icons/actions/action_guard.png`,
				tags: ['0Z', '物防 +0', '魔防 +0'],
				intent: { actionId: 'set-shield:none' },
			},
			...shields.map((shield) => {
				const cost = equipmentCostOf(shield);
				const blocked = isMartial(shield) && !benefits.martials.shields;
				const defVal = readNumberField(shield.system?.def);
				const mdefVal = readNumberField(shield.system?.mdef);
				const option = {
					id: shield.key,
					label: displayEntryName(shield),
					detail: shield.sourceLabel,
					tooltip: buildShieldTooltip(shield),
					...resolveIconProps(shield, 'shield'),
					tags: [`${cost}Z`, `物防 +${defVal}`, `魔防 +${mdefVal}`],
					intent: { actionId: `set-shield:${shield.key}` },
				};
				if (blocked) {
					option.disabled = true;
					option.reason = '需要武艺盾牌权限（盾牌 ♦）';
				}
				return option;
			}),
		],
	};

	const rollBlock = {
		kind: 'text',
		path: 'startingRoll',
		title: '起始资金（泽尼特）',
		hint: '投掷 2d6×10 或直接填写；未投掷仅作提醒，不影响出卡。',
		value: draft.startingRoll === null || draft.startingRoll === undefined ? '' : String(draft.startingRoll),
		placeholder: '例如：70',
		actions: [{ id: 'roll-starting-zenit', label: '掷初始资金 2d6×10', primary: true }],
	};

	const yesNo = (flag) => (flag ? '✓' : '✗');
	const martialSummary = `近战 ♦ ${yesNo(benefits.martials.melee)} / 盾牌 ♦ ${yesNo(benefits.martials.shields)} / 远程 ♦ ${yesNo(benefits.martials.ranged)} / 防具 ♦ ${yesNo(benefits.martials.armor)}`;
	const notes = [
		note('info', `起始预算 500Z（已花 ${spent}Z，剩余 ${Math.max(0, remaining)}Z）。`),
		note('info', `武艺权限：${martialSummary}`),
	];

	const hasTwoHandedWeapon = (stats.selectedEquipment?.weapons ?? []).some((weapon) => isTwoHanded(weapon));
	if (hasTwoHandedWeapon && stats.selectedEquipment?.shield) {
		notes.push(note('warn', '已选双手武器与盾牌：双手武器占用双手，盾牌不会同时装备到副手。'));
	}
	notes.push(note('info', `当前 DEF ${stats.def} · M.DEF ${stats.mdef} · 先攻 ${stats.init}`));
	if (stats.startingRoll === null || stats.startingRoll === undefined) {
		notes.push(note('warn', '尚未掷起始资金（2d6×10）——仅为提醒，可直接继续。'));
	}

	return { blocks: [weaponsBlock, armorBlock, shieldBlock, rollBlock], notes };
}

/**
 * Step 5: concept (name, pronouns, identity, theme quick-picks + custom, origin, stats summary).
 * No bonds blocks in the 5-step creation flow.
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeConceptStep(draft, catalog) {
	const stats = computeDerivedStats(draft, catalog);
	const blocks = [
		{
			kind: 'text',
			path: 'concept.name',
			title: '角色姓名',
			hint: '必填，显示在角色卡与聊天中。',
			value: String(draft.concept?.name ?? ''),
			placeholder: '例如：艾琳·夜歌',
			maxLength: 60,
		},
		{
			kind: 'text',
			path: 'concept.pronouns',
			title: '称谓',
			value: String(draft.concept?.pronouns ?? ''),
			placeholder: '她 / 他 / 其',
			maxLength: 40,
		},
		{
			kind: 'text',
			path: 'concept.identity',
			title: '身份',
			hint: '一句概括角色社会身份的话（升级时可触发角色弧光）。',
			value: String(draft.concept?.identity ?? ''),
			placeholder: '例如：流浪的魔导技师',
			maxLength: 120,
		},
		{
			kind: 'choice',
			path: 'concept.theme',
			title: '主题',
			selected: draft.concept?.theme ? [String(draft.concept.theme)] : [],
			options: RECOMMENDED_THEMES.map((theme) => ({
				id: theme.label,
				label: theme.label,
				detail: theme.detail,
				intent: { actionId: `set-theme:${theme.id}` },
			})),
		},
		{
			kind: 'text',
			path: 'concept.theme',
			title: '自定义主题',
			value: String(draft.concept?.theme ?? ''),
			placeholder: '例如：复仇 或 自定义主题',
			maxLength: 60,
		},
		{
			kind: 'text',
			path: 'concept.origin',
			title: '起源',
			value: String(draft.concept?.origin ?? ''),
			placeholder: '例如：被逐出工坊的学徒',
			maxLength: 200,
		},
	];

	const notes = [
		note(
			'info',
			`最终数值汇总：HP ${stats.hpMax}（危机 ${stats.crisis}） · MP ${stats.mpMax} · IP ${stats.ipMax} · DEF ${stats.def} · M.DEF ${stats.mdef} · 先攻 ${stats.init}`,
		),
		note('info', `起始泽尼特：余额 ${Math.max(0, stats.remainingBudget)}Z + 起始投掷 ${stats.startingRoll ?? 0}Z = ${stats.totalZenit}Z。`),
	];
	if (stats.skillBonuses && (stats.skillBonuses.hp || stats.skillBonuses.mp || stats.skillBonuses.def)) {
		notes.push(
			note(
				'info',
				`技能数值加成：HP +${stats.skillBonuses.hp} · MP +${stats.skillBonuses.mp} · DEF +${stats.skillBonuses.def}（已计入上方数值）。`,
			),
		);
	}

	return { blocks, notes };
}

// ---------------------------------------------------------------------------
// describeStep — advance
// ---------------------------------------------------------------------------

/**
 * Advance step 1: choose class (+1 level) and whether to spend 10 XP.
 * @param {Object} draft Normalized advance draft.
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function describeAdvanceClassStep(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const classes = Array.isArray(catalog?.classes) ? catalog.classes : [];
	const lockedNewClass = (actorCtx.nonMasteredCount ?? 0) >= MAX_CLASSES;

	const existingOptions = (actorCtx.classes ?? []).map((cls) => {
		const mastered = cls.level >= CLASS_MAX_LEVEL;
		const catalogEntry = classes.find((entry) => normalizeFuid(entry.fuid) === normalizeFuid(cls.fuid));
		const tags = [mastered ? `Lv ${cls.level}` : `Lv ${cls.level} → ${cls.level + 1}`];
		if (mastered) tags.push('已精通');
		const option = {
			id: `existing:${cls.id}`,
			label: displayClassName(cls),
			detail: cls.mastered ? '已精通（10 级上限）' : `${cls.level} 级 → ${cls.level + 1} 级`,
			tooltip: buildClassTooltip(catalogEntry),
			...resolveIconProps(catalogEntry, 'class'),
			tags,
			intent: { actionId: `adv-class-existing:${cls.id}` },
		};
		if (mastered) {
			option.disabled = true;
			option.reason = '该职业已升至 10 级';
		}
		return option;
	});

	const ownedFuids = new Set((actorCtx.classes ?? []).map((cls) => normalizeFuid(cls.fuid)));
	const newClassOptions = classes
		.filter((entry) => !ownedFuids.has(normalizeFuid(entry.fuid)))
		.map((entry) => {
			const option = {
				id: `new:${entry.key}`,
				label: displayEntryName(entry),
				detail: entry.sourceLabel,
				tooltip: buildClassTooltip(entry),
				...resolveIconProps(entry, 'class'),
				tags: classBenefitTags(entry),
				intent: { actionId: `adv-class-new:${entry.key}` },
			};
			if (lockedNewClass) {
				option.disabled = true;
				option.reason = `已有 ${MAX_CLASSES} 个未精通职业，需先将其中之一升至 10 级`;
			}
			return option;
		});

	const blocks = [
		{
			kind: 'choice',
			path: 'targetClassId',
			title: '已有职业（+1 级）',
			queryKey: 'advance-existing-classes',
			selected: draft.targetClassId ? [`existing:${draft.targetClassId}`] : [],
			options: existingOptions,
		},
		{
			kind: 'choice',
			path: 'newClassKey',
			title: '新开职业（1 级）',
			queryKey: 'advance-new-classes',
			selected: draft.newClassKey ? [`new:${draft.newClassKey}`] : [],
			options: newClassOptions,
		},
	];

	if (actorCtx.exp >= EXP_PER_LEVEL) {
		blocks.push({
			kind: 'choice',
			path: 'spendExp',
			title: '经验消耗',
			selected: [draft.spendExp ? 'true' : 'false'],
			options: [
				{ id: 'true', label: '扣除 10 XP', detail: `${actorCtx.exp} → ${actorCtx.exp - EXP_PER_LEVEL}`, intent: { actionId: 'adv-spend-exp:true' } },
				{ id: 'false', label: '不扣经验（自由升级）', detail: `${actorCtx.exp} → ${actorCtx.exp}`, intent: { actionId: 'adv-spend-exp:false' } },
			],
		});
	}

	const notes = [note('info', `${actorCtx.name || '角色'}：Lv.${actorCtx.currentLevel} → Lv.${actorCtx.nextLevel}；未精通职业 ${actorCtx.nonMasteredCount} / ${MAX_CLASSES}。`)];
	return { blocks, notes };
}

/**
 * Advance step 2: choose skill (+1 SL), dynamic skill sub-choices, and optional Role Arc.
 * @param {Object} draft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function describeAdvanceSkillStep(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const target = resolveAdvanceTargetClass(actorCtx, draft, catalog);
	const targetFuid = normalizeFuid(target.effective?.fuid);
	const bucket = targetFuid;
	const spellsByClass = spellsByClassOf(catalog);
	const skills = skillsForClassEntry(catalog, target.effective ? { fuid: targetFuid, name: target.effective.name } : null);
	const knownByFuid = new Map((actorCtx.skills ?? []).map((skill) => [skill.fuid, skill]));

	const blocks = [];
	const notes = [];

	const roleArcBlocks = () => {
		return [
			{
				kind: 'text',
				path: 'identity',
				title: '身份更新（角色弧光 · 可选）',
				value: draft.identity ?? '',
				placeholder: '留空则保持当前身份不变',
				maxLength: 120,
			},
			{
				kind: 'choice',
				path: 'theme',
				title: '主题快选（角色弧光 · 可选）',
				collapsible: { key: 'advance-theme-picks', defaultCollapsed: true },
				selected: draft.theme ? [draft.theme] : [],
				options: RECOMMENDED_THEMES.map((theme) => ({
					id: theme.label,
					label: theme.label,
					detail: theme.detail,
					intent: { actionId: `adv-theme:${theme.id}` },
				})),
			},
			{
				kind: 'text',
				path: 'theme',
				title: '自定义主题（可选）',
				value: draft.theme ?? '',
				placeholder: '留空则保持当前主题不变',
				maxLength: 60,
			},
		];
	};

	if (!target.effective) {
		notes.push(note('warn', '请先在「选职业」步骤选择要升级或新开的职业。'));
		blocks.push({
			kind: 'choice',
			path: 'targetSkillId',
			title: '职业技能',
			options: [],
		});
		blocks.push(...roleArcBlocks());
		return { blocks, notes };
	}

	blocks.push({
		kind: 'choice',
		path: 'targetSkillId',
		title: `${displayClassName(target.effective)} · 技能`,
		queryKey: `advance-skills:${targetFuid}`,
		selected: draft.targetSkillId
			? [`existing:${draft.targetSkillId}`]
			: draft.newSkillKey
				? [`new:${draft.newSkillKey}`]
				: [],
		options: skills.map((entry) => {
			const existing = knownByFuid.get(normalizeFuid(entry.fuid));
			const max = existing?.max ?? (readNumberField(entry.system?.level?.max) || 10);
			const currentLevel = existing?.level ?? 0;
			const isSpellcasting = SPELLCASTING_SKILL_FUIDS.has(normalizeFuid(entry.fuid));
			const tags = [existing ? `SL ${currentLevel}/${max} → ${currentLevel + 1}` : `SL 0/${max} → 1`];
			if (isSpellcasting) tags.push('施法');
			const option = {
				id: existing ? `existing:${existing.id}` : `new:${entry.key}`,
				label: displayEntryName(entry),
				detail: existing ? `当前 SL ${currentLevel} / ${max} → ${currentLevel + 1}` : `新技能 SL 1 / ${max}`,
				tooltip: buildSkillTooltip(entry, max),
				...resolveIconProps(entry, 'skill'),
				tags,
				intent: existing
					? { actionId: `adv-skill-existing:${existing.id}` }
					: { actionId: `adv-skill-new:${entry.key}` },
			};
			if (currentLevel >= max) {
				option.disabled = true;
				option.reason = '已达技能等级上限';
			}
			return option;
		}),
	});

	const resolvedSkill = resolveAdvanceSkill(actorCtx, draft, catalog);
	const chosenFuid = normalizeFuid(resolvedSkill.skill?.fuid ?? resolvedSkill.entry?.fuid ?? '');

	if (chosenFuid && SPELLCASTING_SKILL_FUIDS.has(chosenFuid)) {
		const knownFuidSet = new Set((actorCtx.spells ?? []).map((spell) => spell.fuid));
		const spells = spellsByClass.get(bucket) ?? spellsForClassEntry(catalog, { fuid: targetFuid });
		const options = spells
			.filter((spell) => !knownFuidSet.has(normalizeFuid(spell.fuid)))
			.map((spell) => ({
				id: spell.key,
				label: spell.name,
				detail: spellFormulaSummary(spell),
				...resolveIconProps(spell, 'spell'),
				tags: spellTags(spell),
				intent: { actionId: `adv-spell:${spell.key}` },
			}));
		blocks.push({
			kind: 'choice',
			path: 'newSpellKey',
			title: `${displayClassName(target.effective)} · 新法术`,
			queryKey: `advance-spells:${targetFuid}`,
			selected: draft.newSpellKey ? [resolveEntry(catalog, draft.newSpellKey, 'spells')?.key ?? draft.newSpellKey] : [],
			options,
		});
	}

	if (chosenFuid === 'spell-mimic' || chosenFuid === 'ritual-chimerism') {
		blocks.push({
			kind: 'choice',
			path: 'chimeristAttr',
			variant: 'nested',
			title: `${target.effective.name} · 奇美拉施法属性`,
			selected: draft.chimeristAttr ? [draft.chimeristAttr] : [],
			options: CHIMERIST_ATTR_OPTIONS.map((option) => ({
				id: option.id,
				label: option.label,
				detail: option.detail,
				icon: ATTRIBUTE_ICON_PATHS[option.id],
				intent: { actionId: `adv-chimerist-attr:${option.id}` },
			})),
		});
	}

	if (chosenFuid === 'gadgets') {
		blocks.push({
			kind: 'choice',
			path: 'gadgetTrack',
			variant: 'nested',
			title: `${target.effective.name} · 小发明分支`,
			selected: draft.gadgetTrack ? [draft.gadgetTrack] : [],
			options: GADGET_TRACKS.map((track) => {
				const gadgetEntry = gadgetEntryForTrack(catalog, track);
				const iconProps = gadgetEntry
					? resolveIconProps(gadgetEntry, 'gadget')
					: { icon: GADGET_TRACK_ICON_PATHS[track] };
				return {
					id: track,
					label: GADGET_TRACK_LABELS[track],
					detail: track === 'magitech' ? '升至 SL 3 可解锁魔球法术' : GADGET_TRACK_LABELS[track],
					...iconProps,
					intent: { actionId: `adv-gadget-track:${track}` },
				};
			}),
		});

		const nextSkillLevel = resolvedSkill.mode === 'existing' ? (Number(resolvedSkill.skill?.level) || 0) + 1 : 1;
		if (draft.gadgetTrack === 'magitech' && nextSkillLevel >= 3) {
			const pool = magisphereSpellPool(catalog);
			const poolKeys = new Set(pool.map((spell) => spell.key));
			const selectedMagi = (draft.magisphereSpells ?? [])
				.map((key) => resolveEntry(catalog, key, 'spells')?.key ?? key)
				.filter((key) => poolKeys.has(key));
			blocks.push({
				kind: 'choice',
				path: 'magisphereSpells',
				multiple: true,
				max: 3,
				variant: 'nested spells',
				title: `${target.effective.name} · 魔球法术（选 3 个）`,
				queryKey: 'advance-magisphere-spells',
				selected: [...new Set(selectedMagi)],
				options: pool.map((spell) => ({
					id: spell.key,
					label: displayEntryName(spell),
					detail: spellFormulaSummary(spell),
					tooltip: buildSpellTooltip(spell),
					...resolveIconProps(spell, 'spell'),
					tags: spellTags(spell),
				})),
			});
		}
	}

	blocks.push(...roleArcBlocks());
	return { blocks, notes };
}

/**
 * Advance step 3: milestone (heroic skills annotated with prerequisites; Lv.20/40 attribute cards).
 * @param {Object} draft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function describeAdvanceMilestoneStep(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const target = resolveAdvanceTargetClass(actorCtx, draft, catalog);
	const blocks = [];
	const notes = [];

	if (target.nextClassLevel >= CLASS_MAX_LEVEL) {
		const heroics = Array.isArray(catalog?.heroics) ? catalog.heroics : [];
			blocks.push({
				kind: 'choice',
				path: 'heroicSkillKey',
				title: `${target.effective ? displayClassName(target.effective) : '目标职业'} · 英雄技能（职业升至 10 级）`,
				queryKey: 'heroic',
				selected: draft.heroicSkillKey ? [resolveEntry(catalog, draft.heroicSkillKey, 'heroics')?.key ?? draft.heroicSkillKey] : [],
				options: heroics.map((entry) => {
					const prereq = checkHeroicPrerequisites(entry, actorCtx, target);
					const option = {
						id: entry.key,
						label: displayEntryName(entry),
						detail: entry.sourceLabel,
						tooltip: buildFeatureTooltip(entry, prereq.reason || prereq.badge),
					...resolveIconProps(entry, 'heroic'),
					tags: [{ label: prereq.badge, tone: prereq.eligible ? 'mastery' : 'danger' }],
					intent: { actionId: `adv-heroic:${entry.key}` },
				};
				if (!prereq.eligible) {
					option.disabled = true;
					option.reason = prereq.reason;
				}
				return option;
			}),
		});
	}

	if (actorCtx.nextLevel === 20 || actorCtx.nextLevel === 40) {
		blocks.push({
			kind: 'choice',
			path: 'attributeKey',
			variant: 'milestones',
			title: `里程碑：基础属性升阶（Lv.${actorCtx.nextLevel}）`,
			queryKey: 'advance-attribute',
			selected: draft.attributeKey ? [draft.attributeKey] : [],
			options: ATTRIBUTE_KEYS.map((key) => {
				const currentDie = toInt(actorCtx.attributes?.[key], 0);
				const higher = DIE_SIZES.find((die) => die > currentDie) ?? null;
				const delta = higher ? higher - currentDie : 0;
				let deltaTag = '';
				if (higher) {
					if (key === 'dex') deltaTag = `轻甲物防 +${delta}`;
					else if (key === 'ins') deltaTag = `魔防 +${delta}`;
					else if (key === 'mig') deltaTag = `最大HP +${delta * 5}`;
					else if (key === 'wlp') deltaTag = `最大MP +${delta * 5}`;
				}
				const option = {
					id: key,
					label: ATTRIBUTE_LABELS[key] ?? key,
					detail: higher ? `d${currentDie} → d${higher}` : `当前 d${currentDie}（已达上限）`,
					icon: ATTRIBUTE_ICON_PATHS[key],
					tags: deltaTag ? [deltaTag] : [],
					intent: { actionId: `adv-attr:${key}` },
				};
				if (!higher) {
					option.disabled = true;
					option.reason = '已达 d12 上限';
				}
				return option;
			}),
		});
	}

	return { blocks, notes };
}

// ---------------------------------------------------------------------------
// describeStep entry point
// ---------------------------------------------------------------------------

/**
 * Describe the blocks and notes for one wizard step.
 *
 * @param {string} stepId
 * @param {Object} rawDraft
 * @param {"create"|"advance"} mode
 * @param {Object | null} actor
 * @param {Object} catalog
 * @returns {{ blocks: Object[], notes?: Array<{ tone: "info"|"warn", text: string }> }}
 */
export function describeStep(stepId, rawDraft, mode, actor, catalog) {
	if (mode === 'advance' && actor) {
		const draft = normalizeAdvanceDraft(rawDraft, actor);
		switch (stepId) {
			case 'advance-class':
				return describeAdvanceClassStep(draft, actor, catalog);
			case 'advance-skill':
				return describeAdvanceSkillStep(draft, actor, catalog);
			case 'advance-milestone':
				return describeAdvanceMilestoneStep(draft, actor, catalog);
			default:
				return { blocks: [] };
		}
	}

	const draft = normalizeCreateDraft(rawDraft);
	switch (stepId) {
		case 'classes':
			return describeClassesStep(draft, catalog);
		case 'skills':
			return describeSkillsStep(draft, catalog);
		case 'attributes':
			return describeAttributesStep(draft, catalog);
		case 'equipment':
			return describeEquipmentStep(draft, catalog);
		case 'concept':
			return describeConceptStep(draft, catalog);
		default:
			return { blocks: [] };
	}
}

// ---------------------------------------------------------------------------
// performAction
// ---------------------------------------------------------------------------

/**
 * Parse an action id into `{ name, args }`.
 *
 * `argCount` says how many parameter segments the action carries. Any remaining text
 * (including further `:` separators) is re-joined into the last argument so catalog keys
 * such as `system:pack:id` survive intact.
 *
 * @param {string} actionId
 * @param {number} [argCount]
 * @returns {{ name: string, args: string[] }}
 */
function parseActionId(actionId, argCount = 1) {
	const raw = toText(actionId);
	const separator = raw.indexOf(':');
	if (separator < 0) return { name: raw, args: [] };
	const name = raw.slice(0, separator);
	const remainder = raw.slice(separator + 1);
	const total = Math.max(1, toInt(argCount, 1));
	if (total === 1) return { name, args: [remainder] };

	const parts = remainder.split(':');
	if (parts.length <= total) return { name, args: parts };
	return {
		name,
		args: [...parts.slice(0, total - 1), parts.slice(total - 1).join(':')],
	};
}

/**
 * Apply a create-mode action and return a dot-path patch object.
 * The host merges patches via `deepMergePatch`; arrays are replaced wholesale.
 *
 * @param {string} actionId
 * @param {Object} rawDraft
 * @param {Object} ctx Wizard step context (`ctx.dice.roll`).
 * @param {Object} catalog
 * @returns {Promise<Record<string, unknown>>}
 */
function zeroNumericLeaves(node) {
	if (!node || typeof node !== 'object' || Array.isArray(node)) return {};
	const out = {};
	for (const [key, value] of Object.entries(node)) {
		if (!key) continue;
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			out[key] = zeroNumericLeaves(value);
		} else {
			out[key] = 0;
		}
	}
	return out;
}

function mergeZeroedMap(baseZeroed, extraZeroed, incoming) {
	const out = cloneDeep(baseZeroed);
	for (const [key, value] of Object.entries(extraZeroed ?? {})) {
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			out[key] = mergeZeroedMap(out[key] && typeof out[key] === 'object' ? out[key] : {}, value, {});
		} else if (!Object.hasOwn(out, key)) {
			out[key] = 0;
		}
	}
	for (const [key, value] of Object.entries(incoming ?? {})) {
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			out[key] = mergeZeroedMap(out[key] && typeof out[key] === 'object' ? out[key] : {}, {}, value);
		} else {
			out[key] = cloneDeep(value);
		}
	}
	return out;
}

async function performCreateAction(actionId, rawDraft, ctx, catalog) {
	const draft = normalizeCreateDraft(rawDraft);
	const rawName = toText(actionId).split(':')[0];
	const { name, args } = rawName === 'set-attr' ? parseActionId(actionId, 3) : parseActionId(actionId, 1);

	switch (name) {
		case 'apply-archetype': {
			const archetypeId = args[0] ?? '';
			const resolved = resolveArchetype(archetypeId, catalog);
			if (!resolved.archetype) return {};
			const patch = resolved.patch;
			// The host merges action patches via deepMergePatch (non-destructive), so any
			// previously selected class or skill key (including dot-expanded nested maps)
			// must be explicitly zeroed out before overlaying the archetype's selections.
			const nextClasses = mergeZeroedMap(zeroNumericLeaves(rawDraft?.classes), zeroNumericLeaves(draft.classes), patch.classes);
			const nextSkills = mergeZeroedMap(zeroNumericLeaves(rawDraft?.skills), zeroNumericLeaves(draft.skills), patch.skills);
			return {
				archetypeId: patch.archetypeId,
				classes: nextClasses,
				attributes: cloneDeep(patch.attributes),
				skills: nextSkills,
				spells: [...patch.spells],
				equipment: cloneDeep(patch.equipment),
				arcanumKey: patch.arcanumKey,
				chimeristAttr: patch.chimeristAttr,
				gadgets: cloneDeep(patch.gadgets),
				magisphereSpells: [...patch.magisphereSpells],
			};
		}

		case 'apply-preset': {
			const preset = ATTRIBUTE_PRESETS.find((entry) => entry.id === normalizeFuid(args[0]));
			if (!preset) return {};
			return {
				attributes: {
					preset: preset.id,
					dex: preset.dice[0],
					ins: preset.dice[1],
					mig: preset.dice[2],
					wlp: preset.dice[3],
				},
			};
		}

		case 'reset-attr-preset': {
			const preset = ATTRIBUTE_PRESETS.find((entry) => entry.id === normalizeFuid(draft.attributes?.preset)) ?? ATTRIBUTE_PRESETS.find((entry) => entry.id === 'standard');
			if (!preset) return {};
			return {
				attributes: {
					preset: preset.id,
					dex: preset.dice[0],
					ins: preset.dice[1],
					mig: preset.dice[2],
					wlp: preset.dice[3],
				},
			};
		}

		case 'set-attr': {
			const key = normalizeFuid(args[0]);
			const die = toInt(args[1], 0);
			if (!ATTRIBUTE_KEYS.includes(key) || !CREATE_DIE_SIZES.includes(die)) return {};
			const nextAttributes = assignAttributeDie(draft.attributes, key, die);
			return { attributes: nextAttributes };
		}

		case 'set-arcanum': {
			const rawKey = toText(args[0]);
			if (!rawKey) return {};
			const entry = resolveArcanaEntry(catalog, rawKey);
			return { arcanumKey: entry?.key ?? rawKey };
		}

		case 'set-chimerist-attr': {
			const value = normalizeFuid(args[0]);
			if (value !== 'ins' && value !== 'mig') return {};
			return { chimeristAttr: value };
		}

		case 'toggle-spell': {
			const key = toText(args[0]);
			if (!key) return {};
			const spellEntry = resolveEntry(catalog, key, 'spells');
			const canonical = spellEntry?.key ?? key;
			const current = [...(draft.spells ?? [])];
			const index = current.findIndex((item) => item === canonical || item === key);
			if (index >= 0) current.splice(index, 1);
			else current.push(canonical);
			return { spells: current };
		}

		case 'set-theme': {
			const themeId = toText(args[0]);
			const theme = RECOMMENDED_THEMES.find((entry) => entry.id === themeId || entry.label === themeId);
			return { concept: { theme: theme?.label ?? themeId } };
		}

		case 'toggle-weapon': {
			const key = toText(args[0]);
			if (!key) return {};
			const weapons = [...(draft.equipment?.weapons ?? [])];
			const index = weapons.indexOf(key);
			if (index >= 0) weapons.splice(index, 1);
			else weapons.push(key);
			return { 'equipment.weapons': weapons };
		}

		case 'add-weapon': {
			const key = toText(args[0]);
			if (!key) return {};
			return { 'equipment.weapons': [...(draft.equipment?.weapons ?? []), key] };
		}

		case 'clear-weapons':
			return { 'equipment.weapons': [] };

		case 'set-armor': {
			const value = toText(args[0]);
			return { 'equipment.armor': value && value !== 'none' ? value : null };
		}

		case 'set-shield': {
			const value = toText(args[0]);
			return { 'equipment.shield': value && value !== 'none' ? value : null };
		}

		case 'roll-starting-zenit': {
			const roll = await ctx?.dice?.roll?.('2d6');
			const total = toInt(roll?.total, 0);
			if (!Number.isFinite(total) || total <= 0) return {};
			return { startingRoll: total * 10 };
		}

		default:
			return {};
	}
}

/**
 * Apply an advance-mode action and return a dot-path patch object.
 *
 * @param {string} actionId
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Record<string, unknown>}
 */
function performAdvanceAction(actionId, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const { name, args } = parseActionId(actionId, 1);

	switch (name) {
		case 'adv-class-existing': {
			const classId = toText(args[0]);
			const existing = (actorCtx.classes ?? []).find((cls) => cls.id === classId);
			if (!existing || existing.level >= CLASS_MAX_LEVEL) return {};
			return { targetClassId: existing.id, newClassKey: '' };
		}

		case 'adv-class-new': {
			const key = toText(args[0]);
			if (!key) return {};
			if ((actorCtx.nonMasteredCount ?? 0) >= MAX_CLASSES) return {};
			return { newClassKey: key, targetClassId: '' };
		}

		case 'adv-spend-exp': {
			const value = normalizeFuid(args[0]);
			if (value !== 'true' && value !== 'false') return {};
			return { spendExp: value === 'true' };
		}

		case 'adv-skill-existing': {
			const id = toText(args[0]);
			const existing = (actorCtx.skills ?? []).find((skill) => skill.id === id);
			if (!existing || existing.level >= existing.max) return {};
			return { skillMode: 'existing', targetSkillId: existing.id, newSkillKey: '' };
		}

		case 'adv-skill-new': {
			const key = toText(args[0]);
			if (!key) return {};
			return { skillMode: 'new', newSkillKey: key, targetSkillId: '' };
		}

		case 'adv-spell': {
			const key = toText(args[0]);
			if (!key) return {};
			return { newSpellKey: key };
		}

		case 'adv-heroic': {
			const key = toText(args[0]);
			if (!key) return {};
			return { heroicSkillKey: key };
		}

		case 'adv-attr': {
			const key = normalizeFuid(args[0]);
			if (!ATTRIBUTE_KEYS.includes(key)) return {};
			return { attributeKey: key };
		}

		case 'adv-chimerist-attr':
		case 'set-chimerist-attr': {
			const value = normalizeFuid(args[0]);
			if (value !== 'ins' && value !== 'mig') return {};
			return { chimeristAttr: value };
		}

		case 'adv-gadget-track': {
			const track = normalizeFuid(args[0]);
			if (!GADGET_TRACKS.includes(track)) return {};
			return track === 'magitech' ? { gadgetTrack: track } : { gadgetTrack: track, magisphereSpells: [] };
		}

		case 'adv-theme': {
			const themeId = toText(args[0]);
			const theme = RECOMMENDED_THEMES.find((entry) => entry.id === themeId || entry.label === themeId);
			return { theme: theme?.label ?? themeId };
		}

		default:
			return {};
	}
}

/**
 * Handle a wizard action from a block intent / action button.
 *
 * @param {string} actionId
 * @param {Object} rawDraft
 * @param {"create"|"advance"} mode
 * @param {string} stepId
 * @param {Object} ctx Wizard step context.
 * @param {Object} catalog
 * @returns {Promise<Record<string, unknown>>} dot-path patch
 */
export async function performAction(actionId, rawDraft, mode, stepId, ctx, catalog) {
	void stepId;
	if (mode === 'advance' && ctx?.actor) {
		return performAdvanceAction(actionId, ctx.actor, catalog);
	}
	return performCreateAction(actionId, rawDraft, ctx, catalog);
}

// ---------------------------------------------------------------------------
// buildPreviewDoc
// ---------------------------------------------------------------------------

/**
 * Build the preview document consumed by the card slot adapter.
 *
 * @param {Object} rawDraft
 * @param {"create"|"advance"} mode
 * @param {Object | null} actor
 * @param {Object} catalog
 * @returns {Object}
 */
export function buildPreviewDoc(rawDraft, mode, actor, catalog) {
	if (mode === 'advance' && actor) {
		return buildAdvancePreviewDoc(rawDraft, actor, catalog);
	}
	return buildCreatePreviewDoc(rawDraft, catalog);
}

/**
 * @param {Object} entry
 * @param {string} fallbackCategory
 * @returns {string}
 */
function iconOf(entry, fallbackCategory) {
	return resolveIconProps(entry, fallbackCategory).icon;
}

/**
 * @param {Object} rawDraft
 * @param {Object} catalog
 * @returns {Object}
 */
function buildCreatePreviewDoc(rawDraft, catalog) {
	const draft = normalizeCreateDraft(rawDraft);
	const stats = computeDerivedStats(draft, catalog);

	const classes = [];
	const skills = [];

	for (const classKey of Object.keys(draft.classes ?? {})) {
		if (toInt(draft.classes[classKey], 0) <= 0) continue;
		const classEntry = catalog?.byKey?.get(classKey);
		if (!classEntry) continue;
		classes.push({
			name: displayEntryName(classEntry),
			level: toInt(draft.classes[classKey], 0),
			sourceLabel: classEntry.sourceLabel ?? '',
			icon: iconOf(classEntry, 'class'),
		});
		for (const [skillKey, slRaw] of Object.entries(draft.skills?.[classKey] ?? {})) {
			const skillEntry = catalog?.byKey?.get(skillKey);
			if (!skillEntry) continue;
			skills.push({
				name: displayEntryName(skillEntry),
				level: toInt(slRaw, 0),
				className: displayEntryName(classEntry),
				icon: iconOf(skillEntry, 'skill'),
			});
		}
	}

	const spells = [];
	for (const spellKey of draft.spells ?? []) {
		const spellEntry = catalog?.byKey?.get(spellKey) ?? resolveEntry(catalog, spellKey, 'spells');
		if (!spellEntry) continue;
		const ownerClass = (catalog?.classes ?? []).find((cls) => normalizeFuid(cls.fuid) === normalizeFuid(spellEntry.classValue));
		const system = spellEntry.system ?? {};
		const mpCost = readNumberField(system.mpCost !== undefined ? system.mpCost : system.cost?.amount);
		spells.push({
			name: displayEntryName(spellEntry),
			className: ownerClass ? displayEntryName(ownerClass) : '',
			icon: iconOf(spellEntry, 'spell'),
			mpCost,
		});
	}

	const arcEntry = draft.arcanumKey ? resolveArcanaEntry(catalog, draft.arcanumKey) : null;
	const arcana = arcEntry ? { name: displayEntryName(arcEntry), icon: iconOf(arcEntry, 'arcanum') } : null;

	const gadgetsRaw = draft.gadgets ?? { alchemy: 0, infusion: 0, magitech: 0 };
	const gadgets =
		gadgetsRaw.alchemy + gadgetsRaw.infusion + gadgetsRaw.magitech > 0
			? { alchemy: gadgetsRaw.alchemy, infusion: gadgetsRaw.infusion, magitech: gadgetsRaw.magitech }
			: null;

	const magisphereSpells = [];
	for (const magiKey of draft.magisphereSpells ?? []) {
		const entry = resolveEntry(catalog, magiKey, 'spells');
		if (!entry) continue;
		magisphereSpells.push({ name: displayEntryName(entry), icon: iconOf(entry, 'spell') });
	}

	const equipment = [];
	const pushEquipment = (entry, type, category) => {
		if (!entry) return;
		equipment.push({ name: displayEntryName(entry), type, cost: equipmentCostOf(entry), icon: iconOf(entry, category) });
	};
	for (const weapon of stats.selectedEquipment?.weapons ?? []) pushEquipment(weapon, 'weapon', 'weapon');
	pushEquipment(stats.selectedEquipment?.armor, 'armor', 'armor');
	pushEquipment(stats.selectedEquipment?.shield, 'shield', 'shield');

	// Equipped slots mirror `buildCreatePlan` slot assignment rules.
	const equippedWeapons = stats.selectedEquipment?.weapons ?? [];
	const armorEntry = stats.selectedEquipment?.armor ?? null;
	const shieldEntry = stats.selectedEquipment?.shield ?? null;
	let mainHandEntry = equippedWeapons[0] ?? null;
	let offHandEntry = null;
	if (mainHandEntry) {
		if (isTwoHanded(mainHandEntry)) offHandEntry = mainHandEntry;
		else if (!shieldEntry) offHandEntry = equippedWeapons.slice(1).find((weapon) => !isTwoHanded(weapon)) ?? null;
	}
	if (!offHandEntry && shieldEntry && !isTwoHanded(mainHandEntry)) offHandEntry = shieldEntry;
	const slotEntry = (entry, category) => (entry ? { name: displayEntryName(entry), icon: iconOf(entry, category) } : null);
	const offHandCategory = offHandEntry && offHandEntry === shieldEntry ? 'shield' : 'weapon';

	const portraitIcon = classes[0]?.icon ?? iconOf(null, 'class');

	return {
		kind: 'projectfu-wizard-preview',
		mode: 'create',
		portraitIcon,
		concept: {
			name: draft.concept.name,
			pronouns: draft.concept.pronouns,
			identity: draft.concept.identity,
			theme: draft.concept.theme,
			origin: draft.concept.origin,
		},
		level: stats.level,
		attributes: {
			dex: toInt(draft.attributes.dex, 0),
			ins: toInt(draft.attributes.ins, 0),
			mig: toInt(draft.attributes.mig, 0),
			wlp: toInt(draft.attributes.wlp, 0),
		},
		stats: {
			hpMax: stats.hpMax,
			crisis: stats.crisis,
			mpMax: stats.mpMax,
			ipMax: stats.ipMax,
			def: stats.def,
			mdef: stats.mdef,
			init: stats.init,
			spentZenit: stats.spentZenit,
			remainingBudget: stats.remainingBudget,
			startingRoll: stats.startingRoll,
			totalZenit: stats.totalZenit,
		},
		benefits: stats.benefits,
		skillBonuses: stats.skillBonuses ?? { hp: 0, mp: 0, def: 0 },
		classes,
		skills,
		spells,
		arcana,
		gadgets,
		magisphereSpells,
		equipment,
		equippedSlots: {
			mainHand: slotEntry(mainHandEntry, 'weapon'),
			offHand: slotEntry(offHandEntry, offHandCategory),
			armor: slotEntry(armorEntry, 'armor'),
		},
		bonds: [],
	};
}

/**
 * @param {Object} rawDraft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function buildAdvancePreviewDoc(rawDraft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const draft = normalizeAdvanceDraft(rawDraft, actor);
	const target = resolveAdvanceTargetClass(actorCtx, draft, catalog);
	const spendExp = Boolean(draft.spendExp) && actorCtx.exp >= EXP_PER_LEVEL;

	// The preview displays `HP 最大值` / `MP 最大值`, so read `.max` first. `actorCtx.hpMax`
	// already mirrors `actor.system.resources.hp.max` when present; legacy unit-test mocks
	// that only provide `resources.hp.value` fall through to `.value`.
	const readMaxResource = (key, fallback) => {
		const resource = actor?.system?.resources?.[key];
		const maxNum = Number(resource?.max);
		if (resource?.max !== undefined && resource?.max !== null && Number.isFinite(maxNum)) return Math.trunc(maxNum);
		const ctxMax = Number(actorCtx[key + 'Max']);
		if (Number.isFinite(ctxMax) && ctxMax > 0) return Math.trunc(ctxMax);
		const valueNum = Number(resource?.value);
		if (resource?.value !== undefined && resource?.value !== null && Number.isFinite(valueNum)) return Math.trunc(valueNum);
		return fallback;
	};
	const hpBefore = readMaxResource('hp', actorCtx.hpMax);
	const mpBefore = readMaxResource('mp', actorCtx.mpMax);
	const expBefore = actorCtx.exp;

	const classBenefits = computeFreeBenefits(target.newClassEntry ? [target.newClassEntry] : []);
	const classHpBenefit = classBenefits.hp;
	const classMpBenefit = classBenefits.mp;

	let defBefore = toInt(actor?.system?.derived?.def?.value ?? actor?.system?.attributes?.def?.value, NaN);
	if (!Number.isFinite(defBefore)) defBefore = toInt(actorCtx.attributes?.dex, 8);
	let mdefBefore = toInt(actor?.system?.derived?.mdef?.value ?? actor?.system?.attributes?.mdef?.value, NaN);
	if (!Number.isFinite(mdefBefore)) mdefBefore = toInt(actorCtx.attributes?.ins, 8);

	let attributeUpgrade = null;
	if ((actorCtx.nextLevel === 20 || actorCtx.nextLevel === 40) && draft.attributeKey) {
		const key = normalizeFuid(draft.attributeKey);
		if (ATTRIBUTE_KEYS.includes(key)) {
			const fromDie = toInt(actorCtx.attributes?.[key], 0);
			const toDie = DIE_SIZES.find((die) => die > fromDie) ?? fromDie;
			attributeUpgrade = {
				key,
				label: ATTRIBUTE_LABELS[key] ?? key,
				fromDie,
				toDie,
			};
		}
	}
	const attrDelta = attributeUpgrade ? attributeUpgrade.toDie - attributeUpgrade.fromDie : 0;
	const attrHpBonus = attributeUpgrade?.key === 'mig' ? attrDelta * 5 : 0;
	const attrMpBonus = attributeUpgrade?.key === 'wlp' ? attrDelta * 5 : 0;

	// Skill / heroic max HP / MP bonuses granted by this advancement:
	//   Guardian Fortress   (+3 max HP per gained SL)
	//   Loremaster Focused  (+3 max MP per gained SL)
	//   Heroic Extra HP     (+10 max HP; +20 at level 40+)
	//   Heroic Extra MP     (+10 max MP; +20 at level 40+)
	const resolvedSkill = resolveAdvanceSkill(actorCtx, draft, catalog);
	const resolvedSkillEntry = resolvedSkill.entry ?? null;
	const rawSkillFuid = resolvedSkillEntry?.fuid ?? (resolvedSkill.mode === 'existing' ? resolvedSkill.skill?.fuid : '') ?? (resolvedSkill.mode === 'new' ? draft.newSkillKey : '') ?? '';
	const skillFuid = normalizeFuid(rawSkillFuid);
	const skillGain = resolvedSkill.mode === 'existing' || resolvedSkill.mode === 'new' ? 1 : 0;
	const skillHpBonus = skillFuid === 'fortress' ? 3 * skillGain : 0;
	const skillMpBonus = skillFuid === 'focused' ? 3 * skillGain : 0;

	const heroicEntry = draft.heroicSkillKey ? resolveEntry(catalog, draft.heroicSkillKey, 'heroics') ?? null : null;
	const heroicFuid = normalizeFuid(heroicEntry?.fuid ?? (draft.heroicSkillKey && !String(draft.heroicSkillKey).includes(':') ? draft.heroicSkillKey : ''));
	const heroicBonusScale = actorCtx.nextLevel >= 40 ? 2 : 1;
	const heroicHpBonus = heroicFuid === 'extra-hp' ? 10 * heroicBonusScale : 0;
	const heroicMpBonus = heroicFuid === 'extra-mp' ? 10 * heroicBonusScale : 0;

	const hpAfter = hpBefore + 1 + classHpBenefit + attrHpBonus + skillHpBonus + heroicHpBonus;
	const mpAfter = mpBefore + 1 + classMpBenefit + attrMpBonus + skillMpBonus + heroicMpBonus;
	const expAfter = spendExp ? expBefore - EXP_PER_LEVEL : expBefore;
	const defAfter = defBefore + (attributeUpgrade?.key === 'dex' ? attrDelta : 0);
	const mdefAfter = mdefBefore + (attributeUpgrade?.key === 'ins' ? attrDelta : 0);

	let targetClass = null;
	if (target.existingClass) {
		const catalogEntry = (catalog?.classes ?? []).find((entry) => normalizeFuid(entry.fuid) === normalizeFuid(target.existingClass.fuid));
		targetClass = {
			name: displayClassName(target.existingClass),
			fromLevel: target.existingClass.level,
			toLevel: target.existingClass.level + 1,
			mastered: target.existingClass.level + 1 >= CLASS_MAX_LEVEL,
			isNew: false,
			icon: iconOf(catalogEntry, 'class'),
		};
	} else if (target.newClassEntry) {
		targetClass = {
			name: displayEntryName(target.newClassEntry),
			fromLevel: 0,
			toLevel: 1,
			mastered: false,
			isNew: true,
			icon: iconOf(target.newClassEntry, 'class'),
		};
	}

	let targetSkill = null;
	if (resolvedSkill.mode === 'existing' && resolvedSkill.skill) {
		targetSkill = {
			name: displayEntryName(resolvedSkill.skill),
			fromLevel: resolvedSkill.skill.level,
			toLevel: resolvedSkill.skill.level + 1,
			isNew: false,
			icon: iconOf(resolvedSkill.entry, 'skill'),
		};
	} else if (resolvedSkill.mode === 'new') {
		const entryName = resolvedSkill.entry ? displayEntryName(resolvedSkill.entry) : draft.newSkillKey;
		if (entryName) {
			targetSkill = {
				name: entryName,
				fromLevel: 0,
				toLevel: 1,
				isNew: true,
				icon: iconOf(resolvedSkill.entry, 'skill'),
			};
		}
	}

	let newSpell = null;
	if (draft.newSpellKey) {
		const spellEntry = resolveEntry(catalog, draft.newSpellKey, 'spells');
		const name = spellEntry ? displayEntryName(spellEntry) : draft.newSpellKey;
		if (name) newSpell = { name, icon: iconOf(spellEntry, 'spell'), mpCost: readNumberField(spellEntry?.system?.mpCost ?? spellEntry?.system?.cost?.amount) };
	}

	let heroicSkill = null;
	if (draft.heroicSkillKey) {
		heroicSkill = {
			name: heroicEntry ? displayEntryName(heroicEntry) : draft.heroicSkillKey,
			sourceLabel: heroicEntry?.sourceLabel ?? '',
			icon: iconOf(heroicEntry, 'heroic'),
		};
	}

	const gains = [];
	gains.push(`HP +${hpAfter - hpBefore}（${hpBefore} → ${hpAfter}）`, `MP +${mpAfter - mpBefore}（${mpBefore} → ${mpAfter}）`);
	if (targetClass) gains.push(`${targetClass.name} Lv.${targetClass.fromLevel} → Lv.${targetClass.toLevel}`);
	if (targetSkill) gains.push(`${targetSkill.name} SL ${targetSkill.fromLevel} → ${targetSkill.toLevel}`);
	if (newSpell) gains.push(`新法术：${newSpell.name}`);
	if (heroicSkill) gains.push(`英雄技能：${heroicSkill.name}`);
	if (attributeUpgrade) gains.push(`${attributeUpgrade.label} d${attributeUpgrade.fromDie} → d${attributeUpgrade.toDie}`);
	if (defAfter !== defBefore) gains.push(`物防 DEF ${defBefore} → ${defAfter}`);
	if (mdefAfter !== mdefBefore) gains.push(`魔防 M.DEF ${mdefBefore} → ${mdefAfter}`);

	const currentIdentity = toText(actor?.system?.traits?.identity?.value ?? actor?.system?.resources?.identity?.name);
	const currentTheme = toText(actor?.system?.traits?.theme?.value ?? actor?.system?.resources?.theme?.name);
	const identityChange = draft.identity && draft.identity !== currentIdentity ? { before: currentIdentity, after: draft.identity } : null;
	const themeChange = draft.theme && draft.theme !== currentTheme ? { before: currentTheme, after: draft.theme } : null;
	if (identityChange) gains.push(`身份：${identityChange.before || '—'} → ${identityChange.after}`);
	if (themeChange) gains.push(`主题：${themeChange.before || '—'} → ${themeChange.after}`);

	const portraitEntry =
		target.newClassEntry ??
		(target.effective?.fuid ? (catalog?.classes ?? []).find((entry) => normalizeFuid(entry.fuid) === normalizeFuid(target.effective.fuid)) : null);
	const portraitIcon = portraitEntry ? iconOf(portraitEntry, 'class') : iconOf(null, 'class');

	return {
		kind: 'projectfu-wizard-preview',
		mode: 'advance',
		portraitIcon,
		actorName: actorCtx.name,
		fromLevel: actorCtx.currentLevel,
		toLevel: actorCtx.nextLevel,
		hpBefore,
		hpAfter,
		mpBefore,
		mpAfter,
		expBefore,
		expAfter,
		defBefore,
		defAfter,
		mdefBefore,
		mdefAfter,
		spendExp,
		targetClass,
		targetSkill,
		newSpell,
		heroicSkill,
		attributeUpgrade,
		gains,
		identityChange,
		themeChange,
	};
}
