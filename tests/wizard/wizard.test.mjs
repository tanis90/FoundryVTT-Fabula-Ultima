import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import {
	CLASSIC_ARCHETYPES,
	getArchetype,
	resolveArchetype,
} from '../../module/wizard/archetypes.mjs';
import {
	CUSTOM_CLASS_BUCKET,
	loadWizardCatalog,
	findEntryByFuid,
	normalizeFuid,
	resolveIconProps,
} from '../../module/wizard/catalog.mjs';
import {
	ATTRIBUTE_KEYS,
	ATTRIBUTE_PRESETS,
	CREATE_DIE_SIZES,
	DIE_SIZES,
	STARTING_BUDGET,
	applyPatch,
	assignAttributeDie,
	checkHeroicPrerequisites,
	computeDerivedStats,
	computeFreeBenefits,
	extractActorAdvanceContext,
	normalizeAdvanceDraft,
	normalizeCreateDraft,
	validateAdvanceDraft,
	validateCreateDraft,
} from '../../module/wizard/rules.mjs';
import {
	CREATE_STEPS,
	WIZARD_SYSTEM_ID,
	buildPreviewDoc,
	describeStep,
	getSteps,
	performAction,
} from '../../module/wizard/steps.mjs';
import { applyPatch as applyStepsPatch } from '../../module/wizard/steps.mjs';
import {
	buildCreatePlan,
	buildUpdatePlan,
	cloneItemForEmbed,
	stableId,
} from '../../module/wizard/create-plan.mjs';
import {
	createProjectFuWizardCapability,
	registerHostAdapters,
} from '../../module/host-adapters/wizard.mjs';
import {
	createProjectFuCardAdapter,
	registerProjectFuCardAdapter,
} from '../../module/host-adapters/card-slot.mjs';

// ---------------------------------------------------------------------------
// Real release packs fixture (built by tools/build-arcane-packs.mjs)
// ---------------------------------------------------------------------------

const SCRATCH_ROOT = 'C:\\Users\\yangqi\\.gemini\\antigravity\\brain\\f3cf7916-cf76-4178-970d-7857fe42f9db\\scratch';
const CANDIDATE_PACKS_JSON_DIRS = [
	path.join(SCRATCH_ROOT, 'projectfu-packs', 'packs-json'),
	path.join(SCRATCH_ROOT, 'pack-release', 'out', 'packs-json'),
];

/** Prefer the packs directory whose heroic-skills.json was built most recently. */
function pickPacksJsonDir() {
	const existing = CANDIDATE_PACKS_JSON_DIRS.filter(
		(dir) => existsSync(path.join(dir, 'classes.json')) && existsSync(path.join(dir, 'skills.json')) && existsSync(path.join(dir, 'heroic-skills.json')),
	);
	if (!existing.length) return CANDIDATE_PACKS_JSON_DIRS[1];
	return existing.sort(
		(a, b) => statSync(path.join(b, 'heroic-skills.json')).mtimeMs - statSync(path.join(a, 'heroic-skills.json')).mtimeMs,
	)[0];
}

const PACKS_JSON_DIR = pickPacksJsonDir();
const PACKS_AVAILABLE = existsSync(path.join(PACKS_JSON_DIR, 'classes.json')) && existsSync(path.join(PACKS_JSON_DIR, 'skills.json'));

/** Absolute path to this worktree root (`feat-ff10-spira-slate`). */
const WORKTREE_ROOT = path.resolve(import.meta.dirname, '..', '..');

/** Item packs that are relevant to the character wizard. */
const RELEASE_ITEM_PACKS = [
	{ id: 'projectfu.classes', file: 'classes.json', label: 'Classes' },
	{ id: 'projectfu.skills', file: 'skills.json', label: 'Class Skills' },
	{ id: 'projectfu.heroic-skills', file: 'heroic-skills.json', label: 'Heroic Skills' },
	{ id: 'projectfu.basic-equipment', file: 'basic-equipment.json', label: 'Basic Equipment' },
	{ id: 'projectfu.expensive-equipment', file: 'rare-equipment.json', label: 'Rare Equipment' },
	{ id: 'projectfu.consumables', file: 'consumables.json', label: 'Consumables' },
];

/** Read a packs-json file and keep only real Item documents (skip folders). */
function readPackDocuments(file) {
	const raw = JSON.parse(readFileSync(path.join(PACKS_JSON_DIR, file), 'utf8'));
	if (!Array.isArray(raw)) return [];
	return raw.filter((entry) => {
		if (!entry || typeof entry !== 'object') return false;
		if (entry._key && String(entry._key).startsWith('!folders!')) return false;
		return Boolean(entry.name) && typeof entry.type === 'string';
	});
}

/**
 * Build the mock `ctx.compendium` facade (listPacksMeta / index / getDocument) from the
 * real release pack JSON, mirroring the Foundry facade used by catalog.mjs.
 */
function createReleaseCompendium() {
	const packs = [];
	const indexes = new Map();
	const docs = new Map();

	for (const pack of RELEASE_ITEM_PACKS) {
		const documents = readPackDocuments(pack.file);
		packs.push({ id: pack.id, label: pack.label, type: 'Item', sourceGroup: 'system' });
		indexes.set(pack.id, documents);
		const docMap = new Map();
		for (const doc of documents) docMap.set(String(doc._id ?? doc.id ?? ''), doc);
		docs.set(pack.id, docMap);
	}

	return {
		listPacksMeta: () => packs.map((pack) => ({ ...pack })),
		index: (packId) => indexes.get(packId) ?? [],
		getDocument: (packId, docId) => docs.get(packId)?.get(docId) ?? null,
	};
}

function releaseCatalogPromise() {
	return loadWizardCatalog({ compendium: createReleaseCompendium() });
}

// ---------------------------------------------------------------------------
// Generic mock catalog fixture (for deterministic rule tests)
// ---------------------------------------------------------------------------

function mockClass({ id, fuid, name, hp = false, mp = false, ip = false, melee = false, ranged = false, armor = false, shields = false, rituals = [] }) {
	const ritualMap = {};
	for (const key of ['arcanism', 'chimerism', 'elementalism', 'entropism', 'ritualism', 'spiritism']) {
		ritualMap[key] = { value: rituals.includes(key) };
	}
	return {
		kind: 'class',
		id,
		key: `system:${id}`,
		packId: 'test',
		source: 'system',
		sourceLabel: '核心',
		name,
		type: 'class',
		fuid,
		img: `systems/projectfu/styles/static/compendium/classes/${id}.png`,
		classValue: '',
		system: {
			fuid,
			level: { max: 10, min: 0 },
			benefits: {
				resources: { hp: { value: hp }, mp: { value: mp }, ip: { value: ip } },
				martials: { melee: { value: melee }, ranged: { value: ranged }, armor: { value: armor }, shields: { value: shields } },
				rituals: ritualMap,
			},
		},
		doc: {},
	};
}

function mockSkill({ id, fuid, name, classValue = '', max = 10 }) {
	return {
		kind: 'skill',
		id,
		key: `system:${id}`,
		source: 'system',
		sourceLabel: '核心',
		name,
		type: 'skill',
		fuid,
		classValue,
		system: { fuid, class: { value: classValue }, level: { value: 1, max } },
		doc: {},
	};
}

function mockFeature({ id, fuid, name, extraSystem = {} }) {
	return {
		kind: 'classFeature',
		id,
		key: `system:${id}`,
		packId: 'test',
		source: 'system',
		sourceLabel: '核心',
		name,
		type: 'classFeature',
		fuid,
		img: `systems/projectfu/styles/static/compendium/features/${id}.png`,
		classValue: '',
		system: { fuid, ...extraSystem },
		doc: { name, type: 'classFeature', system: { fuid, ...extraSystem } },
	};
}

function mockSpell({ id, fuid, name, classValue = '' }) {
	return {
		kind: 'spell',
		id,
		key: `system:${id}`,
		packId: 'test',
		source: 'system',
		sourceLabel: '核心',
		name,
		type: 'spell',
		fuid,
		classValue,
		img: '',
		system: {
			fuid,
			class: { value: classValue },
			cost: { resource: 'mp', amount: '10' },
			targeting: { rule: 'single', max: 1 },
			duration: { value: 'instantaneous' },
			isOffensive: { value: true },
			damage: { value: 10 },
		},
		doc: {},
	};
}

function mockEquipment({ id, type, fuid, name, cost = 0, isMartial = false, hands = 'one-handed', def = 0, mdef = 0, init = 0, weaponType = 'melee' }) {
	const system = {
		fuid,
		cost: { value: cost },
		isMartial: { value: isMartial },
		hands: { value: hands },
		category: { value: fuid === 'iron-knuckle' ? 'brawling' : fuid.includes('bow') ? 'bow' : fuid.includes('dagger') ? 'dagger' : fuid.includes('great') ? 'heavy' : 'sword' },
		attributes: { primary: { value: weaponType === 'ranged' ? 'dex' : 'mig' }, secondary: { value: weaponType === 'ranged' ? 'ins' : 'dex' } },
		accuracy: { value: 2 },
		damage: { value: 6 },
		def: { value: def, attribute: isMartial ? '' : 'dex' },
		mdef: { value: mdef },
		init: { value: init },
	};
	if (type === 'weapon') system.type = { value: weaponType };
	return {
		kind: type,
		id,
		key: `system:${id}`,
		source: 'system',
		sourceLabel: '核心',
		name,
		type,
		fuid,
		img: `systems/projectfu/styles/static/compendium/test/${id}.png`,
		classValue: '',
		system,
		doc: {},
	};
}

function mockHeroic({ id, fuid, name, requirements, classValue, description }) {
	return {
		kind: 'heroic',
		id,
		key: `system:${id}`,
		source: 'system',
		sourceLabel: '核心',
		name,
		type: 'heroic',
		fuid,
		classValue: '',
		system: {
			fuid,
			summary: { value: '' },
			...(requirements !== undefined ? { requirements: { value: requirements } } : {}),
			...(classValue !== undefined ? { class: { value: classValue } } : {}),
			...(description !== undefined ? { description } : {}),
		},
		doc: {},
	};
}

function buildMockCatalog() {
	const classes = [
		mockClass({ id: 'c-warrior', fuid: 'warrior', name: '战士', hp: true, melee: true, ranged: true, armor: true, shields: true }),
		mockClass({ id: 'c-mage', fuid: 'mage', name: '法师', mp: true, rituals: ['elementalism'] }),
		mockClass({ id: 'c-rogue', fuid: 'rogue2', name: '盗贼', hp: true, melee: true }),
		mockClass({ id: 'c-hero', fuid: 'hero', name: '英雄', hp: true }),
	];
	const skills = [
		mockSkill({ id: 's-slash', fuid: 'slash', name: '斩击', classValue: 'warrior', max: 5 }),
		mockSkill({ id: 's-guard', fuid: 'guard', name: '格挡', classValue: 'warrior', max: 5 }),
		mockSkill({ id: 's-fortress', fuid: 'fortress', name: 'Fortress', classValue: 'warrior', max: 5 }),
		mockSkill({ id: 's-spell', fuid: 'elemental-magic', name: '元素魔法', classValue: 'mage', max: 5 }),
		mockSkill({ id: 's-focused', fuid: 'focused', name: 'Focused', classValue: 'mage', max: 5 }),
		mockSkill({ id: 's-stealth', fuid: 'stealth', name: '潜行', classValue: 'rogue2', max: 5 }),
		mockSkill({ id: 's-dodge', fuid: 'dodge', name: 'Dodge', classValue: 'rogue2', max: 5 }),
		mockSkill({ id: 's-hero-skill', fuid: 'hero-skill', name: '英雄之技', classValue: 'hero', max: 5 }),
		mockSkill({ id: 's-custom', fuid: 'custom-skill', name: '自定义技能', classValue: '', max: 5 }),
		mockSkill({ id: 's-bind', fuid: 'bind-and-summon', name: 'Bind and Summon', classValue: 'warrior', max: 1 }),
		mockSkill({ id: 's-mimic', fuid: 'spell-mimic', name: 'Spell Mimic', classValue: 'mage', max: 10 }),
		mockSkill({ id: 's-gadgets', fuid: 'gadgets', name: 'Gadgets', classValue: 'rogue2', max: 5 }),
		mockSkill({ id: 's-companion', fuid: 'faithful-companion', name: 'Faithful Companion', classValue: 'rogue2', max: 5 }),
	];
	const arcana = [
		mockFeature({ id: 'arc-tower', fuid: 'arcanum-of-the-tower', name: 'Arcanum of the Tower', extraSystem: { data: { type: 'projectfu.arcanum', domains: 'judgment, protection, sacrifice' } } }),
		mockFeature({ id: 'arc-sword', fuid: 'arcanum-of-the-sword', name: 'Arcanum of the Sword', extraSystem: { data: { type: 'projectfu.arcanum', domains: 'conquest, heroism' } } }),
	];
	const gadgets = [
		mockFeature({ id: 'g-alchemy', fuid: 'gadget-alchemy', name: 'Gadget - Alchemy' }),
		mockFeature({ id: 'g-infusion', fuid: 'gadget-infusion', name: 'Gadget - Infusion' }),
		mockFeature({ id: 'g-magitech', fuid: 'gadget-magitech', name: 'Gadget - Magitech' }),
	];
	const spells = [
		mockSpell({ id: 'sp-1', fuid: 'fire', name: '火球', classValue: 'mage' }),
		mockSpell({ id: 'sp-2', fuid: 'ice', name: '冰箭', classValue: 'mage' }),
		mockSpell({ id: 'sp-3', fuid: 'wind', name: '风刃', classValue: 'mage' }),
		mockSpell({ id: 'sp-4', fuid: 'custom-spell', name: '自定义法术', classValue: '' }),
		mockSpell({ id: 'sp-ele', fuid: 'elemental-shroud', name: 'Elemental Shroud', classValue: 'elementalist' }),
		mockSpell({ id: 'sp-ent', fuid: 'flare', name: 'Flare', classValue: 'entropist' }),
		mockSpell({ id: 'sp-spi', fuid: 'heal', name: 'Heal', classValue: 'spiritist' }),
	];
	const weapons = [
		mockEquipment({ id: 'w-sword', type: 'weapon', fuid: 'sword', name: '长剑', cost: 150, isMartial: true, hands: 'one-handed' }),
		mockEquipment({ id: 'w-bow', type: 'weapon', fuid: 'bow', name: '长弓', cost: 250, isMartial: true, hands: 'two-handed', weaponType: 'ranged' }),
		mockEquipment({ id: 'w-dagger', type: 'weapon', fuid: 'dagger', name: '匕首', cost: 100, isMartial: false, hands: 'one-handed' }),
		mockEquipment({ id: 'w-great', type: 'weapon', fuid: 'greatsword', name: '巨剑', cost: 400, isMartial: true, hands: 'two-handed' }),
		mockEquipment({ id: 'w-knuckle', type: 'weapon', fuid: 'iron-knuckle', name: 'Iron Knuckle', cost: 150, isMartial: false, hands: 'one-handed' }),
	];
	const armors = [
		mockEquipment({ id: 'a-leather', type: 'armor', fuid: 'leather', name: '皮甲', cost: 200, isMartial: false, def: 1, mdef: 0 }),
		mockEquipment({ id: 'a-plate', type: 'armor', fuid: 'plate', name: '板甲', cost: 400, isMartial: true, def: 3, mdef: 0 }),
	];
	const shields = [
		mockEquipment({ id: 'sh-round', type: 'shield', fuid: 'round-shield', name: '圆盾', cost: 150, isMartial: true, def: 2, mdef: 0 }),
		mockEquipment({ id: 'sh-buckler', type: 'shield', fuid: 'buckler', name: '小盾', cost: 100, isMartial: false, def: 1, mdef: 0 }),
	];
	const heroics = [
		mockHeroic({ id: 'h-1', fuid: 'heroic-blade', name: '英雄之刃' }),
		mockHeroic({ id: 'h-2', fuid: 'heroic-star', name: '英雄之星' }),
		mockHeroic({ id: 'h-extra-hp', fuid: 'extra-hp', name: 'Extra HP' }),
		mockHeroic({ id: 'h-extra-mp', fuid: 'extra-mp', name: 'Extra MP' }),
	];

	const byKey = new Map();
	const skillsByClass = new Map();
	const spellsByClass = new Map();
	for (const entry of [...classes, ...skills, ...spells, ...heroics, ...weapons, ...armors, ...shields, ...arcana, ...gadgets]) byKey.set(entry.key, entry);
	for (const skill of [...skills, ...arcana, ...gadgets]) {
		const bucket = skill.classValue || CUSTOM_CLASS_BUCKET;
		if (!skillsByClass.has(bucket)) skillsByClass.set(bucket, []);
		skillsByClass.get(bucket).push(skill);
	}
	for (const spell of spells) {
		const bucket = spell.classValue || CUSTOM_CLASS_BUCKET;
		if (!spellsByClass.has(bucket)) spellsByClass.set(bucket, []);
		spellsByClass.get(bucket).push(spell);
	}

	return {
		packs: [],
		classes,
		skills,
		spells,
		heroics,
		weapons,
		armors,
		shields,
		arcana,
		gadgets,
		consumables: [],
		accessories: [],
		byKey,
		skillsByClass,
		spellsByClass,
	};
}

let MOCK = null;
let RELEASE = null;

beforeAll(async () => {
	MOCK = buildMockCatalog();
	if (PACKS_AVAILABLE) RELEASE = await releaseCatalogPromise();
});

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const keyOf = (catalog, listName, fuid) => {
	const entry = findEntryByFuid(catalog[listName] ?? [], fuid);
	if (!entry) throw new Error(`fixture entry not found: ${listName}/${fuid}`);
	return entry.key;
};

function issueCounts(issues) {
	const errors = issues.filter((issue) => issue.severity === 'error');
	const warnings = issues.filter((issue) => issue.severity === 'warning');
	return { errors, warnings, errorCount: errors.length, warningCount: warnings.length };
}

/**
 * Build a valid normalized create draft for the mock catalog. Tests clone + mutate it.
 */
function validCreateDraft(catalog) {
	return {
		concept: { name: '测试英雄', pronouns: '他', identity: '流浪剑客', theme: '复仇', origin: '北方' },
		archetypeId: '',
		classes: {
			[keyOf(catalog, 'classes', 'warrior')]: 3,
			[keyOf(catalog, 'classes', 'mage')]: 2,
		},
		attributes: { preset: 'standard', dex: 8, ins: 10, mig: 8, wlp: 6 },
		skills: {
			[keyOf(catalog, 'classes', 'warrior')]: {
				[keyOf(catalog, 'skills', 'slash')]: 2,
				[keyOf(catalog, 'skills', 'guard')]: 1,
			},
			[keyOf(catalog, 'classes', 'mage')]: {
				[keyOf(catalog, 'skills', 'elemental-magic')]: 2,
			},
		},
		spells: [keyOf(catalog, 'spells', 'fire'), keyOf(catalog, 'spells', 'ice')],
		equipment: { weapons: [keyOf(catalog, 'weapons', 'sword')], armor: keyOf(catalog, 'armors', 'leather'), shield: keyOf(catalog, 'shields', 'round-shield') },
		startingRoll: 70,
		bonds: [{ name: '师父', admInf: 'admiration', loyMis: 'loyalty', affHat: '' }],
	};
}

/** A normalized-free raw draft shape for the mock catalog. */
function createDraftPatch(draft) {
	return JSON.parse(JSON.stringify(draft));
}

function mockActor({ name = '老角色', level = 5, exp = 30, hpValue = 30, mpValue = 20, classes = [], skills = [], spells = [], attributes = { dex: 8, ins: 8, mig: 8, wlp: 8 }, wizardRevision } = {}) {
	const actor = {
		id: 'actor-1',
		name,
		type: 'character',
		system: {
			level: { value: level },
			attributes: {
				dex: { base: attributes.dex, current: attributes.dex },
				ins: { base: attributes.ins, current: attributes.ins },
				mig: { base: attributes.mig, current: attributes.mig },
				wlp: { base: attributes.wlp, current: attributes.wlp },
			},
			resources: {
				hp: { value: hpValue, max: hpValue, bonus: 0 },
				mp: { value: mpValue, max: mpValue, bonus: 0 },
				exp: { value: exp },
				zenit: { value: 100 },
			},
		},
		items: [
			...classes.map((cls) => ({
				id: cls.id,
				_id: cls.id,
				name: cls.name,
				type: 'class',
				system: { fuid: cls.fuid, level: { value: cls.level, max: 10 } },
			})),
			...skills.map((skill) => ({
				id: skill.id,
				_id: skill.id,
				name: skill.name,
				type: 'skill',
				system: { fuid: skill.fuid, class: { value: skill.classValue }, level: { value: skill.level, max: skill.max ?? 10 } },
			})),
			...spells.map((spell) => ({
				id: spell.id,
				_id: spell.id,
				name: spell.name,
				type: 'spell',
				system: { fuid: spell.fuid, class: { value: spell.classValue ?? '' } },
			})),
		],
		flags: {},
	};
	if (wizardRevision !== undefined) actor.flags = { projectfu: { wizardRevision } };
	return actor;
}

function mockClassItem(id, entry, level) {
	return {
		id,
		_id: id,
		name: entry.name,
		type: 'class',
		system: { fuid: entry.fuid, level: { value: level, max: 10 } },
	};
}

