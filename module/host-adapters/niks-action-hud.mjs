/**
 * Final Fantasy X — Spira Slate host adapter for Nik's Action HUD (vendor 14.17.0).
 *
 * Clean-room integration that only touches the vendor's public extension points
 * (`scripts/api.js` moduleApi, `BaseSystemAdapter` contract, `Hooks.on('niks-action-hud.apiReady')`):
 *
 *   - Registers `ProjectFUAdapter` for system id `"projectfu"` with `priority: 100`,
 *     `source: "projectfu"` via `api.registerSystemAdapter(...)`.
 *   - Idempotently repairs `window.ActionHUD.adapter` on `init` / `setup` / `ready` so the
 *     vendor's generic fallback never overwrites the ProjectFU adapter.
 *   - 6 Chinese-first categories matching FinalFall rules:
 *       attack(攻击) · spell(咒语) · skill(技能) · inventory(库存) · action(动作) · check(检定)
 *   - End-Turn bridge: clicking Nik's End Turn calls `combat.endTurn(activeCombatant)`
 *     (NEVER `combat.nextTurn()`), with ownership + active-combatant guards.
 *   - Target lock readout via `niks-action-hud.modifyActionMenuData` + a tiny pill anchored
 *     to `#nah-dock` (respects party study reveal for non-GM).
 *
 * All DOM / Foundry runtime access is guarded so this module is Node/Vitest-importable with
 * zero side effects. Native Foundry without `niks-action-hud` → `registerNiksActionHudAdapter()`
 * is a silent no-op.
 */

import { formatBilingualItemName } from '../helpers/display-names.mjs';

// ---------------------------------------------------------------------------
// Constants (vendor contract)
// ---------------------------------------------------------------------------

export const NAH_MODULE_ID = 'niks-action-hud';
export const NAH_SYSTEM_ID = 'projectfu';
export const NAH_ADAPTER_PRIORITY = 100;
export const NAH_ADAPTER_SOURCE = 'projectfu';

const HUD_REPAIR_MARK = '_ffProjectfuHudRepair';
const TARGET_PILL_ID = 'ff-nah-target-pill';
const TURN_BAR_ID = 'ff-nah-turn-bar';
const OH_EFFECT_SCOPE = 'projectfu';
const LEGACY_DISPLAYNAMES_REF = 'legacyDisplayNames';

// ---------------------------------------------------------------------------
// Static Chinese dictionaries (Spira Slate / FinalFall UI chrome — TPL 1.0)
// ---------------------------------------------------------------------------

const CATEGORY_DEFS = Object.freeze([
	{ systemId: 'attack', label: '攻击', icon: 'ra ra-crossed-swords', useSidebar: false },
	{ systemId: 'spell', label: '咒语', icon: 'ra ra-crystal-wand', useSidebar: false },
	{ systemId: 'skill', label: '技能', icon: 'ra ra-trophy', useSidebar: false },
	{ systemId: 'inventory', label: '库存', icon: 'ra ra-ammo-bag', useSidebar: false },
	{ systemId: 'action', label: '动作', icon: 'ra ra-shield', useSidebar: false },
	{ systemId: 'check', label: '检定', icon: 'ra ra-dice-six', useSidebar: false },
]);

export const STATIC_CATEGORY_LABELS = Object.freeze(
	Object.fromEntries(CATEGORY_DEFS.map((c) => [c.systemId, c.label])),
);

const ATTRIBUTE_ABBR = Object.freeze({ dex: 'DEX', ins: 'INS', mig: 'MIG', wlp: 'WLP' });

const DAMAGE_TYPE_ZH = Object.freeze({
	physical: '物理',
	air: '风',
	bolt: '雷',
	dark: '暗',
	earth: '地',
	fire: '火',
	ice: '冰',
	light: '光',
	poison: '毒',
	untyped: '无属性',
});

const DEFENSE_LABEL = Object.freeze({
	def: 'DEF',
	mdef: 'MDEF',
	dex: 'DEX',
	ins: 'INS',
	mig: 'MIG',
	wlp: 'WLP',
});

const TARGETING_LABEL = Object.freeze({
	self: '自身',
	single: '单体',
	multiple: '多体',
	weapon: '武器',
	special: '任意',
});

const TARGET_COUNT_ZH = Object.freeze({ 1: '单体', 2: '双体', 3: '三体', 4: '四体', 5: '五体' });

const RESOURCE_LABEL = Object.freeze({ mp: 'MP', hp: 'HP', ip: 'IP', fp: 'FP', exp: 'XP', zenit: 'Z' });

const ACTION_ENTRIES = Object.freeze([
	{ id: 'ff:action:guard', action: 'guard', label: '防御 Guard', glyph: '🛡', subtitle: '进入防御姿态' },
	{ id: 'ff:action:hinder', action: 'hinder', label: '阻碍 Hinder', glyph: '✋', subtitle: '尝试干扰目标' },
	{ id: 'ff:action:study', action: 'study', label: '研究 Study', glyph: '📖', subtitle: '洞察目标情报' },
	{ id: 'ff:action:equipment', action: 'equipment', label: '换装 Equipment', glyph: '🎒', subtitle: '切换装备' },
	{ id: 'ff:action:objective', action: 'objective', label: '推进目标 Objective', glyph: '⏱', subtitle: '推动目标时钟' },
]);

const RANDOM_TARGET_ACTION_ID = 'ff:action:random-target';

const CHECK_ENTRIES = Object.freeze([
	{ id: 'ff:check:attribute', kind: 'attribute', label: '属性检定', subtitle: '选择属性进行检定', icon: 'ra ra-dice-six' },
	{ id: 'ff:check:open', kind: 'open', label: '开放检定', subtitle: '无难度开放式检定', icon: 'ra ra-dice-six' },
	{ id: 'ff:check:group', kind: 'group', label: '团队检定', subtitle: '队伍协作检定', icon: 'ra ra-two-dice' },
	{ id: 'ff:check:initiative', kind: 'initiative', label: '先攻检定', subtitle: '团队先攻检定', icon: 'ra ra-dice-six' },
]);

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

const CJK_RE = /[\u4e00-\u9fff]/;

/** Safely read the runtime `game` object (undefined in Node/Vitest). */
function gameRef() {
	try {
		return globalThis.game ?? null;
	} catch {
		return null;
	}
}

/** Safely read the runtime `window.ActionHUD` (undefined in Node/Vitest). */
function actionHudRef(globalRef = globalThis) {
	try {
		return globalRef?.window?.ActionHUD ?? globalRef?.ActionHUD ?? globalThis.window?.ActionHUD ?? globalThis.ActionHUD ?? null;
	} catch {
		return null;
	}
}

/** Read the vendor module entry, if it is active. */
function nahModule() {
	try {
		return gameRef()?.modules?.get?.(NAH_MODULE_ID) ?? null;
	} catch {
		return null;
	}
}

/** Localize an FU i18n key with a static Chinese fallback (pure-safe). */
function loc(key, fallback) {
	const i18n = gameRef()?.i18n;
	try {
		if (i18n?.has?.(key)) {
			const value = i18n.localize(key);
			if (value && value !== key) return value;
		}
	} catch {
		/* ignore */
	}
	return fallback ?? key;
}

/** Localize a plain zh key with English fallback. */
function zh(key, fallback) {
	return loc(key, fallback);
}

/** Convert any collection-ish iterable (Array / foundry Collection / iterable) to a plain array. */
function toArray(collection) {
	if (!collection) return [];
	if (Array.isArray(collection)) return collection.filter((v) => v != null);
	if (typeof collection.contents !== 'undefined' && collection.contents !== null) {
		return Array.from(collection.contents ?? []).filter((v) => v != null);
	}
	if (typeof collection[Symbol.iterator] === 'function') {
		return Array.from(collection).filter((v) => v != null);
	}
	if (typeof collection.values === 'function') {
		return Array.from(collection.values()).filter((v) => v != null);
	}
	if (typeof collection[Symbol.asyncIterator] === 'function') {
		return [];
	}
	if (typeof collection === 'object') {
		return Object.values(collection).filter((v) => v != null);
	}
	return [];
}

/** Read an attribute value from a sparse item attributes model (v1 or v2 shapes). */
function readAttribute(attrs, key, which = 'primary') {
	if (!attrs) return null;
	if (which === 'primary') {
		const primary = attrs.primary;
		if (typeof primary === 'string') return primary;
		if (primary && typeof primary.value === 'string') return primary.value;
		return null;
	}
	const secondary = attrs.secondary;
	if (typeof secondary === 'string') return secondary;
	if (secondary && typeof secondary.value === 'string') return secondary.value;
	return null;
}

