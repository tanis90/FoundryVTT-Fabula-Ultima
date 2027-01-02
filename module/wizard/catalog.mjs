/**
 * Pure-data compendium catalog for the character creation / advancement wizard.
 *
 * Zero DOM / Foundry runtime dependencies: everything is driven through the
 * injected `ctx.compendium` facade so the module can be imported from Node and
 * Vitest directly.
 *
 * @typedef {Object} CatalogPackMeta
 * @property {string} id
 * @property {string} label
 * @property {string} [type] Document type the pack holds ("Item", "Actor", ...)
 * @property {string} [sourceGroup] "system" | "user" | "module" | ...
 *
 * @typedef {Object} CatalogEntry
 * @property {string} key
 * @property {string} id
 * @property {string} packId
 * @property {"system"|"user"|"world"} source
 * @property {string} sourceLabel
 * @property {string} name
 * @property {string} type
 * @property {string} fuid
 * @property {string} img
 * @property {string} classValue
 * @property {Object} system
 * @property {Object} doc
 */

export const CUSTOM_CLASS_BUCKET = '__custom__';

/** Item document types surfaced by the wizard catalog. */
export const CATALOG_ITEM_TYPES = Object.freeze(['class', 'skill', 'classFeature', 'miscAbility', 'spell', 'heroic', 'weapon', 'armor', 'shield', 'accessory', 'consumable']);

/** Static root prefix used by system compendium pixel icons. */
const STATIC_ROOT = 'systems/projectfu/styles/static';

/** Verified pixel fallback icons keyed by wizard category. */
const CATEGORY_FALLBACK_ICONS = Object.freeze({
	class: `${STATIC_ROOT}/icons/checks/check_attribute.png`,
	skill: `${STATIC_ROOT}/icons/actions/action_skill.png`,
	spell: `${STATIC_ROOT}/icons/actions/action_spell.png`,
	heroic: `${STATIC_ROOT}/icons/resources/levelup.png`,
	arcanum: `${STATIC_ROOT}/compendium/classes/arcanist/arcanum_v2.png`,
	gadget: `${STATIC_ROOT}/compendium/classes/tinkerer/tinkerer_gadgets.png`,
	armor: `${STATIC_ROOT}/compendium/armor/no-armor.png`,
	shield: `${STATIC_ROOT}/compendium/armor/bronze-shield.png`,
});

/** Weapon category pixel icons (all verified 64x64 PNGs under `styles/static/`). */
const WEAPON_CATEGORY_ICONS = Object.freeze({
	arcane: `${STATIC_ROOT}/icons/weapons/arcane.png`,
	bow: `${STATIC_ROOT}/icons/weapons/bow.png`,
	brawling: `${STATIC_ROOT}/icons/weapons/brawling.png`,
	dagger: `${STATIC_ROOT}/icons/weapons/dagger.png`,
	firearm: `${STATIC_ROOT}/icons/weapons/firearm.png`,
	flail: `${STATIC_ROOT}/icons/weapons/flail.png`,
	heavy: `${STATIC_ROOT}/icons/weapons/heavy.png`,
	spear: `${STATIC_ROOT}/icons/weapons/spear.png`,
	sword: `${STATIC_ROOT}/icons/weapons/sword.png`,
	thrown: `${STATIC_ROOT}/icons/weapons/thrown.png`,
});

const DEFAULT_WEAPON_FALLBACK_ICON = `${STATIC_ROOT}/icons/actions/action_attack.png`;

/**
 * Whether an icon path is a generic Foundry placeholder rather than real art.
 * @param {unknown} img
 * @returns {boolean}
 */
export function isPlaceholderIcon(img) {
	const value = String(img ?? '').trim();
	if (!value) return true;
	return /^icons\/svg\//i.test(value) || /mystery-man/i.test(value) || /item-bag/i.test(value);
}

/**
 * Resolve the pixel fallback icon path for a wizard category (and optional entry).
 * @param {string} fallbackCategory
 * @param {Object | null} [entry]
 * @returns {string}
 */
