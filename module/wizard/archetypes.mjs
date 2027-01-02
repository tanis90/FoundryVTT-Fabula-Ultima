/**
 * Classic archetypes (核心规则书 p172–p175 经典职业搭配) for the character wizard.
 *
 * TPL 1.0 compliance: this module only stores the *structural* recipe —
 * generic Chinese labels, English labels, attribute dice, level allocation and
 * official `fuid` lists. No rulebook prose or official entry translations are
 * embedded here; display names and descriptions are always read dynamically
 * from the currently enabled compendiums via `catalog.mjs`.
 *
 * Pure ESM, zero DOM / Foundry runtime dependency.
 */

import { findEntryByFuid, normalizeFuid } from './catalog.mjs';

/**
 * @typedef {Object} ArchetypeClassRef
 * @property {string} fuid
 * @property {number} level
 *
 * @typedef {Object} ArchetypeSkillRef
 * @property {string} classFuid
 * @property {string} fuid
 * @property {number} level
 *
 * @typedef {Object} ArchetypeSpellRef
 * @property {string} classFuid
 * @property {string} fuid
 *
 * @typedef {Object} ArchetypeEquipmentRef
 * @property {string} fuid
 * @property {number} [qty]
 *
 * @typedef {Object} ClassicArchetype
 * @property {string} id
 * @property {string} labelZh
 * @property {string} labelEn
 * @property {"all-rounder"|"standard"|"specialized"} preset
 * @property {{ dex: number, ins: number, mig: number, wlp: number }} attributes
 * @property {ArchetypeClassRef[]} classes
 * @property {ArchetypeSkillRef[]} skills
 * @property {ArchetypeSpellRef[]} spells
 * @property {ArchetypeEquipmentRef[]} equipment
 * @property {{ alchemy: number, infusion: number, magitech: number }} [gadgets]
 * @property {string[]} [magisphereSpells]
 * @property {string} [arcanumFuid]
 * @property {'ins'|'mig'} [chimeristAttr]
 */

/**
 * The 20 classic archetypes from the Core Rulebook (第 3 章 经典职业搭配).
 *
 * Attribute presets follow the book's templates:
 * - `standard`:    d10 / d8 / d8 / d6
 * - `specialized`: d10 / d10 / d6 / d6
 * - `all-rounder`: d8 / d8 / d8 / d8
 *
 * @type {ClassicArchetype[]}
 */
