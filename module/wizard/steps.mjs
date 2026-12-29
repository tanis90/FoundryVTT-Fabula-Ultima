/**
 * Character creation / advancement step views for the host wizard (host.wizard protocol 1).
 *
 * Pure ESM: zero DOM / Foundry runtime dependency. Every block is a read-only view model
 * plus an intent; all parameter payloads are encoded inside the `actionId` string because the
 * host adapter invokes `perform(actionId, draft, mode, ref, ctx)` without a payload argument.
 *
 * TPL 1.0 compliance: Chinese UI chrome only. Official entry names and descriptions are read
 * dynamically from the enabled compendiums via `catalog.mjs` and never embedded here.
 */

import { CUSTOM_CLASS_BUCKET, findEntryByFuid, normalizeFuid } from './catalog.mjs';
import { CLASSIC_ARCHETYPES, resolveArchetype } from './archetypes.mjs';
import {
	ATTRIBUTE_KEYS,
	ATTRIBUTE_LABELS,
	ATTRIBUTE_PRESETS,
	DIE_SIZES,
	MAX_BONDS,
	RECOMMENDED_THEMES,
	SPELLCASTING_SKILL_FUIDS,
	STARTING_BUDGET,
	computeDerivedStats,
	computeFreeBenefits,
	extractActorAdvanceContext,
	isMartialEquipment,
	normalizeAdvanceDraft,
	normalizeCreateDraft,
	validateAdvanceDraft,
	validateCreateDraft,
} from './rules.mjs';

// ---------------------------------------------------------------------------
// constants
// ---------------------------------------------------------------------------

/** System id registered with the host wizard bus. */
export const WIZARD_SYSTEM_ID = 'projectfu';

/** Localized wizard title shown by the host shell. */
export const WIZARD_TITLE = 'FinalFall · 角色创建与升级';

const STARTING_LEVEL = 5;
const CLASS_MAX_LEVEL = 10;
const MAX_CLASS_LEVEL = 4;
const MAX_CLASSES = 3;
const EXP_PER_LEVEL = 10;
const BOND_EMOTION_GROUPS = Object.freeze(['admInf', 'loyMis', 'affHat']);

/** The three bond emotion axes with Chinese labels for the pickers. */
const BOND_EMOTION_LABELS = Object.freeze({
	admInf: Object.freeze({ group: 'admInf', title: '仰慕 / 劣等', options: Object.freeze([Object.freeze({ value: 'admiration', label: '仰慕' }), Object.freeze({ value: 'inferiority', label: '劣等' })]) }),
	loyMis: Object.freeze({ group: 'loyMis', title: '忠诚 / 猜忌', options: Object.freeze([Object.freeze({ value: 'loyalty', label: '忠诚' }), Object.freeze({ value: 'mistrust', label: '猜忌' })]) }),
	affHat: Object.freeze({ group: 'affHat', title: '爱慕 / 憎恨', options: Object.freeze([Object.freeze({ value: 'affection', label: '爱慕' }), Object.freeze({ value: 'hatred', label: '憎恨' })]) }),
});

const BOND_EMOTION_VALUES = Object.freeze({
	admInf: Object.freeze(['admiration', 'inferiority']),
	loyMis: Object.freeze(['loyalty', 'mistrust']),
	affHat: Object.freeze(['affection', 'hatred']),
});

/** Primary step metadata for the 6-step creation flow (core rulebook order). */
export const CREATE_STEPS = Object.freeze([
	Object.freeze({ id: 'concept', title: '概念' }),
	Object.freeze({ id: 'classes', title: '职业' }),
	Object.freeze({ id: 'attributes', title: '属性' }),
	Object.freeze({ id: 'skills', title: '技能与法术' }),
	Object.freeze({ id: 'equipment', title: '装备' }),
	Object.freeze({ id: 'bonds', title: '羁绊', optional: true }),
]);

/** Advance-mode step metadata (milestone step is appended conditionally). */
const ADVANCE_STEP_CLASS = Object.freeze({ id: 'advance-class', title: '选职业 (+1)' });
const ADVANCE_STEP_SKILL = Object.freeze({ id: 'advance-skill', title: '选技能/法术' });
const ADVANCE_STEP_MILESTONE = Object.freeze({ id: 'advance-milestone', title: '里程碑' });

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
 * Deep clone plain data (arrays / plain objects / primitives).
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
 * Read a numeric field from an equipment entry (`system.def`, `system.cost` ...).
 * @param {unknown} field
 * @returns {number}
 */
function readNumberField(field) {
	if (field && typeof field === 'object' && 'value' in field) return toInt(field.value, 0);
	return toInt(field, 0);
}

/**
 * Read a plain string field (`system.source` may be `{ value }` or a string).
 * @param {unknown} field
 * @returns {string}
 */
function readStringField(field) {
	if (field && typeof field === 'object' && 'value' in field) return toText(field.value);
	return toText(field);
}

/**
 * Cost in Zenit of an equipment entry (0 when unknown).
 * @param {Object | null | undefined} entry
 * @returns {number}
 */
function equipmentCostOf(entry) {
	if (!entry) return 0;
	return readNumberField(entry.system?.cost);
}

/**
 * Whether a weapons' handedness is two-handed.
 * @param {Object | null | undefined} weapon
 * @returns {boolean}
 */
function isTwoHanded(weapon) {
	return readStringField(weapon?.system?.hands) === 'two-handed';
}

/**
 * Whether an equipment entry is a "martial" (职业 ♦) item.
 * @param {Object | null | undefined} entry
 * @returns {boolean}
 */
function isMartial(entry) {
	return isMartialEquipment(entry);
}

/**
 * Required martial benefit key for an equipment entry.
 * @param {Object | null | undefined} entry
 * @returns {"melee"|"ranged"|"armor"|"shields"|null}
 */
function requiredMartialBenefit(entry) {
	if (!isMartial(entry)) return null;
	if (entry.type === 'armor') return 'armor';
	if (entry.type === 'shield') return 'shields';
	if (entry.type === 'weapon') return readStringField(entry.system?.type) === 'ranged' ? 'ranged' : 'melee';
	return null;
}

/**
 * Human readable description of a class's free benefits (Chinese chrome).
 * @param {Object | null | undefined} classEntry
 * @returns {string}
 */
function classBenefitSummary(classEntry) {
	const benefits = computeFreeBenefits([classEntry]);
	const parts = [];
	if (benefits.hp) parts.push(`HP+${benefits.hp}`);
	if (benefits.mp) parts.push(`MP+${benefits.mp}`);
	if (benefits.ip) parts.push(`IP+${benefits.ip}`);
	if (benefits.martials.melee) parts.push('武艺·近战');
	if (benefits.martials.ranged) parts.push('武艺·远程');
	if (benefits.martials.armor) parts.push('武艺·护甲');
	if (benefits.martials.shields) parts.push('武艺·盾牌');
	if (benefits.rituals.length) parts.push(`仪式·${benefits.rituals.length} 项`);
	return parts.join(' · ');
}

/**
 * Aggregate free benefits across the selected class entries.
 * @param {Object[]} selectedClasses
 * @returns {string}
 */
function freeBenefitsSummary(selectedClasses) {
	const benefits = computeFreeBenefits(selectedClasses);
	const parts = [`HP +${benefits.hp}`, `MP +${benefits.mp}`, `IP +${benefits.ip}`];
	const martialParts = [];
	if (benefits.martials.melee) martialParts.push('近战');
	if (benefits.martials.ranged) martialParts.push('远程');
	if (benefits.martials.armor) martialParts.push('护甲');
	if (benefits.martials.shields) martialParts.push('盾牌');
	if (martialParts.length) parts.push(`武艺权限：${martialParts.join(' / ')}`);
	else parts.push('武艺权限：无');
	if (benefits.rituals.length) parts.push(`仪式：${benefits.rituals.join(' / ')}`);
	return parts.join(' · ');
}