/** Read an accuracy bonus number from a sparse weapon/system shape. */
function readAccuracyBonus(system) {
	if (!system) return 0;
	const candidates = [system.accuracy, system.accuracy?.value, system.rollInfo?.accuracy, system.rollInfo?.accuracy?.value];
	for (const value of candidates) {
		if (typeof value === 'number' && Number.isFinite(value)) return value;
	}
	return 0;
}

/** Read a numeric damage bonus from a sparse item system. */
function readDamageValue(system) {
	const candidates = [system?.damage?.value, system?.damage, system?.rollInfo?.damage?.value];
	for (const value of candidates) {
		if (typeof value === 'number' && Number.isFinite(value)) return value;
	}
	if (system?.damage?.hasDamage === false) return 0;
	return null;
}

/** Format an accuracy bonus with explicit sign (`+1` / `-2` / `0`). */
function signedNumber(value) {
	const n = Number(value);
	if (!Number.isFinite(n)) return '';
	return n >= 0 ? `+${n}` : `${n}`;
}

/** Build an accuracy formula string, e.g. `[DEX+MIG]+1` (attribute order normalized). */
export function formatAccuracyFormula(primary, secondary, bonus = 0) {
	const parts = [];
	if (primary) parts.push(ATTRIBUTE_ABBR[primary] ?? String(primary).toUpperCase());
	if (secondary) parts.push(ATTRIBUTE_ABBR[secondary] ?? String(secondary).toUpperCase());
	const base = parts.length ? `[${parts.join('+')}]` : '';
	const bonusText = signedNumber(Number(bonus) || 0);
	return `${base}${bonusText}`;
}

/** Format damage meta: `HR+5 · 物理` (or `HR+5` when untyped/no type). */
export function formatDamageMeta(damageType, hrBonus) {
	const bonus = Number(hrBonus);
	const hasBonus = Number.isFinite(bonus) && bonus !== 0;
	const typeZh = DAMAGE_TYPE_ZH[damageType] ?? (damageType ? String(damageType) : '');
	const pieces = [];
	if (hasBonus) pieces.push(`HR${signedNumber(bonus)}`);
	else pieces.push('HR+0');
	if (typeZh && typeZh !== '无属性') pieces.push(typeZh);
	return pieces.join(' · ');
}

/** Parse an mp cost expression into a finite number, when statically resolvable. */
export function parseResourceCost(value) {
	if (value === null || value === undefined || value === '') return null;
	if (typeof value === 'number') return Number.isFinite(value) ? value : null;
	const text = String(value).trim();
	if (/^-?\d+$/.test(text)) return parseInt(text, 10);
	return null;
}

/** Format MP/IP label (`MP 4`). */
export function formatResourceCostLabel(resource, amount) {
	if (amount === null || amount === undefined) return '';
	const label = RESOURCE_LABEL[resource] ?? String(resource ?? '').toUpperCase();
	if (!label) return `×${amount}`;
	return `${label} ${amount}`;
}

/** Whether an actor has enough of a resource to pay `cost`. */
function hasEnoughResource(actor, resource, cost) {
	if (cost === null || cost === undefined || cost <= 0) return true;
	const res = actor?.system?.resources?.[resource];
	if (!res) return true;
	if (typeof res.value !== 'number') return true;
	return res.value >= cost;
}

/** Check the actor's resource math for a spell-like cost description. */
function readSpellCost(item) {
	const s = item?.system;
	if (!s) return { resource: null, amount: null, label: '' };
	const costModel = s.cost;
	if (costModel && costModel.amount) {
		const amount = parseResourceCost(costModel.amount);
		const resource = costModel.resource || 'mp';
		return { resource, amount, label: formatResourceCostLabel(resource, amount) };
	}
	if (s.mpCost && s.mpCost.value) {
		const amount = parseResourceCost(s.mpCost.value);
		return { resource: 'mp', amount, label: formatResourceCostLabel('mp', amount) };
	}
	if (s.resource && s.resource.enabled) {
		const amount = parseResourceCost(s.resource.amount);
		const resource = s.resource.type || 'mp';
		return { resource, amount, label: formatResourceCostLabel(resource, amount) };
	}
	return { resource: null, amount: null, label: '' };
}

/** Targeting summary label for a spell-like item. */
function readTargetingLabel(item) {
	const t = item?.system?.targeting;
	if (!t) return '';
	const rule = t.rule ?? t;
	if (rule === 'multiple') {
		const n = Number(t.max);
		return TARGET_COUNT_ZH[n] ?? `${n || ''}目标`;
	}
	if (rule && TARGETING_LABEL[rule]) return TARGETING_LABEL[rule];
	return '';
}

/** Format a spell meta line: `MP 4 · 单体 · 火`. */
export function formatSpellMeta(item) {
	const cost = readSpellCost(item);
	const pieces = [];
	const costLabel = cost.label;
	if (costLabel) pieces.push(costLabel);
	const targeting = readTargetingLabel(item);
	if (targeting) pieces.push(targeting);
	const s = item?.system;
	if (s?.rollInfo?.damage) {
		const dmg = readDamageValue(s.rollInfo);
		const type = s.rollInfo.damage.type?.value ?? s.rollInfo.damage.type;
		if (dmg !== null || type) {
			if (type && DAMAGE_TYPE_ZH[type] && type !== 'untyped') pieces.push(DAMAGE_TYPE_ZH[type]);
			else if (s.isOffensive?.value) pieces.push('伤害');
		}
	}
	return pieces.join(' · ');
}

/** Is a skill-like item purely passive? */
export function isPassiveSkillItem(item) {
	const s = item?.system;
	if (!s) return true;
	if (typeof s.passive === 'boolean') return s.passive;
	return !(s.hasRoll?.value || s.useWeapon?.accuracy || s.damage?.hasDamage || (s.effects?.entries?.length ?? 0) > 0);
}

/** Whether a `classFeature` / `miscAbility` item qualifies as an activatable skill. */
function isActiveFeatureItem(item) {
	const s = item?.system;
	if (!s) return false;
	if (item.type === 'skill' || item.type === 'heroic' || item.type === 'miscAbility') {
		return !isPassiveSkillItem(item);
	}
	if (item.type === 'classFeature') {
		const data = s.data;
		if (data && typeof data === 'object') {
			// Rollable class feature data models expose a rollable behaviour.
			if (typeof data.useEquipment === 'object' || typeof data.usesInCombat === 'object') return true;
			if (data.isActive === true || data.active === true) return true;
			if (typeof data.hasRoll === 'object' && data.hasRoll?.value === true) return true;
			if (data.traits?.length > 0 || data.type || data.category) return true;
		}
		if (s.isActive === true || s.active === true) return true;
		if (s.passive === false) return true;
		if (s.hasRoll?.value === true) return true;
		if (s.cost?.amount || s.cost?.resource) return true;
		if (typeof item.system.data?.prepare === 'function' || typeof item.system.data?.use === 'function') return true;
		if (typeof item.roll === 'function' && item.system.data && typeof item.system.data === 'object') return true;
		return false;
	}
	return false;
}

/** Get an item's rollable type-group label (Chinese). */
function itemCategoryLabel(item) {
	switch (item?.type) {
		case 'weapon':
		case 'customWeapon':
		case 'basic':
			return '攻击';
		case 'spell':
			return '咒语';
		case 'skill':
			return '技能';
		case 'heroic':
			return '英雄技能';
		case 'miscAbility':
			return '能力';
		case 'classFeature':
			return '职业特性';
		case 'consumable':
			return '消耗品';
		default:
			return '';
	}
}

/** Acquire the bilingual display name for an actor item. */
export function getDisplayName(item, actor = null) {
	if (!item) return '';
	const raw = String(item.name ?? '');
	const fuid = item.system?.fuid ?? item.fuid ?? '';
	// Persisted per-actor override (legacy displayNames) wins when present.
	const legacy = actor?.getFlag?.(OH_EFFECT_SCOPE, LEGACY_DISPLAYNAMES_REF);
	if (legacy && typeof legacy === 'object') {
		const id = item.id;
		if (id && typeof legacy[id] === 'string' && legacy[id].trim()) return legacy[id].trim();
		const uuid = item.uuid;
		if (uuid && typeof legacy[uuid] === 'string' && legacy[uuid].trim()) return legacy[uuid].trim();
	}
	if (!raw) return '';
	// Already bilingual / Chinese: pass through (idempotent formatter).
	return formatBilingualItemName({ name: raw, system: { fuid } });
}

