import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

import {
	BATTLE_BAR_AFFINITY_TYPES,
	BATTLE_BAR_TEMPLATE,
	adjustHexColor,
	buildBattleBarContext,
	buildEnemyAffinities,
	buildTrackContext,
	buildWedgePath,
} from '../../module/combat-ui/battle-bar.mjs';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const WORKTREE_ROOT = path.resolve(import.meta.dirname, '..', '..');

function makeEffects(list) {
	return list.map((e) => ({ id: e.id ?? `eff-${e.name}`, name: e.name, img: e.img ?? 'icons/svg/aura.svg', disabled: e.disabled ?? false, suppressed: e.suppressed ?? false }));
}

function makeActor({ id = 'a1', name = 'Actor', type = 'npc', affinities = {}, hp = { value: 10, max: 10 }, mp = { value: 8, max: 8 }, ip = { value: 0, max: 0 }, effects = [], statuses = [], isOwner = false } = {}) {
	const statusSet = new Set(statuses);
	return {
		id,
		uuid: `Actor.${id}`,
		name,
		type,
		img: `img/${id}.png`,
		isOwner,
		resolveUuid() {
			return `Actor.${id}`;
		},
		statuses: {
			has: (key) => statusSet.has(key),
		},
		system: {
			affinities,
			resources: {
				hp: { value: hp.value, max: hp.max, inCrisis: hp.value <= hp.max / 2 },
				mp: { value: mp.value, max: mp.max },
				ip: { value: ip.value, max: ip.max },
			},
		},
		get temporaryEffects() {
			return makeEffects(effects);
		},
	};
}

function makeCombatant({ id = 'c1', actor = null, faction = 'hostile', hidden = false, isDefeated = false, isOwner = false, token = {}, totalTurns = 1 } = {}) {
	return {
		id,
		name: actor?.name ?? id,
		actorId: actor?.id ?? '',
		actor,
		token: { id: `tok-${id}`, isMissing: false, isTargeted: token.isTargeted ?? false, ...token },
		faction,
		hidden,
		isDefeated,
		isOwner,
		totalTurns,
	};
}

function makeCombat({ combatants = [], started = true, round = 1, currentTurn = 'friendly', activeCombatantId = null, tracks = [], rounds = {} } = {}) {
	const byId = new Map(combatants.map((c) => [c.id, c]));
	const active = activeCombatantId ? byId.get(activeCombatantId) : null;
	return {
		id: 'combat-1',
		started,
		round,
		combatants: { contents: combatants, get: (id) => byId.get(id), [Symbol.iterator]: () => combatants[Symbol.iterator]() },
		combatant: active,
		system: { currentTurn, activeCombatant: activeCombatantId, tracks, rounds },
		isTurnStarted: Boolean(active),
		getCurrentTurn: () => currentTurn,
		countTurnsLeft: () => {
			const taken = {};
			for (const id of rounds[round] ?? []) taken[id] = (taken[id] ?? 0) + 1;
			return Object.fromEntries(combatants.map((c) => [c.id, c.totalTurns - (taken[c.id] ?? 0)]));
		},
	};
}

function makePartyModel({ adversaries = [] } = {}) {
	return {
		adversaries,
		getAdversary(uuid) {
			return this.adversaries.find((a) => a.uuid === uuid);
		},
	};
}

/** A simple resolveStudy injection mirroring StudyRollHandler thresholds (0 / 4 / 10). */
function resolveStudy(value) {
	if (value >= 10) return 'detailed';
	if (value >= 4) return 'complete';
	if (value >= 1) return 'basic';
	return 'none';
}

function affinitiesOf(map) {
	return Object.fromEntries(BATTLE_BAR_AFFINITY_TYPES.map((type) => [type, { current: map[type] ?? 0 }]));
}

// ---------------------------------------------------------------------------
// buildBattleBarContext
// ---------------------------------------------------------------------------