/**
 * Group skills keyed by class bucket.
 * @param {Object} catalog
 * @returns {Map<string, Object[]>}
 */
function skillsByClassOf(catalog) {
	return catalog?.skillsByClass instanceof Map ? catalog.skillsByClass : new Map();
}

/**
 * Group spells keyed by class bucket.
 * @param {Object} catalog
 * @returns {Map<string, Object[]>}
 */
function spellsByClassOf(catalog) {
	return catalog?.spellsByClass instanceof Map ? catalog.spellsByClass : new Map();
}

/**
 * Resolve the bucket key used by `skillsByClass` for a class entry.
 * @param {Object} classEntry
 * @param {Object} catalog
 * @returns {string}
 */
function bucketOfClassEntry(classEntry, catalog) {
	const candidate = normalizeFuid(classEntry?.fuid || classEntry?.name || '');
	const map = skillsByClassOf(catalog);
	if (candidate && map.has(candidate)) return candidate;
	const slug = candidate.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
	if (slug && map.has(slug)) return slug;
	return candidate;
}

/**
 * Resolve a catalog entry from a draft key or FUID (`byKey` first, then FUID lookup).
 * @param {Object} catalog
 * @param {string} key
 * @param {string} [listName]
 * @returns {Object | undefined}
 */
function resolveEntry(catalog, key, listName) {
	const clean = toText(key);
	if (!clean) return undefined;
	const direct = catalog?.byKey?.get(clean);
	if (direct) return direct;
	const target = normalizeFuid(clean);
	const pools = listName ? [catalog?.[listName] ?? []] : [catalog?.classes ?? [], catalog?.skills ?? [], catalog?.spells ?? [], catalog?.heroics ?? [], catalog?.weapons ?? [], catalog?.armors ?? [], catalog?.shields ?? []];
	for (const pool of pools) {
		const found = findEntryByFuid(pool, target);
		if (found) return found;
	}
	return undefined;
}

/**
 * Resolve an advance-draft skill reference against the actor's skills.
 * @param {Object} actorCtx
 * @param {Object} draft Normalized advance draft.
 * @returns {{ mode: "existing"|"new"|"none", skill: Object | null, entry: Object | null }}
 */
function resolveAdvanceSkill(actorCtx, draft, catalog) {
	if (draft.targetSkillId) {
		const existing = (actorCtx.skills ?? []).find((skill) => skill.id === draft.targetSkillId);
		if (existing) {
			return {
				mode: 'existing',
				skill: existing,
				entry: resolveEntry(catalog, existing.fuid, 'skills') ?? resolveEntry(catalog, existing.name, 'skills') ?? null,
			};
		}
	}
	if (draft.newSkillKey) {
		return { mode: 'new', skill: null, entry: resolveEntry(catalog, draft.newSkillKey, 'skills') ?? null };
	}
	return { mode: 'none', skill: null, entry: null };
}

/**
 * Resolve the class targeted by an advance draft.
 * @param {Object} actorCtx
 * @param {Object} draft Normalized advance draft.
 * @param {Object} catalog
 * @returns {{ existingClass: Object | null, newClassEntry: Object | null, effective: Object | null, nextClassLevel: number }}
 */
function resolveAdvanceTargetClass(actorCtx, draft, catalog) {
	const existingClass = (actorCtx.classes ?? []).find((cls) => cls.id === draft.targetClassId) ?? null;
	const newClassEntry = draft.newClassKey ? (resolveEntry(catalog, draft.newClassKey, 'classes') ?? null) : null;
	if (existingClass) {
		return {
			existingClass,
			newClassEntry: null,
			effective: { fuid: existingClass.fuid, name: existingClass.name },
			nextClassLevel: existingClass.level + 1,
		};
	}
	if (newClassEntry) {
		return { existingClass: null, newClassEntry, effective: { fuid: newClassEntry.fuid, name: newClassEntry.name }, nextClassLevel: 1 };
	}
	return { existingClass: null, newClassEntry: null, effective: null, nextClassLevel: 0 };
}

/**
 * Whether a spell belongs to the given class fuid (or is unassigned).
 * @param {Object} spellEntry
 * @param {string} classFuid
 * @returns {boolean}
 */
function spellBelongsToClass(spellEntry, classFuid) {
	const spellClass = normalizeFuid(spellEntry?.classValue);
	return !spellClass || spellClass === normalizeFuid(classFuid);
}

// ---------------------------------------------------------------------------
// step lists
// ---------------------------------------------------------------------------

/**
 * Build the step metadata list for the given mode.
 *
 * @param {Object | null | undefined} rawDraft
 * @param {"create"|"advance"} mode
 * @param {Object | null | undefined} actor
 * @param {Object} catalog
 * @returns {Array<{ id: string, title: string, optional?: boolean, state?: "done"|"todo"|"blocked" }>}
 */
export function getSteps(rawDraft, mode, actor, catalog) {
	if (mode === 'advance' && actor) {
		const base = [ADVANCE_STEP_CLASS, ADVANCE_STEP_SKILL];
		if (advanceNeedsMilestone(rawDraft, actor, catalog)) base.push(ADVANCE_STEP_MILESTONE);
		const issues = validateAdvanceDraft(rawDraft, actor, catalog);
		return base.map((step) => {
			const stepIssues = issues.filter((issue) => issue.stepId === step.id);
			const state = stepIssues.some((issue) => issue.severity === 'error')
				? 'blocked'
				: stepIssues.some((issue) => issue.severity === 'warning')
					? 'todo'
					: 'done';
			return { ...step, state };
		});
	}

	const draft = normalizeCreateDraft(rawDraft);
	const issues = validateCreateDraft(draft, catalog);
	return CREATE_STEPS.map((step) => {
		const stepIssues = issues.filter((issue) => issue.stepId === step.id);
		const state = stepIssues.some((issue) => issue.severity === 'error')
			? 'blocked'
			: stepIssues.some((issue) => issue.severity === 'warning')
				? 'todo'
				: 'done';
		return { ...step, ...(step.optional ? { optional: true } : {}), state };
	});
}

/**
 * Whether the advancement flow needs the milestone step.
 * @param {unknown} draft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {boolean}
 */
function advanceNeedsMilestone(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const normalized = normalizeAdvanceDraft(draft, actor);
	const target = resolveAdvanceTargetClass(actorCtx, normalized, catalog);
	return target.nextClassLevel >= CLASS_MAX_LEVEL || actorCtx.nextLevel === 20 || actorCtx.nextLevel === 40;
}

// ---------------------------------------------------------------------------
// note helpers
// ---------------------------------------------------------------------------

/**
 * @param {"info"|"warn"} tone
 * @param {string} text
 */
function note(tone, text) {
	return { tone, text };
}

// ---------------------------------------------------------------------------
// describeStep — create
// ---------------------------------------------------------------------------

/**
 * Step 1: concept (pure narrative, no class preset).
 * @param {Object} draft Normalized create draft.
 * @returns {Object} WizardStepView
 */