// ===========================================================================
// 1. 20 classic archetypes against the real exported compendium packs
// ===========================================================================

describe('1. 20 套经典搭配 × 真实导出合集包', () => {
	it('CLASSIC_ARCHETYPES 恰好 20 套', () => {
		expect(CLASSIC_ARCHETYPES).toHaveLength(20);
		expect(new Set(CLASSIC_ARCHETYPES.map((entry) => entry.id)).size).toBe(20);
	});

	it('20 套搭配覆盖经典 id 且每套 5 级', () => {
		const ids = CLASSIC_ARCHETYPES.map((entry) => entry.id).sort();
		expect(ids).toEqual(
			[
				'alchemist',
				'dark-knight',
				'gambler',
				'gunslinger',
				'healer',
				'magitech-engineer',
				'monster-mage',
				'ninja',
				'pirate',
				'pugilist',
				'ranger',
				'red-mage',
				'sage',
				'samurai',
				'soldier',
				'spellblade',
				'summoner',
				'thief',
				'troubadour',
				'valkyrie',
			].sort(),
		);
		for (const archetype of CLASSIC_ARCHETYPES) {
			const total = archetype.classes.reduce((sum, cls) => sum + cls.level, 0);
			expect(total, `${archetype.id} 总等级`).toBe(5);
			expect(archetype.classes.length, `${archetype.id} 职业数量`).toBeGreaterThanOrEqual(2);
			expect(archetype.classes.length, `${archetype.id} 职业数量`).toBeLessThanOrEqual(3);
			expect(archetype.classes.every((cls) => cls.level >= 1 && cls.level <= 4), `${archetype.id} 单职 1-4`).toBe(true);
		}
	});

	it('getArchetype() 忽略大小写与首尾空白', () => {
		expect(getArchetype('  Red-Mage  ')?.id).toBe('red-mage');
		expect(getArchetype('nope')).toBeUndefined();
	});

	it.skipIf(!PACKS_AVAILABLE)('真实导出合集包：20/20 套 resolveArchetype 的 missing 全部为空数组', () => {
		expect(RELEASE.classes.length).toBeGreaterThanOrEqual(20);
		expect(RELEASE.skills.length).toBeGreaterThan(100);
		expect(RELEASE.weapons.length).toBeGreaterThan(10);

		for (const archetype of CLASSIC_ARCHETYPES) {
			const resolved = resolveArchetype(archetype.id, RELEASE);
			expect(resolved.archetype, `${archetype.id} 存在`).not.toBeNull();
			expect(resolved.missing, `${archetype.id} missing`).toEqual([]);
			expect(Object.keys(resolved.patch.classes), `${archetype.id} 职业解析`).toHaveLength(archetype.classes.length);
			expect(Object.keys(resolved.patch.skills).length, `${archetype.id} 技能解析`).toBeGreaterThan(0);
			const totalSl = Object.values(resolved.patch.skills)
				.flatMap((map) => Object.values(map))
				.reduce((sum, level) => sum + level, 0);
			expect(totalSl, `${archetype.id} 技能点总和`).toBe(5);
			expect(resolved.patch.spells.length, `${archetype.id} 法术解析`).toBeLessThanOrEqual(archetype.spells.length);
			expect(resolved.patch.equipment.weapons.length, `${archetype.id} 武器解析`).toBeGreaterThan(0);
		}
	});

	it.skipIf(!PACKS_AVAILABLE)('weaponmaster 的 breach 命中 Breach 而不是 Breach (Variant)', () => {
		const resolved = resolveArchetype('soldier', RELEASE);
		const expected = RELEASE.skills.find((entry) => entry.name === 'Breach' && entry.fuid === 'breach');
		expect(expected, '真实合集包含 Breach').toBeTruthy();

		const weaponmasterKey = RELEASE.classes.find((entry) => normalizeFuid(entry.fuid) === 'weaponmaster')?.key;
		expect(weaponmasterKey).toBeTruthy();
		const skills = resolved.patch.skills[weaponmasterKey];
		expect(skills, '战士技能桶存在').toBeTruthy();
		expect(Object.prototype.hasOwnProperty.call(skills, expected.key), '命中正式版 Breach key').toBe(true);

		const variantKeys = RELEASE.skills.filter((entry) => /\(variant\)/i.test(entry.name) && entry.fuid === 'breach').map((entry) => entry.key);
		expect(variantKeys.length, '真实合集包存在 Variant 版本').toBeGreaterThan(0);
		for (const variantKey of variantKeys) {
			expect(Object.prototype.hasOwnProperty.call(skills, variantKey), '未命中 Variant 版本').toBe(false);
		}
		expect(RELEASE.byKey.get(Object.keys(skills).find((key) => RELEASE.byKey.get(key)?.fuid === 'breach'))?.name).toBe('Breach');
	});

	it.skipIf(!PACKS_AVAILABLE)('真实导出合集包：20/20 套 apply-archetype 后 validateCreateDraft 均为 0 error / 0 warning', async () => {
		for (const archetype of CLASSIC_ARCHETYPES) {
			const patch = await performAction(`apply-archetype:${archetype.id}`, {}, 'create', 'classes', {}, RELEASE);
			const draft = normalizeCreateDraft({
				concept: { name: '测试英雄', identity: '冒险者', theme: '希望', origin: '王国' },
				...patch,
				startingRoll: 70,
			});
			const { errors, warnings } = issueCounts(validateCreateDraft(draft, RELEASE));
			expect(errors, `${archetype.id} errors: ${errors.map((issue) => issue.message).join(' | ')}`).toEqual([]);
			expect(warnings, `${archetype.id} warnings: ${warnings.map((issue) => issue.message).join(' | ')}`).toEqual([]);
		}
	});
});

// ===========================================================================
// 2. Three-tier data sources + two-layer world item dedupe
// ===========================================================================

describe('2. 三层数据源并存与 game.items 双层去重', () => {
	function customDoc(id, { name, type, fuid, classValue = '', extra = {} }) {
		return {
			_id: id,
			id,
			name,
			type,
			flags: {},
			system: {
				fuid,
				...(classValue ? { class: { value: classValue } } : {}),
				...extra,
			},
		};
	}

	async function loadTieredCatalog() {
		const packs = [
			{ id: 'projectfu.classes', label: 'Classes', type: 'Item', sourceGroup: 'system' },
			{ id: 'projectfu.skills', label: 'Skills', type: 'Item', sourceGroup: 'system' },
			{ id: 'user-custom.classes', label: '自定义职业', type: 'Item', sourceGroup: 'user' },
			{ id: 'user-custom.skills', label: '自定义技能', type: 'Item', sourceGroup: 'user' },
		];
		const index = {
			'projectfu.classes': [
				customDoc('cls-warrior', { name: 'Warrior', type: 'class', fuid: 'warrior', extra: { level: { max: 10 } } }),
			],
			'projectfu.skills': [
				customDoc('sk-slash', { name: 'Slash', type: 'skill', fuid: 'slash', classValue: 'warrior', extra: { level: { value: 1, max: 5 } } }),
			],
			'user-custom.classes': [
				// Same fuid as the system pack: both must coexist in catalog.classes.
				customDoc('custom-warrior', { name: '自定义战士', type: 'class', fuid: 'warrior', extra: { level: { max: 10 } } }),
			],
			'user-custom.skills': [
				customDoc('custom-skill', { name: '自定义战技', type: 'skill', fuid: 'custom-warrior-skill', classValue: 'warrior', extra: { level: { value: 1, max: 5 } } }),
				// No system.class.value: must land in the custom bucket.
				customDoc('custom-skill-no-class', { name: '无归属技能', type: 'skill', fuid: 'orphan-skill', extra: { level: { value: 1, max: 5 } } }),
				customDoc('custom-spell-no-class', { name: '无归属法术', type: 'spell', fuid: 'orphan-spell' }),
			],
		};
		const worldItems = [
			// ① sourceId clone of an enabled pack document
			{
				id: 'clone-source-id',
				type: 'skill',
				name: 'Slash',
				flags: { core: { sourceId: 'Compendium.projectfu.skills.Item.sk-slash' } },
				system: { fuid: 'slash', class: { value: 'warrior' }, level: { value: 1, max: 5 } },
			},
			// ② same (type, fuid, name) as an enabled pack entry but no sourceId
			{
				id: 'clone-signature',
				type: 'skill',
				name: 'Slash',
				flags: {},
				system: { fuid: 'slash', class: { value: 'warrior' }, level: { value: 1, max: 5 } },
			},
			// ③ original world item
			{
				id: 'world-original',
				type: 'skill',
				name: '世界原创技能',
				flags: {},
				system: { fuid: 'world-only-skill', class: { value: '' }, level: { value: 1, max: 5 } },
			},
		];
		const compendium = {
			listPacksMeta: () => packs.map((pack) => ({ ...pack })),
			index: (packId) => index[packId] ?? [],
			getDocument: (packId, docId) => (index[packId] ?? []).find((doc) => doc._id === docId) ?? null,
		};
		return loadWizardCatalog({ compendium, worldItems });
	}

	it('系统包与用户包同名 fuid 职业同时存在，sourceLabel 分别为 核心 与 自定义: ...', async () => {
		const catalog = await loadTieredCatalog();
		const warriors = catalog.classes.filter((entry) => entry.fuid === 'warrior');
		expect(warriors).toHaveLength(2);
		const systemEntry = warriors.find((entry) => entry.packId === 'projectfu.classes');
		const userEntry = warriors.find((entry) => entry.packId === 'user-custom.classes');
		expect(systemEntry.source).toBe('system');
		expect(systemEntry.sourceLabel).toBe('核心');
		expect(systemEntry.name).toBe('Warrior');
		expect(userEntry.source).toBe('user');
		expect(userEntry.sourceLabel).toBe('自定义: 自定义职业');
		expect(userEntry.name).toBe('自定义战士');
	});

	it('game.items 双层去重：sourceId 克隆与 (type, fuid, name) 克隆均被跳过，原创世界物品保留', async () => {
		const catalog = await loadTieredCatalog();
		const names = catalog.skills.map((entry) => entry.name);
		expect(catalog.byKey.has('world:world-original')).toBe(false);
		expect(catalog.skills.some((entry) => entry.id === 'clone-source-id')).toBe(false);
		expect(catalog.skills.some((entry) => entry.id === 'clone-signature')).toBe(false);

		expect(catalog.skills.some((entry) => entry.id === 'clone-source-id')).toBe(false);
		expect(names.filter((name) => name === 'Slash')).toHaveLength(1);

		const worldEntry = catalog.skills.find((entry) => entry.id === 'world-original');
		expect(worldEntry).toBeTruthy();
		expect(worldEntry.source).toBe('world');
		expect(worldEntry.sourceLabel).toBe('世界自定义');
		expect(worldEntry.packId).toBe('');
	});

	it('sourceId 指向未启用的包时世界物品仍保留', async () => {
		const compendium = {
			listPacksMeta: () => [{ id: 'projectfu.classes', label: 'Classes', type: 'Item', sourceGroup: 'system' }],
			index: () => [{ _id: 'cls-warrior', name: 'Warrior', type: 'class', system: { fuid: 'warrior' } }],
		};
		const catalog = await loadWizardCatalog({
			compendium,
			worldItems: [
				{
					id: 'orphan-clone',
					type: 'skill',
					name: '来自未启用包',
					flags: { core: { sourceId: 'Compendium.projectfu.disabled-pack.Item.abc123' } },
					system: { fuid: 'orphan-fuid', class: { value: '' }, level: { value: 1, max: 5 } },
				},
			],
		});
		const kept = catalog.skills.find((entry) => entry.id === 'orphan-clone');
		expect(kept).toBeTruthy();
		expect(kept.source).toBe('world');
	});

	it('未填 system.class.value 的技能/法术归入 CUSTOM_CLASS_BUCKET（__custom__）', async () => {
		expect(CUSTOM_CLASS_BUCKET).toBe('__custom__');
		const catalog = await loadTieredCatalog();
		const customSkills = catalog.skillsByClass.get(CUSTOM_CLASS_BUCKET) ?? [];
		const customSpells = catalog.spellsByClass.get(CUSTOM_CLASS_BUCKET) ?? [];
		expect(customSkills.map((entry) => entry.name)).toContain('无归属技能');
		expect(customSkills.map((entry) => entry.name)).toContain('世界原创技能');
		expect(customSpells.map((entry) => entry.name)).toContain('无归属法术');
		// The classified Warrior skill is bucketed under its class, not __custom__.
		const warriorSkills = catalog.skillsByClass.get('warrior') ?? [];
		expect(warriorSkills.map((entry) => entry.name)).toContain('Slash');
		expect(warriorSkills.map((entry) => entry.name)).toContain('自定义战技');
	});

	it('归一化 FUID 与目录键稳定', () => {
		expect(normalizeFuid('  WeaponMaster ')).toBe('weaponmaster');
		const catalog = MOCK;
		expect(catalog.byKey.get('system:c-warrior').name).toBe('战士');
	});
});

// ===========================================================================
// 3. Rules validation (create, 5 steps)
// ===========================================================================

describe('3. 规则校验（create 5 步）', () => {
	it('基线草稿校验通过', () => {
		const draft = normalizeCreateDraft(validCreateDraft(MOCK));
		const { errorCount, warningCount } = issueCounts(validateCreateDraft(draft, MOCK));
		expect(errorCount).toBe(0);
		expect(warningCount).toBe(0);
	});

	it('职业总等级 != 5 产生 error', () => {
		for (const levels of [
			[2, 2],
			[3, 3],
			[3, 1],
		]) {
			const draft = validCreateDraft(MOCK);
			draft.classes = {
				[keyOf(MOCK, 'classes', 'warrior')]: levels[0],
				[keyOf(MOCK, 'classes', 'mage')]: levels[1],
			};
			const issues = validateCreateDraft(normalizeCreateDraft(draft), MOCK);
			expect(issueCounts(issues).errors.some((issue) => issue.stepId === 'classes' && /总和必须为 5/.test(issue.message))).toBe(true);
		}
	});

	it('职业数量 1 或 4 个产生 error', () => {
		const oneClass = validCreateDraft(MOCK);
		oneClass.classes = { [keyOf(MOCK, 'classes', 'warrior')]: 4 };
		oneClass.skills = { [keyOf(MOCK, 'classes', 'warrior')]: { [keyOf(MOCK, 'skills', 'slash')]: 4 } };
		oneClass.spells = [];
		oneClass.equipment = { weapons: [keyOf(MOCK, 'weapons', 'sword')], armor: null, shield: null };
		const oneIssues = validateCreateDraft(normalizeCreateDraft(oneClass), MOCK);
		expect(issueCounts(oneIssues).errors.some((issue) => /至少选择 2 个职业/.test(issue.message))).toBe(true);

		const fourClasses = validCreateDraft(MOCK);
		fourClasses.classes = {
			[keyOf(MOCK, 'classes', 'warrior')]: 1,
			[keyOf(MOCK, 'classes', 'mage')]: 1,
			[keyOf(MOCK, 'classes', 'rogue2')]: 1,
			[keyOf(MOCK, 'classes', 'hero')]: 2,
		};
		fourClasses.skills = {
			[keyOf(MOCK, 'classes', 'warrior')]: { [keyOf(MOCK, 'skills', 'slash')]: 1 },
			[keyOf(MOCK, 'classes', 'mage')]: { [keyOf(MOCK, 'skills', 'elemental-magic')]: 1 },
			[keyOf(MOCK, 'classes', 'rogue2')]: { [keyOf(MOCK, 'skills', 'stealth')]: 1 },
			[keyOf(MOCK, 'classes', 'hero')]: { [keyOf(MOCK, 'skills', 'hero-skill')]: 2 },
		};
		fourClasses.spells = [keyOf(MOCK, 'spells', 'fire')];
		const fourIssues = validateCreateDraft(normalizeCreateDraft(fourClasses), MOCK);
		expect(issueCounts(fourIssues).errors.some((issue) => /最多只能选择 3 个职业/.test(issue.message))).toBe(true);
	});

	it('单职业 5 级产生 error', () => {
		const draft = validCreateDraft(MOCK);
		draft.classes = {
			[keyOf(MOCK, 'classes', 'warrior')]: 5,
			[keyOf(MOCK, 'classes', 'mage')]: 0,
		};
		const issues = validateCreateDraft(normalizeCreateDraft(draft), MOCK);
		expect(issueCounts(issues).errors.some((issue) => /每个职业的等级需在 1–4 之间/.test(issue.message))).toBe(true);
	});

	it('四维不匹配三档阵型产生 error', () => {
		// validCreateDraft uses preset 'standard' (d10/d8/d8/d6) with dex 8, ins 10, mig 8, wlp 6.
		expect(ATTRIBUTE_PRESETS.map((preset) => preset.id)).toEqual(['all-rounder', 'standard', 'specialized']);

		const wrongPreset = validCreateDraft(MOCK);
		wrongPreset.attributes = { preset: 'all-rounder', dex: 8, ins: 10, mig: 8, wlp: 6 };
		const wrongPresetIssues = validateCreateDraft(normalizeCreateDraft(wrongPreset), MOCK);
		expect(issueCounts(wrongPresetIssues).errors.some((issue) => issue.stepId === 'attributes' && /匹配/.test(issue.message))).toBe(true);

		const wrongDice = validCreateDraft(MOCK);
		wrongDice.attributes = { preset: 'standard', dex: 8, ins: 8, mig: 8, wlp: 8 };
		const wrongDiceIssues = validateCreateDraft(normalizeCreateDraft(wrongDice), MOCK);
		expect(issueCounts(wrongDiceIssues).errors.some((issue) => issue.stepId === 'attributes' && /匹配/.test(issue.message))).toBe(true);

		const noPreset = validCreateDraft(MOCK);
		noPreset.attributes = { preset: '', dex: 8, ins: 10, mig: 8, wlp: 6 };
		const noPresetIssues = validateCreateDraft(normalizeCreateDraft(noPreset), MOCK);
		expect(issueCounts(noPresetIssues).errors.some((issue) => issue.stepId === 'attributes' && /阵型/.test(issue.message))).toBe(true);
	});

	it('技能 SL 超出职业等级产生 error', () => {
		const draft = validCreateDraft(MOCK);
		// Warrior has 3 levels, but skills sum to 4.
		const warriorKey = keyOf(MOCK, 'classes', 'warrior');
		draft.skills[warriorKey] = {
			[keyOf(MOCK, 'skills', 'slash')]: 3,
			[keyOf(MOCK, 'skills', 'guard')]: 1,
		};
		const issues = validateCreateDraft(normalizeCreateDraft(draft), MOCK);
		expect(issueCounts(issues).errors.some((issue) => issue.stepId === 'skills' && /需等于职业等级/.test(issue.message))).toBe(true);
	});

	it('技能 SL 超出 max 产生 error', () => {
		const draft = validCreateDraft(MOCK);
		const warriorKey = keyOf(MOCK, 'classes', 'warrior');
		// slash max is 5, class level is 3: give that one skill SL 6 to isolate the max error.
		draft.skills[warriorKey] = { [keyOf(MOCK, 'skills', 'slash')]: 6 };
		const issues = validateCreateDraft(normalizeCreateDraft(draft), MOCK);
		expect(issueCounts(issues).errors.some((issue) => issue.stepId === 'skills' && /超过上限 5/.test(issue.message))).toBe(true);
	});

	it('施法技能法术超额产生 error', () => {
		const draft = validCreateDraft(MOCK);
		// Mage has 2 levels -> elemental-magic SL2 -> at most 2 spells; give 3.
		draft.spells = [keyOf(MOCK, 'spells', 'fire'), keyOf(MOCK, 'spells', 'ice'), keyOf(MOCK, 'spells', 'wind')];
		const issues = validateCreateDraft(normalizeCreateDraft(draft), MOCK);
		expect(issueCounts(issues).errors.some((issue) => issue.stepId === 'skills' && /法术数量（3）超过施法技能等级上限（2）/.test(issue.message))).toBe(true);
	});

	it('500Z 超预算产生 error', () => {
		expect(STARTING_BUDGET).toBe(500);
		const draft = validCreateDraft(MOCK);
		// greatsword 400 (martial, needs melee) + plate 400 (martial, needs armor) = 800 > 500
		draft.equipment = { weapons: [keyOf(MOCK, 'weapons', 'greatsword')], armor: keyOf(MOCK, 'armors', 'plate'), shield: null };
		const issues = validateCreateDraft(normalizeCreateDraft(draft), MOCK);
		expect(issueCounts(issues).errors.some((issue) => issue.stepId === 'equipment' && /超过起始预算 500Z/.test(issue.message))).toBe(true);
	});

	it('无武艺熟练选 isMartial 装备产生 error', () => {
		const draft = validCreateDraft(MOCK);
		// Warrior has melee/armor/shields; drop warrior for a magic-only build.
		const magicOnly = {
			...draft,
			classes: { [keyOf(MOCK, 'classes', 'mage')]: 3, [keyOf(MOCK, 'classes', 'hero')]: 2 },
			skills: {
				[keyOf(MOCK, 'classes', 'mage')]: { [keyOf(MOCK, 'skills', 'elemental-magic')]: 3 },
				[keyOf(MOCK, 'classes', 'hero')]: { [keyOf(MOCK, 'skills', 'hero-skill')]: 2 },
			},
			spells: [keyOf(MOCK, 'spells', 'fire'), keyOf(MOCK, 'spells', 'ice'), keyOf(MOCK, 'spells', 'wind')],
			equipment: { weapons: [keyOf(MOCK, 'weapons', 'sword')], armor: null, shield: null },
		};
		const issues = validateCreateDraft(normalizeCreateDraft(magicOnly), MOCK);
		expect(issueCounts(issues).errors.some((issue) => issue.stepId === 'equipment' && /武艺权限/.test(issue.message))).toBe(true);

		const armorOnly = { ...magicOnly, equipment: { weapons: [], armor: keyOf(MOCK, 'armors', 'plate'), shield: keyOf(MOCK, 'shields', 'round-shield') } };
		const armorIssues = validateCreateDraft(normalizeCreateDraft(armorOnly), MOCK);
		const martialErrors = issueCounts(armorIssues).errors.filter((issue) => issue.stepId === 'equipment' && /武艺权限/.test(issue.message));
		expect(martialErrors.length).toBe(2);
	});

	it('startingRoll === null 仅产生 warning（不产生 error）', () => {
		const draft = validCreateDraft(MOCK);
		draft.startingRoll = null;
		const { errors, warnings } = issueCounts(validateCreateDraft(normalizeCreateDraft(draft), MOCK));
		expect(errors).toEqual([]);
		expect(warnings.some((issue) => issue.stepId === 'equipment' && /起始资金/.test(issue.message))).toBe(true);
	});

	it('空的身份 / 主题 / 起源不产生全局警告，法术未选满提醒带职业名', () => {
		const draft = validCreateDraft(MOCK);
		draft.concept.identity = '';
		draft.concept.theme = '';
		draft.concept.origin = '';
		const clean = issueCounts(validateCreateDraft(normalizeCreateDraft(draft), MOCK));
		expect(clean.errors).toEqual([]);
		expect(clean.warnings).toEqual([]);

		draft.spells = [keyOf(MOCK, 'spells', 'fire')];
		const withSpellWarn = issueCounts(validateCreateDraft(normalizeCreateDraft(draft), MOCK));
		expect(withSpellWarn.errors).toEqual([]);
		expect(withSpellWarn.warnings.some((issue) => issue.stepId === 'skills' && /「[^」]+」还可再选择 1 个法术。/.test(issue.message))).toBe(true);
	});

	it('legacy bonds 字段被静默接受且从不产生 bonds 校验或 stepId', () => {
		const base = validCreateDraft(MOCK);
		// Default when omitted
		const omitted = normalizeCreateDraft({});
		expect(omitted.bonds).toEqual([]);

		// Arbitrary legacy bonds never produce bonds issues or errors.
		const withLegacyBonds = normalizeCreateDraft({
			...base,
			bonds: [
				{ name: '', admInf: '', loyMis: '', affHat: '' },
				...Array.from({ length: 8 }, (_, index) => ({ name: `羁绊${index}`, admInf: 'admiration', loyMis: '', affHat: '' })),
			],
		});
		const issues = validateCreateDraft(withLegacyBonds, MOCK);
		expect(issues.some((issue) => issue.stepId === 'bonds')).toBe(false);
		expect(issueCounts(issues).errorCount).toBe(0);
		// Every issue uses one of the 5 new step ids.
		const legalStepIds = new Set(['classes', 'skills', 'attributes', 'equipment', 'concept']);
		expect(issues.every((issue) => legalStepIds.has(issue.stepId))).toBe(true);
	});

	it('getSteps() 返回 5 步（职业 / 技能与子项 / 属性 / 装备 / 人设）且无 bonds', () => {
		expect(CREATE_STEPS.map((step) => ({ id: step.id, title: step.title }))).toEqual([
			{ id: 'classes', title: '职业' },
			{ id: 'skills', title: '技能与子项' },
			{ id: 'attributes', title: '属性' },
			{ id: 'equipment', title: '装备' },
			{ id: 'concept', title: '人设' },
		]);
		const steps = getSteps(validCreateDraft(MOCK), 'create', null, MOCK);
		expect(steps.map((step) => step.id)).toEqual(['classes', 'skills', 'attributes', 'equipment', 'concept']);
		expect(steps.some((step) => step.id === 'bonds')).toBe(false);
		expect(steps.every((step) => step.state === 'done')).toBe(true);
		expect(describeStep('bonds', validCreateDraft(MOCK), 'create', null, MOCK)).toEqual({ blocks: [] });
		expect(describeStep('concept', validCreateDraft(MOCK), 'create', null, MOCK).blocks.every((block) => !String(block.path).startsWith('bonds'))).toBe(true);
	});
});