export const CLASSIC_ARCHETYPES = [
	{
		id: 'alchemist',
		labelZh: '炼金术士',
		labelEn: 'Alchemist',
		preset: 'standard',
		attributes: { dex: 8, ins: 10, mig: 6, wlp: 8 },
		gadgets: { alchemy: 1, infusion: 0, magitech: 0 },
		classes: [
			{ fuid: 'tinkerer', level: 3 },
			{ fuid: 'wayfarer', level: 2 },
		],
		skills: [
			{ classFuid: 'tinkerer', fuid: 'gadgets', level: 1 },
			{ classFuid: 'tinkerer', fuid: 'potion-rain', level: 1 },
			{ classFuid: 'tinkerer', fuid: 'secret-formula', level: 1 },
			{ classFuid: 'wayfarer', fuid: 'resourceful', level: 1 },
			{ classFuid: 'wayfarer', fuid: 'tavern-talk', level: 1 },
		],
		spells: [],
		equipment: [{ fuid: 'steel-dagger' }, { fuid: 'crossbow' }, { fuid: 'travel-garb' }],
	},
	{
		id: 'dark-knight',
		labelZh: '黑骑士',
		labelEn: 'Dark Knight',
		preset: 'standard',
		attributes: { dex: 8, ins: 6, mig: 10, wlp: 8 },
		classes: [
			{ fuid: 'darkblade', level: 2 },
			{ fuid: 'entropist', level: 1 },
			{ fuid: 'weaponmaster', level: 2 },
		],
		skills: [
			{ classFuid: 'darkblade', fuid: 'shadow-strike', level: 2 },
			{ classFuid: 'entropist', fuid: 'entropic-magic', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'bladestorm', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'melee-weapon-mastery', level: 1 },
		],
		spells: [{ classFuid: 'entropist', fuid: 'drain-vigor' }],
		equipment: [{ fuid: 'greatsword' }, { fuid: 'runic-plate' }],
	},
	{
		id: 'gambler',
		labelZh: '赌徒',
		labelEn: 'Gambler',
		preset: 'standard',
		attributes: { dex: 10, ins: 8, mig: 6, wlp: 8 },
		classes: [
			{ fuid: 'entropist', level: 2 },
			{ fuid: 'rogue', level: 2 },
			{ fuid: 'weaponmaster', level: 1 },
		],
		skills: [
			{ classFuid: 'entropist', fuid: 'entropic-magic', level: 1 },
			{ classFuid: 'entropist', fuid: 'lucky-seven', level: 1 },
			{ classFuid: 'rogue', fuid: 'dodge', level: 1 },
			{ classFuid: 'rogue', fuid: 'high-speed', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'melee-weapon-mastery', level: 1 },
		],
		spells: [{ classFuid: 'entropist', fuid: 'gamble' }],
		equipment: [{ fuid: 'rapier' }, { fuid: 'shuriken' }, { fuid: 'silk-shirt' }],
	},
	{
		id: 'gunslinger',
		labelZh: '枪手',
		labelEn: 'Gunslinger',
		preset: 'standard',
		attributes: { dex: 10, ins: 8, mig: 8, wlp: 6 },
		gadgets: { alchemy: 0, infusion: 2, magitech: 0 },
		classes: [
			{ fuid: 'sharpshooter', level: 3 },
			{ fuid: 'tinkerer', level: 2 },
		],
		skills: [
			{ classFuid: 'sharpshooter', fuid: 'barrage', level: 1 },
			{ classFuid: 'sharpshooter', fuid: 'crossfire', level: 1 },
			{ classFuid: 'sharpshooter', fuid: 'ranged-weapon-mastery', level: 1 },
			{ classFuid: 'tinkerer', fuid: 'gadgets', level: 2 },
		],
		spells: [],
		equipment: [{ fuid: 'pistol' }, { fuid: 'travel-garb' }, { fuid: 'runic-shield' }],
	},
	{
		id: 'healer',
		labelZh: '治愈师',
		labelEn: 'Healer',
		preset: 'standard',
		attributes: { dex: 6, ins: 8, mig: 8, wlp: 10 },
		classes: [
			{ fuid: 'orator', level: 2 },
			{ fuid: 'spiritist', level: 3 },
		],
		skills: [
			{ classFuid: 'orator', fuid: 'encourage', level: 1 },
			{ classFuid: 'orator', fuid: 'my-trust-in-you', level: 1 },
			{ classFuid: 'spiritist', fuid: 'spiritual-magic', level: 3 },
		],
		spells: [
			{ classFuid: 'spiritist', fuid: 'lux' },
			{ classFuid: 'spiritist', fuid: 'heal' },
			{ classFuid: 'spiritist', fuid: 'cleanse' },
		],
		equipment: [{ fuid: 'staff' }, { fuid: 'sage-robe' }],
	},
	{
		id: 'magitech-engineer',
		labelZh: '魔科技术员',
		labelEn: 'Magitech Engineer',
		preset: 'standard',
		attributes: { dex: 8, ins: 10, mig: 6, wlp: 8 },
		gadgets: { alchemy: 0, infusion: 0, magitech: 3 },
		magisphereSpells: ['elemental-shroud', 'flare', 'heal'],
		classes: [
			{ fuid: 'loremaster', level: 2 },
			{ fuid: 'tinkerer', level: 3 },
		],
		skills: [
			{ classFuid: 'loremaster', fuid: 'quick-assessment', level: 2 },
			{ classFuid: 'tinkerer', fuid: 'gadgets', level: 3 },
		],
		spells: [],
		equipment: [{ fuid: 'steel-dagger' }, { fuid: 'sage-robe' }, { fuid: 'bronze-shield' }],
	},
	{
		id: 'monster-mage',
		labelZh: '怪物法师',
		labelEn: 'Monster Mage',
		preset: 'standard',
		attributes: { dex: 8, ins: 6, mig: 10, wlp: 8 },
		chimeristAttr: 'mig',
		classes: [
			{ fuid: 'chimerist', level: 3 },
			{ fuid: 'wayfarer', level: 1 },
			{ fuid: 'weaponmaster', level: 1 },
		],
		skills: [
			{ classFuid: 'chimerist', fuid: 'feral-speech', level: 1 },
			{ classFuid: 'chimerist', fuid: 'spell-mimic', level: 2 },
			{ classFuid: 'wayfarer', fuid: 'faithful-companion', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'breach', level: 1 },
		],
		spells: [],
		equipment: [{ fuid: 'broadaxe' }, { fuid: 'travel-garb' }, { fuid: 'runic-shield' }],
	},
	{
		id: 'ninja',
		labelZh: '忍者',
		labelEn: 'Ninja',
		preset: 'standard',
		attributes: { dex: 10, ins: 8, mig: 6, wlp: 8 },
		classes: [
			{ fuid: 'rogue', level: 3 },
			{ fuid: 'spiritist', level: 1 },
			{ fuid: 'weaponmaster', level: 1 },
		],
		skills: [
			{ classFuid: 'rogue', fuid: 'cheap-shot', level: 1 },
			{ classFuid: 'rogue', fuid: 'dodge', level: 2 },
			{ classFuid: 'spiritist', fuid: 'spiritual-magic', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'counterattack', level: 1 },
		],
		spells: [{ classFuid: 'spiritist', fuid: 'torpor' }],
		equipment: [{ fuid: 'steel-dagger' }, { fuid: 'shuriken' }, { fuid: 'combat-tunic' }],
	},
	{
		id: 'pirate',
		labelZh: '海盗',
		labelEn: 'Pirate',
		preset: 'standard',
		attributes: { dex: 8, ins: 6, mig: 10, wlp: 8 },
		classes: [
			{ fuid: 'elementalist', level: 1 },
			{ fuid: 'fury', level: 2 },
			{ fuid: 'weaponmaster', level: 2 },
		],
		skills: [
			{ classFuid: 'elementalist', fuid: 'elemental-magic', level: 1 },
			{ classFuid: 'fury', fuid: 'adrenaline', level: 1 },
			{ classFuid: 'fury', fuid: 'provoke', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'breach', level: 2 },
		],
		spells: [{ classFuid: 'elementalist', fuid: 'thunderbolt' }],
		equipment: [{ fuid: 'broadaxe' }, { fuid: 'silk-shirt' }, { fuid: 'runic-shield' }],
	},
	{
		id: 'pugilist',
		labelZh: '拳斗士',
		labelEn: 'Pugilist',
		preset: 'standard',
		attributes: { dex: 8, ins: 6, mig: 10, wlp: 8 },
		classes: [
			{ fuid: 'fury', level: 3 },
			{ fuid: 'weaponmaster', level: 2 },
		],
		skills: [
			{ classFuid: 'fury', fuid: 'frenzy', level: 1 },
			{ classFuid: 'fury', fuid: 'withstand', level: 2 },
			{ classFuid: 'weaponmaster', fuid: 'bone-crusher', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'counterattack', level: 1 },
		],
		spells: [],
		equipment: [{ fuid: 'iron-knuckle', qty: 2 }, { fuid: 'combat-tunic' }],
	},
	{
		id: 'ranger',
		labelZh: '游侠',
		labelEn: 'Ranger',
		preset: 'standard',
		attributes: { dex: 10, ins: 8, mig: 8, wlp: 6 },
		classes: [
			{ fuid: 'sharpshooter', level: 3 },
			{ fuid: 'wayfarer', level: 2 },
		],
		skills: [
			{ classFuid: 'sharpshooter', fuid: 'ranged-weapon-mastery', level: 1 },
			{ classFuid: 'sharpshooter', fuid: 'warning-shot', level: 2 },
			{ classFuid: 'wayfarer', fuid: 'resourceful', level: 1 },
			{ classFuid: 'wayfarer', fuid: 'well-traveled', level: 1 },
		],
		spells: [],
		equipment: [{ fuid: 'steel-dagger' }, { fuid: 'shortbow' }, { fuid: 'silk-shirt' }],
	},
	{
		id: 'red-mage',
		labelZh: '红魔法师',
		labelEn: 'Red Mage',
		preset: 'standard',
		attributes: { dex: 8, ins: 10, mig: 8, wlp: 6 },
		classes: [
			{ fuid: 'elementalist', level: 3 },
			{ fuid: 'spiritist', level: 1 },
			{ fuid: 'weaponmaster', level: 1 },
		],
		skills: [
			// 元素师(3): 元素咒语: 冰冻堡垒（1 个法术）+ 咒语之刃(SL2)
			{ classFuid: 'elementalist', fuid: 'elemental-magic', level: 1 },
			{ classFuid: 'elementalist', fuid: 'spellblade', level: 2 },
			{ classFuid: 'spiritist', fuid: 'spiritual-magic', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'melee-weapon-mastery', level: 1 },
		],
		spells: [
			{ classFuid: 'elementalist', fuid: 'iceberg' },
			{ classFuid: 'spiritist', fuid: 'heal' },
		],
		equipment: [{ fuid: 'rapier' }, { fuid: 'combat-tunic' }, { fuid: 'runic-shield' }],
	},
	{
		id: 'sage',
		labelZh: '贤者',
		labelEn: 'Sage',
		preset: 'specialized',
		attributes: { dex: 6, ins: 10, mig: 6, wlp: 10 },
		classes: [
			{ fuid: 'elementalist', level: 3 },
			{ fuid: 'loremaster', level: 2 },
		],
		skills: [
			{ classFuid: 'elementalist', fuid: 'elemental-magic', level: 3 },
			{ classFuid: 'loremaster', fuid: 'flash-of-insight', level: 1 },
			{ classFuid: 'loremaster', fuid: 'focused', level: 1 },
		],
		spells: [
			{ classFuid: 'elementalist', fuid: 'fulgur' },
			{ classFuid: 'elementalist', fuid: 'ignis' },
			{ classFuid: 'elementalist', fuid: 'glacies' },
		],
		equipment: [{ fuid: 'tome' }, { fuid: 'sage-robe' }],
	},
	{
		id: 'samurai',
		labelZh: '武士',
		labelEn: 'Samurai',
		preset: 'all-rounder',
		attributes: { dex: 8, ins: 8, mig: 8, wlp: 8 },
		classes: [
			{ fuid: 'guardian', level: 2 },
			{ fuid: 'spiritist', level: 1 },
			{ fuid: 'weaponmaster', level: 2 },
		],
		skills: [
			{ classFuid: 'guardian', fuid: 'defensive-mastery', level: 2 },
			{ classFuid: 'spiritist', fuid: 'spiritual-magic', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'counterattack', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'melee-weapon-mastery', level: 1 },
		],
		spells: [{ classFuid: 'spiritist', fuid: 'soul-weapon' }],
		equipment: [{ fuid: 'katana' }, { fuid: 'runic-plate' }],
	},
	{
		id: 'soldier',
		labelZh: '士兵',
		labelEn: 'Soldier',
		preset: 'standard',
		attributes: { dex: 8, ins: 6, mig: 10, wlp: 8 },
		classes: [
			{ fuid: 'guardian', level: 2 },
			{ fuid: 'weaponmaster', level: 3 },
		],
		skills: [
			{ classFuid: 'guardian', fuid: 'bodyguard', level: 1 },
			{ classFuid: 'guardian', fuid: 'protect', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'bone-crusher', level: 2 },
			{ classFuid: 'weaponmaster', fuid: 'breach', level: 1 },
		],
		spells: [],
		equipment: [{ fuid: 'bronze-sword' }, { fuid: 'brigandine' }, { fuid: 'runic-shield' }],
	},
	{
		id: 'spellblade',
		labelZh: '咒剑士',
		labelEn: 'Spellblade',
		preset: 'standard',
		attributes: { dex: 10, ins: 8, mig: 6, wlp: 8 },
		classes: [
			{ fuid: 'elementalist', level: 2 },
			{ fuid: 'spiritist', level: 1 },
			{ fuid: 'weaponmaster', level: 2 },
		],
		skills: [
			{ classFuid: 'elementalist', fuid: 'elemental-magic', level: 2 },
			{ classFuid: 'spiritist', fuid: 'spiritual-magic', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'bladestorm', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'counterattack', level: 1 },
		],
		spells: [
			{ classFuid: 'elementalist', fuid: 'elemental-shroud' },
			{ classFuid: 'elementalist', fuid: 'elemental-weapon' },
			{ classFuid: 'spiritist', fuid: 'aura' },
		],
		equipment: [{ fuid: 'rapier' }, { fuid: 'silk-shirt' }, { fuid: 'runic-shield' }],
	},
	{
		id: 'summoner',
		labelZh: '召唤师',
		labelEn: 'Summoner',
		preset: 'standard',
		attributes: { dex: 8, ins: 8, mig: 6, wlp: 10 },
		arcanumFuid: 'arcanum-of-the-tower',
		classes: [
			{ fuid: 'arcanist', level: 3 },
			{ fuid: 'spiritist', level: 2 },
		],
		skills: [
			{ classFuid: 'arcanist', fuid: 'arcane-regeneration', level: 2 },
			{ classFuid: 'arcanist', fuid: 'bind-and-summon', level: 1 },
			{ classFuid: 'spiritist', fuid: 'spiritual-magic', level: 2 },
		],
		spells: [
			{ classFuid: 'spiritist', fuid: 'barrier' },
			{ classFuid: 'spiritist', fuid: 'mercy' },
		],
		equipment: [{ fuid: 'staff' }, { fuid: 'sage-robe' }],
	},
	{
		id: 'thief',
		labelZh: '窃贼',
		labelEn: 'Thief',
		preset: 'standard',
		attributes: { dex: 10, ins: 8, mig: 6, wlp: 8 },
		classes: [
			{ fuid: 'rogue', level: 3 },
			{ fuid: 'weaponmaster', level: 2 },
		],
		skills: [
			{ classFuid: 'rogue', fuid: 'high-speed', level: 1 },
			{ classFuid: 'rogue', fuid: 'soul-steal', level: 2 },
			{ classFuid: 'weaponmaster', fuid: 'bone-crusher', level: 2 },
		],
		spells: [],
		equipment: [{ fuid: 'steel-dagger', qty: 2 }, { fuid: 'travel-garb' }],
	},
	{
		id: 'troubadour',
		labelZh: '吟游诗人',
		labelEn: 'Troubadour',
		preset: 'standard',
		attributes: { dex: 10, ins: 8, mig: 6, wlp: 8 },
		classes: [
			{ fuid: 'orator', level: 2 },
			{ fuid: 'spiritist', level: 2 },
			{ fuid: 'wayfarer', level: 1 },
		],
		skills: [
			{ classFuid: 'orator', fuid: 'condemn', level: 1 },
			{ classFuid: 'orator', fuid: 'unexpected-ally', level: 1 },
			{ classFuid: 'spiritist', fuid: 'spiritual-magic', level: 2 },
			{ classFuid: 'wayfarer', fuid: 'well-traveled', level: 1 },
		],
		spells: [
			{ classFuid: 'spiritist', fuid: 'awaken' },
			{ classFuid: 'spiritist', fuid: 'enrage' },
		],
		equipment: [{ fuid: 'steel-dagger' }, { fuid: 'silk-shirt' }, { fuid: 'bronze-shield' }],
	},
	{
		id: 'valkyrie',
		labelZh: '瓦尔基里',
		labelEn: 'Valkyrie',
		preset: 'standard',
		attributes: { dex: 8, ins: 6, mig: 10, wlp: 8 },
		classes: [
			{ fuid: 'elementalist', level: 2 },
			{ fuid: 'guardian', level: 1 },
			{ fuid: 'weaponmaster', level: 2 },
		],
		skills: [
			{ classFuid: 'elementalist', fuid: 'elemental-magic', level: 2 },
			{ classFuid: 'guardian', fuid: 'fortress', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'bladestorm', level: 1 },
			{ classFuid: 'weaponmaster', fuid: 'melee-weapon-mastery', level: 1 },
		],
		spells: [
			{ classFuid: 'elementalist', fuid: 'soaring-strike' },
			{ classFuid: 'elementalist', fuid: 'vortex' },
		],
		equipment: [{ fuid: 'light-spear' }, { fuid: 'brigandine' }, { fuid: 'runic-shield' }],
	},
];