function describeConceptStep(draft) {
	const blocks = [
		{
			kind: 'text',
			path: 'concept.name',
			title: '角色姓名',
			hint: '必填，显示在角色卡与聊天中。',
			value: String(draft.concept?.name ?? ''),
			placeholder: '例如：艾琳·夜歌',
			maxLength: 60,
		},
		{
			kind: 'text',
			path: 'concept.pronouns',
			title: '称谓',
			hint: '例如：她/他/其。',
			value: String(draft.concept?.pronouns ?? ''),
			placeholder: '她 / 他 / 其',
			maxLength: 40,
		},
		{
			kind: 'text',
			path: 'concept.identity',
			title: '身份',
			hint: '一句概括角色职业/社会身份的话。',
			value: String(draft.concept?.identity ?? ''),
			placeholder: '例如：流浪的魔导技师',
			maxLength: 120,
		},
		{
			kind: 'text',
			path: 'concept.origin',
			title: '起源',
			hint: '角色从何处来、为何踏上旅途。',
			value: String(draft.concept?.origin ?? ''),
			placeholder: '例如：被逐出工坊的学徒',
			maxLength: 200,
		},
		{
			kind: 'choice',
			path: 'concept.theme',
			title: '主题',
			hint: '从规则书推荐的 10 个主题中快选，或在下方自由输入自定义主题。',
			selected: draft.concept?.theme ? [String(draft.concept.theme)] : [],
			options: RECOMMENDED_THEMES.map((theme) => ({
				id: theme.id,
				label: theme.label,
				detail: theme.detail,
				intent: { actionId: `set-theme:${theme.id}` },
			})),
		},
		{
			kind: 'text',
			path: 'concept.theme',
			title: '主题（自定义）',
			hint: '直接填写主题文本；会覆盖上面的快选。',
			value: String(draft.concept?.theme ?? ''),
			placeholder: '例如：复仇 或 自定义主题',
			maxLength: 60,
		},
	];

	return { blocks };
}

/**
 * Step 2: classes (5-level allocation + collapsible 20 classic archetypes).
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeClassesStep(draft, catalog) {
	const classes = Array.isArray(catalog?.classes) ? catalog.classes : [];
	const selectedMap = draft.classes ?? {};
	const totalAssigned = Object.values(selectedMap).reduce((sum, value) => sum + Math.max(0, toInt(value, 0)), 0);
	const remaining = STARTING_LEVEL - totalAssigned;

	const selectedEntries = Object.keys(selectedMap)
		.map((key) => catalog?.byKey?.get(key))
		.filter(Boolean);
	const benefits = computeFreeBenefits(selectedEntries);

	const archetypeMatch = draft.archetypeId ? resolveArchetype(draft.archetypeId, catalog) : null;
	const selectedClassKeys = new Set(Object.keys(selectedMap).filter((key) => toInt(selectedMap[key], 0) > 0));

	const archetypeOptions = CLASSIC_ARCHETYPES.map((archetype) => {
		const resolved = resolveArchetype(archetype.id, catalog);
		const classSummary = resolved.patch.classes;
		const isActive = archetype.id === draft.archetypeId;
		const hasAllClasses = Object.keys(classSummary).length === archetype.classes.length;
		const option = {
			id: archetype.id,
			label: `${archetype.labelZh}（${archetype.labelEn}）`,
			detail: Object.entries(classSummary)
				.map(([key, level]) => `${catalog?.byKey?.get(key)?.name ?? key} ${level}`)
				.join(' · '),
			intent: { actionId: `apply-archetype:${archetype.id}` },
			...(isActive ? { badge: '当前命中' } : {}),
		};
		if (!hasAllClasses) {
			option.disabled = true;
			option.reason = '当前合集包缺少该搭配的职业，无法套用';
		}
		return option;
	});

	const blocks = [
		{
			kind: 'choice',
			path: 'archetypeId',
			title: '经典职业搭配（20 套）',
			hint: '核心规则书经典搭配：一键填入职业、技能、属性、法术与装备。',
			collapsible: { key: 'classic-archetypes', defaultCollapsed: false },
			queryKey: 'archetypes',
			selected: draft.archetypeId ? [String(draft.archetypeId)] : [],
			options: archetypeOptions,
		},
		{
			kind: 'allocate',
			path: 'classes',
			title: '职业等级分配',
			hint: '起始 5 级需分配给 2–3 个职业，单职业至多 4 级。',
			budget: { label: '已分配职业等级', remaining, total: STARTING_LEVEL },
			items: classes.map((entry) => {
				const value = toInt(selectedMap[entry.key], 0);
				const detailParts = [entry.sourceLabel, classBenefitSummary(entry)].filter(Boolean);
				const atMax = value >= MAX_CLASS_LEVEL;
				const atBudget = remaining <= 0 && value === 0;
				return {
					id: entry.key,
					label: entry.name,
					detail: detailParts.join(' · '),
					value,
					cost: 1,
					max: MAX_CLASS_LEVEL,
					canInc: !atMax && remaining > 0 && (value > 0 || selectedClassKeys.size < MAX_CLASSES),
					canDec: value > 0,
					reason: atMax ? '单职业最多 4 级' : atBudget ? '职业等级预算已用尽' : '',
				};
			}),
		},
	];

	const notes = [];
	if (archetypeMatch?.missing?.length) {
		notes.push(note('warn', `套用经典搭配时缺少以下条目：${archetypeMatch.missing.join('、')}`));
	}
	if (selectedEntries.length > 0) {
		notes.push(note('info', `免费增益：${freeBenefitsSummary(selectedEntries)}`));
	} else {
		notes.push(note('info', '尚未选择职业：从下方职业列表中分配 5 级，或先套用一套经典搭配。'));
	}
	if (benefits.rituals.length) {
		notes.push(note('info', `已获得仪式权限：${benefits.rituals.join('、')}。`));
	}

	return { blocks, notes };
}

/**
 * Step 3: attributes (presets + per-attribute d6..d12).
 * @param {Object} draft
 * @returns {Object}
 */
function describeAttributesStep(draft) {
	const selectedPreset = toText(draft.attributes?.preset);
	const blocks = [
		{
			kind: 'choice',
			path: 'attributes.preset',
			title: '属性阵型',
			hint: '三档官方阵型：点击即按默认骰序填入四项属性。',
			selected: selectedPreset ? [selectedPreset] : [],
			options: ATTRIBUTE_PRESETS.map((preset) => ({
				id: preset.id,
				label: preset.label,
				detail: `DEX d${preset.dice[0]} · INS d${preset.dice[1]} · MIG d${preset.dice[2]} · WLP d${preset.dice[3]}`,
				intent: { actionId: `apply-preset:${preset.id}` },
			})),
		},
	];

	for (const key of ATTRIBUTE_KEYS) {
		const current = toInt(draft.attributes?.[key], 0);
		blocks.push({
			kind: 'choice',
			path: `attributes.${key}`,
			title: ATTRIBUTE_LABELS[key] ?? key,
			hint: '选择基础骰面。',
			selected: current > 0 ? [String(current)] : [],
			options: DIE_SIZES.map((die) => ({
				id: String(die),
				label: `d${die}`,
				detail: `基础骰面 d${die}`,
				intent: { actionId: `set-attr:${key}:${die}` },
			})),
		});
	}

	const notes = [];
	if (!selectedPreset) notes.push(note('warn', '尚未选择属性阵型。'));
	return { blocks, notes };
}

