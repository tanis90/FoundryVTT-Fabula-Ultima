/**
 * Final Fantasy X — Spira Slate × Octopath Traveler Top Battle Bar
 *
 * A self-contained 3-zone JRPG battle bar (`#ff-battle-bar`) that renders directly
 * into `document.body` and NEVER depends on `#ui-left` / `#ui-middle` / `#ui-right` /
 * `#hotbar` or `ui.combat` (the ArcaneMap web host exposes `ui.combat` as `{}`).
 *
 * The projection helper `buildBattleBarContext(combat, options)` is completely pure and
 * injectable so Vitest can exercise the reveal matrix, faction splitting, turn badges and
 * conflict-clock geometry without DOM / Canvas.
 */

import { FU, systemPath } from '../helpers/config.mjs';

// Heavy, Foundry-dependent modules (settings.js / checks / socket / party sheet) are resolved
// lazily at runtime so this module can be imported in a Node/Vitest environment for unit tests.
// @type {Promise<Object>|null}
let _runtimeModulesPromise = null;

/**
 * Lazily load the Foundry runtime collaborators once.
 * Each module is wrapped so a partial host (e.g. ArcaneMap web host) never crashes the bar.
 * @returns {Promise<{ Checks: any, GroupCheck: any, MESSAGES: any, FUPartySheet: any }>}
 */
async function loadRuntimeModules() {
	if (!_runtimeModulesPromise) {
		_runtimeModulesPromise = (async () => {
			const safeImport = async (loader, fallback) => {
				try {
					const mod = await loader();
					return mod ?? fallback;
				} catch (err) {
					console.warn('[ff-battle-bar] optional module unavailable', err);
					return fallback;
				}
			};
			const [checksMod, groupCheckMod, socketMod, partyMod] = await Promise.all([
				safeImport(() => import('../checks/checks.mjs'), {}),
				safeImport(() => import('../checks/group-check.mjs'), {}),
				safeImport(() => import('../socket.mjs'), {}),
				safeImport(() => import('../sheets/actor-party-sheet.mjs'), {}),
			]);
			return {
				Checks: checksMod.Checks ?? null,
				GroupCheck: groupCheckMod.GroupCheck ?? null,
				MESSAGES: socketMod.MESSAGES ?? null,
				FUPartySheet: partyMod.FUPartySheet ?? null,
			};
		})();
	}
	return _runtimeModulesPromise;
}

/** Container id in `document.body`. */
export const BATTLE_BAR_ID = 'ff-battle-bar';
/** Handlebars template path (preloaded + also addressable through Foundry's renderTemplate). */
export const BATTLE_BAR_TEMPLATE = 'systems/projectfu/templates/ui/battle-bar.hbs';
/** `sessionStorage` key for the collapsed pill state. */
const COLLAPSED_STORAGE_KEY = 'ff-battle-bar:collapsed';

/** The 9 Octopath-style affinity types, in fixed display order. */
export const BATTLE_BAR_AFFINITY_TYPES = Object.freeze(['physical', 'air', 'bolt', 'dark', 'earth', 'fire', 'ice', 'light', 'poison']);

/** Affinity value → code / short label / full i18n key. */
const AFFINITY_META = Object.freeze({
	'-1': { code: 'vulnerable', labelKey: 'FU.AffinityVulnerable', shortKey: 'FU.AffinityVulnerableAbbr' },
	1: { code: 'resistant', labelKey: 'FU.AffinityResistance', shortKey: 'FU.AffinityResistanceAbbr' },
	2: { code: 'immune', labelKey: 'FU.AffinityImmune', shortKey: 'FU.AffinityImmuneAbbr' },
	3: { code: 'absorb', labelKey: 'FU.AffinityAbsorption', shortKey: 'FU.AffinityAbsorptionAbbr' },
});

/** Maximum revealed affinity badges rendered per enemy row (keeps the row from overflowing). */
const MAX_REVEALED_AFFINITY_BADGES = 6;

/** Fallback labels used when i18n keys are unavailable (Vitest / minimal hosts). */
const FALLBACK_LABELS = Object.freeze({
	ena: '敌方战列',
	ally: '我方战列',
	round: (n) => `第 ${n} 轮`,
	friendlyTurn: '我方回合',
	hostileTurn: '敌方回合',
	preparing: '准备中',
	crisis: '危机',
	ko: '倒下',
	mystery: '?',
	unknownAffinity: '未知亲和',
	rollTeamInit: '团队先攻',
	startCombat: '开始',
	endCombat: '结束',
	addTrack: '+命刻',
	noParty: '尚未在队伍图鉴中记录该敌人',
});

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

/** Localize with a structured fallback so pure unit tests never throw. */
function loc(key, fallback, params) {
	const i18n = globalThis.game?.i18n;
	try {
		if (i18n?.has?.(key)) {
			return params ? i18n.format(key, params) : i18n.localize(key);
		}
	} catch {
		/* ignore */
	}
	if (typeof fallback === 'function') return fallback(params ?? {});
	return fallback ?? key;
}

/** Read a numeric value safely. */
function toNumber(value, fallback = 0) {
	const n = Number(value);
	return Number.isFinite(n) ? n : fallback;
}

/** Clamp helper. */
function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}

/** Parse a `#rrggbb` / `#rgb` color into `[r, g, b]`. */
function parseHexColor(color) {
	const hex = String(color ?? '').trim().replace(/^#/, '');
	if (hex.length === 3) {
		return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16)];
	}
	if (hex.length >= 6) {
		return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
	}
	return [255, 255, 255];
}

/** Hex string helper for SVG attributes. */
function hexOf(rgb) {
	const channel = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
	return `#${channel(rgb[0])}${channel(rgb[1])}${channel(rgb[2])}`;
}

/** Lighten (`amount > 0`) or darken (`amount < 0`) a hex color. */
export function adjustHexColor(color, amount) {
	const [r, g, b] = parseHexColor(color);
	const target = amount >= 0 ? 255 : 0;
	const mix = Math.abs(amount);
	return hexOf([r + (target - r) * mix, g + (target - g) * mix, b + (target - b) * mix]);
}

/**
 * Circular sector (pie wedge) SVG path.
 * Angles are in degrees, clockwise from 12 o'clock (so a full circle starts at top).
 *
 * @param {number} cx
 * @param {number} cy
 * @param {number} radius
 * @param {number} midAngle     Middle angle of the wedge in degrees (0 = top, clockwise).
 * @param {number} sweepAngle   Wedge sweep in degrees.
 * @returns {string} SVG `d` attribute (empty string for non-positive radius).
 */
export function buildWedgePath(cx, cy, radius, midAngle, sweepAngle) {
	if (!(radius > 0) || !Number.isFinite(midAngle) || !Number.isFinite(sweepAngle) || sweepAngle <= 0) {
		return '';
	}
	const r = radius;
	const startDeg = midAngle - sweepAngle / 2;
	const endDeg = midAngle + sweepAngle / 2;
	const point = (deg) => {
		const rad = ((deg - 90) * Math.PI) / 180;
		return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
	};
	const [sx, sy] = point(startDeg);
	const [ex, ey] = point(endDeg);
	const fmt = (n) => Number(n.toFixed(3));
	if (sweepAngle >= 359.999) {
		// Full circle: draw two half arcs.
		const [hx, hy] = point(startDeg + 180);
		return `M ${fmt(sx)} ${fmt(sy)} A ${r} ${r} 0 1 1 ${fmt(hx)} ${fmt(hy)} A ${r} ${r} 0 1 1 ${fmt(sx)} ${fmt(sy)} Z`;
	}
	const largeArc = sweepAngle > 180 ? 1 : 0;
	return `M ${fmt(cx)} ${fmt(cy)} L ${fmt(sx)} ${fmt(sy)} A ${r} ${r} 0 ${largeArc} 1 ${fmt(ex)} ${fmt(ey)} Z`;
}

