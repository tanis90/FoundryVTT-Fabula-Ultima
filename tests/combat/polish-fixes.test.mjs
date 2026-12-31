import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../module/helpers/inline-helper.mjs', () => ({
	InlineSourceInfo: class InlineSourceInfo {
		static fromObject(v) { return v; }
		resolveItem() { return null; }
		resolveActor() { return null; }
	},
}));

const ROOT = resolve(process.cwd());

function ensureMinimalFoundryGlobals() {
	if (!globalThis.Hooks) {
		const handlers = new Map();
		globalThis.Hooks = {
			on(event, fn) {
				if (!handlers.has(event)) handlers.set(event, []);
				handlers.get(event).push(fn);
			},
			callAll(event, ...args) {
				for (const fn of handlers.get(event) ?? []) fn(...args);
			},
			__handlers: handlers,
		};
	}
	if (!globalThis.foundry) {
		globalThis.foundry = {
			utils: {
				deepClone: (v) => structuredClone(v),
			},
			applications: {
				api: {},
				ux: { TextEditor: { implementation: { enrichHTML: async (s) => s } } },
				handlebars: { renderTemplate: async () => '' },
			},
		};
	}
	if (!globalThis.canvas) {
		globalThis.canvas = { tokens: { controlled: [] } };
	}
	if (!globalThis.ui) {
		globalThis.ui = { notifications: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } };
	}
}

describe('FinalFall combat polish fixes', () => {
	beforeEach(() => {
		ensureMinimalFoundryGlobals();
		globalThis.Hooks.__handlers?.clear?.();
		globalThis.canvas.tokens.controlled = [];
	});

	it('cn.json removes raw HTML from ChatApplyDamageTooltip and @EFFECT tokens from Guard/Hinder rules', () => {
		const cn = JSON.parse(readFileSync(resolve(ROOT, 'lang/cn.json'), 'utf8'));
		const en = JSON.parse(readFileSync(resolve(ROOT, 'lang/en.json'), 'utf8'));
		expect(cn.FU.ChatApplyDamageTooltip).not.toMatch(/<\/?(?:strong|br|b|i)\b/i);
		expect(cn.FU.ChatApplyDamageTooltip).toContain('{amount}');
		expect(cn.FU.ChatApplyDamageTooltip).toContain('{type}');
		expect(cn.FU.GuardRule).not.toContain('@EFFECT[');
		expect(cn.FU.GuardRule).toContain('掩护');
		expect(cn.FU.HinderRule).not.toContain('@EFFECT[');
		expect(cn.FU.GuardActivated).toBeTruthy();
		expect(cn.FU.GuardDeactivated).toBeTruthy();
		expect(en.FU.GuardActivated).toBeTruthy();
		expect(en.FU.GuardDeactivated).toBeTruthy();
	});

	it('normalizeStatusImg resolves relative styles/ paths under systems/projectfu/', async () => {
		const { normalizeStatusImg } = await import('../../module/combat-ui/battle-bar.mjs');
		expect(normalizeStatusImg('styles/static/statuses/Guard.webp')).toBe('systems/projectfu/styles/static/statuses/Guard.webp');
		expect(normalizeStatusImg('systems/projectfu/styles/static/statuses/Guard.webp')).toBe('systems/projectfu/styles/static/statuses/Guard.webp');
		expect(normalizeStatusImg('')).toBe('icons/svg/mystery-man.svg');
		expect(normalizeStatusImg('https://example.com/icon.png')).toBe('https://example.com/icon.png');
	});

	it('Pipeline.getSingleTarget prefers game.user.targets when no explicit data-id is present and unwraps TokenDocument', async () => {
		const enemyActor = { id: 'npc-1', name: 'FU 测试 NPC', isCharacterType: false };
		const pcActor = { id: 'pc-1', name: '验收红魔', isCharacterType: true };
		globalThis.canvas.tokens.controlled = [{ document: { actor: pcActor } }];
		globalThis.game = {
			user: {
				isGM: true,
				targets: new Set([{ actor: enemyActor }]),
			},
			i18n: { has: () => false, localize: (k) => k },
		};
		globalThis.fromUuidSync = (uuid) => {
			if (uuid === 'Scene.1.Token.9') return { documentName: 'Token', actor: enemyActor };
			if (uuid === 'Actor.pc-1') return pcActor;
			return null;
		};
		const { Pipeline } = await import('../../module/pipelines/pipeline.mjs');

		const noIdEvent = { target: { closest: () => ({ dataset: {} }) } };
		expect(await Pipeline.getSingleTarget(noIdEvent)).toEqual([enemyActor]);

		const tokenEvent = { target: { closest: () => ({ dataset: { id: 'Scene.1.Token.9' } }) } };
		expect(await Pipeline.getSingleTarget(tokenEvent)).toEqual([enemyActor]);

		globalThis.game.user.targets = new Set();
		expect(await Pipeline.getSingleTarget(noIdEvent)).toEqual([pcActor]);
	});

	it('updateTurnBar and deleteCombat hook cleanly remove stale #ff-nah-turn-bar and #ff-nah-target-pill', async () => {
		const elements = new Map();
		const dock = {
			id: 'nah-dock',
			children: [],
			appendChild(el) {
				el.parentElement = dock;
				elements.set(el.id, el);
				this.children.push(el);
			},
		};
		elements.set('nah-dock', dock);
		const makeEl = (tag) => {
			const el = {
				tagName: tag.toUpperCase(),
				id: '',
				className: '',
				dataset: {},
				textContent: '',
				innerHTML: '',
				title: '',
				parentElement: null,
				addEventListener: vi.fn(),
				appendChild(child) { child.parentElement = el; },
				remove() {
					elements.delete(el.id);
					el.parentElement = null;
				},
			};
			return el;
		};
		globalThis.document = {
			getElementById: (id) => elements.get(id) ?? null,
			createElement: makeEl,
			body: dock,
			documentElement: dock,
		};

		const turnBar = makeEl('div');
		turnBar.id = 'ff-nah-turn-bar';
		dock.appendChild(turnBar);
		const targetPill = makeEl('div');
		targetPill.id = 'ff-nah-target-pill';
		dock.appendChild(targetPill);

		globalThis.game = {
			system: { id: 'projectfu' },
			user: { isGM: true, targets: new Set() },
			combat: { id: 'c1', started: true, ended: true, combatants: [] },
			combats: { active: { id: 'c1', started: true, ended: true, combatants: [] } },
		};

		const { __updateTurnBarForTests, __armTargetReadoutForTests } = await import('../../module/host-adapters/niks-action-hud.mjs');
		__updateTurnBarForTests(globalThis.game);
		expect(elements.has('ff-nah-turn-bar')).toBe(false);

		dock.appendChild(turnBar);
		__armTargetReadoutForTests(globalThis);
		globalThis.Hooks.callAll('deleteCombat');
		expect(elements.has('ff-nah-turn-bar')).toBe(false);
		expect(elements.has('ff-nah-target-pill')).toBe(false);
	});
});
