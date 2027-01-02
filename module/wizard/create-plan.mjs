/**
 * Foundry-native creation / advancement plans produced by the wizard.
 *
 * Pure ESM: zero DOM / Foundry runtime dependency. The host commit layer only validates
 * generic document fields and merges ownership flags; every rule-specific value lives in
 * the plan produced here.
 */

import { normalizeFuid } from './catalog.mjs';
import {
	ATTRIBUTE_KEYS,
	DIE_SIZES,
	computeDerivedStats,
	computeFreeBenefits,
	extractActorAdvanceContext,
	normalizeAdvanceDraft,
	normalizeCreateDraft,
} from './rules.mjs';

const CHARACTER_TYPE = 'character';
const CLASS_MAX_LEVEL = 10;
const EXP_PER_LEVEL = 10;

/** Top-level actor patch keys the host forbids in update plans. */
const FORBIDDEN_UPDATE_TOP_KEYS = new Set(['ownership', 'type', '_id', 'id', 'ownerId', 'creatorId', '_source']);

/** Forbidden path segments (prototype pollution guards). */
const FORBIDDEN_PATH_SEGMENTS = new Set([
	'__proto__',
	'prototype',
	'constructor',
	'toString',
	'valueOf',
	'hasOwnProperty',
	'isPrototypeOf',
	'propertyIsEnumerable',
	'toLocaleString',
	'__defineGetter__',
	'__defineSetter__',
	'__lookupGetter__',
	'__lookupSetter__',
]);

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

/**
 * @param {unknown} value
 * @returns {string}
 */
function toText(value) {
	if (value === null || value === undefined) return '';
	return String(value).trim();
}

/**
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
 * Snapshot a Foundry document / data model via `toObject(false)` when available.
 * @param {unknown} value
 * @returns {unknown}
 */
function snapshotIfDoc(value) {
	if (value && typeof value === 'object' && typeof value.toObject === 'function') {
		try {
			const snap = value.toObject(false);
			if (snap && typeof snap === 'object') return snap;
		} catch {
			/* fall through to structural clone */
		}
	}
	return value;
}

/**
 * Deep clone plain data while converting live Foundry containers (`Collection`, `Set`, `Map`)
 * and stripping runtime-private `__*` keys so live document internals never leak into payloads.
 * @param {unknown} value
 * @returns {unknown}
 */
function cloneDeep(value) {
	if (value === null || value === undefined || typeof value !== 'object') return value;
	if (value instanceof Date) return new Date(value.getTime());
	const source = snapshotIfDoc(value);
	if (Array.isArray(source)) return source.map(cloneDeep);
	if (source instanceof Set) return Array.from(source, cloneDeep);
	if (source instanceof Map) {
		if (Array.isArray(source.contents) || typeof source.getName === 'function') {
			return Array.from(source.values(), (entry) => cloneDeep(snapshotIfDoc(entry)));
		}
		const mapOut = {};
		for (const [k, entry] of source.entries()) {
			const ks = String(k);
			if (ks.startsWith('__')) continue;
			mapOut[ks] = cloneDeep(entry);
		}
		return mapOut;
	}
	if (Array.isArray(source.contents) && typeof source.get === 'function') {
		return source.contents.map((entry) => cloneDeep(snapshotIfDoc(entry)));
	}
	const out = {};
	for (const [key, entry] of Object.entries(source)) {
		if (key.startsWith('__')) continue;
		out[key] = cloneDeep(entry);
	}
	return out;
}

/**
 * Read a numeric Foundry field (`{ value }` or plain number).
 * @param {unknown} field
 * @param {number} fallback
 * @returns {number}
 */