/**
 * Build the context for a single conflict clock track.
 *
 * @param {Object} track   `ProgressDataModel`-like `{ name, current, max, id }`
 * @param {number} index
 * @param {Object} [opts]
 * @param {boolean} [opts.isGM]
 * @param {number} [opts.size]
 * @returns {Object}
 */
export function buildTrackContext(track, index, opts = {}) {
	const isGM = opts.isGM === true;
	const size = opts.size ?? 34;
	const max = Math.max(1, toNumber(track?.max, 1));
	const current = clamp(toNumber(track?.current, 0), 0, max);
	const cx = size / 2;
	const cy = size / 2;
	const radius = size / 2 - 1;

	const segments = [];
	const sweepAngle = 360 / max;
	for (let i = 0; i < max; i++) {
		const midAngle = (360 / max) * i;
		segments.push({
			index: i,
			filled: i < current,
			startAngle: (360 / max) * i - sweepAngle / 2,
			endAngle: (360 / max) * i + sweepAngle / 2,
			pathData: buildWedgePath(cx, cy, radius, midAngle, Math.max(0.1, sweepAngle - 0.9)),
		});
	}

	return {
		index,
		name: track?.name || loc('FU.Tracks', '命刻'),
		current,
		max,
		size,
		cx,
		cy,
		radius,
		segments,
		isComplete: current >= max,
		canEdit: isGM,
	};
}

// ---------------------------------------------------------------------------
// Affinity projection
// ---------------------------------------------------------------------------

/**
 * Resolve the study level of an adversary record.
 * @param {Object|undefined} adversary
 * @param {Function|undefined} resolveStudy
 * @returns {"none"|"basic"|"complete"|"detailed"}
 */
function resolveAdversaryStudy(adversary, resolveStudy) {
	if (!adversary) return 'none';
	const resolver = resolveStudy ?? globalThis.StudyRollHandler?.resolveStudyResult;
	if (typeof resolver === 'function') {
		try {
			const result = resolver(adversary.study);
			if (result) return result;
		} catch {
			/* fall through to numeric fallback */
		}
	}
	// Fallback thresholds when StudyRollHandler is unavailable
	const value = toNumber(adversary.study, 0);
	if (value >= 3) return 'detailed';
	if (value >= 2) return 'complete';
	if (value >= 1) return 'basic';
	return 'none';
}

/** Short fallback abbreviation for an affinity value. */
function affinityShortFallback(value) {
	return value === -1 ? '弱' : value === 1 ? '抗' : value === 2 ? '免' : value === 3 ? '吸' : '-';
}

/** Build one affinity badge record from a type and numeric value. */
function makeAffinityBadge(type, value, { revealed }) {
	const meta = AFFINITY_META[String(value)];
	if (!meta) return null;
	return {
		type,
		label: loc(FU.damageTypes?.[type], type),
		labelEn: type,
		icon: FU.affIcon?.[type] ?? `fu-${type}`,
		iconUrl: systemPath(`styles/static/affinities/${type}.svg`),
		value,
		code: meta.code,
		labelShort: loc(meta.shortKey, affinityShortFallback(value)),
		revealed,
	};
}

/**
 * Build the Octopath-style affinity badges for one hostile actor.
 *
 * **Player view (privacy-safe):** the actor's real affinity values are NEVER read for
 * unrevealed slots. Only affinities recorded in `adversary.revealed.affinities` (or all
 * of them when the study result is `complete` / `detailed`) are emitted. The remaining
 * slots are represented by a fixed-width mystery indicator (`?`), so the row never
 * overflows and never leaks which types are non-zero.
 *
 * **GM view:** ALL non-zero affinities are listed, with `revealed` flagging whether the
 * players have actually learned them (rendered with `.is-unrevealed`).
 *
 * @param {Object} opts
 * @param {Object|null} opts.actor          The NPC actor (may be null).
 * @param {Object|undefined} opts.adversary Party `getAdversary(...)` entry.
 * @param {boolean} opts.isGM
 * @param {Function} [opts.resolveStudy]    `StudyRollHandler.resolveStudyResult` (injectable).
 * @returns {{ affinities: Object[], mysteryCount: number, mysteryBadges: Object[], showsMystery: boolean, isFullyRevealed: boolean, studyLevel: string, totalSlots: number, revealedSlots: number }}
 */
export function buildEnemyAffinities({ actor = null, adversary = undefined, isGM = false, resolveStudy = undefined } = {}) {
	const affinities = actor?.system?.affinities ?? {};
	const studyLevel = resolveAdversaryStudy(adversary, resolveStudy);
	const complete = studyLevel === 'complete' || studyLevel === 'detailed';
	const revealedMap = adversary?.revealed?.affinities ?? {};
	const totalSlots = BATTLE_BAR_AFFINITY_TYPES.length;

	const badges = [];
	let revealedSlots = 0;

	for (const type of BATTLE_BAR_AFFINITY_TYPES) {
		const isRevealed = complete || Boolean(revealedMap?.[type]);
		// Player view — never read unrevealed actor values.
		if (!isGM && !isRevealed) continue;
		const value = toNumber(affinities?.[type]?.current, 0);
		if (value === 0) continue;
		const badge = makeAffinityBadge(type, value, { revealed: isRevealed });
		if (!badge) continue;
		badges.push(badge);
		if (isRevealed) revealedSlots += 1;
	}

	if (isGM) {
		return {
			// GM sees every non-zero affinity (revealed flag distinguishes knowledge).
			affinities: badges.slice(0, MAX_REVEALED_AFFINITY_BADGES),
			mysteryCount: 0,
			mysteryBadges: [],
			showsMystery: false,
			isFullyRevealed: complete,
			studyLevel,
			totalSlots,
			revealedSlots,
		};
	}

	// Player view: reveal at most `MAX_REVEALED_AFFINITY_BADGES` badges, and collapse the
	// remainder (revealed overflow + unstudied slots) into a single compact `?×k` pill.
	const unseen = Math.max(0, badges.length - MAX_REVEALED_AFFINITY_BADGES);
	const unseenSlots = unseen + (complete ? 0 : Math.max(0, totalSlots - revealedSlots));
	const mysteryBadges = [];
	if (unseenSlots > 0) {
		mysteryBadges.push({
			key: 'mystery',
			label: `?×${unseenSlots}`,
			value: '',
			code: 'unknown',
			labelShort: '?',
			revealed: false,
			isMystery: true,
			count: unseenSlots,
		});
	}

	return {
		affinities: badges.slice(0, MAX_REVEALED_AFFINITY_BADGES),
		mysteryCount: unseenSlots,
		mysteryBadges,
		showsMystery: unseenSlots > 0,
		isFullyRevealed: complete && unseenSlots === 0,
		studyLevel,
		totalSlots,
		revealedSlots: Math.min(revealedSlots, MAX_REVEALED_AFFINITY_BADGES),
	};
}

// ---------------------------------------------------------------------------
// Combatant projection
// ---------------------------------------------------------------------------

/** Normalize an asset URL so relative `styles/...` paths resolve inside the system root. */
export function normalizeStatusImg(raw) {
	const value = typeof raw === 'string' ? raw.trim() : '';
	if (!value) return 'icons/svg/mystery-man.svg';
	if (/^(?:https?:|data:|blob:|\/|systems\/|icons\/|modules\/|worlds\/|artifacts\/)/i.test(value)) {
		return value;
	}
	if (value.startsWith('styles/') || value.startsWith('assets/')) {
		return systemPath(value);
	}
	return value;
}