/**
 * Step 4: skills & spells per selected class.
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeSkillsStep(draft, catalog) {
	const skillsByClass = skillsByClassOf(catalog);
	const spellsByClass = spellsByClassOf(catalog);
	const blocks = [];
	const notes = [];
	const selectedClassKeys = Object.entries(draft.classes ?? {})
		.filter(([, level]) => toInt(level, 0) > 0)
		.map(([key]) => key);

	for (const classKey of selectedClassKeys) {
		const classEntry = catalog?.byKey?.get(classKey);
		const classLevel = toInt(draft.classes[classKey], 0);
		const bucket = classEntry ? bucketOfClassEntry(classEntry, catalog) : '';
		const classSkills = bucket ? (skillsByClass.get(bucket) ?? []) : [];
		const skillMap = draft.skills?.[classKey] ?? {};
		const usedSl = Object.values(skillMap).reduce((sum, value) => sum + Math.max(0, toInt(value, 0)), 0);
		const remaining = classLevel - usedSl;

		blocks.push({
			kind: 'allocate',
			path: `skills.${classKey}`,
			title: `${classEntry?.name ?? classKey} · 技能`,
			hint: classEntry ? `${classEntry.sourceLabel}` : '',
			budget: { label: `${classEntry?.name ?? classKey} 剩余技能点`, remaining, total: classLevel },
			items: classSkills.map((skill) => {
				const value = toInt(skillMap[skill.key], 0);
				const max = toInt(skill.system?.level?.max, 10) || 10;
				const atMax = value >= max;
				const isSpellcasting = SPELLCASTING_SKILL_FUIDS.has(normalizeFuid(skill.fuid));
				return {
					id: skill.key,
					label: skill.name,
					detail: [skill.sourceLabel, isSpellcasting ? '施法技能' : ''].filter(Boolean).join(' · '),
					value,
					cost: 1,
					max,
					canInc: !atMax && remaining > 0,
					canDec: value > 0,
					reason: atMax ? '已达技能等级上限' : remaining <= 0 ? '本职业技能点已分配完' : '',
				};
			}),
		});

		// Spellcasting: dynamic spell multi-select for this class.
		const spellcastingSl = Object.entries(skillMap).reduce((max, [skillKey, slRaw]) => {
			const skillEntry = catalog?.byKey?.get(skillKey);
			if (!SPELLCASTING_SKILL_FUIDS.has(normalizeFuid(skillEntry?.fuid))) return max;
			return Math.max(max, toInt(slRaw, 0));
		}, 0);

		if (spellcastingSl > 0) {
			const classFuid = normalizeFuid(classEntry?.fuid);
			const pool = spellsByClass.get(bucket) ?? [];
			const classSpellKeys = new Set(pool.map((spell) => spell.key));
			const selectedSpells = (draft.spells ?? []).filter((key) => classSpellKeys.has(key));
			blocks.push({
				kind: 'choice',
				path: 'spells',
				title: `${classEntry?.name ?? classKey} · 法术`,
				hint: `施法技能等级 ${spellcastingSl}：可为该职业选择至多 ${spellcastingSl} 个法术。`,
				multiple: true,
				max: spellcastingSl,
				queryKey: `spells:${classKey}`,
				selected: selectedSpells,
				options: pool.map((spell) => ({
					id: spell.key,
					label: spell.name,
					detail: spell.sourceLabel,
					badge: spellBelongsToClass(spell, classFuid) ? classEntry?.name : spell.sourceLabel,
				})),
			});
		}
	}

	// Un-grouped custom skills (no matching class bucket).
	const customSkills = skillsByClass.get(CUSTOM_CLASS_BUCKET) ?? [];
	if (customSkills.length > 0) {
		const selectedCustom = [];
		for (const skill of customSkills) {
			for (const map of Object.values(draft.skills ?? {})) {
				if (map && toInt(map[skill.key], 0) > 0) {
					selectedCustom.push(skill.key);
					break;
				}
			}
		}
		blocks.push({
			kind: 'choice',
			path: 'skills.__custom__',
			title: '未归类自定义技能',
			hint: '这些技能未归属任何已选职业，可在此查看；若需分配请先在职业技能中挑选。',
			collapsible: { key: 'custom-skills', defaultCollapsed: true },
			multiple: true,
			selected: selectedCustom,
			options: customSkills.map((skill) => ({
				id: skill.key,
				label: skill.name,
				detail: skill.sourceLabel,
			})),
		});
	}

	if (selectedClassKeys.length === 0) {
		notes.push(note('warn', '请先在「职业」步骤选择职业，再分配技能点。'));
	} else {
		for (const classKey of selectedClassKeys) {
			const classEntry = catalog?.byKey?.get(classKey);
			const classLevel = toInt(draft.classes[classKey], 0);
			const used = Object.values(draft.skills?.[classKey] ?? {}).reduce((sum, value) => sum + Math.max(0, toInt(value, 0)), 0);
			if (used !== classLevel) {
				notes.push(note('warn', `${classEntry?.name ?? classKey}：技能点已用 ${used} / ${classLevel}。`));
			}
		}
	}

	return { blocks, notes };
}

/**
 * Step 5: equipment (500Z budget, weapons/armor/shield, starting roll).
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeEquipmentStep(draft, catalog) {
	const stats = computeDerivedStats(draft, catalog);
	const selectedClasses = stats.selectedClasses ?? [];
	const benefits = stats.benefits ?? computeFreeBenefits(selectedClasses);
	const weapons = Array.isArray(catalog?.weapons) ? catalog.weapons : [];
	const armors = Array.isArray(catalog?.armors) ? catalog.armors : [];
	const shields = Array.isArray(catalog?.shields) ? catalog.shields : [];

	const selectedWeapons = draft.equipment?.weapons ?? [];
	const weaponCounts = new Map();
	for (const key of selectedWeapons) weaponCounts.set(key, (weaponCounts.get(key) ?? 0) + 1);

	const weaponsBlock = {
		kind: 'choice',
		path: 'equipment.weapons',
		title: '武器',
		hint: '可多选；未获得对应武艺权限的职业无法选择相关武器。',
		multiple: true,
		queryKey: 'weapons',
		selected: selectedWeapons,
		options: weapons.map((weapon) => {
			const required = requiredMartialBenefit(weapon);
			const blocked = Boolean(required) && !benefits.martials[required];
			const option = {
				id: weapon.key,
				label: weapon.name,
				detail: `${equipmentCostOf(weapon)}Z`,
				intent: { actionId: `toggle-weapon:${weapon.key}` },
				...(isTwoHanded(weapon) ? { badge: '双手' } : {}),
				...(weaponCounts.has(weapon.key) ? { badge: `已选 ×${weaponCounts.get(weapon.key)}` } : {}),
			};
			if (blocked) {
				option.disabled = true;
				option.reason = '需要武艺近战/远程熟练';
			}
			return option;
		}),
		actions: [{ id: 'clear-weapons', label: '清空武器' }],
	};

	const armorBlock = {
		kind: 'choice',
		path: 'equipment.armor',
		title: '护甲',
		hint: '单选；「无甲」表示不穿戴护甲。',
		selected: [draft.equipment?.armor ?? 'none'],
		options: [
			{ id: 'none', label: '无甲', intent: { actionId: 'set-armor:none' } },
			...armors.map((armor) => {
				const blocked = isMartial(armor) && !benefits.martials.armor;
				const option = {
					id: armor.key,
					label: armor.name,
					detail: `${equipmentCostOf(armor)}Z`,
					intent: { actionId: `set-armor:${armor.key}` },
				};
				if (blocked) {
					option.disabled = true;
					option.reason = '需要武艺护甲熟练';
				}
				return option;
			}),
		],
	};

	const shieldBlock = {
		kind: 'choice',
		path: 'equipment.shield',
		title: '盾牌',
		hint: '单选；「无盾」表示不装备盾牌。',
		selected: [draft.equipment?.shield ?? 'none'],
		options: [
			{ id: 'none', label: '无盾', intent: { actionId: 'set-shield:none' } },
			...shields.map((shield) => {
				const blocked = isMartial(shield) && !benefits.martials.shields;
				const option = {
					id: shield.key,
					label: shield.name,
					detail: `${equipmentCostOf(shield)}Z`,
					intent: { actionId: `set-shield:${shield.key}` },
				};
				if (blocked) {
					option.disabled = true;
					option.reason = '需要武艺盾牌熟练';
				}
				return option;
			}),
		],
	};

	const rollBlock = {
		kind: 'text',
		path: 'startingRoll',
		title: '起始资金（泽尼特）',
		hint: '点击下方按钮掷 2d6×10，或直接手填。',
		value: draft.startingRoll === null || draft.startingRoll === undefined ? '' : String(draft.startingRoll),
		placeholder: '例如：70',
		actions: [{ id: 'roll-starting-zenit', label: '掷初始资金 2d6×10', primary: true }],
	};

	const notes = [];
	notes.push(note('info', `起始资金预算 ${STARTING_BUDGET}Z：已花费 ${stats.spentZenit}Z，剩余 ${Math.max(0, stats.remainingBudget)}Z。`));
	const armorName = stats.selectedEquipment?.armor?.name ?? '无甲';
	const shieldName = stats.selectedEquipment?.shield?.name ?? '无盾';
	const weaponNames = (stats.selectedEquipment?.weapons ?? []).map((weapon) => weapon.name).join('、') || '无';
	notes.push(note('info', `当前装备：武器 ${weaponNames} · 护甲 ${armorName} · 盾牌 ${shieldName}`));
	notes.push(note('info', `DEF ${stats.def} · M.DEF ${stats.mdef} · Init ${stats.init}`));
	if (stats.startingRoll === null || stats.startingRoll === undefined) {
		notes.push(note('warn', '尚未掷初始资金（2d6×10）；这是提醒，不阻止出卡。'));
	}

	return { blocks: [weaponsBlock, armorBlock, shieldBlock, rollBlock], notes };
}

/**
 * Step 6: bonds (optional 0–6) + final review.
 * @param {Object} draft
 * @param {Object} catalog
 * @returns {Object}
 */