/** Resolve the default icon path for an item type when `img` is missing. */
function safeItemImg(item, fallback = 'icons/svg/item-bag.svg') {
	const img = item?.img;
	if (typeof img === 'string' && img.trim()) return img.trim();
	return fallback;
}

/** Read the actor's equipped item (resolver-like, tolerant of sparse mocks). */
function getEquippedSlot(actor, slot) {
	const id = actor?.system?.equipped?.[slot];
	if (!id) return null;
	const item = actor.items?.get?.(id);
	return item ?? null;
}

/** Build a synthetic unarmed-strike item row when no weapon is equipped. */
function buildUnarmedStrikeStub(actor) {
	const primary = 'dex';
	const secondary = 'mig';
	return {
		id: 'ff:unarmed-strike',
		name: '徒手攻击 Unarmed Strike',
		img: 'systems/projectfu/styles/static/affinities/physical.svg',
		system: {
			fuid: 'unarmed-strike',
			description: '未装备武器时的徒手攻击。',
			attributes: { primary: { value: primary }, secondary: { value: secondary } },
			accuracy: { value: 0 },
			damage: { value: 0, type: { value: 'physical' } },
			damageType: { value: 'physical' },
		},
		_synthetic: true,
		_actor: actor,
	};
}

/** Gather weapon-like attack items: equipped weapons + NPC basics + unarmed strike fallback. */
export function getWeaponItems(actor) {
	if (!actor) return [];
	const sourceItems = toArray(actor.items);
	const found = [];

	const isNpc = actor.type === 'npc';
	if (isNpc) {
		if (actor.system?.useEquipment?.value === false) {
			for (const item of sourceItems) {
				if (item.type === 'basic') found.push(item);
			}
		} else {
			for (const slot of ['mainHand', 'offHand', 'armor']) {
				const equipped = getEquippedSlot(actor, slot);
				if (equipped && (equipped.type === 'weapon' || equipped.type === 'customWeapon' || equipped.type === 'basic')) {
					found.push(equipped);
				}
			}
		}
	} else {
		for (const slot of ['mainHand', 'offHand', 'phantom', 'armor']) {
			const equipped = getEquippedSlot(actor, slot);
			if (equipped && (equipped.type === 'weapon' || equipped.type === 'customWeapon' || equipped.type === 'basic')) {
				found.push(equipped);
			}
		}
	}

	// De-duplicate by item id while preserving order.
	const weapons = [];
	for (const item of found) {
		if (!item || typeof item.type !== 'string') continue;
		if (item.id && weapons.some((w) => w.id === item.id)) continue;
		weapons.push(item);
	}

	if (weapons.length === 0) {
		// Fallback: unarmed strike item if owned on the actor, else a synthetic stub.
		const unarmed = sourceItems.find((i) => i.system?.fuid === 'unarmed-strike' || i.name === 'Unarmed Strike');
		weapons.push(unarmed ?? buildUnarmedStrikeStub(actor));
	}
	return weapons;
}

/** Gather spell items on an actor. */
export function getSpellItems(actor) {
	return toArray(actor?.items).filter((item) => item?.type === 'spell');
}

/** Gather active skill items on an actor. */
export function getSkillItems(actor) {
	const items = toArray(actor?.items);
	const result = [];
	for (const item of items) {
		if (!item) continue;
		const type = item.type;
		if (type === 'skill' || type === 'heroic' || type === 'miscAbility') {
			if (!isPassiveSkillItem(item)) result.push(item);
		} else if (type === 'classFeature') {
			if (isActiveFeatureItem(item)) result.push(item);
		}
	}
	return result;
}

/** Gather consumable inventory items on an actor. */
export function getInventoryItems(actor) {
	return toArray(actor?.items).filter((item) => item?.type === 'consumable');
}

/** Deterministic sort for stable list ordering. */
function sortByName(list) {
	return [...list].sort((a, b) => String(getDisplayName(a) || a.name || '').localeCompare(String(getDisplayName(b) || b.name || ''), 'zh-Hans-CN'));
}

// ---------------------------------------------------------------------------
// Pure category projections (per-projectfu)
// ---------------------------------------------------------------------------

/** Projection for the 攻击 (attack) category. */
export function buildAttackData(actor) {
	const items = getWeaponItems(actor);
	const list = sortByName(items).map((item) => {
		const s = item.system ?? {};
		const accuracyBonus = readAccuracyBonus(s);
		const primary = readAttribute(s.attributes, 'primary', 'primary') ?? readAttribute(s.rollInfo?.attributes, 'primary', 'primary');
		const secondary = readAttribute(s.attributes, 'secondary', 'secondary') ?? readAttribute(s.rollInfo?.attributes, 'secondary', 'secondary');
		const accuracy = formatAccuracyFormula(primary, secondary, accuracyBonus);
		const hrBonus = readDamageValue(s);
		const damageType = s.damageType?.value ?? s.damageType ?? s.damage?.type?.value ?? s.damage?.type ?? s.rollInfo?.damage?.type?.value ?? 'physical';
		const damage = formatDamageMeta(damageType, hrBonus ?? 0);
		const row = {
			id: item.id,
			name: getDisplayName(item, actor),
			img: safeItemImg(item),
			cost: `${accuracy} · ${damage}`,
			description: typeof s.description === 'string' ? s.description : (s.description?.value ?? ''),
			category: 'attack',
			activationType: 'attack',
			_accuracy: accuracy,
			_damage: damage,
			_isExhausted: false,
		};
		if (item._synthetic) row._synthetic = true;
		return row;
	});
	return {
		title: zh('ff.nah.attack', '攻击'),
		theme: 'spira-slate',
		hasTabs: false,
		hasSubTabs: false,
		items: list,
	};
}

/** Projection for the 咒语 (spell) category. */
export function buildSpellData(actor) {
	const items = sortByName(getSpellItems(actor));
	const list = items.map((item) => {
		const cost = readSpellCost(item);
		const meta = formatSpellMeta(item);
		const enough = hasEnoughResource(actor, cost.resource ?? 'mp', cost.amount);
		const description = typeof item.system?.description === 'string' ? item.system.description : (item.system?.description?.value ?? '');
		const metaLine = meta + (!enough ? ' · 魔力不足' : '');
		return {
			id: item.id,
			name: getDisplayName(item, actor),
			img: safeItemImg(item),
			cost: metaLine,
			description,
			category: 'spell',
			isExhausted: !enough,
			_feeInsufficient: !enough,
			_mpCost: cost.amount ?? 0,
			_meta: meta,
		};
	});
	return {
		title: zh('ff.nah.spell', '咒语'),
		theme: 'spira-slate',
		hasTabs: false,
		hasSubTabs: false,
		items: list,
	};
}

/** Projection for the 技能 (skill) category. */
export function buildSkillData(actor) {
	const items = sortByName(getSkillItems(actor));
	const list = items.map((item) => {
		const s = item.system ?? {};
		const meta = buildSkillMeta(item);
		return {
			id: item.id,
			name: getDisplayName(item, actor),
			img: safeItemImg(item),
			cost: meta,
			description: typeof s.description === 'string' ? s.description : (s.description?.value ?? ''),
			category: 'skill',
			_isExhausted: false,
			_meta: meta,
		};
	});
	return {
		title: zh('ff.nah.skill', '技能'),
		theme: 'spira-slate',
		hasTabs: false,
		hasSubTabs: false,
		items: list,
	};
}

/** Compact meta line for a skill-like item. */
function buildSkillMeta(item) {
	const s = item?.system ?? {};
	const pieces = [];
	const attrPrimary = readAttribute(s.attributes, 'primary', 'primary');
	const attrSecondary = readAttribute(s.attributes, 'secondary', 'secondary');
	if (attrPrimary && s.hasRoll?.value) {
		const acc = readAccuracyBonus(s);
		pieces.push(formatAccuracyFormula(attrPrimary, attrSecondary, acc));
	}
	const hr = readDamageValue(s);
	const dmgType = s.damage?.type?.value ?? s.damage?.type ?? s.damageType?.value ?? s.damageType;
	if (s.damage?.hasDamage || (hr !== null && hr !== 0)) {
		pieces.push(formatDamageMeta(dmgType, hr ?? 0));
	}
	const cost = readSpellCost(item);
	if (cost.label) pieces.push(cost.label);
	const targeting = readTargetingLabel(item);
	if (targeting && targeting !== '自身') pieces.push(targeting);
	return pieces.join(' · ');
}