/** @type {Map<string, ClassicArchetype>} */
const ARCHETYPE_BY_ID = new Map(CLASSIC_ARCHETYPES.map((archetype) => [archetype.id, archetype]));

/**
 * Look up a classic archetype by its id.
 * @param {string} archetypeId
 * @returns {ClassicArchetype | undefined}
 */
export function getArchetype(archetypeId) {
	return ARCHETYPE_BY_ID.get(
		String(archetypeId ?? '')
			.trim()
			.toLowerCase(),
	);
}

/**
 * Find an entry within a catalog list by FUID, honouring `(Variant)` preference.
 * @param {Array<Object>} list
 * @param {string} fuid
 * @returns {Object | undefined}
 */
function pickEntry(list, fuid) {
	return findEntryByFuid(list, fuid, { preferNonVariant: true });
}

/**
 * Resolve a classic archetype against a loaded catalog.
 *
 * @param {string} archetypeId
 * @param {Object} catalog Result of `loadWizardCatalog()`.
 * @returns {{
 *   archetype: ClassicArchetype | null,
 *   patch: {
 *     archetypeId: string,
 *     classes: Record<string, number>,
 *     attributes: { preset: string, dex: number, ins: number, mig: number, wlp: number },
 *     skills: Record<string, Record<string, number>>,
 *     spells: string[],
 *     equipment: { weapons: string[], armor: string | null, shield: string | null },
 *     arcanumKey: string,
 *     chimeristAttr: 'ins'|'mig'|'',
 *     gadgets: { alchemy: number, infusion: number, magitech: number },
 *     magisphereSpells: string[],
 *   },
 *   missing: string[],
 * }}
 *
 * Note: narrative `concept` fields are intentionally never part of `patch` — applying an
 * archetype resets build choices and sub-choices while preserving the player's character concept.
 */
