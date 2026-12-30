#!/usr/bin/env node
// Deterministic TPL 1.0 compliant pack exporter & Foundry core icon sanitizer for ProjectFU.
//
// Usage:
//   node tools/build-arcane-packs.mjs --out <dir> [--include-review] [--source <repo-dir>]
//
// Design guarantees:
//   - Read-only against src/packs/ (never mutates upstream JSON files).
//   - Zero translation: official English names and descriptions are preserved verbatim.
//   - Default mode exports only Class A (TPL 1.0 Section 3 compliant) packs & entries.
//   - --include-review additionally exports Class B items (for internal review only).
//   - Deterministically replaces every Foundry proprietary `icons/...` reference
//     (root img, nested items[].img, effects[].img, results[].img, token texture.src,
//     and inline HTML <img src="icons/...">) with real, verified files under
//     `systems/projectfu/styles/static/...`.
//   - Emits `packs-json/`, `packs-index/`, `packs-folders/`, and `manifest.json`.
//   - Self-verifies 0 `icons/` residuals, 0 broken `systems/projectfu/styles/static/...`
//     references, 0 CJK characters in official entries, and valid JSON/IDs.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SOURCE = resolve(HERE, "..");

const args = process.argv.slice(2);
let outDir = null;
let sourceDir = DEFAULT_SOURCE;
let includeReview = false;
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === "--out") outDir = args[++i] ?? null;
  else if (a === "--source") sourceDir = args[++i] ?? sourceDir;
  else if (a === "--include-review") includeReview = true;
  else if (a === "--help" || a === "-h") {
    console.log("Usage: node tools/build-arcane-packs.mjs --out <dir> [--include-review] [--source <projectfu-dir>]");
    process.exit(0);
  } else {
    console.error(`Unknown argument: ${a}`);
    process.exit(2);
  }
}
if (!outDir) {
  console.error("Error: --out <dir> is required");
  process.exit(2);
}

sourceDir = resolve(sourceDir);
outDir = resolve(outDir);

const SYSTEM_JSON_PATH = join(sourceDir, "system.json");
const SRC_PACKS_DIR = join(sourceDir, "src", "packs");
const STATIC_DIR = join(sourceDir, "styles", "static");

if (!existsSync(SYSTEM_JSON_PATH)) throw new Error(`Missing system.json at ${SYSTEM_JSON_PATH}`);
if (!existsSync(SRC_PACKS_DIR)) throw new Error(`Missing src/packs at ${SRC_PACKS_DIR}`);
if (!existsSync(STATIC_DIR)) throw new Error(`Missing styles/static at ${STATIC_DIR}`);

// ---------------------------------------------------------------------------
// 1. TPL 1.0 Classification Policy
// ---------------------------------------------------------------------------
// Class A: Explicitly aligned with TPL 1.0 §3 (i)-(vii) + system-level ActiveEffects.
// Class B: Deferred pending legal/human sign-off (excluded unless --include-review).
const CLASS_A_PACKS = new Set([
  "basic-equipment",
  "classes",
  "consumables",
  "heroic-skills",
  "rare-equipment",
  "rollable-tables",
  "game-master",
  "skills",
  "technospheres",
  "vehicle-modules",
  "actor-active-effects",
  "equipment-active-effects",
  "game-master-active-effects",
  "heroic-skill-active-effects",
  "skill-spell-active-effects",
]);

const CLASS_B_PACKS = new Set([
  "handouts",
  "npcs",
]);

// Partial entry-level deferrals within Class A packs.
// Per owner sign-off (2026-12-29):
//   - Player class spells (38 in `skills`) and heroic-granted spells (3 in `heroic-skills`)
//     are released under TPL 1.0 §3(iv)/(v) in original English (zero translation).
//   - In `rollable-tables`, only the 5 non-Legacy class-mechanic tables are released;
//     Legacy duplicates and aggregate Random Hoplospheres are excluded.
const EXCLUDED_ROLLABLE_TABLES = new Set([
  "Alchemy: Effect [Legacy]",
  "Random Hoplospheres",
]);
const PARTIAL_DEFERRAL_RULES = {
  "rollable-tables": (doc) => {
    const name = String(doc?.name ?? "");
    if (name.includes("[Legacy]") || EXCLUDED_ROLLABLE_TABLES.has(name)) {
      return `Excluded rollable table: ${name}`;
    }
    return null;
  },
};

// ---------------------------------------------------------------------------
// 2. Index all real static files on disk for 100% link verification
// ---------------------------------------------------------------------------
const staticFileSet = new Set();
function collectStatic(dir, relPrefix) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = join(dir, e.name);
    const rel = `${relPrefix}/${e.name}`;
    if (e.isDirectory()) collectStatic(abs, rel);
    else if (e.isFile()) staticFileSet.add(`systems/projectfu/${rel}`);
  }
}
collectStatic(STATIC_DIR, "styles/static");

function mustExist(path) {
  if (!staticFileSet.has(path)) {
    throw new Error(`Icon mapper referenced non-existent static file: ${path}`);
  }
  return path;
}