/** Projection for the 库存 (inventory) category with IP label. */
export function buildInventoryData(actor) {
	const items = sortByName(getInventoryItems(actor));
	const list = items.map((item) => {
		const s = item.system ?? {};
		const cost = parseResourceCost(s.ipCost?.value ?? s.ipCost);
		const metaPieces = [];
		if (cost !== null) metaPieces.push(formatResourceCostLabel('ip', cost));
		const qty = s.quantity?.value ?? s.quantity;
		if (typeof qty === 'number' && qty > 1) metaPieces.push(`×${qty}`);
		if (s.damage?.enabled) {
			const amount = Number(s.damage.amount) || 0;
			const type = (toArray(s.damage.types)[0] ?? 'physical');
			metaPieces.push(`HP${signedNumber(amount)} ${DAMAGE_TYPE_ZH[type] ?? ''}`.trim());
		}
		const ip = Number(s.ipCost?.value ?? s.ipCost);
		const enoughIp = !Number.isFinite(ip) || ip <= 0 || hasEnoughResource(actor, 'ip', ip);
		return {
			id: item.id,
			name: getDisplayName(item, actor),
			img: safeItemImg(item),
			cost: metaPieces.join(' · '),
			description: typeof s.description === 'string' ? s.description : (s.description?.value ?? ''),
			category: 'inventory',
			_isExhausted: false,
			_feeInsufficient: !enoughIp,
		};
	});
	const ip = actor?.system?.resources?.ip;
	const ipValue = typeof ip?.value === 'number' ? ip.value : null;
	const ipMax = typeof ip?.max === 'number' ? ip.max : null;
	const title = ipValue !== null && ipMax !== null ? `库存 (IP ${ipValue}/${ipMax})` : '库存';
	return {
		title,
		theme: 'spira-slate',
		hasTabs: false,
		hasSubTabs: false,
		items: list,
	};
}

/** Projection for the 动作 (action) category — includes GM-only random target. */
export function buildActionData(actor, options = {}) {
	const isGM = options?.isGM === true;
	const guardActive = isGuardActive(actor);
	const list = ACTION_ENTRIES.map((entry) => {
		const active = entry.action === 'guard' ? guardActive : false;
		return {
			id: entry.id,
			name: entry.label,
			cost: active ? '已激活' : entry.subtitle,
			description: entry.subtitle,
			category: 'action',
			_action: entry.action,
			_active: active,
			isExhausted: active,
			_isExhausted: false,
			activationIcon: `<span class="nah-act-icon">${entry.glyph}</span>`,
		};
	});
	if (isGM) {
		list.push({
			id: RANDOM_TARGET_ACTION_ID,
			name: '随机目标',
			cost: '随机指定一名友方 PC 为目标',
			description: '随机指定一名友方 PC 为目标',
			category: 'action',
			_action: 'random-target',
			_isExhausted: false,
			activationIcon: '<span class="nah-act-icon">🎯</span>',
		});
	}
	return {
		title: zh('ff.nah.action', '动作'),
		theme: 'spira-slate',
		hasTabs: false,
		hasSubTabs: false,
		items: list,
	};
}

/** Whether the actor currently has the Guard status active. */
export function isGuardActive(actor) {
	try {
		return Boolean(actor?.statuses?.has?.('guard'));
	} catch {
		return false;
	}
}

/** Projection for the 检定 (check) category. */
export function buildCheckData(actor) {
	const list = CHECK_ENTRIES.map((entry) => ({
		id: entry.id,
		name: entry.label,
		cost: entry.subtitle,
		description: entry.subtitle,
		category: 'check',
		_check: entry.kind,
		favoritable: false,
		_isExhausted: false,
		isAbilityRoll: true,
		activationIcon: `<span class="nah-act-icon"><i class="${entry.icon}"></i></span>`,
	}));
	return {
		title: zh('ff.nah.check', '检定'),
		theme: 'spira-slate',
		hasTabs: false,
		hasSubTabs: false,
		items: list,
	};
}

// ---------------------------------------------------------------------------
// ProjectFUAdapter prototype mixin (mounted on class extends api.BaseSystemAdapter)
// ---------------------------------------------------------------------------

const ProjectFuAdapterCore = {
	systemId: NAH_SYSTEM_ID,

	getDefaultLayout() {
		return CATEGORY_DEFS.map((cat) => ({
			systemId: cat.systemId,
			label: cat.label,
			icon: cat.icon,
			type: 'submenu',
			useSidebar: cat.useSidebar,
		}));
	},

	/**
	 * Always expose the 6 FinalFall categories in canonical order.
	 * The vendor `BaseSystemAdapter.getActionCategories()` reads `configuration.customMenu`,
	 * whose factory default is a D&D5e layout (`attack / magic / feature / legendary / utility / item`),
	 * which would hide `action` (`动作`) and show generic `Abilities` (`能力`).
	 */
	getActionCategories() {
		return CATEGORY_DEFS.map((cat) => ({
			id: `menu-${cat.systemId}`,
			systemId: cat.systemId,
			label: cat.label,
			icon: cat.icon,
			type: 'submenu',
			cssClass: `btn-menu-${cat.systemId}`,
			useSidebar: cat.useSidebar,
		}));
	},

	getSubMenuDataSync(actor, categoryId, category = null) {
		const sysId = resolveCategorySystemId(categoryId, category);
		return buildSubMenuData(actor, sysId);
	},

	async getSubMenuData(actor, categoryId, category = null) {
		const sysId = resolveCategorySystemId(categoryId, category);
		const data = buildSubMenuData(actor, sysId);
		try {
			globalThis.Hooks?.callAll?.(`${NAH_MODULE_ID}.modifyActionMenuData`, data, actor, sysId);
		} catch {
			/* hook surface absent — ignore */
		}
		return data;
	},

	_getSystemSubMenuDataSync(actor, systemId, menuData) {
		return buildSubMenuData(actor, systemId, menuData);
	},

	async _getSystemSubMenuData(actor, systemId, menuData) {
		const data = buildSubMenuData(actor, systemId, menuData);
		try {
			globalThis.Hooks?.callAll?.(`${NAH_MODULE_ID}.modifyActionMenuData`, data, actor, systemId);
		} catch {
			/* ignore */
		}
		return data;
	},

	actorHasLegendary() {
		return false;
	},

	getFavoriteUses(actor, itemId, item = null) {
		const resolved = item ?? actor?.items?.get?.(itemId);
		if (resolved?.type === 'consumable') {
			const ip = Number(resolved.system?.ipCost?.value ?? resolved.system?.ipCost ?? 0);
			if (Number.isFinite(ip) && ip > 0) {
				return { value: ip, max: null, label: `${ip} IP`, isExhausted: false };
			}
		}
		if (resolved?.type === 'spell') {
			const cost = readSpellCost(resolved);
			if (cost.amount !== null && cost.amount > 0) {
				const enough = hasEnoughResource(actor, cost.resource ?? 'mp', cost.amount);
				return { value: cost.amount, max: null, label: `${RESOURCE_LABEL[cost.resource] ?? 'MP'} ${cost.amount}`, isExhausted: !enough };
			}
		}
		return null;
	},

	async buildTooltipData(actor, item, options = {}) {
		const resolvedItem = item ?? null;
		const targetId = String(options?.itemId ?? resolvedItem?.id ?? '');
		const categoryCandidates = Array.from(new Set([
			options?.category,
			options?.systemId,
			isActionItemId(targetId) ? 'action' : null,
			isCheckItemId(targetId) ? 'check' : null,
		].filter(Boolean)));
		let matched = null;
		for (const categoryId of categoryCandidates) {
			const data = buildSubMenuData(actor, resolveCategorySystemId(categoryId, null));
			const found = (data?.items ?? []).find((entry) => entry?.id === targetId);
			if (found) {
				matched = found;
				break;
			}
		}
		if (!matched && targetId) {
			for (const categoryId of ['attack', 'spell', 'skill', 'inventory', 'action', 'check']) {
				const data = buildSubMenuData(actor, categoryId);
				const found = (data?.items ?? []).find((entry) => entry?.id === targetId);
				if (found) {
					matched = found;
					break;
				}
			}
		}
		if (!matched) return null;
		return projectTooltipData(actor, matched, resolvedItem, options);
	},

	async executeAction(actor, actionId) {
		const id = String(actionId ?? '');
		if (isActionItemId(id) || isCheckItemId(id)) {
			return this.useItem(actor, id, null);
		}
		return null;
	},

	async useItem(actor, itemId, event = null) {
		if (!actor || !itemId) return null;
		const id = String(itemId);
		const shift = Boolean(event?.shiftKey);

		if (isActionItemId(id)) {
			return handleActionItem(actor, id, event);
		}
		if (isCheckItemId(id)) {
			return handleCheckItem(actor, id);
		}

		const item = actor.items?.get?.(id) ?? actor.items?.find?.((it) => it?.id === id) ?? null;
		if (!item) {
			globalThis.ui?.notifications?.warn?.(`未找到物品：${id}`);
			return null;
		}

		const spellCost = item.type === 'spell' ? readSpellCost(item) : null;
		if (spellCost?.amount !== null && spellCost?.amount > 0 && !hasEnoughResource(actor, spellCost.resource ?? 'mp', spellCost.amount)) {
			const message = `${getDisplayName(item, actor)} 需要 ${spellCost.label}，资源不足。`;
			globalThis.ui?.notifications?.warn?.(message);
			return null;
		}

		if (typeof item.roll === 'function') {
			return item.roll({ shift, alt: false, ctrl: false, meta: false });
		}
		return item.sheet?.render?.(true) ?? null;
	},

	createSystemMacro() {
		return null;
	},
};