function fallbackIconForCategory(fallbackCategory, entry) {
	const category = String(fallbackCategory ?? '').trim().toLowerCase();
	if (category === 'weapon') {
		const rawCategory = entry?.system?.category;
		const weaponCategory = String(
			rawCategory && typeof rawCategory === 'object' && 'value' in rawCategory ? rawCategory.value : (rawCategory ?? ''),
		)
			.trim()
			.toLowerCase();
		return WEAPON_CATEGORY_ICONS[weaponCategory] ?? DEFAULT_WEAPON_FALLBACK_ICON;
	}
	return CATEGORY_FALLBACK_ICONS[category] ?? CATEGORY_FALLBACK_ICONS.skill;
}

/**
 * Infer a fallback icon category from a catalog entry when none is supplied.
 * @param {Object | null | undefined} entry
 * @returns {string}
 */
function inferFallbackCategory(entry) {
	const type = String(entry?.type ?? '').trim();
	if (type === 'weapon') return 'weapon';
	if (type === 'armor') return 'armor';
	if (type === 'shield') return 'shield';
	if (type === 'heroic') return 'heroic';
	if (type === 'spell') return 'spell';
	if (type === 'class') return 'class';
	if (type === 'classFeature') {
		const name = String(entry?.name ?? '');
		if (/^arcanum\b/i.test(name)) return 'arcanum';
		if (/^gadget\s*-/i.test(name)) return 'gadget';
	}
	return 'skill';
}

/**
 * Resolve `{ icon, iconFallback }` props using the L1 pixel-icon fallback policy.
 *
 * - System entries with real art keep `entry.img` as `icon` and the pixel fallback as `iconFallback`.
 * - Custom/user/world entries with real art also keep `entry.img` + `iconFallback`.
 * - Placeholder (`icons/svg/...`, mystery-man, item-bag) or empty images resolve straight to the
 *   verified pixel fallback icon (`{ icon: fallback }`).
 * - `entry = null` is allowed and returns `{ icon: fallback }`.
 *
 * @param {Object | null | undefined} entry
 * @param {string} [fallbackCategory]
 * @returns {{ icon: string, iconFallback?: string }}
 */
export function resolveIconProps(entry, fallbackCategory) {
	const category = fallbackCategory ? String(fallbackCategory).trim().toLowerCase() : inferFallbackCategory(entry);
	const fallback = fallbackIconForCategory(category, entry);
	if (!entry || typeof entry !== 'object') return { icon: fallback };
	const img = String(entry.img ?? '').trim();
	if (isPlaceholderIcon(img)) return { icon: fallback };
	return { icon: img, iconFallback: fallback };
}

/** Pack document types we never need to read. */
const SKIPPED_PACK_TYPES = new Set(['Actor', 'RollTable', 'ActiveEffect', 'JournalEntry', 'Macro', 'Scene', 'Playlist']);

const ITEM_PACK_TYPE = 'Item';

/** How many entries a single `getDocument` backfill batch may issue before yielding. */
const BACKFILL_BATCH_SIZE = 25;

/**
 * Normalize a FUID: lowercase and trim.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeFuid(value) {
	if (value === null || value === undefined) return '';
	return String(value).trim().toLowerCase();
}

/**
 * Normalize a display name for fuzzy second-layer dedupe.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeName(value) {
	if (value === null || value === undefined) return '';
	return String(value).toLowerCase().trim();
}

/**
 * Normalize a class value (`system.class.value`) into a matchable key.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeClassValue(value) {
	const normalized = normalizeFuid(value);
	if (!normalized) return '';
	return normalized;
}

/**
 * Build a URL friendly slug from a display name.
 * @param {unknown} value
 * @returns {string}
 */
export function slugify(value) {
	return normalizeName(value)
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '');
}

/**
 * Whether an entry name looks like a `(Variant)` alternate of another entry.
 * @param {unknown} name
 * @returns {boolean}
 */