function readNumberField(field, fallback = 0) {
	if (field && typeof field === 'object' && 'value' in field) return toInt(field.value, fallback);
	if (field === null || field === undefined) return fallback;
	const num = Number(field);
	return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

/**
 * Read a string Foundry field (`{ value }` or plain string).
 * @param {unknown} field
 * @returns {string}
 */
function readStringField(field) {
	if (field && typeof field === 'object' && 'value' in field) return toText(field.value);
	return toText(field);
}

/**
 * Read an actor's system field from the live system or `_source`.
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
 * Read a numeric actor system field.
 * @param {Object} actor
 * @param {string} path
 * @param {number} fallback
 * @returns {number}
 */
function readActorNumber(actor, path, fallback = 0) {
	return readNumberField(readActorSystem(actor, path), fallback);
}

/**
 * Read an actor's current identity / theme / origin string. `CharacterDataModel` stores
 * these under `system.resources.<key>.name`; `system.traits.<key>.value` is only a legacy
 * fallback when `resources.<key>.name` is absent.
 * @param {Object} actor
 * @param {string} key
 * @returns {string}
 */
function readActorTraitValue(actor, key) {
	const resourceName = readActorSystem(actor, `resources.${key}.name`);
	if (resourceName !== null && resourceName !== undefined) {
		const text = toText(typeof resourceName === 'object' && 'value' in resourceName ? resourceName.value : resourceName);
		if (text) return text;
	}
	const legacyTrait = readActorSystem(actor, `traits.${key}.value`);
	if (legacyTrait !== null && legacyTrait !== undefined) return toText(legacyTrait);
	const legacyPlain = readActorSystem(actor, `traits.${key}`);
	if (typeof legacyPlain === 'string') return toText(legacyPlain);
	const resourceValue = readActorSystem(actor, `resources.${key}.value`);
	if (resourceValue !== null && resourceValue !== undefined) return toText(resourceValue);
	return '';
}

/**
 * Read an actor attribute die (`base` preferred, then `current`).
 * @param {Object} actor
 * @param {string} key
 * @returns {number}
 */
function readActorAttributeDie(actor, key) {
	for (const path of [`attributes.${key}.base`, `attributes.${key}.current`, `attributes.${key}.value`, `attributes.${key}`]) {
		const value = readNumberField(readActorSystem(actor, path), 0);
		if (value > 0) return value;
	}
	return 0;
}

/**
 * Read a collection (`Collection` / `Map` / array / iterable) as an array.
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
 * Deep clone an existing item into a plain object, preserving every original field.
 * @param {Object} item
 * @returns {Object}
 */
function cloneExistingItem(item) {
	if (item && typeof item === 'object' && !Array.isArray(item)) {
		if (typeof item.toObject === 'function') {
			try {
				const snapshot = item.toObject(false);
				if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) return cloneDeep(snapshot);
			} catch {
				/* fall through to structural clone */
			}
		}
		return cloneDeep(item);
	}
	return {};
}

/**
 * Strip volatile document metadata from an embedded item.
 * @param {Object} item
 * @returns {Object}
 */
function stripVolatileItemFields(item) {
	const { _stats, ownership, ...rest } = item;
	void _stats;
	void ownership;
	return rest;
}

// ---------------------------------------------------------------------------
// public helpers
// ---------------------------------------------------------------------------

/**
 * Deterministic 16-character alphanumeric id (Foundry `_id` shape) derived from a seed.
 *
 * Uses two independent FNV-1a 32-bit hashes over a fixed alphabet so the same seed always
 * produces the same id — this lets `system.equipped.{mainHand,offHand,armor}` reference the
 * embedded item ids exactly.
 *
 * @param {string} prefix
 * @param {string} seed
 * @returns {string}
 */
export function stableId(prefix, seed) {
	const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
	const source = `${prefix}:${seed}`;
	let h1 = 0x811c9dc5;
	let h2 = 0x9e3779b9;
	for (let i = 0; i < source.length; i += 1) {
		const code = source.charCodeAt(i);
		h1 ^= code;
		h1 = Math.imul(h1, 0x01000193) >>> 0;
		h2 ^= code + i * 0x9e3779b1;
		h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
	}
	let state = h2;
	let out = '';
	for (let i = 0; i < 16; i += 1) {
		if (i === 8) state = h1 ^ h2;
		state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0;
		out += alphabet[state % alphabet.length];
	}
	return out;
}

/**
 * Deep-clone a catalog entry document for embedding into a new actor, overriding identity
 * and selected system fields.
 *
 * @param {Object} entry Catalog entry (has `.doc` / `.name` / `.type` / `.img` / `.system`).
 * @param {Object} [overrides] Plain field overrides merged over the cloned document.
 * @returns {Object}
 */
export function cloneItemForEmbed(entry, overrides = {}) {
	const rawDoc = entry?.doc && typeof entry.doc === 'object'
		? snapshotIfDoc(entry.doc)
		: {
				name: entry?.name ?? '',
				type: entry?.type ?? '',
				img: entry?.img ?? '',
				system: entry?.system ?? {},
			};
	const source = cloneDeep(rawDoc);
	const base = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
	const cleaned = {};
	for (const [key, val] of Object.entries(base)) {
		if (key === '_id' || key === '_stats' || key === 'id' || key === 'ownership' || key.startsWith('__')) continue;
		cleaned[key] = val;
	}
	return { ...cleaned, ...cloneDeep(overrides) };
}