function isActionItemId(id) {
	return typeof id === 'string' && id.startsWith('ff:action:');
}

function isCheckItemId(id) {
	return typeof id === 'string' && id.startsWith('ff:check:');
}

/** Resolve `menu-<id>` / `custom-<id>` / `<id>` to the system category id. */
function resolveCategorySystemId(categoryId, category = null) {
	const explicit = category?.systemId;
	if (explicit) return explicit;
	const raw = String(categoryId ?? '').trim();
	if (!raw) return 'unknown';
	const clean = raw.replace(/^(menu|custom)-/, '');
	return clean || 'unknown';
}

/** Build the submenu payload for a system id. */
function buildSubMenuData(actor, systemId, menuData = null) {
	const labelFallback = menuData?.label || STATIC_CATEGORY_LABELS[systemId] || '';
	const data = (() => {
		switch (systemId) {
			case 'attack':
			case 'attacks':
				return buildAttackData(actor);
			case 'spell':
			case 'spells':
			case 'magic':
				return buildSpellData(actor);
			case 'skill':
			case 'skills':
			case 'feature':
			case 'features':
				return buildSkillData(actor);
			case 'inventory':
			case 'item':
			case 'items':
				return buildInventoryData(actor);
			case 'action':
			case 'actions':
				return buildActionData(actor, { isGM: Boolean(globalThis.game?.user?.isGM) });
			case 'check':
			case 'checks':
			case 'utility':
				return buildCheckData(actor);
			default:
				return { title: labelFallback || '行动', theme: 'spira-slate', hasTabs: false, items: [] };
		}
	})();
	if (labelFallback && systemId !== 'inventory') {
		data.title = labelFallback;
	}
	return data;
}

/** Build the structured tooltip for one projected list entry. */
function projectTooltipData(actor, entry, item, options = {}) {
	const specs = [];
	const name = entry.name || (item ? getDisplayName(item, actor) : '');
	const subtitle = itemCategoryLabel(item) || (entry.category === 'action' ? '动作' : entry.category === 'check' ? '检定' : '项目');
	const typeLabel = entry.category === 'check' ? '检定' : entry.category === 'action' ? '动作' : '';
	if (entry.category === 'attack') {
		const s = item?.system ?? {};
		const acc = formatAccuracyFormula(
			readAttribute(s.attributes, 'primary', 'primary') ?? readAttribute(s.rollInfo?.attributes, 'primary', 'primary'),
			readAttribute(s.attributes, 'secondary', 'secondary') ?? readAttribute(s.rollInfo?.attributes, 'secondary', 'secondary'),
			readAccuracyBonus(s),
		);
		const hr = readDamageValue(s);
		const dmgType = s.damageType?.value ?? s.damageType ?? s.damage?.type?.value ?? s.damage?.type ?? s.rollInfo?.damage?.type?.value ?? 'physical';
		specs.push({ label: '命中', value: acc });
		specs.push({ label: '伤害', value: formatDamageMeta(dmgType, hr ?? 0) });
		if (s.defense) specs.push({ label: '抗性', value: DEFENSE_LABEL[s.defense] ?? s.defense });
	}
	if (entry.category === 'spell') {
		const cost = readSpellCost(item);
		if (cost.label) specs.push({ label: '消耗', value: cost.label });
		const targeting = readTargetingLabel(item);
		if (targeting) specs.push({ label: '目标', value: targeting });
		const enough = hasEnoughResource(actor, cost.resource ?? 'mp', cost.amount);
		if (!enough) specs.push({ label: '警告', value: '魔力不足' });
	}
	if (entry.category === 'inventory') {
		const qty = item?.system?.quantity?.value ?? item?.system?.quantity;
		if (typeof qty === 'number') specs.push({ label: '数量', value: String(qty) });
		const ip = item?.system?.ipCost?.value ?? item?.system?.ipCost;
		if (ip !== undefined) specs.push({ label: 'IP', value: String(ip) });
	}
	return {
		name,
		img: entry.img || safeItemImg(item, 'icons/svg/item-bag.svg'),
		subtitle,
		typeLabel,
		specs,
		description: entry.description || '',
		footer: '左键使用 · 右键查看物品卡',
		...(options?.isFavorite ? {} : {}),
	};
}

// ---------------------------------------------------------------------------
// Action / check execution handlers
// ---------------------------------------------------------------------------

/** Lazily resolve `ActionHandler` from game.projectfu (no static Foundry import). */
function actionHandlerClass() {
	try {
		return globalThis.game?.projectfu?.ActionHandler ?? null;
	} catch {
		return null;
	}
}

async function loadCheckRuntime() {
	try {
		const [checkPromptMod, checksMod, groupCheckMod] = await Promise.all([
			import('../checks/check-prompt.mjs'),
			import('../checks/checks.mjs'),
			import('../checks/group-check.mjs'),
		]);
		return {
			CheckPrompt: checkPromptMod.CheckPrompt ?? null,
			Checks: checksMod.Checks ?? null,
			GroupCheck: groupCheckMod.GroupCheck ?? null,
		};
	} catch (error) {
		console.warn('[projectfu] NAH check runtime unavailable', error);
		return { CheckPrompt: null, Checks: null, GroupCheck: null };
	}
}

/** Execute a standard FinalFall conflict action row. */
async function handleActionItem(actor, actionId, event = null) {
	const actionKey = actionId.slice('ff:action:'.length);
	if (actionKey === 'random-target') {
		return runRandomTarget();
	}
	const ActionHandler = actionHandlerClass();
	if (!ActionHandler) {
		globalThis.ui?.notifications?.warn?.('系统动作接口未就绪。');
		return null;
	}
	const handler = new ActionHandler(actor);
	return handler.handleAction(actionKey, Boolean(event?.shiftKey));
}

/** Execute a quick check row. */
async function handleCheckItem(actor, itemId) {
	const kind = itemId.slice('ff:check:'.length);
	const { CheckPrompt, Checks, GroupCheck } = await loadCheckRuntime();
	if (kind === 'attribute') {
		return CheckPrompt?.attributeCheck?.(actor);
	}
	if (kind === 'open') {
		return CheckPrompt?.openCheck?.(actor);
	}
	if (kind === 'group') {
		return CheckPrompt?.groupCheck?.(actor);
	}
	if (kind === 'initiative') {
		return Checks?.groupCheck?.(actor, GroupCheck?.initInitiativeCheck);
	}
	return null;
}

// ---------------------------------------------------------------------------
// GM-only 随机目标 (random friendly PC target)
// ---------------------------------------------------------------------------

function collectCombatants(combat) {
	if (!combat) return [];
	const raw = combat.combatants;
	return toArray(raw);
}