function describeBondsStep(draft, catalog) {
	const stats = computeDerivedStats(draft, catalog);
	const bonds = Array.isArray(draft.bonds) ? draft.bonds : [];
	const blocks = [];

	bonds.forEach((bond, index) => {
		blocks.push({
			kind: 'text',
			path: `bonds.${index}.name`,
			title: `羁绊 #${index + 1} · 对象`,
			hint: '羁绊对象的名称。',
			value: String(bond?.name ?? ''),
			placeholder: '例如：师父 或 故乡的妹妹',
			maxLength: 60,
		});
		for (const groupKey of BOND_EMOTION_GROUPS) {
			const group = BOND_EMOTION_LABELS[groupKey];
			const current = toText(bond?.[groupKey]);
			blocks.push({
				kind: 'choice',
				path: `bonds.${index}.${groupKey}`,
				title: `羁绊 #${index + 1} · ${group.title}`,
				hint: '可留空（跳过该情感轴）。',
				selected: current ? [current] : [],
				options: group.options.map((option) => ({
					id: option.value,
					label: option.label,
					intent: { actionId: `set-bond-emotion:${index}:${groupKey}:${option.value}` },
				})),
				actions: [{ id: `set-bond-emotion:${index}:${groupKey}:none`, label: '清除' }],
			});
		}
	});

	blocks.push({
		kind: 'allocate',
		path: 'bonds.__actions__',
		title: '羁绊列表',
		hint: `最多 ${MAX_BONDS} 条；每条羁绊至少选择一种情感。当前 ${bonds.length} / ${MAX_BONDS} 条。`,
		budget: { label: '已填写羁绊', remaining: Math.max(0, MAX_BONDS - bonds.length), total: MAX_BONDS },
		items: [],
		actions: [
			{ id: 'add-bond', label: '添加羁绊', primary: bonds.length < MAX_BONDS, disabled: bonds.length >= MAX_BONDS },
			...bonds.map((_, index) => ({ id: `remove-bond:${index}`, label: `移除羁绊 #${index + 1}` })),
		],
	});

	const notes = [];
	notes.push(note('info', `派生数值：HP ${stats.hpMax} / 危机 ${stats.crisis} · MP ${stats.mpMax} · IP ${stats.ipMax} · DEF ${stats.def} · M.DEF ${stats.mdef} · Init ${stats.init}`));
	notes.push(note('info', `起始资金余额：${Math.max(0, stats.remainingBudget)}Z + 起始资金 ${stats.startingRoll ?? 0}Z = ${stats.totalZenit}Z`));
	if (stats.startingRoll === null || stats.startingRoll === undefined) {
		notes.push(note('warn', '未掷初始资金（2d6×10）——仅为提醒，可直接出卡。'));
	}
	if (bonds.length === 0) {
		notes.push(note('info', '羁绊为可选项：可跳过本条直接开始冒险。'));
	}

	return { blocks, notes };
}

// ---------------------------------------------------------------------------
// describeStep — advance
// ---------------------------------------------------------------------------

