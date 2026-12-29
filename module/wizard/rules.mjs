/**
 * Rules constants, draft normalization, derived-stat computation and validation
 * for the character creation / advancement wizard.
 *
 * Pure ESM, zero DOM / Foundry runtime dependency.
 */

import { findEntryByFuid, normalizeFuid } from './catalog.mjs';

/** Max number of bonds a character may have. */
export const MAX_BONDS = 6;

/** Starting equipment budget (Zenit). */
export const STARTING_BUDGET = 500;

/** Attribute keys in canonical order. */
export const ATTRIBUTE_KEYS = Object.freeze(['dex', 'ins', 'mig', 'wlp']);

/** Display labels for the four attributes. */
export const ATTRIBUTE_LABELS = Object.freeze({
	dex: '灵巧 DEX',
	ins: '洞察 INS',
	mig: '力量 MIG',
	wlp: '意志 WLP',
});

/** Valid base dice sizes. */
export const DIE_SIZES = Object.freeze([6, 8, 10, 12]);

/** The three recommended attribute presets (核心规则书 创建角色 p163). */
export const ATTRIBUTE_PRESETS = Object.freeze([
	{ id: 'all-rounder', label: '均衡型 (d8/d8/d8/d8)', dice: [8, 8, 8, 8] },
	{ id: 'standard', label: '标准型 (d10/d8/d8/d6)', dice: [10, 8, 8, 6] },
	{ id: 'specialized', label: '特化型 (d10/d10/6/6)', dice: [10, 10, 6, 6] },
]);

/** The ten recommended themes (核心规则书 创建角色 p156). */
export const RECOMMENDED_THEMES = Object.freeze([
	{ id: 'ambition', label: '野心', detail: '你努力向直接和/或其他人证明自己的价值。' },
	{ id: 'anger', label: '愤怒', detail: '你是一颗定时炸弹，总是处于愤怒的边缘。' },
	{ id: 'belonging', label: '归属', detail: '你害怕孤单、被遗弃或被遗忘。' },
	{ id: 'doubt', label: '怀疑', detail: '你需要找到一个棘手问题的答案。' },
	{ id: 'duty', label: '责任', detail: '你活着是为了履行你所做出的承诺，或是服从你收到的命令。' },
	{ id: 'guilt', label: '内疚', detail: '你想为过去的错误赎罪。' },
	{ id: 'hope', label: '希望', detail: '你为自己和/或其他人寻求一个更好的世界。' },
	{ id: 'justice', label: '正义', detail: '你总是站在弱者和无助者的一边。' },
	{ id: 'mercy', label: '慈悲', detail: '你希望帮助别人，不管他们过去有什么过错。' },
	{ id: 'vengeance', label: '复仇', detail: '你试图报复某人或某物。' },
]);

/** Skill FUIDs that grant spellcasting (their SL caps the number of spells known). */
export const SPELLCASTING_SKILL_FUIDS = Object.freeze(new Set(['elemental-magic', 'entropic-magic', 'spiritual-magic']));

/** The four martial equipment benefit flags a class may grant. */
const MARTIAL_BENEFIT_KEYS = ['melee', 'ranged', 'armor', 'shields'];

/** Ritual benefit keys a class may grant. */
const RITUAL_BENEFIT_KEYS = ['arcanism', 'chimerism', 'elementalism', 'entropism', 'ritualism', 'spiritism'];

/** How many non-mastered classes a character may have before opening a new one is locked. */
const MAX_NON_MASTERED_CLASSES = 3;

/** Max character level. */
const MAX_CHARACTER_LEVEL = 50;

/** Class mastery level. */
const CLASS_MAX_LEVEL = 10;

/** Exp needed to advance one level. */
const EXP_PER_LEVEL = 10;

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

/**
 * Coerce a value to a finite integer, or return the fallback.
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
 * Read a nested Foundry-style field value (`{ value }` or plain).
 * @param {unknown} field
 * @param {number} fallback
 * @returns {number}
 */
function readNumberField(field, fallback = 0) {
	if (field && typeof field === 'object' && 'value' in field) return toInt(field.value, fallback);
	return toInt(field, fallback);
}

/**
 * Read a boolean-ish field value (`{ value }` or plain).
 * @param {unknown} field
 * @returns {boolean}
 */
function readBoolField(field) {
	if (field && typeof field === 'object' && 'value' in field) return Boolean(field.value);
	return Boolean(field);
}

/**
 * Trim a string, tolerating non-strings.
 * @param {unknown} value
 * @returns {string}
 */
function toText(value) {
	if (value === null || value === undefined) return '';
	return String(value).trim();
}

/**
 * Check whether an array of dice matches a preset's dice multiset.
 * @param {number[]} dice
 * @param {number[]} presetDice
 * @returns {boolean}
 */
function sameDiceMultiset(dice, presetDice) {
	if (!Array.isArray(dice) || !Array.isArray(presetDice) || dice.length !== presetDice.length) return false;
	const a = [...dice].map((n) => toInt(n)).sort((x, y) => x - y);
	const b = [...presetDice].map((n) => toInt(n)).sort((x, y) => x - y);
	return a.every((v, i) => v === b[i]);
}

