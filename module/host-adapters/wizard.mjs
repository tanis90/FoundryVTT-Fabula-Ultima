/**
 * Arcane Family host integration: wizard capability (`host.wizard` protocol 1) and the
 * card-slot adapter registration.
 *
 * Native Foundry VTT runs without `globalThis.__MT_HOST_EXTENSIONS__`; in that case
 * `registerHostAdapters()` is a silent no-op and the system stays completely untouched.
 */

import { loadWizardCatalog } from '../wizard/catalog.mjs';
import { validateAdvanceDraft, validateCreateDraft } from '../wizard/rules.mjs';
import { buildPreviewDoc, describeStep, getSteps, performAction, WIZARD_SYSTEM_ID, WIZARD_TITLE } from '../wizard/steps.mjs';
import { buildCreatePlan, buildUpdatePlan } from '../wizard/create-plan.mjs';

export { WIZARD_SYSTEM_ID, WIZARD_TITLE };

const CREATE_MODE = Object.freeze({ id: 'create', title: '创建角色' });
const ADVANCE_MODE = Object.freeze({ id: 'advance', title: '角色升级' });

// ---------------------------------------------------------------------------
// catalog cache
// ---------------------------------------------------------------------------

/**
 * Short-lived cache keyed by compendium facade identity; invalidated when the pack list
 * (or the world item list) changes.
 *
 * @type {WeakMap<Object, { signature: string, catalog: Promise<Object> }>}
 */
const catalogCache = new WeakMap();

/**
 * Seeded draft returned for a fresh session.
 * @param {"create"|"advance"} mode
 * @returns {Object}
 */
function createInitialDraft(mode) {
	if (mode === 'advance') {
		return {
			targetClassId: '',
			newClassKey: '',
			spendExp: false,
			skillMode: 'existing',
			targetSkillId: '',
			newSkillKey: '',
			newSpellKey: '',
			heroicSkillKey: '',
			attributeKey: '',
		};
	}
	return {
		concept: { name: '', pronouns: '', identity: '', theme: '', origin: '' },
		archetypeId: '',
		classes: {},
		attributes: { preset: '', dex: 0, ins: 0, mig: 0, wlp: 0 },
		skills: {},
		spells: [],
		equipment: { weapons: [], armor: null, shield: null },
		startingRoll: null,
		bonds: [],
	};
}

/**
 * Build a stable cache signature from the enabled pack list and world items.
 * @param {Object} ctx
 * @returns {string}
 */
function buildCacheSignature(ctx) {
	const compendium = ctx?.compendium ?? null;
	let packs = '[]';
	try {
		if (typeof compendium?.listPacks === 'function') {
			const list = compendium.listPacks();
			packs = Array.isArray(list) ? JSON.stringify(list) : '[]';
		} else if (typeof compendium?.listPacksMeta === 'function') {
			const list = compendium.listPacksMeta();
			packs = Array.isArray(list) ? JSON.stringify(list.map((pack) => pack?.id ?? '')) : '[]';
		}
	} catch {
		packs = '[]';
	}

	const worldItems = ctx?.worldItems ?? globalThis.game?.items ?? null;
	let worldSignature = '0';
	if (worldItems) {
		try {
			if (typeof worldItems.size === 'number') worldSignature = String(worldItems.size);
			else if (Array.isArray(worldItems)) worldSignature = String(worldItems.length);
		} catch {
			worldSignature = '0';
		}
	}
	return `${packs}|${worldSignature}`;
}

/**
 * Load the wizard catalog through a short-lived cache tied to the compendium facade.
 *
 * @param {Object} ctx
 * @returns {Promise<Object>}
 */
async function getCatalog(ctx) {
	const compendium = ctx?.compendium ?? null;
	if (!compendium || typeof compendium !== 'object') return loadWizardCatalog(ctx);
	const signature = buildCacheSignature(ctx);
	const cached = catalogCache.get(compendium);
	if (cached && cached.signature === signature) return cached.catalog;

	const promised = loadWizardCatalog(ctx).catch((error) => {
		const entry = catalogCache.get(compendium);
		if (entry && entry.catalog === promised) catalogCache.delete(compendium);
		throw error;
	});
	catalogCache.set(compendium, { signature, catalog: promised });
	return promised;
}

// ---------------------------------------------------------------------------
// capability
// ---------------------------------------------------------------------------

/**
 * Create the ProjectFU host.wizard capability (protocol 1).
 *
 * Deliberately does NOT expose `recommend`: the host footer recommendation button is
 * driven by its presence and must never be offered by this wizard.
 *
 * @returns {Object} HostWizardCapability
 */