// ===========================================================================
// 4. buildCreatePlan payload
// ===========================================================================

describe('4. buildCreatePlan 落库载荷', () => {
	it('稳定 ID 与内嵌克隆去噪', () => {
		expect(stableId('class', 'system:test')).toMatch(/^[A-Za-z0-9]{16}$/);
		expect(stableId('class', 'system:test')).toBe(stableId('class', 'system:test'));
		const clone = cloneItemForEmbed({ doc: { _id: 'x', id: 'x', name: 'N', type: 'skill', system: {}, ownership: {}, _stats: {} } }, { _id: 'new-id' });
		expect(clone._id).toBe('new-id');
		expect(clone.ownership).toBeUndefined();
		expect(clone._stats).toBeUndefined();
		expect(clone.id).toBeUndefined();
	});

	it.skipIf(!PACKS_AVAILABLE)('套用 red-mage 并填姓名后产出完整 actor（DD2 落库字段/装备槽）', async () => {
		const patch = await performAction('apply-archetype:red-mage', {}, 'create', 'classes', {}, RELEASE);
		const draft = normalizeCreateDraft({
			concept: { name: '红魔法师·艾琳', identity: '法师', theme: '希望', origin: '学院' },
			...patch,
			startingRoll: 70,
		});
		const plan = buildCreatePlan(draft, 'create', {}, RELEASE);
		const { actor } = plan;

		expect(actor.type).toBe('character');
		expect(actor.name).toBe('红魔法师·艾琳');
		expect(actor.system.level.value).toBe(5);
		expect(actor.system.resources.fp.value).toBe(3);
		expect(actor.flags.projectfu.wizardRevision).toBe(1);
		expect(actor.system.resources.exp.value).toBe(0);
		expect(actor.system.resources.zenit.value).toBeGreaterThan(0);

		// Derived stats from computeDerivedStats must match the actor payload.
		const stats = computeDerivedStats(draft, RELEASE);
		expect(actor.system.resources.hp.value).toBe(stats.hpMax);
		expect(actor.system.resources.mp.value).toBe(stats.mpMax);
		expect(actor.system.resources.ip.value).toBe(stats.ipMax);

		// Every embedded item carries a unique 16-char _id.
		const itemIds = actor.items.map((item) => item._id);
		expect(new Set(itemIds).size).toBe(itemIds.length);
		expect(itemIds.every((id) => typeof id === 'string' && id.length === 16)).toBe(true);

		// Embedded classes have the archetype levels (elementalist 3 / spiritist 1 / weaponmaster 1).
		const classItems = actor.items.filter((item) => item.type === 'class');
		expect(classItems).toHaveLength(3);
		const levelsByFuid = Object.fromEntries(classItems.map((item) => [normalizeFuid(item.system.fuid), item.system.level.value]));
		expect(levelsByFuid).toMatchObject({ elementalist: 3, spiritist: 1, weaponmaster: 1 });

		// Equipment slots point at embedded items.
		const byId = new Map(actor.items.map((item) => [item._id, item]));
		const equipped = actor.system.equipped;
		const rapier = actor.items.find((item) => normalizeFuid(item.system?.fuid) === 'rapier');
		const tunic = actor.items.find((item) => normalizeFuid(item.system?.fuid) === 'combat-tunic');
		const shield = actor.items.find((item) => normalizeFuid(item.system?.fuid) === 'runic-shield');
		expect(rapier, 'rapier 已内嵌').toBeTruthy();
		expect(tunic, 'combat-tunic 已内嵌').toBeTruthy();
		expect(shield, 'runic-shield 已内嵌').toBeTruthy();

		expect(equipped.mainHand).toBe(rapier._id);
		expect(equipped.armor).toBe(tunic._id);
		// rapier is one-handed, no second one-handed weapon -> offHand holds the shield.
		expect(equipped.offHand).toBe(shield._id);
		expect(byId.get(equipped.mainHand)?.type).toBe('weapon');
		expect(byId.get(equipped.offHand)?.type).toBe('shield');
		expect(byId.get(equipped.armor)?.type).toBe('armor');

		// No accidental Unarmed Strike stuffed into the payload.
		expect(actor.items.some((item) => /unarmed/i.test(item.name ?? '') || normalizeFuid(item.system?.fuid) === 'unarmed-strike')).toBe(false);
		expect(actor.items.filter((item) => item.type === 'weapon')).toHaveLength(1);
	});

	it('mock catalog：双手武器占据主副手且无武艺/预算外装备不会被添加', () => {
		const draft = normalizeCreateDraft({
			concept: { name: '双手战士', identity: '战士', theme: '责任', origin: '要塞' },
			classes: { [keyOf(MOCK, 'classes', 'warrior')]: 4, [keyOf(MOCK, 'classes', 'mage')]: 1 },
			attributes: { preset: 'standard', dex: 10, ins: 8, mig: 8, wlp: 6 },
			skills: {
				[keyOf(MOCK, 'classes', 'warrior')]: { [keyOf(MOCK, 'skills', 'slash')]: 4 },
				[keyOf(MOCK, 'classes', 'mage')]: { [keyOf(MOCK, 'skills', 'elemental-magic')]: 1 },
			},
			spells: [keyOf(MOCK, 'spells', 'fire')],
			equipment: { weapons: [keyOf(MOCK, 'weapons', 'bow')], armor: keyOf(MOCK, 'armors', 'plate'), shield: keyOf(MOCK, 'shields', 'round-shield') },
			startingRoll: 50,
			bonds: [],
		});
		const { actor } = buildCreatePlan(draft, 'create', {}, MOCK);
		const bow = actor.items.find((item) => item.name === '长弓');
		const shield = actor.items.find((item) => item.name === '圆盾');
		expect(actor.system.equipped.mainHand).toBe(bow._id);
		expect(actor.system.equipped.offHand).toBe(bow._id);
		expect(shield).toBeTruthy();
		expect(actor.system.equipped.offHand).not.toBe(shield._id);
		expect(actor.system.equipped.armor).toBeTruthy();
		expect(actor.system.resources.fp.value).toBe(3);
	});

	it('buildCreatePlan：IP 初始值等于 stats.ipMax（含职业免费 IP 增益）', () => {
		const ipClass = mockClass({ id: 'c-ip', fuid: 'ip-class', name: '炼金术士', ip: true });
		const ipCatalog = {
			classes: [ipClass],
			skills: [],
			spells: [],
			heroics: [],
			weapons: [],
			armors: [],
			shields: [],
			arcana: [],
			gadgets: [],
			consumables: [],
			accessories: [],
			byKey: new Map([[ipClass.key, ipClass]]),
			skillsByClass: new Map(),
			spellsByClass: new Map(),
		};
		const draft = normalizeCreateDraft({
			concept: { name: '炼金术士', identity: '学者', theme: '知识', origin: '学院' },
			classes: { [ipClass.key]: 5 },
			attributes: { preset: 'standard', dex: 8, ins: 10, mig: 6, wlp: 10 },
			startingRoll: 0,
			bonds: [],
		});
		const stats = computeDerivedStats(draft, ipCatalog);
		const { actor } = buildCreatePlan(draft, 'create', {}, ipCatalog);
		expect(stats.ipMax).toBe(8);
		expect(actor.system.resources.ip.value).toBe(stats.ipMax);
	});
});

// ===========================================================================
// 5. advance mode (Lv 5→6 / 9→10 / 19→20 / legacy 0→1)
// ===========================================================================

describe('5. advance 升级模式', () => {
	it('modes()：无 ctx.actor 仅返回 create；有 ctx.actor 仅返回 advance', () => {
		const cap = createProjectFuWizardCapability();
		expect(cap.modes({}, {})).toEqual([{ id: 'create', title: '创建角色' }]);
		expect(cap.modes({}, { actor: mockActor() })).toEqual([{ id: 'advance', title: '角色升级' }]);
		expect(cap.modes({}, { actor: null })).toEqual([{ id: 'create', title: '创建角色' }]);
	});

	it('cap.recommend === undefined（无推荐按钮）', () => {
		const cap = createProjectFuWizardCapability();
		expect(cap.recommend).toBeUndefined();
		expect('recommend' in cap).toBe(false);
		expect(cap.protocol).toBe(1);
		expect(cap.systemId).toBe(WIZARD_SYSTEM_ID);
	});

	it('满 3 个未精通职业时新开职业产生 error', async () => {
		const actor = mockActor({
			level: 5,
			classes: [
				{ id: 'c1', name: '战士', fuid: 'warrior', level: 2 },
				{ id: 'c2', name: '法师', fuid: 'mage', level: 2 },
				{ id: 'c3', name: '盗贼', fuid: 'rogue2', level: 1 },
			],
		});
		const ctx = extractActorAdvanceContext(actor);
		expect(ctx.nonMasteredCount).toBe(3);

		const newClassDraft = normalizeAdvanceDraft({ newClassKey: keyOf(MOCK, 'classes', 'hero'), skillMode: 'new', newSkillKey: keyOf(MOCK, 'skills', 'hero-skill') }, actor);
		const issues = validateAdvanceDraft(newClassDraft, actor, MOCK);
		expect(issueCounts(issues).errors.some((issue) => issue.stepId === 'advance-class' && /不能新开职业/.test(issue.message))).toBe(true);

		// performAction must refuse to pick a new class too.
		const patch = await performAction(`adv-class-new:${keyOf(MOCK, 'classes', 'hero')}`, {}, 'advance', 'advance-class', { actor }, MOCK);
		expect(patch).toEqual({});
	});

	it('Lv 5→6：+1 级、hp/mp +1、exp - 10；取消 spendExp 时 exp 不变', () => {
		const actor = mockActor({
			name: '六号',
			level: 5,
			exp: 30,
			hpValue: 30,
			mpValue: 20,
			classes: [
				{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 3 },
				{ id: 'cls-mage', name: '法师', fuid: 'mage', level: 2 },
			],
			skills: [{ id: 'sk-slash', name: '斩击', fuid: 'slash', classValue: 'warrior', level: 2, max: 5 }],
		});

		const draft = { targetClassId: 'cls-warrior', targetSkillId: 'sk-slash', skillMode: 'existing', spendExp: true };
		const issues = validateAdvanceDraft(draft, actor, MOCK);
		expect(issueCounts(issues).errors).toEqual([]);

		const plan = buildUpdatePlan(draft, 'advance', actor, {}, MOCK);
		expect(plan.actorId).toBe('actor-1');
		expect(plan.actor.system.level.value).toBe(6);
		expect(plan.actor.system.resources.hp.value).toBe(31);
		expect(plan.actor.system.resources.mp.value).toBe(21);
		expect(plan.actor.system.resources.exp.value).toBe(20);
		const warrior = plan.actor.items.find((item) => item.id === 'cls-warrior');
		expect(warrior.system.level.value).toBe(4);
		const slash = plan.actor.items.find((item) => item.id === 'sk-slash');
		expect(slash.system.level.value).toBe(3);
		expect(plan.actor.flags.projectfu.wizardRevision).toBe(1);

		// Cancel spendExp -> exp stays the same.
		const noSpendDraft = { ...draft, spendExp: false };
		const noSpendPlan = buildUpdatePlan(noSpendDraft, 'advance', actor, {}, MOCK);
		expect(noSpendPlan.actor.system.resources.exp.value).toBe(30);
		expect(noSpendPlan.actor.system.resources.hp.value).toBe(31);
		expect(noSpendPlan.actor.system.resources.mp.value).toBe(21);

		// Preview doc reflects both outcomes.
		const preview = buildPreviewDoc(noSpendDraft, 'advance', actor, MOCK);
		expect(preview.mode).toBe('advance');
		expect(preview.expBefore).toBe(30);
		expect(preview.expAfter).toBe(30);
		expect(preview.spendExp).toBe(false);
		expect(preview.hpBefore).toBe(30);
		expect(preview.hpAfter).toBe(31);
		expect(preview.targetClass).toMatchObject({ name: '战士', fromLevel: 3, toLevel: 4, isNew: false });
		expect(preview.targetSkill).toMatchObject({ name: '斩击', fromLevel: 2, toLevel: 3 });
	});

	it('Lv 9→10（单职业升到 10 级）：getSteps 出现 advance-milestone，未选英雄技能报错，选完后 buildUpdatePlan 含新英雄技能', () => {
		const actor = mockActor({
			name: '十号',
			level: 9,
			exp: 40,
			classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 9 }],
			skills: [{ id: 'sk-slash', name: '斩击', fuid: 'slash', classValue: 'warrior', level: 4, max: 5 }],
		});

		const withoutHeroic = { targetClassId: 'cls-warrior', targetSkillId: 'sk-slash', skillMode: 'existing', spendExp: true };
		const steps = getSteps(withoutHeroic, 'advance', actor, MOCK);
		expect(steps.map((step) => step.id)).toEqual(['advance-class', 'advance-skill', 'advance-milestone']);
		expect(steps.find((step) => step.id === 'advance-milestone').state).toBe('blocked');

		const issues = validateAdvanceDraft(withoutHeroic, actor, MOCK);
		const milestoneErrors = issueCounts(issues).errors.filter((issue) => issue.stepId === 'advance-milestone');
		expect(milestoneErrors.some((issue) => /英雄技能/.test(issue.message))).toBe(true);

		const heroicKey = keyOf(MOCK, 'heroics', 'heroic-blade');
		const withHeroic = { ...withoutHeroic, heroicSkillKey: heroicKey };
		const issueAfter = validateAdvanceDraft(withHeroic, actor, MOCK);
		expect(issueCounts(issueAfter).errors.filter((issue) => issue.stepId === 'advance-milestone')).toEqual([]);

		const stepsAfter = getSteps(withHeroic, 'advance', actor, MOCK);
		expect(stepsAfter.find((step) => step.id === 'advance-milestone').state).toBe('done');

		const plan = buildUpdatePlan(withHeroic, 'advance', actor, {}, MOCK);
		expect(plan.actor.system.level.value).toBe(10);
		const warrior = plan.actor.items.find((item) => item.id === 'cls-warrior');
		expect(warrior.system.level.value).toBe(10);
		const heroic = plan.actor.items.find((item) => item.type === 'heroic');
		expect(heroic).toBeTruthy();
		expect(heroic.name).toBe('英雄之刃');
		expect(heroic.type).toBe('heroic');
		expect(typeof heroic._id).toBe('string');
		expect(heroic._id).toHaveLength(16);
		expect(plan.actor.system.resources.exp.value).toBe(30);

		// Preview exposes the chosen heroic skill.
		const preview = buildPreviewDoc(withHeroic, 'advance', actor, MOCK);
		expect(preview.heroicSkill?.name).toBe('英雄之刃');
	});

	it('Lv 19→20：getSteps 出现 advance-milestone，未选属性升阶报错，选完后 buildUpdatePlan 对应属性 d8 → d10', async () => {
		const actor = mockActor({
			name: '二十号',
			level: 19,
			exp: 60,
			attributes: { dex: 8, ins: 8, mig: 8, wlp: 8 },
			classes: [
				{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 10 },
				{ id: 'cls-mage', name: '法师', fuid: 'mage', level: 9 },
			],
			skills: [{ id: 'sk-magic', name: '元素魔法', fuid: 'elemental-magic', classValue: 'mage', level: 4, max: 5 }],
			spells: [{ id: 'sp-fire', name: '火球', fuid: 'fire', classValue: 'mage' }],
		});

		// Raising the mastered warrior class is blocked; raise the mage instead.
		const chooseClass = await performAction('adv-class-existing:cls-mage', {}, 'advance', 'advance-class', { actor }, MOCK);
		expect(chooseClass).toEqual({ targetClassId: 'cls-mage', newClassKey: '' });
		const chooseSkill = await performAction('adv-skill-existing:sk-magic', {}, 'advance', 'advance-skill', { actor }, MOCK);
		expect(chooseSkill).toEqual({ skillMode: 'existing', targetSkillId: 'sk-magic', newSkillKey: '' });
		const chooseSpell = await performAction(`adv-spell:${keyOf(MOCK, 'spells', 'ice')}`, {}, 'advance', 'advance-skill', { actor }, MOCK);
		expect(chooseSpell).toEqual({ newSpellKey: keyOf(MOCK, 'spells', 'ice') });

		const baseDraft = { ...chooseClass, ...chooseSkill, ...chooseSpell };

		const steps = getSteps(baseDraft, 'advance', actor, MOCK);
		expect(steps.map((step) => step.id)).toEqual(['advance-class', 'advance-skill', 'advance-milestone']);

		const issues = validateAdvanceDraft(baseDraft, actor, MOCK);
		const milestoneErrors = issueCounts(issues).errors.filter((issue) => issue.stepId === 'advance-milestone');
		expect(milestoneErrors.some((issue) => /基础属性升阶/.test(issue.message))).toBe(true);

		const chooseAttr = await performAction('adv-attr:dex', {}, 'advance', 'advance-milestone', { actor }, MOCK);
		expect(chooseAttr).toEqual({ attributeKey: 'dex' });
		const withAttr = { ...baseDraft, ...chooseAttr };
		// Mage 9 -> 10 also requires a heroic skill; the milestone step reports only that issue now.
		const afterAttr = issueCounts(validateAdvanceDraft(withAttr, actor, MOCK)).errors.filter((issue) => issue.stepId === 'advance-milestone');
		expect(afterAttr.some((issue) => /基础属性升阶/.test(issue.message))).toBe(false);
		expect(afterAttr.some((issue) => /英雄技能/.test(issue.message))).toBe(true);

		const plan = buildUpdatePlan(withAttr, 'advance', actor, {}, MOCK);
		expect(plan.actor.system.level.value).toBe(20);
		expect(plan.actor.system.resources.exp.value).toBe(50);
		expect(plan.actor.system.attributes.dex).toMatchObject({ base: 10, current: 10 });
		expect(plan.actor.system.attributes.dex.base).toBeGreaterThan(8);
		expect(plan.actor.system.attributes.dex.base).toBeLessThanOrEqual(12);
		expect(plan.actor.system.resources.hp.value).toBe(31);
		expect(plan.actor.system.resources.mp.value).toBe(21);
		// Mage 9 -> 10 requires a heroic skill too.
		const mageAtTen = { ...withAttr, heroicSkillKey: keyOf(MOCK, 'heroics', 'heroic-star') };
		expect(issueCounts(validateAdvanceDraft(mageAtTen, actor, MOCK)).errors.filter((issue) => issue.stepId === 'advance-milestone')).toEqual([]);
		const planWithHeroic = buildUpdatePlan(mageAtTen, 'advance', actor, {}, MOCK);
		expect(planWithHeroic.actor.items.find((item) => item.id === 'cls-mage').system.level.value).toBe(10);
		expect(planWithHeroic.actor.items.some((item) => item.type === 'heroic' && item.name === '英雄之星')).toBe(true);

		// Preview shows the d8 → d10 upgrade.
		const preview = buildPreviewDoc(withAttr, 'advance', actor, MOCK);
		expect(preview.fromLevel).toBe(19);
		expect(preview.toLevel).toBe(20);
		expect(preview.attributeUpgrade).toMatchObject({ key: 'dex', fromDie: 8, toDie: 10 });
	});

	it('旧角色（无 flags.projectfu.wizardRevision）：baseRevision 0, nextRevision 1, revisionPath 正确', () => {
		const actor = mockActor({
			level: 1,
			exp: 0,
			hpValue: 10,
			mpValue: 8,
			classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 1 }],
			skills: [],
		});
		expect(actor.flags.projectfu).toBeUndefined();

		const draft = { targetClassId: 'cls-warrior', skillMode: 'new', newSkillKey: keyOf(MOCK, 'skills', 'slash') };
		const plan = buildUpdatePlan(draft, 'advance', actor, {}, MOCK);
		expect(plan.baseRevision).toBe(0);
		expect(plan.nextRevision).toBe(1);
		expect(plan.revisionPath).toEqual(['flags', 'projectfu', 'wizardRevision']);
		expect(plan.actor.flags.projectfu.wizardRevision).toBe(1);
		expect(plan.actor.system.level.value).toBe(2);

		// Legacy actor with an explicit 0 revision behaves the same; next call bumps to 2.
		const actorWithZero = mockActor({ level: 1, classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 1 }], wizardRevision: 0 });
		const plan2 = buildUpdatePlan(draft, 'advance', actorWithZero, {}, MOCK);
		expect(plan2.baseRevision).toBe(0);
		expect(plan2.nextRevision).toBe(1);
		const plan3 = buildUpdatePlan(draft, 'advance', { ...actorWithZero, flags: { projectfu: { wizardRevision: 1 } } }, {}, MOCK);
		expect(plan3.baseRevision).toBe(1);
		expect(plan3.nextRevision).toBe(2);
	});

	it('buildUpdatePlan 不包含任何非法顶层键', () => {
		const actor = mockActor({
			level: 5,
			exp: 30,
			classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 3 }],
			skills: [{ id: 'sk-slash', name: '斩击', fuid: 'slash', classValue: 'warrior', level: 1, max: 5 }],
		});
		actor.flags = { projectfu: { wizardRevision: 2 }, core: { sourceId: 'x' } };
		const plan = buildUpdatePlan({ targetClassId: 'cls-warrior', targetSkillId: 'sk-slash', spendExp: true }, 'advance', actor, {}, MOCK);
		const forbidden = ['ownership', 'type', '_id', 'id', 'ownerId', 'creatorId', '_source', 'name', 'img'];
		for (const key of forbidden) {
			expect(Object.prototype.hasOwnProperty.call(plan.actor, key), `forbidden key ${key}`).toBe(false);
		}
		expect(Object.keys(plan.actor).sort()).toEqual(['flags', 'items', 'system']);
		// Existing items cloned verbatim preserve _id and strip ownership/_stats.
		const cloned = plan.actor.items.find((item) => item._id === 'cls-warrior');
		expect(cloned).toBeTruthy();
		expect(cloned.system.level.value).toBe(4);
	});

	it('advance 步骤视图与预览 doc 在 Lv 5→6 下可渲染', () => {
		const actor = mockActor({
			level: 5,
			exp: 30,
			classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 3 }],
			skills: [{ id: 'sk-slash', name: '斩击', fuid: 'slash', classValue: 'warrior', level: 2, max: 5 }],
		});
		const view = describeStep('advance-class', { targetClassId: 'cls-warrior' }, 'advance', actor, MOCK);
		expect(view.blocks.map((block) => block.path)).toContain('targetClassId');
		expect(view.blocks.map((block) => block.path)).toContain('spendExp');
		const skillView = describeStep('advance-skill', { targetClassId: 'cls-warrior', targetSkillId: 'sk-slash' }, 'advance', actor, MOCK);
		const skillBlock = skillView.blocks.find((block) => block.path === 'targetSkillId');
		expect(skillBlock).toBeTruthy();
		expect(skillBlock.options.some((option) => option.id === 'existing:sk-slash' && /当前 SL 2 \/ 5/.test(option.detail))).toBe(true);
	});
});