function isVariantName(name) {
	return /\(variant\)/i.test(String(name ?? ''));
}

/** Trailing `(Variant)` suffix on a trimmed display name (e.g. `Breach (Variant)`). */
const VARIANT_SUFFIX_RE = /\(\s*variant\s*\)\s*$/i;

/**
 * Resolve a raw entry's effective FUID (system fuid first, then top level).
 * @param {Object} entry
 * @returns {string}
 */
function readEntryFuid(entry) {
	const raw = entry?.system?.fuid ?? entry?.fuid ?? '';
	return normalizeFuid(raw);
}

/**
 * Resolve a raw entry's effective name.
 * @param {Object} entry
 * @returns {string}
 */
function readEntryName(entry) {
	return String(entry?.name ?? '').trim();
}

/**
 * Resolve a raw entry's effective type.
 * @param {Object} entry
 * @returns {string}
 */
function readEntryType(entry) {
	const type = entry?.type ?? '';
	return String(type).trim();
}

/**
 * Resolve the concrete Item subtype of an entry whose `type` is the generic
 * `"Item"` document type (common for plain index entries). Falls back to an
 * explicit `subtype` / `system.subtype.value` if present.
 * @param {Object} entry
 * @returns {string}
 */
function readRawSubtype(entry) {
	const direct = readEntryType(entry);
	if (direct && direct !== ITEM_PACK_TYPE) return direct;
	const subtype = entry?.subtype ?? entry?.system?.subtype?.value ?? '';
	if (Array.isArray(subtype)) return String(subtype[0] ?? '');
	return String(subtype ?? '').trim();
}

/**
 * Find an entry in `list` whose `fuid` matches the normalized value.
 *
 * When several entries share the same FUID (e.g. `weaponmaster`'s `Breach` and
 * `Breach (Variant)` both carry `fuid: "breach"`), `preferNonVariant` picks the
 * entry whose name does not contain `(Variant)`.
 *
 * @template T
 * @param {T[]} list
 * @param {string} fuid
 * @param {{ preferNonVariant?: boolean, name?: string }} [options]
 * @returns {T | undefined}
 */
export function findEntryByFuid(list, fuid, options = {}) {
	const { preferNonVariant = true, name } = options ?? {};
	if (!Array.isArray(list)) return undefined;
	const target = normalizeFuid(fuid);
	if (!target) return undefined;

	const matches = [];
	for (const entry of list) {
		const entryFuid = normalizeFuid(entry?.fuid ?? entry?.system?.fuid);
		if (entryFuid === target) matches.push(entry);
	}
	if (matches.length === 0) return undefined;

	if (name !== undefined && name !== null && String(name).trim() !== '') {
		const wanted = normalizeName(name);
		const named = matches.find((entry) => normalizeName(entry?.name) === wanted);
		if (named) return named;
	}

	if (preferNonVariant) {
		// Deterministic non-variant preference: compares the trimmed display name against
		// a trailing `(Variant)` suffix (e.g. `Breach` vs `Breach (Variant)`), falling back
		// to the first matching entry when every match is a variant.
		const nonVariant = matches.find((entry) => !VARIANT_SUFFIX_RE.test(String(entry?.name ?? '').trim()));
		if (nonVariant) return nonVariant;
	}

	return matches[0];
}

/**
 * Build the canonical catalog key for an entry.
 * @param {string} source
 * @param {string} packId
 * @param {string} id
 * @returns {string}
 */
export function buildCatalogKey(source, packId, id) {
	return `${source}:${packId || 'world'}:${id}`;
}

/**
 * Read a numeric/string field value (`{ value }` or plain).
 * @param {unknown} field
 * @returns {unknown}
 */
function unwrapFieldValue(field) {
	if (field && typeof field === 'object' && 'value' in field) return field.value;
	return field;
}