export function resolveArchetype(archetypeId, catalog) {
	const archetype = getArchetype(archetypeId);
	const missing = [];
	const patch = {
		archetypeId: archetype ? archetype.id : String(archetypeId ?? ''),
		classes: {},
		attributes: { preset: '', dex: 0, ins: 0, mig: 0, wlp: 0 },
		skills: {},
		spells: [],
		equipment: { weapons: [], armor: null, shield: null },
		arcanumKey: '',
		chimeristAttr: '',
		gadgets: { alchemy: 0, infusion: 0, magitech: 0 },
		magisphereSpells: [],
	};

	if (!archetype) {
		missing.push(String(archetypeId ?? ''));
		return { archetype: null, patch, missing };
	}

	const catalogClasses = catalog?.classes ?? [];
	const catalogSkills = catalog?.skills ?? [];
	const catalogSpells = catalog?.spells ?? [];
	const catalogWeapons = catalog?.weapons ?? [];
	const catalogArmors = catalog?.armors ?? [];
	const catalogShields = catalog?.shields ?? [];

	patch.attributes = {
		preset: archetype.preset,
		dex: archetype.attributes.dex,
		ins: archetype.attributes.ins,
		mig: archetype.attributes.mig,
		wlp: archetype.attributes.wlp,
	};

	/** @type {Map<string, Object>} classFuid -> catalog class entry */
	const resolvedClasses = new Map();

	for (const classRef of archetype.classes) {
		const entry = pickEntry(catalogClasses, classRef.fuid);
		if (!entry) {
			missing.push(`class:${classRef.fuid}`);
			continue;
		}
		resolvedClasses.set(normalizeFuid(classRef.fuid), entry);
		patch.classes[entry.key] = classRef.level;
	}

	/** Whether a referenced class resolved to a catalog entry (for grouping fallbacks). */
	const classEntryFor = (classFuid) => resolvedClasses.get(normalizeFuid(classFuid));

	for (const skillRef of archetype.skills) {
		const classEntry = classEntryFor(skillRef.classFuid);
		// Prefer a skill belonging to the referenced class; fall back to any entry with that FUID.
		const sameClass = catalogSkills.filter((entry) => normalizeFuid(entry.classValue) === normalizeFuid(skillRef.classFuid) || !entry.classValue);
		const skillEntry = pickEntry(sameClass, skillRef.fuid) ?? pickEntry(catalogSkills, skillRef.fuid);
		if (!skillEntry) {
			missing.push(`skill:${skillRef.classFuid}/${skillRef.fuid}`);
			continue;
		}
		const ownerKey = classEntry?.key ?? `missing:${skillRef.classFuid}`;
		patch.skills[ownerKey] ??= {};
		patch.skills[ownerKey][skillEntry.key] = skillRef.level;
	}

	for (const spellRef of archetype.spells) {
		const classEntry = classEntryFor(spellRef.classFuid);
		const sameClass = catalogSpells.filter((entry) => normalizeFuid(entry.classValue) === normalizeFuid(spellRef.classFuid) || !entry.classValue);
		const spellEntry = pickEntry(sameClass, spellRef.fuid) ?? pickEntry(catalogSpells, spellRef.fuid);
		if (!spellEntry) {
			missing.push(`spell:${spellRef.classFuid}/${spellRef.fuid}`);
			continue;
		}
		if (!patch.spells.includes(spellEntry.key)) patch.spells.push(spellEntry.key);
	}

	for (const equipmentRef of archetype.equipment) {
		const qty = Math.max(1, Number(equipmentRef.qty) || 1);
		const weaponEntry = pickEntry(catalogWeapons, equipmentRef.fuid);
		if (weaponEntry) {
			for (let i = 0; i < qty; i += 1) patch.equipment.weapons.push(weaponEntry.key);
			continue;
		}
		const armorEntry = pickEntry(catalogArmors, equipmentRef.fuid);
		if (armorEntry) {
			patch.equipment.armor = armorEntry.key;
			continue;
		}
		const shieldEntry = pickEntry(catalogShields, equipmentRef.fuid);
		if (shieldEntry) {
			patch.equipment.shield = shieldEntry.key;
			continue;
		}
		missing.push(`equipment:${equipmentRef.fuid}`);
	}

	// Class sub-choices: structural fields resolved against the catalog.
	patch.chimeristAttr = archetype.chimeristAttr === 'ins' || archetype.chimeristAttr === 'mig' ? archetype.chimeristAttr : '';
	if (archetype.gadgets && typeof archetype.gadgets === 'object') {
		for (const track of ['alchemy', 'infusion', 'magitech']) {
			patch.gadgets[track] = Math.max(0, Math.min(3, Math.trunc(Number(archetype.gadgets[track]) || 0)));
		}
	}

	if (archetype.arcanumFuid) {
		const arcanaPool = Array.isArray(catalog?.arcana) && catalog.arcana.length > 0
			? catalog.arcana
			: catalogSkills.filter((entry) => entry.type === 'classFeature');
		const arcanumEntry = pickEntry(arcanaPool, archetype.arcanumFuid);
		if (arcanumEntry) patch.arcanumKey = arcanumEntry.key;
		else missing.push(`arcanum:${archetype.arcanumFuid}`);
	}

	for (const fuid of archetype.magisphereSpells ?? []) {
		const spellEntry = pickEntry(catalogSpells, fuid);
		if (!spellEntry) {
			missing.push(`magisphereSpell:${fuid}`);
			continue;
		}
		if (!patch.magisphereSpells.includes(spellEntry.key)) patch.magisphereSpells.push(spellEntry.key);
	}

	return { archetype, patch, missing };
}