// ===========================================================================
// 6. FF10 preview card adapter (card-slot.mjs) + host adapter registration
// ===========================================================================

describe('6. FF10 预览卡适配器（card-slot.mjs）', () => {
	async function redMageDraft() {
		if (PACKS_AVAILABLE) {
			const patch = await performAction('apply-archetype:red-mage', {}, 'create', 'classes', {}, RELEASE);
			return normalizeCreateDraft({
				concept: { name: '艾琳·夜歌', identity: '红魔法师', theme: '希望', origin: '学院' },
				...patch,
				startingRoll: 70,
				bonds: [{ name: '师父', admInf: 'admiration', loyMis: '', affHat: '' }],
			});
		}
		return normalizeCreateDraft({
			concept: { name: '艾琳·夜歌', identity: '红魔法师', theme: '希望', origin: '学院' },
			...validCreateDraft(MOCK),
			bonds: [{ name: '师父', admInf: 'admiration', loyMis: '', affHat: '' }],
		});
	}

	it.skipIf(!PACKS_AVAILABLE)('create 态渲染包含核心 .fu-wiz-preview* 类名与正确数值', async () => {
		const adapter = createProjectFuCardAdapter();
		expect(adapter.id).toBe('projectfu');
		const draft = await redMageDraft();
		const previewDoc = buildPreviewDoc(draft, 'create', null, RELEASE);
		const snap = adapter.card.snapshot(previewDoc);

		expect(snap.mode).toBe('create');
		expect(snap.kind).toBe('projectfu-wizard-preview');
		expect(snap.contentHash).toMatch(/^[0-9a-f]{8}$/);

		// Tabs / header
		const tabs = adapter.card.tabs(snap);
		expect(tabs.map((tab) => tab.id)).toEqual(['overview', 'build']);
		const badges = adapter.card.headerBadges(snap);
		expect(badges.map((badge) => badge.label)).toEqual([`LV ${snap.level}`, `HP ${snap.stats.hpMax}`, `MP ${snap.stats.mpMax}`]);
		expect(adapter.card.headerSub(snap)).toContain('艾琳·夜歌');
		expect(adapter.card.headerSub(snap)).toContain('泽尼特');

		const overview = adapter.card.html('overview', snap);
		expect(overview).toContain('data-mode="create"');
		expect(overview).toContain('fu-wiz-preview-banner');
		expect(overview).toContain('fu-wiz-preview-name');
		expect(overview).toContain('艾琳·夜歌');
		expect(overview).toContain('<span class="fu-wiz-preview-medallion-label">LV</span>');
		expect(overview).toContain('<span class="fu-wiz-preview-medallion-val">5</span>');
		expect(overview).toContain('fu-wiz-preview-bars');
		expect(overview).toContain('fu-wiz-bar is-hp');
		expect(overview).toContain('fu-wiz-preview-grid is-attrs');
		expect(overview).toContain(`<span class="fu-wiz-bar-value">${snap.stats.hpMax} / ${snap.stats.hpMax} (危机 ${snap.stats.crisis})</span>`);
		expect(overview).toContain(`<span class="fu-wiz-bar-value">${snap.stats.mpMax} / ${snap.stats.mpMax}</span>`);
		expect(overview).toContain('<strong class="fu-wiz-attr-die">d8</strong>');
		expect(overview).toContain('<strong class="fu-wiz-attr-die">d10</strong>');
		expect(overview).toContain(`<strong class="fu-wiz-stat-chip-value">${snap.stats.def}</strong>`);

		const build = adapter.card.html('build', snap);
		expect(build).toContain('fu-wiz-preview-section');
		expect(build).toContain('fu-wiz-preview-list');
		expect(build).toContain('fu-wiz-preview-wallet');
		expect(build).toContain('fu-wiz-preview-wallet-item');
		expect(build).toContain('红魔法师');
		expect(build).toContain('Lv.3');
	});

	it('advance 态渲染包含 .fu-wiz-preview--advance 与正确差值', () => {
		const adapter = createProjectFuCardAdapter();
		const actor = mockActor({
			name: '六号',
			level: 5,
			exp: 30,
			hpValue: 30,
			mpValue: 20,
			classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 3 }],
			skills: [{ id: 'sk-slash', name: '斩击', fuid: 'slash', classValue: 'warrior', level: 2, max: 5 }],
		});
		const draft = { targetClassId: 'cls-warrior', targetSkillId: 'sk-slash', skillMode: 'existing', spendExp: true };
		const previewDoc = buildPreviewDoc(draft, 'advance', actor, MOCK);
		const snap = adapter.card.snapshot(previewDoc);

		expect(snap.mode).toBe('advance');
		expect(adapter.card.tabs(snap).map((tab) => tab.id)).toEqual(['diff']);
		expect(adapter.card.headerBadges(snap)).toEqual([{ label: 'LV 5 → 6' }]);
		expect(adapter.card.headerSub(snap)).toBe('六号');

		const html = adapter.card.html('diff', snap);
		expect(html).toContain('fu-wiz-preview" data-mode="advance"');
		expect(html).toContain('fu-wiz-preview-banner');
		expect(html).toContain('fu-wiz-diff');
		expect(html).toContain('fu-wiz-diff-row');
		expect(html).toContain('fu-wiz-diff-delta');
		expect(html).toContain('LV 5 → LV 6');
		expect(html).toContain('30 → 31');
		expect(html).toContain('20 → 21');
		expect(html).toContain('30 → 20');
		expect(html).toContain('战士');
		expect(html).toContain('斩击');
		expect(html).toContain('SL 2 → 3');
		expect(html).toContain('data-sign="+"');
	});

	it('XSS 字符 <script>alert(1)</script> 被正确转义', async () => {
		const adapter = createProjectFuCardAdapter();
		const draft = await redMageDraft();
		draft.concept.name = '<script>alert(1)</script>';
		draft.concept.identity = '<img src=x onerror=alert(2)>';
		draft.concept.theme = '"><svg onload=alert(3)>';
		draft.concept.origin = "O'Brien & <b>x</b>";

		const createPreview = buildPreviewDoc(draft, 'create', null, PACKS_AVAILABLE ? RELEASE : MOCK);
		const createSnap = adapter.card.snapshot(createPreview);
		const createHtml = adapter.card.html('overview', createSnap) + adapter.card.html('build', createSnap);
		const createSub = adapter.card.headerSub(createSnap);

		expect(createHtml).not.toContain('<script>');
		expect(createHtml).not.toContain('<img src=x');
		expect(createHtml).not.toMatch(/<[^>]*\bonerror\s*=/i);
		expect(createHtml).not.toContain('<svg');
		expect(createHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(createHtml).toContain('&lt;img src=x onerror=alert(2)&gt;');
		expect(createHtml).toContain('&quot;&gt;&lt;svg onload=alert(3)&gt;');
		expect(createHtml).toContain('O&#39;Brien &amp; &lt;b&gt;x&lt;/b&gt;');
		// headerSub() is plain text (not HTML): the raw name is expected, never interpreted as markup.
		expect(typeof createSub).toBe('string');
	});

	it('registerProjectFuCardAdapter：兼容总线返回 true，不兼容返回 false', () => {
		const registered = [];
		const bus = { registerCardAdapter: (id, adapter) => registered.push({ id, adapter }) };
		expect(registerProjectFuCardAdapter(bus)).toBe(true);
		expect(registered).toHaveLength(1);
		expect(registered[0].id).toBe('projectfu');
		expect(registered[0].adapter.id).toBe('projectfu');
		expect(typeof registered[0].adapter.card.snapshot).toBe('function');
		expect(registerProjectFuCardAdapter(null)).toBe(false);
		expect(registerProjectFuCardAdapter({})).toBe(false);
	});

	it('registerHostAdapters：无 __MT_HOST_EXTENSIONS__ 时静默返回 false', async () => {
		expect(await registerHostAdapters({})).toBe(false);
		expect(await registerHostAdapters(globalThis)).toBe(false);
	});

	it('registerHostAdapters：有 mock 总线时注册 projectfu 向导与卡面适配器', async () => {
		const wizards = [];
		const adapters = [];
		const bus = {
			registerWizard: (id, capability) => wizards.push({ id, capability }),
			registerCardAdapter: (id, adapter) => adapters.push({ id, adapter }),
		};
		const result = await registerHostAdapters({ __MT_HOST_EXTENSIONS__: bus });
		expect(result).toBe(true);

		expect(wizards).toHaveLength(1);
		expect(wizards[0].id).toBe('projectfu');
		const capability = wizards[0].capability;
		expect(capability.protocol).toBe(1);
		expect(capability.systemId).toBe('projectfu');
		expect(capability.title).toBe('FinalFall · 角色创建与升级');
		expect(capability.recommend).toBeUndefined();
		for (const method of ['modes', 'initialDraft', 'steps', 'describeStep', 'validate', 'preview', 'perform', 'buildCreatePlan', 'buildUpdatePlan']) {
			expect(typeof capability[method], `cap.${method}`).toBe('function');
		}

		expect(adapters).toHaveLength(1);
		expect(adapters[0].id).toBe('projectfu');
		expect(typeof adapters[0].adapter.card.html).toBe('function');
	});

	it('capability 端到端：steps/describeStep/validate/preview/perform 走通', async () => {
		const capability = createProjectFuWizardCapability();
		const ctx = { compendium: { listPacksMeta: () => [], index: () => [] }, actor: null };
		const initial = capability.initialDraft('create', ctx);
		expect(initial.concept.name).toBe('');
		const steps = await capability.steps(initial, 'create', ctx);
		expect(steps.map((step) => step.id)).toEqual(['classes', 'skills', 'attributes', 'equipment', 'concept']);
		expect(steps.find((step) => step.id === 'concept').state).toBe('blocked');

		const draft = validCreateDraft(MOCK);
		const action = await capability.perform('apply-preset:specialized', draft, 'create', 'attributes', ctx);
		expect(action).toEqual({ attributes: { preset: 'specialized', dex: 10, ins: 10, mig: 6, wlp: 6 } });

		const preview = await capability.preview(draft, 'create', ctx);
		expect(preview.kind).toBe('projectfu-wizard-preview');
		expect(preview.stats.hpMax).toBeGreaterThan(0);

		// Capability with a mock catalog: buildCreatePlan via the create pipeline.
		const catalogCtx = { compendium: createMockCompendium(), actor: null };
		const plan = await capability.buildCreatePlan(draft, 'create', catalogCtx);
		expect(plan.actor.type).toBe('character');
	});
});

function createMockCompendium() {
	return {
		listPacksMeta: () => [],
		index: () => [],
	};
}

// ===========================================================================
// Bonus: computeFreeBenefits / derived stats
// ===========================================================================

describe('衍生数值与免费增益', () => {
	it('computeFreeBenefits 累计各职业 HP/MP/IP/武艺/仪式', () => {
		const benefits = computeFreeBenefits(MOCK.classes);
		expect(benefits.hp).toBe(15); // warrior, rogue2, hero each +5
		expect(benefits.mp).toBe(5); // mage
		expect(benefits.ip).toBe(0);
		expect(benefits.martials).toEqual({ melee: true, ranged: true, armor: true, shields: true });
		expect(benefits.rituals).toEqual(['elementalism']);
	});

	it('computeDerivedStats 按公式计算 HP/MP/危机/DEF/M.DEF', () => {
		const draft = normalizeCreateDraft(validCreateDraft(MOCK));
		const stats = computeDerivedStats(draft, MOCK);
		// level 5, mig 8, wlp 6; benefits hp 5, mp 5; armor leather def 1 + dex 8, shield round def 2 -> def 11
		expect(stats.level).toBe(5);
		expect(stats.hpMax).toBe(5 + 8 * 5 + 5);
		expect(stats.crisis).toBe(Math.floor(stats.hpMax / 2));
		expect(stats.mpMax).toBe(5 + 6 * 5 + 5);
		expect(stats.def).toBe(8 + 1 + 2);
		expect(stats.mdef).toBe(10);
		expect(stats.spentZenit).toBe(150 + 200 + 150);
		expect(stats.remainingBudget).toBe(STARTING_BUDGET - stats.spentZenit);
		expect(stats.totalZenit).toBe(stats.remainingBudget + 70);
	});

	it.skipIf(!PACKS_AVAILABLE)('真实导出合集包：职业免费增益按 {value} 结构被正确读取', () => {
		const benefits = computeFreeBenefits(RELEASE.classes);
		expect(benefits.hp).toBeGreaterThan(0);
		expect(benefits.mp).toBeGreaterThan(0);
		expect(Object.values(benefits.martials).some(Boolean)).toBe(true);
		expect(benefits.rituals.length).toBeGreaterThan(0);
	});
});

// ===========================================================================
// 7. Attribute dice assignment & 5-step attribute UI
// ===========================================================================

