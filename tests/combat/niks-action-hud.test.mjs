import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
	NAH_ADAPTER_PRIORITY,
	NAH_ADAPTER_SOURCE,
	NAH_MODULE_ID,
	NAH_SYSTEM_ID,
	PROJECTFU_NAH_ACTIONS,
	PROJECTFU_NAH_CATEGORIES,
	PROJECTFU_NAH_CHECKS,
	ProjectFuAdapterCoreMixin,
	__resetNiksActionHudForTests,
	bridgeEndTurn,
	buildActionData,
	buildAttackData,
	buildCheckData,
	buildInventoryData,
	buildSkillData,
	buildSpellData,
	buildTargetLockReadout,
	formatAccuracyFormula,
	formatDamageMeta,
	formatSpellMeta,
	getSkillItems,
	getWeaponItems,
	pickRandomFriendlyTarget,
	registerNiksActionHudAdapter,
} from '../../module/host-adapters/niks-action-hud.mjs';

const WORKTREE_ROOT = path.resolve(import.meta.dirname, '..', '..');

// ---------------------------------------------------------------------------
// Mock vendor registry (mirrors niks-action-hud scripts/systems/registry.js)
// ---------------------------------------------------------------------------

class MockBaseSystemAdapter {
	constructor(systemId) {
		this.systemId = systemId;
	}
	getActionCategories() {
		return [];
	}
	async getSubMenuData() {
		return null;
	}
	getSubMenuDataSync() {
		return null;
	}
	actorHasLegendary() {
		return false;
	}
	async executeAction() {}
	getFavoriteUses() {
		return null;
	}
	buildTooltipData() {
		return null;
	}
	async useItem(actor, itemId) {
		return { base: true, actor, itemId };
	}
}