// ---------------------------------------------------------------------------
// 3. Deterministic Foundry `icons/...` -> `systems/projectfu/styles/static/...` mapper
// ---------------------------------------------------------------------------
const P = (rel) => mustExist(`systems/projectfu/styles/static/${rel}`);

const EXACT_ICON_MAP = {
  // Core Foundry SVG fallbacks
  "icons/svg/d20-black.svg": P("icons/checks/roll_base.png"),
  "icons/svg/d20.svg": P("icons/checks/roll_base.png"),
  "icons/svg/item-bag.svg": P("icons/actions/action_equipment.png"),
  "icons/svg/mystery-man.svg": P("icons/humanoid.svg"),
  "icons/svg/aura.svg": P("statuses/Aura.webp"),
  "icons/svg/shield.svg": P("icons/actions/action_guard.png"),
  "icons/svg/sword.svg": P("icons/actions/action_attack.png"),
  "icons/svg/potion.svg": P("compendium/consumables/elixir.png"),
  "icons/svg/book.svg": P("compendium/weapons/tome.png"),
  "icons/svg/dice-target.svg": P("icons/checks/roll_target.png"),

  // Exact high-frequency ProjectFU pack icon references
  "icons/consumables/potions/flask-corked-red-glow.webp": P("compendium/consumables/remedy.png"),
  "icons/consumables/potions/flask-corked-blue-glow.webp": P("compendium/consumables/tonic.png"),
  "icons/consumables/potions/flask-corked-purple-glow.webp": P("compendium/consumables/elixir.png"),
  "icons/commodities/tech/cog-copper.webp": P("compendium/weapon-modules/esoteric-module.png"),
  "icons/commodities/currency/coin-yingyang.webp": P("compendium/classes/ace-card/magic_cards.png"),
  "icons/commodities/currency/coin-engraved-sun-smile-copper.webp": P("icons/resources/zenit.png"),
  "icons/commodities/materials/feather-blue-glowing.webp": P("statuses/Flying.webp"),
  "icons/commodities/treasure/totem-wood-face-brown.webp": P("icons/beast.svg"),
  "icons/commodities/tech/metal-blue.webp": P("compendium/weapon-modules/rifle-module.png"),
  "icons/commodities/tech/fan-ventilator-copper.webp": P("statuses/Flying.webp"),
  "icons/commodities/tech/tube-chamber-lightning.webp": P("affinities/icons/bolt.png"),
  "icons/commodities/tech/bulb.webp": P("affinities/icons/earth.png"),
  "icons/commodities/tech/transmission.webp": P("compendium/weapon-modules/cannon-module.png"),
  "icons/commodities/tech/detonator-radio.webp": P("compendium/weapon-modules/machine-gun-module.png"),
  "icons/commodities/tech/detonator-timer.webp": P("statuses/Slow.webp"),
  "icons/commodities/tech/metal-jaws.webp": P("compendium/weapon-modules/claw-module.png"),
  "icons/commodities/tech/sensor-brown.webp": P("icons/checks/check_open.png"),
  "icons/commodities/tech/dial-meter-gauge-blue.webp": P("statuses/Accelerated.webp"),
  "icons/commodities/treasure/stone-cracked-lightning-blue.webp": P("affinities/icons/bolt.png"),
  "icons/commodities/wood/furniture-stool-brown.webp": P("icons/actions/action_objective.png"),
  "icons/equipment/chest/breastplate-banded-steel.webp": P("compendium/armor/brigadine.png"),
  "icons/equipment/chest/breastplate-banded-steel-grey.webp": P("compendium/armor/steel-plate.png"),
  "icons/equipment/chest/breastplate-layered-leather-green.webp": P("compendium/armor/combat-tunic.png"),
  "icons/equipment/chest/breastplate-layered-steel-green.webp": P("compendium/armor/bronze-plate.png"),
  "icons/equipment/shield/heater-steel-sword-yellow-black.webp": P("compendium/armor/bronze-shield.png"),
  "icons/equipment/shield/heater-crystal-blue.webp": P("compendium/armor/runic-shield.png"),
  "icons/environment/creatures/golem-stone-purple.webp": P("icons/construct.svg"),
  "icons/magic/death/skull-poison-green.webp": P("statuses/Poisoned.webp"),
  "icons/magic/death/undead-ghost-scream-teal.webp": P("icons/undead.svg"),
  "icons/magic/death/mouth-bite-fangs-vampire.webp": P("affinities/icons/dark.png"),
  "icons/magic/control/fear-fright-monster-grin-red-orange.webp": P("statuses/Shaken.webp"),
  // Only referenced by Symbol of Metamorphosis (skills + effects), never by heroic skills such as Spider's Web.
  "icons/magic/control/encase-creature-spider-hold.webp": P("statuses/Slow.webp"),
  "icons/magic/defensive/shield-barrier-glowing-triangle-teal.webp": P("statuses/Barrier.webp"),
  "icons/magic/symbols/rune-sigil-red-orange.webp": P("compendium/weapon-modules/arcane-module.png"),
  "icons/magic/symbols/triangle-glowing-green.webp": P("statuses/Aura.webp"),
  "icons/magic/symbols/mask-metal-silver-white.webp": P("statuses/Blank.webp"),
  "icons/magic/symbols/runes-carved-stone-red.webp": P("compendium/weapon-modules/esoteric-module.png"),
  "icons/magic/time/clock-stopwatch-white-blue.webp": P("statuses/Accelerated.webp"),
  "icons/magic/time/hourglass-tilted-gray.webp": P("statuses/Slow.webp"),
  "icons/magic/fire/dagger-rune-enchant-flame-strong-red.webp": P("affinities/icons/fire.png"),
  "icons/magic/fire/flame-burning-eye.webp": P("affinities/icons/fire.png"),
  "icons/magic/water/wave-water-rolling-blue.webp": P("affinities/icons/water.png"),
  "icons/magic/unholy/hand-fire-skeleton-pink.webp": P("affinities/icons/dark.png"),
  "icons/magic/unholy/silhouette-light-fire-blue.webp": P("affinities/icons/light.png"),
  "icons/magic/nature/elemental-plant-humanoid.webp": P("icons/plant.svg"),
  "icons/magic/perception/eye-ringed-green.webp": P("icons/checks/check_open.png"),
  "icons/creatures/reptiles/chameleon-camouflage-green-brown.webp": P("icons/beast.svg"),
  "icons/creatures/abilities/cougar-pounce-stalk-black.webp": P("icons/beast.svg"),
  "icons/creatures/mammals/elk-moose-marked-green.webp": P("icons/beast.svg"),
  "icons/creatures/abilities/dragon-fire-breath-orange.webp": P("affinities/icons/fire.png"),
  "icons/creatures/abilities/dragon-ice-breath-blue.webp": P("affinities/icons/ice.png"),
  "icons/creatures/claws/claw-talons-yellow-red.webp": P("compendium/weapon-modules/claw-module.png"),
  "icons/creatures/birds/corvid-call-sound-glowing.webp": P("affinities/icons/air.png"),
  "icons/creatures/magical/humanoid-silhouette-dashing-blue.webp": P("statuses/Accelerated.webp"),
  "icons/skills/melee/spear-tips-quintuple-orange.webp": P("icons/weapons/spear.png"),
  "icons/skills/melee/sword-twirl-orange.webp": P("icons/weapons/sword.png"),
  "icons/skills/melee/shield-block-gray-yellow.webp": P("icons/actions/action_guard.png"),
  "icons/skills/melee/weapons-crossed-swords-purple.webp": P("icons/checks/check_opposed.png"),
  "icons/skills/melee/strike-blade-knife-green-purple.webp": P("icons/weapons/dagger.png"),
  "icons/skills/melee/strikes-sword-scimitar.webp": P("compendium/weapon-modules/blade-module.png"),
  "icons/skills/melee/swords-parry-block-blue.webp": P("icons/actions/action_guard.png"),
  "icons/weapons/swords/sword-broad-serrated-blue.webp": P("compendium/weapon-modules/sword-module.png"),
  "icons/tools/scribal/magnifying-glass.webp": P("icons/checks/check_open.png"),
  "icons/sundries/misc/pet-collar-red.webp": P("icons/beast.svg"),
  "icons/sundries/books/book-open-brown.webp": P("compendium/weapons/tome.png"),
};