/** System keys mirrored from top-level raw fields only when absent on `system`. */
const SYSTEM_MIRROR_KEYS = Object.freeze([
	'category',
	'hands',
	'attributes',
	'accuracy',
	'damage',
	'cost',
	'isMartial',
	'def',
	'mdef',
	'init',
	'mpCost',
	'maxTargets',
	'target',
	'duration',
	'isOffensive',
	'opportunity',
	'level',
	'class',
	'summary',
	'requirements',
	'featureType',
]);

/**
 * Whether a name is an Arcanum classFeature entry.
 * @param {Object} entry
 * @returns {boolean}
 */
function isArcanumClassFeature(entry) {
	if (entry?.type !== 'classFeature') return false;
	if (/^\[handout\s*:/i.test(entry.name)) return false;
	return entry.system?.featureType === 'projectfu.arcanum' || /^arcanum\b/i.test(entry.name);
}

/**
 * Whether a name is a Gadget classFeature entry (`Gadget - Alchemy`, etc.).
 * @param {Object} entry
 * @returns {boolean}
 */
function isGadgetClassFeature(entry) {
	if (entry?.type !== 'classFeature') return false;
	if (/^\[handout\s*:/i.test(entry.name)) return false;
	return /^gadget\s*-/i.test(entry.name);
}

/**
 * Build a `CatalogEntry` from a raw document or index entry.
 *
 * @param {Object} raw
 * @param {Object} meta
 * @returns {CatalogEntry}
 */
function toCatalogEntry(raw, meta) {
	const rawSystem = raw?.system && typeof raw.system === 'object' ? raw.system : {};
	const system = { ...rawSystem };
	for (const key of SYSTEM_MIRROR_KEYS) {
		if (system[key] === undefined && raw?.[key] !== undefined) system[key] = raw[key];
	}
	if (system.requirements === undefined && system.requirement !== undefined) {
		system.requirements = system.requirement;
	}
	// Convenience aliases for rule tags (non-destructive; `doc` stays verbatim for embedding).
	if (system.mpCost === undefined && system.cost !== undefined) {
		const costAmount = system.cost && typeof system.cost === 'object' ? (system.cost.amount ?? system.cost.value) : undefined;
		const mpCost = Number(unwrapFieldValue(costAmount));
		if (Number.isFinite(mpCost)) system.mpCost = mpCost;
	}
	if (system.maxTargets === undefined && system.targeting && typeof system.targeting === 'object') {
		const maxTargets = Number(unwrapFieldValue(system.targeting.max));
		if (Number.isFinite(maxTargets)) system.maxTargets = maxTargets;
	}
	if (system.target === undefined && system.targeting && typeof system.targeting === 'object') {
		const target = String(unwrapFieldValue(system.targeting.rule) ?? '').trim();
		if (target) system.target = target;
	}
	const classValue = normalizeFuid(system?.class?.value ?? '');
	const type = readEntryType(raw);
	const id = String(raw?.id ?? raw?._id ?? '');
	return {
		key: buildCatalogKey(meta.source, meta.packId, id),
		id,
		packId: meta.packId ?? '',
		source: meta.source,
		sourceLabel: meta.sourceLabel,
		name: readEntryName(raw),
		type,
		fuid: readEntryFuid(raw),
		img: String(raw?.img ?? ''),
		classValue,
		system,
		doc: raw,
	};
}

/**
 * Read the list of enabled packs from the injected facade, falling back to the
 * legacy `listPacks()` shape.
 *
 * @param {Object} compendium
 * @returns {Promise<Array<CatalogPackMeta>>}
 */
async function readPackList(compendium) {
	if (!compendium) return [];

	let packs = null;
	if (typeof compendium.listPacksMeta === 'function') {
		packs = await compendium.listPacksMeta();
	} else if (typeof compendium.listPacks === 'function') {
		const raw = await compendium.listPacks();
		if (Array.isArray(raw)) {
			packs = raw.map((pack) => ({
				id: pack?.id ?? pack?.collection ?? pack?.metadata?.id ?? '',
				label: pack?.label ?? pack?.metadata?.label ?? pack?.id ?? '',
				type: pack?.type ?? pack?.documentName ?? pack?.metadata?.type ?? '',
				sourceGroup: pack?.sourceGroup ?? pack?.metadata?.packageType ?? pack?.packageType ?? '',
			}));
		} else if (raw && typeof raw === 'object') {
			packs = Object.values(raw).map((pack) => ({
				id: pack?.id ?? pack?.collection ?? pack?.metadata?.id ?? '',
				label: pack?.label ?? pack?.metadata?.label ?? pack?.id ?? '',
				type: pack?.type ?? pack?.documentName ?? pack?.metadata?.type ?? '',
				sourceGroup: pack?.sourceGroup ?? pack?.metadata?.packageType ?? pack?.packageType ?? '',
			}));
		}
	}

	if (!Array.isArray(packs)) packs = [];
	return packs.filter((pack) => pack && pack.id);
}

/**
 * Classify a pack into the three-tier source model.
 *
 * @param {CatalogPackMeta} pack
 * @returns {{ source: "system"|"user", sourceLabel: string }}
 */
function classifyPack(pack) {
	const group = String(pack?.sourceGroup ?? '').toLowerCase();
	const label = String(pack?.label ?? pack?.id ?? '').trim();
	if (group === 'system') {
		return { source: 'system', sourceLabel: '核心' };
	}
	if (group === 'user') {
		return { source: 'user', sourceLabel: `自定义: ${label || pack?.id}` };
	}
	return { source: 'user', sourceLabel: `模块: ${label || pack?.id}` };
}

/**
 * Whether a pack can hold wizard-relevant Item documents.
 * Packs with a known non-Item type are skipped entirely.
 *
 * @param {CatalogPackMeta} pack
 * @returns {boolean}
 */
function isCandidatePack(pack) {
	const type = String(pack?.type ?? '').trim();
	if (!type) return true;
	if (type === ITEM_PACK_TYPE) return true;
	if (SKIPPED_PACK_TYPES.has(type)) return false;
	// Unknown types are still read: packs without a type are common in mocks.
	return true;
}

/**
 * Load an index for a single pack through the injected facade.
 *
 * @param {Object} compendium
 * @param {string} packId
 * @returns {Promise<Array<Object>>}
 */
async function readPackIndex(compendium, packId) {
	if (typeof compendium?.index !== 'function') return [];
	const index = await compendium.index(packId);
	if (!index) return [];
	if (Array.isArray(index)) return index;
	if (typeof index.values === 'function') return Array.from(index.values());
	if (typeof index[Symbol.iterator] === 'function') return Array.from(index);
	return [];
}

/**
 * Whether an index entry carries enough subtype-specific data to be used without a document fetch.
 * Compendium index entries often omit critical fields (e.g. `class.system.benefits`,
 * `weapon.system.isMartial`/`hands`, `spell.system.duration`/`isOffensive`), so require them here
 * to trigger `compendium.getDocument()` backfill.
 * @param {Object} entry
 * @returns {boolean}
 */
function hasUsableSystem(entry) {
	const sys = entry?.system;
	if (!sys || typeof sys !== 'object') return false;
	const rawType = readEntryType(entry);
	if (!rawType) return false;
	const type = rawType === ITEM_PACK_TYPE ? readRawSubtype(entry) : rawType;
	if (type === 'class') {
		return Boolean(sys.benefits && typeof sys.benefits === 'object' && sys.description !== undefined);
	}
	if (type === 'skill' || type === 'heroic') {
		return sys.description !== undefined;
	}
	if (type === 'weapon') {
		const hasAcc = sys.attributes !== undefined || sys.accuracy !== undefined || sys.rollInfo !== undefined;
		return sys.hands !== undefined && sys.isMartial !== undefined && hasAcc;
	}
	if (type === 'armor' || type === 'shield') {
		return sys.def !== undefined && sys.isMartial !== undefined && sys.init !== undefined;
	}
	if (type === 'spell') {
		const hasTargets = sys.maxTargets !== undefined || sys.target !== undefined;
		const hasOffense = sys.isOffensive !== undefined || sys.hasRoll !== undefined;
		return sys.duration !== undefined && hasTargets && hasOffense;
	}
	if (type === 'classFeature') {
		return sys.featureType !== undefined && (sys.description !== undefined || sys.data?.description !== undefined);
	}
	return true;
}

/**
 * Resolve the document for a world item that may need a backfill.
 * @param {Object} item
 * @returns {Promise<Object>}
 */
async function ensureWorldItemDoc(item) {
	if (item?.system && typeof item.system === 'object') return item;
	if (typeof item?.toObject === 'function') {
		try {
			const obj = item.toObject();
			if (obj) return obj;
		} catch {
			/* fall through */
		}
	}
	return item;
}

/**
 * Read a world item's compendium source id, if any.
 * @param {Object} item
 * @returns {{ packId: string, docId: string, sourceId: string }}
 */
function readWorldItemSourceId(item) {
	const sourceId = String(item?.flags?.core?.sourceId ?? item?._stats?.compendiumSource ?? '').trim();
	if (!sourceId) return { packId: '', docId: '', sourceId: '' };
	// Pack ids may themselves contain dots (e.g. "projectfu.skills"), so the
	// `Item.<docId>` suffix is matched first; the plain form is the fallback.
	const match = sourceId.match(/^Compendium\.(.+?)\.Item\.([^.]+)$/) ?? sourceId.match(/^Compendium\.(.+?)\.([^.]+)$/);
	if (!match) return { packId: '', docId: '', sourceId };
	return { packId: normalizeFuid(match[1]), docId: String(match[2]).trim(), sourceId };
}

/**
 * Read the world items collection as an array.
 * @param {Object} ctx
 * @returns {Object[]}
 */
function readWorldItems(ctx) {
	let items = ctx?.worldItems;
	if (items === undefined || items === null) {
		items = globalThis.game?.items;
	}
	if (!items) return [];
	if (Array.isArray(items)) return items;
	if (typeof items.values === 'function') return Array.from(items.values());
	if (typeof items[Symbol.iterator] === 'function') return Array.from(items);
	return [];
}

/**
 * Group an entry into `skillsByClass` / `spellsByClass` using a class bucket map.
 * @param {Map<string, CatalogEntry[]>} groups
 * @param {string} bucket
 * @param {CatalogEntry} entry
 */
function pushGroup(groups, bucket, entry) {
	const list = groups.get(bucket);
	if (list) list.push(entry);
	else groups.set(bucket, [entry]);
}

/**
 * Load the wizard catalog from all enabled compendiums and the world item list.
 *
 * @param {{ compendium?: Object, worldItems?: Iterable<Object> | Map | Array }} ctx
 * @returns {Promise<Object>}
 */
export async function loadWizardCatalog(ctx = {}) {
	const compendium = ctx?.compendium ?? null;
	const packs = await readPackList(compendium);

	const entries = [];
	const packsMeta = [];
	const sourceIdLookup = new Map();
	const signatureLookup = new Set();

	for (const pack of packs) {
		const packId = String(pack.id);
		const packLabel = String(pack.label ?? pack.id ?? '');
		const { source, sourceLabel } = classifyPack(pack);
		const candidate = isCandidatePack(pack);

		packsMeta.push({
			id: packId,
			label: packLabel,
			type: String(pack.type ?? ''),
			sourceGroup: String(pack.sourceGroup ?? ''),
			source,
			sourceLabel,
		});

		if (!candidate || !compendium) continue;

		const rawIndex = await readPackIndex(compendium, packId);
		const usableIndex = rawIndex.filter((entry) => {
			if (!entry) return false;
			const type = readEntryType(entry);
			if (!type) return true; // type unknown: backfill via getDocument
			if (type === ITEM_PACK_TYPE) return true;
			// Index entries may already carry the concrete Item subtype (e.g. "skill").
			if (CATALOG_ITEM_TYPES.includes(type)) return true;
			return false;
		});

		const pending = [];
		for (const raw of usableIndex) {
			const entryId = String(raw.id ?? raw._id ?? '');
			if (!entryId) continue;

			sourceIdLookup.set(`${normalizeFuid(packId)}|${entryId}`, true);

			const entryType = readEntryType(raw);
			const concreteType = entryType === ITEM_PACK_TYPE ? readRawSubtype(raw) : entryType;
			if (hasUsableSystem(raw) && CATALOG_ITEM_TYPES.includes(concreteType)) {
				finalizePackEntry(raw, raw, entryId, packId, source, sourceLabel, entries, signatureLookup, sourceIdLookup);
			} else {
				pending.push({ raw, entryId });
			}
		}

		if (pending.length) {
			if (typeof compendium.getDocument === 'function') {
				for (let i = 0; i < pending.length; i += BACKFILL_BATCH_SIZE) {
					const batch = pending.slice(i, i + BACKFILL_BATCH_SIZE);
					const docs = await Promise.all(
						batch.map(async ({ entryId }) => {
							try {
								return await compendium.getDocument(packId, entryId);
							} catch {
								return null;
							}
						}),
					);
					docs.forEach((doc, idx) => {
						const { raw, entryId } = batch[idx];
						if (doc) {
							const merged = doc.system || doc.type ? doc : { ...raw, ...doc };
							finalizePackEntry(merged, raw, entryId, packId, source, sourceLabel, entries, signatureLookup, sourceIdLookup);
						} else if (raw?.system && typeof raw.system === 'object') {
							const entryType = readEntryType(raw);
							const concreteType = entryType === ITEM_PACK_TYPE ? readRawSubtype(raw) : entryType;
							if (CATALOG_ITEM_TYPES.includes(concreteType)) {
								finalizePackEntry(raw, raw, entryId, packId, source, sourceLabel, entries, signatureLookup, sourceIdLookup);
							}
						}
					});
				}
			} else {
				for (const { raw, entryId } of pending) {
					if (!raw?.system || typeof raw.system !== 'object') continue;
					const entryType = readEntryType(raw);
					const concreteType = entryType === ITEM_PACK_TYPE ? readRawSubtype(raw) : entryType;
					if (CATALOG_ITEM_TYPES.includes(concreteType)) {
						finalizePackEntry(raw, raw, entryId, packId, source, sourceLabel, entries, signatureLookup, sourceIdLookup);
					}
				}
			}
		}
	}

	// World items: merge with two layers of de-duplication.
	const worldItems = readWorldItems(ctx);
	for (const rawWorldItem of worldItems) {
		if (!rawWorldItem) continue;
		const worldItem = await ensureWorldItemDoc(rawWorldItem);
		const type = readEntryType(worldItem);
		if (!CATALOG_ITEM_TYPES.includes(type)) continue;

		const { packId: srcPackId, docId: srcDocId, sourceId } = readWorldItemSourceId(worldItem);
		if (sourceId) {
			const key = `${srcPackId || ''}|${srcDocId}`;
			if (srcPackId && sourceIdLookup.has(key)) continue;
			// Source id points at a pack that is not enabled right now: keep it.
		}

		const worldName = readEntryName(worldItem);
		const worldFuid = readEntryFuid(worldItem);
		const signature = `${normalizeFuid(type)}|${worldFuid}|${normalizeName(worldName)}`;
		if (signatureLookup.has(signature)) continue;

		const id = String(worldItem.id ?? worldItem._id ?? '');
		if (!id) continue;
		const entry = toCatalogEntry(worldItem, {
			source: 'world',
			sourceLabel: '世界自定义',
			packId: '',
		});
		entries.push(entry);
	}

	// Split into typed collections, preserving pack order (system first when packs are ordered that way).
	const classes = [];
	const skills = [];
	const spells = [];
	const heroics = [];
	const weapons = [];
	const armors = [];
	const shields = [];
	const consumables = [];
	const accessories = [];
	const arcana = [];
	const gadgets = [];

	for (const entry of entries) {
		switch (entry.type) {
			case 'class':
				classes.push(entry);
				break;
			case 'skill':
			case 'classFeature':
			case 'miscAbility':
				skills.push(entry);
				break;
			case 'spell':
				// Exclude heroic-only spells (from projectfu.heroic-skills) from normal spell pickers and Magisphere pool.
				if (/(?:^|\.)heroic-skills$/i.test(String(entry.packId ?? ''))) break;
				// Exclude GM/NPC template spells (projectfu.game-master, `NPC咒语` table) — unfinished GM
				// templates for building NPCs, never selectable in PC creation, advancement, or Magisphere.
				if (/(?:^|\.)game-master$/i.test(String(entry.packId ?? '')) || normalizeFuid(entry.classValue) === 'npc') break;
				spells.push(entry);
				break;
			case 'heroic':
				heroics.push(entry);
				break;
			case 'weapon':
				weapons.push(entry);
				break;
			case 'armor':
				armors.push(entry);
				break;
			case 'shield':
				shields.push(entry);
				break;
			case 'consumable':
				consumables.push(entry);
				break;
			case 'accessory':
				accessories.push(entry);
				break;
			default:
				break;
		}
		if (isArcanumClassFeature(entry)) arcana.push(entry);
		if (isGadgetClassFeature(entry)) gadgets.push(entry);
	}

	// Class bucket resolution: fuid OR slugified name.
	const classBuckets = new Set();
	for (const cls of classes) {
		if (cls.fuid) classBuckets.add(normalizeFuid(cls.fuid));
		if (cls.name) classBuckets.add(slugify(cls.name));
	}

	const byKey = new Map();
	const skillsByClass = new Map();
	const spellsByClass = new Map();

	for (const entry of entries) {
		byKey.set(entry.key, entry);
	}

	const bucketOf = (entry) => {
		const value = normalizeClassValue(entry.classValue);
		if (!value) return CUSTOM_CLASS_BUCKET;
		if (classBuckets.has(value)) return value;
		const slug = slugify(value);
		if (slug && classBuckets.has(slug)) return slug;
		return CUSTOM_CLASS_BUCKET;
	};

	for (const skill of skills) {
		pushGroup(skillsByClass, bucketOf(skill), skill);
	}
	for (const spell of spells) {
		pushGroup(spellsByClass, bucketOf(spell), spell);
	}

	return {
		packs: packsMeta,
		classes,
		skills,
		spells,
		heroics,
		weapons,
		armors,
		shields,
		arcana,
		gadgets,
		consumables,
		accessories,
		byKey,
		skillsByClass,
		spellsByClass,
	};
}

/**
 * Add a pack-backed document to the catalog, updating the dedupe lookups.
 *
 * @param {Object} doc
 * @param {Object} indexEntry
 * @param {string} entryId
 * @param {string} packId
 * @param {"system"|"user"} source
 * @param {string} sourceLabel
 * @param {CatalogEntry[]} entries
 * @param {Set<string>} signatureLookup
 * @param {Map<string, boolean>} sourceIdLookup
 */
function finalizePackEntry(doc, indexEntry, entryId, packId, source, sourceLabel, entries, signatureLookup, sourceIdLookup) {
	const rawType = readEntryType(doc);
	const type = rawType === ITEM_PACK_TYPE ? readRawSubtype(doc) : rawType;
	if (!CATALOG_ITEM_TYPES.includes(type)) return;
	const merged = doc.system && typeof doc.system === 'object' ? doc : { ...indexEntry, ...doc };
	const entry = toCatalogEntry(merged, { source, sourceLabel, packId });
	if (!entry.id) entry.id = entryId;
	if (entry.type === ITEM_PACK_TYPE) entry.type = type;
	entries.push(entry);

	const signature = `${normalizeFuid(type)}|${entry.fuid}|${normalizeName(entry.name)}`;
	signatureLookup.add(signature);
	sourceIdLookup.set(`${normalizeFuid(packId)}|${entryId}`, true);
}