export function createProjectFuWizardCapability() {
	/**
	 * @param {Object | null | undefined} actor
	 * @returns {Object | null}
	 */
	const actorOf = (actor) => (actor && typeof actor === 'object' ? actor : null);

	const capability = {
		protocol: 1,
		systemId: WIZARD_SYSTEM_ID,
		title: WIZARD_TITLE,
		autoFinish: true,

		/**
		 * Only one mode is offered per session: upgrade when an actor is targeted, create otherwise.
		 * @param {Object} draft
		 * @param {Object} ctx
		 * @returns {Array<{ id: string, title: string }>}
		 */
		modes(draft, ctx) {
			void draft;
			return actorOf(ctx?.actor) ? [{ ...ADVANCE_MODE }] : [{ ...CREATE_MODE }];
		},

		/**
		 * @param {string} mode
		 * @param {Object} ctx
		 * @returns {Object}
		 */
		initialDraft(mode, ctx) {
			const resolvedMode = mode === 'advance' ? 'advance' : 'create';
			return createInitialDraft(resolvedMode);
		},

		/**
		 * @param {Object} draft
		 * @param {string} mode
		 * @param {Object} ctx
		 */
		async steps(draft, mode, ctx) {
			const catalog = await getCatalog(ctx);
			return getSteps(draft, mode === 'advance' ? 'advance' : 'create', ctx?.actor, catalog);
		},

		/**
		 * @param {string} stepId
		 * @param {Object} draft
		 * @param {string} mode
		 * @param {Object} ctx
		 */
		async describeStep(stepId, draft, mode, ctx) {
			const catalog = await getCatalog(ctx);
			return describeStep(stepId, draft, mode === 'advance' ? 'advance' : 'create', ctx?.actor, catalog);
		},

		/**
		 * @param {Object} draft
		 * @param {string} mode
		 * @param {Object} ctx
		 */
		async validate(draft, mode, ctx) {
			const catalog = await getCatalog(ctx);
			const actor = actorOf(ctx?.actor);
			if (mode === 'advance' && actor) {
				return validateAdvanceDraft(draft, actor, catalog);
			}
			return validateCreateDraft(draft, catalog);
		},

		/**
		 * @param {Object} draft
		 * @param {string} mode
		 * @param {Object} ctx
		 */
		async preview(draft, mode, ctx) {
			const catalog = await getCatalog(ctx);
			const actor = actorOf(ctx?.actor);
			return buildPreviewDoc(draft, mode === 'advance' ? 'advance' : 'create', actor, catalog);
		},

		/**
		 * @param {string} actionId
		 * @param {Object} draft
		 * @param {string} mode
		 * @param {string} stepId
		 * @param {Object} ctx
		 */
		async perform(actionId, draft, mode, stepId, ctx) {
			const catalog = await getCatalog(ctx);
			const resolvedMode = mode === 'advance' && actorOf(ctx?.actor) ? 'advance' : 'create';
			return performAction(actionId, draft, resolvedMode, stepId, ctx, catalog);
		},

		/**
		 * @param {Object} draft
		 * @param {string} mode
		 * @param {Object} ctx
		 */
		async buildCreatePlan(draft, mode, ctx) {
			const catalog = await getCatalog(ctx);
			return buildCreatePlan(draft, mode === 'advance' ? 'advance' : 'create', ctx, catalog);
		},

		/**
		 * @param {Object} draft
		 * @param {string} mode
		 * @param {Object} actor
		 * @param {Object} ctx
		 */
		async buildUpdatePlan(draft, mode, actor, ctx) {
			const catalog = await getCatalog(ctx);
			return buildUpdatePlan(draft, mode === 'advance' ? 'advance' : 'create', actor, ctx, catalog);
		},
	};

	return capability;
}

// ---------------------------------------------------------------------------
// registration
// ---------------------------------------------------------------------------

/**
 * Register the ProjectFU wizard (and card adapter when the bus exposes it) on the host bus.
 *
 * @param {Object} [globalRef]
 * @returns {boolean} true when a host bus was present and registration ran.
 */
export async function registerHostAdapters(globalRef = globalThis) {
	const bus = globalRef?.__MT_HOST_EXTENSIONS__;
	if (!bus || typeof bus.registerWizard !== 'function') return false;

	bus.registerWizard(WIZARD_SYSTEM_ID, createProjectFuWizardCapability());

	if (typeof bus.registerCardAdapter === 'function') {
		try {
			const cardSlot = await import('./card-slot.mjs');
			cardSlot.registerProjectFuCardAdapter(bus);
		} catch (error) {
			console.warn('[projectfu] card adapter registration failed (non-fatal)', error);
		}
	}

	return true;
}