// Ordered keyword rules applied to lowercased `${iconPath} ${docName}` when no exact match exists.
const KEYWORD_ICON_RULES = [
  [/fire|flame|blaze|burn|magma|volcano|inferno|ember|ignis|flare/, P("affinities/icons/fire.png")],
  [/ice|frost|freeze|glac|snow|arctic|blizzard|chill/, P("affinities/icons/ice.png")],
  [/bolt|lightning|thunder|storm|electric|shock|spark|fulgur/, P("affinities/icons/bolt.png")],
  [/air|wind|gale|gust|cyclone|tornado|wing|feather|ventus|vortex|aerial/, P("affinities/icons/air.png")],
  [/earth|stone|rock|boulder|terra|quake|mountain|crystal|gem/, P("affinities/icons/earth.png")],
  [/water|wave|ocean|aqua|rain|tide|sea|bubble/, P("affinities/icons/water.png")],
  [/poison|venom|toxic|acid|plague|sick|bio/, P("statuses/Poisoned.webp")],
  [/dark|shadow|umbra|void|abyss|unholy|necrotic|curse|doom|death|skull|undead|ghost/, P("affinities/icons/dark.png")],
  [/light|holy|radiant|sun|angel|lux|dawn|halo|hope|divine|star|comet/, P("affinities/icons/light.png")],
  [/sleep|slumber|torpor|dream/, P("statuses/Sleep.webp")],
  [/enrag|rage|fury|anger|frenzy|provok/, P("statuses/Enraged.webp")],
  [/shaken|fear|fright|terror|panic|horror/, P("statuses/Shaken.webp")],
  [/daz|confus|stun|dizzy|halluc/, P("statuses/Dazed.webp")],
  [/weak|drain|wither|exhaust|debuff/, P("statuses/Weak.webp")],
  [/accel|haste|quicken|speed|swift|dash|turbo|stopwatch/, P("statuses/Accelerated.webp")],
  [/barrier|ward|reflect|mirror|shell|protect|aegis/, P("statuses/Barrier.webp")],
  [/guard|block|parry|defen|shield|plating|armor|breastplate/, P("icons/actions/action_guard.png")],
  [/aura|bless|sanct|halo|glow/, P("statuses/Aura.webp")],
  [/heal|regen|cure|mend|restore|mercy|cleanse|revive|heart|life/, P("statuses/Regen.webp")],
  [/potion|flask|vial|elixir|tonic|remedy|alchemy|bottle/, P("compendium/consumables/elixir.png")],
  [/food|meal|cook|bread|meat|fruit|herb|leaf|plant|flower|floral|seed|delicacy/, P("icons/plant.svg")],
  [/book|tome|scroll|page|journal|rune|glyph|sigil|symbol|paper|quill/, P("compendium/weapons/tome.png")],
  [/sword|blade|slash|katana|rapier|scimitar|claymore|greatsword/, P("icons/weapons/sword.png")],
  [/dagger|knife|shiv|fang/, P("icons/weapons/dagger.png")],
  [/spear|lance|halberd|pike|trident|polearm/, P("icons/weapons/spear.png")],
  [/axe|hatchet|cleaver/, P("compendium/weapons/broadaxe.png")],
  [/hammer|mace|maul|club|flail|whip/, P("icons/weapons/flail.png")],
  [/bow|arrow|crossbow|arch/, P("icons/weapons/bow.png")],
  [/gun|pistol|rifle|cannon|bullet|shot|ammo|firearm/, P("icons/weapons/firearm.png")],
  [/claw|talon|bite|beast|wolf|bear|lion|tiger|cougar|snake|spider|bat|dragon|bird|animal|mammal|reptile/, P("icons/beast.svg")],
  [/golem|construct|mech|robot|cog|gear|tech|engine|steel|metal|iron/, P("icons/construct.svg")],
  [/demon|devil|fiend|imp/, P("icons/demon.svg")],
  [/eye|vision|percep|lens|glass|sensor|detect|search|inspect|divin|scout/, P("icons/checks/check_open.png")],
  [/coin|gold|gem|jewel|ring|crown|treasure|zenit|money/, P("icons/resources/zenit.png")],
  [/clock|time|timer/, P("icons/checks/roll_modifier.png")],
  [/music|song|horn|drum|bell|harp|lute|sound|chant|voice/, P("icons/actions/action_skill.png")],
  [/spell|magic|arcane|mana|ether|mystic|wizard|orb|wand|staff/, P("icons/actions/action_spell.png")],
  [/dice|d20|roll|gamble|card/, P("icons/checks/roll_base.png")],
  [/attack|strike|hit|slash|pierce|thrust|punch|kick|melee/, P("icons/actions/action_attack.png")],
  // Keep Slow below resource, weapon, class, and magic rules; avoid matching `.webp` ("web"), "hold", "bind", etc.
  [/\bslow\b|hourglass|sloth|snail/, P("statuses/Slow.webp")],
];