function isFriendlyCombatant(combatant) {
	if (!combatant) return false;
	if (typeof combatant.isDefeated === 'boolean' && combatant.isDefeated) return false;
	try {
		if (combatant.actor?.statuses?.has?.('ko')) return false;
		if (combatant.defeated) return false;
	} catch {
		/* ignore */
	}
	if (typeof combatant.isPC === 'boolean') return combatant.isPC;
	const actor = combatant.actor ?? combatant.token?.actor ?? null;
	if (!actor) return false;
	if (actor.type === 'character') return true;
	if (typeof combatant.faction === 'string') return combatant.faction === 'friendly' || combatant.faction === 'ally';
	if (typeof combatant.disposition === 'number') return combatant.disposition === 1;
	if (typeof combatant.token?.disposition === 'number') return combatant.token.disposition === 1;
	return false;
}

/** Pick a random non-defeated friendly PC combatant's token representation. */
function resolveFriendlyTokens(combat) {
	const tokens = [];
	for (const combatant of collectCombatants(combat)) {
		if (!isFriendlyCombatant(combatant)) continue;
		const tokenDoc = combatant.token ?? null;
		if (!tokenDoc) continue;
		tokens.push({ combatant, tokenDoc });
	}
	return tokens;
}

/** Public pure-ish picker helper so tests can verify the GM target logic without Canvas. */
export function pickRandomFriendlyTarget(combat = null, random = Math.random) {
	const targetCombat = combat ?? (() => {
		try {
			return globalThis.game?.combat ?? null;
		} catch {
			return null;
		}
	})();
	const candidates = resolveFriendlyTokens(targetCombat);
	if (candidates.length === 0) {
		return null;
	}
	const roll = Math.min(Math.max(Number(random()) || 0, 0), 0.999999);
	const chosen = candidates[Math.floor(roll * candidates.length)];
	return chosen;
}

/** Apply a chosen target to `game.user.targets` via `token.setTarget`. */
async function applyTarget(chosen) {
	const { tokenDoc, combatant } = chosen;
	const canvasToken = tokenDoc?.id ? globalThis.canvas?.tokens?.get?.(tokenDoc.id) : null;
	const placement = canvasToken ?? tokenDoc?.object ?? null;
	if (placement && typeof placement.setTarget === 'function') {
		await placement.setTarget(true, { releaseOthers: true });
	} else if (typeof globalThis.game?.user?.targets?.clear === 'function' && typeof globalThis.game?.user?.targets?.set === 'function') {
		globalThis.game.user.targets.clear();
		globalThis.game.user.targets.set(tokenDoc);
	}
	return combatant?.actor ?? combatant?.token?.actor ?? tokenDoc?.actor ?? null;
}

async function runRandomTarget() {
	const isGM = Boolean(globalThis.game?.user?.isGM);
	if (!isGM) {
		globalThis.ui?.notifications?.warn?.('仅主持人可使用「随机目标」。');
		return null;
	}
	const combat = globalThis.game?.combat ?? null;
	const chosen = pickRandomFriendlyTarget(combat);
	if (!chosen) {
		globalThis.ui?.notifications?.warn?.('当前没有可指定的友方角色。');
		return null;
	}
	await applyTarget(chosen);
	const actor = chosen.combatant?.actor ?? chosen.combatant?.token?.actor ?? chosen.tokenDoc?.actor ?? null;
	const rawName = actor?.name ?? chosen.tokenDoc?.name ?? '???';
	const displayName = formatBilingualItemName({ name: rawName });
	const total = resolveFriendlyTokens(combat).length;
	const message = `随机目标：指定 ${displayName} 为目标（共 ${total} 名候选）。`;
	await createChatMessage(message);
	return chosen;
}

/** Create a crisp Chinese chat message (tolerant of missing ChatMessage API). */
async function createChatMessage(content) {
	try {
		const ChatMessageCls = globalThis.ChatMessage ?? globalThis.foundry?.documents?.ChatMessage ?? null;
		if (!ChatMessageCls?.create) return;
		const speaker = ChatMessageCls.implementation?.getSpeaker?.({}) ?? { alias: '随机目标' };
		await ChatMessageCls.create({ speaker, content });
	} catch (error) {
		console.warn('[projectfu] NAH random-target chat failed', error);
	}
}

// ---------------------------------------------------------------------------
// End-Turn bridge (combat.endTurn(activeCombatant))
// ---------------------------------------------------------------------------

function userOwnsCombatant(user, combatant) {
	if (!user || !combatant) return false;
	if (user.isGM) return true;
	const actor = combatant.actor ?? combatant.token?.actor ?? null;
	try {
		if (typeof combatant.testUserPermission === 'function' && combatant.testUserPermission(user, 'OWNER')) return true;
		if (typeof actor?.testUserPermission === 'function' && actor.testUserPermission(user, 'OWNER')) return true;
		if (Array.isArray(combatant.players) && combatant.players.some((u) => u?.id === user.id)) return true;
	} catch {
		/* ignore */
	}
	return Boolean(actor?.isOwner === true || combatant.isOwner === true);
}

function combatantMatches(combatant, actorId = null, tokenId = null) {
	if (!combatant) return false;
	if (tokenId) {
		return combatant.tokenId === tokenId || combatant.token?.id === tokenId;
	}
	if (actorId) {
		return combatant.actorId === actorId || combatant.actor?.id === actorId || combatant.token?.actor?.id === actorId;
	}
	return true;
}

/**
 * Bridge `window.ActionHUD.endTurn(actorId, tokenId)` to `combat.endTurn(activeCombatant)`.
 * Guarded to system `projectfu`; ownership + active-combatant checks apply.
 */
export async function bridgeEndTurn(actorId = null, tokenId = null) {
	const gameObj = gameRef();
	if (gameObj?.system?.id && gameObj.system.id !== NAH_SYSTEM_ID) return false;
	const hud = actionHudRef();
	if (hud?._isEndingTurn) return false;
	const combat = (tokenId && globalThis.canvas?.tokens?.get?.(tokenId)?.combatant?.combat) || gameObj?.combat || gameObj?.combats?.active || null;
	if (!combat || combat.started === false) {
		globalThis.ui?.notifications?.warn?.('当前没有进行中的战斗。');
		return false;
	}
	const activeCombatant = combat.combatant ?? combat.system?.activeCombatant ?? null;
	if (!activeCombatant) {
		globalThis.ui?.notifications?.warn?.('当前没有进行中的回合。');
		return false;
	}
	const resolvedCombatant = typeof activeCombatant === 'object' ? activeCombatant : collectCombatants(combat).find((c) => c?.id === activeCombatant) ?? null;
	if (!resolvedCombatant) return false;
	if ((actorId || tokenId) && !combatantMatches(resolvedCombatant, actorId, tokenId)) {
		globalThis.ui?.notifications?.warn?.('当前行动者不是该角色。');
		return false;
	}
	if (!userOwnsCombatant(gameObj?.user, resolvedCombatant)) {
		globalThis.ui?.notifications?.warn?.('你没有权限结束该角色的回合。');
		return false;
	}
	if (typeof combat.endTurn !== 'function') {
		globalThis.ui?.notifications?.warn?.('战斗接口未就绪。');
		return false;
	}
	if (hud) {
		try {
			hud._isEndingTurn = true;
		} catch {
			/* ignore */
		}
	}
	try {
		return await combat.endTurn(resolvedCombatant);
	} finally {
		if (hud) {
			setTimeout(() => {
				try {
					hud._isEndingTurn = false;
				} catch {
					/* ignore */
				}
			}, 400);
		}
	}
}

/** Install the `window.ActionHUD.endTurn` bridge (idempotent). */
function installEndTurnBridge(globalRef = globalThis) {
	const hud = actionHudRef(globalRef);
	if (!hud) return false;
	if (hud._ffProjectfuEndTurnBridge) return false;
	const original = typeof hud.endTurn === 'function' ? hud.endTurn : null;
	hud._ffOriginalEndTurn = original;
	hud.endTurn = function projectfuEndTurn(actorId = null, tokenId = null) {
		try {
			if ((globalRef?.game ?? globalThis.game)?.system?.id === NAH_SYSTEM_ID) {
				return bridgeEndTurn(actorId, tokenId);
			}
		} catch (error) {
			console.warn('[projectfu] NAH endTurn bridge failed', error);
		}
		if (typeof original === 'function') return original.call(this, actorId, tokenId);
		return null;
	};
	try {
		hud._ffProjectfuEndTurnBridge = true;
	} catch {
		/* ignore */
	}
	return true;
}

// ---------------------------------------------------------------------------
// Target lock readout
// ---------------------------------------------------------------------------

function safeGetPartyModel(gameObj = gameRef()) {
	try {
		return gameObj?.projectfu?.party?.getActiveModel?.() ?? null;
	} catch {
		return null;
	}
}