/**
 * Look up a preset definition by id.
 * @param {string} presetId
 * @returns {{ id: string, label: string, dice: number[] } | undefined}
 */
function findPreset(presetId) {
	const normalized = normalizeFuid(presetId);
	return ATTRIBUTE_PRESETS.find((preset) => preset.id === normalized);
}

// ---------------------------------------------------------------------------
// Draft normalization
// ---------------------------------------------------------------------------

/**
 * Normalize a raw bond entry.
 * @param {Object} bond
 * @returns {{ name: string, admInf: string, loyMis: string, affHat: string, bonus: number | null }}
 */
function normalizeBond(bond) {
	const b = bond && typeof bond === 'object' ? bond : {};
	return {
		name: toText(b.name),
		admInf: toText(b.admInf).toLowerCase(),
		loyMis: toText(b.loyMis).toLowerCase(),
		affHat: toText(b.affHat).toLowerCase(),
		bonus: b.bonus === null || b.bonus === undefined || b.bonus === '' ? null : toInt(b.bonus, 0),
	};
}

/**
 * Normalize a raw equipment draft.
 * @param {Object} raw
 * @returns {{ weapons: string[], armor: string | null, shield: string | null }}
 */
function normalizeEquipmentDraft(raw) {
	const e = raw && typeof raw === 'object' ? raw : {};
	const weapons = Array.isArray(e.weapons) ? e.weapons.map((k) => toText(k)).filter(Boolean) : [];
	const armorRaw = e.armor ?? e.armorKey ?? null;
	const shieldRaw = e.shield ?? e.shieldKey ?? null;
	return {
		weapons,
		armor: armorRaw ? toText(armorRaw) : null,
		shield: shieldRaw ? toText(shieldRaw) : null,
	};
}

/**
 * Normalize a raw `create` draft into a clean, fully-shaped object.
 *
 * @param {Object} [raw]
 * @returns {{
 *   concept: { name: string, pronouns: string, identity: string, theme: string, origin: string },
 *   archetypeId: string,
 *   classes: Record<string, number>,
 *   attributes: { preset: string, dex: number, ins: number, mig: number, wlp: number },
 *   skills: Record<string, Record<string, number>>,
 *   spells: string[],
 *   equipment: { weapons: string[], armor: string | null, shield: string | null },
 *   startingRoll: number | null,
 *   bonds: Array<Object>,
 * }}
 */
export function normalizeCreateDraft(raw) {
	const source = raw && typeof raw === 'object' ? raw : {};
	const conceptSource = source.concept && typeof source.concept === 'object' ? source.concept : {};
	const concept = {
		name: toText(conceptSource.name),
		pronouns: toText(conceptSource.pronouns),
		identity: toText(conceptSource.identity),
		theme: toText(conceptSource.theme),
		origin: toText(conceptSource.origin),
	};

	const classes = {};
	if (source.classes && typeof source.classes === 'object') {
		for (const [key, level] of Object.entries(source.classes)) {
			const cleanKey = toText(key);
			const levelNum = toInt(level, 0);
			if (cleanKey && levelNum > 0) classes[cleanKey] = levelNum;
		}
	}

	const sourceAttributes = source.attributes && typeof source.attributes === 'object' ? source.attributes : {};
	const preset = toText(sourceAttributes.preset ?? '');
	const attributes = {
		preset,
		dex: toInt(sourceAttributes.dex, 0),
		ins: toInt(sourceAttributes.ins, 0),
		mig: toInt(sourceAttributes.mig, 0),
		wlp: toInt(sourceAttributes.wlp, 0),
	};

	const skills = {};
	if (source.skills && typeof source.skills === 'object') {
		for (const [classKey, map] of Object.entries(source.skills)) {
			const cleanClassKey = toText(classKey);
			if (!cleanClassKey || !map || typeof map !== 'object') continue;
			const cleanMap = {};
			for (const [skillKey, value] of Object.entries(map)) {
				const cleanSkillKey = toText(skillKey);
				const level = toInt(value, 0);
				if (cleanSkillKey && level > 0) cleanMap[cleanSkillKey] = level;
			}
			skills[cleanClassKey] = cleanMap;
		}
	}

	const spells = Array.isArray(source.spells) ? source.spells.map((k) => toText(k)).filter(Boolean) : [];

	const equipment = normalizeEquipmentDraft(source.equipment);

	const rawRoll = source.startingRoll;
	const startingRoll = rawRoll === null || rawRoll === undefined || rawRoll === '' || !Number.isFinite(Number(rawRoll)) ? null : toInt(rawRoll, 0);

	const rawBonds = Array.isArray(source.bonds) ? source.bonds : [];
	const bonds = rawBonds.map(normalizeBond);

	return {
		concept,
		archetypeId: toText(source.archetypeId ?? ''),
		classes,
		attributes,
		skills,
		spells,
		equipment,
		startingRoll,
		bonds,
	};
}

/**
 * Normalize a raw `advance` draft.
 *
 * @param {Object} [raw]
 * @param {Object} [actor]
 * @returns {{
 *   targetClassId: string,
 *   newClassKey: string,
 *   spendExp: boolean,
 *   skillMode: string,
 *   targetSkillId: string,
 *   newSkillKey: string,
 *   newSpellKey: string,
 *   heroicSkillKey: string,
 *   attributeKey: string,
 * }}
 */