// Exact document-name icon overrides for core and high-frequency heroic skills and class skills.
// Checked (for `heroic-skills` and `skills` packs only, when replacing `icons/...` paths) before
// EXACT_ICON_MAP and KEYWORD_ICON_RULES, keyed by lowercased `docName.trim()`.
const DOC_NAME_ICON_OVERRIDES = {
  "extra hp": P("icons/resources/hp.png"),
  "extra mp": P("icons/resources/mp.png"),
  "extra ip": P("icons/resources/ip.png"),
  "extra spells": P("icons/actions/action_spell.png"),
  "ambidextrous": P("icons/checks/check_opposed.png"),
  "deep pockets": P("icons/resources/ip.png"),
  "disarming rhetoric": P("compendium/classes/orator/orator.png"),
  "chimeric mastery": P("compendium/classes/chimerist/chimerist.png"),
  "chimeric soul": P("compendium/classes/chimerist/chimerist.png"),
  "heroic companion": P("compendium/classes/wayfarer/wayfarer.png"),
  "perfect aim": P("icons/weapons/bow.png"),
  "pillage": P("compendium/classes/rogue/rogue.png"),
  "powerful shot": P("icons/weapons/bow.png"),
  "powerful spell": P("icons/actions/action_spell.png"),
  "powerful strike": P("icons/actions/action_attack.png"),
  "repetition": P("compendium/classes/orator/orator.png"),
  "upgrade": P("compendium/classes/tinkerer/tinkerer.png"),
  "vanish": P("compendium/classes/rogue/rogue.png"),
  "comet": P("affinities/icons/light.png"),
  "hope": P("affinities/icons/light.png"),
  "volcano": P("affinities/icons/fire.png"),
  "monkey grip": P("icons/weapons/heavy.png"),
  "tempest strike": P("icons/weapons/sword.png"),
  "bastion": P("icons/actions/action_guard.png"),
  "unbreakable": P("icons/actions/action_guard.png"),
  "magitech override": P("compendium/classes/tinkerer/gadget/magitech.png"),
  "double arrow": P("icons/weapons/bow.png"),
  "bullet time": P("icons/weapons/firearm.png"),
  "blade adept": P("icons/weapons/sword.png"),
  "triple slash": P("icons/weapons/sword.png"),
  "duel master": P("icons/checks/check_opposed.png"),
  "hoplite": P("icons/weapons/spear.png"),
  "magic guard": P("icons/actions/action_guard.png"),
  "quick scan": P("icons/checks/check_open.png"),
  "power chord": P("compendium/classes/chanter/chanter.png"),
  "theme song": P("compendium/classes/chanter/chanter.png"),
  "all you can eat": P("compendium/classes/gourmet/gourmet.png"),
  "specialty of the house": P("compendium/classes/gourmet/gourmet.png"),
  "skillful dosage": P("compendium/classes/tinkerer/gadget/alchemy.png"),
  "grand summoning": P("compendium/classes/arcanist/arcanist.png"),
  "steel witch": P("compendium/classes/pilot/pilot.png"),
  "greater chloromancy": P("compendium/classes/floralist/floralist.png"),
  "greater theriomorphosis": P("compendium/classes/mutant/mutant.png"),
  "greater ecdysis": P("compendium/classes/mutant/mutant.png"),
  "paso doble": P("compendium/classes/dancer/dancer.png"),
  "cheer up!": P("compendium/classes/orator/orator.png"),
  "bimagus": P("icons/actions/action_spell.png"),
  "bend magic": P("icons/actions/action_spell.png"),
  "fitcast": P("icons/actions/action_spell.png"),
  "pulverizing strike": P("icons/actions/action_attack.png"),
  "pulverizing strike (variant)": P("icons/actions/action_attack.png"),
  "hit the nerve": P("icons/weapons/dagger.png"),
  "silent hunter": P("compendium/classes/rogue/rogue.png"),
  "decoy bait": P("compendium/classes/wayfarer/wayfarer.png"),
  "side by side": P("compendium/classes/wayfarer/wayfarer.png"),
  "it lives!": P("compendium/classes/necromancer/necromancer.png"),
  // Remaining heroic skills that previously hit Slow.webp (or non-pixel .svg) via loose keyword matches
  "auramancer's refraction": P("icons/actions/action_guard.png"),
  "clean slate": P("compendium/classes/symbolist/symbolist.png"),
  "dynamic synchronization": P("compendium/classes/pilot/pilot.png"),
  "make it or break it": P("icons/checks/roll_high.png"),
  "mimeoclepsis": P("compendium/classes/chimerist/chimerist.png"),
  "nebulization": P("compendium/classes/tinkerer/gadget/alchemy.png"),
  "spider's web": P("icons/weapons/flail.png"),
  "swirling swarm": P("icons/weapons/thrown.png"),
};