function resolveAdversaryUuid(actor) {
	if (!actor) return '';
	try {
		if (typeof actor.resolveUuid === 'function') return actor.resolveUuid();
	} catch {
		/* ignore */
	}
	return actor.uuid ?? (actor.id ? `Actor.${actor.id}` : '');
}

function resolveStudyLevel(adversary) {
	const resolver = globalThis.StudyRollHandler?.resolveStudyResult;
	if (typeof resolver === 'function') {
		try {
			const result = resolver(adversary?.study ?? 0);
			if (result) return result;
		} catch {
			/* ignore */
		}
	}
	const value = Number(adversary?.study ?? 0) || 0;
	if (value >= 16 || value >= 13) return value >= 16 ? 'detailed' : value >= 13 ? 'complete' : 'basic';
	return value >= 10 ? 'basic' : 'none';
}

/**
 * Whether an adversary's stats/defenses are known from party study.
 * Mirrors `NpcProfileWindow`: basic study reveals stats, `revealed.traits` also qualifies.
 */
function isAdversaryStatsRevealed(adversary) {
	if (!adversary) return false;
	const level = resolveStudyLevel(adversary);
	if (level === 'basic' || level === 'complete' || level === 'detailed') return true;
	return Boolean(adversary.revealed?.traits);
}

/**
 * Build the target-lock readout for the current `game.user.targets`.
 * Respects party study reveal for non-GM users (unrevealed values show `?`).
 */
export function buildTargetLockReadout(gameObj = gameRef()) {
	const targets = toArray(gameObj?.user?.targets);
	if (targets.length === 0) return null;
	const target = targets[0];
	const actor = target?.actor ?? target?.document?.actor ?? target?.token?.actor ?? null;
	const name = formatBilingualItemName({ name: actor?.name ?? target?.name ?? '???' });
	const isGM = Boolean(gameObj?.user?.isGM);
	const party = safeGetPartyModel(gameObj);
	const uuid = resolveAdversaryUuid(actor);
	const adversary = party && uuid ? party.getAdversary?.(uuid) ?? null : null;
	const revealed = isGM || isAdversaryStatsRevealed(adversary);
	const derived = actor?.system?.derived ?? null;
	const attr = actor?.system?.attributes ?? null;
	const def = derived?.def?.value ?? (attr?.def?.current !== undefined ? attr.def.current : attr?.def);
	const mdef = derived?.mdef?.value ?? (attr?.mdef?.current !== undefined ? attr.mdef.current : attr?.mdef);
	const defText = revealed && def !== undefined ? String(def) : '?';
	const mdefText = revealed && mdef !== undefined ? String(mdef) : '?';
	return {
		targetName: name,
		defense: defText,
		mdef: mdefText,
		text: `目标：${name} · DEF ${defText} / MDEF ${mdefText}`,
		revealed,
	};
}

function updateTargetPill(gameObj = gameRef()) {
	if (gameObj?.system?.id && gameObj.system.id !== NAH_SYSTEM_ID) return;
	const doc = globalThis.document;
	if (!doc?.getElementById) return;
	let pill = doc.getElementById(TARGET_PILL_ID);
	const readout = buildTargetLockReadout(gameObj);
	if (!readout) {
		pill?.remove?.();
		return;
	}
	if (!pill) {
		pill = doc.createElement('div');
		pill.id = TARGET_PILL_ID;
		pill.className = 'ff-nah-target-pill';
		const dock = doc.getElementById('nah-dock');
		const host = dock ?? doc.body ?? doc.documentElement;
		host?.appendChild?.(pill);
	}
	pill.textContent = readout.text;
	pill.dataset.revealed = String(readout.revealed);
}

function resolveControlledCombatant(gameObj = gameRef()) {
	const combat = gameObj?.combat ?? gameObj?.combats?.active ?? null;
	if (!combat || !combat.started) return { combat: null, combatant: null, actor: null, token: null };
	const hud = actionHudRef();
	const token = hud?.actionMenu?.currentToken ?? globalThis.canvas?.tokens?.controlled?.[0] ?? null;
	const actor = hud?.actionMenu?.currentActor ?? token?.actor ?? gameObj?.user?.character ?? null;
	if (!actor) return { combat, combatant: null, actor: null, token };
	const list = toArray(combat.combatants);
	const combatant = list.find((c) => {
		if (token?.id && (c.tokenId === token.id || c.token?.id === token.id)) return true;
		return c.actorId === actor.id || c.actor?.id === actor.id;
	}) ?? null;
	return { combat, combatant, actor, token };
}

function updateTurnBar(gameObj = gameRef()) {
	if (gameObj?.system?.id && gameObj.system.id !== NAH_SYSTEM_ID) return;
	const doc = globalThis.document;
	if (!doc?.getElementById) return;
	const dock = doc.getElementById('nah-dock');
	let bar = doc.getElementById(TURN_BAR_ID);
	const { combat, combatant, actor, token } = resolveControlledCombatant(gameObj);
	if (!dock || !combat || !combat.started || combat.ended) {
		bar?.remove?.();
		return;
	}
	if (!bar) {
		bar = doc.createElement('div');
		bar.id = TURN_BAR_ID;
		bar.className = 'ff-nah-turn-bar';
		dock.appendChild(bar);
	} else if (bar.parentElement !== dock) {
		dock.appendChild(bar);
	}

	const activeCombatant = combat.combatant ?? null;
	const isMyActiveTurn = Boolean(activeCombatant && combatant && activeCombatant.id === combatant.id);
	const canControl = Boolean(combatant && userOwnsCombatant(gameObj?.user, combatant));
	const currentTurn = typeof combat.getCurrentTurn === 'function' ? combat.getCurrentTurn() : combat.system?.currentTurn;
	const turnsLeft = combatant ? Number(combat.countTurnsLeft?.()?.[combatant.id] ?? 0) : 0;

	if (isMyActiveTurn && canControl) {
		bar.dataset.state = 'active';
		bar.innerHTML = '';
		const btn = doc.createElement('button');
		btn.type = 'button';
		btn.className = 'ff-nah-turn-btn is-end';
		btn.textContent = '■ 结束回合';
		btn.title = '结束当前角色回合并切换至下一阵营';
		btn.addEventListener('click', (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			bridgeEndTurn(actor?.id ?? null, token?.id ?? null);
		});
		bar.appendChild(btn);
		return;
	}

	if (!activeCombatant && combatant && canControl && currentTurn === combatant.faction && turnsLeft > 0) {
		bar.dataset.state = 'ready';
		bar.innerHTML = '';
		const btn = doc.createElement('button');
		btn.type = 'button';
		btn.className = 'ff-nah-turn-btn is-start';
		btn.textContent = '▶ 开始回合';
		btn.title = `开始 ${combatant.name ?? ''} 的回合`;
		btn.addEventListener('click', async (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			if (typeof combat.startTurn === 'function') {
				await combat.startTurn(combatant);
			}
		});
		bar.appendChild(btn);
		return;
	}

	bar.dataset.state = 'status';
	const text = activeCombatant
		? `当前行动：${activeCombatant.name ?? '—'}`
		: currentTurn === 'hostile'
			? '敌方回合中'
			: currentTurn === 'friendly' && combatant && turnsLeft <= 0
				? '本轮已行动'
				: '尚未开始回合';
	bar.textContent = text;
}

function decorateActionMenuData(data) {
	if (!data || typeof data !== 'object') return;
	const readout = buildTargetLockReadout();
	if (!readout) return;
	// Keep the readout available to CSS / custom lenses without injecting prose.
	data.ffTargetLock = readout;
}