export function normalizeAdvanceDraft(raw, actor) {
	const source = raw && typeof raw === 'object' ? raw : {};
	const exp = readNumberField(actor?.system?.resources?.exp, 0);
	const skillModeRaw = toText(source.skillMode ?? '');
	const skillMode = skillModeRaw || 'existing';

	return {
		targetClassId: toText(source.targetClassId ?? ''),
		newClassKey: toText(source.newClassKey ?? ''),
		spendExp: typeof source.spendExp === 'boolean' ? source.spendExp : exp >= EXP_PER_LEVEL,
		skillMode,
		targetSkillId: toText(source.targetSkillId ?? ''),
		newSkillKey: toText(source.newSkillKey ?? ''),
		newSpellKey: toText(source.newSpellKey ?? ''),
		heroicSkillKey: toText(source.heroicSkillKey ?? ''),
		attributeKey: toText(source.attributeKey ?? ''),
	};
}

// ---------------------------------------------------------------------------
// Computation
// ---------------------------------------------------------------------------

/**
 * Sum the free resource benefits granted by the selected classes.
 *
 * @param {Array<{ system?: Object, doc?: Object }>} selectedClasses
 * @returns {{
 *   hp: number, mp: number, ip: number,
 *   martials: { melee: boolean, ranged: boolean, armor: boolean, shields: boolean },
 *   rituals: string[],
 * }}
 */
export function computeFreeBenefits(selectedClasses) {
	const benefits = {
		hp: 0,
		mp: 0,
		ip: 0,
		martials: { melee: false, ranged: false, armor: false, shields: false },
		rituals: [],
	};
	const classes = Array.isArray(selectedClasses) ? selectedClasses : [];
	const ritualSet = new Set();

	for (const entry of classes) {
		const system = entry?.system ?? entry?.doc?.system ?? {};
		const classBenefits = system?.benefits ?? {};

		if (readBoolField(classBenefits?.resources?.hp)) benefits.hp += 5;
		if (readBoolField(classBenefits?.resources?.mp)) benefits.mp += 5;
		if (readBoolField(classBenefits?.resources?.ip)) benefits.ip += 2;

		for (const key of MARTIAL_BENEFIT_KEYS) {
			if (readBoolField(classBenefits?.martials?.[key])) benefits.martials[key] = true;
		}
		for (const key of RITUAL_BENEFIT_KEYS) {
			if (readBoolField(classBenefits?.rituals?.[key])) ritualSet.add(key);
		}
	}

	benefits.rituals = [...ritualSet];
	return benefits;
}

/**
 * Resolve the selected class entries from a draft + catalog.
 * @param {Object} draft Normalized create draft.
 * @param {Object} catalog
 * @returns {Array<Object>}
 */
function resolveSelectedClasses(draft, catalog) {
	const classes = [];
	for (const classKey of Object.keys(draft.classes ?? {})) {
		const entry = catalog?.byKey?.get(classKey);
		if (entry) classes.push(entry);
	}
	return classes;
}

/**
 * Resolve the selected equipment entries from a draft + catalog.
 * @param {Object} draft Normalized create draft.
 * @param {Object} catalog
 * @returns {{ weapons: Object[], armor: Object | null, shield: Object | null }}
 */
function resolveSelectedEquipment(draft, catalog) {
	const weapons = [];
	for (const key of draft.equipment?.weapons ?? []) {
		const entry = catalog?.byKey?.get(key);
		if (entry) weapons.push(entry);
	}
	const armorKey = draft.equipment?.armor;
	const armor = armorKey ? (catalog?.byKey?.get(armorKey) ?? null) : null;
	const shieldKey = draft.equipment?.shield;
	const shield = shieldKey ? (catalog?.byKey?.get(shieldKey) ?? null) : null;
	return { weapons, armor, shield };
}

/**
 * Read the base die size of an attribute from a draft.
 * @param {Object} draft
 * @param {"dex"|"ins"|"mig"|"wlp"} key
 * @returns {number}
 */
function attributeDie(draft, key) {
	const value = toInt(draft?.attributes?.[key], 0);
	return value > 0 ? value : 0;
}

/**
 * Read the Zenit cost of an equipment entry (0 when unknown / not purchasable).
 * @param {Object | null} entry
 * @returns {number}
 */
function equipmentCost(entry) {
	if (!entry) return 0;
	const cost = readNumberField(entry.system?.cost, 0);
	return Number.isFinite(cost) ? cost : 0;
}

/**
 * Whether an equipment entry is marked as a "martial" (职业 ♦) item.
 * @param {Object | null} entry
 * @returns {boolean}
 */
export function isMartialEquipment(entry) {
	if (!entry) return false;
	return readBoolField(entry.system?.isMartial);
}

/**
 * Compute the derived stats for a (normalized) create draft.
 *
 * @param {Object} draft Normalized create draft.
 * @param {Object} catalog Result of `loadWizardCatalog()`.
 * @returns {{
 *   level: number,
 *   hpMax: number, crisis: number, mpMax: number, ipMax: number,
 *   def: number, mdef: number, init: number,
 *   spentZenit: number, remainingBudget: number,
 *   startingRoll: number | null, totalZenit: number,
 *   benefits: Object,
 *   selectedClasses: Object[],
 *   selectedEquipment: { weapons: Object[], armor: Object | null, shield: Object | null },
 * }}
 */