describe('7. assignAttributeDie 自动交换与创建禁 d12', () => {
	it('三种阵型下 targetDie 赋值 / 交换始终保持阵型骰面多重集', () => {
		for (const preset of ATTRIBUTE_PRESETS) {
			const base = { preset: preset.id, dex: preset.dice[0], ins: preset.dice[1], mig: preset.dice[2], wlp: preset.dice[3] };
			for (const attrKey of ATTRIBUTE_KEYS) {
				for (const targetDie of preset.dice) {
					const next = assignAttributeDie(base, attrKey, targetDie);
					expect(next[attrKey], `${preset.id} ${attrKey} -> d${targetDie}`).toBe(targetDie);
					const sorted = ATTRIBUTE_KEYS.map((k) => next[k]).sort((a, b) => a - b);
					const expectedSorted = [...preset.dice].sort((a, b) => a - b);
					expect(sorted, `${preset.id} ${attrKey} multiset`).toEqual(expectedSorted);
					// Original object untouched
					expect(base).toEqual({ preset: preset.id, dex: preset.dice[0], ins: preset.dice[1], mig: preset.dice[2], wlp: preset.dice[3] });
				}
			}
		}
	});

	it('specialized 非对称交换具体示例 + 拒绝池外骰面 / d12', () => {
		const spec = { preset: 'specialized', dex: 10, ins: 6, mig: 10, wlp: 6 };
		expect(assignAttributeDie(spec, 'ins', 10)).toEqual({ preset: 'specialized', dex: 6, ins: 10, mig: 10, wlp: 6 });
		// Unassigned surplus in pool when current multiset is not yet a preset permutation
		expect(assignAttributeDie({ preset: 'all-rounder', dex: 6, ins: 6, mig: 6, wlp: 6 }, 'dex', 8)).toEqual({
			preset: 'all-rounder',
			dex: 8,
			ins: 6,
			mig: 6,
			wlp: 6,
		});
		// d12 / non-preset dice rejected
		for (const bad of [12, 7, 20]) {
			expect(assignAttributeDie(spec, 'dex', bad)).toEqual(spec);
		}
	});

	it('normalizeCreateDraft 保留新子项字段默认值并去重/截断', () => {
		const normalized = normalizeCreateDraft({
			gadgets: { alchemy: 5, infusion: -2, magitech: 2.7 },
			chimeristAttr: 'wlp',
			magisphereSpells: ['a', 'a', 'b', ''],
		});
		expect(normalized.gadgets).toEqual({ alchemy: 3, infusion: 0, magitech: 2 });
		expect(normalized.chimeristAttr).toBe('');
		expect(normalized.magisphereSpells).toEqual(['a', 'b']);
		expect(normalized.arcanumKey).toBe('');
		expect(normalizeCreateDraft({ chimeristAttr: 'mig' }).chimeristAttr).toBe('mig');
	});

	it('validateCreateDraft 在 attributes 上显式拒绝 d12 且通过 assignAttributeDie 修复', async () => {
		const draft = validCreateDraft(MOCK);
		draft.attributes = { preset: 'standard', dex: 12, ins: 8, mig: 8, wlp: 6 };
		const issues = validateCreateDraft(draft, MOCK);
		const attrErrors = issues.filter((issue) => issue.stepId === 'attributes' && issue.severity === 'error');
		expect(attrErrors.length).toBeGreaterThan(0);
		expect(attrErrors.some((issue) => /d12|禁止|d6 \/ d8 \/ d10/.test(issue.message))).toBe(true);
		expect(issues.some((issue) => issue.stepId === 'bonds')).toBe(false);
		expect(CREATE_DIE_SIZES).toEqual([6, 8, 10]);
		expect(DIE_SIZES).toEqual([6, 8, 10, 12]);

		// set-attr action auto-swaps through assignAttributeDie.
		const swapped = await performAction('set-attr:dex:10', validCreateDraft(MOCK), 'create', 'attributes', {}, MOCK);
		expect(swapped.attributes).toEqual({ preset: 'standard', dex: 10, ins: 8, mig: 8, wlp: 6 });
		const rejected = await performAction('set-attr:dex:12', validCreateDraft(MOCK), 'create', 'attributes', {}, MOCK);
		expect(rejected).toEqual({});
	});

	it('Step 3 属性视图：阵型块 variant/恢复默认，属性行只出现合法骰面（永不 d12）', async () => {
		for (const [presetId, expectedDice] of [
			['standard', ['6', '8', '10']],
			['specialized', ['6', '10']],
			['all-rounder', ['8']],
			['', ['6', '8', '10']],
		]) {
			const draft = validCreateDraft(MOCK);
			draft.attributes.preset = presetId;
			const view = describeStep('attributes', draft, 'create', null, MOCK);
			const presetBlock = view.blocks.find((b) => b.path === 'attributes.preset');
			expect(presetBlock.variant).toBe('attr-presets');
			expect(presetBlock.actions).toEqual([{ id: 'reset-attr-preset', label: '恢复默认' }]);
			expect(view.notes.some((n) => n.tone === 'info' && n.text.length > 0)).toBe(true);

			for (const key of ATTRIBUTE_KEYS) {
				const row = view.blocks.find((b) => b.path === `attributes.${key}`);
				expect(row.variant).toBe('attr-row');
				expect(row.options.map((o) => o.id)).toEqual(expectedDice);
				expect(row.options.every((o) => o.intent.actionId === `set-attr:${key}:${o.id}`)).toBe(true);
				expect(row.options.every((o) => o.icon.endsWith(`/icons/attributes/${key}.png`))).toBe(true);
				expect(row.options.some((o) => o.id === '12')).toBe(false);
			}
		}

		const resetPatch = await performAction('reset-attr-preset', { attributes: { preset: 'specialized', dex: 6, ins: 10, mig: 10, wlp: 6 } }, 'create', 'attributes', {}, MOCK);
		expect(resetPatch.attributes).toEqual({ preset: 'specialized', dex: 10, ins: 10, mig: 6, wlp: 6 });
	});
});

// ===========================================================================
// 8. Dual-wield weapons allocate, 500Z budget & create-plan slots
// ===========================================================================

describe('8. 双持武器 allocate、500Z 预算与 create-plan 独立 ID', () => {
	it('applyPatch 同时兼容数组与 { [key]: qty } 记录，并从 steps.mjs 同步导出', async () => {
		expect(applyStepsPatch).toBe(applyPatch);
		const knuckleKey = keyOf(MOCK, 'weapons', 'iron-knuckle');
		const daggerKey = keyOf(MOCK, 'weapons', 'dagger');
		const base = normalizeCreateDraft({
			...validCreateDraft(MOCK),
			equipment: { weapons: [daggerKey], armor: null, shield: null },
		});

		const zeroed = applyPatch(base, { 'equipment.weapons': { [daggerKey]: 0, [knuckleKey]: 2 } });
		expect(zeroed.equipment.weapons).toEqual([knuckleKey, knuckleKey]);

		const partial = applyPatch(base, { 'equipment.weapons': { [knuckleKey]: 2 } });
		expect(partial.equipment.weapons).toEqual([daggerKey, knuckleKey, knuckleKey]);

		const fromArray = applyPatch(base, { 'equipment.weapons': [knuckleKey, knuckleKey] });
		expect(fromArray.equipment.weapons).toEqual([knuckleKey, knuckleKey]);

		// Also survives raw kernel-style deepMergePatch turning array into a partial record.
		const kernelMerged = normalizeCreateDraft({
			...base,
			equipment: { ...base.equipment, weapons: { [knuckleKey]: 2 } },
		});
		expect(kernelMerged.equipment.weapons).toEqual([knuckleKey, knuckleKey]);

		const cleared = await performAction('clear-weapons', base, 'create', 'equipment', {}, MOCK);
		expect(cleared).toEqual({ 'equipment.weapons': [] });
	});

	it('applyPatch 对 skills.<classKey> 部分更新保留同类其他技能并将 SL 0 移除（兼容点分路径碎片）', () => {
		const warriorKey = keyOf(MOCK, 'classes', 'warrior');
		const slashKey = keyOf(MOCK, 'skills', 'slash');
		const guardKey = keyOf(MOCK, 'skills', 'guard');
		const base = validCreateDraft(MOCK);
		base.skills[warriorKey] = { [slashKey]: 2, [guardKey]: 1 };

		const updated = applyPatch(base, { [`skills.${warriorKey}`]: { [slashKey]: 3, [guardKey]: 0 } });
		expect(updated.skills[warriorKey]).toEqual({ [slashKey]: 3 });
		expect(updated.skills[keyOf(MOCK, 'classes', 'mage')]).toEqual(base.skills[keyOf(MOCK, 'classes', 'mage')]);

		// Simulate fragment-bearing raw skills produced by host expandPatchPaths on dotted catalog keys.
		const dottedClassKey = 'system:projectfu.classes:abc123';
		const fragmentedRaw = {
			...base,
			skills: {
				[dottedClassKey]: { [slashKey]: 2, [guardKey]: 1 },
				'system:projectfu': { 'classes:abc123': { [guardKey]: 1 } },
			},
		};
		const cleanFrag = applyPatch(fragmentedRaw, { [`skills.${dottedClassKey}`]: { [slashKey]: 1 } });
		expect(cleanFrag.skills[dottedClassKey]).toEqual({ [slashKey]: 1, [guardKey]: 1 });
		expect(normalizeCreateDraft(fragmentedRaw).skills[dottedClassKey]).toEqual({ [slashKey]: 2, [guardKey]: 1 });
	});

	it('weapons allocate 块：variant/budget.text/group/max 2/tags/cost=1/500Z 预算 canInc', () => {
		const knuckleKey = keyOf(MOCK, 'weapons', 'iron-knuckle');
		const swordKey = keyOf(MOCK, 'weapons', 'sword');
		const plateKey = keyOf(MOCK, 'armors', 'plate');

		const draft = {
			...validCreateDraft(MOCK),
			equipment: { weapons: [knuckleKey], armor: null, shield: null },
		};
		const view = describeStep('equipment', draft, 'create', null, MOCK);
		const weaponsBlock = view.blocks.find((b) => b.kind === 'allocate' && b.path === 'equipment.weapons');
		expect(weaponsBlock).toBeTruthy();
		expect(weaponsBlock.variant).toBe('weapons');
		expect(weaponsBlock.budget).toMatchObject({ label: '预算 500Z', remaining: 350, total: 500 });
		expect(weaponsBlock.budget.text).toBe('预算 500Z · 已花 150Z · 剩余 350Z');
		expect(weaponsBlock.actions).toEqual([{ id: 'clear-weapons', label: '清空武器' }]);

		const knuckle = weaponsBlock.items.find((item) => item.id === knuckleKey);
		expect(knuckle.cost).toBe(1);
		expect(knuckle.max).toBe(2);
		expect(knuckle.value).toBe(1);
		expect(knuckle.group).toBe('格斗类别');
		expect(knuckle.canInc).toBe(true);
		expect(knuckle.icon).toBeTruthy();
		expect(knuckle.iconFallback).toBeTruthy();
		expect(knuckle.tags[0]).toEqual({ label: '150Z', tone: 'price' });
		expect(knuckle.tags[1]).toEqual({ label: '单手·近战' });
		expect(knuckle.tags.some((t) => t.tone === 'formula' && t.label.length > 0)).toBe(true);
		expect(knuckle.tags.some((t) => t.tone === 'damage' && t.label.length > 0)).toBe(true);

		// Two-handed greatsword has max 1; sword at 150Z is still affordable with 350Z remaining.
		const great = weaponsBlock.items.find((item) => item.fuid === 'greatsword' || item.id === keyOf(MOCK, 'weapons', 'greatsword'));
		expect(great.max).toBe(1);
		const sword = weaponsBlock.items.find((item) => item.id === swordKey);
		expect(sword.canInc).toBe(true);

		// Budget exhaustion: plate 400Z leaves 100Z < 150Z knuckle cost -> canInc false with budget reason.
		const tight = describeStep('equipment', { ...draft, equipment: { weapons: [], armor: plateKey, shield: null } }, 'create', null, MOCK);
		const tightKnuckle = tight.blocks.find((b) => b.path === 'equipment.weapons').items.find((item) => item.id === knuckleKey);
		expect(tightKnuckle.canInc).toBe(false);
		expect(tightKnuckle.reason).toMatch(/预算不足/);
		expect(issueCounts(validateCreateDraft(normalizeCreateDraft({ ...draft, equipment: { weapons: [], armor: plateKey, shield: null } }), MOCK)).errors).toEqual([]);

		// Two knuckles = 300Z within budget (0 equipment errors); exceeding 500Z produces error.
		const dualDraft = normalizeCreateDraft({ ...draft, equipment: { weapons: [knuckleKey, knuckleKey], armor: null, shield: null } });
		expect(issueCounts(validateCreateDraft(dualDraft, MOCK)).errors).toEqual([]);
		const overDraft = normalizeCreateDraft({ ...draft, equipment: { weapons: [knuckleKey, knuckleKey], armor: plateKey, shield: null } });
		expect(issueCounts(validateCreateDraft(overDraft, MOCK)).errors.some((i) => i.stepId === 'equipment' && /超过起始预算 500Z/.test(i.message))).toBe(true);

		// Martial locked weapon: no melee permission -> canInc false with clear reason.
		const mageOnly = {
			...draft,
			classes: { [keyOf(MOCK, 'classes', 'mage')]: 3, [keyOf(MOCK, 'classes', 'hero')]: 2 },
			equipment: { weapons: [], armor: null, shield: null },
		};
		const mageView = describeStep('equipment', mageOnly, 'create', null, MOCK);
		const mageSword = mageView.blocks.find((b) => b.path === 'equipment.weapons').items.find((item) => item.id === swordKey);
		expect(mageSword.canInc).toBe(false);
		expect(mageSword.reason).toMatch(/武艺/);
		expect(mageView.notes.some((n) => /近战 ♦ ✗/.test(n.text))).toBe(true);
	});

	it('双持 iron-knuckle ×2：create-plan 生成两个不同内嵌 ID 并同时装备到主副手', () => {
		const knuckleKey = keyOf(MOCK, 'weapons', 'iron-knuckle');
		const draft = normalizeCreateDraft({
			...validCreateDraft(MOCK),
			equipment: { weapons: [knuckleKey, knuckleKey], armor: null, shield: null },
		});
		const { actor } = buildCreatePlan(draft, 'create', {}, MOCK);
		const weapons = actor.items.filter((item) => item.type === 'weapon');
		expect(weapons).toHaveLength(2);
		expect(weapons[0]._id).toHaveLength(16);
		expect(weapons[1]._id).toHaveLength(16);
		expect(weapons[0]._id).not.toBe(weapons[1]._id);
		expect(new Set(actor.items.map((i) => i._id)).size).toBe(actor.items.length);
		expect(actor.system.equipped.mainHand).toBe(weapons[0]._id);
		expect(actor.system.equipped.offHand).toBe(weapons[1]._id);
		expect(actor.system.equipped.mainHand).not.toBe(actor.system.equipped.offHand);
		expect(actor.system.equipped.armor).toBeNull();
		expect(actor.system.bonds).toEqual([]);

		// With a shield also present, shield takes offHand over the second 1H weapon.
		const withShield = buildCreatePlan(
			normalizeCreateDraft({ ...draft, equipment: { ...draft.equipment, shield: keyOf(MOCK, 'shields', 'buckler') } }),
			'create',
			{},
			MOCK,
		).actor;
		const shieldItem = withShield.items.find((item) => item.type === 'shield');
		expect(withShield.system.equipped.offHand).toBe(shieldItem._id);
	});

	it.skipIf(!PACKS_AVAILABLE)('真实合集 iron-knuckle ×2：weapons allocate 与双持装备槽', async () => {
		const knuckleKey = keyOf(RELEASE, 'weapons', 'iron-knuckle');
		const knightClasses = {
			[keyOf(RELEASE, 'classes', 'weaponmaster')]: 3,
			[keyOf(RELEASE, 'classes', 'fury')]: 2,
		};
		const draft = {
			concept: { name: '双持拳手', identity: '拳师', theme: '野心', origin: '斗技场' },
			classes: knightClasses,
			attributes: { preset: 'standard', dex: 8, ins: 6, mig: 10, wlp: 8 },
			skills: {
				[keyOf(RELEASE, 'classes', 'weaponmaster')]: {
					[keyOf(RELEASE, 'skills', 'bladestorm')]: 1,
					[keyOf(RELEASE, 'skills', 'breach')]: 2,
				},
				[keyOf(RELEASE, 'classes', 'fury')]: {
					[keyOf(RELEASE, 'skills', 'frenzy')]: 1,
					[keyOf(RELEASE, 'skills', 'adrenaline')]: 1,
				},
			},
			equipment: { weapons: [knuckleKey, knuckleKey], armor: null, shield: null },
			startingRoll: 70,
		};
		const view = describeStep('equipment', draft, 'create', null, RELEASE);
		const weaponsBlock = view.blocks.find((b) => b.kind === 'allocate' && b.path === 'equipment.weapons');
		const knuckleItem = weaponsBlock.items.find((item) => item.id === knuckleKey);
		expect(knuckleItem.max).toBe(2);
		expect(knuckleItem.canInc).toBe(false); // already at value 2
		expect(knuckleItem.value).toBe(2);
		expect(knuckleItem.tags[0].label).toMatch(/150Z/);

		const issues = validateCreateDraft(normalizeCreateDraft(draft), RELEASE);
		expect(issueCounts(issues).errors).toEqual([]);

		const { actor } = buildCreatePlan(draft, 'create', {}, RELEASE);
		const knuckles = actor.items.filter((item) => normalizeFuid(item.system?.fuid) === 'iron-knuckle');
		expect(knuckles).toHaveLength(2);
		expect(knuckles[0]._id).not.toBe(knuckles[1]._id);
		expect(actor.system.equipped.mainHand).toBe(knuckles[0]._id);
		expect(actor.system.equipped.offHand).toBe(knuckles[1]._id);
	});
});

// ===========================================================================
// 9. Class sub-choices (arcanum, chimeristAttr, gadgets + magisphere) & skill bonuses
// ===========================================================================

