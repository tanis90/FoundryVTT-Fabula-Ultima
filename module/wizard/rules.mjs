/**
 * Rules constants, draft normalization, derived-stat computation and validation
 * for the character creation / advancement wizard.
 *
 * Pure ESM, zero DOM / Foundry runtime dependency.
 */

import { findEntryByFuid, normalizeFuid, normalizeName } from './catalog.mjs';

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

/** Valid base dice sizes (includes d12 for Lv 20/40 advancement milestones). */
export const DIE_SIZES = Object.freeze([6, 8, 10, 12]);

/** Legal base dice sizes during character creation (no d12 at creation). */
export const CREATE_DIE_SIZES = Object.freeze([6, 8, 10]);

/** Universal core heroic skill FUIDs. */
export const UNIVERSAL_HEROIC_FUIDS = Object.freeze(new Set(['ambidextrous', 'extra-hp', 'extra-mp', 'extra-ip', 'extra-spells']));

/** Gadget tracks supported by the Tinkerer sub-choice. */
export const GADGET_TRACKS = Object.freeze(['alchemy', 'infusion', 'magitech']);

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

/**
 * Clamp an integer into `[min, max]`.
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clampInt(value, min, max) {
	return Math.max(min, Math.min(max, toInt(value, 0)));
}

/**
 * Normalize gadget track allocation into `{ alchemy, infusion, magitech }` ints `0..3`.
 * @param {unknown} raw
 * @returns {{ alchemy: number, infusion: number, magitech: number }}
 */
function normalizeGadgets(raw) {
	const source = raw && typeof raw === 'object' ? raw : {};
	return {
		alchemy: clampInt(source.alchemy, 0, 3),
		infusion: clampInt(source.infusion, 0, 3),
		magitech: clampInt(source.magitech, 0, 3),
	};
}

/**
 * Normalize a `chimeristAttr` value to `'ins' | 'mig' | ''`.
 * @param {unknown} value
 * @returns {'ins'|'mig'|''}
 */
function normalizeChimeristAttr(value) {
	const normalized = normalizeFuid(value);
	return normalized === 'ins' || normalized === 'mig' ? normalized : '';
}

/**
 * Dedupe non-empty strings from an array-like value.
 * @param {unknown} value
 * @returns {string[]}
 */
function normalizeStringList(value) {
	if (!Array.isArray(value)) return [];
	const seen = new Set();
	const out = [];
	for (const entry of value) {
		const text = toText(entry);
		if (!text || seen.has(text)) continue;
		seen.add(text);
		out.push(text);
	}
	return out;
}

/**
 * Convert a raw `equipment.weapons` value (array or `{ [key]: qty }` record) into a string array.
 * @param {unknown} rawWeapons
 * @returns {string[]}
 */
function weaponListFromRaw(rawWeapons) {
	if (Array.isArray(rawWeapons)) return rawWeapons.map((k) => toText(k)).filter(Boolean);
	if (rawWeapons && typeof rawWeapons === 'object') {
		const out = [];
		for (const [rawKey, qtyRaw] of Object.entries(rawWeapons)) {
			const key = toText(rawKey);
			const qty = clampInt(qtyRaw, 0, 10);
			if (!key) continue;
			for (let i = 0; i < qty; i += 1) out.push(key);
		}
		return out;
	}
	return [];
}

/**
 * Collect nested split-key fragments (e.g. `skills['system:projectfu']['classes:xxx']`) back into
 * `{ [classKey]: { [skillKey]: level } }` maps. Host `expandPatchPaths` splits dots at the top level,
 * which can nest catalog keys containing dots — leaf skill maps have non-object values.
 * @param {unknown} node
 * @param {string} prefix
 * @param {Record<string, Object>} out
 */
function collectSkillMaps(node, prefix, out) {
	if (!node || typeof node !== 'object' || Array.isArray(node)) return;
	for (const [rawKey, value] of Object.entries(node)) {
		if (!rawKey || !value || typeof value !== 'object' || Array.isArray(value)) continue;
		const fullKey = prefix ? `${prefix}.${rawKey}` : rawKey;
		const values = Object.values(value);
		const isLeafMap = values.every((entry) => entry === null || typeof entry !== 'object');
		if (isLeafMap) out[fullKey] = { ...(out[fullKey] ?? {}), ...value };
		else collectSkillMaps(value, fullKey, out);
	}
}

/**
 * Given current attributes (`{ preset, dex, ins, mig, wlp }`), assign `targetDie` to `attrKey`
 * using the chosen preset's dice pool: assign from unassigned pool dice when available,
 * otherwise swap with the attribute currently holding `targetDie`. Never permits d12 in
 * creation presets (`6 / 8 / 10` only).
 *
 * @param {Object} attributes
 * @param {"dex"|"ins"|"mig"|"wlp"} attrKey
 * @param {number} targetDie
 * @returns {Object}
 */