/**
 * Advance step 1: choose class (+1 level) and whether to spend 10 XP.
 * @param {Object} draft Normalized advance draft.
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function describeAdvanceClassStep(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const classes = Array.isArray(catalog?.classes) ? catalog.classes : [];
	const lockedNewClass = (actorCtx.nonMasteredCount ?? 0) >= MAX_CLASSES;

	const existingOptions = (actorCtx.classes ?? []).map((cls) => {
		const mastered = cls.level >= CLASS_MAX_LEVEL;
		const option = {
			id: `existing:${cls.id}`,
			label: cls.name,
			detail: `当前 ${cls.level} 级${mastered ? '（已精通）' : ` → ${cls.level + 1} 级`}`,
			intent: { actionId: `adv-class-existing:${cls.id}` },
		};
		if (mastered) {
			option.disabled = true;
			option.reason = '该职业已升至 10 级';
		}
		return option;
	});

	const ownedFuids = new Set((actorCtx.classes ?? []).map((cls) => normalizeFuid(cls.fuid)));
	const newClassOptions = classes
		.filter((entry) => !ownedFuids.has(normalizeFuid(entry.fuid)))
		.map((entry) => {
			const option = {
				id: `new:${entry.key}`,
				label: entry.name,
				detail: entry.sourceLabel,
				intent: { actionId: `adv-class-new:${entry.key}` },
			};
			if (lockedNewClass) {
				option.disabled = true;
				option.reason = `已有 ${MAX_CLASSES} 个未精通职业，需先将其中之一升至 10 级`;
			}
			return option;
		});

	const blocks = [
		{
			kind: 'choice',
			path: 'targetClassId',
			title: '已有职业（+1 级）',
			hint: '选择一个已有未满 10 级的职业提升等级。',
			queryKey: 'advance-existing-classes',
			selected: draft.targetClassId ? [`existing:${draft.targetClassId}`] : [],
			options: existingOptions,
		},
		{
			kind: 'choice',
			path: 'newClassKey',
			title: '新开职业（1 级）',
			hint: lockedNewClass ? '已有 3 个未精通职业，无法再新开职业。' : '从当前合集包中挑选一个尚未拥有的职业。',
			queryKey: 'advance-new-classes',
			selected: draft.newClassKey ? [`new:${draft.newClassKey}`] : [],
			options: newClassOptions,
		},
	];

	if (actorCtx.exp >= EXP_PER_LEVEL) {
		blocks.push({
			kind: 'choice',
			path: 'spendExp',
			title: '经验消耗',
			hint: `当前经验 ${actorCtx.exp}：扣除 10 XP 升级，或取消后自由升级。`,
			selected: [draft.spendExp ? 'true' : 'false'],
			options: [
				{ id: 'true', label: '扣除 10 XP', detail: `${actorCtx.exp} → ${actorCtx.exp - EXP_PER_LEVEL}`, intent: { actionId: 'adv-spend-exp:true' } },
				{ id: 'false', label: '不扣经验（自由升级）', detail: `${actorCtx.exp} → ${actorCtx.exp}`, intent: { actionId: 'adv-spend-exp:false' } },
			],
		});
	}

	const notes = [];
	notes.push(note('info', `${actorCtx.name || '角色'}：当前 Lv.${actorCtx.currentLevel} → Lv.${actorCtx.nextLevel}；已有职业 ${actorCtx.classes.length} 个，未精通 ${actorCtx.nonMasteredCount} 个。`));
	return { blocks, notes };
}

/**
 * Advance step 2: choose skill (+1 SL) and, when spellcasting, a new spell.
 * @param {Object} draft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function describeAdvanceSkillStep(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const target = resolveAdvanceTargetClass(actorCtx, draft, catalog);
	const targetFuid = normalizeFuid(target.effective?.fuid);
	const bucket = targetFuid;
	const skillsByClass = skillsByClassOf(catalog);
	const spellsByClass = spellsByClassOf(catalog);
	const skills = (bucket && skillsByClass.get(bucket)) || [];
	const knownByFuid = new Map((actorCtx.skills ?? []).map((skill) => [skill.fuid, skill]));

	const blocks = [];
	const notes = [];

	if (!target.effective) {
		notes.push(note('warn', '请先在「选职业」步骤选择要升级或新开的职业。'));
		blocks.push({
			kind: 'choice',
			path: 'targetSkillId',
			title: '职业技能',
			hint: '尚未选择目标职业。',
			options: [],
		});
		return { blocks, notes };
	}

	blocks.push({
		kind: 'choice',
		path: 'targetSkillId',
		title: `${target.effective.name} · 技能`,
		hint: '选择 +1 级技能（已有技能标注当前 SL / 上限）。',
		queryKey: `advance-skills:${targetFuid}`,
		selected: draft.targetSkillId
			? [`existing:${draft.targetSkillId}`]
			: draft.newSkillKey
				? [`new:${draft.newSkillKey}`]
				: [],
		options: skills.map((entry) => {
			const existing = knownByFuid.get(normalizeFuid(entry.fuid));
			const max = existing?.max ?? (toInt(entry.system?.level?.max, 10) || 10);
			const currentLevel = existing?.level ?? 0;
			const option = {
				id: existing ? `existing:${existing.id}` : `new:${entry.key}`,
				label: entry.name,
				detail: existing ? `当前 SL ${currentLevel} / ${max} → ${currentLevel + 1}` : `新技能 SL 1 / ${max}`,
				intent: existing
					? { actionId: `adv-skill-existing:${existing.id}` }
					: { actionId: `adv-skill-new:${entry.key}` },
			};
			if (currentLevel >= max) {
				option.disabled = true;
				option.reason = '已达技能等级上限';
			}
			return option;
		}),
	});

	const resolvedSkill = resolveAdvanceSkill(actorCtx, draft, catalog);
	const chosenFuid = normalizeFuid(resolvedSkill.skill?.fuid ?? resolvedSkill.entry?.fuid ?? '');
	if (chosenFuid && SPELLCASTING_SKILL_FUIDS.has(chosenFuid)) {
		const knownFuidSet = new Set((actorCtx.spells ?? []).map((spell) => spell.fuid));
		const spells = spellsByClass.get(bucket) ?? [];
		const options = spells
			.filter((spell) => !knownFuidSet.has(normalizeFuid(spell.fuid)))
			.map((spell) => ({
				id: spell.key,
				label: spell.name,
				detail: spell.sourceLabel,
				intent: { actionId: `adv-spell:${spell.key}` },
			}));
		blocks.push({
			kind: 'choice',
			path: 'newSpellKey',
			title: `${target.effective.name} · 新法术`,
			hint: '施法技能可额外学习 1 个法术（已掌握的法术已排除）。',
			queryKey: `advance-spells:${targetFuid}`,
			selected: draft.newSpellKey ? [draft.newSpellKey] : [],
			options,
		});
	}

	return { blocks, notes };
}

/**
 * Advance step 3: milestone (heroic skill at class 10 / attribute upgrade at Lv.20 & Lv.40).
 * @param {Object} draft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function describeAdvanceMilestoneStep(draft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const target = resolveAdvanceTargetClass(actorCtx, draft, catalog);
	const blocks = [];
	const notes = [];

	if (target.nextClassLevel >= CLASS_MAX_LEVEL) {
		const heroics = Array.isArray(catalog?.heroics) ? catalog.heroics : [];
		blocks.push({
			kind: 'choice',
			path: 'heroicSkillKey',
			title: `${target.effective?.name ?? '目标职业'} · 英雄技能（职业升至 10 级）`,
			hint: '职业升至 10 级时必须选择 1 项英雄技能。',
			queryKey: 'heroic',
			selected: draft.heroicSkillKey ? [draft.heroicSkillKey] : [],
			options: heroics.map((entry) => ({
				id: entry.key,
				label: entry.name,
				detail: [entry.sourceLabel, readStringField(entry.system?.summary) || ''].filter(Boolean).join(' · '),
				intent: { actionId: `adv-heroic:${entry.key}` },
			})),
		});
	}

	if (actorCtx.nextLevel === 20 || actorCtx.nextLevel === 40) {
		blocks.push({
			kind: 'choice',
			path: 'attributeKey',
			title: `里程碑：基础属性升阶（Lv.${actorCtx.nextLevel}）`,
			hint: '到达 20/40 级时选择 1 项基础属性升一阶骰面（d6→d8→d10→d12）。',
			queryKey: 'advance-attribute',
			selected: draft.attributeKey ? [draft.attributeKey] : [],
			options: ATTRIBUTE_KEYS.map((key) => {
				const currentDie = toInt(actorCtx.attributes?.[key], 0);
				const higher = DIE_SIZES.find((die) => die > currentDie) ?? null;
				const option = {
					id: key,
					label: ATTRIBUTE_LABELS[key] ?? key,
					detail: higher ? `d${currentDie} → d${higher}` : `当前 d${currentDie}（已达上限）`,
					intent: { actionId: `adv-attr:${key}` },
				};
				if (!higher) {
					option.disabled = true;
					option.reason = '已达 d12 上限';
				}
				return option;
			}),
		});
	}

	return { blocks, notes };
}

// ---------------------------------------------------------------------------
// describeStep entry point
// ---------------------------------------------------------------------------

/**
 * Describe the blocks and notes for one wizard step.
 *
 * @param {string} stepId
 * @param {Object} rawDraft
 * @param {"create"|"advance"} mode
 * @param {Object | null} actor
 * @param {Object} catalog
 * @returns {{ blocks: Object[], notes?: Array<{ tone: "info"|"warn", text: string }> }}
 */
export function describeStep(stepId, rawDraft, mode, actor, catalog) {
	if (mode === 'advance' && actor) {
		const draft = normalizeAdvanceDraft(rawDraft, actor);
		switch (stepId) {
			case 'advance-class':
				return describeAdvanceClassStep(draft, actor, catalog);
			case 'advance-skill':
				return describeAdvanceSkillStep(draft, actor, catalog);
			case 'advance-milestone':
				return describeAdvanceMilestoneStep(draft, actor, catalog);
			default:
				return { blocks: [] };
		}
	}

	const draft = normalizeCreateDraft(rawDraft);
	switch (stepId) {
		case 'concept':
			return describeConceptStep(draft);
		case 'classes':
			return describeClassesStep(draft, catalog);
		case 'attributes':
			return describeAttributesStep(draft, catalog);
		case 'skills':
			return describeSkillsStep(draft, catalog);
		case 'equipment':
			return describeEquipmentStep(draft, catalog);
		case 'bonds':
			return describeBondsStep(draft, catalog);
		default:
			return { blocks: [] };
	}
}

// ---------------------------------------------------------------------------
// performAction
// ---------------------------------------------------------------------------

/**
 * Parse an action id into `{ name, args }`.
 *
 * `argCount` says how many parameter segments the action carries. Any remaining text
 * (including further `:` separators) is re-joined into the last argument so catalog keys
 * such as `system:pack:id` survive intact. One-argument actions (`apply-archetype:<id>`,
 * `set-attr:<key>:<die>` ...) therefore use the whole remainder as their single argument.
 *
 * @param {string} actionId
 * @param {number} [argCount]
 * @returns {{ name: string, args: string[] }}
 */
function parseActionId(actionId, argCount = 1) {
	const raw = toText(actionId);
	const separator = raw.indexOf(':');
	if (separator < 0) return { name: raw, args: [] };
	const name = raw.slice(0, separator);
	const remainder = raw.slice(separator + 1);
	const total = Math.max(1, toInt(argCount, 1));
	if (total === 1) return { name, args: [remainder] };

	const parts = remainder.split(':');
	if (parts.length <= total) return { name, args: parts };
	return {
		name,
		args: [...parts.slice(0, total - 1), parts.slice(total - 1).join(':')],
	};
}