describe('buildBattleBarContext', () => {
	it('returns visible: false for null / undefined combat', () => {
		expect(buildBattleBarContext(null).visible).toBe(false);
		expect(buildBattleBarContext(undefined).visible).toBe(false);
		const ctx = buildBattleBarContext(null);
		expect(ctx.enemies).toEqual([]);
		expect(ctx.allies).toEqual([]);
		expect(ctx.tracks).toEqual([]);
		expect(ctx.hasPartyModel).toBe(false);
	});

	it('splits combatants into hostile and friendly factions, with active first', () => {
		const enemyA = makeActor({ id: 'e1', name: '哥布林', type: 'npc' });
		const enemyB = makeActor({ id: 'e2', name: '史莱姆', type: 'npc' });
		const allyA = makeActor({ id: 'p1', name: '蒂达', type: 'character' });
		const combat = makeCombat({
			combatants: [
				makeCombatant({ id: 'c1', actor: enemyA, faction: 'hostile' }),
				makeCombatant({ id: 'c2', actor: enemyB, faction: 'hostile' }),
				makeCombatant({ id: 'c3', actor: allyA, faction: 'friendly', totalTurns: 1 }),
			],
			activeCombatantId: 'c2',
			currentTurn: 'hostile',
		});

		const ctx = buildBattleBarContext(combat, { isGM: true, partyModel: makePartyModel() });
		expect(ctx.visible).toBe(true);
		expect(ctx.started).toBe(true);
		expect(ctx.round).toBe(1);
		expect(ctx.currentTurn).toBe('hostile');
		expect(ctx.turnStarted).toBe(true);
		expect(ctx.activeCombatantId).toBe('c2');
		expect(ctx.enemies.map((e) => e.name)).toEqual(['史莱姆', '哥布林']);
		expect(ctx.enemies[0].isActive).toBe(true);
		expect(ctx.allies.map((a) => a.name)).toEqual(['蒂达']);
		expect(ctx.allies[0].isActive).toBe(false);
	});

	it('filters hidden combatants for players but keeps them for the GM', () => {
		const enemy = makeActor({ id: 'e1', name: '潜伏者', type: 'npc' });
		const ally = makeActor({ id: 'p1', name: '露露', type: 'character' });
		const combat = makeCombat({
			combatants: [
				makeCombatant({ id: 'c1', actor: enemy, faction: 'hostile', hidden: true }),
				makeCombatant({ id: 'c2', actor: ally, faction: 'friendly', hidden: true }),
			],
		});

		const playerCtx = buildBattleBarContext(combat, { isGM: false, partyModel: makePartyModel() });
		expect(playerCtx.enemies).toHaveLength(0);
		expect(playerCtx.allies).toHaveLength(0);

		const gmCtx = buildBattleBarContext(combat, { isGM: true, partyModel: makePartyModel() });
		expect(gmCtx.enemies).toHaveLength(1);
		expect(gmCtx.allies).toHaveLength(1);
		expect(gmCtx.enemies[0].isHidden).toBe(true);
	});

	it('computes elite/champion multi-turn counts and turn badge states', () => {
		const elite = makeActor({ id: 'e1', name: '精英魔物', type: 'npc' });
		const champion = makeActor({ id: 'e2', name: '冠军魔物', type: 'npc' });
		const ally = makeActor({ id: 'p1', name: '优娜', type: 'character' });
		const combat = makeCombat({
			combatants: [
				makeCombatant({ id: 'c1', actor: elite, faction: 'hostile', totalTurns: 2 }),
				makeCombatant({ id: 'c2', actor: champion, faction: 'hostile', totalTurns: 4 }),
				makeCombatant({ id: 'c3', actor: ally, faction: 'friendly', totalTurns: 1 }),
			],
			currentTurn: 'hostile',
			activeCombatantId: 'c1',
			rounds: { 1: ['c3'] },
		});

		const ctx = buildBattleBarContext(combat, { isGM: true, partyModel: makePartyModel() });
		const eliteRow = ctx.enemies.find((e) => e.id === 'c1');
		const championRow = ctx.enemies.find((e) => e.id === 'c2');
		const allyRow = ctx.allies.find((a) => a.id === 'c3');

		expect(eliteRow.totalTurns).toBe(2);
		expect(eliteRow.turnsLeft).toBe(2);
		expect(eliteRow.turnBadgeState).toBe('active');
		expect(eliteRow.turnBadge.label).toBe('■ 结束回合');
		expect(eliteRow.turnBadge.pips).toEqual([{ filled: true }, { filled: true }]);

		expect(championRow.totalTurns).toBe(4);
		expect(championRow.turnsLeft).toBe(4);
		// Another combatant (c1) is already active, so champion waits (flat chip, not clickable start).
		expect(championRow.turnBadgeState).toBe('waiting');
		expect(championRow.turnBadge.isButton).toBe(false);
		expect(championRow.turnBadge.pips).toHaveLength(4);

		expect(allyRow.turnsLeft).toBe(0);
		expect(allyRow.turnBadgeState).toBe('done');
		expect(allyRow.turnBadge.label).toBe('✓ 已行动');
		expect(allyRow.turnBadge.pips).toEqual([]);
	});

	it('distinguishes ready (active faction) vs waiting (off-faction) turn badges with no bare digits', () => {
		const champ = makeActor({ id: 'e1', name: '冠军', type: 'npc' });
		const ally = makeActor({ id: 'p1', name: '优娜', type: 'character' });
		const hostileTurn = makeCombat({
			combatants: [
				makeCombatant({ id: 'c1', actor: champ, faction: 'hostile', totalTurns: 4 }),
				makeCombatant({ id: 'c2', actor: ally, faction: 'friendly', totalTurns: 1 }),
			],
			currentTurn: 'hostile',
			activeCombatantId: null,
		});
		const ctx = buildBattleBarContext(hostileTurn, { isGM: true, partyModel: makePartyModel() });
		expect(ctx.enemies[0].turnBadgeState).toBe('ready');
		expect(ctx.enemies[0].turnBadge.label).toBe('▶ 开始');
		expect(ctx.enemies[0].turnBadge.canStart).toBe(true);
		expect(ctx.enemies[0].turnBadge.isButton).toBe(true);

		expect(ctx.allies[0].turnBadgeState).toBe('waiting');
		expect(ctx.allies[0].turnBadge.label).toBe('⏳ 待命');
		expect(ctx.allies[0].turnBadge.isButton).toBe(false);

		// Neither badge renders a bare digit string.
		expect(ctx.enemies[0].turnBadge.label).not.toMatch(/^\d+$/);
		expect(ctx.allies[0].turnBadge.label).not.toMatch(/^\d+$/);
	});

	it('hides turn counts for unstudied NPCs when a player cannot see them', () => {
		const npc = makeActor({ id: 'e1', name: '未知怪兽', type: 'npc' });
		const combat = makeCombat({
			combatants: [makeCombatant({ id: 'c1', actor: npc, faction: 'hostile', totalTurns: 2 })],
		});
		const ctx = buildBattleBarContext(combat, { isGM: false, partyModel: makePartyModel() });
		expect(ctx.enemies[0].turnBadgeState).toBe('hidden');
		expect(ctx.enemies[0].turnsLeft).toBe(0);
	});

	it('includes active temporary effects and skips disabled / suppressed ones', () => {
		const actor = makeActor({
			id: 'e1',
			name: '敌人',
			type: 'npc',
			effects: [
				{ name: '中毒', img: 'icons/svg/poison.svg' },
				{ name: '眩晕', img: 'icons/svg/daze.svg' },
				{ name: '禁用', img: 'icons/svg/off.svg', disabled: true },
				{ name: '抑制', img: 'icons/svg/suppress.svg', suppressed: true },
			],
		});
		const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor, faction: 'hostile' })] });
		const ctx = buildBattleBarContext(combat, { isGM: true, partyModel: makePartyModel() });
		expect(ctx.enemies[0].statuses.map((s) => s.name)).toEqual(['中毒', '眩晕']);
		expect(ctx.enemies[0].statuses[0]).toMatchObject({ img: 'icons/svg/poison.svg' });
	});
});