// ---------------------------------------------------------------------------
// create plan
// ---------------------------------------------------------------------------

/**
 * Set `system.level.value` on an embedded item clone.
 * @param {Object} item
 * @param {number} level
 */
function withLevel(item, level) {
	item.system = item.system && typeof item.system === 'object' ? item.system : {};
	item.system.level = { ...(item.system.level ?? {}), value: Math.max(0, toInt(level, 0)) };
}

/**
 * Set a single attribute entry on an `attributes`-like object, preserving `{ value }` shape
 * when present and plain strings when present.
 * @param {Object | undefined} container
 * @param {string} field
 * @param {string} value
 * @returns {Object}
 */
function withAttributeField(container, field, value) {
	const next = container && typeof container === 'object' ? { ...container } : {};
	const current = next[field];
	if (current && typeof current === 'object' && !Array.isArray(current)) next[field] = { ...current, value };
	else if (typeof current === 'string') next[field] = value;
	else next[field] = { value };
	return next;
}

/**
 * Apply Chimerist's chosen casting attribute (`ins` or `mig`, paired with `wlp`) onto an
 * embedded spell item without clobbering unrelated `attributes` / `rollInfo` fields.
 * @param {Object} item
 * @param {'ins'|'mig'|''} attr
 */
function applyChimeristAttr(item, attr) {
	if (attr !== 'ins' && attr !== 'mig') return;
	item.system = item.system && typeof item.system === 'object' ? item.system : {};
	item.system.attributes = withAttributeField(
		withAttributeField(item.system.attributes, 'primary', attr),
		'secondary',
		'wlp',
	);
	const rollInfo = item.system.rollInfo && typeof item.system.rollInfo === 'object' ? { ...item.system.rollInfo } : {};
	rollInfo.attributes = withAttributeField(
		withAttributeField(rollInfo.attributes, 'primary', attr),
		'secondary',
		'wlp',
	);
	item.system.rollInfo = rollInfo;
	item.system.chimeristAttr = attr;
}

/**
 * Find a catalog gadget `classFeature` entry for a track (`alchemy` / `infusion` / `magitech`).
 * @param {Object} catalog
 * @param {string} track
 * @returns {Object | undefined}
 */
function findGadgetEntryForTrack(catalog, track) {
	const targetFuid = `gadget-${track}`;
	const nameRe = new RegExp(`^gadget\\s*-\\s*${track}\\b`, 'i');
	const pools = [catalog?.gadgets ?? [], (catalog?.skills ?? []).filter((entry) => entry?.type === 'classFeature')];
	for (const pool of pools) {
		const hit = pool.find((entry) => normalizeFuid(entry?.fuid) === targetFuid || nameRe.test(String(entry?.name ?? '')));
		if (hit) return hit;
	}
	return undefined;
}

/**
 * Decorate an embedded gadget feature item with tier information while preserving `system.data`.
 * @param {Object} item
 * @param {string} track
 * @param {number} tier
 */
function withGadgetTier(item, track, tier) {
	const level = Math.max(1, Math.min(3, toInt(tier, 1)));
	withLevel(item, level);
	item.system.gadget = {
		...(item.system.gadget && typeof item.system.gadget === 'object' ? item.system.gadget : {}),
		track,
		tier: level,
		rank: level >= 3 ? 'superior' : level === 2 ? 'advanced' : 'basic',
	};
}

/**
 * Resolve a catalog entry from a catalog key or a FUID within candidate list names.
 * @param {Object} catalog
 * @param {string} keyOrFuid
 * @param {string[]} listNames
 * @returns {Object | undefined}
 */
function resolveKeyOrFuid(catalog, keyOrFuid, listNames) {
	const clean = toText(keyOrFuid);
	if (!clean) return undefined;
	const direct = catalog?.byKey?.get(clean);
	if (direct) return direct;
	for (const listName of listNames) {
		const pool = catalog?.[listName] ?? [];
		const hit = findEntryByFuidCached(catalog, clean, listName);
		const byKey = Array.isArray(pool) ? pool.find((entry) => entry?.key === clean) : undefined;
		if (byKey) return byKey;
		if (hit) return hit;
	}
	return undefined;
}