describe('9. 职业子项校验、嵌套积木与 create-plan 内嵌', () => {
	it('Arcanist bind-and-summon：缺 arcanumKey 报错，set-arcanum 后消除，嵌套 arcanum 选择块正确', async () => {
		const warriorKey = keyOf(MOCK, 'classes', 'warrior');
		const bindKey = keyOf(MOCK, 'skills', 'bind-and-summon');
		const draft = {
			...validCreateDraft(MOCK),
			skills: {
				[warriorKey]: { [keyOf(MOCK, 'skills', 'slash')]: 2, [bindKey]: 1 },
				[keyOf(MOCK, 'classes', 'mage')]: { [keyOf(MOCK, 'skills', 'elemental-magic')]: 2 },
			},
		};
		const issues = validateCreateDraft(normalizeCreateDraft(draft), MOCK);
		expect(issues.some((i) => i.stepId === 'skills' && i.severity === 'error' && i.itemId === 'arcanumKey')).toBe(true);
		expect(issues.every((i) => ['classes', 'skills', 'attributes', 'equipment', 'concept'].includes(i.stepId))).toBe(true);

		const arcKey = MOCK.arcana[0].key;
		const actionPatch = await performAction(`set-arcanum:${arcKey}`, draft, 'create', 'skills', {}, MOCK);
		expect(actionPatch).toEqual({ arcanumKey: arcKey });

		const fixed = normalizeCreateDraft({ ...draft, ...actionPatch });
		expect(validateCreateDraft(fixed, MOCK).filter((i) => i.itemId === 'arcanumKey')).toEqual([]);

		const view = describeStep('skills', fixed, 'create', null, MOCK);
		const arcBlock = view.blocks.find((b) => b.path === 'arcanumKey');
		expect(arcBlock).toMatchObject({ kind: 'choice', variant: 'nested', selected: [arcKey] });
		expect(arcBlock.options).toHaveLength(MOCK.arcana.length);
		for (const opt of arcBlock.options) {
			expect(opt.icon).toBeTruthy();
			expect(opt.iconFallback).toBeTruthy();
			expect(Array.isArray(opt.tags)).toBe(true);
			expect(opt.tags.length).toBeGreaterThan(0);
		}
	});

	it('catalog 索引 arcana / gadgets 到独立数组和 byKey，排除 [Handout:]，兼容 featureType 与自定义包', async () => {
		const docs = [
			{ _id: 'a1', name: 'Arcanum of the Test', type: 'classFeature', img: '', system: { fuid: 'arc-test' } },
			{ _id: 'a2', name: 'Custom Binder Secret', type: 'classFeature', img: '', system: { featureType: 'projectfu.arcanum', fuid: 'custom-arc' } },
			{ _id: 'a3', name: '[Handout: Arcanum List]', type: 'classFeature', img: '', system: { featureType: 'projectfu.arcanum' } },
			{ _id: 'g1', name: 'Gadget - Alchemy', type: 'classFeature', img: '', system: { fuid: 'gadget-alchemy' } },
			{ _id: 'g2', name: 'Gadget - Infusion', type: 'classFeature', img: '', system: { fuid: 'gadget-infusion' } },
			{ _id: 'g3', name: 'Gadget - Magitech', type: 'classFeature', img: '', system: { fuid: 'gadget-magitech' } },
			{ _id: 'h1', name: 'Arcanum Handout', type: 'miscAbility', img: '', system: {} },
			{ _id: 'n1', name: 'Normal Skill', type: 'skill', img: '', system: { class: { value: 'tinkerer' }, level: { max: 5 } } },
		];
		const catalog = await loadWizardCatalog({
			compendium: {
				listPacksMeta: () => [{ id: 'custom.skills', label: 'Custom Skills', type: 'Item', sourceGroup: 'user' }],
				index: () => docs,
				getDocument: (_pack, id) => docs.find((d) => d._id === id),
			},
		});
		expect(catalog.arcana.map((entry) => entry.name).sort()).toEqual(['Arcanum of the Test', 'Custom Binder Secret'].sort());
		expect(catalog.gadgets.map((entry) => entry.name)).toEqual(['Gadget - Alchemy', 'Gadget - Infusion', 'Gadget - Magitech']);
		for (const entry of [...catalog.arcana, ...catalog.gadgets]) {
			expect(catalog.byKey.get(entry.key)).toBe(entry);
		}
		expect(catalog.arcana.some((entry) => entry.name.startsWith('[Handout'))).toBe(false);
	});

	it('Chimerist spell-mimic / ritual-chimerism：chimeristAttr 必须为 ins 或 mig，选择器二选一', async () => {
		const mageKey = keyOf(MOCK, 'classes', 'mage');
		const draft = {
			...validCreateDraft(MOCK),
			skills: {
				[keyOf(MOCK, 'classes', 'warrior')]: { [keyOf(MOCK, 'skills', 'slash')]: 3 },
				[mageKey]: { [keyOf(MOCK, 'skills', 'spell-mimic')]: 2 },
			},
			spells: [],
		};
		const invalidAttr = normalizeCreateDraft({ ...draft, chimeristAttr: 'wlp' });
		expect(validateCreateDraft(invalidAttr, MOCK).some((i) => i.stepId === 'skills' && i.severity === 'error' && i.itemId === 'chimeristAttr')).toBe(true);

		const patch = await performAction('set-chimerist-attr:ins', draft, 'create', 'skills', {}, MOCK);
		expect(patch).toEqual({ chimeristAttr: 'ins' });
		const valid = normalizeCreateDraft({ ...draft, ...patch });
		expect(validateCreateDraft(valid, MOCK).filter((i) => i.itemId === 'chimeristAttr')).toEqual([]);
		expect(await performAction('set-chimerist-attr:wlp', draft, 'create', 'skills', {}, MOCK)).toEqual({});

		const view = describeStep('skills', valid, 'create', null, MOCK);
		const attrBlock = view.blocks.find((b) => b.path === 'chimeristAttr');
		expect(attrBlock.variant).toBe('nested');
		expect(attrBlock.options.map((o) => o.label)).toEqual(['[INS + WLP]', '[MIG + WLP]']);
	});

	it('Tinkerer gadgets：点数总和等于 SL、每项 0..3、magitech>=3 需 3 个 magisphereSpells、积木与图标齐全', async () => {
		const rogueClsKey = keyOf(MOCK, 'classes', 'rogue2');
		const gadgetSkillKey = keyOf(MOCK, 'skills', 'gadgets');
		const base = {
			...validCreateDraft(MOCK),
			classes: { [rogueClsKey]: 3, [keyOf(MOCK, 'classes', 'warrior')]: 2 },
			skills: {
				[rogueClsKey]: { [gadgetSkillKey]: 3 },
				[keyOf(MOCK, 'classes', 'warrior')]: { [keyOf(MOCK, 'skills', 'slash')]: 2 },
			},
			spells: [],
			equipment: { weapons: [], armor: null, shield: null },
		};

		const wrongSum = normalizeCreateDraft({ ...base, gadgets: { alchemy: 1, infusion: 0, magitech: 0 } });
		expect(validateCreateDraft(wrongSum, MOCK).some((i) => i.stepId === 'skills' && i.itemId === 'gadgets')).toBe(true);

		const missingMagi = normalizeCreateDraft({
			...base,
			gadgets: { alchemy: 0, infusion: 0, magitech: 3 },
			magisphereSpells: [keyOf(MOCK, 'spells', 'fire')],
		});
		expect(validateCreateDraft(missingMagi, MOCK).some((i) => i.stepId === 'skills' && i.itemId === 'magisphereSpells')).toBe(true);

		const fullMagi = normalizeCreateDraft({
			...base,
			gadgets: { alchemy: 0, infusion: 0, magitech: 3 },
			magisphereSpells: [keyOf(MOCK, 'spells', 'fire'), keyOf(MOCK, 'spells', 'ice'), keyOf(MOCK, 'spells', 'wind')],
		});
		expect(validateCreateDraft(fullMagi, MOCK).filter((i) => i.severity === 'error')).toEqual([]);

		const view = describeStep('skills', fullMagi, 'create', null, MOCK);
		const gadgetBlock = view.blocks.find((b) => b.path === 'gadgets');
		expect(gadgetBlock.kind).toBe('allocate');
		expect(gadgetBlock.variant).toBe('nested');
		expect(gadgetBlock.budget.mode).toBe('slots');
		expect(gadgetBlock.budget.text).toBe('已投入 3 / 3 点');
		expect(gadgetBlock.items.map((i) => i.id)).toEqual(['alchemy', 'infusion', 'magitech']);
		expect(gadgetBlock.items.every((i) => i.max === 3 && i.cost === 1 && i.icon)).toBe(true);

		const magiBlock = view.blocks.find((b) => b.path === 'magisphereSpells');
		expect(magiBlock).toMatchObject({ kind: 'choice', multiple: true, max: 3, variant: 'nested spells' });
		expect(magiBlock.options.length).toBeGreaterThanOrEqual(3);
		expect(magiBlock.options.every((o) => o.icon && Array.isArray(o.tags))).toBe(true);

		const lowView = describeStep('skills', { ...fullMagi, gadgets: { alchemy: 2, infusion: 1, magitech: 0 } }, 'create', null, MOCK);
		expect(lowView.blocks.some((b) => b.path === 'magisphereSpells')).toBe(false);

		const patched = applyPatch(fullMagi, { gadgets: { alchemy: 2 } });
		expect(patched.gadgets.alchemy).toBe(2);
		expect(patched.gadgets.magitech).toBe(3);
	});

	it('Skill step：职业技能 tags 与法术标签齐全；Faithful Companion 产出 Lv.5 构建提示 note', () => {
		const draft = validCreateDraft(MOCK);
		const rogueKey = keyOf(MOCK, 'classes', 'rogue2');
		const withCompanion = {
			...draft,
			classes: { [rogueKey]: 3, [keyOf(MOCK, 'classes', 'mage')]: 2 },
			skills: {
				[rogueKey]: { [keyOf(MOCK, 'skills', 'stealth')]: 2, [keyOf(MOCK, 'skills', 'faithful-companion')]: 1 },
				[keyOf(MOCK, 'classes', 'mage')]: { [keyOf(MOCK, 'skills', 'elemental-magic')]: 2 },
			},
			spells: [keyOf(MOCK, 'spells', 'fire'), keyOf(MOCK, 'spells', 'ice')],
		};
		const view = describeStep('skills', withCompanion, 'create', null, MOCK);
		const rogueSkillBlock = view.blocks.find((b) => b.path === `skills.${rogueKey}`);
		expect(rogueSkillBlock.budget.mode).toBe('slots');
		expect(rogueSkillBlock.budget.text).toMatch(/^已分配 \d+ \/ 3 点$/);
		expect(rogueSkillBlock.items.every((item) => item.icon && item.tags.some((t) => t === '★5'))).toBe(true);

		const spellBlock = view.blocks.find((b) => b.path === 'spells' && b.variant === 'nested spells');
		expect(spellBlock.multiple).toBe(true);
		expect(spellBlock.max).toBe(2);
		expect(spellBlock.options[0].tags).toEqual(expect.arrayContaining(['MP 10', '单体', '瞬间', '⚡攻']));
		expect(spellBlock.options[0].icon).toBeTruthy();

		expect(view.notes.some((n) => n.tone === 'info' && /Lv\.5|5 级/.test(n.text) && /Faithful Companion|伙伴/.test(n.text))).toBe(true);
	});

	it.skipIf(!PACKS_AVAILABLE)('真实合集：9 个 Arcanum、3 个 Gadget 轨道官方像素图标、魔球法术池与完整 create-plan 内嵌', () => {
		expect(RELEASE.arcana).toHaveLength(9);
		expect(RELEASE.gadgets).toHaveLength(3);

		const arcanistKey = keyOf(RELEASE, 'classes', 'arcanist');
		const tinkererKey = keyOf(RELEASE, 'classes', 'tinkerer');
		const bindKey = keyOf(RELEASE, 'skills', 'bind-and-summon');
		const regenKey = keyOf(RELEASE, 'skills', 'arcane-regeneration');
		const gadgetsKey = keyOf(RELEASE, 'skills', 'gadgets');
		const towerArc = findEntryByFuid(RELEASE.arcana, 'arcanum-of-the-tower');
		const magiFuidList = ['elemental-shroud', 'flare', 'heal'];
		const magiKeys = magiFuidList.map((fuid) => keyOf(RELEASE, 'spells', fuid));

		const rawDraft = {
			concept: { name: '魔导召唤师', identity: '研究员', theme: '希望', origin: '学院', pronouns: '她' },
			classes: { [arcanistKey]: 2, [tinkererKey]: 3 },
			attributes: { preset: 'standard', dex: 8, ins: 10, mig: 6, wlp: 8 },
			skills: {
				[arcanistKey]: { [bindKey]: 1, [regenKey]: 1 },
				[tinkererKey]: { [gadgetsKey]: 3 },
			},
			spells: [],
			arcanumKey: towerArc.key,
			gadgets: { alchemy: 0, infusion: 0, magitech: 3 },
			magisphereSpells: magiKeys,
			equipment: { weapons: [], armor: keyOf(RELEASE, 'armors', 'sage-robe'), shield: null },
			startingRoll: 90,
		};
		const draft = normalizeCreateDraft(rawDraft);
		const validation = validateCreateDraft(draft, RELEASE);
		expect(issueCounts(validation).errors).toEqual([]);

		const view = describeStep('skills', draft, 'create', null, RELEASE);
		const arcBlock = view.blocks.find((b) => b.path === 'arcanumKey');
		expect(arcBlock.options).toHaveLength(9);
		expect(arcBlock.options.every((o) => o.icon && o.iconFallback && o.tags.length >= 1)).toBe(true);

		const gadgetBlock = view.blocks.find((b) => b.path === 'gadgets');
		expect(gadgetBlock.items.map((i) => i.icon)).toEqual(
			expect.arrayContaining([
				expect.stringContaining('alchemy'),
				expect.stringContaining('infusion'),
				expect.stringContaining('magitech'),
			]),
		);

		const plan = buildCreatePlan(draft, 'create', {}, RELEASE);
		const items = plan.actor.items;
		expect(items.some((item) => normalizeFuid(item.system?.fuid) === 'arcanum-of-the-tower' && item.type === 'classFeature')).toBe(true);

		const magitechFeature = items.find((item) => normalizeFuid(item.system?.fuid) === 'gadget-magitech');
		expect(magitechFeature).toBeTruthy();
		expect(magitechFeature.type).toBe('classFeature');
		expect(magitechFeature.system.level.value).toBe(3);
		expect(magitechFeature.system.gadget).toMatchObject({ track: 'magitech', tier: 3 });

		const embeddedSpellFuids = items.filter((item) => item.type === 'spell').map((item) => normalizeFuid(item.system?.fuid));
		for (const fuid of magiFuidList) expect(embeddedSpellFuids).toContain(fuid);
		expect(plan.actor.system.bonds).toEqual([]);

		const preview = buildPreviewDoc(draft, 'create', null, RELEASE);
		expect(preview.arcana).toEqual({ name: expect.stringContaining(towerArc.name), icon: expect.any(String) });
		expect(preview.gadgets).toEqual({ alchemy: 0, infusion: 0, magitech: 3 });
		expect(preview.magisphereSpells).toHaveLength(3);
		expect(preview.magisphereSpells.every((s) => s.name && s.icon)).toBe(true);
	});

	it('Chimerist create-plan 应用 chimeristAttr 到内嵌法术且保留原有字段', () => {
		const chimeristCls = {
			...MOCK.classes.find((c) => c.fuid === 'mage'),
			key: 'system:c-chimerist-test',
			fuid: 'chimerist',
			name: 'Chimerist',
		};
		const spellEntry = {
			...MOCK.spells[0],
			doc: {
				name: MOCK.spells[0].name,
				type: 'spell',
				system: JSON.parse(JSON.stringify(MOCK.spells[0].system)),
			},
		};
		const catalog = {
			...MOCK,
			classes: [...MOCK.classes, chimeristCls],
			spells: [...MOCK.spells, spellEntry],
			byKey: new Map([...MOCK.byKey, [chimeristCls.key, chimeristCls], [spellEntry.key, spellEntry]]),
		};
		const draft = normalizeCreateDraft({
			...validCreateDraft(MOCK),
			classes: { [chimeristCls.key]: 2, [keyOf(MOCK, 'classes', 'warrior')]: 3 },
			skills: {
				[chimeristCls.key]: { [keyOf(MOCK, 'skills', 'spell-mimic')]: 2 },
				[keyOf(MOCK, 'classes', 'warrior')]: { [keyOf(MOCK, 'skills', 'slash')]: 3 },
			},
			spells: [spellEntry.key],
			chimeristAttr: 'mig',
			bonds: [{ name: '旧羁绊', admInf: 'admiration' }],
		});
		const { actor } = buildCreatePlan(draft, 'create', {}, catalog);
		const spellItem = actor.items.find((item) => item.type === 'spell');
		expect(spellItem).toBeTruthy();
		expect(spellItem.system.attributes.primary.value).toBe('mig');
		expect(spellItem.system.attributes.secondary.value).toBe('wlp');
		expect(spellItem.system.rollInfo.attributes.primary.value).toBe('mig');
		expect(spellItem.system.fuid).toBe(spellEntry.fuid);
		expect(spellItem.system.cost).toEqual(spellEntry.system.cost);
		expect(actor.system.bonds).toEqual([]);
	});

	it('computeDerivedStats：Fortress HP / Focused MP / Dodge DEF（无甲或轻甲且无盾时生效）', () => {
		const warriorKey = keyOf(MOCK, 'classes', 'warrior');
		const mageKey = keyOf(MOCK, 'classes', 'mage');
		const baseDraft = normalizeCreateDraft(validCreateDraft(MOCK));
		const baseline = computeDerivedStats(baseDraft, MOCK);
		expect(baseline.skillBonuses).toEqual({ hp: 0, mp: 0, def: 0 });

		const withFortress = computeDerivedStats(
			normalizeCreateDraft({
				...validCreateDraft(MOCK),
				skills: { ...baseDraft.skills, [warriorKey]: { ...baseDraft.skills[warriorKey], [keyOf(MOCK, 'skills', 'fortress')]: 2 } },
			}),
			MOCK,
		);
		expect(withFortress.skillBonuses.hp).toBe(6);
		expect(withFortress.hpMax).toBe(baseline.hpMax + 6);
		expect(withFortress.crisis).toBe(Math.floor(withFortress.hpMax / 2));

		const withFocused = computeDerivedStats(
			normalizeCreateDraft({
				...validCreateDraft(MOCK),
				skills: { ...baseDraft.skills, [mageKey]: { ...baseDraft.skills[mageKey], [keyOf(MOCK, 'skills', 'focused')]: 3 } },
			}),
			MOCK,
		);
		expect(withFocused.skillBonuses.mp).toBe(9);
		expect(withFocused.mpMax).toBe(baseline.mpMax + 9);

		const dodgeSkillMap = {
			...baseDraft.skills,
			[warriorKey]: { ...baseDraft.skills[warriorKey], [keyOf(MOCK, 'skills', 'dodge')]: 2 },
		};
		const noArmorNoShield = computeDerivedStats(
			normalizeCreateDraft({ ...validCreateDraft(MOCK), skills: dodgeSkillMap, equipment: { weapons: [], armor: null, shield: null } }),
			MOCK,
		);
		expect(noArmorNoShield.skillBonuses.def).toBe(2);
		expect(noArmorNoShield.def).toBe(8 + 2);

		const lightArmor = computeDerivedStats(
			normalizeCreateDraft({
				...validCreateDraft(MOCK),
				skills: dodgeSkillMap,
				equipment: { weapons: [], armor: keyOf(MOCK, 'armors', 'leather'), shield: null },
			}),
			MOCK,
		);
		expect(lightArmor.skillBonuses.def).toBe(2);
		expect(lightArmor.def).toBe(8 + 1 + 2);

		const withShield = computeDerivedStats(
			normalizeCreateDraft({
				...validCreateDraft(MOCK),
				skills: dodgeSkillMap,
				equipment: { weapons: [], armor: keyOf(MOCK, 'armors', 'leather'), shield: keyOf(MOCK, 'shields', 'buckler') },
			}),
			MOCK,
		);
		expect(withShield.skillBonuses.def).toBe(0);

		const martialArmor = computeDerivedStats(
			normalizeCreateDraft({
				...validCreateDraft(MOCK),
				skills: dodgeSkillMap,
				equipment: { weapons: [], armor: keyOf(MOCK, 'armors', 'plate'), shield: null },
			}),
			MOCK,
		);
		expect(martialArmor.skillBonuses.def).toBe(0);
	});
});

// ===========================================================================
// 10. Heroic skill prerequisites
// ===========================================================================

describe('10. checkHeroicPrerequisites 与里程碑校验', () => {
	const targetClass = { effective: { fuid: 'rogue', name: 'Rogue' }, nextClassLevel: 5 };

	it('五个核心通用英雄技能（无持有）始终 eligible 且 badge 为 通用', () => {
		for (const fuid of ['ambidextrous', 'extra-hp', 'extra-mp', 'extra-ip', 'extra-spells']) {
			const entry = mockHeroic({ id: `u-${fuid}`, fuid, name: fuid });
			const result = checkHeroicPrerequisites(entry, { classes: [], skills: [] }, targetClass);
			expect(result).toEqual({ eligible: true, reason: '', badge: '通用' });
		}
	});

	it('职业精通要求：cls.level >= 10 或目标职业 nextClassLevel >= 10 计入 masteredFuids，中文 reason', () => {
		const entry = mockHeroic({ id: 'h-el', fuid: 'test-el-heroic', name: 'Elemental Heroic', requirements: '<p>Requires <strong>Elementalist</strong> mastery</p>' });

		const unmastered = checkHeroicPrerequisites(entry, { classes: [{ fuid: 'elementalist', level: 9 }], skills: [] }, targetClass);
		expect(unmastered.eligible).toBe(false);
		expect(unmastered.reason).toBe('需精通 元素师');
		expect(unmastered.badge).toContain('精通专属');

		const mastered = checkHeroicPrerequisites(entry, { classes: [{ fuid: 'elementalist', level: 10 }], skills: [] }, targetClass);
		expect(mastered.eligible).toBe(true);
		expect(mastered.reason).toBe('');

		// Target class hitting level 10 also counts.
		const viaTarget = checkHeroicPrerequisites(
			entry,
			{ classes: [], skills: [] },
			{ effective: { fuid: 'elementalist' }, nextClassLevel: 10 },
		);
		expect(viaTarget.eligible).toBe(true);

		// "or" lists: mastering any one listed class satisfies.
		const orList = mockHeroic({
			id: 'h-or',
			fuid: 'or-list-heroic',
			name: 'List Heroic',
			requirements: 'Elementalist, Entropist, Spiritist, or Chimerist',
		});
		expect(checkHeroicPrerequisites(orList, { classes: [{ fuid: 'spiritist', level: 10 }] }, targetClass).eligible).toBe(true);
		const noneMatched = checkHeroicPrerequisites(orList, { classes: [{ fuid: 'guardian', level: 10 }] }, targetClass);
		expect(noneMatched.eligible).toBe(false);
		expect(noneMatched.reason).toContain('需精通');
		expect(noneMatched.reason).toContain('元素师');
	});

	it('技能前置：heroic-companion / perfect-aim / pillage 需对应技能与职业精通', () => {
		const companion = mockHeroic({
			id: 'h-comp',
			fuid: 'heroic-companion',
			name: 'Heroic Companion',
			classValue: 'wayfarer',
			description: '<p><strong>Requirements:</strong> you must have mastered Wayfarer and acquired Faithful Companion.</p>',
		});
		const missingSkill = checkHeroicPrerequisites(companion, { classes: [{ fuid: 'wayfarer', level: 10 }], skills: [] }, targetClass);
		expect(missingSkill.eligible).toBe(false);
		expect(missingSkill.reason).toContain('Faithful Companion');

		const missingClass = checkHeroicPrerequisites(
			companion,
			{ classes: [{ fuid: 'wayfarer', level: 5 }], skills: [{ fuid: 'faithful-companion', name: 'Faithful Companion' }] },
			targetClass,
		);
		expect(missingClass.eligible).toBe(false);
		expect(missingClass.reason).toContain('需精通');

		const ready = checkHeroicPrerequisites(
			companion,
			{ classes: [{ fuid: 'wayfarer', level: 10 }], skills: [{ fuid: 'faithful-companion', name: 'Faithful Companion' }] },
			targetClass,
		);
		expect(ready.eligible).toBe(true);

		const perfectAim = mockHeroic({ id: 'h-aim', fuid: 'perfect-aim', name: 'Perfect Aim', classValue: 'sharpshooter' });
		expect(
			checkHeroicPrerequisites(
				perfectAim,
				{ classes: [{ fuid: 'sharpshooter', level: 10 }], skills: [] },
				targetClass,
			),
		).toMatchObject({ eligible: false, reason: '需先习得 Warning Shot' });
		expect(
			checkHeroicPrerequisites(
				perfectAim,
				{ classes: [{ fuid: 'sharpshooter', level: 10 }], skills: [{ fuid: 'warning-shot', name: 'Warning Shot' }] },
				targetClass,
			).eligible,
		).toBe(true);

		const pillage = mockHeroic({ id: 'h-pil', fuid: 'pillage', name: 'Pillage', classValue: 'rogue' });
		expect(checkHeroicPrerequisites(pillage, { classes: [{ fuid: 'rogue', level: 10 }], skills: [{ fuid: 'soul-steal' }] }, targetClass).eligible).toBe(true);
		expect(checkHeroicPrerequisites(pillage, { classes: [{ fuid: 'rogue', level: 10 }], skills: [] }, targetClass).eligible).toBe(false);
	});

	it.skipIf(!PACKS_AVAILABLE)('真实合集 heroic-companion / perfect-aim 使用 extractActorAdvanceContext 校验通过', () => {
		const hcEntry = findEntryByFuid(RELEASE.heroics, 'heroic-companion');
		const paEntry = findEntryByFuid(RELEASE.heroics, 'perfect-aim');

		const companionActor = mockActor({
			level: 20,
			classes: [{ id: 'cw', name: 'Wayfarer', fuid: 'wayfarer', level: 10 }],
			skills: [{ id: 'sw', name: 'Faithful Companion', fuid: 'faithful-companion', classValue: 'wayfarer', level: 2 }],
		});
		expect(checkHeroicPrerequisites(hcEntry, extractActorAdvanceContext(companionActor), targetClass).eligible).toBe(true);

		const aimActor = mockActor({
			level: 20,
			classes: [{ id: 'cs', name: 'Sharpshooter', fuid: 'sharpshooter', level: 10 }],
			skills: [{ id: 'ss', name: 'Warning Shot', fuid: 'warning-shot', classValue: 'sharpshooter', level: 2 }],
		});
		expect(checkHeroicPrerequisites(paEntry, extractActorAdvanceContext(aimActor), targetClass).eligible).toBe(true);
	});

	it('alreadyOwned 去重（chimeric-mastery 可习得 2 次），validateAdvanceDraft 对不合格英雄技能报 advance-milestone', () => {
		const extraHp = mockHeroic({ id: 'u-extra-hp', fuid: 'extra-hp', name: 'Extra HP' });
		expect(checkHeroicPrerequisites(extraHp, { classes: [], heroics: [{ fuid: 'extra-hp', name: 'Extra HP' }] }, targetClass).eligible).toBe(false);

		const cm = mockHeroic({ id: 'h-cm', fuid: 'chimeric-mastery', name: 'Chimeric Mastery', classValue: 'chimerist' });
		const cmCtx1 = { classes: [{ fuid: 'chimerist', level: 10 }], heroics: [{ fuid: 'chimeric-mastery' }] };
		expect(checkHeroicPrerequisites(cm, cmCtx1, targetClass).eligible).toBe(true);
		const cmCtx2 = { classes: [{ fuid: 'chimerist', level: 10 }], heroics: [{ fuid: 'chimeric-mastery' }, { fuid: 'chimeric-mastery' }] };
		expect(checkHeroicPrerequisites(cm, cmCtx2, targetClass).eligible).toBe(false);

		// validateAdvanceDraft integration with a locally extended catalog.
		const ineligibleHeroic = mockHeroic({ id: 'h-locked', fuid: 'pillage', name: 'Pillage', classValue: 'rogue' });
		const localCatalog = {
			...MOCK,
			heroics: [...MOCK.heroics, ineligibleHeroic],
			byKey: new Map([...MOCK.byKey, [ineligibleHeroic.key, ineligibleHeroic]]),
		};
		const actor = mockActor({
			level: 9,
			classes: [{ id: 'cls-warrior', name: 'Warrior', fuid: 'warrior', level: 9 }],
			skills: [{ id: 'sk-slash', name: '斩击', fuid: 'slash', classValue: 'warrior', level: 2, max: 5 }],
		});
		const draft = { targetClassId: 'cls-warrior', targetSkillId: 'sk-slash', skillMode: 'existing', heroicSkillKey: ineligibleHeroic.key };
		const errors = issueCounts(validateAdvanceDraft(draft, actor, localCatalog)).errors;
		expect(errors.some((i) => i.stepId === 'advance-milestone' && /需精通|需先习得/.test(i.message))).toBe(true);

		const withUniversal = { ...draft, heroicSkillKey: keyOf(MOCK, 'heroics', 'heroic-blade') };
		expect(issueCounts(validateAdvanceDraft(withUniversal, actor, localCatalog)).errors.filter((i) => i.stepId === 'advance-milestone')).toEqual([]);

		// describeStep('advance-milestone') annotates options via checkHeroicPrerequisites.
		const view = describeStep('advance-milestone', draft, 'advance', actor, localCatalog);
		const heroicBlock = view.blocks.find((b) => b.path === 'heroicSkillKey');
		const lockedOpt = heroicBlock.options.find((o) => o.id === ineligibleHeroic.key);
		expect(lockedOpt.disabled).toBe(true);
		expect(lockedOpt.reason).toMatch(/需精通|需先习得/);
		expect(lockedOpt.tags).toEqual([{ label: expect.stringContaining('精通'), tone: 'danger' }]);
		expect(lockedOpt.icon).toBeTruthy();
		const universalOpt = heroicBlock.options.find((o) => o.id === keyOf(MOCK, 'heroics', 'heroic-blade'));
		expect(universalOpt.tags).toEqual([{ label: '通用', tone: 'mastery' }]);
	});

	it('真实合集里程碑步骤视图：技能/职业前置混合标注与 20 级属性升阶卡', () => {
		if (!PACKS_AVAILABLE) return;
		const actor = mockActor({
			level: 19,
			classes: [{ id: 'cls-w', name: 'Wayfarer', fuid: 'wayfarer', level: 9 }],
			skills: [{ id: 'sk-w', name: 'Resourceful', fuid: 'resourceful', classValue: 'wayfarer', level: 1, max: 4 }],
		});
		const view = describeStep('advance-milestone', { targetClassId: 'cls-w', targetSkillId: 'sk-w' }, 'advance', actor, RELEASE);
		const heroicBlock = view.blocks.find((b) => b.path === 'heroicSkillKey');
		expect(heroicBlock.options.length).toBe(RELEASE.heroics.length);
		expect(heroicBlock.options.every((o) => o.icon && o.tags.length === 1 && ['mastery', 'danger'].includes(o.tags[0].tone))).toBe(true);
		const companionOpt = heroicBlock.options.find((o) => RELEASE.byKey.get(o.id)?.fuid === 'heroic-companion');
		expect(companionOpt.disabled).toBe(true);
		expect(companionOpt.reason).toBeTruthy();

		const attrBlock = view.blocks.find((b) => b.path === 'attributeKey');
		expect(attrBlock.variant).toBe('milestones');
		const tagFor = (key) => attrBlock.options.find((o) => o.id === key).tags[0];
		expect(tagFor('dex')).toBe('轻甲物防 +2');
		expect(tagFor('ins')).toBe('魔防 +2');
		expect(tagFor('mig')).toBe('最大HP +10');
		expect(tagFor('wlp')).toBe('最大MP +10');
		expect(attrBlock.options.every((o) => o.icon.endsWith(`/${o.id}.png`))).toBe(true);
	});
});

