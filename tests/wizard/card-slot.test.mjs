import { describe, it, expect } from 'vitest';

import { createProjectFuCardAdapter, registerProjectFuCardAdapter } from '../../module/host-adapters/card-slot.mjs';
import { buildPreviewDoc } from '../../module/wizard/steps.mjs';

const S = 'systems/projectfu/styles/static';
const HEX_HASH = /^[0-9a-f]{8}$/;
const IMG_STRUCT_RE = /^<img class="[a-z0-9 -]+" data-fu-pixel="true" src="[^"]*" alt="" width="\d+" height="\d+" decoding="async">$/;

function countOccurrences(text, needle) {
	return String(text).split(needle).length - 1;
}

function imgTags(html) {
	return String(html).match(/<img\b[^>]*>/g) ?? [];
}

/** Extract sibling <div> blocks that contain no nested <div> elements. */
function divBlocks(html, openingPrefix) {
	return String(html)
		.split(openingPrefix)
		.slice(1)
		.map((chunk) => {
			const end = chunk.indexOf('</div>');
			return openingPrefix + (end === -1 ? chunk : chunk.slice(0, end)) + '</div>';
		});
}

function makeCreateDoc(overrides = {}) {
	return {
		kind: 'projectfu-wizard-preview',
		mode: 'create',
		portraitIcon: `${S}/icons/checks/check_attribute.png`,
		concept: {
			name: '艾琳·夜歌',
			pronouns: '她',
			identity: '流浪红魔法师',
			theme: '希望',
			origin: '学院',
		},
		level: 5,
		attributes: { dex: 8, ins: 10, mig: 10, wlp: 8 },
		stats: {
			hpMax: 62,
			crisis: 31,
			mpMax: 48,
			ipMax: 8,
			def: 11,
			mdef: 12,
			init: 9,
			spentZenit: 350,
			remainingBudget: 150,
			startingRoll: 70,
			totalZenit: 500,
		},
		benefits: { hp: 0, mp: 0, ip: 0 },
		skillBonuses: { hp: 6, mp: 3, def: 2 },
		classes: [{ name: '红魔法师', level: 3, sourceLabel: '核心', icon: `${S}/icons/actions/action_skill.png` }],
		skills: [{ name: '元素魔法', level: 2, className: '红魔法师', icon: `${S}/icons/actions/action_skill.png` }],
		spells: [
			{ name: '火球', className: '红魔法师', icon: `${S}/icons/actions/action_spell.png`, mpCost: 20 },
			{ name: '冰箭', className: '红魔法师', icon: `${S}/icons/actions/action_spell.png`, mpCost: 10 },
		],
		arcana: { name: 'Arcanum of the Sword', icon: `${S}/compendium/classes/arcanist/arcanum_v2.png` },
		gadgets: { alchemy: 2, infusion: 0, magitech: 3 },
		magisphereSpells: [
			{ name: 'Elemental Shroud', icon: `${S}/icons/actions/action_spell.png` },
			{ name: 'Heal', icon: `${S}/icons/actions/action_spell.png` },
		],
		equipment: [
			{ name: '长剑', type: 'weapon', cost: 150, icon: `${S}/icons/actions/action_attack.png` },
			{ name: '青铜盾', type: 'shield', cost: 50, icon: `${S}/compendium/armor/bronze-shield.png` },
		],
		equippedSlots: {
			mainHand: { name: '长剑', icon: `${S}/icons/actions/action_attack.png` },
			offHand: { name: '青铜盾', icon: `${S}/compendium/armor/bronze-shield.png` },
			armor: null,
		},
		bonds: [],
		...overrides,
	};
}

function makeAdvanceDoc(overrides = {}) {
	return {
		kind: 'projectfu-wizard-preview',
		mode: 'advance',
		portraitIcon: `${S}/icons/checks/check_attribute.png`,
		actorName: '六号',
		fromLevel: 5,
		toLevel: 6,
		hpBefore: 30,
		hpAfter: 33,
		mpBefore: 20,
		mpAfter: 22,
		defBefore: 10,
		defAfter: 11,
		mdefBefore: 12,
		mdefAfter: 12,
		expBefore: 50,
		expAfter: 40,
		spendExp: true,
		targetClass: {
			name: '战士',
			fromLevel: 3,
			toLevel: 4,
			mastered: false,
			isNew: false,
			icon: `${S}/icons/checks/check_attribute.png`,
		},
		targetSkill: {
			name: '斩击',
			fromLevel: 2,
			toLevel: 3,
			isNew: false,
			icon: `${S}/icons/actions/action_skill.png`,
		},
		newSpell: { name: '火球', icon: `${S}/icons/actions/action_spell.png`, mpCost: 20 },
		heroicSkill: null,
		attributeUpgrade: null,
		gains: ['HP +3（30 → 33）', 'MP +2（20 → 22）', '战士 Lv.3 → Lv.4'],
		identityChange: null,
		themeChange: null,
		...overrides,
	};
}

function expectSafePixelImages(html) {
	const tags = imgTags(html);
	expect(tags.length).toBeGreaterThan(0);
	for (const tag of tags) {
		expect(IMG_STRUCT_RE.test(tag)).toBe(true);
		expect(tag).not.toContain('javascript:');
		expect(tag).not.toContain('vbscript:');
		expect(tag).not.toContain('onerror="');
		expect(tag).not.toContain('onload="');
	}
}