// ---------------------------------------------------------------------------
// Enemy affinity reveal matrix
// ---------------------------------------------------------------------------

describe('enemy affinity reveal matrix', () => {
	it('player sees only a mystery count when the enemy is unstudied', () => {
		const enemy = makeActor({
			id: 'e1',
			name: '元素怪',
			type: 'npc',
			affinities: affinitiesOf({ fire: -1, ice: 1, bolt: 2 }),
		});
		const party = makePartyModel({ adversaries: [{ uuid: 'Actor.e1', study: 0, revealed: {} }] });
		const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor: enemy, faction: 'hostile' })] });

		const ctx = buildBattleBarContext(combat, { isGM: false, partyModel: party, resolveStudy });
		const row = ctx.enemies[0];
		expect(row.affinities).toEqual([]);
		// Fixed-width unknown pill: always `?×k`, never leaking which element is non-zero.
		expect(row.mysteryCount).toBe(BATTLE_BAR_AFFINITY_TYPES.length);
		expect(row.showsMystery).toBe(true);
		expect(row.mysteryBadges).toHaveLength(1);
		expect(row.mysteryBadges[0].label).toBe(`?×${BATTLE_BAR_AFFINITY_TYPES.length}`);
	});

	it('player reveals a single affinity after damage (revealed.affinities)', () => {
		const enemy = makeActor({
			id: 'e1',
			name: '元素怪',
			type: 'npc',
			affinities: affinitiesOf({ fire: -1, ice: 1, bolt: 2 }),
		});
		const party = makePartyModel({
			adversaries: [{ uuid: 'Actor.e1', study: 1, revealed: { affinities: { fire: true } } }],
		});
		const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor: enemy, faction: 'hostile' })] });

		const ctx = buildBattleBarContext(combat, { isGM: false, partyModel: party, resolveStudy });
		const row = ctx.enemies[0];
		expect(row.affinities).toHaveLength(1);
		expect(row.affinities[0]).toMatchObject({ type: 'fire', value: -1, code: 'vulnerable', revealed: true });
		expect(row.affinities[0].icon).toBe('fu-fire');
		// 8 unstudied slots remain → `?×8`.
		expect(row.mysteryBadges[0].label).toBe(`?×${BATTLE_BAR_AFFINITY_TYPES.length - 1}`);
	});

	it('player sees all affinities once study result is complete or detailed', () => {
		const enemy = makeActor({
			id: 'e1',
			name: '元素怪',
			type: 'npc',
			affinities: affinitiesOf({ fire: -1, ice: 1, bolt: 2, dark: 3 }),
		});
		for (const study of [4, 10]) {
			const party = makePartyModel({ adversaries: [{ uuid: 'Actor.e1', study, revealed: {} }] });
			const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor: enemy, faction: 'hostile' })] });
			const ctx = buildBattleBarContext(combat, { isGM: false, partyModel: party, resolveStudy });
			const row = ctx.enemies[0];
			expect(row.affinities.map((a) => a.type)).toEqual(['bolt', 'dark', 'fire', 'ice']);
			expect(row.affinities.every((a) => a.revealed)).toBe(true);
			expect(row.affinities.map((a) => a.code)).toEqual(['immune', 'absorb', 'vulnerable', 'resistant']);
			expect(row.showsMystery).toBe(false);
			expect(row.mysteryCount).toBe(0);
			expect(row.isFullyRevealed).toBe(true);
		}
	});

	it('GM sees all non-zero affinities with a revealed flag for player knowledge', () => {
		const enemy = makeActor({
			id: 'e1',
			name: '元素怪',
			type: 'npc',
			affinities: affinitiesOf({ fire: -1, ice: 1, bolt: 2 }),
		});
		const party = makePartyModel({
			adversaries: [{ uuid: 'Actor.e1', study: 1, revealed: { affinities: { fire: true } } }],
		});
		const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor: enemy, faction: 'hostile' })] });

		const ctx = buildBattleBarContext(combat, { isGM: true, partyModel: party, resolveStudy });
		const row = ctx.enemies[0];
		expect(row.affinities).toHaveLength(3);
		const byType = Object.fromEntries(row.affinities.map((a) => [a.type, a]));
		expect(byType.fire.revealed).toBe(true);
		expect(byType.ice.revealed).toBe(false);
		expect(byType.bolt.revealed).toBe(false);
		expect(row.showsMystery).toBe(false);
		expect(row.mysteryBadges).toEqual([]);
	});

	it('never throws when the Party model is null', () => {
		const enemy = makeActor({
			id: 'e1',
			name: '孤零零',
			type: 'npc',
			affinities: affinitiesOf({ fire: -1 }),
		});
		const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor: enemy, faction: 'hostile' })] });

		expect(() => buildBattleBarContext(combat, { isGM: false, partyModel: null, resolveStudy })).not.toThrow();
		expect(() => buildBattleBarContext(combat, { isGM: true, partyModel: null, resolveStudy })).not.toThrow();

		const playerCtx = buildBattleBarContext(combat, { isGM: false, partyModel: null, resolveStudy });
		expect(playerCtx.hasPartyModel).toBe(false);
		expect(playerCtx.enemies[0].affinities).toEqual([]);
		expect(playerCtx.enemies[0].showsMystery).toBe(true);

		const gmCtx = buildBattleBarContext(combat, { isGM: true, partyModel: null, resolveStudy });
		expect(gmCtx.enemies[0].affinities).toHaveLength(1);
		expect(gmCtx.enemies[0].affinities[0].revealed).toBe(false);
	});

	it('never leaks unrevealed values through the player projection even when study is basic', () => {
		const enemy = makeActor({
			id: 'e1',
			name: '神秘生物',
			type: 'npc',
			affinities: affinitiesOf({ light: -1, dark: 3 }),
		});
		const party = makePartyModel({ adversaries: [{ uuid: 'Actor.e1', study: 1, revealed: {} }] });
		const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor: enemy, faction: 'hostile' })] });
		const ctx = buildBattleBarContext(combat, { isGM: false, partyModel: party, resolveStudy });
		const serialized = JSON.stringify(ctx.enemies[0]);
		expect(serialized).not.toContain('light');
		expect(serialized).not.toContain('dark');
		expect(ctx.enemies[0].affinities).toEqual([]);
		expect(ctx.enemies[0].showsMystery).toBe(true);
	});

	it('buildEnemyAffinities handles a missing actor gracefully', () => {
		const result = buildEnemyAffinities({ actor: null, adversary: undefined, isGM: false });
		expect(result.affinities).toEqual([]);
		expect(result.mysteryCount).toBe(BATTLE_BAR_AFFINITY_TYPES.length);
		expect(result.mysteryBadges[0].label).toBe(`?×${BATTLE_BAR_AFFINITY_TYPES.length}`);
	});
});