// ===========================================================================
// 11. Advance identity / theme, sub-choices, and advance preview
// ===========================================================================

describe('11. advance identity / theme 与进阶子项', () => {
	function validAdvActorAndBase() {
		const actor = mockActor({
			name: '进阶者',
			level: 5,
			exp: 30,
			classes: [{ id: 'cls-rogue2', name: '游荡者', fuid: 'rogue2', level: 3 }],
			skills: [{ id: 'sk-gadgets', name: 'Gadgets', fuid: 'gadgets', classValue: 'rogue2', level: 2, max: 5 }],
		});
		actor.system.resources.identity = { name: '旧身份' };
		actor.system.resources.theme = { name: '旧主题' };
		const draft = { targetClassId: 'cls-rogue2', targetSkillId: 'sk-gadgets', skillMode: 'existing', spendExp: true };
		return { actor, draft };
	}

	it('normalizeAdvanceDraft 新增可选字段默认与枚举规范化', () => {
		const def = normalizeAdvanceDraft({}, null);
		expect(def.identity).toBe('');
		expect(def.theme).toBe('');
		expect(def.chimeristAttr).toBe('');
		expect(def.gadgetTrack).toBe('');
		expect(def.magisphereSpells).toEqual([]);
		const norm = normalizeAdvanceDraft({ chimeristAttr: 'MIG', gadgetTrack: 'Alchemy', magisphereSpells: ['x', 'x', 'y'] }, null);
		expect(norm.chimeristAttr).toBe('mig');
		expect(norm.gadgetTrack).toBe('alchemy');
		expect(norm.magisphereSpells).toEqual(['x', 'y']);
	});

	it('buildUpdatePlan：identity / theme 非空且变化时只写入 system.resources.{identity,theme}.name，空或相同不写', () => {
		const { actor, draft } = validAdvActorAndBase();
		const changed = buildUpdatePlan({ ...draft, identity: '新的身份', theme: '希望' }, 'advance', actor, {}, MOCK);
		expect(changed.actor.system.resources.identity.name).toBe('新的身份');
		expect(changed.actor.system.resources.theme.name).toBe('希望');
		expect('system.traits.identity.value' in changed.actor).toBe(false);
		expect('system.traits.theme.value' in changed.actor).toBe(false);

		const untouched = buildUpdatePlan(draft, 'advance', actor, {}, MOCK);
		expect('system.traits.identity.value' in untouched.actor).toBe(false);
		expect('system.traits.theme.value' in untouched.actor).toBe(false);
		expect('identity' in untouched.actor.system.resources).toBe(false);
		expect('theme' in untouched.actor.system.resources).toBe(false);

		const same = buildUpdatePlan({ ...draft, identity: '旧身份', theme: '旧主题' }, 'advance', actor, {}, MOCK);
		expect('system.traits.identity.value' in same.actor).toBe(false);
		expect('system.traits.theme.value' in same.actor).toBe(false);
		expect('identity' in same.actor.system.resources).toBe(false);
		expect('theme' in same.actor.system.resources).toBe(false);

		// Reads the current identity from `resources.identity.name` first.
		const resourceActor = mockActor({ level: 5, classes: [{ id: 'cls-rogue2', name: '游荡者', fuid: 'rogue2', level: 3 }] });
		resourceActor.system.resources.identity = { name: '资源身份' };
		resourceActor.system.resources.theme = { name: '资源主题' };
		const sameResource = buildUpdatePlan(
			{ ...draft, targetSkillId: '', skillMode: 'new', newSkillKey: keyOf(MOCK, 'skills', 'stealth'), identity: '资源身份', theme: '资源主题' },
			'advance',
			resourceActor,
			{},
			MOCK,
		);
		expect('system.traits.identity.value' in sameResource.actor).toBe(false);
		expect('system.traits.theme.value' in sameResource.actor).toBe(false);
		expect('identity' in sameResource.actor.system.resources).toBe(false);
		expect('theme' in sameResource.actor.system.resources).toBe(false);

		// Falls back to the legacy `system.traits.<key>.value` only when `resources.<key>.name` is absent.
		const traitActor = mockActor({ level: 5, classes: [{ id: 'cls-rogue2', name: '游荡者', fuid: 'rogue2', level: 3 }] });
		traitActor.system.traits = { identity: { value: '特质身份' } };
		const sameTrait = buildUpdatePlan({ ...draft, targetSkillId: '', skillMode: 'new', newSkillKey: keyOf(MOCK, 'skills', 'stealth'), identity: '特质身份' }, 'advance', traitActor, {}, MOCK);
		expect('system.traits.identity.value' in sameTrait.actor).toBe(false);
		expect('identity' in sameTrait.actor.system.resources).toBe(false);
	});

	it('buildUpdatePlan：嵌入 magisphereSpells 与所选 gadget 分支 classFeature', () => {
		const { actor, draft } = validAdvActorAndBase();
		const plan = buildUpdatePlan(
			{
				...draft,
				gadgetTrack: 'magitech',
				magisphereSpells: [keyOf(MOCK, 'spells', 'fire'), keyOf(MOCK, 'spells', 'ice')],
			},
			'advance',
			actor,
			{},
			MOCK,
		);
		const names = plan.actor.items.map((item) => item.name);
		expect(names).toContain('Gadget - Magitech');
		expect(names).toContain('火球');
		expect(names).toContain('冰箭');
	});

	it('validateAdvanceDraft 与 advance 视图：gadgetTrack / chimeristAttr / magisphereSpells 子项校验与动作', async () => {
		const { actor, draft } = validAdvActorAndBase();
		const missingTrack = validateAdvanceDraft(draft, actor, MOCK);
		expect(missingTrack.some((i) => i.stepId === 'advance-skill' && i.itemId === 'gadgetTrack')).toBe(true);

		const withTrack = { ...draft, gadgetTrack: 'magitech' };
		expect(validateAdvanceDraft(withTrack, actor, MOCK).some((i) => i.itemId === 'gadgetTrack')).toBe(false);
		// Raising from SL 2 to SL 3 -> magitech SL >= 3 requires 3 magisphereSpells.
		const missingMagi = validateAdvanceDraft(withTrack, actor, MOCK);
		expect(missingMagi.some((i) => i.stepId === 'advance-skill' && i.itemId === 'magisphereSpells')).toBe(true);
		const complete = { ...withTrack, magisphereSpells: [keyOf(MOCK, 'spells', 'fire'), keyOf(MOCK, 'spells', 'ice'), keyOf(MOCK, 'spells', 'wind')] };
		expect(validateAdvanceDraft(complete, actor, MOCK).filter((i) => i.stepId === 'advance-skill' && i.severity === 'error')).toEqual([]);

		expect(await performAction('adv-gadget-track:magitech', draft, 'advance', 'advance-skill', { actor }, MOCK)).toEqual({ gadgetTrack: 'magitech' });
		expect(await performAction('adv-gadget-track:alchemy', complete, 'advance', 'advance-skill', { actor }, MOCK)).toEqual({
			gadgetTrack: 'alchemy',
			magisphereSpells: [],
		});
		expect(await performAction('adv-chimerist-attr:mig', {}, 'advance', 'advance-skill', { actor }, MOCK)).toEqual({ chimeristAttr: 'mig' });
		expect(await performAction('adv-theme:justice', {}, 'advance', 'advance-skill', { actor }, MOCK)).toEqual({ theme: '正义' });

		const view = describeStep('advance-skill', complete, 'advance', actor, MOCK);
		expect(view.blocks.some((b) => b.path === 'gadgetTrack' && b.kind === 'choice')).toBe(true);
		expect(view.blocks.some((b) => b.path === 'magisphereSpells' && b.multiple === true && b.max === 3)).toBe(true);
		expect(view.blocks.some((b) => b.path === 'identity' && b.kind === 'text')).toBe(true);
		expect(view.blocks.some((b) => b.path === 'theme' && b.kind === 'choice' && b.collapsible)).toBe(true);
		expect(view.blocks.some((b) => b.path === 'theme' && b.kind === 'text')).toBe(true);

		const skillBlock = view.blocks.find((b) => b.path === 'targetSkillId');
		const gadgetOpt = skillBlock.options.find((o) => o.label.includes('Gadgets'));
		expect(gadgetOpt.icon).toBeTruthy();
		expect(gadgetOpt.tags.some((t) => /SL 2\/5 → 3/.test(t))).toBe(true);

		const applyIdentityTheme = applyPatch(draft, { identity: '新称号', theme: '责任' }, 'advance', actor);
		expect(applyIdentityTheme.identity).toBe('新称号');
		expect(applyIdentityTheme.theme).toBe('责任');
	});

	it('advance 视图：职业步 icon/tags，advance-skill 法术 icon/tags，buildPreviewDoc advance 扩展字段', async () => {
		const actor = mockActor({
			level: 5,
			classes: [
				{ id: 'cls-w', name: '战士', fuid: 'warrior', level: 3 },
				{ id: 'cls-m', name: '法师', fuid: 'mage', level: 2 },
			],
			skills: [{ id: 'sk-el', name: '元素魔法', fuid: 'elemental-magic', classValue: 'mage', level: 1, max: 10 }],
		});
		const classView = describeStep('advance-class', { targetClassId: 'cls-w' }, 'advance', actor, MOCK);
		const existingClassOpt = classView.blocks.find((b) => b.path === 'targetClassId').options[0];
		expect(existingClassOpt.icon).toBeTruthy();
		expect(existingClassOpt.iconFallback).toBeTruthy();
		expect(existingClassOpt.tags).toContain('Lv 3 → 4');
		const newClassOpt = classView.blocks.find((b) => b.path === 'newClassKey').options[0];
		expect(newClassOpt.icon).toBeTruthy();
		expect(Array.isArray(newClassOpt.tags)).toBe(true);

		const skillDraft = { targetClassId: 'cls-m', skillMode: 'new', newSkillKey: keyOf(MOCK, 'skills', 'elemental-magic'), newSpellKey: keyOf(MOCK, 'spells', 'ice'), identity: '新身份', theme: '希望' };
		const skillView = describeStep('advance-skill', skillDraft, 'advance', actor, MOCK);
		const spellBlock = skillView.blocks.find((b) => b.path === 'newSpellKey');
		expect(spellBlock.options.every((o) => o.icon && o.tags.length > 0)).toBe(true);

		const prev = buildPreviewDoc(skillDraft, 'advance', actor, MOCK);
		expect(prev.portraitIcon).toBeTruthy();
		expect(typeof prev.defBefore).toBe('number');
		expect(typeof prev.defAfter).toBe('number');
		expect(typeof prev.mdefBefore).toBe('number');
		expect(typeof prev.mdefAfter).toBe('number');
		expect(Array.isArray(prev.gains)).toBe(true);
		expect(prev.gains.length).toBeGreaterThan(0);
		expect(prev.identityChange).toMatchObject({ after: '新身份' });
		expect(prev.themeChange).toMatchObject({ after: '希望' });
		expect(prev.targetClass.icon).toBeTruthy();
		expect(prev.targetSkill.icon).toBeTruthy();
		expect(prev.newSpell.icon).toBeTruthy();

		// Heroic icon on advance preview.
		const hPrev = buildPreviewDoc({ ...skillDraft, heroicSkillKey: keyOf(MOCK, 'heroics', 'heroic-blade') }, 'advance', actor, MOCK);
		expect(hPrev.heroicSkill.icon).toBeTruthy();
	});

	it('buildPreviewDoc advance：预览读取 HP/MP 最大值并计入 Fortress / Focused / Extra HP / Extra MP 增益', () => {
		const actor = mockActor({
			level: 19,
			exp: 50,
			classes: [{ id: 'cls-guardian', name: '守护者', fuid: 'guardian', level: 10 }],
			skills: [{ id: 'sk-fortress', name: 'Fortress', fuid: 'fortress', classValue: 'guardian', level: 1, max: 5 }],
		});
		actor.system.resources.hp = { value: 64, max: 67 };
		actor.system.resources.mp = { value: 59, max: 59 };

		// Fortress SL 1 -> 2 (+3 max HP) + mig d8 -> d10 (+10 max HP at Lv 20).
		const fortressDraft = { targetClassId: 'cls-guardian', targetSkillId: 'sk-fortress', skillMode: 'existing', attributeKey: 'mig' };
		const fortressPreview = buildPreviewDoc(fortressDraft, 'advance', actor, MOCK);
		expect(fortressPreview.hpBefore).toBe(67);
		expect(fortressPreview.hpAfter).toBe(67 + 1 + 10 + 3);
		expect(fortressPreview.mpBefore).toBe(59);
		expect(fortressPreview.mpAfter).toBe(60);

		// Focused SL 1 -> 2 (+3 max MP) + wlp d8 -> d10 (+10 max MP).
		const mageActor = mockActor({
			level: 19,
			exp: 50,
			classes: [{ id: 'cls-loremaster', name: '博学者', fuid: 'loremaster', level: 10 }],
			skills: [{ id: 'sk-focused', name: 'Focused', fuid: 'focused', classValue: 'loremaster', level: 1, max: 5 }],
		});
		mageActor.system.resources.hp = { value: 64, max: 67 };
		mageActor.system.resources.mp = { value: 59, max: 59 };
		const focusedPreview = buildPreviewDoc(
			{ targetClassId: 'cls-loremaster', targetSkillId: 'sk-focused', skillMode: 'existing', attributeKey: 'wlp' },
			'advance',
			mageActor,
			MOCK,
		);
		expect(focusedPreview.hpBefore).toBe(67);
		expect(focusedPreview.hpAfter).toBe(68);
		expect(focusedPreview.mpBefore).toBe(59);
		expect(focusedPreview.mpAfter).toBe(59 + 1 + 10 + 3);

		// Heroic Extra HP (+10 max HP) and Extra MP (+10 max MP).
		const heroicActor = mockActor({ level: 5, exp: 30, classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 3 }] });
		heroicActor.system.resources.hp = { value: 30, max: 34 };
		heroicActor.system.resources.mp = { value: 20, max: 24 };
		const extraHp = buildPreviewDoc({ targetClassId: 'cls-warrior', heroicSkillKey: keyOf(MOCK, 'heroics', 'extra-hp') }, 'advance', heroicActor, MOCK);
		expect(extraHp.hpBefore).toBe(34);
		expect(extraHp.hpAfter).toBe(34 + 1 + 10);
		const extraMp = buildPreviewDoc({ targetClassId: 'cls-warrior', heroicSkillKey: keyOf(MOCK, 'heroics', 'extra-mp') }, 'advance', heroicActor, MOCK);
		expect(extraMp.mpBefore).toBe(24);
		expect(extraMp.mpAfter).toBe(24 + 1 + 10);

		// Legacy mock with only `.value` (no `.max`) still previews value + 1.
		const legacyActor = mockActor({ level: 5, exp: 30, classes: [{ id: 'cls-warrior', name: '战士', fuid: 'warrior', level: 3 }] });
		legacyActor.system.resources.hp = { value: 30 };
		legacyActor.system.resources.mp = { value: 20 };
		const legacyPreview = buildPreviewDoc({ targetClassId: 'cls-warrior' }, 'advance', legacyActor, MOCK);
		expect(legacyPreview.hpBefore).toBe(30);
		expect(legacyPreview.hpAfter).toBe(31);
		expect(legacyPreview.mpBefore).toBe(20);
		expect(legacyPreview.mpAfter).toBe(21);
	});
});

// ===========================================================================
// 12. Icons L1 fallback, system field preservation, create preview & archetypes
// ===========================================================================