function createMockModuleApi() {
	const adapters = [];
	let order = 0;
	const api = {
		BaseSystemAdapter: MockBaseSystemAdapter,
		registerSystemAdapter(systemId, adapter, options = {}) {
			adapters.push({
				systemId,
				adapter,
				priority: Number.isFinite(options.priority) ? options.priority : 0,
				order: order++,
				source: options.source || 'unknown',
			});
		},
		getRegisteredAdapters(systemId) {
			return adapters.filter((a) => a.systemId === systemId);
		},
		createSystemAdapter(systemId, options = {}) {
			const entries = adapters.filter((a) => a.systemId === systemId);
			const chosen = entries.sort((a, b) => b.priority - a.priority || a.order - b.order)[0];
			if (!chosen) return new MockBaseSystemAdapter('generic');
			const Adapter = chosen.adapter;
			try {
				return new Adapter();
			} catch {
				return Adapter();
			}
		},
	};
	return { api, adapters };
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeItemMap(items) {
	const list = [...items];
	const byId = new Map(list.map((i) => [i.id, i]));
	return {
		[Symbol.iterator]: () => list[Symbol.iterator](),
		get: (id) => byId.get(id) ?? undefined,
		find: (fn) => list.find(fn),
		filter: (fn) => list.filter(fn),
		map: (fn) => list.map(fn),
		contents: list,
		length: list.length,
		[Symbol.toPrimitive]: () => '[object ItemCollection]',
	};
}

function makeActor({
	id = 'actor-1',
	name = 'Tidus',
	type = 'character',
	mp = { value: 10, max: 20 },
	ip = { value: 2, max: 6 },
	equipped = {},
	items = [],
	guard = false,
	useEquipment,
	attributes = { def: { current: 12 }, mdef: { current: 9 } },
} = {}) {
	const statusSet = new Set(guard ? ['guard'] : []);
	const collection = makeItemMap(items);
	return {
		id,
		uuid: `Actor.${id}`,
		name,
		type,
		isOwner: true,
		statuses: { has: (key) => statusSet.has(key) },
		items: collection,
		getFlag: () => undefined,
		system: {
			resources: {
				hp: { value: 30, max: 40 },
				mp,
				ip,
			},
			equipped: {
				mainHand: equipped.mainHand ?? null,
				offHand: equipped.offHand ?? null,
				armor: equipped.armor ?? null,
				accessory: equipped.accessory ?? null,
				phantom: equipped.phantom ?? null,
			},
			...(useEquipment !== undefined ? { useEquipment: { value: useEquipment } } : {}),
			attributes,
		},
	};
}

function makeWeapon(id, name, fuid, { primary = 'dex', secondary = 'mig', accuracy = 1, damage = 5, damageType = 'physical' } = {}) {
	return {
		id,
		name,
		type: 'weapon',
		img: `icons/${id}.png`,
		system: {
			fuid,
			description: 'a weapon',
			attributes: { primary: { value: primary }, secondary: { value: secondary } },
			accuracy: { value: accuracy },
			damage: { value: damage },
			damageType: { value: damageType },
			rollInfo: { useWeapon: { hrZero: { value: false } } },
		},
	};
}

function makeSpell(id, name, fuid, { mpCost = 4, rule = 'single', max = 1 } = {}) {
	return {
		id,
		name,
		type: 'spell',
		img: `icons/${id}.png`,
		system: {
			fuid,
			description: 'a spell',
			cost: { resource: 'mp', amount: String(mpCost) },
			targeting: { rule, max },
			isOffensive: { value: true },
			rollInfo: { damage: { hasDamage: { value: true }, value: 6, type: { value: 'fire' } } },
		},
	};
}

function makeSkill(id, name, fuid, { passive = false, hasRoll = true, damage = 4 } = {}) {
	return {
		id,
		name,
		type: 'skill',
		img: `icons/${id}.png`,
		system: {
			fuid,
			description: 'a skill',
			passive,
			hasRoll: { value: hasRoll },
			attributes: { primary: { value: 'dex' }, secondary: { value: 'ins' } },
			accuracy: 0,
			damage: { hasDamage: damage > 0, value: damage, type: { value: 'physical' } },
			useWeapon: { accuracy: false, damage: false },
		},
	};
}

function makeHeroic(id, name, fuid) {
	return {
		id,
		name,
		type: 'heroic',
		img: `icons/${id}.png`,
		system: {
			fuid,
			description: 'heroic',
			passive: false,
			hasRoll: { value: true },
			attributes: { primary: { value: 'wlp' }, secondary: { value: 'wlp' } },
			accuracy: 1,
			damage: { hasDamage: true, value: 8, type: { value: 'light' } },
		},
	};
}

function makeClassFeature(id, name, fuid) {
	return {
		id,
		name,
		type: 'classFeature',
		img: `icons/${id}.png`,
		system: {
			fuid,
			description: 'arcanum',
			data: { type: 'arcanum', category: 'arcanum', isActive: true },
		},
	};
}

function makeConsumable(id, name, fuid, { ipCost = 3, quantity = 2, amount = 8 } = {}) {
	return {
		id,
		name,
		type: 'consumable',
		img: `icons/${id}.png`,
		system: {
			fuid,
			description: 'a consumable',
			ipCost: { value: ipCost },
			quantity,
			damage: { enabled: true, amount, types: new Set(['fire']) },
		},
	};
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Nik's Action HUD — ProjectFU adapter", () => {
	const ORIGINAL_NAH_MODULES = new Map();

	function setModules(modules) {
		globalThis.game = { system: { id: 'projectfu' }, modules, user: { isGM: false } };
	}

	function makeHooksStub() {
		const handlers = new Map();
		return {
			handlers,
			on(name, fn) {
				if (!handlers.has(name)) handlers.set(name, []);
				handlers.get(name).push(fn);
			},
			callAll(name, ...args) {
				for (const fn of handlers.get(name) ?? []) fn(...args);
			},
		};
	}

	function makeModuleEntry() {
		return { active: true, version: '14.17.0' };
	}

	beforeEach(() => {
		__resetNiksActionHudForTests();
		setModules(new Map());
		globalThis.Hooks = makeHooksStub();
		globalThis.window = globalThis.window ?? {};
		delete globalThis.window.ActionHUD;
	});

	afterEach(() => {
		delete globalThis.game;
		delete globalThis.window?.ActionHUD;
		delete globalThis.Hooks;
	});

	// -----------------------------------------------------------------------
	// 1. Registration & lifecycle
	// -----------------------------------------------------------------------

	describe('registration', () => {
		it('no-ops silently when niks-action-hud is not installed', () => {
			setModules(new Map());
			const before = { ...globalThis.game };
			const result = registerNiksActionHudAdapter();
			expect(result).toEqual({ installed: false, apiReady: false, reason: 'not-installed' });
			expect(globalThis.game).toEqual(before);
			expect(globalThis.window.ActionHUD).toBeUndefined();
		});

		it('no-ops when the active system is not projectfu', () => {
			globalThis.game = { system: { id: 'dnd5e' }, modules: new Map([[NAH_MODULE_ID, { api: {} }]]) };
			const result = registerNiksActionHudAdapter();
			expect(result.installed).toBe(false);
			expect(result.reason).toBe('not-projectfu');
		});

		it('registers the ProjectFU adapter with priority 100 and source projectfu when api is ready', () => {
			const { api, adapters } = createMockModuleApi();
			const entry = makeModuleEntry();
			entry.api = api;
			setModules(new Map([[NAH_MODULE_ID, entry]]));
			globalThis.window.ActionHUD = { adapter: null };

			const result = registerNiksActionHudAdapter();
			expect(result.installed).toBe(true);
			expect(result.apiReady).toBe(true);

			const registered = adapters.filter((a) => a.systemId === NAH_SYSTEM_ID);
			expect(registered).toHaveLength(1);
			expect(registered[0].priority).toBe(NAH_ADAPTER_PRIORITY);
			expect(registered[0].priority).toBe(100);
			expect(registered[0].source).toBe(NAH_ADAPTER_SOURCE);
			expect(registered[0].source).toBe('projectfu');

			// idempotent: a second call must not register twice
			const again = registerNiksActionHudAdapter();
			expect(again.duplicate).toBe(true);
			expect(adapters.filter((a) => a.systemId === NAH_SYSTEM_ID)).toHaveLength(1);

			// instance created by the vendor registry carries the adapter core
			const instance = api.createSystemAdapter(NAH_SYSTEM_ID);
			expect(instance.systemId).toBe(NAH_SYSTEM_ID);
			expect(typeof instance.getDefaultLayout).toBe('function');
			expect(typeof instance.getSubMenuData).toBe('function');
			expect(instance.getDefaultLayout().map((c) => c.systemId)).toEqual([
				'attack',
				'spell',
				'skill',
				'inventory',
				'action',
				'check',
			]);
			expect(instance.getDefaultLayout().map((c) => c.label)).toEqual(['攻击', '咒语', '技能', '库存', '动作', '检定']);
		});

		it('waits for niks-action-hud.apiReady when the api is not yet available', () => {
			const entry = makeModuleEntry();
			setModules(new Map([[NAH_MODULE_ID, entry]]));
			const result = registerNiksActionHudAdapter();
			expect(result).toEqual({ installed: true, apiReady: false });

			const { api, adapters } = createMockModuleApi();
			globalThis.Hooks.callAll('niks-action-hud.apiReady', api);
			expect(adapters).toHaveLength(1);
			expect(adapters[0].systemId).toBe('projectfu');
			expect(adapters[0].priority).toBe(100);
		});

		it('repairs window.ActionHUD.adapter on init/setup/ready hooks and installs the endTurn bridge', () => {
			const { api } = createMockModuleApi();
			const entry = makeModuleEntry();
			entry.api = api;
			setModules(new Map([[NAH_MODULE_ID, entry]]));
			const hud = { adapter: null, endTurn: vi.fn() };
			globalThis.window.ActionHUD = hud;

			registerNiksActionHudAdapter();
			expect(hud.adapter?.systemId).toBe(NAH_SYSTEM_ID);
			expect(hud._ffProjectfuEndTurnBridge).toBe(true);
			expect(globalThis.Hooks.handlers.get('init')).toBeTruthy();
			expect(globalThis.Hooks.handlers.get('setup')).toBeTruthy();
			expect(globalThis.Hooks.handlers.get('ready')).toBeTruthy();

			// vendor fallback overwrites the adapter between lifecycle hooks...
			hud.adapter = new MockBaseSystemAdapter('generic');
			// ...and the next lifecycle hook restores ProjectFU
			globalThis.Hooks.callAll('setup');
			expect(hud.adapter?.systemId).toBe(NAH_SYSTEM_ID);
		});
	});

	// -----------------------------------------------------------------------
	// 2. Categories
	// -----------------------------------------------------------------------

	describe('categories', () => {
		it('exposes all 6 Chinese categories in order', () => {
			const labels = PROJECTFU_NAH_CATEGORIES.map((c) => c.label);
			expect(labels).toEqual(['攻击', '咒语', '技能', '库存', '动作', '检定']);
			expect(PROJECTFU_NAH_CATEGORIES.map((c) => c.systemId)).toEqual([
				'attack',
				'spell',
				'skill',
				'inventory',
				'action',
				'check',
			]);
		});

		it('returns the 6 submenu payloads with Chinese titles and empty-safe items', async () => {
			const actor = makeActor({ items: [] });
			const adapter = { ...ProjectFuAdapterCoreMixin };
			const attack = await adapter.getSubMenuData(actor, 'menu-attack');
			const spell = await adapter.getSubMenuData(actor, 'menu-spell');
			const skill = await adapter.getSubMenuData(actor, 'menu-skill');
			const inventory = await adapter.getSubMenuData(actor, 'menu-inventory');
			const action = await adapter.getSubMenuData(actor, 'menu-action');
			const check = await adapter.getSubMenuData(actor, 'menu-check');

			expect(attack.title).toBe('攻击');
			expect(spell.title).toBe('咒语');
			expect(skill.title).toBe('技能');
			expect(inventory.title).toBe('库存 (IP 2/6)');
			expect(action.title).toBe('动作');
			expect(check.title).toBe('检定');
			expect(Array.isArray(check.items)).toBe(true);
			expect(check.items).toHaveLength(PROJECTFU_NAH_CHECKS.length);
		});

		it('does not throw for null / empty actors', async () => {
			const adapter = { ...ProjectFuAdapterCoreMixin };
			for (const actor of [null, undefined, {}]) {
				for (const sysId of ['menu-attack', 'menu-spell', 'menu-skill', 'menu-inventory', 'menu-action', 'menu-check']) {
					const data = await adapter.getSubMenuData(actor, sysId);
					expect(data).toBeTruthy();
					expect(Array.isArray(data.items)).toBe(true);
				}
				expect(buildAttackData(actor).items.length).toBeGreaterThanOrEqual(0);
				expect(buildSpellData(actor).items).toEqual([]);
				expect(buildSkillData(actor).items).toEqual([]);
				expect(buildInventoryData(actor).title).toBe('库存');
				expect(buildActionData(actor).items).toHaveLength(PROJECTFU_NAH_ACTIONS.length);
				expect(buildCheckData(actor).items).toHaveLength(PROJECTFU_NAH_CHECKS.length);
			}
			expect(getSkillItems(null)).toEqual([]);
			expect(getWeaponItems(null)).toEqual([]);
		});
	});

	// -----------------------------------------------------------------------
	// 3. Attack category
	// -----------------------------------------------------------------------

	describe('attack category', () => {
		it('lists equipped weapons with accuracy formula and HR damage meta', () => {
			const sword = makeWeapon('w-sword', 'Rapier', 'rapier', { primary: 'dex', secondary: 'mig', accuracy: 1, damage: 5, damageType: 'physical' });
			const actor = makeActor({ items: [sword], equipped: { mainHand: 'w-sword' } });
			const data = buildAttackData(actor);
			expect(data.title).toBe('攻击');
			const row = data.items.find((r) => r.id === 'w-sword');
			expect(row).toBeTruthy();
			expect(row.name).toBe('细剑 Rapier'); // bilingual formatter: 中文名 English
			expect(row.cost).toContain('[DEX+MIG]+1');
			expect(row.cost).toContain('HR+5');
			expect(row.cost).toContain('物理');
		});

		it('uses the bilingual formatter and normalizes negative accuracy bonuses', () => {
			expect(formatAccuracyFormula('dex', 'mig', 1)).toBe('[DEX+MIG]+1');
			expect(formatAccuracyFormula('ins', 'wlp', -2)).toBe('[INS+WLP]-2');
			expect(formatAccuracyFormula('dex', 'ins', 0)).toBe('[DEX+INS]+0');
			expect(formatDamageMeta('fire', 5)).toBe('HR+5 · 火');
			expect(formatDamageMeta('physical', 0)).toBe('HR+0 · 物理');
		});

		it('falls back to an unarmed strike when no weapon is equipped', () => {
			const actor = makeActor({ items: [] });
			const data = buildAttackData(actor);
			expect(data.items).toHaveLength(1);
			expect(data.items[0].name).toContain('徒手攻击');
			expect(data.items[0].id).toBe('ff:unarmed-strike');
		});

		it('uses NPC basic attacks when the NPC does not use equipment', () => {
			const bite = {
				id: 'npc-bite',
				name: 'Bite',
				type: 'basic',
				img: 'icons/bite.png',
				system: {
					fuid: 'bite',
					attributes: { primary: { value: 'mig' }, secondary: { value: 'mig' } },
					accuracy: { value: 2 },
					damage: { value: 7 },
					damageType: { value: 'poison' },
				},
			};
			const actor = makeActor({ name: 'Wolf', type: 'npc', items: [bite], useEquipment: false });
			const data = buildAttackData(actor);
			expect(data.items).toHaveLength(1);
			expect(data.items[0].id).toBe('npc-bite');
			expect(data.items[0].cost).toContain('[MIG+MIG]+2');
			expect(data.items[0].cost).toContain('HR+7 · 毒');
		});
	});

	// -----------------------------------------------------------------------
	// 4. Spell category
	// -----------------------------------------------------------------------

	describe('spell category', () => {
		it('shows MP cost, targeting and damage type', () => {
			const fire = makeSpell('s-fire', 'Fire', 'fire', { mpCost: 4, rule: 'single', max: 1 });
			const actor = makeActor({ items: [fire], mp: { value: 10, max: 20 } });
			const data = buildSpellData(actor);
			expect(data.title).toBe('咒语');
			expect(data.items).toHaveLength(1);
			const row = data.items[0];
			expect(row.name).toBe('火 Fire');
			expect(row.cost).toContain('MP 4');
			expect(row.cost).toContain('单体');
			expect(row.cost).toContain('火');
			expect(row.isExhausted).toBe(false);
			expect(row._feeInsufficient).toBe(false);
			expect(formatSpellMeta(fire)).toBe('MP 4 · 单体 · 火');
		});

		it('flags insufficient MP with a warning and disables the row', () => {
			const meteor = makeSpell('s-meteor', 'Meteor', 'meteor', { mpCost: 30, rule: 'multiple', max: 5 });
			const actor = makeActor({ items: [meteor], mp: { value: 12, max: 20 } });
			const row = buildSpellData(actor).items[0];
			expect(row.isExhausted).toBe(true);
			expect(row._feeInsufficient).toBe(true);
			expect(row.cost).toContain('MP 30');
			expect(row.cost).toContain('魔力不足');
			expect(row.cost).toContain('五体');
		});

		it('warns on click and refuses to roll when MP is insufficient', async () => {
			const meteor = makeSpell('s-meteor', 'Meteor', 'meteor', { mpCost: 30 });
			meteor.roll = vi.fn();
			const actor = makeActor({ items: [meteor], mp: { value: 2, max: 20 } });
			globalThis.ui = { notifications: { warn: vi.fn() } };
			const adapter = { ...ProjectFuAdapterCoreMixin };
			const result = await adapter.useItem(actor, 's-meteor', { shiftKey: false });
			expect(result).toBeNull();
			expect(meteor.roll).not.toHaveBeenCalled();
			expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining('资源不足'));
			delete globalThis.ui;
		});

		it('rolls an affordable spell with the shift flag forwarded', async () => {
			const fire = makeSpell('s-fire', 'Fire', 'fire', { mpCost: 4 });
			fire.roll = vi.fn().mockResolvedValue('rolled');
			const actor = makeActor({ items: [fire], mp: { value: 10, max: 20 } });
			const adapter = { ...ProjectFuAdapterCoreMixin };
			const result = await adapter.useItem(actor, 's-fire', { shiftKey: true });
			expect(result).toBe('rolled');
			expect(fire.roll).toHaveBeenCalledWith({ shift: true, alt: false, ctrl: false, meta: false });
		});
	});

	// -----------------------------------------------------------------------
	// 5. Skill category
	// -----------------------------------------------------------------------

	describe('skill category', () => {
		it('excludes passive skills and includes active skills, heroic skills and active class features', () => {
			const passive = makeSkill('passive-1', 'Defensive Mastery', 'defensive-mastery', { passive: true, hasRoll: false, damage: 0 });
			const active = makeSkill('active-1', 'Powerful Strike', 'powerful-strike');
			const heroic = makeHeroic('heroic-1', 'Hope', 'hope');
			const arcanum = makeClassFeature('feature-1', 'Arcanum of the Sword', 'arcanum-of-the-sword');
			const actor = makeActor({ items: [passive, active, heroic, arcanum] });

			const data = buildSkillData(actor);
			const ids = data.items.map((r) => r.id);
			expect(ids).not.toContain('passive-1');
			expect(ids).toContain('active-1');
			expect(ids).toContain('heroic-1');
			expect(ids).toContain('feature-1');
			expect(data.title).toBe('技能');

			const activeRow = data.items.find((r) => r.id === 'active-1');
			expect(activeRow.name).toBe('强力打击 Powerful Strike');
			expect(activeRow.cost).toContain('[DEX+INS]');
			expect(activeRow.cost).toContain('HR+4');

			const heroicRow = data.items.find((r) => r.id === 'heroic-1');
			expect(heroicRow.name).toBe('希望 Hope');
			expect(heroicRow.cost).toContain('HR+8 · 光');
		});

		it('derives passive state from the hasRoll / damage / effects fields when explicit passive is absent', () => {
			const implicitPassive = {
				id: 'impl-passive',
				name: 'Lucky',
				type: 'skill',
				system: { hasRoll: { value: false }, useWeapon: { accuracy: false }, damage: { hasDamage: false }, effects: { entries: [] } },
			};
			const actor = makeActor({ items: [implicitPassive] });
			expect(buildSkillData(actor).items).toEqual([]);
		});
	});

	// -----------------------------------------------------------------------
	// 6. Inventory category
	// -----------------------------------------------------------------------

	describe('inventory category', () => {
		it('shows IP X/Y in the title and per-item IP cost', () => {
			const tonic = makeConsumable('c-tonic', 'Tonic', 'tonic', { ipCost: 3, quantity: 2 });
			const actor = makeActor({ items: [tonic], ip: { value: 2, max: 6 } });
			const data = buildInventoryData(actor);
			expect(data.title).toBe('库存 (IP 2/6)');
			expect(data.items).toHaveLength(1);
			const row = data.items[0];
			expect(row.name).toBe('回复剂 Tonic');
			expect(row.cost).toContain('IP 3');
			expect(row.cost).toContain('×2');
			expect(row.cost).toContain('火');
		});

		it('omits the IP suffix when the actor has no ip resource', () => {
			const tonic = makeConsumable('c-tonic', 'Tonic', 'tonic');
			const actor = makeActor({ items: [tonic] });
			delete actor.system.resources.ip;
			expect(buildInventoryData(actor).title).toBe('库存');
		});
	});

	// -----------------------------------------------------------------------
	// 7. Action category
	// -----------------------------------------------------------------------

	describe('action category', () => {
		it('lists Guard, Hinder, Study, Equipment and Objective for players', () => {
			const data = buildActionData(makeActor(), { isGM: false });
			const names = data.items.map((r) => r.name);
			expect(names).toEqual(['防御 Guard', '阻碍 Hinder', '研究 Study', '换装 Equipment', '推进目标 Objective']);
			expect(names.some((n) => n.includes('随机目标'))).toBe(false);
			const guard = data.items.find((r) => r._action === 'guard');
			expect(guard._active).toBe(false);
			expect(guard.cost).toBe('进入防御姿态');
		});

		it('reflects the active Guard status', () => {
			const actor = makeActor({ guard: true });
			const guard = buildActionData(actor).items.find((r) => r._action === 'guard');
			expect(guard._active).toBe(true);
			expect(guard.cost).toBe('已激活');
			expect(guard.isExhausted).toBe(true);
		});

		it('includes 随机目标 only for the GM', () => {
			globalThis.game = { system: { id: 'projectfu' }, user: { isGM: true } };
			const gmData = buildActionData(makeActor(), { isGM: true });
			expect(gmData.items.some((r) => r.name === '随机目标')).toBe(true);

			globalThis.game.user.isGM = false;
			const playerData = buildActionData(makeActor(), { isGM: false });
			expect(playerData.items.some((r) => r.name === '随机目标')).toBe(false);
			// and the adapter's submenu wiring reads the live GM flag
			const adapter = { ...ProjectFuAdapterCoreMixin };
			globalThis.game.user.isGM = true;
			return adapter.getSubMenuData(makeActor(), 'menu-action').then((data) => {
				expect(data.items.some((r) => r.name === '随机目标')).toBe(true);
			});
		});

		it('delegates standard conflict actions to ActionHandler.handleAction', async () => {
			const calls = [];
			globalThis.game = {
				system: { id: 'projectfu' },
				projectfu: {
					ActionHandler: class {
						constructor(actor) {
							this.actor = actor;
						}
						async handleAction(action, shift) {
							calls.push([action, shift]);
						}
					},
				},
			};
			const adapter = { ...ProjectFuAdapterCoreMixin };
			await adapter.useItem(makeActor(), 'ff:action:hinder', { shiftKey: false });
			await adapter.useItem(makeActor(), 'ff:action:guard', { shiftKey: true });
			expect(calls).toEqual([
				['hinder', false],
				['guard', true],
			]);
		});

		it('picks a random non-defeated friendly PC combatant for 随机目标', () => {
			const makeCombatant = (id, type, { defeated = false, disposition = 1 } = {}) => ({
				id,
				isDefeated: defeated,
				actor: { type, name: id },
				token: { id: `tok-${id}`, disposition },
			});
			const combat = {
				combatants: [
					makeCombatant('p1', 'character'),
					makeCombatant('p2', 'character', { defeated: true }),
					makeCombatant('p3', 'character'),
					makeCombatant('e1', 'npc', { disposition: -1 }),
				],
			};
			expect(pickRandomFriendlyTarget(combat, () => 0).combatant.id).toBe('p1');
			expect(pickRandomFriendlyTarget(combat, () => 0.99).combatant.id).toBe('p3');
			// defeated PCs and hostile NPCs are never candidates
			const onlyDefeated = { combatants: [makeCombatant('p2', 'character', { defeated: true })] };
			expect(pickRandomFriendlyTarget(onlyDefeated, () => 0)).toBeNull();
		});
	});

	// -----------------------------------------------------------------------
	// 8. Check category
	// -----------------------------------------------------------------------

	describe('check category', () => {
		it('lists the four quick checks in Chinese and marks them non-favoritable', () => {
			const data = buildCheckData(makeActor());
			expect(data.title).toBe('检定');
			expect(data.items.map((r) => r.name)).toEqual(['属性检定', '开放检定', '团队检定', '先攻检定']);
			for (const row of data.items) {
				expect(row.favoritable).toBe(false);
			}
		});

		it('routes check clicks to CheckPrompt / Checks.groupCheck', async () => {
			const calls = [];
			const fakeCheckPrompt = {
				attributeCheck: vi.fn((actor) => calls.push(['attributeCheck', actor])),
				openCheck: vi.fn((actor) => calls.push(['openCheck', actor])),
				groupCheck: vi.fn((actor) => calls.push(['groupCheck', actor])),
			};
			const fakeChecks = { groupCheck: vi.fn((actor, cb) => calls.push(['initiative', actor, typeof cb])) };
			const fakeGroupCheck = { initInitiativeCheck: {} };

			vi.resetModules();
			vi.doMock('../../module/checks/check-prompt.mjs', () => ({ CheckPrompt: fakeCheckPrompt }));
			vi.doMock('../../module/checks/checks.mjs', () => ({ Checks: fakeChecks }));
			vi.doMock('../../module/checks/group-check.mjs', () => ({ GroupCheck: fakeGroupCheck }));

			const mod = await import('../../module/host-adapters/niks-action-hud.mjs?checks=mock');
			const adapter = { ...mod.ProjectFuAdapterCoreMixin };
			const actor = makeActor();
			await adapter.useItem(actor, 'ff:check:attribute', null);
			await adapter.useItem(actor, 'ff:check:open', null);
			await adapter.useItem(actor, 'ff:check:group', null);
			await adapter.useItem(actor, 'ff:check:initiative', null);

			expect(calls.map((c) => c[0])).toEqual(['attributeCheck', 'openCheck', 'groupCheck', 'initiative']);
			expect(fakeChecks.groupCheck).toHaveBeenCalledWith(actor, fakeGroupCheck.initInitiativeCheck);

			vi.doUnmock('../../module/checks/check-prompt.mjs');
			vi.doUnmock('../../module/checks/checks.mjs');
			vi.doUnmock('../../module/checks/group-check.mjs');
			vi.resetModules();
		});
	});

	// -----------------------------------------------------------------------
	// 9. End Turn bridge
	// -----------------------------------------------------------------------

	describe('endTurn bridge', () => {
		it('calls combat.endTurn(activeCombatant) instead of combat.nextTurn()', async () => {
			const active = {
				id: 'combatant-1',
				actorId: 'actor-1',
				actor: { id: 'actor-1', type: 'character', isOwner: true },
				testUserPermission: () => true,
			};
			const combat = {
				started: true,
				combatant: active,
				endTurn: vi.fn().mockResolvedValue('ended'),
				nextTurn: vi.fn(),
			};
			globalThis.game = {
				system: { id: 'projectfu' },
				user: { id: 'user-1', isGM: false },
				combat,
			};
			globalThis.ui = { notifications: { warn: vi.fn() } };

			const result = await bridgeEndTurn('actor-1', null);
			expect(result).toBe('ended');
			expect(combat.endTurn).toHaveBeenCalledWith(active);
			expect(combat.nextTurn).not.toHaveBeenCalled();
			delete globalThis.ui;
		});

		it('refuses when the active combatant belongs to someone else', async () => {
			const active = {
				id: 'combatant-2',
				actorId: 'actor-2',
				actor: { id: 'actor-2', type: 'npc', isOwner: false },
				testUserPermission: () => false,
			};
			const combat = { started: true, combatant: active, endTurn: vi.fn(), nextTurn: vi.fn() };
			globalThis.game = { system: { id: 'projectfu' }, user: { id: 'user-1', isGM: false }, combat };
			globalThis.ui = { notifications: { warn: vi.fn() } };

			const result = await bridgeEndTurn('actor-2', null);
			expect(result).toBe(false);
			expect(combat.endTurn).not.toHaveBeenCalled();
			expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining('权限'));
			delete globalThis.ui;
		});

		it('installs a global ActionHUD.endTurn wrapper that routes to the bridge', async () => {
			const active = {
				id: 'c-active',
				actorId: 'actor-1',
				actor: { id: 'actor-1', type: 'character', isOwner: true },
				testUserPermission: () => true,
			};
			const combat = { started: true, combatant: active, endTurn: vi.fn().mockResolvedValue('ok'), nextTurn: vi.fn() };
			const original = vi.fn();
			globalThis.window.ActionHUD = { adapter: null, endTurn: original };
			const { api } = createMockModuleApi();
			const entry = makeModuleEntry();
			entry.api = api;
			setModules(new Map([[NAH_MODULE_ID, entry]]));
			globalThis.game.user = { id: 'u', isGM: true };
			globalThis.game.combat = combat;

			registerNiksActionHudAdapter();
			const result = await globalThis.window.ActionHUD.endTurn('actor-1', null);
			expect(result).toBe('ok');
			expect(combat.endTurn).toHaveBeenCalledWith(active);
			expect(combat.nextTurn).not.toHaveBeenCalled();
			expect(original).not.toHaveBeenCalled();
		});

		it('delegates to the original endTurn when the active system is not projectfu', async () => {
			const original = vi.fn().mockReturnValue('orig');
			globalThis.window.ActionHUD = { adapter: null, endTurn: original };
			const { api } = createMockModuleApi();
			const entry = makeModuleEntry();
			entry.api = api;
			setModules(new Map([[NAH_MODULE_ID, entry]]));
			registerNiksActionHudAdapter();
			// Flip the system after registration
			globalThis.game.system.id = 'dnd5e';
			await globalThis.window.ActionHUD.endTurn('x', null);
			expect(original).toHaveBeenCalledWith('x', null);
		});
	});

	// -----------------------------------------------------------------------
	// 10. Target lock readout
	// -----------------------------------------------------------------------

	describe('target lock readout', () => {
		function makeTargetGame({ isGM, targets, adversary }) {
			return {
				system: { id: 'projectfu' },
				user: { isGM, targets },
				projectfu: {
					party: {
						getActiveModel: () => ({
							getAdversary: (uuid) => (uuid === 'Actor.npc-1' ? adversary : undefined),
						}),
					},
				},
			};
		}

		const sceneTarget = {
			actor: {
				id: 'npc-1',
				uuid: 'Actor.npc-1',
				name: 'Flan',
				type: 'npc',
				resolveUuid: () => 'Actor.npc-1',
				system: { attributes: { def: { current: 14 }, mdef: { current: 7 } } },
			},
		};

		it('returns null when nobody is targeted', () => {
			const gameObj = makeTargetGame({ isGM: true, targets: [] });
			expect(buildTargetLockReadout(gameObj)).toBeNull();
		});

		it('shows revealed DEF/MDEF for the GM', () => {
			const gameObj = makeTargetGame({ isGM: true, targets: [sceneTarget], adversary: { uuid: 'Actor.npc-1', study: 0 } });
			const readout = buildTargetLockReadout(gameObj);
			expect(readout).toMatchObject({ targetName: 'Flan', defense: '14', mdef: '7', revealed: true });
			expect(readout.text).toBe('目标：Flan · DEF 14 / MDEF 7');
		});

		it('masks unrevealed DEF/MDEF for players (study none)', () => {
			const gameObj = makeTargetGame({ isGM: false, targets: [sceneTarget], adversary: { uuid: 'Actor.npc-1', study: 0 } });
			const readout = buildTargetLockReadout(gameObj);
			expect(readout.revealed).toBe(false);
			expect(readout.defense).toBe('?');
			expect(readout.mdef).toBe('?');
		});

		it('reveals DEF/MDEF for players once the party has studied the adversary', () => {
			const gameObj = makeTargetGame({ isGM: false, targets: [sceneTarget], adversary: { uuid: 'Actor.npc-1', study: 12 } });
			const readout = buildTargetLockReadout(gameObj);
			expect(readout.revealed).toBe(true);
			expect(readout.defense).toBe('14');
			expect(readout.mdef).toBe('7');
		});

		it('never leaks stats for an adversary unknown to the party', () => {
			const gameObj = makeTargetGame({ isGM: false, targets: [sceneTarget], adversary: undefined });
			const readout = buildTargetLockReadout(gameObj);
			expect(readout.revealed).toBe(false);
			expect(readout.defense).toBe('?');
		});
	});

	// -----------------------------------------------------------------------
	// 11. Tooltip + quick-slot uses + CSS / wiring sanity
	// -----------------------------------------------------------------------

	describe('tooltips & quick-slot uses', () => {
		it('builds a structured tooltip for a weapon row', async () => {
			const sword = makeWeapon('w-sword', 'Rapier', 'rapier', { accuracy: 1, damage: 5 });
			const actor = makeActor({ items: [sword], equipped: { mainHand: 'w-sword' } });
			const adapter = { ...ProjectFuAdapterCoreMixin };
			const tip = await adapter.buildTooltipData(actor, sword, { itemId: 'w-sword', category: 'attack' });
			expect(tip).toBeTruthy();
			expect(tip.name).toBe('细剑 Rapier');
			expect(tip.specs).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ label: '命中', value: '[DEX+MIG]+1' }),
					expect.objectContaining({ label: '伤害', value: 'HR+5 · 物理' }),
				]),
			);
		});

		it('reports quick-slot uses for consumables (IP) and spells (MP, exhausted)', () => {
			const tonic = makeConsumable('c-tonic', 'Tonic', 'tonic', { ipCost: 3 });
			const spell = makeSpell('s-fire', 'Fire', 'fire', { mpCost: 9 });
			const actor = makeActor({ items: [tonic, spell], mp: { value: 2, max: 20 } });
			const adapter = { ...ProjectFuAdapterCoreMixin };
			expect(adapter.getFavoriteUses(actor, 'c-tonic', tonic)).toMatchObject({ label: '3 IP', isExhausted: false });
			expect(adapter.getFavoriteUses(actor, 's-fire', spell)).toMatchObject({ label: 'MP 9', isExhausted: true });
		});
	});

	describe('styles & wiring', () => {
		it('registers 06-nah-spira.css in the Spira Slate index in order', () => {
			const indexCss = readFileSync(path.join(WORKTREE_ROOT, 'styles/css/spira-slate/index.css'), 'utf8');
			expect(indexCss).toContain("@import './06-nah-spira.css';");
			expect(indexCss.indexOf('06-nah-spira.css')).toBeLessThan(indexCss.indexOf('07-battle-bar.css'));
			expect(indexCss.indexOf('05-chat-combat-hud.css')).toBeLessThan(indexCss.indexOf('06-nah-spira.css'));
		});

		it('keeps 06-nah-spira.css scoped to #nah-* / target pill with 0px radii', () => {
			const css = readFileSync(path.join(WORKTREE_ROOT, 'styles/css/spira-slate/06-nah-spira.css'), 'utf8');
			expect(css).toContain('#nah-dock');
			expect(css).toContain('#nah-submenu-container');
			expect(css).toContain('#nah-tooltip');
			expect(css).toContain('border-radius: 0 !important');
			expect(css).toContain('--ffx-frame-mid');
			expect(css).toContain('--ffx-gold');
			expect(css).toContain('#ff-nah-target-pill');
			// no rule should target generic selectors outside the HUD namespace
			const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
			// extract top-level selector preludes: text after `}` (or start) up to the next `{`
			const preludes = [];
			let depth = 0;
			let buffer = '';
			for (const ch of stripped) {
				if (ch === '{') {
					if (depth === 0) preludes.push(buffer.trim());
					depth += 1;
					buffer = '';
				} else if (ch === '}') {
					depth = Math.max(0, depth - 1);
					buffer = '';
				} else if (depth === 0) {
					buffer += ch;
				}
			}
			let checked = 0;
			for (const prelude of preludes) {
				if (!prelude || prelude.startsWith('@')) continue;
				// Split the selector list only on top-level commas (functional pseudos like
				// `:is(a, b)` contain commas of their own).
				const selectors = [];
				let depth = 0;
				let cur = '';
				for (const ch of prelude) {
					if (ch === '(') depth += 1;
					else if (ch === ')') depth = Math.max(0, depth - 1);
					if (ch === ',' && depth === 0) {
						selectors.push(cur.trim());
						cur = '';
					} else {
						cur += ch;
					}
				}
				selectors.push(cur.trim());
				for (const selector of selectors.filter(Boolean)) {
					if (selector.includes(':is(') || selector.includes(':not(')) continue; // grouped namespace selectors
					checked += 1;
					const scoped = selector.startsWith('#nah-')
						|| selector.startsWith('#ff-nah-target-pill')
						|| selector.startsWith('#nah-dock')
						|| selector.startsWith('body:has(#ff-battle-bar');
					expect(scoped, `selector outside HUD namespace: ${selector}`).toBe(true);
				}
			}
			expect(checked).toBeGreaterThan(20);
		});

		it('wires registerNiksActionHudAdapter() into module/projectfu.mjs init', () => {
			const src = readFileSync(path.join(WORKTREE_ROOT, 'module/projectfu.mjs'), 'utf8');
			expect(src).toContain("import { registerNiksActionHudAdapter } from './host-adapters/niks-action-hud.mjs';");
			expect(src).toContain('registerNiksActionHudAdapter();');
		});

		it('returns all 6 canonical FinalFall categories from getActionCategories() regardless of customMenu', () => {
			const cats = ProjectFuAdapterCoreMixin.getActionCategories();
			expect(cats.map((c) => c.id)).toEqual([
				'menu-attack',
				'menu-spell',
				'menu-skill',
				'menu-inventory',
				'menu-action',
				'menu-check',
			]);
			expect(cats.map((c) => c.label)).toEqual([
				'攻击',
				'咒语',
				'技能',
				'库存',
				'动作',
				'检定',
			]);
			expect(cats.every((c) => c.type === 'submenu' && c.cssClass === `btn-${c.id}`)).toBe(true);
		});
	});
});