function fallbackIconForContext(packName, docType) {
  if (packName === "vehicle-modules") return P("compendium/weapon-modules/esoteric-module.png");
  if (packName === "consumables") return P("compendium/consumables/elixir.png");
  if (packName === "basic-equipment" || packName === "rare-equipment") return P("icons/actions/action_equipment.png");
  if (packName === "game-master") return docType === "spell" ? P("icons/actions/action_spell.png") : P("icons/actions/action_objective.png");
  if (packName === "heroic-skills") return P("icons/resources/levelup.png");
  if (packName === "skills") return docType === "spell" ? P("icons/actions/action_spell.png") : P("icons/actions/action_skill.png");
  if (packName === "npcs") return P("icons/humanoid.svg");
  if (packName === "rollable-tables") return P("icons/checks/roll_base.png");
  if (packName === "handouts") return P("compendium/weapons/tome.png");
  if (packName.endsWith("-active-effects")) return P("statuses/Magic.webp");
  return P("icons/actions/action_skill.png");
}

const iconStats = {
  totalDiscovered: 0,
  totalReplaced: 0,
  overrideMatches: 0,
  exactMatches: 0,
  keywordMatches: 0,
  fallbackMatches: 0,
  htmlReplaced: 0,
  uniqueSourceIcons: new Set(),
  mappingTable: {},
};

function mapIcon(srcPath, { packName, docType, docName, isHtml = false }) {
  iconStats.totalDiscovered += 1;
  iconStats.uniqueSourceIcons.add(srcPath);
  if (isHtml) iconStats.htmlReplaced += 1;

  const docKey = typeof docName === "string" ? docName.trim().toLowerCase() : "";
  const overrideTarget = (packName === "heroic-skills" || packName === "skills")
    ? DOC_NAME_ICON_OVERRIDES[docKey]
    : null;

  let target = overrideTarget ?? null;
  let method = "override";
  if (!target) {
    target = EXACT_ICON_MAP[srcPath] ?? null;
    method = "exact";
  }
  if (!target) {
    const haystack = `${srcPath} ${docName ?? ""}`.toLowerCase();
    for (const [re, candidate] of KEYWORD_ICON_RULES) {
      if (re.test(haystack)) {
        target = candidate;
        method = "keyword";
        break;
      }
    }
  }
  if (!target) {
    target = fallbackIconForContext(packName, docType);
    method = "fallback";
  }

  mustExist(target);
  iconStats.totalReplaced += 1;
  if (method === "override") iconStats.overrideMatches += 1;
  else if (method === "exact") iconStats.exactMatches += 1;
  else if (method === "keyword") iconStats.keywordMatches += 1;
  else iconStats.fallbackMatches += 1;

  if (!iconStats.mappingTable[srcPath]) {
    iconStats.mappingTable[srcPath] = { target, method };
  }
  return target;
}