function armTargetReadout(globalRef = globalThis) {
	const hooks = globalRef?.Hooks ?? globalThis.Hooks;
	if (typeof hooks?.on === 'function') {
		try {
			hooks.on(`${NAH_MODULE_ID}.modifyActionMenuData`, (data) => decorateActionMenuData(data));
			hooks.on('targetToken', () => queueTargetPill());
			hooks.on('controlToken', () => queueTargetPill());
			hooks.on('deleteCombat', () => {
				try {
					const active = gameRef()?.combat ?? gameRef()?.combats?.active ?? null;
					if (!active || !active.started || active.ended) {
						globalThis.document?.getElementById?.(TURN_BAR_ID)?.remove?.();
						globalThis.document?.getElementById?.(TARGET_PILL_ID)?.remove?.();
					}
				} catch {
					/* ignore */
				}
				queueTargetPill(true);
				if (typeof globalThis.setTimeout === 'function') {
					globalThis.setTimeout(() => {
						try { updateTurnBar(); } catch { /* ignore */ }
						try { updateTargetPill(); } catch { /* ignore */ }
					}, 120);
				}
			});
			for (const hook of ['updateCombat', 'combatStart', 'combatTurn', 'combatTurnChange', 'combatRound', 'updateCombatant']) {
				hooks.on(hook, () => {
					queueTargetPill(true);
					if (typeof globalThis.setTimeout === 'function') {
						globalThis.setTimeout(() => {
							try { updateTurnBar(); } catch { /* ignore */ }
						}, 50);
					}
				});
			}
		} catch {
			/* ignore */
		}
	}
	queueTargetPill();
}

let _targetPillQueued = false;
let _refreshMenuQueued = false;
function queueTargetPill(refreshMenu = false) {
	if (refreshMenu) _refreshMenuQueued = true;
	if (_targetPillQueued) return;
	_targetPillQueued = true;
	const run = () => {
		const shouldRefresh = _refreshMenuQueued;
		_targetPillQueued = false;
		_refreshMenuQueued = false;
		try {
			if (shouldRefresh) {
				actionHudRef()?.actionMenu?.refresh?.();
			}
		} catch {
			/* ignore */
		}
		try {
			updateTargetPill();
		} catch {
			/* ignore */
		}
		try {
			updateTurnBar();
		} catch {
			/* ignore */
		}
	};
	if (typeof globalThis.setTimeout === 'function') globalThis.setTimeout(run, 0);
	else if (typeof globalThis.queueMicrotask === 'function') globalThis.queueMicrotask(run);
	else run();
}

// ---------------------------------------------------------------------------
// Lifecycle: registration, HUD repair, installation
// ---------------------------------------------------------------------------

function repairActionHud(moduleApi, globalRef = globalThis) {
	const hud = actionHudRef(globalRef);
	if (!hud) return false;
	if (hud.adapter?.systemId === NAH_SYSTEM_ID) return false;
	let adapter = null;
	try {
		adapter = moduleApi?.createSystemAdapter?.(NAH_SYSTEM_ID) ?? null;
	} catch {
		adapter = null;
	}
	if (!adapter || adapter.systemId !== NAH_SYSTEM_ID) {
		try {
			adapter = typeof _AdapterClassRef === 'function' ? new _AdapterClassRef() : null;
		} catch {
			adapter = null;
		}
	}
	if (!adapter || adapter.systemId !== NAH_SYSTEM_ID) return false;
	try {
		hud.adapter = adapter;
	} catch {
		return false;
	}
	return true;
}

let _AdapterClassRef = null;

function registerProjectFuAdapter(moduleApi, globalRef = globalThis) {
	if (!moduleApi || typeof moduleApi.registerSystemAdapter !== 'function') return false;
	let already = false;
	try {
		const existing = moduleApi.getRegisteredAdapters?.(NAH_SYSTEM_ID) ?? [];
		already = existing.some((entry) => entry?.source === NAH_ADAPTER_SOURCE);
	} catch {
		already = false;
	}
	const Base = moduleApi.BaseSystemAdapter;
	let AdapterClass = null;
	if (typeof Base === 'function') {
		AdapterClass = class ProjectFUAdapter extends Base {
			constructor() {
				super(NAH_SYSTEM_ID);
				Object.assign(this, ProjectFuAdapterCore);
			}
		};
		Object.assign(AdapterClass.prototype, ProjectFuAdapterCore);
		_AdapterClassRef = AdapterClass;
	}
	if (!already) {
		if (!AdapterClass) return false;
		moduleApi.registerSystemAdapter(NAH_SYSTEM_ID, AdapterClass, {
			priority: NAH_ADAPTER_PRIORITY,
			source: NAH_ADAPTER_SOURCE,
		});
	}
	repairActionHud(moduleApi, globalRef);
	return true;
}

let _hudRepairArmed = false;

function armHudRepair(globalRef = globalThis) {
	if (_hudRepairArmed) return false;
	const moduleEntry = globalRef?.game?.modules?.get?.(NAH_MODULE_ID) ?? nahModule();
	if (moduleEntry?.[HUD_REPAIR_MARK] === true) {
		_hudRepairArmed = true;
		return false;
	}
	const hooks = globalRef?.Hooks ?? globalThis.Hooks;
	if (typeof hooks?.on !== 'function') return false;
	_hudRepairArmed = true;
	if (moduleEntry) {
		try {
			moduleEntry[HUD_REPAIR_MARK] = true;
		} catch {
			/* frozen entry: instance flag is sufficient */
		}
	}
	const repair = () => {
		const api = globalRef?.game?.modules?.get?.(NAH_MODULE_ID)?.api ?? nahModule()?.api;
		if (!api || typeof api.registerSystemAdapter !== 'function') return;
		try {
			registerProjectFuAdapter(api, globalRef);
		} catch (error) {
			console.warn('[projectfu] NAH lifecycle repair failed', error);
		}
	};
	for (const hook of ['init', 'setup', 'ready']) hooks.on(hook, repair);
	return true;
}

let _installed = false;

/**
 * Register the ProjectFU adapter with Nik's Action HUD.
 * Safe no-op when the module is absent (native Foundry) or the API is not yet available.
 *
 * @param {{ globalRef?: Object }} [options]
 * @returns {{ installed: boolean, apiReady: boolean, duplicate?: boolean, reason?: string }}
 */
export function registerNiksActionHudAdapter(options = {}) {
	const globalRef = options?.globalRef ?? globalThis;
	const gameObj = globalRef?.game ?? null;
	if (gameObj?.system?.id && gameObj.system.id !== NAH_SYSTEM_ID) {
		return { installed: false, apiReady: false, reason: 'not-projectfu' };
	}
	if (_installed) {
		const api = gameObj?.modules?.get?.(NAH_MODULE_ID)?.api;
		return { installed: true, apiReady: Boolean(api && typeof api.registerSystemAdapter === 'function'), duplicate: true };
	}
	const moduleEntry = gameObj?.modules?.get?.(NAH_MODULE_ID) ?? null;
	if (!moduleEntry) {
		// Native Foundry without Nik's Action HUD → silent no-op.
		return { installed: false, apiReady: false, reason: 'not-installed' };
	}
	_installed = true;

	// Always repair/bridge first so the vendor lifecycle fallback can never clobber our adapter.
	try {
		armHudRepair(globalRef);
	} catch (error) {
		console.warn('[projectfu] NAH repair arming failed', error);
	}
	try {
		installEndTurnBridge(globalRef);
	} catch (error) {
		console.warn('[projectfu] NAH endTurn bridge failed', error);
	}
	try {
		armTargetReadout(globalRef);
	} catch (error) {
		console.warn('[projectfu] NAH target readout failed', error);
	}

	const api = moduleEntry.api;
	if (api && typeof api.registerSystemAdapter === 'function') {
		try {
			registerProjectFuAdapter(api, globalRef);
		} catch (error) {
			console.warn('[projectfu] NAH adapter registration failed', error);
		}
		return { installed: true, apiReady: true };
	}
	try {
		globalRef.Hooks?.on?.('niks-action-hud.apiReady', (readyApi) => {
			try {
				registerProjectFuAdapter(readyApi, globalRef);
			} catch (error) {
				console.warn('[projectfu] NAH apiReady registration failed', error);
			}
		});
	} catch (error) {
		console.warn('[projectfu] NAH apiReady hook failed', error);
	}
	return { installed: true, apiReady: false };
}

/** Reset the install flag (Vitest only). */
export function __resetNiksActionHudForTests() {
	_installed = false;
	_hudRepairArmed = false;
	_targetPillQueued = false;
}

export { updateTurnBar as __updateTurnBarForTests, updateTargetPill as __updateTargetPillForTests, armTargetReadout as __armTargetReadoutForTests };

// ---------------------------------------------------------------------------
// Default export: adapter prototype mixin (for tests / inspection)
// ---------------------------------------------------------------------------

export const ProjectFuAdapterCoreMixin = ProjectFuAdapterCore;
export { CATEGORY_DEFS as PROJECTFU_NAH_CATEGORIES, ACTION_ENTRIES as PROJECTFU_NAH_ACTIONS, CHECK_ENTRIES as PROJECTFU_NAH_CHECKS };
export default registerNiksActionHudAdapter;