/** Active temporary effects (`isTemporary`, not disabled, not suppressed). */
function buildStatuses(actor) {
	const effects = actor?.temporaryEffects ?? [];
	const list = typeof effects[Symbol.iterator] === 'function' ? Array.from(effects) : [];
	return list
		.filter((effect) => effect && !effect.disabled && !effect.suppressed)
		.map((effect) => ({
			id: effect.id ?? effect._id ?? effect.name,
			name: effect.name ?? '',
			img: normalizeStatusImg(effect.img),
		}));
}

/** Whether an actor is currently in Crisis. */
function isActorInCrisis(actor) {
	const hp = actor?.system?.resources?.hp;
	if (!hp) return false;
	if (typeof hp.inCrisis === 'boolean') return hp.inCrisis;
	const statuses = actor?.statuses;
	if (statuses?.has?.('crisis')) return true;
	return toNumber(hp.max, 0) > 0 && toNumber(hp.value, 0) <= toNumber(hp.max, 0) / 2;
}

/** Whether an actor is KO'd / defeated. */
function isActorKO(actor, combatant) {
	if (combatant?.isDefeated) return true;
	if (actor?.statuses?.has?.('ko')) return true;
	return toNumber(actor?.system?.resources?.hp?.value, 1) <= 0;
}

/** Whether a combatant is hidden from this client. */
function isCombatantHidden(combatant, isGM) {
	if (isGM) return false;
	if (combatant?.hidden) return true;
	return false;
}

/** Resolve the turn badge state for a combatant (7-state raised-button vs flat-chip model). */
function buildTurnBadge({ combatant, isActive, turnsLeft, totalTurns, showTurns, isStarted, currentTurn = null, canAct = true, started = true }) {
	const showPips = totalTurns > 1;
	const pipCount = showPips ? Math.min(totalTurns, 4) : 0;
	const pips = showPips
		? Array.from({ length: pipCount }, (_, i) => ({ filled: i < turnsLeft }))
		: [];
	const extraPips = showPips && totalTurns > 4 ? turnsLeft : 0;

	if (!started) {
		return { state: 'precombat', label: '未开战', isButton: false, turnsLeft, totalTurns, canStart: false, canEnd: false, canStartOutOfTurn: false, pips, extraPips };
	}
	if (isActive) {
		if (canAct) {
			return { state: 'active', label: '■ 结束回合', isButton: true, turnsLeft, totalTurns, canStart: false, canEnd: true, canStartOutOfTurn: false, pips, extraPips };
		}
		return { state: 'active-watch', label: '行动中', isButton: false, turnsLeft, totalTurns, canStart: false, canEnd: false, canStartOutOfTurn: false, pips, extraPips };
	}
	if (!showTurns) {
		return { state: 'hidden', label: '—', isButton: false, turnsLeft: 0, totalTurns: 0, canStart: false, canEnd: false, canStartOutOfTurn: false, pips: [], extraPips: 0 };
	}
	if (turnsLeft <= 0) {
		return { state: 'done', label: '✓ 已行动', isButton: false, turnsLeft: 0, totalTurns, canStart: false, canEnd: false, canStartOutOfTurn: false, pips, extraPips };
	}
	const inActiveFaction = !currentTurn || currentTurn === combatant?.faction;
	if (!inActiveFaction) {
		return {
			state: 'waiting',
			label: '⏳ 待命',
			isButton: false,
			turnsLeft,
			totalTurns,
			canStart: false,
			canEnd: false,
			canStartOutOfTurn: !isStarted && canAct,
			pips,
			extraPips,
		};
	}
	if (!canAct) {
		return { state: 'locked', label: '🔒 待行动', isButton: false, turnsLeft, totalTurns, canStart: false, canEnd: false, canStartOutOfTurn: false, pips, extraPips };
	}
	if (isStarted) {
		return { state: 'waiting', label: '⏳ 待行', isButton: false, turnsLeft, totalTurns, canStart: false, canEnd: false, canStartOutOfTurn: false, pips, extraPips };
	}
	return {
		state: 'ready',
		label: '▶ 开始',
		isButton: true,
		turnsLeft,
		totalTurns,
		canStart: true,
		canEnd: false,
		canStartOutOfTurn: false,
		pips,
		extraPips,
	};
}

/** Resolve a resource block `{ value, max, pct }`. */
function buildResource(resource) {
	const value = toNumber(resource?.value, 0);
	const max = toNumber(resource?.max, 0);
	const pct = max > 0 ? clamp((value / max) * 100, 0, 100) : 0;
	return { value, max, pct: Math.round(pct * 10) / 10 };
}

/** Portrait URL for a combatant/actor. */
function resolvePortrait(combatant, actor) {
	return combatant?.img || combatant?.token?.texture?.src || actor?.img || 'icons/svg/mystery-man.svg';
}

/** Does this combatant have a token in the viewed scene? */
function hasTokenOnCanvas(combatant) {
	return Boolean(combatant?.token && !combatant.token.isMissing);
}

/**
 * Resolve whether the viewing user may see this combatant's remaining turn count.
 * Mirrors `FUCombat.showTurnsFor` but without importing the combat module:
 *   - GM always sees turns
 *   - owners and all player characters see turns
 *   - NPC turns follow the `optionCombatHudShowNPCTurnsLeftMode` world setting
 *     (`never` / `only-studied` uses the party adversary record / study journal).
 *
 * @param {Object} opts
 * @param {Object|null} opts.actor
 * @param {Object|null} opts.partyModel
 * @param {boolean} opts.isGM
 * @param {Function} opts.resolveStudy
 * @returns {boolean}
 */
function canSeeTurnsFor({ actor, partyModel, isGM, resolveStudy }) {
	if (isGM) return true;
	if (!actor) return false;
	if (actor.isOwner || actor.type === 'character') return true;

	// Mirrors the `optionCombatHudShowNPCTurnsLeftMode` setting default (`only-studied`).
	let mode = 'only-studied';
	try {
		const settings = globalThis.game?.settings;
		const systemId = globalThis.CONFIG?.FU?.id ?? 'projectfu';
		const value = settings?.get?.(systemId, 'optionCombatHudShowNPCTurnsLeftMode');
		if (typeof value === 'string') mode = value;
	} catch {
		/* ignore */
	}
	if (mode === 'never') return false;
	if (mode === 'only-studied') {
		const adversary = safeGetAdversary(partyModel, actor);
		if (adversary) {
			const level = resolveAdversaryStudy(adversary, resolveStudy);
			if (level !== 'none') return true;
		}
		try {
			const journal = globalThis.game?.journal?.getName?.(actor.name ?? '');
			if (journal) return true;
		} catch {
			/* ignore */
		}
		return false;
	}
	return true;
}