/**
 * Apply a create-mode action and return a dot-path patch object.
 * The host merges patches via `deepMergePatch`; arrays are replaced wholesale.
 *
 * @param {string} actionId
 * @param {Object} rawDraft
 * @param {Object} ctx Wizard step context (`ctx.dice.roll`).
 * @param {Object} catalog
 * @returns {Promise<Record<string, unknown>>}
 */
async function performCreateAction(actionId, rawDraft, ctx, catalog) {
	const draft = normalizeCreateDraft(rawDraft);
	const rawName = toText(actionId).split(':')[0];
	// `set-attr` (key + die) and `set-bond-emotion` (index + group + value) are the only
	// multi-argument actions; everything else takes a single catalog key / index (which may
	// itself contain `:` separators).
	const { name, args } = rawName === 'set-attr'
		? parseActionId(actionId, 3)
		: rawName === 'set-bond-emotion'
			? parseActionId(actionId, 4)
			: parseActionId(actionId, 1);

	switch (name) {
		case 'apply-archetype': {
			const archetypeId = args[0] ?? '';
			const resolved = resolveArchetype(archetypeId, catalog);
			if (!resolved.archetype) return {};
			const patch = resolved.patch;
			return {
				archetypeId: patch.archetypeId,
				classes: cloneDeep(patch.classes),
				attributes: cloneDeep(patch.attributes),
				skills: cloneDeep(patch.skills),
				spells: [...patch.spells],
				equipment: cloneDeep(patch.equipment),
			};
		}

		case 'apply-preset': {
			const preset = ATTRIBUTE_PRESETS.find((entry) => entry.id === normalizeFuid(args[0]));
			if (!preset) return {};
			return {
				attributes: {
					preset: preset.id,
					dex: preset.dice[0],
					ins: preset.dice[1],
					mig: preset.dice[2],
					wlp: preset.dice[3],
				},
			};
		}

		case 'set-attr': {
			const key = normalizeFuid(args[0]);
			const die = toInt(args[1], 0);
			if (!ATTRIBUTE_KEYS.includes(key) || !DIE_SIZES.includes(die)) return {};
			return { attributes: { [key]: die } };
		}

		case 'set-theme': {
			const themeId = toText(args[0]);
			const theme = RECOMMENDED_THEMES.find((entry) => entry.id === themeId);
			return { concept: { theme: theme?.label ?? themeId } };
		}

		case 'toggle-weapon': {
			const key = toText(args[0]);
			if (!key) return {};
			const weapons = [...(draft.equipment?.weapons ?? [])];
			const index = weapons.indexOf(key);
			if (index >= 0) weapons.splice(index, 1);
			else weapons.push(key);
			return { 'equipment.weapons': weapons };
		}

		case 'add-weapon': {
			const key = toText(args[0]);
			if (!key) return {};
			const weapons = [...(draft.equipment?.weapons ?? []), key];
			return { 'equipment.weapons': weapons };
		}

		case 'clear-weapons':
			return { 'equipment.weapons': [] };

		case 'set-armor': {
			const value = toText(args[0]);
			return { 'equipment.armor': value && value !== 'none' ? value : null };
		}

		case 'set-shield': {
			const value = toText(args[0]);
			return { 'equipment.shield': value && value !== 'none' ? value : null };
		}

		case 'roll-starting-zenit': {
			const roll = await ctx?.dice?.roll?.('2d6');
			const total = toInt(roll?.total, 0);
			if (!Number.isFinite(total) || total <= 0) return {};
			return { startingRoll: total * 10 };
		}

		case 'add-bond': {
			const bonds = cloneDeep(draft.bonds ?? []);
			if (bonds.length >= MAX_BONDS) return {};
			bonds.push({ name: '', admInf: '', loyMis: '', affHat: '', bonus: null });
			return { bonds };
		}

		case 'remove-bond': {
			const index = toInt(args[0], -1);
			const bonds = cloneDeep(draft.bonds ?? []);
			if (index < 0 || index >= bonds.length) return {};
			bonds.splice(index, 1);
			return { bonds };
		}

		case 'set-bond-emotion': {
			const index = toInt(args[0], -1);
			const group = toText(args[1]);
			const value = normalizeFuid(args[2]);
			if (!BOND_EMOTION_GROUPS.includes(group)) return {};
			const bonds = cloneDeep(draft.bonds ?? []);
			if (index < 0 || index >= bonds.length) return {};
			if (value === 'none' || value === '') {
				bonds[index][group] = '';
			} else if (BOND_EMOTION_VALUES[group].includes(value)) {
				bonds[index][group] = value;
			} else {
				return {};
			}
			return { bonds };
		}

		default:
			return {};
	}
}

/**
 * Apply an advance-mode action and return a dot-path patch object.
 *
 * @param {string} actionId
 * @param {Object} rawDraft
 * @param {Object | null} actor
 * @param {Object} catalog
 * @returns {Record<string, unknown>}
 */
function performAdvanceAction(actionId, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const { name, args } = parseActionId(actionId, 1);

	switch (name) {
		case 'adv-class-existing': {
			const classId = toText(args[0]);
			const existing = (actorCtx.classes ?? []).find((cls) => cls.id === classId);
			if (!existing || existing.level >= CLASS_MAX_LEVEL) return {};
			return { targetClassId: existing.id, newClassKey: '' };
		}

		case 'adv-class-new': {
			const key = toText(args[0]);
			if (!key) return {};
			if ((actorCtx.nonMasteredCount ?? 0) >= MAX_CLASSES) return {};
			return { newClassKey: key, targetClassId: '' };
		}

		case 'adv-spend-exp': {
			const value = normalizeFuid(args[0]);
			if (value !== 'true' && value !== 'false') return {};
			return { spendExp: value === 'true' };
		}

		case 'adv-skill-existing': {
			const id = toText(args[0]);
			const existing = (actorCtx.skills ?? []).find((skill) => skill.id === id);
			if (!existing || existing.level >= existing.max) return {};
			return { skillMode: 'existing', targetSkillId: existing.id, newSkillKey: '' };
		}

		case 'adv-skill-new': {
			const key = toText(args[0]);
			if (!key) return {};
			return { skillMode: 'new', newSkillKey: key, targetSkillId: '' };
		}

		case 'adv-spell': {
			const key = toText(args[0]);
			if (!key) return {};
			return { newSpellKey: key };
		}

		case 'adv-heroic': {
			const key = toText(args[0]);
			if (!key) return {};
			return { heroicSkillKey: key };
		}

		case 'adv-attr': {
			const key = normalizeFuid(args[0]);
			if (!ATTRIBUTE_KEYS.includes(key)) return {};
			return { attributeKey: key };
		}

		default:
			return {};
	}
}

/**
 * Handle a wizard action from a block intent / action button.
 *
 * @param {string} actionId
 * @param {Object} rawDraft
 * @param {"create"|"advance"} mode
 * @param {string} stepId
 * @param {Object} ctx Wizard step context.
 * @param {Object} catalog
 * @returns {Promise<Record<string, unknown>>} dot-path patch
 */
export async function performAction(actionId, rawDraft, mode, stepId, ctx, catalog) {
	if (mode === 'advance' && ctx?.actor) {
		return performAdvanceAction(actionId, ctx.actor, catalog);
	}
	return performCreateAction(actionId, rawDraft, ctx, catalog);
}

// ---------------------------------------------------------------------------
// buildPreviewDoc
// ---------------------------------------------------------------------------

/**
 * Build the frozen preview document consumed by the card slot adapter.
 *
 * @param {Object} rawDraft
 * @param {"create"|"advance"} mode
 * @param {Object | null} actor
 * @param {Object} catalog
 * @returns {Object}
 */