describe('W2-A card-slot.mjs — adapter contract & registration', () => {
	it('preserves id, card methods, tabs, headerBadges, headerSub and registerProjectFuCardAdapter', () => {
		const adapter = createProjectFuCardAdapter();
		expect(adapter.id).toBe('projectfu');
		for (const fn of ['snapshot', 'tabs', 'headerBadges', 'headerSub', 'html']) {
			expect(typeof adapter.card[fn]).toBe('function');
		}

		const createSnap = adapter.card.snapshot(makeCreateDoc());
		expect(adapter.card.tabs(createSnap)).toEqual([
			{ id: 'overview', label: '概览' },
			{ id: 'build', label: '职业与装备' },
		]);
		expect(adapter.card.headerBadges(createSnap)).toEqual([
			{ label: 'LV 5' },
			{ label: 'HP 62' },
			{ label: 'MP 48' },
		]);
		expect(adapter.card.headerSub(createSnap)).toBe('艾琳·夜歌 · 余 500 泽尼特');

		const advanceSnap = adapter.card.snapshot(makeAdvanceDoc());
		expect(adapter.card.tabs(advanceSnap)).toEqual([{ id: 'diff', label: '升级对比' }]);
		expect(adapter.card.headerBadges(advanceSnap)).toEqual([{ label: 'LV 5 → 6' }]);
		expect(adapter.card.headerSub(advanceSnap)).toBe('六号');

		const registered = [];
		const bus = { registerCardAdapter: (id, a) => registered.push({ id, adapter: a }) };
		expect(registerProjectFuCardAdapter(bus)).toBe(true);
		expect(registered).toHaveLength(1);
		expect(registered[0].id).toBe('projectfu');
		expect(registered[0].adapter.id).toBe('projectfu');
		expect(registerProjectFuCardAdapter(null)).toBe(false);
		expect(registerProjectFuCardAdapter({})).toBe(false);
		expect(registerProjectFuCardAdapter({ registerCardAdapter: 'no' })).toBe(false);
	});

	it('headerSub returns plain text (host assigns textContent)', () => {
		const adapter = createProjectFuCardAdapter();
		const doc = makeCreateDoc({ concept: { ...makeCreateDoc().concept, name: '<script>alert(1)</script>' } });
		const snap = adapter.card.snapshot(doc);
		expect(adapter.card.headerSub(snap)).toBe('<script>alert(1)</script> · 余 500 泽尼特');
	});

	it('never throws on null / partial documents and produces valid snapshots', () => {
		const adapter = createProjectFuCardAdapter();
		for (const input of [null, undefined, {}, { kind: 'projectfu-wizard-preview', mode: 'create' }, { kind: 'projectfu-wizard-preview', mode: 'advance' }]) {
			const snap = adapter.card.snapshot(input);
			expect(snap.contentHash).toMatch(HEX_HASH);
			for (const tab of adapter.card.tabs(snap)) {
				const html = adapter.card.html(tab.id, snap);
				expect(html.startsWith(`<div class="fu-wiz-preview" data-mode="${snap.mode}">`)).toBe(true);
				expectSafePixelImages(html);
			}
		}
		expect(typeof adapter.card.html('overview', null)).toBe('string');
		expect(typeof adapter.card.html('diff', {})).toBe('string');
	});
});