/** Build the base fields shared by enemies (and the structure needed for allies). */
function buildBaseCombatant({ combatant, isGM, activeCombatantId, turnsLeft, isStarted, partyModel, resolveStudy, currentTurn = null, started = true }) {
	const actor = combatant?.actor ?? null;
	const token = combatant?.token ?? null;
	const totalTurns = Math.max(1, toNumber(combatant?.totalTurns, 1));
	const turns = toNumber(turnsLeft, 0);
	const isActive = Boolean(activeCombatantId) && combatant?.id === activeCombatantId;
	const canSeeTurns = canSeeTurnsFor({ actor, partyModel, isGM, resolveStudy });
	const ownedBySelf = Boolean(combatant?.isOwner || actor?.isOwner);
	const canControlTurn = Boolean(isGM || ownedBySelf);
	const badge = buildTurnBadge({
		combatant,
		isActive,
		turnsLeft: turns,
		totalTurns,
		showTurns: canSeeTurns,
		isStarted,
		currentTurn,
		canAct: canControlTurn,
		started,
	});
	const isOwner = Boolean(combatant?.isOwner || (actor?.isOwner && !isGM));

	return {
		id: combatant?.id,
		name: combatant?.name ?? actor?.name ?? '',
		actorId: combatant?.actorId ?? actor?.id ?? '',
		actorUuid: actor?.uuid ?? combatant?.actorId ?? '',
		resolvedActorUuid: resolveActorUuid(actor),
		tokenId: combatant?.tokenId ?? token?.id ?? '',
		hasToken: hasTokenOnCanvas(combatant),
		img: resolvePortrait(combatant, actor),
		isOwner: isOwner || isGM,
		ownedBySelf,
		canControlTurn,
		isDefeated: Boolean(combatant?.isDefeated),
		inCrisis: isActorInCrisis(actor),
		isKO: isActorKO(actor, combatant),
		isActive,
		isTargeted: Boolean(token?.isTargeted),
		isHidden: Boolean(combatant?.hidden),
		canAct: Boolean(actor),
		totalTurns,
		// Never leak turn counts the viewing user is not allowed to see.
		turnsLeft: badge.state === 'hidden' ? 0 : turns,
		turnBadgeState: badge.state,
		turnBadge: badge,
		statuses: buildStatuses(actor),
		_actor: actor,
	};
}

/** `actor.resolveUuid()` safely. */
function resolveActorUuid(actor) {
	if (!actor) return '';
	try {
		if (typeof actor.resolveUuid === 'function') return actor.resolveUuid();
	} catch {
		/* ignore */
	}
	return actor?.uuid ?? '';
}

// ---------------------------------------------------------------------------
// Context builder
// ---------------------------------------------------------------------------

/**
 * Build the render context for `templates/ui/battle-bar.hbs`.
 *
 * Pure & injectable — no DOM / Canvas required.
 *
 * @param {Object|null} combat           `FUCombat`-like combat document (or null).
 * @param {Object} [options]
 * @param {boolean} [options.isGM]       Whether the viewing user is the GM (defaults to `game.user.isGM`).
 * @param {Object|null} [options.partyModel] Active `PartyDataModel` (defaults to `FUPartySheet.getActiveModel()`, guarded).
 * @param {Function} [options.resolveStudy] `StudyRollHandler.resolveStudyResult`.
 * @param {boolean} [options.collapsed]  Whether the pill view is active.
 * @returns {Object}
 */
export function buildBattleBarContext(combat, options = {}) {
	if (!combat) {
		return {
			visible: false,
			started: false,
			round: 0,
			currentTurn: null,
			currentTurnLabel: '',
			turnStarted: false,
			isGM: false,
			collapsed: false,
			activeCombatantId: null,
			enemies: [],
			allies: [],
			tracks: [],
			hasPartyModel: false,
		};
	}

	const isGM = options.isGM ?? Boolean(globalThis.game?.user?.isGM);
	const collapsed = Boolean(options.collapsed);
	const resolveStudy = options.resolveStudy ?? globalThis.StudyRollHandler?.resolveStudyResult;
	const partyModel = options.partyModel !== undefined ? options.partyModel : safeGetActiveModel();

	// Combatants may be a Foundry Collection or a plain array in tests.
	const combatantList = collectionToArray(combat.combatants);
	const started = Boolean(combat.started);
	const round = toNumber(combat.round, 0);
	let currentTurn = null;
	try {
		currentTurn = typeof combat.getCurrentTurn === 'function' ? combat.getCurrentTurn() : combat.system?.currentTurn ?? null;
	} catch {
		currentTurn = combat.system?.currentTurn ?? null;
	}
	if (!currentTurn) currentTurn = null;

	let activeCombatant = null;
	try {
		activeCombatant = combat.combatant ?? (combat.system?.activeCombatant ? combat.combatants?.get?.(combat.system.activeCombatant) : null) ?? null;
	} catch {
		activeCombatant = null;
	}
	const activeCombatantId = activeCombatant?.id ?? null;
	let turnStarted = false;
	try {
		turnStarted = Boolean(combat.isTurnStarted ?? Boolean(activeCombatant));
	} catch {
		turnStarted = Boolean(activeCombatant);
	}

	let turnsLeftMap = {};
	try {
		turnsLeftMap = combat.countTurnsLeft?.() ?? {};
	} catch {
		turnsLeftMap = {};
	}

	const enemies = [];
	const allies = [];

	for (const combatant of combatantList) {
		if (!combatant) continue;
		if (combatant.actor == null && !combatant.actorId) continue;
		if (isCombatantHidden(combatant, isGM)) continue;

		const faction = combatant.faction === 'friendly' ? 'friendly' : 'hostile';
		const base = buildBaseCombatant({
			combatant,
			isGM,
			activeCombatantId,
			turnsLeft: turnsLeftMap[combatant.id] ?? 0,
			isStarted: turnStarted,
			partyModel,
			resolveStudy,
			currentTurn,
			started,
		});

		if (faction === 'friendly') {
			const actor = base._actor;
			const hp = buildResource(actor?.system?.resources?.hp);
			const mp = buildResource(actor?.system?.resources?.mp);
			const ip = buildResource(actor?.system?.resources?.ip);
			const { _actor, ...rest } = base;
			allies.push({
				...rest,
				hp: { ...hp, inCrisis: base.inCrisis || base.isKO },
				mp,
				ip,
			});
		} else {
			const { _actor: actor, ...rest } = base;
			const adversary = safeGetAdversary(partyModel, actor);
			const affinityBlock = buildEnemyAffinities({
				// Player view receives a masked actor so unrevealed values never cross the projection.
				actor: isGM ? actor : maskActorAffinities(actor),
				adversary,
				isGM,
				resolveStudy,
			});
			enemies.push({
				...rest,
				affinities: affinityBlock.affinities,
				mysteryBadges: affinityBlock.mysteryBadges,
				mysteryCount: affinityBlock.mysteryCount,
				showsMystery: Boolean(affinityBlock.showsMystery),
				isFullyRevealed: Boolean(affinityBlock.isFullyRevealed),
				studyLevel: affinityBlock.studyLevel,
				revealedSlots: affinityBlock.revealedSlots,
				totalSlots: affinityBlock.totalSlots,
				adversaryKnown: Boolean(adversary),
				canInspectInParty: Boolean(partyModel && adversary),
			});
		}
	}

	// Order: active combatant first, then stable by original order for readability.
	const orderEnemies = orderByActive(enemies, activeCombatantId);
	const orderAllies = orderByActive(allies, activeCombatantId);

	const tracks = collectionToArray(combat.system?.tracks).map((track, index) => buildTrackContext(track, index, { isGM }));

	const currentTurnLabel =
		currentTurn === 'friendly'
			? FALLBACK_LABELS.friendlyTurn
			: currentTurn === 'hostile'
				? FALLBACK_LABELS.hostileTurn
				: '';

	// Center primary CTA + guidance subtitle (single unambiguous next step for the active turn).
	const activeEntry = activeCombatantId
		? [...orderAllies, ...orderEnemies].find((c) => c.id === activeCombatantId) ?? null
		: null;
	const activeFactionList = currentTurn === 'hostile' ? orderEnemies : orderAllies;
	const otherFactionList = currentTurn === 'hostile' ? orderAllies : orderEnemies;

	let centerCta;
	let phaseSubLabel;
	if (!started) {
		centerCta = isGM
			? { action: 'start-combat', combatantId: '', label: '▶ 开始战斗', tone: 'go', isButton: true }
			: { action: null, combatantId: '', label: '等待 GM 开始战斗', tone: 'chip', isButton: false };
		phaseSubLabel = '等待开战';
	} else if (activeEntry) {
		const otherHasLeft = otherFactionList.some((c) => c.id !== activeEntry.id && c.turnsLeft > 0);
		const ownHasLeft = activeFactionList.some((c) =>
			c.id === activeEntry.id ? c.turnsLeft > 1 : c.turnsLeft > 0,
		);
		const nextPhase = otherHasLeft
			? (currentTurn === 'hostile' ? '我方回合' : '敌方回合')
			: ownHasLeft
				? '继续本方'
				: '下一轮';
		if (activeEntry.canControlTurn) {
			centerCta = {
				action: 'end-active-turn',
				combatantId: activeEntry.id,
				label: `■ 结束回合 → ${nextPhase}`,
				tone: 'gold',
				isButton: true,
			};
		} else {
			centerCta = {
				action: null,
				combatantId: '',
				label: `行动中：${activeEntry.name}`,
				tone: 'chip',
				isButton: false,
			};
		}
		phaseSubLabel = `当前行动：${activeEntry.name}`;
	} else {
		const firstReady = activeFactionList.find((c) => c.turnBadgeState === 'ready' && c.canControlTurn) ?? null;
		if (firstReady) {
			centerCta = {
				action: 'start-combatant-turn',
				combatantId: firstReady.id,
				label: `▶ 开始：${firstReady.name}`,
				tone: 'go',
				isButton: true,
			};
		} else {
			centerCta = {
				action: null,
				combatantId: '',
				label: currentTurn === 'hostile' ? '等待 GM 行动' : '等待队友行动',
				tone: 'chip',
				isButton: false,
			};
		}
		phaseSubLabel = currentTurn === 'friendly'
			? '点击角色「▶ 开始」行动'
			: currentTurn === 'hostile'
				? '敌方阵营行动中'
				: '等待行动';
	}

	return {
		visible: true,
		started,
		round,
		currentTurn,
		currentTurnLabel,
		phaseSubLabel,
		centerCta,
		turnStarted,
		isGM,
		collapsed,
		activeCombatantId,
		enemies: orderEnemies,
		allies: orderAllies,
		tracks,
		hasPartyModel: Boolean(partyModel),
		labels: {
			enemies: FALLBACK_LABELS.ena,
			allies: FALLBACK_LABELS.ally,
			round: FALLBACK_LABELS.round(round),
			preparing: FALLBACK_LABELS.preparing,
			crisis: FALLBACK_LABELS.crisis,
			ko: FALLBACK_LABELS.ko,
			mystery: FALLBACK_LABELS.mystery,
			unknownAffinity: FALLBACK_LABELS.unknownAffinity,
			rollTeamInit: FALLBACK_LABELS.rollTeamInit,
			startCombat: FALLBACK_LABELS.startCombat,
			endCombat: FALLBACK_LABELS.endCombat,
			addTrack: FALLBACK_LABELS.addTrack,
		},
		canManage: isGM,
	};
}