export function buildPreviewDoc(rawDraft, mode, actor, catalog) {
	if (mode === 'advance' && actor) {
		return buildAdvancePreviewDoc(rawDraft, actor, catalog);
	}
	return buildCreatePreviewDoc(rawDraft, catalog);
}

/**
 * @param {Object} rawDraft
 * @param {Object} catalog
 * @returns {Object}
 */
function buildCreatePreviewDoc(rawDraft, catalog) {
	const draft = normalizeCreateDraft(rawDraft);
	const stats = computeDerivedStats(draft, catalog);

	const classes = [];
	const skills = [];
	const spellcastingKeys = new Set();

	for (const classKey of Object.keys(draft.classes ?? {})) {
		const classEntry = catalog?.byKey?.get(classKey);
		if (!classEntry) continue;
		classes.push({
			name: classEntry.name,
			level: toInt(draft.classes[classKey], 0),
			sourceLabel: classEntry.sourceLabel ?? '',
		});
		for (const [skillKey, slRaw] of Object.entries(draft.skills?.[classKey] ?? {})) {
			const skillEntry = catalog?.byKey?.get(skillKey);
			if (!skillEntry) continue;
			skills.push({ name: skillEntry.name, level: toInt(slRaw, 0), className: classEntry.name });
			spellcastingKeys.add(skillKey);
		}
	}

	const spells = [];
	for (const spellKey of draft.spells ?? []) {
		const spellEntry = catalog?.byKey?.get(spellKey);
		if (!spellEntry) continue;
		const ownerClass = catalog?.classes?.find((cls) => normalizeFuid(cls.fuid) === normalizeFuid(spellEntry.classValue));
		spells.push({ name: spellEntry.name, className: ownerClass?.name ?? '' });
	}

	const equipment = [];
	const pushEquipment = (entry, type) => {
		if (!entry) return;
		equipment.push({ name: entry.name, type, cost: equipmentCostOf(entry) });
	};
	for (const weapon of stats.selectedEquipment?.weapons ?? []) pushEquipment(weapon, 'weapon');
	pushEquipment(stats.selectedEquipment?.armor, 'armor');
	pushEquipment(stats.selectedEquipment?.shield, 'shield');

	const bonds = (draft.bonds ?? []).map((bond) => {
		const emotions = [bond?.admInf, bond?.loyMis, bond?.affHat].filter((value) => toText(value));
		return { name: toText(bond?.name), emotions };
	});

	return {
		kind: 'projectfu-wizard-preview',
		mode: 'create',
		concept: {
			name: draft.concept.name,
			pronouns: draft.concept.pronouns,
			identity: draft.concept.identity,
			theme: draft.concept.theme,
			origin: draft.concept.origin,
		},
		level: stats.level,
		attributes: {
			dex: toInt(draft.attributes.dex, 0),
			ins: toInt(draft.attributes.ins, 0),
			mig: toInt(draft.attributes.mig, 0),
			wlp: toInt(draft.attributes.wlp, 0),
		},
		stats: {
			hpMax: stats.hpMax,
			crisis: stats.crisis,
			mpMax: stats.mpMax,
			ipMax: stats.ipMax,
			def: stats.def,
			mdef: stats.mdef,
			init: stats.init,
			spentZenit: stats.spentZenit,
			remainingBudget: stats.remainingBudget,
			startingRoll: stats.startingRoll,
			totalZenit: stats.totalZenit,
		},
		benefits: stats.benefits,
		classes,
		skills,
		spells,
		equipment,
		bonds,
	};
}

/**
 * @param {Object} rawDraft
 * @param {Object} actor
 * @param {Object} catalog
 * @returns {Object}
 */
function buildAdvancePreviewDoc(rawDraft, actor, catalog) {
	const actorCtx = extractActorAdvanceContext(actor);
	const draft = normalizeAdvanceDraft(rawDraft, actor);
	const target = resolveAdvanceTargetClass(actorCtx, draft, catalog);
	const spendExp = Boolean(draft.spendExp) && actorCtx.exp >= EXP_PER_LEVEL;

	const readResource = (key, fallback) => {
		const value = actor?.system?.resources?.[key]?.value;
		const num = Number(value);
		return Number.isFinite(num) ? Math.trunc(num) : fallback;
	};
	const hpBefore = readResource('hp', actorCtx.hpMax);
	const mpBefore = readResource('mp', actorCtx.mpMax);
	const expBefore = actorCtx.exp;

	// Incoming class benefits for HP/MP delta: only a newly opened class applies them.
	const classBenefits = computeFreeBenefits(target.newClassEntry ? [target.newClassEntry] : []);
	const classHpBenefit = classBenefits.hp;
	const classMpBenefit = classBenefits.mp;

	const hpAfter = hpBefore + 1 + classHpBenefit;
	const mpAfter = mpBefore + 1 + classMpBenefit;
	const expAfter = spendExp ? expBefore - EXP_PER_LEVEL : expBefore;

	let targetClass = null;
	if (target.existingClass) {
		targetClass = {
			name: target.existingClass.name,
			fromLevel: target.existingClass.level,
			toLevel: target.existingClass.level + 1,
			mastered: target.existingClass.level + 1 >= CLASS_MAX_LEVEL,
			isNew: false,
		};
	} else if (target.newClassEntry) {
		targetClass = {
			name: target.newClassEntry.name,
			fromLevel: 0,
			toLevel: 1,
			mastered: false,
			isNew: true,
		};
	}

	const resolvedSkill = resolveAdvanceSkill(actorCtx, draft, catalog);
	let targetSkill = null;
	if (resolvedSkill.mode === 'existing' && resolvedSkill.skill) {
		targetSkill = {
			name: resolvedSkill.skill.name,
			fromLevel: resolvedSkill.skill.level,
			toLevel: resolvedSkill.skill.level + 1,
			isNew: false,
		};
	} else if (resolvedSkill.mode === 'new') {
		const entryName = resolvedSkill.entry?.name ?? draft.newSkillKey;
		if (entryName) targetSkill = { name: entryName, fromLevel: 0, toLevel: 1, isNew: true };
	}

	let newSpell = null;
	if (draft.newSpellKey) {
		const spellEntry = resolveEntry(catalog, draft.newSpellKey, 'spells');
		const name = spellEntry?.name ?? draft.newSpellKey;
		if (name) newSpell = { name };
	}

	let heroicSkill = null;
	if (draft.heroicSkillKey) {
		const heroicEntry = resolveEntry(catalog, draft.heroicSkillKey, 'heroics');
		heroicSkill = {
			name: heroicEntry?.name ?? draft.heroicSkillKey,
			sourceLabel: heroicEntry?.sourceLabel ?? '',
		};
	}

	let attributeUpgrade = null;
	if ((actorCtx.nextLevel === 20 || actorCtx.nextLevel === 40) && draft.attributeKey) {
		const key = normalizeFuid(draft.attributeKey);
		if (ATTRIBUTE_KEYS.includes(key)) {
			const fromDie = toInt(actorCtx.attributes?.[key], 0);
			const toDie = DIE_SIZES.find((die) => die > fromDie) ?? fromDie;
			attributeUpgrade = {
				key,
				label: ATTRIBUTE_LABELS[key] ?? key,
				fromDie,
				toDie,
			};
		}
	}

	return {
		kind: 'projectfu-wizard-preview',
		mode: 'advance',
		actorName: actorCtx.name,
		fromLevel: actorCtx.currentLevel,
		toLevel: actorCtx.nextLevel,
		hpBefore,
		hpAfter,
		mpBefore,
		mpAfter,
		expBefore,
		expAfter,
		spendExp,
		targetClass,
		targetSkill,
		newSpell,
		heroicSkill,
		attributeUpgrade,
	};
}