describe('W2-A card-slot.mjs — create normalization & contentHash', () => {
	it('normalizes all new buildCreatePreviewDoc fields and applies verified fallbacks', () => {
		const adapter = createProjectFuCardAdapter();
		const snap = adapter.card.snapshot(makeCreateDoc());

		expect(snap.portraitIcon).toBe(`${S}/icons/checks/check_attribute.png`);
		expect(snap.classes[0].icon).toBe(`${S}/icons/actions/action_skill.png`);
		expect(snap.skills[0].icon).toBe(`${S}/icons/actions/action_skill.png`);
		expect(snap.spells.map((s) => s.mpCost)).toEqual([20, 10]);
		expect(snap.arcana).toEqual({ name: 'Arcanum of the Sword', icon: `${S}/compendium/classes/arcanist/arcanum_v2.png` });
		expect(snap.gadgets).toEqual({ alchemy: 2, infusion: 0, magitech: 3 });
		expect(snap.magisphereSpells).toHaveLength(2);
		expect(snap.equipment[0].icon).toBe(`${S}/icons/actions/action_attack.png`);
		expect(snap.equippedSlots.mainHand).toEqual({ name: '长剑', icon: `${S}/icons/actions/action_attack.png` });
		expect(snap.equippedSlots.armor).toBeNull();
		expect(snap.skillBonuses).toEqual({ hp: 6, mp: 3, def: 2 });

		const minimal = adapter.card.snapshot(
			makeCreateDoc({
				portraitIcon: '',
				arcana: null,
				gadgets: null,
				magisphereSpells: [],
				classes: [{ name: '战士', level: 5, icon: '' }],
				skills: [{ name: '斩击', level: 2 }],
				spells: [{ name: '微光' }],
				equipment: [{ name: '布甲', type: 'armor', cost: 10 }],
				equippedSlots: { mainHand: null, offHand: null, armor: {} },
				skillBonuses: undefined,
			}),
		);
		expect(minimal.portraitIcon).toBe(`${S}/icons/checks/check_attribute.png`);
		expect(minimal.classes[0].icon).toBe(`${S}/icons/checks/check_attribute.png`);
		expect(minimal.skills[0].icon).toBe(`${S}/icons/actions/action_skill.png`);
		expect(minimal.spells[0].icon).toBe(`${S}/icons/actions/action_spell.png`);
		expect(minimal.spells[0].mpCost).toBe(0);
		expect(minimal.equipment[0].icon).toBe(`${S}/compendium/armor/no-armor.png`);
		expect(minimal.arcana).toBeNull();
		expect(minimal.gadgets).toBeNull();
		expect(minimal.magisphereSpells).toEqual([]);
		expect(minimal.equippedSlots).toEqual({ mainHand: null, offHand: null, armor: null });
		expect(minimal.skillBonuses).toEqual({ hp: 0, mp: 0, def: 0 });

		const emptyAll = adapter.card.snapshot({});
		expect(emptyAll.portraitIcon).toBe(`${S}/icons/checks/check_attribute.png`);
	});

	it('produces deterministic FNV-1a contentHash sensitive to every new visual field', () => {
		const adapter = createProjectFuCardAdapter();
		const base = makeCreateDoc();
		const baseHash = adapter.card.snapshot(base).contentHash;
		expect(baseHash).toMatch(HEX_HASH);

		const reordered = {
			...base,
			classes: [{ icon: base.classes[0].icon, sourceLabel: base.classes[0].sourceLabel, level: base.classes[0].level, name: base.classes[0].name }],
		};
		expect(adapter.card.snapshot(reordered).contentHash).toBe(baseHash);

		const mutations = [
			(doc) => { doc.portraitIcon = `${S}/icons/resources/hp.png`; },
			(doc) => { doc.classes[0].icon = `${S}/icons/actions/action_attack.png`; },
			(doc) => { doc.skills[0].icon = `${S}/icons/actions/action_spell.png`; },
			(doc) => { doc.spells[0].icon = `${S}/icons/actions/action_attack.png`; },
			(doc) => { doc.spells[0].mpCost = 35; },
			(doc) => { doc.arcana = { name: 'Arcanum of the Tower', icon: `${S}/icons/resources/fp.png` }; },
			(doc) => { doc.gadgets = { alchemy: 1, infusion: 1, magitech: 1 }; },
			(doc) => { doc.magisphereSpells.push({ name: 'Flare', icon: `${S}/icons/actions/action_spell.png` }); },
			(doc) => { doc.equipment[0].icon = `${S}/compendium/armor/runic-shield.png`; },
			(doc) => { doc.equippedSlots.mainHand = { name: '巨剑', icon: `${S}/icons/actions/action_attack.png` }; },
			(doc) => { doc.skillBonuses.hp = 99; },
			(doc) => { doc.stats.def = 20; },
			(doc) => { doc.stats.mdef = 21; },
		];
		for (const mutate of mutations) {
			const draft = structuredClone(base);
			mutate(draft);
			expect(adapter.card.snapshot(draft).contentHash).not.toBe(baseHash);
		}
	});

	it('advance contentHash reacts to DEF/M.DEF, gains, identity/theme changes, portrait and target icons', () => {
		const adapter = createProjectFuCardAdapter();
		const base = makeAdvanceDoc({
			targetSkill: { ...makeAdvanceDoc().targetSkill },
			heroicSkill: { name: '不灭', sourceLabel: '里程碑', icon: `${S}/icons/resources/levelup.png` },
		});
		const baseHash = adapter.card.snapshot(base).contentHash;
		expect(baseHash).toMatch(HEX_HASH);

		const mutations = [
			(doc) => { doc.portraitIcon = `${S}/icons/resources/hp.png`; },
			(doc) => { doc.defAfter = 14; },
			(doc) => { doc.mdefAfter = 15; },
			(doc) => { doc.defBefore = 5; },
			(doc) => { doc.mdefBefore = 7; },
			(doc) => { doc.gains.push('新增益'); },
			(doc) => { doc.identityChange = { before: '浪人', after: '骑士' }; },
			(doc) => { doc.themeChange = { before: '复仇', after: '希望' }; },
			(doc) => { doc.targetClass.icon = `${S}/icons/resources/hp.png`; },
			(doc) => { doc.targetSkill.icon = `${S}/icons/resources/mp.png`; },
			(doc) => { doc.newSpell.icon = `${S}/icons/resources/fp.png`; },
			(doc) => { doc.heroicSkill.icon = `${S}/icons/resources/zenit.png`; },
		];
		for (const mutate of mutations) {
			const draft = structuredClone(base);
			mutate(draft);
			expect(adapter.card.snapshot(draft).contentHash).not.toBe(baseHash);
		}
	});
});