// ---------------------------------------------------------------------------
// Ally resources
// ---------------------------------------------------------------------------

describe('ally resource projection', () => {
	it('computes HP / MP / IP percentages, inCrisis and isKO', () => {
		const healthy = makeActor({
			id: 'p1',
			name: '蒂达',
			type: 'character',
			hp: { value: 40, max: 50 },
			mp: { value: 20, max: 40 },
			ip: { value: 3, max: 6 },
			statuses: [],
		});
		const crisis = makeActor({
			id: 'p2',
			name: '瓦卡',
			type: 'character',
			hp: { value: 10, max: 50 },
			mp: { value: 0, max: 40 },
			ip: { value: 0, max: 6 },
			statuses: ['crisis'],
		});
		const ko = makeActor({
			id: 'p3',
			name: '基马利',
			type: 'character',
			hp: { value: 0, max: 40 },
			mp: { value: 12, max: 30 },
			ip: { value: 6, max: 6 },
			statuses: ['ko'],
		});

		const combat = makeCombat({
			combatants: [
				makeCombatant({ id: 'c1', actor: healthy, faction: 'friendly' }),
				makeCombatant({ id: 'c2', actor: crisis, faction: 'friendly' }),
				makeCombatant({ id: 'c3', actor: ko, faction: 'friendly', isDefeated: true }),
			],
		});
		const ctx = buildBattleBarContext(combat, { isGM: true, partyModel: makePartyModel() });
		const byId = Object.fromEntries(ctx.allies.map((a) => [a.id, a]));

		expect(byId.c1.hp).toMatchObject({ value: 40, max: 50, pct: 80, inCrisis: false });
		expect(byId.c1.mp).toMatchObject({ value: 20, max: 40, pct: 50 });
		expect(byId.c1.ip).toMatchObject({ value: 3, max: 6, pct: 50 });
		expect(byId.c1.inCrisis).toBe(false);
		expect(byId.c1.isKO).toBe(false);

		expect(byId.c2.inCrisis).toBe(true);
		expect(byId.c2.hp).toMatchObject({ value: 10, max: 50, pct: 20, inCrisis: true });
		expect(byId.c2.mp.pct).toBe(0);

		expect(byId.c3.isKO).toBe(true);
		expect(byId.c3.isDefeated).toBe(true);
		expect(byId.c3.hp.pct).toBe(0);
	});

	it('handles a zero max safely (no NaN percentages)', () => {
		const actor = makeActor({ id: 'p1', name: '无资源', type: 'character', hp: { value: 0, max: 0 }, mp: { value: 0, max: 0 }, ip: { value: 0, max: 0 } });
		const combat = makeCombat({ combatants: [makeCombatant({ id: 'c1', actor, faction: 'friendly' })] });
		const ctx = buildBattleBarContext(combat, { isGM: true, partyModel: makePartyModel() });
		expect(ctx.allies[0].hp.pct).toBe(0);
		expect(Number.isNaN(ctx.allies[0].hp.pct)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Conflict clocks (SVG wedge generation)
// ---------------------------------------------------------------------------

describe('conflict clocks', () => {
	it('buildTrackContext generates one wedge per segment with 0/6, 3/6, 6/6 fills', () => {
		for (const current of [0, 3, 6]) {
			const track = buildTrackContext({ name: '倒计时', current, max: 6 }, 0, { isGM: true });
			expect(track.index).toBe(0);
			expect(track.name).toBe('倒计时');
			expect(track.current).toBe(current);
			expect(track.max).toBe(6);
			expect(track.canEdit).toBe(true);
			expect(track.segments).toHaveLength(6);
			expect(track.segments.filter((s) => s.filled)).toHaveLength(current);
			for (const seg of track.segments) {
				expect(seg.pathData).toMatch(/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+ A [\d.]+ [\d.]+ 0 [01] 1 [\d.]+ [\d.]+ Z$/);
				expect(seg.startAngle).toBeLessThan(seg.endAngle);
			}
			expect(track.isComplete).toBe(current >= 6);
		}
	});

	it('marks GM-only editability', () => {
		const playerTrack = buildTrackContext({ name: '倒计时', current: 2, max: 6 }, 1, { isGM: false });
		expect(playerTrack.canEdit).toBe(false);
		expect(playerTrack.index).toBe(1);
	});

	it('clamps current into [0, max] and survives a null track', () => {
		const over = buildTrackContext({ name: '满', current: 99, max: 4 }, 0, { isGM: true });
		expect(over.current).toBe(4);
		expect(over.isComplete).toBe(true);

		const under = buildTrackContext({ name: '负', current: -5, max: 4 }, 0, { isGM: true });
		expect(under.current).toBe(0);

		const empty = buildTrackContext(null, 0, { isGM: false });
		expect(empty.max).toBe(1);
		expect(empty.segments).toHaveLength(1);
		expect(empty.name.length).toBeGreaterThan(0);
	});

	it('builds a full circle path for a 1-segment clock and guards zero radius', () => {
		const full = buildWedgePath(17, 17, 16, 0, 360);
		expect(full).toContain('A 16 16 0 1 1');
		expect(full.endsWith(' Z')).toBe(true);
		expect(buildWedgePath(17, 17, 0, 0, 60)).toBe('');
		expect(buildWedgePath(17, 17, 16, 0, 0)).toBe('');
	});

	it('maps combat.system.tracks into the context', () => {
		const combat = makeCombat({
			tracks: [
				{ name: '仪式完成', current: 2, max: 6 },
				{ name: '增援抵达', current: 6, max: 6 },
			],
		});
		const ctx = buildBattleBarContext(combat, { isGM: true, partyModel: makePartyModel() });
		expect(ctx.tracks).toHaveLength(2);
		expect(ctx.tracks[0]).toMatchObject({ index: 0, name: '仪式完成', current: 2, max: 6, isComplete: false });
		expect(ctx.tracks[1]).toMatchObject({ index: 1, current: 6, max: 6, isComplete: true });
		expect(ctx.tracks[0].segments).toHaveLength(6);
	});
});

// ---------------------------------------------------------------------------
// Misc helpers, template, CSS & settings contract
// ---------------------------------------------------------------------------

describe('battle bar helpers', () => {
	it('adjustHexColor lightens and darkens', () => {
		expect(adjustHexColor('#000000', 1)).toBe('#ffffff');
		expect(adjustHexColor('#ffffff', -1)).toBe('#000000');
		expect(adjustHexColor('#808080', 0)).toBe('#808080');
	});

	it('exposes the 9 Octopath affinity types in stable order', () => {
		expect(BATTLE_BAR_AFFINITY_TYPES).toEqual(['physical', 'air', 'bolt', 'dark', 'earth', 'fire', 'ice', 'light', 'poison']);
		expect(BATTLE_BAR_TEMPLATE).toBe('systems/projectfu/templates/ui/battle-bar.hbs');
	});

	it('ships a Handlebars template covering both modes and the 3 zones', () => {
		const tpl = readFileSync(path.join(WORKTREE_ROOT, 'templates', 'ui', 'battle-bar.hbs'), 'utf8');
		expect(tpl).toContain('ff-battle-bar');
		expect(tpl).toContain('is-collapsed');
		expect(tpl).toContain('ff-bb-zone-enemies');
		expect(tpl).toContain('ff-bb-zone-center');
		expect(tpl).toContain('ff-bb-zone-allies');
		expect(tpl).toContain('data-action="toggle-collapse"');
		expect(tpl).toContain('data-action="turn-badge"');
		expect(tpl).toContain('data-action="roll-team-init"');
		expect(tpl).toContain('data-action="end-combat"');
		expect(tpl).toContain('data-action="add-track"');
		expect(tpl).toContain('data-action="track-update"');
		expect(tpl).toContain('data-action="track-remove"');
		expect(tpl).toContain('data-action="track-prompt"');
		expect(tpl).toContain('data-action="open-sheet"');
		expect(tpl).toContain('ff-bb-aff');
		expect(tpl).toContain('ff-bb-cta');
		expect(tpl).toContain('ff-bb-pips');
		expect(tpl).toContain('onerror=');
	});

	it('registers the battle-bar stylesheet and enforces 0px corners + stage-centered flex layout', () => {
		const index = readFileSync(path.join(WORKTREE_ROOT, 'styles', 'css', 'spira-slate', 'index.css'), 'utf8');
		expect(index).toContain("@import './07-battle-bar.css';");

		const css = readFileSync(path.join(WORKTREE_ROOT, 'styles', 'css', 'spira-slate', '07-battle-bar.css'), 'utf8');
		expect(css).toContain('#ff-battle-bar');
		expect(css).toContain('position: fixed');
		expect(css).toContain('z-index: 55');
		expect(css).toContain('right: var(--ff-sidebar-w, 438px)');
		expect(css).toContain('display: flex');
		expect(css).toContain('justify-content: center');
		expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('translateX(-50%)');
		expect(css).toContain('border-radius: 0 !important');
		expect(css).toContain('ff-bb-gold-breathe');
		// No literal rounded corners anywhere other than `0`.
		const radiusValues = [...css.matchAll(/border-radius:\s*([^;!]+)/g)].map((m) => m[1].trim());
		expect(radiusValues.length).toBeGreaterThan(0);
		expect(radiusValues.every((v) => v === '0')).toBe(true);
	});

	it('automationSpendResource defaults to true', () => {
		const settingsSource = readFileSync(path.join(WORKTREE_ROOT, 'module', 'settings.js'), 'utf8');
		const match = settingsSource.match(/SETTINGS\.automationSpendResource,\s*\{[\s\S]*?default:\s*(true|false)/);
		expect(match).not.toBeNull();
		expect(match[1]).toBe('true');
	});

	it('registers the template and the battle bar in projectfu.mjs, and stops auto-launching CombatHUD', () => {
		const templates = readFileSync(path.join(WORKTREE_ROOT, 'module', 'helpers', 'templates.mjs'), 'utf8');
		expect(templates).toContain("'systems/projectfu/templates/ui/battle-bar.hbs'");

		const projectfu = readFileSync(path.join(WORKTREE_ROOT, 'module', 'projectfu.mjs'), 'utf8');
		expect(projectfu).toContain("from './combat-ui/battle-bar.mjs'");
		expect(projectfu).toContain('CONFIG.Combat.customHud = true');
		expect(projectfu).toContain('FinalFallBattleBar.initialize()');

		const combat = readFileSync(path.join(WORKTREE_ROOT, 'module', 'ui', 'combat.mjs'), 'utf8');
		expect(combat).not.toMatch(/CombatHUD\.init\(\)/);
	});

	it('formats currentTurnLabel as 我方回合 / 敌方回合 directly', () => {
		const ally = makeActor({ id: 'p1', name: '蒂达', type: 'character' });
		const enemy = makeActor({ id: 'e1', name: '哥布林', type: 'npc' });
		const friendlyCombat = makeCombat({
			combatants: [makeCombatant({ id: 'c1', actor: ally, faction: 'friendly' })],
			currentTurn: 'friendly',
		});
		const hostileCombat = makeCombat({
			combatants: [makeCombatant({ id: 'c2', actor: enemy, faction: 'hostile' })],
			currentTurn: 'hostile',
		});
		expect(buildBattleBarContext(friendlyCombat, { isGM: true, partyModel: makePartyModel() }).currentTurnLabel).toBe('我方回合');
		expect(buildBattleBarContext(hostileCombat, { isGM: true, partyModel: makePartyModel() }).currentTurnLabel).toBe('敌方回合');
	});

	it('computes centerCta for pre-combat, ready-to-start, and active-turn states', () => {
		const ally = makeActor({ id: 'p1', name: '蒂达', type: 'character' });
		const enemy = makeActor({ id: 'e1', name: '哥布林', type: 'npc' });

		const pre = makeCombat({
			combatants: [makeCombatant({ id: 'c1', actor: ally, faction: 'friendly' })],
			started: false,
			round: 0,
			currentTurn: null,
		});
		expect(buildBattleBarContext(pre, { isGM: true, partyModel: makePartyModel() }).centerCta).toMatchObject({
			action: 'start-combat',
			label: '▶ 开始战斗',
			tone: 'go',
			isButton: true,
		});

		const ready = makeCombat({
			combatants: [
				makeCombatant({ id: 'c1', actor: ally, faction: 'friendly' }),
				makeCombatant({ id: 'c2', actor: enemy, faction: 'hostile' }),
			],
			started: true,
			round: 1,
			currentTurn: 'friendly',
			activeCombatantId: null,
		});
		expect(buildBattleBarContext(ready, { isGM: true, partyModel: makePartyModel() }).centerCta).toMatchObject({
			action: 'start-combatant-turn',
			combatantId: 'c1',
			label: '▶ 开始：蒂达',
			tone: 'go',
			isButton: true,
		});

		const active = makeCombat({
			combatants: [
				makeCombatant({ id: 'c1', actor: ally, faction: 'friendly' }),
				makeCombatant({ id: 'c2', actor: enemy, faction: 'hostile' }),
			],
			started: true,
			round: 1,
			currentTurn: 'friendly',
			activeCombatantId: 'c1',
		});
		expect(buildBattleBarContext(active, { isGM: true, partyModel: makePartyModel() }).centerCta).toMatchObject({
			action: 'end-active-turn',
			combatantId: 'c1',
			label: '■ 结束回合 → 敌方回合',
			tone: 'gold',
			isButton: true,
		});
	});
});