/**
 * Compute which embedded weapon IDs occupy `mainHand` and `offHand`.
 * Dual-wielding two one-handed weapons fills both hands when no shield is equipped.
 * @param {Array<{ id: string, twoHanded: boolean }>} weaponIds
 * @param {string | null} shieldId
 * @returns {{ mainHand: string | null, offHand: string | null }}
 */
function computeWeaponHands(weaponIds, shieldId) {
	const result = { mainHand: null, offHand: null };
	if (!weaponIds.length) {
		if (shieldId) result.offHand = shieldId;
		return result;
	}
	const primary = weaponIds[0];
	result.mainHand = primary.id;
	if (primary.twoHanded) {
		result.offHand = primary.id;
		return result;
	}
	if (!shieldId) {
		const secondary = weaponIds.slice(1).find((weapon) => !weapon.twoHanded);
		if (secondary) result.offHand = secondary.id;
	}
	if (!result.offHand && shieldId) result.offHand = shieldId;
	return result;
}

/**
 * Build the Foundry Actor.create payload for a normalized `create` draft.
 *
 * @param {Object} rawDraft
 * @param {"create"} [mode]
 * @param {Object} [ctx]
 * @param {Object} catalog
 * @returns {{ actor: Object, summary: string }}
 */
export function buildCreatePlan(rawDraft, mode, ctx, catalog) {
	void mode;
	void ctx;
	const draft = normalizeCreateDraft(rawDraft);
	const stats = computeDerivedStats(draft, catalog);
	const now = Date.now();

	/** @type {Object[]} */
	const items = [];
	const usedIds = new Set();
	const uniqueId = (prefix, seed) => {
		let candidate = stableId(prefix, seed);
		let guard = 0;
		while (usedIds.has(candidate) && guard < 32) {
			guard += 1;
			candidate = stableId(prefix, `${seed}:${guard}`);
		}
		usedIds.add(candidate);
		return candidate;
	};

	// Classes + their skills.
	for (const [classKey, levelRaw] of Object.entries(draft.classes ?? {})) {
		const classEntry = catalog?.byKey?.get(classKey);
		if (!classEntry) continue;
		const classId = uniqueId('class', classEntry.key);
		const classLevel = Math.max(1, toInt(levelRaw, 0));
		const classItem = cloneItemForEmbed(classEntry, { _id: classId, name: classEntry.name, type: classEntry.type || 'class' });
		withLevel(classItem, classLevel);
		items.push(classItem);

		for (const [skillKey, slRaw] of Object.entries(draft.skills?.[classKey] ?? {})) {
			const skillEntry = catalog?.byKey?.get(skillKey);
			if (!skillEntry) continue;
			const sl = Math.max(0, toInt(slRaw, 0));
			if (sl <= 0) continue;
			const skillId = uniqueId('skill', skillEntry.key);
			const skillItem = cloneItemForEmbed(skillEntry, { _id: skillId, name: skillEntry.name, type: skillEntry.type || 'skill' });
			withLevel(skillItem, sl);
			items.push(skillItem);
		}
	}

	// Spells.
	const chimeristAttr = draft.chimeristAttr;
	const embeddedSpellKeys = new Set();
	for (const spellKey of draft.spells ?? []) {
		const spellEntry = catalog?.byKey?.get(spellKey);
		if (!spellEntry) continue;
		embeddedSpellKeys.add(spellEntry.key);
		const spellId = uniqueId('spell', spellEntry.key);
		const spellItem = cloneItemForEmbed(spellEntry, { _id: spellId, name: spellEntry.name, type: spellEntry.type || 'spell' });
		applyChimeristAttr(spellItem, chimeristAttr);
		items.push(spellItem);
	}

	// Chosen Arcanum (Arcanist Bind and Summon sub-choice).
	const embeddedFeatureKeys = new Set();
	if (draft.arcanumKey) {
		const arcanumEntry = resolveKeyOrFuid(catalog, draft.arcanumKey, ['arcana', 'skills']);
		if (arcanumEntry && !embeddedFeatureKeys.has(arcanumEntry.key)) {
			embeddedFeatureKeys.add(arcanumEntry.key);
			const arcanumId = uniqueId('arcanum', arcanumEntry.key);
			items.push(cloneItemForEmbed(arcanumEntry, { _id: arcanumId, name: arcanumEntry.name, type: arcanumEntry.type || 'classFeature' }));
		}
	}

	// Tinkerer Gadget tracks (`classFeature` items carrying tier info in `system`).
	for (const track of ['alchemy', 'infusion', 'magitech']) {
		const tier = toInt(draft.gadgets?.[track], 0);
		if (tier <= 0) continue;
		const gadgetEntry = findGadgetEntryForTrack(catalog, track);
		if (!gadgetEntry || embeddedFeatureKeys.has(`${gadgetEntry.key}#${track}`)) continue;
		embeddedFeatureKeys.add(`${gadgetEntry.key}#${track}`);
		const gadgetId = uniqueId('gadget', `${gadgetEntry.key}#${track}`);
		const gadgetItem = cloneItemForEmbed(gadgetEntry, { _id: gadgetId, name: gadgetEntry.name, type: gadgetEntry.type || 'classFeature' });
		withGadgetTier(gadgetItem, track, tier);
		items.push(gadgetItem);
	}

	// Magisphere spells (Tinkerer Magitech SL >= 3 sub-choice).
	for (const magiKey of draft.magisphereSpells ?? []) {
		const spellEntry = resolveKeyOrFuid(catalog, magiKey, ['spells']);
		if (!spellEntry || embeddedSpellKeys.has(spellEntry.key)) continue;
		embeddedSpellKeys.add(spellEntry.key);
		const spellId = uniqueId('magisphere-spell', spellEntry.key);
		const spellItem = cloneItemForEmbed(spellEntry, { _id: spellId, name: spellEntry.name, type: spellEntry.type || 'spell' });
		applyChimeristAttr(spellItem, chimeristAttr);
		items.push(spellItem);
	}

	// Equipment: weapons, armor, shield.
	const weaponIds = [];
	const rawWeapons = Array.isArray(draft.equipment?.weapons)
		? draft.equipment.weapons
		: Object.entries(draft.equipment?.weapons ?? {}).flatMap(([key, qty]) => Array(Math.max(0, toInt(qty, 0))).fill(key));
	for (let idx = 0; idx < rawWeapons.length; idx += 1) {
		const weaponKey = rawWeapons[idx];
		const weaponEntry = catalog?.byKey?.get(weaponKey);
		if (!weaponEntry) continue;
		const weaponId = uniqueId('weapon', `${weaponKey}#${idx}`);
		const weaponItem = cloneItemForEmbed(weaponEntry, { _id: weaponId, name: weaponEntry.name, type: weaponEntry.type || 'weapon' });
		items.push(weaponItem);
		weaponIds.push({ id: weaponId, twoHanded: readStringField(weaponEntry.system?.hands) === 'two-handed' });
	}

	const shieldEntry = draft.equipment?.shield ? catalog?.byKey?.get(draft.equipment.shield) : null;
	let shieldId = null;
	if (shieldEntry) {
		shieldId = uniqueId('shield', shieldEntry.key);
		items.push(cloneItemForEmbed(shieldEntry, { _id: shieldId, name: shieldEntry.name, type: shieldEntry.type || 'shield' }));
	}

	const hands = computeWeaponHands(weaponIds, shieldId);
	const equipped = { mainHand: hands.mainHand, offHand: hands.offHand, armor: null };

	const armorEntry = draft.equipment?.armor ? catalog?.byKey?.get(draft.equipment.armor) : null;
	if (armorEntry) {
		const armorId = uniqueId('armor', armorEntry.key);
		items.push(cloneItemForEmbed(armorEntry, { _id: armorId, name: armorEntry.name, type: armorEntry.type || 'armor' }));
		equipped.armor = armorId;
	}

	const bonds = [];

	const actor = {
		name: toText(draft.concept.name) || '未命名英雄',
		type: CHARACTER_TYPE,
		system: {
			level: { value: 5 },
			attributes: {
				dex: { base: draft.attributes.dex, current: draft.attributes.dex },
				ins: { base: draft.attributes.ins, current: draft.attributes.ins },
				mig: { base: draft.attributes.mig, current: draft.attributes.mig },
				wlp: { base: draft.attributes.wlp, current: draft.attributes.wlp },
			},
			resources: {
				hp: { value: stats.hpMax, bonus: 0 },
				mp: { value: stats.mpMax, bonus: 0 },
				ip: { value: stats.ipMax, bonus: 0 },
				fp: { value: 3 },
				zenit: { value: stats.totalZenit },
				exp: { value: 0 },
				identity: { name: toText(draft.concept.identity) },
				pronouns: { name: toText(draft.concept.pronouns) },
				theme: { name: toText(draft.concept.theme) },
				origin: { name: toText(draft.concept.origin) },
			},
			equipped: {
				mainHand: equipped.mainHand,
				offHand: equipped.offHand,
				armor: equipped.armor,
			},
			bonds,
		},
		items,
		flags: {
			projectfu: { wizardRevision: 1, wizardCreatedAt: now },
		},
	};

	return { actor, summary: `已创建 5 级角色「${actor.name}」` };
}