describe('W2-A card-slot.mjs — create FF10 pixel HTML', () => {
	it('emits exact root, banner portrait, traits and LV medallion contract', () => {
		const adapter = createProjectFuCardAdapter();
		const snap = adapter.card.snapshot(makeCreateDoc());
		const html = adapter.card.html('overview', snap);

		expect(html.startsWith('<div class="fu-wiz-preview" data-mode="create">')).toBe(true);
		expect(html.endsWith('</div>')).toBe(true);
		expect(html).toContain(
			`<div class="fu-wiz-preview-portrait"><img class="fu-wiz-preview-portrait-img" data-fu-pixel="true" src="${S}/icons/checks/check_attribute.png" alt="" width="64" height="64" decoding="async"></div>`,
		);
		expect(html).toContain('<div class="fu-wiz-preview-banner-body">');
		expect(html).toContain('<h3 class="fu-wiz-preview-name">艾琳·夜歌</h3>');
		expect(html).toContain('<div class="fu-wiz-preview-traits">');
		expect(html).toContain('<span class="fu-wiz-preview-identity">流浪红魔法师</span>');
		expect(html).toContain('<span class="fu-wiz-preview-theme">希望</span>');
		expect(html).toContain('<span class="fu-wiz-preview-origin">学院</span>');
		expect(html).toContain(
			'<div class="fu-wiz-preview-medallion"><span class="fu-wiz-preview-medallion-label">LV</span><span class="fu-wiz-preview-medallion-val">5</span></div>',
		);

		const partial = adapter.card.html(
			'overview',
			adapter.card.snapshot(makeCreateDoc({ concept: { name: '无名', identity: '', theme: '守护', origin: '' } })),
		);
		expect(partial).not.toContain('fu-wiz-preview-identity');
		expect(partial).not.toContain('fu-wiz-preview-origin');
		expect(partial).toContain('<span class="fu-wiz-preview-theme">守护</span>');
	});

	it('renders HP/MP bars, clamped segmented IP gauge, 5-chip stat strip and 2x2 attribute grid', () => {
		const adapter = createProjectFuCardAdapter();
		const html = adapter.card.html('overview', adapter.card.snapshot(makeCreateDoc()));

		expect(html).toContain('<div class="fu-wiz-preview-bars">');
		expect(countOccurrences(html, '<div class="fu-wiz-bar is-hp">')).toBe(1);
		expect(countOccurrences(html, '<div class="fu-wiz-bar is-mp">')).toBe(1);
		expect(countOccurrences(html, '<div class="fu-wiz-bar is-ip">')).toBe(1);
		expect(html).toContain(`<img class="fu-wiz-icon" data-fu-pixel="true" src="${S}/icons/resources/hp.png" alt="" width="32" height="32" decoding="async">`);
		expect(html).toContain(`src="${S}/icons/resources/mp.png"`);
		expect(html).toContain(`src="${S}/icons/resources/ip.png"`);
		expect(html).toContain('<span class="fu-wiz-bar-label">HP</span>');
		expect(html).toContain('<span class="fu-wiz-bar-label">MP</span>');
		expect(html).toContain('<span class="fu-wiz-bar-label">IP</span>');
		expect(html).toContain('<span class="fu-wiz-bar-value">62 / 62 (危机 31)</span>');
		expect(html).toContain('<span class="fu-wiz-bar-value">48 / 48</span>');
		expect(html).toContain('<span class="fu-wiz-bar-value">8 / 8</span>');
		expect(html).toMatch(/<div class="fu-wiz-bar-track"[^>]*><div class="fu-wiz-bar-fill is-hp" style="width:100%"><\/div><\/div>/);
		expect(html).toContain('<div class="fu-wiz-ip-segments">');
		expect(countOccurrences(html, '<span class="fu-wiz-ip-seg is-filled"></span>')).toBe(8);

		for (const [ipMax, expectedSegments] of [[2, 6], [12, 12], [30, 12]]) {
			const clamped = adapter.card.html('overview', adapter.card.snapshot(makeCreateDoc({ stats: { ...makeCreateDoc().stats, ipMax } })));
			expect(countOccurrences(clamped, '<span class="fu-wiz-ip-seg is-filled"></span>')).toBe(expectedSegments);
		}

		const chips = divBlocks(html, '<div class="fu-wiz-stat-chip">');
		expect(chips).toHaveLength(5);
		expect(chips[0]).toContain(`${S}/compendium/armor/bronze-shield.png`);
		expect(chips[0]).toContain('物防');
		expect(chips[0]).toContain('>11</strong>');
		expect(chips[1]).toContain(`${S}/compendium/armor/runic-shield.png`);
		expect(chips[1]).toContain('魔防');
		expect(chips[1]).toContain('>12</strong>');
		expect(chips[2]).toContain(`${S}/statuses/Accelerated.webp`);
		expect(chips[2]).toContain('先攻');
		expect(chips[2]).toContain('>9</strong>');
		expect(chips[3]).toContain(`${S}/icons/resources/fp.png`);
		expect(chips[3]).toContain('物语点');
		expect(chips[3]).toContain('>3</strong>');
		expect(chips[4]).toContain(`${S}/icons/resources/zenit.png`);
		expect(chips[4]).toContain('资金');
		expect(chips[4]).toContain('>500Z</strong>');

		expect(html).toContain('<div class="fu-wiz-preview-grid is-attrs">');
		const cells = divBlocks(html, '<div class="fu-wiz-attr-cell">');
		expect(cells).toHaveLength(4);
		const expectedAttrs = [
			['dex.png', 'DEX', 'd8'],
			['ins.png', 'INS', 'd10'],
			['mig.png', 'MIG', 'd10'],
			['wlp.png', 'WLP', 'd8'],
		];
		expectedAttrs.forEach(([icon, code, die], i) => {
			expect(cells[i]).toContain(`${S}/icons/attributes/${icon}`);
			expect(cells[i]).toContain(code);
			expect(cells[i]).toContain(die);
		});

		const missingDie = adapter.card.html('overview', adapter.card.snapshot(makeCreateDoc({ attributes: { dex: 0, ins: 10, mig: 10, wlp: 8 } })));
		expect(divBlocks(missingDie, '<div class="fu-wiz-attr-cell">')[0]).toContain('—');
	});

	it('renders equipped slots with pixel icons and muted 空 / 无甲 fallbacks', () => {
		const adapter = createProjectFuCardAdapter();
		const html = adapter.card.html('overview', adapter.card.snapshot(makeCreateDoc()));
		expect(html).toContain('<div class="fu-wiz-preview-slots">');
		const rows = divBlocks(html, '<div class="fu-wiz-slot-row');
		expect(rows).toHaveLength(3);
		expect(rows[0]).toContain('主手');
		expect(rows[0]).toContain('长剑');
		expect(rows[0]).not.toContain('is-muted');
		expect(rows[1]).toContain('副手');
		expect(rows[1]).toContain('青铜盾');
		expect(rows[2]).toContain('防具');
		expect(rows[2]).toContain('无甲');
		expect(rows[2]).toContain('is-muted');
		expect(rows[2]).toContain(`${S}/compendium/armor/no-armor.png`);

		const allEmpty = adapter.card.html(
			'overview',
			adapter.card.snapshot(makeCreateDoc({ equippedSlots: { mainHand: null, offHand: null, armor: null } })),
		);
		const emptyRows = divBlocks(allEmpty, '<div class="fu-wiz-slot-row');
		expect(emptyRows[0]).toContain('空');
		expect(emptyRows[1]).toContain('空');
		expect(emptyRows[2]).toContain('无甲');
	});

	it('shows full classes, skills, spells, arcana, gadgets, magisphereSpells and slots in the default active tab', () => {
		const adapter = createProjectFuCardAdapter();
		const snap = adapter.card.snapshot(makeCreateDoc());
		// Simulate mount.mjs: default active tab is tabs[0].id.
		const tabs = adapter.card.tabs(snap);
		const defaultTabId = tabs[0].id;
		const html = adapter.card.html(defaultTabId, snap);

		expect(html).toContain('红魔法师');
		expect(html).toContain('Lv.3');
		expect(html).toContain('核心');
		expect(html).toContain('元素魔法');
		expect(html).toContain('SL 2');
		expect(html).toContain('火球');
		expect(html).toContain('20 MP');
		expect(html).toContain('Arcanum of the Sword');
		expect(html).toContain('炼金');
		expect(html).toContain('Lv.2');
		expect(html).toContain('魔科技');
		expect(html).toContain('Lv.3');
		expect(html).not.toContain('灌注');
		expect(html).toContain('Elemental Shroud');
		expect(html).toContain('Heal');
		expect(html).toContain('长剑');
		expect(html).toContain('主手');
		expect(html).toContain('副手');
		expect(html).toContain('防具');

		expect(html).toContain('<ul class="fu-wiz-preview-list">');
		expect(html).toContain(
			`<img class="fu-wiz-row-icon" data-fu-pixel="true" src="${S}/icons/actions/action_skill.png" alt="" width="32" height="32" decoding="async">`,
		);
		const previewRows = html.match(/<li class="fu-wiz-preview-row">/g) ?? [];
		expect(previewRows.length).toBeGreaterThanOrEqual(8);

		// Wallet strip
		expect(html).toContain('fu-wiz-preview-wallet');
		expect(html).toContain('fu-wiz-preview-wallet-item');
		expect(html).toContain('已花 <strong>350</strong> Z');
		expect(html).toContain('预算余 <strong>150</strong> Z');
		expect(html).toContain('起始合计 <strong>500</strong> Z');

		// Equipment section with type and cost badges
		expect(html).toContain('150 Z');
		expect(html).toContain('青铜盾');

		// Secondary build tab also accurate
		const build = adapter.card.html('build', snap);
		expect(build).toContain('红魔法师');
		expect(build).toContain('元素魔法');
		expect(build).toContain('火球');
		expect(build).toContain('Arcanum of the Sword');
		expect(build).toContain('Elemental Shroud');
		expect(build).toContain('fu-wiz-preview-wallet');
	});

	it('omits empty bonds and renders non-empty bonds gracefully', () => {
		const adapter = createProjectFuCardAdapter();
		const noBonds = adapter.card.html('overview', adapter.card.snapshot(makeCreateDoc({ bonds: [] })));
		expect(noBonds).not.toContain('is-bond');
		expect(noBonds).not.toContain('>羁绊</h4>');

		const withBonds = adapter.card.html(
			'overview',
			adapter.card.snapshot(makeCreateDoc({ bonds: [{ name: '师父', emotions: ['admiration', 'loyalty'] }] })),
		);
		expect(withBonds).toContain('师父');
		expect(withBonds).toContain('仰慕');
		expect(withBonds).toContain('忠诚');
		expect(withBonds).toContain('is-bond');
	});

	it('escapes every dynamic text and icon src and never emits inline JS handlers', () => {
		const adapter = createProjectFuCardAdapter();
		const bad = '<script>alert(1)</script>';
		const badImg = '<img src=x onerror=alert(2)>';
		const badSvg = '"><svg onload=alert(3)>';
		const amp = "O'Brien & <b>x</b>";
		const breakout = 'x" onerror="alert(4)';

		const doc = makeCreateDoc({
			portraitIcon: breakout,
			concept: { name: bad, identity: badImg, theme: badSvg, origin: amp },
			classes: [{ name: bad, level: 1, sourceLabel: badSvg, icon: breakout }],
			skills: [{ name: badImg, level: 1, className: bad, icon: `${S}/icons/actions/action_skill.png` }],
			spells: [{ name: amp, className: '', mpCost: 5, icon: `${S}/icons/actions/action_spell.png` }],
			arcana: { name: badSvg, icon: breakout },
			magisphereSpells: [{ name: bad, icon: `${S}/icons/actions/action_spell.png` }],
			equipment: [{ name: badImg, type: 'weapon', cost: 10, icon: 'javascript:alert(1)' }],
			equippedSlots: { mainHand: { name: bad, icon: breakout }, offHand: null, armor: null },
		});
		const snap = adapter.card.snapshot(doc);
		const html = adapter.card.html('overview', snap) + adapter.card.html('build', snap);

		expect(html).not.toContain('<script>');
		expect(html).not.toContain('<svg');
		expect(html).not.toContain('<img src=x');
		expect(html).not.toContain('<b>x</b>');
		expect(html).not.toContain('javascript:');
		expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
		expect(html).toContain('&quot;&gt;&lt;svg onload=alert(3)&gt;');
		expect(html).toContain('O&#39;Brien &amp; &lt;b&gt;x&lt;/b&gt;');
		expectSafePixelImages(html);
	});
});

