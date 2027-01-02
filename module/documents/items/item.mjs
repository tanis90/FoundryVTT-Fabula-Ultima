import { FUActor } from '../actors/actor.mjs';
import { SYSTEM } from '../../helpers/config.mjs';
import { systemAssetPath } from '../../helpers/system-utils.mjs';
import { EnablePseudoDocumentsMixin } from '../pseudo/enable-pseudo-documents-mixin.mjs';
import { SETTINGS } from '../../settings.js';
import { ItemBehaviourMixin } from './item-behaviour-mixin.mjs';
import { CommonEvents } from '../../checks/common-events.mjs';

const DEFAULT_ITEM_ICON_BY_TYPE = Object.freeze({
	weapon: 'compendium/weapons/bronze-sword.png',
	basic: 'compendium/weapons/bronze-sword.png',
	customWeapon: 'compendium/weapons/greatsword.png',
	shield: 'compendium/armor/bronze-shield.png',
	armor: 'compendium/armor/brigadine.png',
	accessory: 'compendium/consumables/elemental-shard.png',
	consumable: 'compendium/consumables/tonic.png',
	treasure: 'compendium/consumables/elixir.png',
	spell: 'compendium/weapon-modules/arcane-module.png',
	ritual: 'compendium/weapon-modules/arcane-module.png',
	class: 'compendium/classes/arcanist/arcanist.png',
	classFeature: 'compendium/classes/arcanist/arcanist.png',
	optionalFeature: 'compendium/weapon-modules/esoteric-module.png',
	skill: 'compendium/weapon-modules/esoteric-module.png',
	heroic: 'compendium/weapon-modules/claymore-module.png',
	miscAbility: 'compendium/consumables/elemental-shard.png',
	rule: 'compendium/weapon-modules/esoteric-module.png',
	behavior: 'compendium/weapon-modules/claw-module.png',
	effect: 'compendium/consumables/remedy.png',
	mnemosphere: 'compendium/consumables/elemental-shard.png',
	hoplosphere: 'compendium/consumables/elemental-shard.png',
	mnemosphereReceptacle: 'compendium/weapons/bronze-sword.png',
});

function resolveDefaultItemIcon(type) {
	const rel = DEFAULT_ITEM_ICON_BY_TYPE[type] ?? 'compendium/consumables/elemental-shard.png';
	return systemAssetPath(rel);
}

/**
 * @typedef Item
 * @property {Actor} actor
 * @property {String} id
 * @property {String} uuid
 * @property {String} name
 * @property {Map<String, Object>} effects
 * @property {String} type The type of the data model used.
 * @property {DataModel} system The data model used.
 */

/**
 * @description Extend the basic Item document with some very simple modifications.
 * @property {foundry.abstract.TypeDataModel} system
 * @property {FUActor} actor
 * @extends {Item}
 * @inheritDoc
 */
export class FUItem extends EnablePseudoDocumentsMixin(ItemBehaviourMixin(Item)) {
	static getDefaultArtwork(itemData = {}) {
		const img = resolveDefaultItemIcon(itemData?.type);
		return { img, texture: { src: img } };
	}

	prepareBaseData() {
		super.prepareBaseData?.();
		if (!this.img || typeof this.img !== 'string' || !this.img.trim()) {
			this.img = resolveDefaultItemIcon(this.type);
		}
	}

	static async createDialog(data = {}, { parent = null, pack = null, types, ...options } = {}) {
		if (!game.settings.get(SYSTEM, SETTINGS.technospheres)) {
			types ??= FUItem.TYPES.filter((value) => !['mnemosphere', 'hoplosphere', 'mnemosphereReceptacle'].includes(value));
		}

		return super.createDialog(data, { ...options, parent, pack, types });
	}

	async update(delta) {
		delta = foundry.utils.expandObject(delta);
		const previous = this.system.toObject();
		const postUpdate = await super.update(delta);

		if (delta.system?.progress && postUpdate) {
			if (previous.progress.current !== postUpdate.system.progress.current) {
				// Progress is changed
				await CommonEvents.progress(this, this.system.progress, 'update', delta.system.progress.current ? delta.system.progress.current - previous.progress.current : 0, this);
			}
		}
		return postUpdate;
	}
}

Hooks.on('preCreateItem', (item, options, userId) => {
	// If the parent is an actor
	if (item.parent instanceof FUActor) {
		/** @type {FUActor} **/
		const actor = item.parent;
		// If the actor is NOT character type
		if (!actor.isCharacterType) {
			// Do not support effect creation on non-characters
			if (item.type === 'effect') {
				ui.notifications.error(`FU.ActorSheetEffectNotSupported`, { localize: true });
				return false;
			}
			// Only support white-listed item types
			if (!item.canStash) {
				ui.notifications.error(`FU.ActorSheetItemNotSupported`, { localize: true });
				return false;
			}
		}
	}

	// Ensure newly created items always receive a crisp 32x32 JRPG pixel icon & localized default name
	if (!item.img || typeof item.img !== 'string' || !item.img.trim()) {
		item.updateSource({ img: resolveDefaultItemIcon(item.type) });
	}
	if (!item.name || item.name === 'DOCUMENT.New' || item.name.startsWith('DOCUMENT.')) {
		const typeKey = CONFIG.Item?.typeLabels?.[item.type] ?? `TYPES.Item.${item.type}`;
		const localizedType = game.i18n?.has?.(typeKey) ? game.i18n.localize(typeKey) : item.type;
		item.updateSource({ name: localizedType });
	}

	// If no FUID has been generated
	if (!item.system.fuid && item.name) {
		// Generate FUID using the slugify utility
		const fuid = game.projectfu.util.slugify(item.name);

		// Check if slugify returned a valid FUID
		if (fuid) {
			item.updateSource({ 'system.fuid': fuid });
		} else {
			console.error('FUID generation failed for Item:', item.name, 'using slugify.');
		}
	}
});
