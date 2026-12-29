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
 * Deep clone plain data.
 * @param {unknown} value
 * @returns {unknown}
 */
function cloneDeep(value) {
	if (Array.isArray(value)) return value.map(cloneDeep);
	if (value && typeof value === 'object' && !(value instanceof Date)) {
		const out = {};
		for (const [key, entry] of Object.entries(value)) out[key] = cloneDeep(entry);
		return out;
	}
	return value;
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
	const source = entry?.doc && typeof entry.doc === 'object'
		? cloneDeep(entry.doc)
		: cloneDeep({
				name: entry?.name ?? '',
				type: entry?.type ?? '',
				img: entry?.img ?? '',
				system: entry?.system ?? {},
			});
	const base = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
	const { _id, _stats, id, ownership, ...rest } = base;
	void _id;
	void _stats;
	void id;
	void ownership;
	return { ...rest, ...cloneDeep(overrides) };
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
	for (const spellKey of draft.spells ?? []) {
		const spellEntry = catalog?.byKey?.get(spellKey);
		if (!spellEntry) continue;
		const spellId = uniqueId('spell', spellEntry.key);
		const spellItem = cloneItemForEmbed(spellEntry, { _id: spellId, name: spellEntry.name, type: spellEntry.type || 'spell' });
		items.push(spellItem);
	}

	// Equipment: weapons, armor, shield.
	const equipped = { mainHand: null, offHand: null, armor: null };
	const weaponIds = [];
	for (const weaponKey of draft.equipment?.weapons ?? []) {
		const weaponEntry = catalog?.byKey?.get(weaponKey);
		if (!weaponEntry) continue;
		const weaponId = uniqueId('weapon', weaponEntry.key);
		const weaponItem = cloneItemForEmbed(weaponEntry, { _id: weaponId, name: weaponEntry.name, type: weaponEntry.type || 'weapon' });
		items.push(weaponItem);
		weaponIds.push({ id: weaponId, twoHanded: readStringField(weaponEntry.system?.hands) === 'two-handed' });
	}

	if (weaponIds.length > 0) {
		const primary = weaponIds[0];
		equipped.mainHand = primary.id;
		if (primary.twoHanded) {
			equipped.offHand = primary.id;
		} else {
			const secondary = weaponIds.slice(1).find((weapon) => !weapon.twoHanded);
			if (secondary) equipped.offHand = secondary.id;
		}
	}

	const armorEntry = draft.equipment?.armor ? catalog?.byKey?.get(draft.equipment.armor) : null;
	if (armorEntry) {
		const armorId = uniqueId('armor', armorEntry.key);
		items.push(cloneItemForEmbed(armorEntry, { _id: armorId, name: armorEntry.name, type: armorEntry.type || 'armor' }));
		equipped.armor = armorId;
	}

	const shieldEntry = draft.equipment?.shield ? catalog?.byKey?.get(draft.equipment.shield) : null;
	if (shieldEntry) {
		const shieldId = uniqueId('shield', shieldEntry.key);
		items.push(cloneItemForEmbed(shieldEntry, { _id: shieldId, name: shieldEntry.name, type: shieldEntry.type || 'shield' }));
		const twoHandedInMain = Boolean(weaponIds[0]?.twoHanded);
		if (!twoHandedInMain && !equipped.offHand) equipped.offHand = shieldId;
	}

	const bonds = (draft.bonds ?? []).map((bond) => ({
		name: toText(bond?.name),
		admInf: normalizeFuid(bond?.admInf),
		loyMis: normalizeFuid(bond?.loyMis),
		affHat: normalizeFuid(bond?.affHat),
	}));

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
				ip: { value: 6, bonus: 0 },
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
			let spellId = stableId('spell', spellEntry.key);
			let guard = 0;
			while (usedIds.has(spellId) && guard < 32) {
				guard += 1;
				spellId = stableId('spell', `${spellEntry.key}:${guard}`);
			}
			usedIds.add(spellId);
			nextItems.push(cloneItemForEmbed(spellEntry, { _id: spellId, name: spellEntry.name, type: spellEntry.type || 'spell' }));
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