const HTML_ICON_SRC_RE = /(<img\b[^>]*?\bsrc=["'])(icons\/[^"']+)(["'])/gi;

function sanitizeValue(val, ctx) {
  if (typeof val === "string") {
    if (val.startsWith("icons/")) {
      return mapIcon(val, ctx);
    }
    if (val.includes("icons/")) {
      return val.replace(HTML_ICON_SRC_RE, (_full, pre, src, post) => `${pre}${mapIcon(src, { ...ctx, isHtml: true })}${post}`);
    }
    return val;
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeValue(item, ctx));
  }
  if (val && typeof val === "object") {
    const out = {};
    const nextCtx = (val.name && typeof val.name === "string")
      ? { ...ctx, docName: val.name, docType: typeof val.type === "string" ? val.type : ctx.docType }
      : ctx;
    for (const [k, v] of Object.entries(val)) {
      out[k] = sanitizeValue(v, nextCtx);
    }
    return out;
  }
  return val;
}

// ---------------------------------------------------------------------------
// 4. Deterministic pack loading, filtering, folder pruning, and index building
// ---------------------------------------------------------------------------
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function walkJsonFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmpStr(a.name, b.name))) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkJsonFiles(p));
    else if (e.isFile() && e.name.endsWith(".json")) out.push(p);
  }
  return out;
}

const isFolderDoc = (doc) => doc && typeof doc === "object" && doc.sorting !== undefined && doc.system === undefined;

const INDEX_SYSTEM_KEYS = [
  "fuid",
  "source",
  "cost",
  "class",
  "level",
  "duration",
  "rollInfo",
  "damage",
  "damageType",
  "category",
  "type",
  "def",
  "mdef",
  "ipCost",
  "species",
  "rank",
  "role",
];

function pickProjectFuSystem(doc) {
  const s = doc.system;
  if (!s || typeof s !== "object") return {};
  const out = {};
  for (const k of INDEX_SYSTEM_KEYS) {
    if (s[k] !== undefined) out[k] = s[k];
  }
  // Preserve system.data.type for CompendiumIndex.patchEntryData
  if (s.data && typeof s.data === "object" && s.data.type !== undefined) {
    out.data = { type: s.data.type };
  }
  return Object.keys(out).length ? { system: out } : {};
}

function buildIndexEntries(docs, packType) {
  const embeddedRefs = new Set();
  for (const d of docs) {
    for (const field of ["items", "pages", "results", "effects"]) {
      const list = d[field];
      if (!Array.isArray(list)) continue;
      for (const r of list) {
        if (typeof r === "string") embeddedRefs.add(r);
        else if (r && typeof r === "object" && r._id) embeddedRefs.add(String(r._id));
      }
    }
  }
  const top = docs.filter((d) => {
    if (isFolderDoc(d)) return false;
    if (embeddedRefs.has(String(d._id ?? ""))) return false;
    // ActiveEffect packs store top-level type:"base" docs intentionally!
    if (packType !== "ActiveEffect" && d.type === "base" && Array.isArray(d.changes) && d.disabled !== undefined) {
      return false;
    }
    return true;
  });
  return top
    .map((d) => ({
      _id: d._id,
      name: d.name,
      ...(d.type !== undefined ? { type: d.type } : {}),
      img: d.img ?? null,
      folder: d.folder ?? null,
      sort: d.sort ?? 0,
      ...pickProjectFuSystem(d),
    }))
    .sort((a, b) => cmpStr(a.name ?? "", b.name ?? "") || cmpStr(a._id, b._id));
}

function buildFolderRows(docs) {
  return docs
    .filter(isFolderDoc)
    .map((f) => ({
      _id: f._id,
      name: f.name,
      folder: f.folder ?? null,
      sort: f.sort ?? 0,
      sorting: f.sorting ?? null,
      color: f.color ?? null,
    }))
    .sort((a, b) => cmpStr(String(a.folder ?? ""), String(b.folder ?? "")) || a.sort - b.sort || cmpStr(String(a.name ?? ""), String(b.name ?? "")));
}

function pruneEmptyFolders(folders, docs) {
  const folderById = new Map(folders.map((f) => [f._id, f]));
  const keep = new Set();
  for (const d of docs) {
    let cur = d.folder;
    while (cur && folderById.has(cur) && !keep.has(cur)) {
      keep.add(cur);
      cur = folderById.get(cur).folder;
    }
  }
  return folders.filter((f) => keep.has(f._id));
}

// ---------------------------------------------------------------------------
// 5. Execute export
// ---------------------------------------------------------------------------
const systemDoc = JSON.parse(readFileSync(SYSTEM_JSON_PATH, "utf8"));
const declaredPacks = Array.isArray(systemDoc.packs) ? systemDoc.packs : [];