/** Mask actor affinities for player view so unrevealed values never cross the projection. */
function maskActorAffinities(actor) {
	if (!actor) return null;
	return {
		...actor,
		system: {
			...actor.system,
			affinities: actor.system?.affinities ?? {},
		},
	};
}

/** Put the active combatant first when present. */
function orderByActive(list, activeCombatantId) {
	if (!activeCombatantId) return list;
	const idx = list.findIndex((c) => c.id === activeCombatantId);
	if (idx <= 0) return list;
	return [list[idx], ...list.slice(0, idx), ...list.slice(idx + 1)];
}

function collectionToArray(collection) {
	if (!collection) return [];
	if (Array.isArray(collection)) return collection.filter(Boolean);
	if (typeof collection.contents === 'object' && collection.contents !== null) return Array.from(collection.contents ?? []);
	if (typeof collection[Symbol.iterator] === 'function') return Array.from(collection);
	if (typeof collection.values === 'function') return Array.from(collection.values());
	if (typeof collection === 'object') return Object.values(collection).filter(Boolean);
	return [];
}

/**
 * Synchronously read the active `PartyDataModel` without a static import of the party sheet.
 * `projectfu.mjs` exposes `game.projectfu.party` (getter → `FUPartySheet`), and the sheet class
 * itself is also reachable through the same global; anything missing simply yields `null`.
 */
function safeGetActiveModel() {
	try {
		const PartySheet = globalThis.game?.projectfu?.party ?? globalThis.FUPartySheet ?? null;
		return PartySheet?.getActiveModel?.() ?? null;
	} catch {
		return null;
	}
}