describe('W2-A card-slot.mjs — advance diff & gains HTML', () => {
	it('emits root data-mode="advance", portrait banner, LV range and obsidian toLevel medallion', () => {
		const adapter = createProjectFuCardAdapter();
		const html = adapter.card.html('diff', adapter.card.snapshot(makeAdvanceDoc()));
		expect(html.startsWith('<div class="fu-wiz-preview" data-mode="advance">')).toBe(true);
		expect(html).toContain(`<div class="fu-wiz-preview-portrait"><img class="fu-wiz-preview-portrait-img" data-fu-pixel="true" src="${S}/icons/checks/check_attribute.png" alt="" width="64" height="64" decoding="async"></div>`);
		expect(html).toContain('<span class="fu-wiz-preview-lv-range">LV 5 → LV 6</span>');
		expect(html).toContain(
			'<div class="fu-wiz-preview-medallion"><span class="fu-wiz-preview-medallion-label">LV</span><span class="fu-wiz-preview-medallion-val">6</span></div>',
		);
	});

	it('renders pixel-icon diff rows with correct icons, conditions, signs and delta classes', () => {
		const adapter = createProjectFuCardAdapter();
		const snap = adapter.card.snapshot(makeAdvanceDoc());
		const html = adapter.card.html('diff', snap);

		expect(html).toContain('<div class="fu-wiz-diff">');
		const rows = divBlocks(html, '<div class="fu-wiz-diff-row');
		// HP, MP, DEF (changed), EXP, targetClass, targetSkill, newSpell = 7 (MDEF unchanged omitted)
		expect(rows).toHaveLength(7);

		const byLabel = (label) => rows.find((row) => row.includes(`<span class="fu-wiz-diff-label">${label}</span>`));

		const hpRow = byLabel('HP 最大值');
		expect(hpRow).toContain(`${S}/icons/resources/hp.png`);
		expect(hpRow).toContain('fu-wiz-icon');
		expect(hpRow).toContain('30 → 33');
		expect(hpRow).toContain('is-positive');
		expect(hpRow).toContain('data-sign="+"');

		const mpRow = byLabel('MP 最大值');
		expect(mpRow).toContain(`${S}/icons/resources/mp.png`);
		expect(mpRow).toContain('20 → 22');

		const defRow = byLabel('物防 DEF');
		expect(defRow).toBeTruthy();
		expect(defRow).toContain(`${S}/compendium/armor/bronze-shield.png`);
		expect(defRow).toContain('10 → 11');

		expect(byLabel('魔防 M.DEF')).toBeUndefined();

		const expRow = byLabel('经验值 EXP');
		expect(expRow).toContain(`${S}/icons/resources/xp.png`);
		expect(expRow).toContain('50 → 40');
		expect(expRow).toContain('is-deduct');
		expect(expRow).toContain('data-sign="-"');
		expect(expRow).toContain('-10');

		// Unchanged MDEF hidden, negative DEF shows is-negative & data-sign="-", zero HP shows is-zero
		const custom = adapter.card.html(
			'diff',
			adapter.card.snapshot(makeAdvanceDoc({ hpAfter: 30, defAfter: 8, mdefAfter: 15 })),
		);
		const customRows = divBlocks(custom, '<div class="fu-wiz-diff-row');
		const findCustom = (label) => customRows.find((row) => row.includes(`<span class="fu-wiz-diff-label">${label}</span>`));
		expect(findCustom('HP 最大值')).toContain('is-zero');
		expect(findCustom('HP 最大值')).toContain('±0');
		expect(findCustom('HP 最大值')).not.toContain('data-sign');
		expect(findCustom('物防 DEF')).toContain('is-negative');
		expect(findCustom('物防 DEF')).toContain('data-sign="-"');
		expect(findCustom('魔防 M.DEF')).toContain(`${S}/compendium/armor/runic-shield.png`);
		expect(findCustom('魔防 M.DEF')).toContain('12 → 15');
	});

	it('keeps targetClass, targetSkill, newSpell, heroicSkill and attributeUpgrade rows with icons and badges', () => {
		const adapter = createProjectFuCardAdapter();
		const doc = makeAdvanceDoc({
			targetClass: { name: '武僧', fromLevel: 0, toLevel: 1, mastered: false, isNew: true, icon: `${S}/icons/checks/check_attribute.png` },
			targetSkill: { name: '连击', fromLevel: 9, toLevel: 10, isNew: true, icon: `${S}/icons/actions/action_skill.png` },
			newSpell: { name: '冰枪', icon: `${S}/icons/actions/action_spell.png`, mpCost: 15 },
			heroicSkill: { name: '不屈斗志', sourceLabel: '核心', icon: `${S}/icons/resources/levelup.png` },
			attributeUpgrade: { key: 'dex', label: 'DEX', fromDie: 8, toDie: 10 },
		});
		const html = adapter.card.html('diff', adapter.card.snapshot(doc));
		const rows = divBlocks(html, '<div class="fu-wiz-diff-row');

		const clsRow = rows.find((r) => r.includes('武僧'));
		expect(clsRow).toContain(`${S}/icons/checks/check_attribute.png`);
		expect(clsRow).toContain('新职业');
		expect(clsRow).toContain('Lv.0 → Lv.1');

		const skillRow = rows.find((r) => r.includes('连击'));
		expect(skillRow).toContain(`${S}/icons/actions/action_skill.png`);
		expect(skillRow).toContain('新技能');
		expect(skillRow).toContain('SL 9 → 10');

		const spellRow = rows.find((r) => r.includes('冰枪'));
		expect(spellRow).toContain(`${S}/icons/actions/action_spell.png`);
		expect(spellRow).toContain('新法术');

		const heroicRow = rows.find((r) => r.includes('不屈斗志'));
		expect(heroicRow).toContain(`${S}/icons/resources/levelup.png`);
		expect(heroicRow).toContain('英雄技能');
		expect(heroicRow).toContain('核心');

		const attrRow = rows.find((r) => r.includes('属性升阶'));
		expect(attrRow).toContain(`${S}/icons/attributes/dex.png`);
		expect(attrRow).toContain('属性升阶');
		expect(attrRow).toContain('d8 → d10');

		// Mastered badge (Lv.10) and fallback icons when .icon omitted in source doc
		const mastered = adapter.card.html(
			'diff',
			adapter.card.snapshot(
				makeAdvanceDoc({
					targetClass: { name: '战士', fromLevel: 9, toLevel: 10 },
					targetSkill: { name: '斩击', fromLevel: 4, toLevel: 5 },
					newSpell: { name: '暗愈' },
					heroicSkill: { name: '奇迹' },
				}),
			),
		);
		expect(mastered).toContain('★ 精通');
		const masteredRows = divBlocks(mastered, '<div class="fu-wiz-diff-row');
		expect(masteredRows.find((r) => r.includes('★ 精通'))).toContain(`${S}/icons/checks/check_attribute.png`);
		expect(masteredRows.find((r) => r.includes('SL 4 → 5'))).toContain(`${S}/icons/actions/action_skill.png`);
		expect(masteredRows.find((r) => r.includes('暗愈'))).toContain(`${S}/icons/actions/action_spell.png`);
		expect(masteredRows.find((r) => r.includes('奇迹'))).toContain(`${S}/icons/resources/levelup.png`);
	});

	it('renders 本次升级获得 bullet items plus identityChange / themeChange highlights', () => {
		const adapter = createProjectFuCardAdapter();
		const doc = makeAdvanceDoc({
			gains: ['HP +3（30 → 33）', '新法术：火球'],
			identityChange: { before: '流浪佣兵', after: '王国骑士' },
			themeChange: { before: '复仇', after: '守护' },
		});
		const html = adapter.card.html('diff', adapter.card.snapshot(doc));
		expect(html).toContain('<section class="fu-wiz-preview-gains">');
		expect(html).toContain('本次升级获得');
		expect(countOccurrences(html, '<li class="fu-wiz-preview-gain-item">')).toBe(2);
		expect(html).toContain('<li class="fu-wiz-preview-gain-item">HP +3（30 → 33）</li>');
		expect(html).toContain('<li class="fu-wiz-preview-gain-item">新法术：火球</li>');

		const gainsBlock = html.slice(html.indexOf('<section class="fu-wiz-preview-gains">'));
		expect(gainsBlock).toContain('流浪佣兵 → 王国骑士');
		expect(gainsBlock).toContain('复仇 → 守护');
		expect(gainsBlock).toContain('is-identity');
		expect(gainsBlock).toContain('is-theme');

		// Empty identity / theme changes omitted
		const noChanges = adapter.card.html('diff', adapter.card.snapshot(makeAdvanceDoc({ identityChange: { before: '', after: '' } })));
		expect(noChanges).not.toContain('fu-wiz-preview-gain-change');
	});

	it('escapes advance XSS payloads and keeps every <img> CSP-safe', () => {
		const adapter = createProjectFuCardAdapter();
		const doc = makeAdvanceDoc({
			actorName: '<img src=x onerror=alert(1)>',
			portraitIcon: '"><script>alert(2)</script>',
			gains: ['<svg onload=alert(3)>'],
			identityChange: { before: '<b>a</b>', after: '<i>b</i>' },
			themeChange: { before: '旧', after: '" autofocus onfocus="alert(4)' },
			targetClass: { name: '<script>1</script>', fromLevel: 1, toLevel: 2, icon: 'javascript:alert(1)' },
			heroicSkill: { name: '<script>2</script>', icon: 'x" onerror="alert(5)' },
		});
		const html = adapter.card.html('diff', adapter.card.snapshot(doc));
		expect(html).not.toContain('<script>');
		expect(html).not.toContain('<svg');
		expect(html).not.toContain('<b>a</b>');
		expect(html).not.toContain('javascript:');
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
		expect(html).toContain('&lt;script&gt;1&lt;/script&gt;');
		expectSafePixelImages(html);
	});
});

