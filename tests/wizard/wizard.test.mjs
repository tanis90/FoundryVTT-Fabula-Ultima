import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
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
} from '../../module/wizard/catalog.mjs';
import {
	ATTRIBUTE_KEYS,
	ATTRIBUTE_PRESETS,
	MAX_BONDS,
	STARTING_BUDGET,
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

const PACKS_JSON_DIR = 'C:\\Users\\yangqi\\.gemini\\antigravity\\brain\\f3cf7916-cf76-4178-970d-7857fe42f9db\\scratch\\pack-release\\out\\packs-json';
const PACKS_AVAILABLE = existsSync(path.join(PACKS_JSON_DIR, 'classes.json')) && existsSync(path.join(PACKS_JSON_DIR, 'skills.json'));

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
		img: '',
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

function mockSpell({ id, fuid, name, classValue = '' }) {
	return {
		kind: 'spell',
		id,
		key: `system:${id}`,
		source: 'system',
		sourceLabel: '核心',
		name,
		type: 'spell',
		fuid,
		classValue,
		system: { fuid, class: { value: classValue } },
		doc: {},
	};
}

function mockEquipment({ id, type, fuid, name, cost = 0, isMartial = false, hands = 'one-handed', def = 0, mdef = 0, init = 0, weaponType = 'melee' }) {
	const system = {
		fuid,
		cost: { value: cost },
		isMartial: { value: isMartial },
		hands: { value: hands },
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
		classValue: '',
		system,
		doc: {},
	};
}

function mockHeroic({ id, fuid, name }) {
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
		system: { fuid, summary: { value: '' } },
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
		mockSkill({ id: 's-spell', fuid: 'elemental-magic', name: '元素魔法', classValue: 'mage', max: 5 }),
		mockSkill({ id: 's-stealth', fuid: 'stealth', name: '潜行', classValue: 'rogue2', max: 5 }),
		mockSkill({ id: 's-hero-skill', fuid: 'hero-skill', name: '英雄之技', classValue: 'hero', max: 5 }),
		mockSkill({ id: 's-custom', fuid: 'custom-skill', name: '自定义技能', classValue: '', max: 5 }),
	];
	const spells = [
		mockSpell({ id: 'sp-1', fuid: 'fire', name: '火球', classValue: 'mage' }),
		mockSpell({ id: 'sp-2', fuid: 'ice', name: '冰箭', classValue: 'mage' }),
		mockSpell({ id: 'sp-3', fuid: 'wind', name: '风刃', classValue: 'mage' }),
		mockSpell({ id: 'sp-4', fuid: 'custom-spell', name: '自定义法术', classValue: '' }),
	];
	const weapons = [
		mockEquipment({ id: 'w-sword', type: 'weapon', fuid: 'sword', name: '长剑', cost: 150, isMartial: true, hands: 'one-handed' }),
		mockEquipment({ id: 'w-bow', type: 'weapon', fuid: 'bow', name: '长弓', cost: 250, isMartial: true, hands: 'two-handed', weaponType: 'ranged' }),
		mockEquipment({ id: 'w-dagger', type: 'weapon', fuid: 'dagger', name: '匕首', cost: 100, isMartial: false, hands: 'one-handed' }),
		mockEquipment({ id: 'w-great', type: 'weapon', fuid: 'greatsword', name: '巨剑', cost: 400, isMartial: true, hands: 'two-handed' }),
	];
	const armors = [
		mockEquipment({ id: 'a-leather', type: 'armor', fuid: 'leather', name: '皮甲', cost: 200, isMartial: false, def: 1, mdef: 0 }),
		mockEquipment({ id: 'a-plate', type: 'armor', fuid: 'plate', name: '板甲', cost: 400, isMartial: true, def: 3, mdef: 0 }),
	];
	const shields = [
		mockEquipment({ id: 'sh-round', type: 'shield', fuid: 'round-shield', name: '圆盾', cost: 150, isMartial: true, def: 2, mdef: 0 }),
		mockEquipment({ id: 'sh-buckler', type: 'shield', fuid: 'buckler', name: '小盾', cost: 100, isMartial: false, def: 1, mdef: 0 }),
	];
	const heroics = [mockHeroic({ id: 'h-1', fuid: 'heroic-blade', name: '英雄之刃' }), mockHeroic({ id: 'h-2', fuid: 'heroic-star', name: '英雄之星' })];

	const byKey = new Map();
	const skillsByClass = new Map();
	const spellsByClass = new Map();
	for (const entry of [...classes, ...skills, ...spells, ...heroics, ...weapons, ...armors, ...shields]) byKey.set(entry.key, entry);
	for (const skill of skills) {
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
// 3. Rules validation (create, 6 steps)
// ===========================================================================

describe('3. 规则校验（create 6 步）', () => {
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

	it('bonds 为空数组通过（0 error）；空名称或零情感羁绊产生 error；超过 6 条产生 error', () => {
		expect(MAX_BONDS).toBe(6);

		const emptyBonds = validCreateDraft(MOCK);
		emptyBonds.bonds = [];
		expect(issueCounts(validateCreateDraft(normalizeCreateDraft(emptyBonds), MOCK)).errorCount).toBe(0);

		const noName = validCreateDraft(MOCK);
		noName.bonds = [{ name: '', admInf: 'admiration', loyMis: '', affHat: '' }];
		const noNameIssues = issueCounts(validateCreateDraft(normalizeCreateDraft(noName), MOCK));
		expect(noNameIssues.errors.some((issue) => issue.stepId === 'bonds' && /缺少羁绊对象名称/.test(issue.message))).toBe(true);

		const noEmotion = validCreateDraft(MOCK);
		noEmotion.bonds = [{ name: '师父', admInf: '', loyMis: '', affHat: '' }];
		const noEmotionIssues = issueCounts(validateCreateDraft(normalizeCreateDraft(noEmotion), MOCK));
		expect(noEmotionIssues.errors.some((issue) => issue.stepId === 'bonds' && /未选择任何情感/.test(issue.message))).toBe(true);

		const tooMany = validCreateDraft(MOCK);
		tooMany.bonds = Array.from({ length: 7 }, (_, index) => ({ name: `羁绊${index + 1}`, admInf: 'admiration', loyMis: '', affHat: '' }));
		const tooManyIssues = issueCounts(validateCreateDraft(normalizeCreateDraft(tooMany), MOCK));
		expect(tooManyIssues.errors.some((issue) => issue.stepId === 'bonds' && /不能超过 6 条/.test(issue.message))).toBe(true);
	});

	it('getSteps() 返回 6 步且羁绊为可选', () => {
		expect(CREATE_STEPS.map((step) => step.id)).toEqual(['concept', 'classes', 'attributes', 'skills', 'equipment', 'bonds']);
		const steps = getSteps(validCreateDraft(MOCK), 'create', null, MOCK);
		expect(steps.map((step) => step.id)).toEqual(['concept', 'classes', 'attributes', 'skills', 'equipment', 'bonds']);
		expect(steps.find((step) => step.id === 'bonds').optional).toBe(true);
		expect(steps.every((step) => step.state === 'done')).toBe(true);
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
		expect(overview).toContain('fu-wiz-preview');
		expect(overview).toContain('fu-wiz-preview-banner');
		expect(overview).toContain('fu-wiz-preview-name');
		expect(overview).toContain('艾琳·夜歌');
		expect(overview).toContain('LV 5');
		expect(overview).toContain('fu-wiz-preview-bars');
		expect(overview).toContain('fu-wiz-bar-row is-hp');
		expect(overview).toContain('fu-wiz-preview-grid');
		expect(overview).toContain(`<span class="fu-wiz-bar-value">${snap.stats.hpMax}</span>`);
		expect(overview).toContain(`<span class="fu-wiz-bar-value">${snap.stats.mpMax}</span>`);
		expect(overview).toContain(`<span class="fu-wiz-bar-label">HP · 危机 ${snap.stats.crisis}</span>`);
		expect(overview).toContain('<strong class="fu-wiz-stat-value">d8</strong>');
		expect(overview).toContain('<strong class="fu-wiz-stat-value">d10</strong>');
		expect(overview).toContain(`<strong class="fu-wiz-stat-value">${snap.stats.def}</strong>`);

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
		expect(html).toContain('fu-wiz-preview fu-wiz-preview--advance');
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
		expect(createHtml).not.toContain('<img');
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
		expect(steps.map((step) => step.id)).toEqual(['concept', 'classes', 'attributes', 'skills', 'equipment', 'bonds']);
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