// ---------------------------------------------------------------------------
// update plan
// ---------------------------------------------------------------------------

/**
 * Remove any forbidden paths from an actor patch and ensure no forbidden top-level keys
 * sneak in through nested item payloads.
 *
 * @param {Object} patch
 * @returns {Object}
 */
function sanitizeActorPatch(patch) {
	const out = {};
	for (const [key, value] of Object.entries(patch)) {
		if (FORBIDDEN_UPDATE_TOP_KEYS.has(key)) continue;
		if (FORBIDDEN_PATH_SEGMENTS.has(key)) continue;
		out[key] = value;
	}
	return out;
}

/**
 * Build the update plan for advancing an existing character by one level.
 *
 * @param {Object} rawDraft
 * @param {"advance"} [mode]
 * @param {Object} actor
 * @param {Object} [ctx]
 * @param {Object} catalog
 * @returns {{
 *   actorId: string,
 *   baseRevision: number,
 *   nextRevision: number,
 *   revisionPath: string[],
 *   summary: string,
 *   actor: Object,
 * }}
 */
export function buildUpdatePlan(rawDraft, mode, actor, ctx, catalog) {
	void mode;
	void ctx;
	const draft = normalizeAdvanceDraft(rawDraft, actor);
	const baseCtx = extractActorAdvanceContext(actor);
	const baseRevision = Number(baseCtx.wizardRevision ?? 0) || 0;
	const nextRevision = baseRevision + 1;
	const revisionPath = ['flags', 'projectfu', 'wizardRevision'];

	const now = Date.now();
	const usedIds = new Set();
	for (const item of readCollection(actor?.items)) {
		const id = toText(item?.id ?? item?._id);
		if (id) usedIds.add(id);
	}

	// Clone every existing item verbatim, preserving `_id` and all fields.
	/** @type {Object[]} */
	const nextItems = readCollection(actor?.items)
		.filter((item) => item && typeof item === 'object')
		.map((item) => stripVolatileItemFields(cloneExistingItem(item)));

	const findItemIndex = (predicate) => {
		for (let index = 0; index < nextItems.length; index += 1) {
			if (predicate(nextItems[index])) return index;
		}
		return -1;
	};

	const itemTypeOf = (item) => toText(item?.type ?? item?.system?.type ?? '');

	let newClassHpBenefit = 0;
	let newClassMpBenefit = 0;

	// --- target class ---
	if (draft.targetClassId) {
		const index = findItemIndex((item) => itemTypeOf(item) === 'class' && toText(item?.id ?? item?._id) === draft.targetClassId);
		if (index >= 0) {
			const currentLevel = readNumberField(nextItems[index].system?.level?.value, 0);
			const nextClassLevel = Math.min(CLASS_MAX_LEVEL, currentLevel + 1);
			nextItems[index].system = nextItems[index].system && typeof nextItems[index].system === 'object' ? nextItems[index].system : {};
			nextItems[index].system.level = { ...(nextItems[index].system.level ?? {}), value: nextClassLevel };
		}
	} else if (draft.newClassKey) {
		const classEntry = catalog?.byKey?.get(draft.newClassKey);
		if (classEntry) {
			const classId = stableId('class', classEntry.key);
			let uniqueClassId = classId;
			let guard = 0;
			while (usedIds.has(uniqueClassId) && guard < 32) {
				guard += 1;
				uniqueClassId = stableId('class', `${classEntry.key}:${guard}`);
			}
			usedIds.add(uniqueClassId);
			const classItem = cloneItemForEmbed(classEntry, { _id: uniqueClassId, name: classEntry.name, type: classEntry.type || 'class' });
			withLevel(classItem, 1);
			nextItems.push(classItem);
			const benefits = computeFreeBenefits([classEntry]);
			newClassHpBenefit = benefits.hp;
			newClassMpBenefit = benefits.mp;
		}
	}

	// --- target skill ---
	const raisingExisting = Boolean(draft.targetSkillId);
	if (raisingExisting) {
		const index = findItemIndex((item) => itemTypeOf(item) === 'skill' && toText(item?.id ?? item?._id) === draft.targetSkillId);
		if (index >= 0) {
			const currentLevel = readNumberField(nextItems[index].system?.level?.value, 0);
			const max = readNumberField(nextItems[index].system?.level?.max, 10) || 10;
			nextItems[index].system = nextItems[index].system && typeof nextItems[index].system === 'object' ? nextItems[index].system : {};
			nextItems[index].system.level = { ...(nextItems[index].system.level ?? {}), value: Math.min(max, currentLevel + 1) };
		}
	} else if (draft.newSkillKey) {
		const skillEntry = catalog?.byKey?.get(draft.newSkillKey) ?? findEntryByFuidCached(catalog, draft.newSkillKey, 'skills');
		if (skillEntry) {
			let skillId = stableId('skill', skillEntry.key);
			let guard = 0;
			while (usedIds.has(skillId) && guard < 32) {
				guard += 1;
				skillId = stableId('skill', `${skillEntry.key}:${guard}`);
			}
			usedIds.add(skillId);
			const skillItem = cloneItemForEmbed(skillEntry, { _id: skillId, name: skillEntry.name, type: skillEntry.type || 'skill' });
			withLevel(skillItem, 1);
			nextItems.push(skillItem);
		}
	}

	// --- new spell ---
	if (draft.newSpellKey) {
		const spellEntry = catalog?.byKey?.get(draft.newSpellKey) ?? findEntryByFuidCached(catalog, draft.newSpellKey, 'spells');
		if (spellEntry) {
			const spellId = allocUniqueItemId('spell', spellEntry.key);
			const spellItem = cloneItemForEmbed(spellEntry, { _id: spellId, name: spellEntry.name, type: spellEntry.type || 'spell' });
			applyChimeristAttr(spellItem, draft.chimeristAttr);
			nextItems.push(spellItem);
		}
	}

	// Helper for allocating non-colliding deterministic item ids on update.
	function allocUniqueItemId(prefix, seed) {
		let id = stableId(prefix, seed);
		let guard = 0;
		while (usedIds.has(id) && guard < 32) {
			guard += 1;
			id = stableId(prefix, `${seed}:${guard}`);
		}
		usedIds.add(id);
		return id;
	}

	// --- magisphere spells (Tinkerer Magitech sub-choice) ---
	const existingItemFuids = new Set(
		nextItems
			.map((item) => normalizeFuid(item?.system?.fuid ?? item?.fuid))
			.filter(Boolean),
	);
	const newSpellFuid = draft.newSpellKey ? normalizeFuid((catalog?.byKey?.get(draft.newSpellKey) ?? findEntryByFuidCached(catalog, draft.newSpellKey, 'spells'))?.fuid ?? draft.newSpellKey) : '';
	const embeddedMagisphereKeys = new Set();
	for (const magiKey of draft.magisphereSpells ?? []) {
		const spellEntry = resolveKeyOrFuid(catalog, magiKey, ['spells']);
		if (!spellEntry || embeddedMagisphereKeys.has(spellEntry.key)) continue;
		embeddedMagisphereKeys.add(spellEntry.key);
		if (spellEntry.fuid && existingItemFuids.has(normalizeFuid(spellEntry.fuid))) continue;
		if (newSpellFuid && normalizeFuid(spellEntry.fuid) === newSpellFuid) continue;
		const spellId = allocUniqueItemId('magisphere-spell', spellEntry.key);
		const spellItem = cloneItemForEmbed(spellEntry, { _id: spellId, name: spellEntry.name, type: spellEntry.type || 'spell' });
		applyChimeristAttr(spellItem, draft.chimeristAttr);
		nextItems.push(spellItem);
	}

	// --- gadget feature (Tinkerer Gadget sub-choice) ---
	if (draft.gadgetTrack) {
		const gadgetEntry = findGadgetEntryForTrack(catalog, draft.gadgetTrack);
		if (gadgetEntry) {
			const gadgetFuid = normalizeFuid(gadgetEntry.fuid);
			const existingIndex = findItemIndex(
				(item) =>
					(gadgetFuid && normalizeFuid(item?.system?.fuid) === gadgetFuid) ||
					normalizeFuid(item?.system?.gadget?.track) === draft.gadgetTrack,
			);
			if (existingIndex >= 0) {
				const current = nextItems[existingIndex];
				current.system = current.system && typeof current.system === 'object' ? current.system : {};
				const currentTier = readNumberField(current.system?.gadget?.tier ?? current.system?.level?.value, 0);
				withGadgetTier(current, draft.gadgetTrack, Math.min(3, currentTier + 1));
			} else {
				const gadgetId = allocUniqueItemId('gadget', `${gadgetEntry.key}#${draft.gadgetTrack}`);
				const gadgetItem = cloneItemForEmbed(gadgetEntry, { _id: gadgetId, name: gadgetEntry.name, type: gadgetEntry.type || 'classFeature' });
				withGadgetTier(gadgetItem, draft.gadgetTrack, 1);
				nextItems.push(gadgetItem);
			}
		}
	}

	// --- heroic skill ---
	if (draft.heroicSkillKey) {
		const heroicEntry = catalog?.byKey?.get(draft.heroicSkillKey) ?? findEntryByFuidCached(catalog, draft.heroicSkillKey, 'heroics');
		if (heroicEntry) {
			let heroicId = stableId('heroic', heroicEntry.key);
			let guard = 0;
			while (usedIds.has(heroicId) && guard < 32) {
				guard += 1;
				heroicId = stableId('heroic', `${heroicEntry.key}:${guard}`);
			}
			usedIds.add(heroicId);
			nextItems.push(cloneItemForEmbed(heroicEntry, { _id: heroicId, name: heroicEntry.name, type: heroicEntry.type || 'heroic' }));
		}
	}

	// --- level / exp / hp / mp ---
	const nextLevel = baseCtx.currentLevel + 1;
	const nextExp = draft.spendExp && baseCtx.exp >= EXP_PER_LEVEL ? baseCtx.exp - EXP_PER_LEVEL : baseCtx.exp;

	const currentHpValue = readActorNumber(actor, 'resources.hp.value', Number.NaN);
	const currentMpValue = readActorNumber(actor, 'resources.mp.value', Number.NaN);
	const hpBase = Number.isFinite(currentHpValue) ? currentHpValue : baseCtx.hpMax;
	const mpBase = Number.isFinite(currentMpValue) ? currentMpValue : baseCtx.mpMax;
	const hpValueAfter = hpBase + 1 + newClassHpBenefit;
	const mpValueAfter = mpBase + 1 + newClassMpBenefit;

	// --- milestone attribute upgrade (Lv.20 / Lv.40) ---
	/** @type {Object | null} */
	let attrPatch = null;
	if ((nextLevel === 20 || nextLevel === 40) && draft.attributeKey) {
		const key = normalizeFuid(draft.attributeKey);
		if (ATTRIBUTE_KEYS.includes(key)) {
			const fromDie = readActorAttributeDie(actor, key);
			const toDie = DIE_SIZES.find((die) => die > fromDie) ?? null;
			if (toDie) {
				attrPatch = { [key]: { base: toDie, current: toDie } };
			}
		}
	}

	const actorPatch = sanitizeActorPatch({
		system: {
			level: { value: nextLevel },
			resources: {
				hp: { value: hpValueAfter },
				mp: { value: mpValueAfter },
				exp: { value: nextExp },
			},
			...(attrPatch ? { attributes: attrPatch } : {}),
		},
		items: nextItems,
		flags: {
			projectfu: { wizardRevision: nextRevision, wizardUpdatedAt: now },
		},
	});

	// Role Arc identity / theme updates. `CharacterDataModel` stores identity/theme under
	// `system.resources.{identity,theme}.name` (there is no `system.traits` field on actors),
	// so only the resources namespace is written here.
	const currentIdentity = readActorTraitValue(actor, 'identity');
	if (draft.identity && draft.identity !== currentIdentity) {
		actorPatch.system.resources.identity = { name: draft.identity };
	}
	const currentTheme = readActorTraitValue(actor, 'theme');
	if (draft.theme && draft.theme !== currentTheme) {
		actorPatch.system.resources.theme = { name: draft.theme };
	}

	return {
		actorId: baseCtx.actorId,
		baseRevision,
		nextRevision,
		revisionPath,
		summary: `${baseCtx.name || '角色'} 已升至 Lv.${nextLevel}`,
		actor: actorPatch,
	};
}

/**
 * FUID-aware catalog lookup for a list name.
 * @param {Object} catalog
 * @param {string} key
 * @param {string} listName
 * @returns {Object | undefined}
 */
function findEntryByFuidCached(catalog, key, listName) {
	const target = normalizeFuid(key);
	const pool = catalog?.[listName] ?? [];
	for (const entry of pool) {
		if (normalizeFuid(entry?.fuid) === target) return entry;
	}
	return undefined;
}