function safeGetAdversary(partyModel, actor) {
	if (!partyModel || !actor) return undefined;
	try {
		const uuid = resolveActorUuid(actor);
		if (!uuid) return undefined;
		return partyModel.getAdversary?.(uuid) ?? undefined;
	} catch {
		return undefined;
	}
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

/** Throttle helper: re-render at most once per 50ms (coalescing bursts of hook events). */
function createScheduler(callback, delay = 50) {
	let timer = null;
	return {
		schedule() {
			if (timer != null) return;
			timer = setTimeout(() => {
				timer = null;
				try {
					callback();
				} catch (err) {
					console.error('[ff-battle-bar] render failed', err);
				}
			}, delay);
		},
		cancel() {
			if (timer != null) {
				clearTimeout(timer);
				timer = null;
			}
		},
	};
}

/**
 * Singleton controller that renders the battle bar into `document.body`.
 */
export class FinalFallBattleBar {
	static #instance = null;

	static get instance() {
		return FinalFallBattleBar.#instance;
	}

	/**
	 * Initialize the singleton battle bar controller (idempotent).
	 */
	static initialize() {
		if (!FinalFallBattleBar.#instance) {
			FinalFallBattleBar.#instance = new FinalFallBattleBar();
		}
		FinalFallBattleBar.#instance.start();
		return FinalFallBattleBar.#instance;
	}

	/** Tear down the singleton (used for tests / hot reload). */
	static destroy() {
		if (FinalFallBattleBar.#instance) {
			FinalFallBattleBar.#instance.stop();
			FinalFallBattleBar.#instance = null;
		}
	}

	constructor() {
		this.el = null;
		this.rendered = false;
		this.collapsed = readCollapsedState();
		this.isGM = false;
		this._hooks = [];
		this._onClick = this._handleClick.bind(this);
		this._onDblClick = this._handleDoubleClick.bind(this);
		this._scheduler = createScheduler(() => this.render(), 50);
		this._pendingRowClick = null;
	}

	get container() {
		if (!this.el) {
			let el = document.getElementById(BATTLE_BAR_ID);
			if (!el) {
				el = document.createElement('div');
				el.id = BATTLE_BAR_ID;
				el.className = 'ff-battle-bar-host';
				document.body.appendChild(el);
			}
			this.el = el;
			this.el.addEventListener('click', this._onClick);
			this.el.addEventListener('dblclick', this._onDblClick);
		}
		return this.el;
	}

	/** Register hooks, measure right sidebar width, and render immediately. */
	start() {
		this.isGM = Boolean(globalThis.game?.user?.isGM);
		this._registerHooks();
		this._startSidebarObserver();
		this.render();
	}

	/** Tear down sidebar observers cleanly. */
	_stopSidebarObserver() {
		if (this._sidebarResizeObserver) {
			try { this._sidebarResizeObserver.disconnect(); } catch { /* ignore */ }
			this._sidebarResizeObserver = null;
		}
		if (this._sidebarMutationObserver) {
			try { this._sidebarMutationObserver.disconnect(); } catch { /* ignore */ }
			this._sidebarMutationObserver = null;
		}
		if (this._windowResizeHandler && typeof globalThis.removeEventListener === 'function') {
			try { globalThis.removeEventListener('resize', this._windowResizeHandler); } catch { /* ignore */ }
			this._windowResizeHandler = null;
		}
	}

	/** Measure `#mt-sidebar` width so `#ff-battle-bar` centers perfectly in the open stage. */
	_startSidebarObserver() {
		if (typeof document === 'undefined') return;
		this._stopSidebarObserver();
		const sync = () => {
			try {
				const sb = document.querySelector('#mt-sidebar');
				if (!sb) {
					document.documentElement.style.removeProperty('--ff-sidebar-w');
					return;
				}
				const w = Math.round(sb.getBoundingClientRect().width);
				document.documentElement.style.setProperty('--ff-sidebar-w', `${w}px`);
			} catch { /* ignore */ }
		};
		const attachToSidebar = () => {
			const sb = document.querySelector('#mt-sidebar');
			if (!sb) return false;
			if (typeof globalThis.ResizeObserver === 'function') {
				this._sidebarResizeObserver = new globalThis.ResizeObserver(sync);
				this._sidebarResizeObserver.observe(sb);
			}
			if (typeof globalThis.MutationObserver === 'function') {
				this._sidebarMutationObserver = new globalThis.MutationObserver(sync);
				this._sidebarMutationObserver.observe(sb, { attributes: true, attributeFilter: ['data-state', 'class', 'style'] });
			}
			sync();
			return true;
		};
		sync();
		if (!attachToSidebar() && typeof setTimeout === 'function') {
			setTimeout(attachToSidebar, 300);
		}
		if (typeof globalThis.addEventListener === 'function') {
			this._windowResizeHandler = sync;
			globalThis.addEventListener('resize', this._windowResizeHandler);
		}
	}

	/** Unregister hooks + remove DOM. */
	stop() {
		this._unregisterHooks();
		this._stopSidebarObserver();
		this._scheduler.cancel();
		if (this._pendingRowClick) {
			clearTimeout(this._pendingRowClick);
			this._pendingRowClick = null;
		}
		if (this.el) {
			this.el.removeEventListener('click', this._onClick);
			this.el.removeEventListener('dblclick', this._onDblClick);
			this.el.remove();
			this.el = null;
		}
	}

	_registerHooks() {
		if (this._hooks.length) return;
		const hooks = [
			'createCombat',
			'updateCombat',
			'deleteCombat',
			'combatStart',
			'combatTurn',
			'combatTurnChange',
			'combatRound',
			'createCombatant',
			'updateCombatant',
			'deleteCombatant',
			'updateActor',
			'updateToken',
			'createActiveEffect',
			'updateActiveEffect',
			'deleteActiveEffect',
			'targetToken',
			'controlToken',
			'canvasReady',
		];
		for (const hook of hooks) {
			const fn = () => this._scheduler.schedule();
			globalThis.Hooks?.on?.(hook, fn);
			this._hooks.push({ hook, fn });
		}
	}

	_unregisterHooks() {
		for (const { hook, fn } of this._hooks) {
			globalThis.Hooks?.off?.(hook, fn);
		}
		this._hooks = [];
	}

	/** Find the viewed combat without assuming `ui.combat` exists. */
	_resolveCombat() {
		const combats = globalThis.game?.combats;
		const list = combats ? (Array.isArray(combats) ? combats : collectionToArray(combats)) : [];
		const active = combats?.active ?? globalThis.game?.combat;
		if (globalThis.game?.combat) return globalThis.game.combat;
		if (active) return active;
		const sceneId = globalThis.canvas?.scene?.id;
		return list.find((c) => c?.active || (sceneId && c?.scene?.id === sceneId)) ?? null;
	}

	/** Re-render the bar from the current combat state. */
	async render() {
		if (typeof document === 'undefined') return;
		const combat = this._resolveCombat();
		const ctx = buildBattleBarContext(combat, {
			isGM: Boolean(globalThis.game?.user?.isGM),
			collapsed: this.collapsed,
		});
		const container = this.container;
		if (!ctx.visible) {
			container.classList.add('is-empty');
			container.innerHTML = '';
			return;
		}
		container.classList.remove('is-empty');
		container.classList.toggle('is-collapsed', Boolean(ctx.collapsed));
		container.dataset.combatId = combat?.id ?? '';

		let html = '';
		try {
			const renderTemplate = globalThis.foundry?.applications?.handlebars?.renderTemplate;
			if (typeof renderTemplate === 'function') {
				html = await renderTemplate(BATTLE_BAR_TEMPLATE, ctx);
			}
		} catch (err) {
			console.warn('[ff-battle-bar] template render failed, using fallback markup', err);
		}
		if (!html) html = this._renderFallbackHtml(ctx);
		// Only touch the DOM if the markup actually changed (avoids hover flicker on 50ms bursts).
		if (container.__ffHtml !== html) {
			container.innerHTML = html;
			container.__ffHtml = html;
		}
		this.rendered = true;
	}

	/** Minimal fallback markup so the bar remains usable if Handlebars is unavailable. */
	_renderFallbackHtml(ctx) {
		const esc = (v) =>
			String(v ?? '')
				.replace(/&/g, '&amp;')
				.replace(/</g, '&lt;')
				.replace(/>/g, '&gt;')
				.replace(/"/g, '&quot;');
		if (ctx.collapsed) {
			return `<div class="ff-battle-bar is-collapsed" data-collapsed="true"><button type="button" class="ff-bb-expand" data-action="toggle-collapse" title="展开战斗条">⚔ ${esc(ctx.labels.round)} · ${esc(ctx.currentTurnLabel || ctx.labels.preparing)}</button></div>`;
		}
		const enemies = ctx.enemies
			.map(
				(e) =>
					`<div class="ff-bb-row ff-bb-enemy${e.isActive ? ' is-active' : ''}" data-combatant-id="${esc(e.id)}"><span class="ff-bb-name">${esc(e.name)}</span>${e.isTargeted ? '<span class="ff-bb-target">◆</span>' : ''}${e.inCrisis ? `<span class="ff-bb-crisis">${esc(ctx.labels.crisis)}</span>` : ''}${e.isKO ? `<span class="ff-bb-ko">${esc(ctx.labels.ko)}</span>` : ''}</div>`,
			)
			.join('');
		const allies = ctx.allies
			.map(
				(a) =>
					`<div class="ff-bb-row ff-bb-ally${a.isActive ? ' is-active' : ''}" data-combatant-id="${esc(a.id)}"><span class="ff-bb-name">${esc(a.name)}</span><span class="ff-bb-hp">HP ${a.hp.value}/${a.hp.max}</span></div>`,
			)
			.join('');
		return `<div class="ff-battle-bar" data-collapsed="false"><div class="ff-bb-zone ff-bb-zone-enemies"><header class="ff-bb-zone-head"><span>${esc(ctx.labels.enemies)}</span><button type="button" class="ff-bb-collapse" data-action="toggle-collapse">–</button></header><div class="ff-bb-list">${enemies}</div></div><div class="ff-bb-zone ff-bb-zone-center"><div class="ff-bb-crest"><div class="ff-bb-round">${esc(ctx.labels.round)}</div><div class="ff-bb-turn">${esc(ctx.currentTurnLabel || ctx.labels.preparing)}</div></div></div><div class="ff-bb-zone ff-bb-zone-allies"><header class="ff-bb-zone-head"><span>${esc(ctx.labels.allies)}</span></header><div class="ff-bb-list">${allies}</div></div></div>`;
	}

	// -----------------------------------------------------------------------
	// Event delegation (survives re-renders because the listener lives on the container)
	// -----------------------------------------------------------------------

	async _handleClick(event) {
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;
		const actionEl = target.closest('[data-action]');
		const action = actionEl?.dataset?.action;
		if (!action) return;
		event.preventDefault();
		event.stopPropagation();

		try {
			await this._dispatchAction(action, actionEl, event);
		} catch (err) {
			console.error(`[ff-battle-bar] action "${action}" failed`, err);
		}
	}

	async _handleDoubleClick(event) {
		const target = event.target instanceof Element ? event.target : null;
		if (!target) return;
		const actionEl = target.closest('[data-action]');
		const action = actionEl?.dataset?.action;
		if (action && action !== 'enemy-row' && action !== 'ally-row') return;
		event.preventDefault();
		event.stopPropagation();
		if (this._pendingRowClick) {
			clearTimeout(this._pendingRowClick);
			this._pendingRowClick = null;
		}
		const row = target.closest('[data-combatant-id]');
		if (!row) return;
		try {
			await this._dispatchDoubleClick(row.dataset.combatantId, row.dataset.type === 'ally' ? 'ally' : 'enemy');
		} catch (err) {
			console.error('[ff-battle-bar] double-click failed', err);
		}
	}

	/** Resolve a combatant from the viewed combat by id. */
	_getCombatant(combatantId) {
		const combat = this._resolveCombat();
		if (!combat || !combatantId) return null;
		return combat.combatants?.get?.(combatantId) ?? collectionToArray(combat.combatants).find((c) => c.id === combatantId) ?? null;
	}

	async _dispatchAction(action, actionEl, event) {
		switch (action) {
			case 'toggle-collapse': {
				this.collapsed = !this.collapsed;
				writeCollapsedState(this.collapsed);
				await this.render();
				return;
			}
			case 'enemy-row': {
				const row = actionEl.closest('[data-combatant-id]');
				if (!row) return;
				await this._handleRowClick(row, 'enemy', event);
				return;
			}
			case 'ally-row': {
				const row = actionEl.closest('[data-combatant-id]');
				if (!row) return;
				await this._handleRowClick(row, 'ally', event);
				return;
			}
			case 'open-sheet': {
				const row = actionEl.closest('[data-combatant-id]');
				const combatantId = actionEl.dataset.combatantId ?? row?.dataset?.combatantId;
				const type = actionEl.dataset.type ?? row?.dataset?.type ?? 'enemy';
				if (combatantId) await this._dispatchDoubleClick(combatantId, type === 'ally' ? 'ally' : 'enemy');
				return;
			}
			case 'turn-badge': {
				const combatantId = actionEl.dataset.combatantId ?? actionEl.closest('[data-combatant-id]')?.dataset?.combatantId;
				const combatant = this._getCombatant(combatantId);
				if (combatant) await this._handleTurnBadgeClick(combatant, event);
				return;
			}
			case 'start-combatant-turn': {
				const combat = this._resolveCombat();
				const combatant = this._getCombatant(actionEl.dataset.combatantId);
				if (combat && combatant) await this._handleTurnBadgeClick(combatant, event);
				return;
			}
			case 'end-active-turn': {
				const combat = this._resolveCombat();
				const combatant = this._getCombatant(actionEl.dataset.combatantId) ?? combat?.combatant ?? null;
				if (combat && combatant && (this._canManage() || this._ownsCombatant(combatant))) {
					await this._endTurn(combat, combatant);
				}
				return;
			}
			case 'roll-team-init':
				return this._handleRollTeamInit();
			case 'start-combat': {
				const combat = this._resolveCombat();
				if (combat && this._canManage()) await combat.startCombat();
				return;
			}
			case 'end-combat': {
				const combat = this._resolveCombat();
				if (!combat || !this._canManage()) return;
				const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
				let confirmed = false;
				if (typeof DialogV2?.confirm === 'function') {
					confirmed = await DialogV2.confirm({
						window: { title: '结束战斗' },
						content: '<p>确认结束本场战斗吗？结束后当前轮次与行动记录将被清空。</p>',
						yes: { label: '结束战斗' },
						no: { label: '取消' },
					});
				} else if (typeof globalThis.confirm === 'function') {
					confirmed = globalThis.confirm('确认结束本场战斗吗？结束后当前轮次与行动记录将被清空。');
				} else {
					confirmed = true;
				}
				if (confirmed) {
					await combat.endCombat();
					try {
						const targets = globalThis.game?.user?.targets;
						if (targets) {
							for (const t of Array.from(targets)) {
								t?.setTarget?.(false, { releaseOthers: false });
							}
						}
						globalThis.game?.user?.updateTokenTargets?.([]);
					} catch {
						/* ignore */
					}
				}
				return;
			}
			case 'add-track': {
				const combat = this._resolveCombat();
				if (combat && this._canManage()) await combat.addTrack();
				return;
			}
			case 'track-update': {
				const combat = this._resolveCombat();
				const index = Number(actionEl.dataset.index);
				const increment = Number(actionEl.dataset.increment ?? 1);
				if (combat && this._canManage() && Number.isFinite(index)) await combat.updateTrack(index, increment);
				return;
			}
			case 'track-remove': {
				const combat = this._resolveCombat();
				const index = Number(actionEl.dataset.index);
				if (combat && this._canManage() && Number.isFinite(index)) await combat.removeTrack(index);
				return;
			}
			case 'track-prompt': {
				const combat = this._resolveCombat();
				const index = Number(actionEl.dataset.index);
				if (combat && this._canManage() && Number.isFinite(index)) await combat.promptTrack(index);
				return;
			}
			case 'focus-token': {
				const row = actionEl.closest('[data-combatant-id]');
				if (row) await this._focusToken(this._getCombatant(row.dataset.combatantId));
				return;
			}
			default:
				return;
		}
	}

	async _dispatchDoubleClick(combatantId, type) {
		const combatant = this._getCombatant(combatantId);
		const actor = combatant?.actor;
		if (!actor) return;
		if (type === 'ally') {
			actor.sheet?.render(true);
			return;
		}
		// Enemy double-click
		if (this._canManage()) {
			actor.sheet?.render(true);
			return;
		}
		// Player: open the adversary study card if the party model knows this actor.
		const party = safeGetActiveModel();
		const adversary = party ? safeGetAdversary(party, actor) : undefined;
		if (!party || !adversary) {
			globalThis.ui?.notifications?.info?.(FALLBACK_LABELS.noParty);
			return;
		}
		const uuid = resolveActorUuid(actor);
		const runtime = await loadRuntimeModules();
		await runtime.FUPartySheet?.inspectAdversary?.(uuid);
	}

	async _handleRowClick(row, type, event) {
		const combatant = this._getCombatant(row.dataset.combatantId);
		if (!combatant) return;
		const token = combatant.token;
		const canvasToken = token?.id ? globalThis.canvas?.tokens?.get?.(token.id) : null;

		if (type === 'enemy') {
			// Toggle target on the placement (fallback to document-level isTargeted flag).
			if (canvasToken && typeof canvasToken.setTarget === 'function') {
				await canvasToken.setTarget(!canvasToken.isTargeted, { releaseOthers: !event?.shiftKey });
			} else if (combatant.token && 'isTargeted' in combatant.token) {
				await combatant.update({ 'flags.projectfu.isTargeted': !combatant.token.isTargeted });
			}
			await this._focusToken(combatant, true);
			return;
		}

		// Ally: select/control the token when permitted.
		if (canvasToken) {
			const actor = combatant.actor;
			const canControl = this._canManage() || (typeof actor?.testUserPermission === 'function' ? actor.testUserPermission(globalThis.game?.user, 'OBSERVER') : false) || actor?.isOwner;
			if (canControl && typeof canvasToken.control === 'function') {
				await canvasToken.control({ releaseOthers: !event?.shiftKey });
			}
		}
		await this._focusToken(combatant);
	}

	async _focusToken(combatant, soft = false) {
		const token = combatant?.token;
		if (!token) return;
		const canvasToken = token.id ? globalThis.canvas?.tokens?.get?.(token.id) : null;
		if (!canvasToken) return;
		const center = canvasToken.center ?? token.center;
		if (!center) return;
		try {
			if (soft && typeof globalThis.canvas?.animatePan === 'function') {
				await globalThis.canvas.animatePan({ x: center.x, y: center.y, duration: 180 });
			} else if (typeof globalThis.canvas?.pan === 'function') {
				await globalThis.canvas.pan({ x: center.x, y: center.y });
			}
		} catch {
			/* ignore */
		}
	}

	async _handleTurnBadgeClick(combatant, event) {
		const combat = combatant?.combat ?? this._resolveCombat();
		if (!combat) return;

		// Active combatant → end turn (owner or GM only).
		let activeCombatantId = null;
		try {
			activeCombatantId = combat.combatant?.id ?? combat.system?.activeCombatant ?? null;
		} catch {
			activeCombatantId = combat.system?.activeCombatant ?? null;
		}
		if (combatant.id === activeCombatantId) {
			const canAct = this._canManage() || this._ownsCombatant(combatant);
			if (!canAct) return;
			await this._endTurn(combat, combatant);
			return;
		}

		let currentTurn = null;
		try {
			currentTurn = typeof combat.getCurrentTurn === 'function' ? combat.getCurrentTurn() : combat.system?.currentTurn;
		} catch {
			currentTurn = combat.system?.currentTurn ?? null;
		}
		const partOfActiveFaction = currentTurn === combatant.faction;
		let canStartOutOfTurn = false;
		try {
			canStartOutOfTurn = Number(combat.countTurnsLeft?.()?.[combatant.id] ?? 0) > 0;
		} catch {
			canStartOutOfTurn = false;
		}

		if (!partOfActiveFaction) {
			// Out-of-turn: shift+click forces a start, otherwise inform.
			if (event?.shiftKey && canStartOutOfTurn) {
				await this._startTurn(combat, combatant);
			} else {
				const message = loc('FU.CombatTakeTurnOutOfTurn', 'Shift + 点击以在正常回合顺序之外使用回合');
				globalThis.ui?.notifications?.info?.(message);
			}
			return;
		}

		if (!canStartOutOfTurn) return;
		const canAct = this._canManage() || this._ownsCombatant(combatant);
		if (!canAct) return;
		await this._startTurn(combat, combatant);
	}

	async _startTurn(combat, combatant) {
		if (combatant.isDefeated) {
			const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
			if (DialogV2?.confirm) {
				const takeTurn = await DialogV2.confirm({
					window: { title: loc('FU.DialogDefeatedTurnTitle', '进行回合？') },
					content: loc('FU.DialogDefeatedTurnContent', '你即将与一个被击败的战斗者进行回合。你想继续吗？'),
				});
				if (!takeTurn) return;
			}
		}
		await combat.startTurn(combatant);
		// Auto-select the acting token so the bottom action HUD switches to this character immediately.
		try {
			const tokenId = combatant?.token?.id ?? combatant?.tokenId;
			const canvasToken = tokenId ? globalThis.canvas?.tokens?.get?.(tokenId) : null;
			if (canvasToken && (this._canManage() || this._ownsCombatant(combatant)) && typeof canvasToken.control === 'function') {
				canvasToken.control({ releaseOthers: true });
			}
		} catch { /* ignore */ }
	}

	async _endTurn(combat, combatant) {
		await combat.endTurn(combatant);
	}

	/** GM-only "team initiative" flow (mirrors `FUCombatTracker.#onRollAll`). */
	async _handleRollTeamInit() {
		const combat = this._resolveCombat();
		if (!combat || !this._canManage()) return;

		const characters = collectionToArray(combat.combatants)
			.filter((combatant) => combatant.actor?.type === 'character')
			.map((combatant) => ({ value: combatant.actorId ?? combatant.actor?.id, label: combatant.name }))
			.filter((entry, index, list) => entry.value && list.findIndex((other) => other.value === entry.value) === index);

		if (characters.length === 0) {
			globalThis.ui?.notifications?.warn?.(loc('FU.DialogRollAllNoCharacter', '当前遭遇中没有角色参战者。'));
			return;
		}

		const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
		const renderTemplate = globalThis.foundry?.applications?.handlebars?.renderTemplate;
		let leaderId = characters[0].value;

		if (characters.length > 1 && DialogV2?.prompt && typeof renderTemplate === 'function') {
			leaderId = await DialogV2.prompt({
				window: { title: loc('FU.DialogRollAllLeaderTitle', '全员掷骰 — 选择领队') },
				content: await renderTemplate(systemPath('templates/dialog/dialog-roll-all-leader.hbs'), {
					characters,
					selected: characters[0].value,
				}),
				rejectClose: false,
				ok: {
					label: loc('FU.DialogRollAllLabel', '全员掷骰'),
					callback: (event, button, dialog) => {
						const select = dialog?.element?.querySelector?.('select[name="leader"]');
						if (select instanceof HTMLSelectElement) return select.value;
						return undefined;
					},
				},
			});
		}

		if (!leaderId) {
			console.warn('[ff-battle-bar] No leader was selected for the initiative group check');
			return;
		}

		const leader = globalThis.game?.actors?.get?.(leaderId);
		if (!leader) {
			console.warn(`[ff-battle-bar] Could not find the leader actor ${leaderId}`);
			return;
		}

		// Prefer the owning player's client when a single assigned owner is online.
		const runtime = await loadRuntimeModules();
		const users = globalThis.game?.users ? collectionToArray(globalThis.game.users) : [];
		const owners = users.filter((user) => user.active && !user.isGM && leader.testUserPermission?.(user, 'OWNER'));
		const assignedOwners = owners.filter((user) => user.character?.id === leader.id);
		if (assignedOwners.length === 1 && runtime.MESSAGES && typeof globalThis.game?.projectfu?.socket?.executeForUsers === 'function') {
			await globalThis.game.projectfu.socket.executeForUsers(runtime.MESSAGES.RequestInitiativeRollAll, [assignedOwners[0].id], leader.id);
			return;
		}
		if (owners.length === 0) {
			globalThis.ui?.notifications?.warn?.(loc('FU.DialogRollAllNoOwnerWarning', '当前没有已连接的玩家拥有该领队角色 — 将由 GM 代为进行先攻检定。'));
		} else if (owners.length > 1) {
			globalThis.ui?.notifications?.warn?.(loc('FU.DialogRollAllAmbiguousOwnerWarning', '当前没有已连接的玩家被分配到该领队角色 — 将由 GM 代为进行先攻检定。'));
		}
		if (runtime.Checks?.groupCheck && runtime.GroupCheck?.initInitiativeCheck) {
			await runtime.Checks.groupCheck(leader, runtime.GroupCheck.initInitiativeCheck);
		}
	}

	_canManage() {
		return Boolean(globalThis.game?.user?.isGM);
	}

	_ownsCombatant(combatant) {
		try {
			return Boolean(combatant?.isOwner || combatant?.actor?.isOwner);
		} catch {
			return false;
		}
	}
}

// ---------------------------------------------------------------------------
// Storage helpers (collapsed state)
// ---------------------------------------------------------------------------

function readCollapsedState() {
	try {
		return globalThis.sessionStorage?.getItem?.(COLLAPSED_STORAGE_KEY) === '1';
	} catch {
		return false;
	}
}

function writeCollapsedState(collapsed) {
	try {
		globalThis.sessionStorage?.setItem?.(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
	} catch {
		/* ignore */
	}
}

export default FinalFallBattleBar;