rmSync(outDir, { recursive: true, force: true });
const outJsonDir = join(outDir, "packs-json");
const outIndexDir = join(outDir, "packs-index");
const outFoldersDir = join(outDir, "packs-folders");
mkdirSync(outJsonDir, { recursive: true });
mkdirSync(outIndexDir, { recursive: true });
mkdirSync(outFoldersDir, { recursive: true });

const exportedPacks = [];
const exportedPackMeta = [];
const deferredPacks = [];
const deferredEntries = [];

for (const packMeta of declaredPacks) {
  const packName = packMeta.name;
  const srcDir = join(SRC_PACKS_DIR, packName);
  if (!existsSync(srcDir)) {
    throw new Error(`Declared pack directory missing: ${srcDir}`);
  }

  if (!CLASS_A_PACKS.has(packName) && !CLASS_B_PACKS.has(packName)) {
    throw new Error(`Unclassified pack "${packName}" — add it explicitly to CLASS_A_PACKS or CLASS_B_PACKS`);
  }

  const files = walkJsonFiles(srcDir);
  const rawDocs = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
  const folders = rawDocs.filter(isFolderDoc);
  const nonFolders = rawDocs.filter((d) => !isFolderDoc(d));

  if (CLASS_B_PACKS.has(packName) && !includeReview) {
    deferredPacks.push({
      name: packName,
      label: packMeta.label,
      type: packMeta.type,
      docs: nonFolders.length,
      folders: folders.length,
      reason: packName === "handouts"
        ? "TPL 1.0 §1/§3 review: verbatim long rulebook chapters + monks-enhanced-journal references"
        : packName === "npcs"
          ? "TPL 1.0 §3 review: example NPC actors with no Core Rulebook citation"
          : "TPL 1.0 §3 review: rollable tables mixing class mechanics, legacy duplicate, and hoplosphere table",
    });
    continue;
  }

  const partialRule = PARTIAL_DEFERRAL_RULES[packName] ?? null;
  const keptDocs = [];
  for (const doc of nonFolders) {
    const reason = (!includeReview && partialRule) ? partialRule(doc) : null;
    if (reason) {
      deferredEntries.push({
        pack: packName,
        _id: doc._id,
        name: doc.name,
        type: doc.type,
        fuid: doc.system?.fuid ?? null,
        source: doc.system?.source ?? null,
        reason,
      });
    } else {
      keptDocs.push(doc);
    }
  }

  const keptFolders = pruneEmptyFolders(folders, keptDocs);
  const sanitizedDocs = [...keptFolders, ...keptDocs]
    .map((doc) => sanitizeValue(doc, { packName, docType: doc.type ?? packMeta.type, docName: doc.name ?? "" }))
    .sort((a, b) => (isFolderDoc(a) === isFolderDoc(b) ? cmpStr(a._id, b._id) : isFolderDoc(a) ? -1 : 1));

  const indexEntries = buildIndexEntries(sanitizedDocs, packMeta.type);
  const folderRows = buildFolderRows(sanitizedDocs);

  const jsonBytes = Buffer.from(`${JSON.stringify(sanitizedDocs, null, 2)}\n`, "utf8");
  const indexBytes = Buffer.from(`${JSON.stringify(indexEntries)}\n`, "utf8");
  const foldersBytes = Buffer.from(`${JSON.stringify(folderRows)}\n`, "utf8");

  writeFileSync(join(outJsonDir, `${packName}.json`), jsonBytes);
  writeFileSync(join(outIndexDir, `${packName}.json`), indexBytes);
  writeFileSync(join(outFoldersDir, `${packName}.json`), foldersBytes);

  exportedPackMeta.push(packMeta);
  exportedPacks.push({
    name: packName,
    label: packMeta.label,
    type: packMeta.type,
    class: CLASS_A_PACKS.has(packName) ? "A" : "B",
    sourceDocs: nonFolders.length,
    sourceFolders: folders.length,
    exportedDocs: keptDocs.length,
    exportedFolders: keptFolders.length,
    indexEntries: indexEntries.length,
    deferredInPack: nonFolders.length - keptDocs.length,
    sha256: {
      json: createHash("sha256").update(jsonBytes).digest("hex"),
      index: createHash("sha256").update(indexBytes).digest("hex"),
      folders: createHash("sha256").update(foldersBytes).digest("hex"),
    },
  });
}

const exportedPackNames = new Set(exportedPackMeta.map((p) => p.name));
const exportedPackFolders = (Array.isArray(systemDoc.packFolders) ? systemDoc.packFolders : [])
  .map((folder) => ({
    ...folder,
    packs: (folder.packs ?? []).filter((name) => exportedPackNames.has(name)),
  }))
  .filter((folder) => folder.packs.length > 0);

// ---------------------------------------------------------------------------
// 6. Strict Self-Verification Gate
// ---------------------------------------------------------------------------
const DOC_ID_RE = /^[A-Za-z0-9]{16}$/;
const CJK_RE = /[\u4e00-\u9fff]/;
const verifyErrors = [];
let checkedStaticRefs = 0;