export function assignAttributeDie(attributes, attrKey, targetDie) {
	const next = { ...(attributes && typeof attributes === 'object' ? attributes : {}) };
	const preset = findPreset(next.preset);
	const key = toText(attrKey);
	const die = toInt(targetDie, 0);
	if (!preset || !ATTRIBUTE_KEYS.includes(key)) return next;
	if (!preset.dice.includes(die) || !CREATE_DIE_SIZES.includes(die)) return next;
	if (toInt(next[key], 0) === die) return next;

	const currentDice = ATTRIBUTE_KEYS.map((attr) => toInt(next[attr], 0));
	const poolCount = preset.dice.filter((d) => d === die).length;
	const currentCount = currentDice.filter((d) => d === die).length;

	if (currentCount < poolCount) {
		next[key] = die;
		return next;
	}

	const swapKey = ATTRIBUTE_KEYS.find((attr) => attr !== key && toInt(next[attr], 0) === die);
	if (swapKey) {
		next[swapKey] = toInt(next[key], 0);
		next[key] = die;
		return next;
	}

	return next;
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
	const weapons = weaponListFromRaw(e.weapons);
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
 *   arcanumKey: string,
 *   chimeristAttr: 'ins'|'mig'|'',
 *   gadgets: { alchemy: number, infusion: number, magitech: number },
 *   magisphereSpells: string[],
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
		const flatSkillMaps = {};
		collectSkillMaps(source.skills, '', flatSkillMaps);
		for (const [classKey, map] of Object.entries(flatSkillMaps)) {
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

	const spells = normalizeStringList(source.spells);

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
		arcanumKey: toText(source.arcanumKey ?? ''),
		chimeristAttr: normalizeChimeristAttr(source.chimeristAttr),
		gadgets: normalizeGadgets(source.gadgets),
		magisphereSpells: normalizeStringList(source.magisphereSpells),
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
 *   identity: string,
 *   theme: string,
 *   chimeristAttr: 'ins'|'mig'|'',
 *   gadgetTrack: 'alchemy'|'infusion'|'magitech'|'',
 *   magisphereSpells: string[],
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
		identity: toText(source.identity ?? ''),
		theme: toText(source.theme ?? ''),
		chimeristAttr: normalizeChimeristAttr(source.chimeristAttr),
		gadgetTrack: GADGET_TRACKS.includes(normalizeFuid(source.gadgetTrack)) ? normalizeFuid(source.gadgetTrack) : '',
		magisphereSpells: normalizeStringList(source.magisphereSpells),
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
		if (toInt(draft.classes[classKey], 0) <= 0) continue;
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
	for (const key of weaponListFromRaw(draft.equipment?.weapons)) {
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
 *   skillBonuses: { hp: number, mp: number, def: number },
 *   selectedClasses: Object[],
 *   selectedEquipment: { weapons: Object[], armor: Object | null, shield: Object | null },
 * }}
 */
export function computeDerivedStats(draft, catalog) {
	const normalized = normalizeCreateDraft(draft);
	const selectedClasses = resolveSelectedClasses(normalized, catalog);
	const selectedEquipment = resolveSelectedEquipment(normalized, catalog);
	const benefits = computeFreeBenefits(selectedClasses);

	const level = Object.values(normalized.classes ?? {}).reduce((sum, value) => sum + toInt(value, 0), 0);
	const mig = attributeDie(normalized, 'mig');
	const wlp = attributeDie(normalized, 'wlp');
	const dex = attributeDie(normalized, 'dex');
	const ins = attributeDie(normalized, 'ins');

	const armor = selectedEquipment.armor;
	const shield = selectedEquipment.shield;

	// Static skill bonuses: Guardian Fortress (+3 HP / SL), Loremaster Focused (+3 MP / SL),
	// Rogue Dodge (+1 DEF / SL when unarmored or wearing non-martial armor and no shield).
	const skillBonuses = { hp: 0, mp: 0, def: 0 };
	const canUseDodge = !shield && (!armor || !isMartialEquipment(armor));
	for (const skillMap of Object.values(normalized.skills ?? {})) {
		if (!skillMap || typeof skillMap !== 'object') continue;
		for (const [skillKey, slRaw] of Object.entries(skillMap)) {
			const sl = toInt(slRaw, 0);
			if (sl <= 0) continue;
			const skillEntry = catalog?.byKey?.get(skillKey);
			const fuid = normalizeFuid(skillEntry?.fuid ?? (!String(skillKey).includes(':') ? skillKey : ''));
			const name = normalizeName(skillEntry?.name);
			if (fuid === 'fortress' || name === 'fortress' || skillEntry?.name === '不动要塞') skillBonuses.hp += sl * 3;
			if (fuid === 'focused' || name === 'focused' || skillEntry?.name === '集中') skillBonuses.mp += sl * 3;
			if (canUseDodge && (fuid === 'dodge' || name === 'dodge' || skillEntry?.name === '闪避')) skillBonuses.def += sl;
		}
	}

	const hpMax = level + mig * 5 + benefits.hp + skillBonuses.hp;
	const crisis = Math.floor(hpMax / 2);
	const mpMax = level + wlp * 5 + benefits.mp + skillBonuses.mp;
	const ipMax = 6 + benefits.ip;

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
	def += skillBonuses.def;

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
		skillBonuses,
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
 * Read a spell's `isOffensive` flag (`isOffensive.value` on real projectFU spell items),
 * falling back to `hasRoll.value` when the flag is absent.
 * @param {Object} system Spell item system data.
 * @returns {boolean}
 */
function readSpellOffensiveFlag(system) {
	const raw = system?.isOffensive;
	if (raw !== undefined && raw !== null) return readBoolField(raw);
	return readBoolField(system?.hasRoll);
}

/**
 * Resolve the gadget track (`alchemy` / `infusion` / `magitech`) for a gadget `classFeature` entry.
 * Matches the normalized FUID (`gadget-alchemy`), `system.gadget.track`, or the item name
 * (`Gadget - Alchemy`, `装置：炼金术`, ...). Returns `''` when the entry is not a gadget feature.
 * @param {string} name
 * @param {string} fuid Normalized FUID.
 * @param {Object} [system]
 * @returns {'alchemy'|'infusion'|'magitech'|''}
 */
function resolveGadgetTrack(name, fuid, system) {
	const explicit = normalizeFuid(system?.gadget?.track ?? '');
	if (GADGET_TRACKS.includes(explicit)) return explicit;
	const fuidMatch = /^gadget-(alchemy|infusion|magitech)$/i.exec(toText(fuid));
	if (fuidMatch) return /** @type {'alchemy'|'infusion'|'magitech'} */ (fuidMatch[1].toLowerCase());
	const nameMatch = /gadget\s*[-:：]?\s*(alchemy|infusion|magitech)\b/i.exec(toText(name));
	if (nameMatch) return /** @type {'alchemy'|'infusion'|'magitech'} */ (nameMatch[1].toLowerCase());
	return '';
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
 *   spells: Array<{ id: string, name: string, fuid: string, isOffensive: boolean }>,
 *   gadgets: Array<{ track: string, tier: number }>,
 *   level: number,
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
	const heroics = [];
	const gadgets = [];
	// Track best tier per gadget track; a character may hold several gadget feature items.
	const gadgetTiers = new Map();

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
				level: readNumberField(system?.level, 0),
				max: readNumberField(system?.level?.max, 10),
			});
		} else if (type === 'spell') {
			spells.push({ id, name, fuid, isOffensive: readSpellOffensiveFlag(system) });
		} else if (type === 'heroic') {
			heroics.push({ id, name, fuid });
		} else if (type === 'classFeature') {
			const track = resolveGadgetTrack(name, fuid, system);
			if (track) {
				const tier = Math.max(1, Math.min(3, readNumberField(system?.gadget?.tier ?? system?.level?.value, 1)));
				if (!gadgetTiers.has(track) || tier > gadgetTiers.get(track)) gadgetTiers.set(track, tier);
			}
		}
	}

	for (const track of GADGET_TRACKS) {
		if (gadgetTiers.has(track)) gadgets.push({ track, tier: gadgetTiers.get(track) });
	}

	const nonMasteredCount = classes.filter((cls) => !cls.mastered).length;

	const wizardRevisionRaw = actor?.flags?.projectfu?.wizardRevision ?? actor?._source?.flags?.projectfu?.wizardRevision ?? 0;

	return {
		actorId: toText(actor?.id ?? actor?._id ?? ''),
		name: toText(actor?.name ?? ''),
		currentLevel,
		nextLevel,
		level: currentLevel,
		exp,
		attributes,
		hpMax: readActorNumber(actor, 'resources.hp.max', 0),
		mpMax: readActorNumber(actor, 'resources.mp.max', 0),
		classes,
		nonMasteredCount,
		skills,
		spells,
		gadgets,
		heroics,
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
 * Highest SL recorded for a skill with the given FUID across all draft class skill maps.
 * @param {Object} draft Normalized create draft.
 * @param {Object} catalog
 * @param {string} targetFuid
 * @returns {number}
 */
function skillSlByFuid(draft, catalog, targetFuid) {
	let best = 0;
	for (const map of Object.values(draft?.skills ?? {})) {
		if (!map || typeof map !== 'object') continue;
		for (const [skillKey, slRaw] of Object.entries(map)) {
			const sl = toInt(slRaw, 0);
			if (sl <= 0) continue;
			const skillEntry = catalog?.byKey?.get(skillKey);
			const fuid = normalizeFuid(skillEntry?.fuid ?? (!String(skillKey).includes(':') ? skillKey : ''));
			if (fuid === targetFuid) best = Math.max(best, sl);
		}
	}
	return best;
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
		const rawWeaponType = entry.system?.type;
		const weaponType = toText(rawWeaponType && typeof rawWeaponType === 'object' ? rawWeaponType.value : rawWeaponType).toLowerCase();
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
	const normalized = normalizeCreateDraft(draft);
	const issues = [];

	// --- concept ---
	if (!toText(normalized.concept?.name)) {
		issues.push(issue('concept', 'error', '请填写角色名称。', 'name'));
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

	// --- attributes (create mode: d6 / d8 / d10 only, never d12) ---
	const preset = findPreset(normalized.attributes?.preset);
	if (!preset) {
		issues.push(issue('attributes', 'error', '请选择一个属性阵型。', 'preset'));
	} else {
		const dice = ATTRIBUTE_KEYS.map((key) => attributeDie(normalized, key));
		if (dice.some((die) => !CREATE_DIE_SIZES.includes(die))) {
			issues.push(issue('attributes', 'error', '创建角色属性骰仅允许 d6 / d8 / d10（禁止 d12）。', 'attributes'));
		}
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
				issues.push(issue('skills', 'warning', `「${classEntry?.name ?? classKey}」还可再选择 ${spellcastingSl - classSpellCount} 个法术。`, classKey));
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

	// --- class sub-choices (nested on skills step) ---
	const bindAndSummonSl = skillSlByFuid(normalized, catalog, 'bind-and-summon');
	if (bindAndSummonSl >= 1) {
		const arcanaList = Array.isArray(catalog?.arcana) ? catalog.arcana : [];
		if (arcanaList.length > 0 && !toText(normalized.arcanumKey)) {
			issues.push(issue('skills', 'error', '秘术师（Arcanist）：请选择一个契约秘术（Arcanum）。', 'arcanumKey'));
		}
	}

	const spellMimicSl = skillSlByFuid(normalized, catalog, 'spell-mimic');
	const ritualChimerismSl = skillSlByFuid(normalized, catalog, 'ritual-chimerism');
	if (spellMimicSl >= 1 || ritualChimerismSl >= 1) {
		if (normalized.chimeristAttr !== 'ins' && normalized.chimeristAttr !== 'mig') {
			issues.push(issue('skills', 'error', '奇美拉师（Chimerist）：请选择魔法属性（[INS + WLP] 或 [MIG + WLP]）。', 'chimeristAttr'));
		}
	}

	const gadgetsSl = skillSlByFuid(normalized, catalog, 'gadgets');
	if (gadgetsSl >= 1) {
		const g = normalizeGadgets(normalized.gadgets);
		const sum = g.alchemy + g.infusion + g.magitech;
		if (sum !== gadgetsSl) {
			issues.push(issue('skills', 'error', `小发明（Gadgets）：炼金/注入/魔科投入之和需等于技能等级 ${gadgetsSl}（当前 ${sum}，单项 0–3）。`, 'gadgets'));
		}
		if (g.magitech >= 3 && (normalized.magisphereSpells?.length ?? 0) !== 3) {
			issues.push(issue('skills', 'error', '魔科（Magitech）达到 3 点：请选择正好 3 个魔球法术（Magisphere Spells）。', 'magisphereSpells'));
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

	for (const key of [...weaponListFromRaw(normalized.equipment?.weapons), normalized.equipment.armor, normalized.equipment.shield].filter(Boolean)) {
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

	return issues;
}

/** Known class metadata keyed by normalized FUID (Chinese labels for UI chrome, English names verbatim). */
export const CLASS_PREREQ_INFO = Object.freeze({
	elementalist: Object.freeze({ zh: '元素师', en: 'Elementalist' }),
	entropist: Object.freeze({ zh: '熵师', en: 'Entropist' }),
	spiritist: Object.freeze({ zh: '灵术师', en: 'Spiritist' }),
	chimerist: Object.freeze({ zh: '奇美拉师', en: 'Chimerist' }),
	arcanist: Object.freeze({ zh: '秘术师', en: 'Arcanist' }),
	darkblade: Object.freeze({ zh: '暗刃', en: 'Darkblade' }),
	fury: Object.freeze({ zh: '狂怒者', en: 'Fury' }),
	guardian: Object.freeze({ zh: '守卫者', en: 'Guardian' }),
	loremaster: Object.freeze({ zh: '博学者', en: 'Loremaster' }),
	orator: Object.freeze({ zh: '演说家', en: 'Orator' }),
	rogue: Object.freeze({ zh: '游荡者', en: 'Rogue' }),
	sharpshooter: Object.freeze({ zh: '神射手', en: 'Sharpshooter' }),
	tinkerer: Object.freeze({ zh: '工匠', en: 'Tinkerer' }),
	wayfarer: Object.freeze({ zh: '旅者', en: 'Wayfarer' }),
	weaponmaster: Object.freeze({ zh: '武器大师', en: 'Weaponmaster' }),
	commander: Object.freeze({ zh: '指挥官', en: 'Commander' }),
	invoker: Object.freeze({ zh: '祈唤师', en: 'Invoker' }),
	pilot: Object.freeze({ zh: '机师', en: 'Pilot' }),
	floralist: Object.freeze({ zh: '花匠', en: 'Floralist' }),
	mutant: Object.freeze({ zh: '变异者', en: 'Mutant' }),
	dancer: Object.freeze({ zh: '舞者', en: 'Dancer' }),
	'ace-of-cards': Object.freeze({ zh: '卡牌王牌', en: 'Ace of Cards' }),
	esper: Object.freeze({ zh: '超能者', en: 'Esper' }),
	gourmet: Object.freeze({ zh: '美食家', en: 'Gourmet' }),
	necromancer: Object.freeze({ zh: '死灵法师', en: 'Necromancer' }),
	chanter: Object.freeze({ zh: '吟唱者', en: 'Chanter' }),
	symbolist: Object.freeze({ zh: '符文学家', en: 'Symbolist' }),
	merchant: Object.freeze({ zh: '商人', en: 'Merchant' }),
});

/** Explicit heroic -> prerequisite skill FUIDs. */
const HEROIC_SKILL_PREREQS = Object.freeze({
	'heroic-companion': Object.freeze(['faithful-companion']),
	'perfect-aim': Object.freeze(['warning-shot']),
	pillage: Object.freeze(['soul-steal']),
});

/** Skill labels that may appear in `requirements` / Requirements prose. */
const PREREQ_SKILL_DICTIONARY = Object.freeze([
	{ fuid: 'faithful-companion', label: 'Faithful Companion' },
	{ fuid: 'warning-shot', label: 'Warning Shot' },
	{ fuid: 'soul-steal', label: 'Soul Steal' },
	{ fuid: 'condemn', label: 'Condemn' },
	{ fuid: 'encourage', label: 'Encourage' },
	{ fuid: 'counterattack', label: 'Counterattack' },
	{ fuid: 'shadow-strike', label: 'Shadow Strike' },
	{ fuid: 'my-trust-in-you', label: 'My Trust in You' },
	{ fuid: 'spell-mimic', label: 'Spell Mimic' },
	{ fuid: 'high-speed', label: 'High Speed' },
	{ fuid: 'dodge', label: 'Dodge' },
	{ fuid: 'stolen-time', label: 'Stolen Time' },
	{ fuid: 'akromorphosis', label: 'Akromorphosis' },
	{ fuid: 'invocation', label: 'Invocation' },
	{ fuid: 'visionary', label: 'Visionary' },
	{ fuid: 'chloromancy', label: 'Chloromancy' },
	{ fuid: 'compression-tech', label: 'Compression Tech' },
	{ fuid: 'follow-my-lead', label: 'Follow My Lead' },
	{ fuid: 'knowledge-is-power', label: 'Knowledge is Power' },
	{ fuid: 'drain-spirit', label: 'Drain Spirit' },
	{ fuid: 'drain-vigor', label: 'Drain Vigor' },
	{ fuid: 'genoclepsis', label: 'Genoclepsis' },
	{ fuid: 'charging-cavalry', label: 'Charging Cavalry' },
	{ fuid: 'real-treasure', label: 'Real Treasure' },
	{ fuid: 'winds-of-trade', label: 'Winds of Trade' },
	{ fuid: 'symbolism', label: 'Symbolism' },
	{ fuid: 'magic-cards', label: 'Magic Cards' },
]);

/** Heroic skills that may be acquired more than once (FUID -> max acquisitions). */
const REPEATABLE_HEROIC_MAX = Object.freeze({
	'chimeric-mastery': 2,
	anatomist: 3,
});

/** Shared-Tier-Skill prerequisite (`"3 Skill Levels in the <name> Skill"`). */
const SKILL_LEVEL_PREREQS = Object.freeze({
	'forbidden-rite': Object.freeze({ fuid: 'magic-cards', label: 'Magic Cards', minSl: 3 }),
});

/** Heroic prerequisite: N or more offensive spells known (`arcane-soldier`). */
const HEROIC_OFFENSIVE_SPELL_PREREQS = Object.freeze({
	'arcane-soldier': 2,
});

/** `(?:the )?Aura or Barrier` spell prerequisite (`auramancers-refraction`). */
const HEROIC_AURA_BARRIER_PREREQ_FUIDS = Object.freeze(['auramancers-refraction']);

/** Heroic prerequisite: gadget track tier (`nebulization`, `quantum-magicannon`, `great-cauldrons-secret`). */
const HEROIC_GADGET_TIER_PREREQS = Object.freeze({
	nebulization: Object.freeze({ track: 'alchemy', tier: 2 }),
	'quantum-magicannon': Object.freeze({ track: 'magitech', tier: 2 }),
	'great-cauldrons-secret': Object.freeze({ track: 'alchemy', tier: 3 }),
});

/** Chinese display labels for gadget tiers. */
const GADGET_TIER_LABELS = Object.freeze({
	alchemy: '炼金术 Alchemy',
	infusion: '注能 Infusion',
	magitech: '魔科技 Magitech',
});

/** Chinese display labels for gadget tier ranks. */
const GADGET_TIER_RANK_LABELS = Object.freeze({
	2: '高级（Tier 2）',
	3: '最高（Tier 3）',
});

/** Spell labels/aliases that satisfy "learned the Aura or Barrier spells". */
const SPELL_PREREQ_DICTIONARY = Object.freeze([
	{ fuid: 'aura', label: 'Aura', aliases: ['光环'] },
	{ fuid: 'barrier', label: 'Barrier', aliases: ['屏障'] },
]);

/**
 * Strip HTML tags and collapse whitespace.
 * @param {unknown} value
 * @returns {string}
 */
function stripHtmlText(value) {
	return String(value ?? '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Extract the `Requirements:` sentence from a heroic description (plain text after HTML strip).
 * @param {unknown} description
 * @returns {string}
 */
function extractRequirementsSegment(description) {
	const text = stripHtmlText(description);
	if (!text) return '';
	const match = text.match(/Requirements\s*:\s*([\s\S]*?)(?:\.\s|$)/i);
	if (match) return match[1].trim();
	const sentence = text.split(/\.\s+/).find((part) => /mastered|requires/i.test(part));
	return sentence ? sentence.trim() : '';
}

/**
 * Escape a literal string for RegExp construction.
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
	return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Match known class FUIDs inside free text (class names, FUIDs, comma / "or" lists).
 * Returned FUIDs are ordered by first appearance in the text.
 * @param {string} text
 * @returns {string[]}
 */
function matchClassFuidsInText(text) {
	const clean = stripHtmlText(text);
	if (!clean) return [];
	const found = [];
	for (const [fuid, info] of Object.entries(CLASS_PREREQ_INFO)) {
		const pattern = info.en
			.split(/\s+/)
			.map((part) => escapeRegExp(part))
			.join('[-\\s_]+');
		const re = new RegExp(`(^|[^a-zA-Z])(${pattern})(?=$|[^a-zA-Z])`, 'i');
		const match = re.exec(clean);
		if (match) found.push({ fuid, index: match.index + match[1].length });
	}
	found.sort((a, b) => a.index - b.index);
	return [...new Set(found.map((entry) => entry.fuid))];
}

/**
 * Humanize a FUID as a fallback display label.
 * @param {string} fuid
 * @returns {string}
 */
function humanizeFuid(fuid) {
	return String(fuid)
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join(' ');
}

/**
 * Count owned items matching a predicate across context collections without double counting.
 * @param {Object} actorCtx
 * @param {(fuid: string, name: string) => boolean} predicate
 * @returns {number}
 */
function countOwnedByPredicate(actorCtx, predicate) {
	let maxCount = 0;
	for (const pool of [actorCtx?.heroics, actorCtx?.skills, actorCtx?.spells, actorCtx?.items]) {
		const list = readCollection(pool);
		if (!list.length) continue;
		let count = 0;
		for (const item of list) {
			if (!item) continue;
			const fuid = normalizeFuid(item.fuid ?? item.system?.fuid);
			const name = normalizeName(item.name);
			if (predicate(fuid, name)) count += 1;
		}
		maxCount = Math.max(maxCount, count);
	}
	return maxCount;
}

/**
 * Read the highest owned Skill Level (`SL`) for a skill across `actorCtx.skills` (matching by FUID
 * or normalized name). Falls back to `actorCtx.items` skill items when `actorCtx.skills` is absent.
 * @param {Object} actorCtx
 * @param {string} targetFuid Normalized FUID.
 * @param {string} labelNorm Normalized display name.
 * @returns {number}
 */
function maxOwnedSkillLevel(actorCtx, targetFuid, labelNorm) {
	const matches = (item) => {
		if (!item) return false;
		const fuid = normalizeFuid(item.fuid ?? item.system?.fuid);
		const nameNorm = normalizeName(item.name);
		if (targetFuid && fuid === targetFuid) return true;
		return Boolean(labelNorm) && nameNorm === labelNorm;
	};
	const pools = [actorCtx?.skills];
	if (actorCtx?.skills === undefined || actorCtx?.skills === null) pools.push(actorCtx?.items);
	let best = 0;
	for (const pool of pools) {
		for (const item of readCollection(pool)) {
			if (!matches(item)) continue;
			const level = readNumberField(item.level ?? item.system?.level, 0);
			best = Math.max(best, level);
		}
	}
	return best;
}

/**
 * Resolve the known-spell pool for heroic spell prerequisites: `actorCtx.spells`, plus any spell
 * items carried in `actorCtx.items` when `actorCtx.spells` is absent (legacy / synthetic mocks).
 * @param {Object} actorCtx
 * @returns {Object[]}
 */
function collectSpellEntries(actorCtx) {
	const spells = readCollection(actorCtx?.spells).filter(Boolean);
	const pool = spells.length ? [...spells] : [];
	const items = readCollection(actorCtx?.items).filter(Boolean);
	for (const item of items) {
		const type = toText(item.type ?? item.system?.type ?? '').toLowerCase();
		if (type === 'spell') pool.push(item);
	}
	return pool;
}

/**
 * Read the gadget track tiers for a context: prefers the `actorCtx.gadgets` array produced by
 * `extractActorAdvanceContext`, otherwise scans `actorCtx.items` for gadget `classFeature` entries.
 * @param {Object} actorCtx
 * @returns {Map<string, number>}
 */
function readGadgetTrackTiers(actorCtx) {
	const tiers = new Map();
	const record = (track, tierRaw) => {
		const key = normalizeFuid(track);
		if (!GADGET_TRACKS.includes(key)) return;
		const tier = Math.max(1, Math.min(3, toInt(tierRaw, 1)));
		if (!tiers.has(key) || tier > tiers.get(key)) tiers.set(key, tier);
	};
	if (Array.isArray(actorCtx?.gadgets)) {
		for (const entry of actorCtx.gadgets) {
			if (!entry) continue;
			record(entry.track ?? entry.gadget?.track ?? entry.system?.gadget?.track, entry.tier ?? entry.system?.gadget?.tier ?? entry.level ?? 1);
		}
		return tiers;
	}
	for (const item of readCollection(actorCtx?.items)) {
		if (!item) continue;
		const type = toText(item.type ?? item.system?.type ?? '').toLowerCase();
		if (type !== 'classfeature') continue;
		const system = item.system ?? item?._source?.system ?? {};
		const track = resolveGadgetTrack(toText(item.name ?? ''), normalizeFuid(system.fuid ?? item.fuid ?? ''), system);
		if (!track) continue;
		record(track, readNumberField(system?.gadget?.tier ?? system?.level, 1));
	}
	return tiers;
}

/**
 * Does `text` mention `labelNorm` as a whole phrase (word-boundary aware for Latin labels)?
 * @param {string} text
 * @param {string} labelNorm
 * @returns {boolean}
 */
function textMentionsLabel(text, labelNorm) {
	if (!text || !labelNorm) return false;
	const pattern = String(labelNorm)
		.split(/\s+/)
		.filter(Boolean)
		.map((part) => escapeRegExp(part))
		.join('\\s+');
	if (!pattern) return false;
	return new RegExp(`(?:^|[^a-zA-Z0-9])${pattern}(?=$|[^a-zA-Z0-9])`, 'i').test(text);
}

/**
 * Evaluate a heroic skill's eligibility for an advancing character.
 *
 * @param {Object} heroicEntry Catalog heroic entry (`type: 'heroic'`).
 * @param {Object} actorCtx Advance context (from `extractActorAdvanceContext` or compatible object).
 * @param {Object} targetClass Target class descriptor (`{ effective: { fuid }, nextClassLevel }`).
 * @returns {{ eligible: boolean, reason: string, badge: string }}
 */
export function checkHeroicPrerequisites(heroicEntry, actorCtx, targetClass) {
	const system = heroicEntry?.system ?? heroicEntry?.doc?.system ?? {};
	const heroicFuid = normalizeFuid(heroicEntry?.fuid ?? system.fuid ?? heroicEntry?.doc?.fuid);
	const heroicNameNorm = normalizeName(heroicEntry?.name ?? heroicEntry?.doc?.name);

	const requirementsRaw = system?.requirements?.value ?? system?.requirements ?? system?.requirement?.value ?? '';
	const requirementsText = stripHtmlText(typeof requirementsRaw === 'string' || typeof requirementsRaw === 'number' ? requirementsRaw : '');
	const rawClassField = system?.class?.value ?? (typeof system?.class === 'string' ? system.class : '');
	const classFieldText = toText(rawClassField);
	const descReqText = extractRequirementsSegment(system?.description ?? heroicEntry?.doc?.system?.description ?? '');

	const fromClassField = matchClassFuidsInText(classFieldText);
	const fromRequirements = matchClassFuidsInText(requirementsText);
	const fromDesc = matchClassFuidsInText(descReqText);

	const mergedList = [];
	for (const fuid of [...fromRequirements, ...fromClassField]) {
		if (!mergedList.includes(fuid)) mergedList.push(fuid);
	}
	const requiredClassFuids = mergedList.length > 0 ? mergedList : fromDesc;

	const isCoreUniversal = UNIVERSAL_HEROIC_FUIDS.has(heroicFuid);
	const isUniversal =
		isCoreUniversal ||
		(requiredClassFuids.length === 0 && !/master/i.test(`${requirementsText} ${descReqText}`));

	let badge = '通用';
	if (!isUniversal) {
		if (requiredClassFuids.length === 1) {
			badge = `${CLASS_PREREQ_INFO[requiredClassFuids[0]]?.zh ?? humanizeFuid(requiredClassFuids[0])}精通专属`;
		} else {
			badge = '精通专属';
		}
	}

	let maxAllowed = REPEATABLE_HEROIC_MAX[heroicFuid] ?? 1;
	const descPlain = stripHtmlText(system?.description ?? '');
	if (/acquired up to twice/i.test(descPlain)) maxAllowed = 2;
	else if (/acquired up to three times/i.test(descPlain)) maxAllowed = 3;

	let ownedCount = countOwnedByPredicate(actorCtx, (fuid, name) => {
		if (heroicFuid && fuid === heroicFuid) return true;
		return Boolean(heroicNameNorm) && name === heroicNameNorm;
	});
	if (actorCtx?.alreadyOwned === true) ownedCount = Math.max(ownedCount, 1);
	if (ownedCount >= maxAllowed) {
		return { eligible: false, reason: '已习得该英雄技能', badge };
	}

	if (isCoreUniversal || (isUniversal && requiredClassFuids.length === 0)) {
		return { eligible: true, reason: '', badge: isUniversal ? '通用' : badge };
	}

	const reasons = [];

	const masteredFuids = new Set();
	for (const cls of readCollection(actorCtx?.classes)) {
		const level = readNumberField(cls?.level ?? cls?.system?.level, 0);
		if (level >= CLASS_MAX_LEVEL) masteredFuids.add(normalizeFuid(cls?.fuid ?? cls?.system?.fuid));
	}
	const targetFuid = normalizeFuid(targetClass?.effective?.fuid ?? targetClass?.fuid);
	if (targetFuid && toInt(targetClass?.nextClassLevel, 0) >= CLASS_MAX_LEVEL) {
		masteredFuids.add(targetFuid);
	}

	if (requiredClassFuids.length > 0) {
		const listSource = requirementsText || classFieldText || descReqText;
		const reqClauseText = `${requirementsText} ${descReqText}`;
		const labels = requiredClassFuids.map((fuid) => CLASS_PREREQ_INFO[fuid]?.zh ?? humanizeFuid(fuid));
		if (/\bmastered\s+two\s+or\s+more\b/i.test(reqClauseText) || /\btwo or more\b/i.test(requirementsText)) {
			const masteredCount = requiredClassFuids.filter((fuid) => masteredFuids.has(fuid)).length;
			if (masteredCount < 2) reasons.push(`需精通至少 2 个职业（${labels.join(' / ')}）`);
		} else {
			const anyOf = !/\b(both|all of)\b/i.test(listSource);
			const satisfied = anyOf
				? requiredClassFuids.some((fuid) => masteredFuids.has(fuid))
				: requiredClassFuids.every((fuid) => masteredFuids.has(fuid));
			if (!satisfied) reasons.push(`需精通 ${labels.join(' 或 ')}`);
		}
	}

	const requiredSkillFuids = new Set(HEROIC_SKILL_PREREQS[heroicFuid] ?? []);
	const skillScanText = `${requirementsText} ${descReqText}`;
	for (const entry of PREREQ_SKILL_DICTIONARY) {
		if (textMentionsLabel(skillScanText, normalizeName(entry.label))) requiredSkillFuids.add(entry.fuid);
	}

	for (const skillFuid of requiredSkillFuids) {
		const dictEntry = PREREQ_SKILL_DICTIONARY.find((entry) => entry.fuid === skillFuid);
		const label = dictEntry?.label ?? humanizeFuid(skillFuid);
		const labelNorm = normalizeName(label);
		const owned = countOwnedByPredicate(actorCtx, (fuid, name) => {
			if (fuid && fuid === skillFuid) return true;
			return Boolean(name) && name === labelNorm;
		}) > 0;
		if (!owned) reasons.push(`需先习得 ${label}`);
	}

	// --- Skill Level (SL) prerequisites: "N Skill Levels in the X Skill" ---
	const skillLevelPrereqs = [];
	const explicitSl = SKILL_LEVEL_PREREQS[heroicFuid];
	if (explicitSl) skillLevelPrereqs.push(explicitSl);
	const slMatch = /(\d+)\s+skill\s+levels?\s+in\s+the\s+([^.,;]+?)\s+skill/i.exec(skillScanText);
	if (slMatch) {
		const minSl = toInt(slMatch[1], 0);
		const labelText = toText(slMatch[2]);
		const labelNorm = normalizeName(labelText);
		const dictEntry = PREREQ_SKILL_DICTIONARY.find(
			(entry) => normalizeName(entry.label) === labelNorm || normalizeFuid(entry.label) === normalizeFuid(labelText),
		);
		const fuid = dictEntry?.fuid ?? normalizeFuid(labelText);
		const label = dictEntry?.label ?? humanizeFuid(fuid || labelText);
		if (minSl > 0 && !skillLevelPrereqs.some((entry) => entry.fuid === fuid && entry.minSl === minSl)) {
			skillLevelPrereqs.push({ fuid, label, minSl });
		}
	}
	for (const prereq of skillLevelPrereqs) {
		const labelNorm = normalizeName(prereq.label);
		const bestSl = maxOwnedSkillLevel(actorCtx, prereq.fuid, labelNorm);
		if (bestSl < prereq.minSl) reasons.push(`需 ${prereq.label} 达到 SL ${prereq.minSl}`);
	}

	// --- Spell prerequisites: "learned the Aura or Barrier spells" ---
	const auraBarrierRequired =
		HEROIC_AURA_BARRIER_PREREQ_FUIDS.includes(heroicFuid) || /\baura\b\s+or\s+\bbarrier\b/i.test(skillScanText);
	if (auraBarrierRequired) {
		const spellEntries = collectSpellEntries(actorCtx);
		const hasAuraOrBarrier = SPELL_PREREQ_DICTIONARY.some((spell) => {
			const labelNorm = normalizeName(spell.label);
			const aliases = (spell.aliases ?? []).map(normalizeName);
			return spellEntries.some((entry) => {
				const fuid = normalizeFuid(entry.fuid ?? entry.system?.fuid);
				const nameNorm = normalizeName(entry.name);
				if (fuid && fuid === spell.fuid) return true;
				if (nameNorm && nameNorm === labelNorm) return true;
				return aliases.some((alias) => Boolean(alias) && nameNorm === alias);
			});
		});
		if (!hasAuraOrBarrier) reasons.push('需先习得 Aura 或 Barrier 法术');
	}

	// --- Offensive spell count: "know at least two offensive spells" ---
	let requiredOffensiveSpells = HEROIC_OFFENSIVE_SPELL_PREREQS[heroicFuid] ?? 0;
	const offensiveMatch = /at\s+least\s+(two|2|three|3|\d+)\s+offensive\s+spells?/i.exec(skillScanText);
	if (offensiveMatch) {
		const wordCount = { two: 2, three: 3 }[offensiveMatch[1].toLowerCase()];
		const parsed = wordCount ?? toInt(offensiveMatch[1], 0);
		if (parsed > 0) requiredOffensiveSpells = Math.max(requiredOffensiveSpells, parsed);
	}
	if (requiredOffensiveSpells > 0) {
		const spellEntries = collectSpellEntries(actorCtx);
		const anyFlagged = spellEntries.some((entry) => typeof entry.isOffensive === 'boolean');
		const offensiveCount = spellEntries.filter((entry) => {
			const flag = entry.isOffensive;
			if (typeof flag === 'boolean') return flag;
			if (anyFlagged) return false;
			if (flag === false) return false;
			return true;
		}).length;
		if (offensiveCount < requiredOffensiveSpells) reasons.push(`需先习得至少 ${requiredOffensiveSpells} 个攻击性法术`);
	}

	// --- Gadget track tier prerequisites (Tinkerer: Alchemy / Magitech advanced or superior benefit) ---
	const gadgetTierPrereq = HEROIC_GADGET_TIER_PREREQS[heroicFuid];
	if (gadgetTierPrereq) {
		const tiers = readGadgetTrackTiers(actorCtx);
		const currentTier = toInt(tiers.get(gadgetTierPrereq.track), 0);
		if (currentTier < gadgetTierPrereq.tier) {
			const trackLabel = GADGET_TIER_LABELS[gadgetTierPrereq.track] ?? humanizeFuid(gadgetTierPrereq.track);
			const rankLabel = GADGET_TIER_RANK_LABELS[gadgetTierPrereq.tier] ?? `Tier ${gadgetTierPrereq.tier}`;
			reasons.push(`需工匠小发明「${trackLabel}」达到${rankLabel}`);
		}
	}

	// --- Level threshold: "level 30 or higher" ---
	const levelScanText = `${requirementsText} ${descReqText}`;
	const levelMatch = /\blevel\s+(\d+)\s+or\s+higher\b/i.exec(levelScanText);
	if (levelMatch) {
		const minLevel = toInt(levelMatch[1], 0);
		const effectiveLevel =
			toInt(actorCtx?.nextLevel, 0) || toInt(actorCtx?.currentLevel, 0) || toInt(actorCtx?.level, 0);
		if (effectiveLevel > 0 && minLevel > 0 && effectiveLevel < minLevel) {
			reasons.push(`需角色达到 Lv.${minLevel}`);
		}
	}

	return {
		eligible: reasons.length === 0,
		reason: reasons.join('；'),
		badge,
	};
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

	// Class-specific sub-choices during advancement.
	if (chosenSkill) {
		const chosenFuid = normalizeFuid(chosenSkill.fuid);
		if (chosenFuid === 'spell-mimic' || chosenFuid === 'ritual-chimerism') {
			if (normalized.chimeristAttr !== 'ins' && normalized.chimeristAttr !== 'mig') {
				issues.push(issue('advance-skill', 'error', '请选择奇美拉魔法属性（[INS + WLP] 或 [MIG + WLP]）。', 'chimeristAttr'));
			}
		}
		if (chosenFuid === 'gadgets') {
			if (!GADGET_TRACKS.includes(normalized.gadgetTrack)) {
				issues.push(issue('advance-skill', 'error', '请选择本次提升的小发明分支（Alchemy / Infusion / Magitech）。', 'gadgetTrack'));
			} else if (normalized.gadgetTrack === 'magitech' && chosenSkillLevel >= 3) {
				if (normalized.magisphereSpells.length !== 3) {
					issues.push(issue('advance-skill', 'error', '魔科（Magitech）达到 3 级：请选择正好 3 个魔球法术。', 'magisphereSpells'));
				}
			}
		}
	}

	// --- advance-milestone ---
	let selectedHeroicEntry = null;
	if (targetClassLevel >= CLASS_MAX_LEVEL) {
		if (!normalized.heroicSkillKey) {
			issues.push(issue('advance-milestone', 'error', '职业升至 10 级时必须选择 1 项英雄技能。', 'heroicSkillKey'));
		} else {
			selectedHeroicEntry = catalog?.byKey?.get(normalized.heroicSkillKey) ?? findEntryByFuid(catalog?.heroics ?? [], normalized.heroicSkillKey);
			if (!selectedHeroicEntry) {
				issues.push(issue('advance-milestone', 'error', '所选英雄技能未在当前合集包中找到。', normalized.heroicSkillKey));
			}
		}
	} else if (normalized.heroicSkillKey) {
		selectedHeroicEntry = catalog?.byKey?.get(normalized.heroicSkillKey) ?? findEntryByFuid(catalog?.heroics ?? [], normalized.heroicSkillKey);
	}

	if (selectedHeroicEntry) {
		const prereq = checkHeroicPrerequisites(
			selectedHeroicEntry,
			ctx,
			{ effective: { fuid: targetClassFuid, name: existingClass?.name ?? '' }, nextClassLevel: targetClassLevel },
		);
		if (!prereq.eligible) {
			issues.push(issue('advance-milestone', 'error', prereq.reason || '不满足所选英雄技能的前置条件。', normalized.heroicSkillKey));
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

// ---------------------------------------------------------------------------
// patch application helper (host kernel and tests)
// ---------------------------------------------------------------------------

/**
 * Whether a value is a plain record (not an array / class instance).
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainRecord(value) {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Deep-clone plain data (JSON-compatible draft content).
 * @template T
 * @param {T} value
 * @returns {T}
 */
function clonePlainData(value) {
	if (Array.isArray(value)) return value.map(clonePlainData);
	if (isPlainRecord(value)) {
		const out = {};
		for (const [key, entry] of Object.entries(value)) out[key] = clonePlainData(entry);
		return /** @type {T} */ (out);
	}
	return value;
}

/**
 * Non-destructive deep merge for draft objects (arrays and scalars replace).
 * @param {Object} base
 * @param {Object} patch
 * @returns {Object}
 */
function deepMergeDraft(base, patch) {
	const out = { ...(isPlainRecord(base) ? base : {}) };
	if (!isPlainRecord(patch)) return out;
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) continue;
		if (isPlainRecord(value) && isPlainRecord(out[key])) out[key] = deepMergeDraft(out[key], value);
		else out[key] = clonePlainData(value);
	}
	return out;
}

/**
 * Merge a `{ [weaponKey]: qty }` allocation record over an existing weapon array.
 * @param {string[]} currentWeapons
 * @param {Object} record
 * @returns {string[]}
 */
function mergeWeaponQuantities(currentWeapons, record) {
	const order = [];
	const counts = new Map();
	for (const key of currentWeapons) {
		if (!key) continue;
		if (!counts.has(key)) order.push(key);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	for (const [rawKey, qtyRaw] of Object.entries(record ?? {})) {
		const key = toText(rawKey);
		if (!key) continue;
		const qty = clampInt(qtyRaw, 0, 10);
		if (!counts.has(key)) order.push(key);
		counts.set(key, qty);
	}
	const out = [];
	for (const key of order) {
		const qty = counts.get(key) ?? 0;
		for (let i = 0; i < qty; i += 1) out.push(key);
	}
	return out;
}

/**
 * Apply a draft patch (`{ [dotPath]: value }` or nested partial object) and return a normalized
 * draft. Specializes `equipment.weapons` quantity records, `gadgets` track maps, partial `classes`
 * and `skills.<classKey>` maps, and top-level `identity` / `theme` fields.
 *
 * @param {Object} rawDraft
 * @param {Object} patch
 * @param {"create"|"advance"} [mode]
 * @param {Object} [actor]
 * @returns {Object}
 */
export function applyPatch(rawDraft, patch, mode = 'create', actor = null) {
	if (!isPlainRecord(patch)) {
		return mode === 'advance' ? normalizeAdvanceDraft(rawDraft, actor) : normalizeCreateDraft(rawDraft);
	}

	// Expand top-level dot paths; keep everything after the first dot intact for keys like `skills.<classKey>`.
	const expanded = {};
	for (const [rawKey, value] of Object.entries(patch)) {
		if (value === undefined) continue;
		const key = String(rawKey);
		if (!key.includes('.')) {
			expanded[key] = isPlainRecord(value) && isPlainRecord(expanded[key]) ? deepMergeDraft(expanded[key], value) : clonePlainData(value);
			continue;
		}
		const firstDot = key.indexOf('.');
		const head = key.slice(0, firstDot);
		const tail = key.slice(firstDot + 1);
		expanded[head] = expanded[head] ?? {};
		if (!isPlainRecord(expanded[head])) expanded[head] = {};
		expanded[head] = deepMergeDraft(expanded[head], { [tail]: value });
	}

	if (mode === 'advance') {
		const base = isPlainRecord(rawDraft) ? clonePlainData(rawDraft) : {};
		const merged = deepMergeDraft(base, expanded);
		// Convenience: concept.identity / concept.theme patches map onto advance identity / theme.
		if (isPlainRecord(merged.concept)) {
			if (typeof expanded.concept?.identity === 'string') merged.identity = expanded.concept.identity;
			if (typeof expanded.concept?.theme === 'string') merged.theme = expanded.concept.theme;
		}
		if (isPlainRecord(expanded.magisphereSpells) && Array.isArray(rawDraft?.magisphereSpells)) {
			merged.magisphereSpells = rawDraft.magisphereSpells;
		}
		return normalizeAdvanceDraft(merged, actor);
	}

	const base = isPlainRecord(rawDraft) ? clonePlainData(rawDraft) : {};
	const merged = deepMergeDraft(base, expanded);

	// weapons: record maps merge quantities into existing array; arrays replace wholesale.
	const rawWeaponPatch = expanded.equipment?.weapons;
	if (rawWeaponPatch !== undefined) {
		const currentWeapons = weaponListFromRaw(base.equipment?.weapons);
		const nextWeapons = Array.isArray(rawWeaponPatch)
			? weaponListFromRaw(rawWeaponPatch)
			: isPlainRecord(rawWeaponPatch)
				? mergeWeaponQuantities(currentWeapons, rawWeaponPatch)
				: [];
		merged.equipment = isPlainRecord(merged.equipment) ? merged.equipment : {};
		merged.equipment.weapons = nextWeapons;
	}

	// gadgets: merge partial track maps and clamp 0..3.
	if (expanded.gadgets !== undefined) {
		const partialGadgets = isPlainRecord(expanded.gadgets) ? expanded.gadgets : {};
		merged.gadgets = normalizeGadgets({ ...(base.gadgets ?? {}), ...partialGadgets });
	}

	// classes: non-empty partial map merges (preserving other classes); `{}` or array clears/replaces.
	if (isPlainRecord(expanded.classes)) {
		const keys = Object.keys(expanded.classes);
		merged.classes = keys.length === 0 ? {} : { ...(base.classes ?? {}), ...expanded.classes };
	}

	// skills: merge per-class maps (preserving other skills/classes); explicit `{}` replaces.
	if (expanded.skills !== undefined) {
		if (isPlainRecord(expanded.skills) && Object.keys(expanded.skills).length > 0) {
			const flatBaseSkills = {};
			collectSkillMaps(base.skills, '', flatBaseSkills);
			const nextSkills = {};
			for (const [classKey, map] of Object.entries(flatBaseSkills)) {
				const cleanMap = {};
				for (const [sk, sl] of Object.entries(map)) {
					if (sl && typeof sl === 'object') continue;
					if (toInt(sl, 0) > 0) cleanMap[sk] = toInt(sl, 0);
				}
				nextSkills[classKey] = cleanMap;
			}
			const incomingFlat = {};
			collectSkillMaps(expanded.skills, '', incomingFlat);
			for (const [classKey, skillMap] of Object.entries(incomingFlat)) {
				const nextMap = { ...(nextSkills[classKey] ?? {}) };
				for (const [sk, sl] of Object.entries(skillMap)) {
					if (toInt(sl, 0) <= 0) delete nextMap[sk];
					else nextMap[sk] = toInt(sl, 0);
				}
				nextSkills[classKey] = nextMap;
			}
			merged.skills = nextSkills;
		} else if (isPlainRecord(expanded.skills)) {
			merged.skills = {};
		}
	}

	// identity / theme convenience top-level keys map onto concept fields in create mode.
	if (typeof expanded.identity === 'string') {
		merged.concept = { ...(isPlainRecord(merged.concept) ? merged.concept : {}), identity: expanded.identity };
	}
	if (typeof expanded.theme === 'string') {
		merged.concept = { ...(isPlainRecord(merged.concept) ? merged.concept : {}), theme: expanded.theme };
	}

	return normalizeCreateDraft(merged);
}