describe('W2-A card-slot.mjs — fromActor fallback', () => {
	it('converts a plain FUActor object into a full create snapshot with icons and slots', () => {
		const adapter = createProjectFuCardAdapter();
		const actor = {
			name: '雷恩',
			system: {
				level: 4,
				attributes: {
					dex: { current: 8 },
					ins: { value: 10 },
					mig: { base: 10 },
					wlp: 8,
					def: { value: 11 },
					mdef: { value: 10 },
					init: { value: 8 },
				},
				resources: {
					hp: { max: 48 },
					mp: { max: 36 },
					ip: { max: 6 },
					zenit: { value: 210 },
				},
			},
			items: [
				{ type: 'class', name: '守护者', system: { level: 4, sourceLabel: '核心' }, img: `${S}/icons/checks/check_attribute.png` },
				{ type: 'skill', name: '格挡', system: { level: 2 }, img: '' },
				{ type: 'weapon', name: '骑士剑', system: { cost: { value: 100 }, equipped: true } },
				{ type: 'shield', name: '圆盾', system: { equipped: true } },
				{ type: 'armor', name: '板甲', system: { equipped: true } },
			],
		};
		const snap = adapter.card.snapshot(actor);
		expect(snap.mode).toBe('create');
		expect(snap.kind).toBe('projectfu-wizard-preview');
		expect(snap.id).toBe('projectfu');
		expect(snap.contentHash).toMatch(HEX_HASH);
		expect(snap.concept.name).toBe('雷恩');
		expect(snap.level).toBe(4);
		expect(snap.stats.hpMax).toBe(48);
		expect(snap.stats.totalZenit).toBe(210);
		expect(snap.classes).toHaveLength(1);
		expect(snap.skills[0].icon).toBe(`${S}/icons/actions/action_skill.png`);
		expect(snap.equippedSlots.mainHand.name).toBe('骑士剑');
		expect(snap.equippedSlots.offHand.name).toBe('圆盾');
		expect(snap.equippedSlots.armor.name).toBe('板甲');

		const html = adapter.card.html('overview', snap);
		expect(html).toContain('雷恩');
		expect(html).toContain('守护者');
		expect(html).toContain('骑士剑');
		expect(html).toContain('板甲');
		expectSafePixelImages(html);
	});
});