function verifyValue(val, label, path) {
  if (typeof val === "string") {
    if (val.startsWith("icons/")) {
      verifyErrors.push(`${label} ${path}: residual Foundry icon "${val}"`);
    }
    for (const m of val.matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["']/gi)) {
      const src = m[1];
      if (src.startsWith("icons/")) {
        verifyErrors.push(`${label} ${path}: residual HTML Foundry icon "${src}"`);
      } else if (src.startsWith("systems/projectfu/styles/static/")) {
        checkedStaticRefs += 1;
        if (!staticFileSet.has(src)) verifyErrors.push(`${label} ${path}: broken HTML static path "${src}"`);
      }
    }
    if (val.startsWith("systems/projectfu/styles/static/")) {
      checkedStaticRefs += 1;
      if (!staticFileSet.has(val)) verifyErrors.push(`${label} ${path}: broken static path "${val}"`);
    }
    if (CJK_RE.test(val)) {
      verifyErrors.push(`${label} ${path}: unexpected CJK text "${val.slice(0, 40)}"`);
    }
  } else if (Array.isArray(val)) {
    val.forEach((v, i) => verifyValue(v, label, `${path}[${i}]`));
  } else if (val && typeof val === "object") {
    for (const [k, v] of Object.entries(val)) {
      verifyValue(v, label, path ? `${path}.${k}` : k);
    }
  }
}

for (const p of exportedPacks) {
  const jParsed = JSON.parse(readFileSync(join(outJsonDir, `${p.name}.json`), "utf8"));
  const iParsed = JSON.parse(readFileSync(join(outIndexDir, `${p.name}.json`), "utf8"));
  const fParsed = JSON.parse(readFileSync(join(outFoldersDir, `${p.name}.json`), "utf8"));

  verifyValue(jParsed, `packs-json/${p.name}`, "$");
  verifyValue(iParsed, `packs-index/${p.name}`, "$");
  verifyValue(fParsed, `packs-folders/${p.name}`, "$");

  for (const row of iParsed) {
    if (typeof row._id !== "string" || !DOC_ID_RE.test(row._id)) {
      verifyErrors.push(`packs-index/${p.name}: invalid _id "${row._id}"`);
    }
  }
}

const manifest = {
  schemaVersion: 1,
  system: "projectfu",
  license: "Fabula Ultima Third-Party Tabletop License 1.0",
  mode: includeReview ? "include-review" : "compliant-default",
  packs: exportedPackMeta,
  packFolders: exportedPackFolders,
  exportedPacks,
  deferredPacks,
  deferredEntries,
  iconSanitization: {
    totalDiscovered: iconStats.totalDiscovered,
    totalReplaced: iconStats.totalReplaced,
    residualFoundryIcons: verifyErrors.filter((e) => e.includes("residual")).length,
    brokenStaticPaths: verifyErrors.filter((e) => e.includes("broken")).length,
    checkedStaticRefs,
    uniqueSourceIcons: iconStats.uniqueSourceIcons.size,
    overrideMatches: iconStats.overrideMatches,
    exactMatches: iconStats.exactMatches,
    keywordMatches: iconStats.keywordMatches,
    fallbackMatches: iconStats.fallbackMatches,
    htmlReplaced: iconStats.htmlReplaced,
  },
  verification: {
    ok: verifyErrors.length === 0,
    errorCount: verifyErrors.length,
    errors: verifyErrors.slice(0, 50),
  },
};

writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
writeFileSync(
  join(outDir, "icon-mapping-report.json"),
  `${JSON.stringify(Object.fromEntries(Object.entries(iconStats.mappingTable).sort((a, b) => cmpStr(a[0], b[0]))), null, 2)}\n`,
  "utf8",
);

console.log(`=== ProjectFU Arcane Packs Export (${manifest.mode}) ===`);
console.log(`  Output:            ${outDir}`);
console.log(`  Exported packs:    ${exportedPacks.length} (${exportedPacks.reduce((s, p) => s + p.exportedDocs, 0)} docs, ${exportedPacks.reduce((s, p) => s + p.exportedFolders, 0)} folders, ${exportedPacks.reduce((s, p) => s + p.indexEntries, 0)} index entries)`);
console.log(`  Deferred packs:    ${deferredPacks.length} (${deferredPacks.reduce((s, p) => s + p.docs, 0)} docs)`);
console.log(`  Deferred entries:  ${deferredEntries.length}`);
console.log(`  Icons discovered:  ${iconStats.totalDiscovered} (${iconStats.uniqueSourceIcons.size} unique)`);
console.log(`  Icons replaced:    ${iconStats.totalReplaced} (override=${iconStats.overrideMatches}, exact=${iconStats.exactMatches}, keyword=${iconStats.keywordMatches}, fallback=${iconStats.fallbackMatches}, html=${iconStats.htmlReplaced})`);
console.log(`  Static refs check: ${checkedStaticRefs} verified, ${manifest.iconSanitization.brokenStaticPaths} broken`);
console.log(`  Icons residual:    ${manifest.iconSanitization.residualFoundryIcons}`);

if (verifyErrors.length > 0) {
  console.error(`\nFAILED verification (${verifyErrors.length} errors):`);
  for (const err of verifyErrors.slice(0, 20)) console.error(`  - ${err}`);
  process.exit(1);
}
console.log("✔ Verification passed: 0 residual icons/, 0 broken static paths, 0 CJK leaks, all IDs & JSON valid.");