export function computeDerivedStats(draft, catalog) {
	const normalized = draft?.concept ? draft : normalizeCreateDraft(draft);
	const selectedClasses = resolveSelectedClasses(normalized, catalog);
	const selectedEquipment = resolveSelectedEquipment(normalized, catalog);
	const benefits = computeFreeBenefits(selectedClasses);

	const level = Object.values(normalized.classes ?? {}).reduce((sum, value) => sum + toInt(value, 0), 0);
	const mig = attributeDie(normalized, 'mig');
	const wlp = attributeDie(normalized, 'wlp');
	const dex = attributeDie(normalized, 'dex');
	const ins = attributeDie(normalized, 'ins');

	const hpMax = level + mig * 5 + benefits.hp;
	const crisis = Math.floor(hpMax / 2);
	const mpMax = level + wlp * 5 + benefits.mp;
	const ipMax = 6 + benefits.ip;

	const armor = selectedEquipment.armor;
	const shield = selectedEquipment.shield;

	let def = dex;
	if (armor) {
		const armorDef = armor.system?.def ?? {};
		const defValue = readNumberField(armorDef, 0);
		const isFixed = readBoolField(armor.system?.isMartial) || armorDef.attribute === '' || armorDef.attribute === undefined || armorDef.attribute === null;
		def = isFixed ? defValue : dex + defValue;
	}
	if (shield) {
		def += readNumberField(shield.system?.def, 0);
	}

	let mdef = ins;
	if (armor) mdef += readNumberField(armor.system?.mdef, 0);
	if (shield) mdef += readNumberField(shield.system?.mdef, 0);

	const init = (armor ? readNumberField(armor.system?.init, 0) : 0) + (shield ? readNumberField(shield.system?.init, 0) : 0);

	let spentZenit = 0;
	for (const weapon of selectedEquipment.weapons) spentZenit += equipmentCost(weapon);
	if (armor) spentZenit += equipmentCost(armor);
	if (shield) spentZenit += equipmentCost(shield);

	const remainingBudget = STARTING_BUDGET - spentZenit;
	const startingRoll = normalized.startingRoll === null || normalized.startingRoll === undefined ? null : toInt(normalized.startingRoll, 0);
	const totalZenit = Math.max(0, remainingBudget) + (startingRoll ?? 0);

	return {
		level,
		hpMax,
		crisis,
		mpMax,
		ipMax,
		def,
		mdef,
		init,
		spentZenit,
		remainingBudget,
		startingRoll,
		totalZenit,
		benefits,
		selectedClasses,
		selectedEquipment,
	};
}

// ---------------------------------------------------------------------------
// Actor advance context
// ---------------------------------------------------------------------------

/**
 * Read a collection (Collection / Map / array / iterable / plain object) as an array.
 * @param {unknown} collection
 * @returns {Object[]}
 */
function readCollection(collection) {
	if (!collection) return [];
	if (Array.isArray(collection)) return collection;
	if (typeof collection.values === 'function') return Array.from(collection.values());
	if (typeof collection[Symbol.iterator] === 'function') return Array.from(collection);
	if (typeof collection === 'object') return Object.values(collection);
	return [];
}

/**
 * Read a system field from either an Actor instance or its `_source`.
 * @param {Object} actor
 * @param {string} path Dot path relative to `system`.
 * @returns {unknown}
 */
function readActorSystem(actor, path) {
	const segments = path.split('.');
	const pick = (root) => {
		let current = root;
		for (const segment of segments) {
			if (current === null || current === undefined) return undefined;
			current = current[segment];
		}
		return current;
	};
	const live = pick(actor?.system);
	if (live !== undefined && live !== null) return live;
	return pick(actor?._source?.system);
}

/**
 * Read a numeric field from an actor's system, unwrapping `{ value }` when needed.
 * @param {Object} actor
 * @param {string} path
 * @param {number} fallback
 * @returns {number}
 */
function readActorNumber(actor, path, fallback = 0) {
	const raw = readActorSystem(actor, path);
	return readNumberField(raw, fallback);
}

/**
 * Read an actor attribute dice size. The Character data model exposes
 * `attributes.<key>.base` (and `.current` when prepared); mocks may use `.value`.
 * @param {Object} actor
 * @param {"dex"|"ins"|"mig"|"wlp"} key
 * @returns {number}
 */
function readActorAttribute(actor, key) {
	const candidates = [`attributes.${key}.current`, `attributes.${key}.base`, `attributes.${key}.value`, `attributes.${key}`];
	for (const path of candidates) {
		const raw = readActorSystem(actor, path);
		if (raw === undefined || raw === null) continue;
		const value = readNumberField(raw, NaN);
		if (Number.isFinite(value) && value > 0) return value;
	}
	return 0;
}