describe('W2-A card-slot.mjs — end-to-end buildPreviewDoc integration (steps.mjs)', () => {
	function miniCatalog() {
		const warrior = {
			kind: 'class',
			id: 'c-war',
			key: 'sys:c-war',
			fuid: 'warrior',
			name: '战士',
			type: 'class',
			classValue: '',
			sourceLabel: '核心',
			img: `${S}/icons/checks/check_attribute.png`,
			system: { fuid: 'warrior', benefits: {} },
		};
		const slash = {
			kind: 'skill',
			id: 's-slash',
			key: 'sys:s-slash',
			fuid: 'slash',
			name: '斩击',
			type: 'skill',
			classValue: 'warrior',
			sourceLabel: '核心',
			img: '',
			system: { fuid: 'slash', class: { value: 'warrior' }, level: { value: 5 } },
		};
		const byKey = new Map([
			[warrior.key, warrior],
			[slash.key, slash],
		]);
		return {
			classes: [warrior],
			skills: [slash],
			spells: [],
			heroics: [],
			weapons: [],
			armors: [],
			shields: [],
			arcana: [],
			gadgets: [],
			byKey,
			skillsByClass: new Map([['warrior', [slash]]]),
			spellsByClass: new Map(),
		};
	}

	it('renders real buildPreviewDoc create output with normalized defaults and pixel fallbacks', () => {
		const adapter = createProjectFuCardAdapter();
		const catalog = miniCatalog();
		const previewDoc = buildPreviewDoc({}, 'create', null, catalog);
		const snap = adapter.card.snapshot(previewDoc);

		expect(snap.mode).toBe('create');
		expect(snap.contentHash).toMatch(HEX_HASH);
		expect(snap.arcana).toBeNull();
		expect(Array.isArray(snap.magisphereSpells)).toBe(true);
		expect(snap.skillBonuses).toEqual(expect.objectContaining({ hp: expect.any(Number), mp: expect.any(Number), def: expect.any(Number) }));
		expect(snap.equippedSlots).toEqual(expect.objectContaining({ mainHand: null, offHand: null, armor: null }));

		const html = adapter.card.html('overview', snap);
		expect(html.startsWith('<div class="fu-wiz-preview" data-mode="create">')).toBe(true);
		expect(html).toContain('fu-wiz-preview-slots');
		expect(html).toContain('无甲');
		expect(html).not.toContain('>羁绊</h4>');
		expectSafePixelImages(html);
	});

	it('renders real buildPreviewDoc advance output with def/mdef, gains and icon fallbacks', () => {
		const adapter = createProjectFuCardAdapter();
		const catalog = miniCatalog();
		const actor = {
			id: 'actor-1',
			name: '六号',
			type: 'character',
			system: {
				level: { value: 5 },
				attributes: {
					dex: { base: 8, current: 8 },
					ins: { base: 10, current: 10 },
					mig: { base: 8, current: 8 },
					wlp: { base: 8, current: 8 },
				},
				resources: {
					hp: { value: 30, max: 30, bonus: 0 },
					mp: { value: 20, max: 20, bonus: 0 },
					exp: { value: 30 },
					zenit: { value: 100 },
				},
			},
			items: [
				{ id: 'c-war', _id: 'c-war', name: '战士', type: 'class', system: { fuid: 'warrior', level: { value: 3, max: 10 } } },
				{ id: 's-slash', _id: 's-slash', name: '斩击', type: 'skill', system: { fuid: 'slash', class: { value: 'warrior' }, level: { value: 2, max: 5 } } },
			],
			flags: {},
		};
		const draft = { targetClassId: 'c-war', targetSkillId: 's-slash', skillMode: 'existing', spendExp: true };
		const previewDoc = buildPreviewDoc(draft, 'advance', actor, catalog);
		const snap = adapter.card.snapshot(previewDoc);

		expect(snap.mode).toBe('advance');
		expect(Number.isInteger(snap.defBefore)).toBe(true);
		expect(Number.isInteger(snap.defAfter)).toBe(true);
		expect(Number.isInteger(snap.mdefBefore)).toBe(true);
		expect(Number.isInteger(snap.mdefAfter)).toBe(true);
		expect(snap.gains.length).toBeGreaterThanOrEqual(2);
		expect(snap.targetSkill.icon).toBe(`${S}/icons/actions/action_skill.png`);

		const html = adapter.card.html('diff', snap);
		expect(html.startsWith('<div class="fu-wiz-preview" data-mode="advance">')).toBe(true);
		expect(html).toContain('SL 2 → 3');
		expect(html).toContain('本次升级获得');
		expect(countOccurrences(html, '<li class="fu-wiz-preview-gain-item">')).toBe(snap.gains.length);
		expectSafePixelImages(html);
	});
});