describe('12. resolveIconProps、toCatalogEntry 字段保留、create 预览与经典子项', () => {
	const STATIC = 'systems/projectfu/styles/static';
	const EXPECTED_CATEGORY_FALLBACKS = {
		class: `${STATIC}/icons/checks/check_attribute.png`,
		skill: `${STATIC}/icons/actions/action_skill.png`,
		spell: `${STATIC}/icons/actions/action_spell.png`,
		heroic: `${STATIC}/icons/resources/levelup.png`,
		arcanum: `${STATIC}/compendium/classes/arcanist/arcanum_v2.png`,
		gadget: `${STATIC}/compendium/classes/tinkerer/tinkerer_gadgets.png`,
		armor: `${STATIC}/compendium/armor/no-armor.png`,
		shield: `${STATIC}/compendium/armor/bronze-shield.png`,
	};

	const onDisk = (iconPath) => existsSync(path.join(WORKTREE_ROOT, iconPath.replace(/^systems\/projectfu\//, '')));

	it('所有分类像素回退路径均存在磁盘上（含全部 10 种武器类别与默认武器图标）', () => {
		for (const [category, expected] of Object.entries(EXPECTED_CATEGORY_FALLBACKS)) {
			const props = resolveIconProps(null, category);
			expect(props).toEqual({ icon: expected });
			expect(props.iconFallback).toBeUndefined();
			expect(onDisk(props.icon), `${category} -> ${props.icon}`).toBe(true);
		}

		for (const cat of ['arcane', 'bow', 'brawling', 'dagger', 'firearm', 'flail', 'heavy', 'spear', 'sword', 'thrown']) {
			const props = resolveIconProps({ system: { category: { value: cat } } }, 'weapon');
			expect(props.icon).toBe(`${STATIC}/icons/weapons/${cat}.png`);
			expect(onDisk(props.icon)).toBe(true);
		}
		// Plain category string & unknown category default.
		expect(resolveIconProps({ system: { category: 'sword' } }, 'weapon').icon).toBe(`${STATIC}/icons/weapons/sword.png`);
		const defaultWeapon = resolveIconProps(null, 'weapon');
		expect(defaultWeapon).toEqual({ icon: `${STATIC}/icons/actions/action_attack.png` });
		expect(onDisk(defaultWeapon.icon)).toBe(true);
	});

	it('resolveIconProps：system 非占位、user 合法图、user/system 占位图、null 四种路径', () => {
		const fallbackSkill = EXPECTED_CATEGORY_FALLBACKS.skill;
		const sysReal = resolveIconProps({ source: 'system', img: 'systems/projectfu/styles/static/compendium/x.png' }, 'skill');
		expect(sysReal).toEqual({ icon: 'systems/projectfu/styles/static/compendium/x.png', iconFallback: fallbackSkill });

		const userReal = resolveIconProps({ source: 'user', img: 'user-files/custom-icon.png' }, 'skill');
		expect(userReal).toEqual({ icon: 'user-files/custom-icon.png', iconFallback: fallbackSkill });

		const userPlaceholder = resolveIconProps({ source: 'user', img: 'icons/svg/item-bag.svg' }, 'skill');
		expect(userPlaceholder).toEqual({ icon: fallbackSkill });
		expect('iconFallback' in userPlaceholder).toBe(false);

		const sysPlaceholder = resolveIconProps({ source: 'system', img: 'icons/svg/mystery-man.svg' }, 'skill');
		expect(sysPlaceholder).toEqual({ icon: fallbackSkill });
		expect(resolveIconProps({ source: 'world', img: '' }, 'skill')).toEqual({ icon: fallbackSkill });

		const nullEntry = resolveIconProps(null, 'skill');
		expect(nullEntry).toEqual({ icon: fallbackSkill });
	});

	it('toCatalogEntry 保留武器/防具/法术/技能/英雄所需 system 字段', async () => {
		const docs = [
			{
				_id: 'w1',
				name: 'Test Sword',
				type: 'weapon',
				img: 'icons/svg/item-bag.svg',
				system: {
					fuid: 'test-sword',
					category: { value: 'sword' },
					hands: { value: 'one-handed' },
					type: { value: 'melee' },
					attributes: { primary: { value: 'mig' }, secondary: { value: 'dex' } },
					accuracy: { value: 2 },
					damage: { value: 8 },
					cost: { value: 200 },
					isMartial: { value: true },
				},
			},
			{
				_id: 'a1',
				name: 'Test Armor',
				type: 'armor',
				img: '',
				system: { def: { value: 10, attribute: '' }, mdef: { value: 1 }, init: { value: -2 }, cost: { value: 300 }, isMartial: { value: true } },
			},
			{
				_id: 'sp1',
				name: 'Test Spell',
				type: 'spell',
				img: '',
				system: { mpCost: 15, maxTargets: 2, target: 'multiple', duration: 'scene', isOffensive: true, damage: 20, opportunity: 'opp' },
			},
			{
				_id: 'sp2',
				name: 'Cost Derived Spell',
				type: 'spell',
				img: '',
				system: { cost: { amount: '25' }, targeting: { max: 3, rule: 'multiple' }, duration: { value: 'instantaneous' } },
			},
			{
				_id: 'sk1',
				name: 'Test Skill',
				type: 'skill',
				img: '',
				system: { level: { value: 1, max: 5 }, class: { value: 'rogue' }, summary: { value: 'Short summary' } },
			},
			{
				_id: 'h1',
				name: 'Test Heroic',
				type: 'heroic',
				img: '',
				system: { requirements: { value: 'Rogue' }, summary: { value: 'Heroic summary' } },
			},
		];
		const catalog = await loadWizardCatalog({
			compendium: {
				listPacksMeta: () => [{ id: 'projectfu.test', label: 'Test', type: 'Item', sourceGroup: 'system' }],
				index: () => docs,
			},
		});
		const w = findEntryByFuid(catalog.weapons, 'test-sword');
		expect(w.system.category).toEqual({ value: 'sword' });
		expect(w.system.hands).toEqual({ value: 'one-handed' });
		expect(w.system.type).toEqual({ value: 'melee' });
		expect(w.system.attributes.primary.value).toBe('mig');
		expect(w.system.accuracy).toEqual({ value: 2 });
		expect(w.system.damage).toEqual({ value: 8 });
		expect(w.system.cost).toEqual({ value: 200 });
		expect(w.system.isMartial).toEqual({ value: true });

		const a = catalog.armors[0];
		expect(a.system.def).toEqual({ value: 10, attribute: '' });
		expect(a.system.mdef).toEqual({ value: 1 });
		expect(a.system.init).toEqual({ value: -2 });

		const sp1 = catalog.spells.find((s) => s.name === 'Test Spell');
		expect(sp1.system.mpCost).toBe(15);
		expect(sp1.system.maxTargets).toBe(2);
		expect(sp1.system.target).toBe('multiple');
		expect(sp1.system.duration).toBe('scene');
		expect(sp1.system.isOffensive).toBe(true);
		expect(sp1.system.damage).toBe(20);
		expect(sp1.system.opportunity).toBe('opp');

		const sp2 = catalog.spells.find((s) => s.name === 'Cost Derived Spell');
		expect(sp2.system.mpCost).toBe(25);
		expect(sp2.system.maxTargets).toBe(3);

		const sk = catalog.skills.find((s) => s.name === 'Test Skill');
		expect(sk.system.level).toEqual({ value: 1, max: 5 });
		expect(sk.system.class).toEqual({ value: 'rogue' });
		expect(sk.system.summary).toEqual({ value: 'Short summary' });

		const h = catalog.heroics[0];
		expect(h.system.requirements).toEqual({ value: 'Rogue' });
		expect(h.system.summary).toEqual({ value: 'Heroic summary' });
	});

	it('Step 1 视图：20 经典搭配 variant/collapsible/icon/tags 与 15 核心职业 allocate', () => {
		const view = describeStep('classes', validCreateDraft(MOCK), 'create', null, MOCK);
		const archetypeBlock = view.blocks.find((b) => b.path === 'archetypeId');
		expect(archetypeBlock.variant).toBe('archetypes');
		expect(archetypeBlock.collapsible).toEqual({ key: 'classic-archetypes', defaultCollapsed: true });
		expect(archetypeBlock.options).toHaveLength(20);
		expect(archetypeBlock.options.every((o) => o.icon && o.tags.length >= 2)).toBe(true);

		const classesBlock = view.blocks.find((b) => b.kind === 'allocate' && b.path === 'classes');
		expect(classesBlock.budget).toMatchObject({ label: '职业等级', total: 5 });
		expect(classesBlock.budget.mode).toBe('slots');
		expect(classesBlock.budget.text).toBe(`已选 ${5 - classesBlock.budget.remaining} / 5 级`);
		expect(classesBlock.items.every((item) => typeof item.tooltip === 'string' && item.tooltip.length > 0 && !/</.test(item.tooltip))).toBe(true);
		expect(classesBlock.items.every((item) => item.cost === 1 && item.icon && Array.isArray(item.tags))).toBe(true);
		// Warrior mock has HP+5 and melee/armor/shields benefits.
		const warriorItem = classesBlock.items.find((item) => item.id === keyOf(MOCK, 'classes', 'warrior'));
		expect(warriorItem.tags).toEqual(expect.arrayContaining(['HP+5', '武艺·近战', '武艺·盾牌', '武艺·防具']));

		if (PACKS_AVAILABLE) {
			const releaseView = describeStep('classes', {}, 'create', null, RELEASE);
			const mainAllocate = releaseView.blocks.filter((b) => b.kind === 'allocate' && b.path === 'classes')[0];
			expect(mainAllocate.items).toHaveLength(15);
		}
	});

	it('create buildPreviewDoc 携带 portraitIcon/icon/mpCost/arcana/gadgets/magisphere/equippedSlots/skillBonuses', () => {
		const knuckleKey = keyOf(MOCK, 'weapons', 'iron-knuckle');
		const daggerKey = keyOf(MOCK, 'weapons', 'dagger');
		const draft = normalizeCreateDraft({
			...validCreateDraft(MOCK),
			arcanumKey: MOCK.arcana[0].key,
			gadgets: { alchemy: 1, infusion: 2, magitech: 0 },
			magisphereSpells: [keyOf(MOCK, 'spells', 'fire'), keyOf(MOCK, 'spells', 'ice')],
			equipment: { weapons: [knuckleKey, daggerKey], armor: keyOf(MOCK, 'armors', 'leather'), shield: null },
		});
		const preview = buildPreviewDoc(draft, 'create', null, MOCK);
		expect(preview.portraitIcon).toBeTruthy();
		expect(preview.portraitIcon).toBe(preview.classes[0].icon);
		expect(preview.classes.every((c) => c.icon)).toBe(true);
		expect(preview.skills.every((s) => s.icon)).toBe(true);
		expect(preview.spells.every((s) => s.icon && typeof s.mpCost === 'number')).toBe(true);
		expect(preview.arcana).toEqual({ name: expect.stringContaining(MOCK.arcana[0].name), icon: expect.any(String) });
		expect(preview.gadgets).toEqual({ alchemy: 1, infusion: 2, magitech: 0 });
		expect(preview.magisphereSpells).toHaveLength(2);
		expect(preview.magisphereSpells[0]).toEqual({ name: expect.any(String), icon: expect.any(String) });
		expect(preview.equippedSlots.mainHand).toEqual({ name: expect.any(String), icon: expect.any(String) });
		expect(preview.equippedSlots.offHand).toEqual({ name: '匕首', icon: expect.any(String) });
		expect(preview.equippedSlots.armor).toEqual({ name: '皮甲', icon: expect.any(String) });
		expect(preview.skillBonuses).toEqual({ hp: 0, mp: 0, def: 0 });

		// Defaults when nothing selected for sub-choices.
		const emptyPrev = buildPreviewDoc({ classes: {}, equipment: { weapons: [] } }, 'create', null, MOCK);
		expect(emptyPrev.arcana).toBeNull();
		expect(emptyPrev.gadgets).toBeNull();
		expect(emptyPrev.magisphereSpells).toEqual([]);
		expect(emptyPrev.equippedSlots).toEqual({ mainHand: null, offHand: null, armor: null });
	});

	it('20 套经典搭配 resolveArchetype 完整解析子项且不触碰 concept', () => {
		const catalog = PACKS_AVAILABLE ? RELEASE : MOCK;
		for (const archetype of CLASSIC_ARCHETYPES) {
			const resolved = resolveArchetype(archetype.id, catalog);
			expect('concept' in resolved.patch, `${archetype.id} 不应包含 concept`).toBe(false);
			if (PACKS_AVAILABLE) {
				expect(resolved.missing, `${archetype.id} missing`).toEqual([]);
			}
		}

		if (!PACKS_AVAILABLE) return;
		expect(resolveArchetype('alchemist', RELEASE).patch.gadgets).toEqual({ alchemy: 1, infusion: 0, magitech: 0 });
		expect(resolveArchetype('gunslinger', RELEASE).patch.gadgets).toEqual({ alchemy: 0, infusion: 2, magitech: 0 });

		const magi = resolveArchetype('magitech-engineer', RELEASE).patch;
		expect(magi.gadgets).toEqual({ alchemy: 0, infusion: 0, magitech: 3 });
		expect(magi.magisphereSpells).toHaveLength(3);
		const magiFuids = magi.magisphereSpells.map((key) => normalizeFuid(RELEASE.byKey.get(key)?.fuid));
		expect(magiFuids).toEqual(['elemental-shroud', 'flare', 'heal']);

		const summoner = resolveArchetype('summoner', RELEASE).patch;
		expect(normalizeFuid(RELEASE.byKey.get(summoner.arcanumKey)?.fuid)).toBe('arcanum-of-the-tower');
		expect(resolveArchetype('monster-mage', RELEASE).patch.chimeristAttr).toBe('mig');

		// Applying an archetype resets sub-choices and leaves draft.concept untouched.
		return (async () => {
			const before = {
				concept: { name: '保留姓名', pronouns: '其', identity: '保留身份', theme: '保留主题', origin: '保留起源' },
				arcanumKey: 'stale-arc',
				chimeristAttr: 'ins',
				gadgets: { alchemy: 2, infusion: 2, magitech: 2 },
				magisphereSpells: ['stale'],
			};
			const actionPatch = await performAction('apply-archetype:alchemist', before, 'create', 'classes', {}, RELEASE);
			expect(actionPatch.arcanumKey).toBe('');
			expect(actionPatch.chimeristAttr).toBe('');
			expect(actionPatch.gadgets).toEqual({ alchemy: 1, infusion: 0, magitech: 0 });
			const merged = normalizeCreateDraft({ ...before, ...actionPatch });
			expect(merged.concept).toEqual(before.concept);
			expect(merged.arcanumKey).toBe('');
			expect(merged.gadgets).toEqual({ alchemy: 1, infusion: 0, magitech: 0 });
		})();
	});

	it('cloneItemForEmbed cleanly snapshots live documents with Collection effects, Set statuses, and __* runtime keys', () => {
		const liveEffect = {
			_id: 'fx1',
			name: 'Secret Formula',
			__statuses: new Set(['slow']),
			statuses: new Set(['slow']),
			changes: [],
			system: { type: 'default' },
		};
		const fxMap = new Map([['fx1', liveEffect]]);
		fxMap.contents = [liveEffect];
		const liveItemDoc = {
			_id: 'old-id',
			name: 'Secret Formula',
			type: 'skill',
			img: 'icons/test.png',
			__apps: { 1: {} },
			effects: fxMap,
			system: { fuid: 'secret-formula', level: { value: 1 } },
			toObject(source = true) {
				expect(source).toBe(false);
				return {
					_id: 'old-id',
					name: 'Secret Formula',
					type: 'skill',
					img: 'icons/test.png',
					effects: [
						{
							_id: 'fx1',
							name: 'Secret Formula',
							statuses: ['slow'],
							changes: [],
							system: { type: 'default' },
						},
					],
					system: { fuid: 'secret-formula', level: { value: 1 } },
				};
			},
		};

		const fromToObject = cloneItemForEmbed({ doc: liveItemDoc }, { _id: 'new-id' });
		expect(fromToObject._id).toBe('new-id');
		expect('__apps' in fromToObject).toBe(false);
		expect(Array.isArray(fromToObject.effects)).toBe(true);
		expect(fromToObject.effects).toHaveLength(1);
		expect(fromToObject.effects[0].statuses).toEqual(['slow']);
		expect('__statuses' in fromToObject.effects[0]).toBe(false);

		// Fallback path when a live-like object has no toObject method
		const { toObject: _drop, ...rawLive } = liveItemDoc;
		void _drop;
		const fromRaw = cloneItemForEmbed({ doc: rawLive }, { _id: 'new-id-2' });
		expect(fromRaw._id).toBe('new-id-2');
		expect('__apps' in fromRaw).toBe(false);
		expect(Array.isArray(fromRaw.effects)).toBe(true);
		expect(fromRaw.effects).toHaveLength(1);
		expect(fromRaw.effects[0].statuses).toEqual(['slow']);
		expect('__statuses' in fromRaw.effects[0]).toBe(false);
	});

	it.skipIf(!PACKS_AVAILABLE)('apply-archetype:sage 在已有其他职业与技能时通过深合并仍严格等于 5 级', async () => {
		const mergePlain = (base, patch) => {
			const out = { ...(base && typeof base === 'object' ? base : {}) };
			for (const [k, v] of Object.entries(patch ?? {})) {
				if (v === undefined) continue;
				if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
					out[k] = mergePlain(out[k], v);
				} else {
					out[k] = Array.isArray(v) ? [...v] : v && typeof v === 'object' ? { ...v } : v;
				}
			}
			return out;
		};

		const redMagePatch = await performAction('apply-archetype:red-mage', {}, 'create', 'classes', {}, RELEASE);
		const afterRedMage = mergePlain({ concept: { name: '贤者测试' } }, redMagePatch);
		// Simulate dot-expanded nested skills object written by host allocate block
		afterRedMage.skills = {
			...afterRedMage.skills,
			nested: { staleClass: { staleSkill: 2 } },
		};

		const sagePatch = await performAction('apply-archetype:sage', afterRedMage, 'create', 'classes', {}, RELEASE);
		const merged = mergePlain(afterRedMage, sagePatch);
		const normalized = normalizeCreateDraft(merged);

		const totalClassLevel = Object.values(normalized.classes).reduce((sum, lv) => sum + lv, 0);
		expect(totalClassLevel).toBe(5);
		expect(Object.keys(normalized.classes)).toHaveLength(2);
		expect(normalized.classes[keyOf(RELEASE, 'classes', 'elementalist')]).toBe(3);
		expect(normalized.classes[keyOf(RELEASE, 'classes', 'loremaster')]).toBe(2);
		expect(Object.values(normalized.skills).every((m) => Object.values(m).every((lv) => lv > 0))).toBe(true);
		const issues = validateCreateDraft(merged, RELEASE);
		expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
	});

	it.skipIf(!PACKS_AVAILABLE)('职业等级预算用完（5/5）时，其余未选职业不可点且不展示红色 reason 徽标', async () => {
		const sagePatch = await performAction('apply-archetype:sage', {}, 'create', 'classes', {}, RELEASE);
		const sageDraft = normalizeCreateDraft(sagePatch);
		const desc = describeStep('classes', sageDraft, 'create', null, RELEASE);
		const allocBlocks = (desc.blocks ?? []).filter((b) => b.kind === 'allocate' && b.path === 'classes');
		expect(allocBlocks.length).toBeGreaterThan(0);
		const unselected = allocBlocks.flatMap((b) => b.items).filter((item) => item.value === 0);
		expect(unselected.length).toBeGreaterThan(0);
		for (const item of unselected) {
			expect(item.canInc).toBe(false);
			expect(item.canDec).toBe(false);
			expect(item.reason).toBe('');
		}

		// Step 2 skills budget exhausted (sage)
		const skillDesc = describeStep('skills', sageDraft, 'create', null, RELEASE);
		const skillBlocks = (skillDesc.blocks ?? []).filter((b) => b.kind === 'allocate' && String(b.path).startsWith('skills.'));
		expect(skillBlocks.length).toBeGreaterThan(0);
		const unselectedSkills = skillBlocks.flatMap((b) => b.items).filter((item) => item.value === 0);
		expect(unselectedSkills.length).toBeGreaterThan(0);
		for (const item of unselectedSkills) {
			expect(item.canInc).toBe(false);
			expect(item.canDec).toBe(false);
			expect(item.reason).toBe('');
		}

		// Step 2 Tinkerer gadgets budget exhausted (alchemist)
		const alchPatch = await performAction('apply-archetype:alchemist', {}, 'create', 'classes', {}, RELEASE);
		const alchSkillDesc = describeStep('skills', normalizeCreateDraft(alchPatch), 'create', null, RELEASE);
		const gadgetBlocks = (alchSkillDesc.blocks ?? []).filter((b) => b.kind === 'allocate' && b.path === 'gadgets');
		expect(gadgetBlocks.length).toBeGreaterThan(0);
		const unselectedGadgets = gadgetBlocks.flatMap((b) => b.items).filter((item) => item.value === 0);
		expect(unselectedGadgets.length).toBeGreaterThan(0);
		for (const item of unselectedGadgets) {
			expect(item.canInc).toBe(false);
			expect(item.canDec).toBe(false);
			expect(item.reason).toBe('');
		}
	});

	it.skipIf(!PACKS_AVAILABLE)('20 套经典原型使用独立 archetypes/*.png 图标且互不重复', () => {
		const desc = describeStep('classes', normalizeCreateDraft({}), 'create', null, RELEASE);
		const archBlock = (desc.blocks ?? []).find((b) => b.kind === 'choice' && b.path === 'archetypeId');
		expect(archBlock).toBeTruthy();
		expect(archBlock.options).toHaveLength(20);
		const icons = archBlock.options.map((opt) => opt.icon);
		expect(icons.every((url) => typeof url === 'string' && url.includes('/compendium/archetypes/') && url.endsWith('.png'))).toBe(true);
		expect(new Set(icons).size).toBe(20);
	});
});