/**
 * Extract the advancement context for an existing character actor.
 *
 * @param {Object} actor
 * @returns {{
 *   actorId: string,
 *   name: string,
 *   currentLevel: number,
 *   nextLevel: number,
 *   exp: number,
 *   attributes: { dex: number, ins: number, mig: number, wlp: number },
 *   hpMax: number,
 *   mpMax: number,
 *   classes: Array<{ id: string, name: string, fuid: string, level: number, mastered: boolean }>,
 *   nonMasteredCount: number,
 *   skills: Array<{ id: string, name: string, fuid: string, classValue: string, level: number, max: number }>,
 *   spells: Array<{ id: string, name: string, fuid: string }>,
 *   wizardRevision: number,
 * }}
 */
export function extractActorAdvanceContext(actor) {
	const currentLevel = readActorNumber(actor, 'level.value', 1);
	const nextLevel = currentLevel + 1;
	const exp = readActorNumber(actor, 'resources.exp.value', 0);

	const attributes = {};
	for (const key of ATTRIBUTE_KEYS) {
		attributes[key] = readActorAttribute(actor, key);
	}

	const items = readCollection(actor?.items);

	const classes = [];
	const skills = [];
	const spells = [];

	for (const item of items) {
		if (!item) continue;
		const type = toText(item.type ?? item.system?.type ?? '');
		const id = toText(item.id ?? item._id ?? '');
		const name = toText(item.name ?? '');
		const system = item.system ?? item?._source?.system ?? {};
		const fuid = normalizeFuid(system.fuid ?? item.fuid ?? '');

		if (type === 'class') {
			const level = toInt(system?.level?.value, 0);
			classes.push({ id, name, fuid, level, mastered: level >= CLASS_MAX_LEVEL });
		} else if (type === 'skill') {
			skills.push({
				id,
				name,
				fuid,
				classValue: normalizeFuid(system?.class?.value ?? ''),
				level: toInt(system?.level?.value, 0),
				max: toInt(system?.level?.max, 10),
			});
		} else if (type === 'spell') {
			spells.push({ id, name, fuid });
		}
	}

	const nonMasteredCount = classes.filter((cls) => !cls.mastered).length;

	const wizardRevisionRaw = actor?.flags?.projectfu?.wizardRevision ?? actor?._source?.flags?.projectfu?.wizardRevision ?? 0;

	return {
		actorId: toText(actor?.id ?? actor?._id ?? ''),
		name: toText(actor?.name ?? ''),
		currentLevel,
		nextLevel,
		exp,
		attributes,
		hpMax: readActorNumber(actor, 'resources.hp.max', 0),
		mpMax: readActorNumber(actor, 'resources.mp.max', 0),
		classes,
		nonMasteredCount,
		skills,
		spells,
		wizardRevision: Number(wizardRevisionRaw) || 0,
	};
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Build a validation issue.
 * @param {string} stepId
 * @param {"error"|"warning"} severity
 * @param {string} message
 * @param {string} [itemId]
 * @returns {{ stepId: string, severity: "error"|"warning", message: string, itemId?: string }}
 */
function issue(stepId, severity, message, itemId) {
	const out = { stepId, severity, message };
	if (itemId !== undefined) out.itemId = itemId;
	return out;
}

/**
 * Find a catalog entry by id/key with a fuid-aware fallback.
 * @param {Object} catalog
 * @param {string} key
 * @param {string} [type]
 * @returns {Object | undefined}
 */
function resolveCatalogEntry(catalog, key, type) {
	if (!key) return undefined;
	const direct = catalog?.byKey?.get(key);
	if (direct) return direct;
	const target = normalizeFuid(key);
	const pools = type ? [catalog?.[type] ?? []] : [catalog?.classes ?? [], catalog?.skills ?? [], catalog?.weapons ?? [], catalog?.armors ?? [], catalog?.shields ?? []];
	for (const pool of pools) {
		const found = findEntryByFuid(pool, target);
		if (found) return found;
	}
	return undefined;
}

/**
 * Sum the skill levels recorded for a given class key.
 * @param {Object} draft
 * @param {string} classKey
 * @returns {number}
 */
function skillLevelSumForClass(draft, classKey) {
	const map = draft?.skills?.[classKey] ?? {};
	let sum = 0;
	for (const value of Object.values(map)) sum += toInt(value, 0);
	return sum;
}

/**
 * Determine whether the draft's selected classes grant a given martial benefit.
 * @param {Object[]} selectedClasses
 * @param {"melee"|"ranged"|"armor"|"shields"} benefitKey
 * @returns {boolean}
 */
function hasMartialBenefit(selectedClasses, benefitKey) {
	const benefits = computeFreeBenefits(selectedClasses);
	return Boolean(benefits.martials[benefitKey]);
}

/**
 * Determine which martial benefit an equipment entry requires.
 * @param {Object} entry
 * @returns {"melee"|"ranged"|"armor"|"shields"|null}
 */
function requiredMartialBenefit(entry) {
	if (!entry || !isMartialEquipment(entry)) return null;
	if (entry.type === 'armor') return 'armor';
	if (entry.type === 'shield') return 'shields';
	if (entry.type === 'weapon') {
		const weaponType = toText(entry.system?.type?.value ?? '');
		return weaponType === 'ranged' ? 'ranged' : 'melee';
	}
	return null;
}

/**
 * Validate a normalized `create` draft.
 *
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Array<{ stepId: string, severity: "error"|"warning", message: string, itemId?: string }>}
 */
export function validateCreateDraft(draft, catalog) {
	const normalized = draft?.concept ? draft : normalizeCreateDraft(draft);
	const issues = [];

	// --- concept ---
	if (!toText(normalized.concept?.name)) {
		issues.push(issue('concept', 'error', '请填写角色名称。', 'name'));
	}
	if (!toText(normalized.concept?.identity)) {
		issues.push(issue('concept', 'warning', '未填写角色身份，建议补充一句身份描述。', 'identity'));
	}
	if (!toText(normalized.concept?.theme)) {
		issues.push(issue('concept', 'warning', '未选择角色主题。', 'theme'));
	}
	if (!toText(normalized.concept?.origin)) {
		issues.push(issue('concept', 'warning', '未填写角色起源。', 'origin'));
	}

	// --- classes ---
	const classEntries = Object.entries(normalized.classes ?? {}).filter(([, level]) => toInt(level, 0) > 0);
	let totalLevel = 0;
	let invalidClassCount = 0;
	for (const [classKey, levelRaw] of classEntries) {
		const level = toInt(levelRaw, 0);
		totalLevel += level;
		const entry = catalog?.byKey?.get(classKey);
		if (!entry) invalidClassCount += 1;
		if (level < 1 || level > 4) {
			issues.push(issue('classes', 'error', `每个职业的等级需在 1–4 之间（当前 ${level} 级）。`, classKey));
		}
		if (entry && entry.type && entry.type !== 'class') {
			issues.push(issue('classes', 'error', `所选条目「${entry.name}」不是职业。`, classKey));
		}
	}
	if (classEntries.length < 2) {
		issues.push(issue('classes', 'error', '起始必须至少选择 2 个职业。'));
	}
	if (classEntries.length > 3) {
		issues.push(issue('classes', 'error', '起始最多只能选择 3 个职业。'));
	}
	if (totalLevel !== 5) {
		issues.push(issue('classes', 'error', `起始等级总和必须为 5（当前 ${totalLevel}）。`));
	}
	if (invalidClassCount > 0) {
		issues.push(issue('classes', 'error', '存在未在当前合集包中找到的职业。', 'classes'));
	}

	// --- attributes ---
	const preset = findPreset(normalized.attributes?.preset);
	if (!preset) {
		issues.push(issue('attributes', 'error', '请选择一个属性阵型。', 'preset'));
	} else {
		const dice = ATTRIBUTE_KEYS.map((key) => attributeDie(normalized, key));
		if (!sameDiceMultiset(dice, preset.dice)) {
			issues.push(issue('attributes', 'error', `属性骰必须与所选阵型「${preset.label}」匹配（${preset.dice.map((d) => 'd' + d).join('/')}）。`, 'attributes'));
		}
	}

	// --- skills ---
	const selectedClasses = resolveSelectedClasses(normalized, catalog);
	const selectedClassKeys = classEntries.map(([key]) => key);

	for (const classKey of selectedClassKeys) {
		const classLevel = toInt(normalized.classes[classKey], 0);
		const classEntry = catalog?.byKey?.get(classKey);
		const skillMap = normalized.skills?.[classKey] ?? {};
		const sum = skillLevelSumForClass(normalized, classKey);

		if (sum !== classLevel) {
			issues.push(issue('skills', 'error', `「${classEntry?.name ?? classKey}」的技能总等级需等于职业等级 ${classLevel}（当前 ${sum}）。`, classKey));
		}

		let spellcastingSl = 0;
		let hasSpellcasting = false;
		for (const [skillKey, slRaw] of Object.entries(skillMap)) {
			const sl = toInt(slRaw, 0);
			const skillEntry = catalog?.byKey?.get(skillKey);
			const max = toInt(skillEntry?.system?.level?.max, 10) || 10;
			if (sl < 1) {
				issues.push(issue('skills', 'error', `技能等级至少为 1。`, skillKey));
				continue;
			}
			if (sl > max) {
				issues.push(issue('skills', 'error', `技能「${skillEntry?.name ?? skillKey}」等级超过上限 ${max}。`, skillKey));
			}
			if (SPELLCASTING_SKILL_FUIDS.has(normalizeFuid(skillEntry?.fuid))) {
				hasSpellcasting = true;
				spellcastingSl = Math.max(spellcastingSl, sl);
			}
		}

		if (hasSpellcasting) {
			// Count spells belonging to this class (by class value/fuid) or unassigned to any known class.
			const classFuid = normalizeFuid(classEntry?.fuid);
			const classSpellCount = (normalized.spells ?? []).filter((spellKey) => {
				const spellEntry = catalog?.byKey?.get(spellKey);
				if (!spellEntry) return false;
				return normalizeFuid(spellEntry.classValue) === classFuid;
			}).length;
			if (classSpellCount > spellcastingSl) {
				issues.push(issue('skills', 'error', `法术数量（${classSpellCount}）超过施法技能等级上限（${spellcastingSl}）。`, classKey));
			} else if (classSpellCount < spellcastingSl) {
				issues.push(issue('skills', 'warning', `可再选择 ${spellcastingSl - classSpellCount} 个该职业的法术。`, classKey));
			}
		}
	}

	// Unknown skill entries (not tied to a class in draft) should still be checked for max.
	for (const map of Object.values(normalized.skills ?? {})) {
		if (!map || typeof map !== 'object') continue;
		for (const [skillKey, slRaw] of Object.entries(map)) {
			if (!catalog?.byKey?.get(skillKey)) {
				issues.push(issue('skills', 'error', '存在未在当前合集包中找到的技能。', skillKey));
			}
			const sl = toInt(slRaw, 0);
			const skillEntry = catalog?.byKey?.get(skillKey);
			const max = toInt(skillEntry?.system?.level?.max, 10) || 10;
			if (sl > max) {
				// avoid duplicate issue if already reported above
				const already = issues.some((i) => i.stepId === 'skills' && i.itemId === skillKey && i.severity === 'error' && /超过上限/.test(i.message));
				if (!already) {
					issues.push(issue('skills', 'error', `技能「${skillEntry?.name ?? skillKey}」等级超过上限 ${max}。`, skillKey));
				}
			}
		}
	}

	// --- equipment ---
	const equipment = resolveSelectedEquipment(normalized, catalog);
	const selectedEquipmentEntries = [...equipment.weapons];
	if (equipment.armor) selectedEquipmentEntries.push(equipment.armor);
	if (equipment.shield) selectedEquipmentEntries.push(equipment.shield);

	let spent = 0;
	for (const entry of selectedEquipmentEntries) spent += equipmentCost(entry);
	if (spent > STARTING_BUDGET) {
		issues.push(issue('equipment', 'error', `装备总价（${spent}Z）超过起始预算 ${STARTING_BUDGET}Z。`, 'equipment'));
	}

	for (const key of [...normalized.equipment.weapons, normalized.equipment.armor, normalized.equipment.shield].filter(Boolean)) {
		const entry = catalog?.byKey?.get(key);
		if (!entry) {
			issues.push(issue('equipment', 'error', '存在未在当前合集包中找到的装备。', key));
			continue;
		}
		const required = requiredMartialBenefit(entry);
		if (required && !hasMartialBenefit(selectedClasses, required)) {
			issues.push(issue('equipment', 'error', `装备「${entry.name}」需要对应的职业武艺权限。`, key));
		}
	}

	// starting roll: warning only
	if (normalized.startingRoll === null || normalized.startingRoll === undefined) {
		issues.push(issue('equipment', 'warning', '尚未投掷起始资金（2d6×10）。', 'startingRoll'));
	}

	// --- bonds (optional, 0–6) ---
	const bonds = Array.isArray(normalized.bonds) ? normalized.bonds : [];
	if (bonds.length > MAX_BONDS) {
		issues.push(issue('bonds', 'error', `羁绊数量不能超过 ${MAX_BONDS} 条（当前 ${bonds.length}）。`));
	}
	bonds.forEach((bond, index) => {
		const name = toText(bond?.name);
		const emotionCount = [bond?.admInf, bond?.loyMis, bond?.affHat].filter((value) => toText(value)).length;
		if (!name) {
			issues.push(issue('bonds', 'error', `第 ${index + 1} 条羁绊缺少羁绊对象名称。`, `bond:${index}`));
		}
		if (emotionCount === 0) {
			issues.push(issue('bonds', 'error', `第 ${index + 1} 条羁绊未选择任何情感。`, `bond:${index}`));
		}
	});

	return issues;
}

/**
 * Validate a normalized `advance` draft against an actor.
 *
 * @param {Object} draft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Array<{ stepId: string, severity: "error"|"warning", message: string, itemId?: string }>}
 */
export function validateAdvanceDraft(draft, actor, catalog) {
	const ctx = extractActorAdvanceContext(actor);
	const normalized = normalizeAdvanceDraft(draft, actor);
	const issues = [];

	// --- advance-class ---
	if (ctx.currentLevel >= MAX_CHARACTER_LEVEL) {
		issues.push(issue('advance-class', 'error', `角色已达到最高等级 ${MAX_CHARACTER_LEVEL}，无法继续升级。`, 'level'));
	}

	const existingClass = ctx.classes.find((cls) => cls.id === normalized.targetClassId) ?? null;
	const wantsNewClass = !existingClass && (Boolean(normalized.newClassKey) || Boolean(normalized.targetClassId));

	if (!existingClass && !normalized.targetClassId && !normalized.newClassKey) {
		issues.push(issue('advance-class', 'error', '请选择一个要升级的已有职业，或新开一个职业。', 'targetClassId'));
	}

	if (existingClass) {
		if (existingClass.level >= CLASS_MAX_LEVEL) {
			issues.push(issue('advance-class', 'error', `职业「${existingClass.name}」已达到 10 级，无法继续升级。`, existingClass.id));
		}
	}

	if (wantsNewClass) {
		if (ctx.nonMasteredCount >= MAX_NON_MASTERED_CLASSES) {
			issues.push(issue('advance-class', 'error', `已有 ${MAX_NON_MASTERED_CLASSES} 个未精通职业，不能新开职业。`, 'newClassKey'));
		}
		if (normalized.newClassKey) {
			const newClassEntry = resolveCatalogEntry(catalog, normalized.newClassKey, 'classes');
			if (!newClassEntry) {
				issues.push(issue('advance-class', 'error', '所选新职业未在当前合集包中找到。', normalized.newClassKey));
			} else if (ctx.classes.some((cls) => normalizeFuid(cls.fuid) === normalizeFuid(newClassEntry.fuid))) {
				issues.push(issue('advance-class', 'error', `角色已拥有职业「${newClassEntry.name}」。`, normalized.newClassKey));
			}
		} else if (ctx.nonMasteredCount < MAX_NON_MASTERED_CLASSES) {
			issues.push(issue('advance-class', 'error', '请选择要新开的职业。', 'newClassKey'));
		}
	}

	const targetClassFuid = existingClass ? existingClass.fuid : normalizeFuid(resolveCatalogEntry(catalog, normalized.newClassKey, 'classes')?.fuid ?? normalized.newClassKey);
	const targetClassLevel = existingClass ? existingClass.level + 1 : 1;

	// --- advance-skill ---
	let chosenSkill = null;
	let chosenSkillLevel = 0;
	const raisingExisting = normalized.skillMode !== 'new' && Boolean(normalized.targetSkillId);
	const learningNew = normalized.skillMode === 'new' || (!raisingExisting && Boolean(normalized.newSkillKey));
	if (raisingExisting) {
		const existingSkill = ctx.skills.find((skill) => skill.id === normalized.targetSkillId);
		if (!existingSkill) {
			issues.push(issue('advance-skill', 'error', '所选技能不存在于角色身上。', normalized.targetSkillId));
		} else if (existingSkill.classValue && targetClassFuid && existingSkill.classValue !== targetClassFuid) {
			issues.push(issue('advance-skill', 'error', '只能提升目标职业的技能。', normalized.targetSkillId));
		} else if (existingSkill.level >= existingSkill.max) {
			issues.push(issue('advance-skill', 'error', `技能「${existingSkill.name}」已达到等级上限 ${existingSkill.max}。`, normalized.targetSkillId));
		} else {
			chosenSkill = { fuid: existingSkill.fuid, name: existingSkill.name };
			chosenSkillLevel = existingSkill.level + 1;
		}
	} else if (learningNew && normalized.newSkillKey) {
		const skillEntry = resolveCatalogEntry(catalog, normalized.newSkillKey, 'skills') ?? resolveCatalogEntry(catalog, normalized.newSkillKey);
		if (!skillEntry) {
			issues.push(issue('advance-skill', 'error', '所选新技能未在当前合集包中找到。', normalized.newSkillKey));
		} else if (skillEntry.type && !['skill', 'classFeature', 'miscAbility'].includes(skillEntry.type)) {
			issues.push(issue('advance-skill', 'error', '所选条目不是职业技能。', normalized.newSkillKey));
		} else {
			chosenSkill = { fuid: skillEntry.fuid, name: skillEntry.name };
			chosenSkillLevel = 1;
		}
	} else {
		issues.push(issue('advance-skill', 'error', '必须为目标职业选择 1 点技能。', 'skill'));
	}

	// Spell selection reminder for spellcasting skills.
	if (chosenSkill && SPELLCASTING_SKILL_FUIDS.has(normalizeFuid(chosenSkill.fuid))) {
		if (!normalized.newSpellKey) {
			issues.push(issue('advance-skill', 'warning', '该施法技能可额外选择一个法术。', 'newSpellKey'));
		} else {
			const knownSpellFuid = normalizeFuid(resolveCatalogEntry(catalog, normalized.newSpellKey, 'spells')?.fuid ?? normalized.newSpellKey);
			if (chosenSkillLevel > 1 && ctx.spells.some((spell) => spell.fuid === knownSpellFuid)) {
				issues.push(issue('advance-skill', 'error', '角色已掌握该法术，请选择其他法术。', normalized.newSpellKey));
			}
		}
	}

	// --- advance-milestone ---
	if (targetClassLevel >= CLASS_MAX_LEVEL) {
		if (!normalized.heroicSkillKey) {
			issues.push(issue('advance-milestone', 'error', '职业升至 10 级时必须选择 1 项英雄技能。', 'heroicSkillKey'));
		} else {
			const heroicEntry = catalog?.byKey?.get(normalized.heroicSkillKey) ?? findEntryByFuid(catalog?.heroics ?? [], normalized.heroicSkillKey);
			if (!heroicEntry) {
				issues.push(issue('advance-milestone', 'error', '所选英雄技能未在当前合集包中找到。', normalized.heroicSkillKey));
			}
		}
	}

	if (ctx.nextLevel === 20 || ctx.nextLevel === 40) {
		const attributeKey = normalizeFuid(normalized.attributeKey);
		if (!attributeKey || !ATTRIBUTE_KEYS.includes(attributeKey)) {
			issues.push(issue('advance-milestone', 'error', '到达 20/40 级时必须选择 1 项基础属性升阶。', 'attributeKey'));
		} else {
			const currentDie = toInt(ctx.attributes[attributeKey], 0);
			const hasHigherDie = DIE_SIZES.some((die) => die > currentDie);
			if (currentDie >= 12 || !hasHigherDie) {
				issues.push(issue('advance-milestone', 'error', `属性「${ATTRIBUTE_LABELS[attributeKey] ?? attributeKey}」已达到 d12 上限。`, attributeKey));
			}
		}
	}

	return issues;
}
