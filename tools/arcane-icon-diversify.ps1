#Requires -Version 5.1
<#
.SYNOPSIS
  ProjectFU icon diversification script (Option A: 100% human-authored open-licensed pixel art, ZERO AI).
  Sources:
    - Shikashi's Fantasy Icons Pack v2 (CC BY 4.0, 32x32 tiles)
    - 7Soul1's RPG Graphics — 496 Icons (CC0 1.0, 16x16 PNGs)
    - Kyrise's Free 16x16 RPG Icon Pack v1.3 (CC BY 4.0, 32x32 PNGs)

  Populates crisp 64x64 transparent nearest-neighbor PNGs for:
    A. 28 Classes (28 unique, 0 overlap with archetypes)
    B. 20 Classic Archetypes -> styles/static/compendium/archetypes/<id>.png (20 unique)
    C. 31 Basic Equipment (31/31 unique)
    D. Per-class Skills, Caster Spells, Arcanum, Magiseeds, Therioforms, and Gadgets (0 intra-group duplicates)
#>
param(
  [string]$ShikashiSheet = "C:\Users\yangqi\.gemini\antigravity\brain\fff8744f-192d-4c2d-8d19-b5da29a011d6\scratch\shikashi\Shikashi's Fantasy Icons Pack v2\#1 - Transparent Icons.png",
  [string]$Soul7Dir = "C:\Users\yangqi\.gemini\antigravity\brain\fff8744f-192d-4c2d-8d19-b5da29a011d6\scratch\7soul1\extracted",
  [string]$KyriseDir = "C:\Users\yangqi\.gemini\antigravity\brain\fff8744f-192d-4c2d-8d19-b5da29a011d6\scratch\kyrise\Kyrise's 16x16 RPG Icon Pack - V1.3\icons\32x32",
  [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $ShikashiSheet)) { throw "Missing Shikashi sheet: $ShikashiSheet" }
if (-not (Test-Path $Soul7Dir)) { throw "Missing 7Soul1 dir: $Soul7Dir" }
if (-not (Test-Path $KyriseDir)) { throw "Missing Kyrise dir: $KyriseDir" }

$staticRoot = Join-Path $RepoRoot "styles\static"
$sheetImg = [System.Drawing.Image]::FromFile($ShikashiSheet)
$sheetCols = [int]($sheetImg.Width / 32)
$sheetRows = [int]($sheetImg.Height / 32)

function Ensure-ParentDir([string]$path) {
  $dir = [System.IO.Path]::GetDirectoryName($path)
  if ($dir -and -not (Test-Path $dir)) {
    [void](New-Item -ItemType Directory -Path $dir -Force)
  }
}

function Save-Tile64([string]$dstPath, [int]$col, [int]$row) {
  if ($col -lt 0 -or $col -ge $sheetCols -or $row -lt 0 -or $row -ge $sheetRows) {
    throw "Shikashi tile out of range ($col,$row) for $dstPath (sheet ${sheetCols}x${sheetRows})"
  }
  Ensure-ParentDir $dstPath
  $bmp = New-Object System.Drawing.Bitmap(64, 64)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
  $g.Clear([System.Drawing.Color]::Transparent)
  $srcRect = New-Object System.Drawing.Rectangle(($col * 32), ($row * 32), 32, 32)
  $dstRect = New-Object System.Drawing.Rectangle(0, 0, 64, 64)
  $g.DrawImage($sheetImg, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $bmp.Save($dstPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Save-Png64([string]$dstPath, [string]$srcFile) {
  if (-not (Test-Path $srcFile)) {
    throw "Missing source icon: $srcFile (target: $dstPath)"
  }
  Ensure-ParentDir $dstPath
  $srcImg = [System.Drawing.Image]::FromFile($srcFile)
  $bmp = New-Object System.Drawing.Bitmap(64, 64)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
  $g.Clear([System.Drawing.Color]::Transparent)
  $srcRect = New-Object System.Drawing.Rectangle(0, 0, $srcImg.Width, $srcImg.Height)
  $dstRect = New-Object System.Drawing.Rectangle(0, 0, 64, 64)
  $g.DrawImage($srcImg, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $srcImg.Dispose()
  $bmp.Save($dstPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Apply-Spec([string]$relDst, [string]$spec) {
  $dst = Join-Path $staticRoot ($relDst -replace '/', '\')
  if ($spec -match '^s:(\d+),(\d+)$') {
    Save-Tile64 $dst ([int]$Matches[1]) ([int]$Matches[2])
  } elseif ($spec -match '^7:(.+)$') {
    Save-Png64 $dst (Join-Path $Soul7Dir $Matches[1])
  } elseif ($spec -match '^k:(.+)$') {
    Save-Png64 $dst (Join-Path $KyriseDir $Matches[1])
  } else {
    throw "Invalid icon spec '$spec' for $relDst"
  }
}

$count = 0

function Apply-Map([hashtable]$map) {
  foreach ($kv in $map.GetEnumerator()) {
    Apply-Spec $kv.Key $kv.Value
    $script:count++
  }
}

# ===========================================================================
# A. 28 CLASSES (28 unique, zero overlap with 20 archetypes)
# ===========================================================================
$classes = @{
  "compendium/classes/ace-card/ace_cards.png"         = "s:14,13"       # playing card
  "compendium/classes/arcanist/arcanist.png"          = "7:C_Hat02.png" # wizard hat w/ star
  "compendium/classes/chanter/chanter.png"            = "s:3,11"        # lyre
  "compendium/classes/chimerist/chimerist.png"        = "7:I_BatWing.png"
  "compendium/classes/commander/commander.png"        = "7:Ac_Medal01.png"
  "compendium/classes/dancer/dancer.png"              = "7:A_Shoes05.png"
  "compendium/classes/darkblade/darkblade.png"        = "s:0,3"         # bleed blade
  "compendium/classes/elementalist/elementalist.png"  = "s:9,3"         # fire ring
  "compendium/classes/entropist/entropist.png"        = "s:15,10"       # hourglass
  "compendium/classes/esper/esper.png"                = "s:14,3"        # psychic waves
  "compendium/classes/floralist/floralist.png"        = "s:5,12"        # blooming potted plant
  "compendium/classes/fury/fury.png"                  = "s:11,5"        # battle axe
  "compendium/classes/gourmet/gourmet.png"            = "s:8,19"        # cauldron on fire
  "compendium/classes/guardian/guardian.png"          = "s:2,6"         # checkered shield
  "compendium/classes/invoker/invoker.png"            = "s:15,3"        # sunrays
  "compendium/classes/loremaster/loremaster.png"      = "s:8,13"        # open book
  "compendium/classes/merchant/merchant.png"          = "s:11,12"       # large gold coin stack
  "compendium/classes/mutant/mutant.png"              = "s:9,17"        # monster claw
  "compendium/classes/necromancer/necromancer.png"    = "s:0,0"         # skull
  "compendium/classes/orator/orator.png"              = "s:1,4"         # round speech bubbles
  "compendium/classes/pilot/pilot.png"                = "7:Ac_Medal02.png" # gear emblem
  "compendium/classes/rogue/rogue.png"                = "s:6,5"         # dagger
  "compendium/classes/sharpshooter/sharpshooter.png"  = "s:4,6"         # crossbow
  "compendium/classes/spiritist/spiritist.png"        = "7:S_Holy08.png"
  "compendium/classes/symbolist/symbolist.png"        = "s:0,11"        # runestone
  "compendium/classes/tinkerer/tinkerer.png"          = "s:4,4"         # anvil
  "compendium/classes/wayfarer/wayfarer.png"          = "s:12,13"       # old map
  "compendium/classes/weaponmaster/weaponmaster.png"  = "s:9,5"         # dual swords
}

# ===========================================================================
# B. 20 CLASSIC ARCHETYPES (20 unique, zero overlap with 28 classes)
# ===========================================================================
$archetypes = @{
  "compendium/archetypes/alchemist.png"         = "s:10,9"           # rare green potion
  "compendium/archetypes/dark-knight.png"       = "k:helmet_02e.png" # dark horned helm
  "compendium/archetypes/gambler.png"           = "s:13,13"          # dice
  "compendium/archetypes/gunslinger.png"        = "7:W_Gun001.png"   # revolver
  "compendium/archetypes/healer.png"            = "s:5,3"            # healing cross
  "compendium/archetypes/magitech-engineer.png" = "s:1,18"           # blue magisphere orb
  "compendium/archetypes/monster-mage.png"      = "7:I_Eye.png"      # monster eye
  "compendium/archetypes/ninja.png"             = "7:W_Throw003.png" # shuriken
  "compendium/archetypes/pirate.png"            = "s:5,5"            # saber
  "compendium/archetypes/pugilist.png"          = "s:15,5"           # fist
  "compendium/archetypes/ranger.png"            = "s:3,6"            # bow
  "compendium/archetypes/red-mage.png"          = "k:hat_01e.png"    # red mage pointed hat
  "compendium/archetypes/sage.png"              = "s:7,4"            # spellbook
  "compendium/archetypes/samurai.png"           = "s:3,5"            # katana
  "compendium/archetypes/soldier.png"           = "s:7,3"            # sword + shield
  "compendium/archetypes/spellblade.png"        = "s:2,5"            # enchanted sword
  "compendium/archetypes/summoner.png"          = "7:I_Crystal01.png" # summoning crystal cluster
  "compendium/archetypes/thief.png"             = "s:8,4"            # steal
  "compendium/archetypes/troubadour.png"        = "s:4,11"           # violin
  "compendium/archetypes/valkyrie.png"          = "k:helmet_02d.png" # winged gold helm
}

# ===========================================================================
# C. 31 BASIC EQUIPMENT (31/31 unique)
# ===========================================================================
$basicEquipment = @{
  # Armor & Shields (9)
  "compendium/armor/brigadine.png"           = "s:6,7"             # leather armor
  "compendium/armor/bronze-plate.png"        = "s:4,7"             # iron armor
  "compendium/armor/steel-plate.png"         = "s:7,7"             # layered plate armor
  "compendium/armor/runic-plate.png"         = "k:armor_01c.png"   # blue/gold runic armor
  "compendium/armor/combat-tunic.png"        = "s:8,7"             # blue tunic
  "compendium/armor/travel-garb.png"         = "s:9,7"             # green tunic
  "compendium/armor/silk-shirt.png"          = "7:A_Clothing01.png"
  "compendium/armor/sage-robe.png"           = "s:14,7"            # cloak/robe
  "compendium/armor/bronze-shield.png"       = "s:0,6"             # buckler
  "compendium/armor/runic-shield.png"        = "s:2,6"             # checkered/runic shield
  # Weapons (21) — note historical typo 'improvied-melee.png'
  "compendium/weapons/broadaxe.png"          = "s:10,5"            # war axe
  "compendium/weapons/waraxe.png"            = "s:11,5"            # battle axe
  "compendium/weapons/bronze-sword.png"      = "s:1,5"             # longsword
  "compendium/weapons/greatsword.png"        = "7:W_Sword015.png"  # greatsword
  "compendium/weapons/katana.png"            = "s:3,5"             # katana
  "compendium/weapons/rapier.png"            = "s:4,5"             # gladius/rapier
  "compendium/weapons/steel-dagger.png"      = "s:6,5"             # dagger
  "compendium/weapons/chain-whip.png"        = "s:14,5"            # whip
  "compendium/weapons/crossbow.png"          = "s:4,6"             # crossbow
  "compendium/weapons/shortbow.png"          = "s:3,6"             # bow
  "compendium/weapons/shuriken.png"          = "7:W_Throw003.png"  # shuriken
  "compendium/weapons/pistol.png"            = "7:W_Gun001.png"    # revolver
  "compendium/weapons/heavy-spear.png"       = "7:W_Spear006.png"  # heavy spear
  "compendium/weapons/light-spear.png"       = "7:W_Spear002.png"  # light spear
  "compendium/weapons/iron-hammer.png"       = "s:4,10"            # hammer
  "compendium/weapons/iron-knuckle.png"      = "s:15,5"            # fist
  "compendium/weapons/unarmed-strike.png"    = "s:11,3"            # fist hit
  "compendium/weapons/improvied-melee.png"   = "s:13,5"            # spiked club
  "compendium/weapons/improvised-ranged.png" = "s:5,6"             # slingshot
  "compendium/weapons/staff.png"             = "s:8,6"             # blue staff
  "compendium/weapons/tome.png"              = "s:0,13"            # blue book
}

# ===========================================================================
# D. PER-CLASS SKILLS (28 classes, 0 intra-class duplicates except Breach Variant)
# ===========================================================================
$skills = @{
  # Ace of Cards (5)
  "compendium/classes/ace-card/double_or_nothing.png" = "s:13,13"        # dice
  "compendium/classes/ace-card/high_or_low.png"       = "s:2,2"          # up diag arrow
  "compendium/classes/ace-card/magic_cards.png"       = "s:14,13"        # card
  "compendium/classes/ace-card/mulligan.png"          = "s:6,2"          # repeat arrow
  "compendium/classes/ace-card/trap_card.png"         = "s:14,10"        # bear trap

  # Arcanist (5)
  "compendium/classes/arcanist/arcanist_arcane_circle.png"       = "7:S_Magic01.png"
  "compendium/classes/arcanist/arcanist_arcane_regeneration.png" = "7:S_Holy02.png"
  "compendium/classes/arcanist/arcanist_bind_and_summon.png"     = "7:I_Crystal01.png"
  "compendium/classes/arcanist/arcanist_emergency_arcanum.png"   = "7:S_Light03.png"
  "compendium/classes/arcanist/arcanist_ritual_arcanism.png"     = "k:spellbook_01e.png"

  # Chanter (5)
  "compendium/classes/chanter/chanter_magichant.png"     = "s:3,11"      # lyre
  "compendium/classes/chanter/chanter_resonance.png"     = "s:4,11"      # violin
  "compendium/classes/chanter/chanter_sirens_song.png"   = "s:5,11"      # ocarina
  "compendium/classes/chanter/chanter_sound_barrier.png" = "s:6,11"      # flute
  "compendium/classes/chanter/chanter_vibrato.png"       = "s:7,11"      # panpipes

  # Chimerist (5)
  "compendium/classes/chimerist/chimerist_consume.png"          = "s:1,15" # steak
  "compendium/classes/chimerist/chimerist_feral_speech.png"     = "s:1,4"  # round chat
  "compendium/classes/chimerist/chimerist_pathogenesis.png"     = "s:1,0"  # poison
  "compendium/classes/chimerist/chimerist_ritual_chimerism.png" = "k:spellbook_02c.png"
  "compendium/classes/chimerist/chimerist_spell_mimic.png"      = "7:I_BatWing.png"

  # Commander (5)
  "compendium/classes/commander/commander_bishops_edict.png"    = "s:11,13" # open scroll
  "compendium/classes/commander/commander_charging_cavalry.png" = "s:10,19" # horse
  "compendium/classes/commander/commander_crushing_chariot.png" = "s:1,3"   # slash
  "compendium/classes/commander/commander_kings_castle.png"     = "k:shield_02d.png"
  "compendium/classes/commander/commander_queens_gambit.png"    = "7:Ac_Medal01.png"

  # Dancer (5)
  "compendium/classes/dancer/dancer_dance.png"             = "7:A_Shoes05.png"
  "compendium/classes/dancer/dancer_follow_my_lead.png"    = "s:4,2"        # curve up
  "compendium/classes/dancer/dancer_frenetic_footwork.png" = "7:A_Shoes07.png"
  "compendium/classes/dancer/dancer_quick-change.png"      = "s:13,7"       # dress
  "compendium/classes/dancer/dancer_wardancer.png"         = "s:5,5"        # saber

  # Darkblade (5)
  "compendium/classes/darkblade/darkblade_agony.png"              = "7:S_Shadow01.png"
  "compendium/classes/darkblade/darkblade_dark_blood.png"         = "s:0,3"           # bleed blade
  "compendium/classes/darkblade/darkblade_heart_of_darkness.png"  = "7:S_Shadow05.png"
  "compendium/classes/darkblade/darkblade_painful_lesson.png"     = "7:S_Shadow09.png"
  "compendium/classes/darkblade/darkblade_shadow_strike.png"      = "7:S_Sword15.png"

  # Elementalist (5)
  "compendium/classes/elementalist/elementalist_cataclysm.png"           = "7:S_Fire06.png"
  "compendium/classes/elementalist/elementalist_elemental_magic.png"     = "s:9,3"           # fire ring
  "compendium/classes/elementalist/elementalist_magical_artillery.png"   = "7:S_Thunder03.png"
  "compendium/classes/elementalist/elementalist_ritual_elementalism.png" = "k:spellbook_01b.png"
  "compendium/classes/elementalist/elementalist_spellblade.png"          = "s:2,5"           # magic sword

  # Entropist (5)
  "compendium/classes/entropist/entropist_absorb_mp.png"        = "7:S_Shadow03.png"
  "compendium/classes/entropist/entropist_entropic_magic.png"   = "s:15,10"          # hourglass
  "compendium/classes/entropist/entropist_lucky_seven.png"      = "s:13,13"          # dice
  "compendium/classes/entropist/entropist_ritual_entropism.png" = "k:spellbook_03e.png"
  "compendium/classes/entropist/entropist_stolen_time.png"      = "7:I_Clock.png"

  # Esper (5)
  "compendium/classes/esper/esper_cognitive_focus.png" = "s:3,1"          # brain
  "compendium/classes/esper/esper_hypercognition.png"  = "s:8,10"         # magnifying glass
  "compendium/classes/esper/esper_navigator.png"       = "s:12,13"        # map
  "compendium/classes/esper/esper_psychic_gifts.png"   = "s:14,3"         # psychic waves
  "compendium/classes/esper/esper_psychokinesis.png"   = "7:S_Magic04.png"

  # Floralist (5)
  "compendium/classes/floralist/battle_gardening.png" = "s:3,10"          # shovel
  "compendium/classes/floralist/chloromancy.png"      = "s:5,12"          # blooming plant
  "compendium/classes/floralist/graft.png"            = "s:13,11"         # herb1
  "compendium/classes/floralist/tree_of_life.png"     = "s:4,12"          # growing plant
  "compendium/classes/floralist/verdant_sway.png"     = "s:15,11"         # green leaf

  # Fury (5)
  "compendium/classes/fury/fury_adrenaline.png"         = "s:4,1"         # muscle
  "compendium/classes/fury/fury_frenzy.png"             = "s:9,0"         # burned/rage
  "compendium/classes/fury/fury_indomitable_spirit.png" = "s:0,1"         # heart
  "compendium/classes/fury/fury_provoke.png"            = "s:8,11"        # war horn
  "compendium/classes/fury/fury_withstand.png"          = "s:8,3"         # guard

  # Gourmet (5)
  "compendium/classes/gourmet/cooking.png"          = "s:8,19"            # cauldron on fire
  "compendium/classes/gourmet/knife_and_fork.png"   = "s:1,15"            # steak
  "compendium/classes/gourmet/made_with_love.png"   = "s:13,15"           # cake
  "compendium/classes/gourmet/salt_pepper.png"      = "s:10,15"           # salt
  "compendium/classes/gourmet/travelling_cook.png"  = "s:12,11"           # mortar & pestle

  # Guardian (5)
  "compendium/classes/guardian/guardian_bodyguard.png"          = "s:7,3"            # sword+shield
  "compendium/classes/guardian/guardian_defensive_mastery.png"  = "k:shield_01b.png"
  "compendium/classes/guardian/guardian_dual_shieldbearer.png"  = "k:shield_03c.png"
  "compendium/classes/guardian/guardian_fortress.png"           = "s:2,6"            # checkered shield
  "compendium/classes/guardian/guardian_protect.png"            = "s:8,3"            # guard

  # Invoker (5)
  "compendium/classes/invoker/elemental_harmony.png"    = "s:15,3"        # sunrays
  "compendium/classes/invoker/invocation.png"           = "s:0,21"        # hand casting magic
  "compendium/classes/invoker/linked_invocation.png"    = "s:6,2"         # repeat arrow
  "compendium/classes/invoker/ripples.png"              = "7:S_Water02.png"
  "compendium/classes/invoker/wellspring_expansion.png" = "7:I_Crystal01.png"

  # Loremaster (5)
  "compendium/classes/loremaster/loremaster_flash_of_insight.png"   = "s:8,10"           # magnifying glass
  "compendium/classes/loremaster/loremaster_focused.png"            = "s:3,1"            # brain
  "compendium/classes/loremaster/loremaster_knowledge_is_power.png" = "s:8,13"           # open book
  "compendium/classes/loremaster/loremaster_quick_assessment.png"   = "7:I_Telescope.png"
  "compendium/classes/loremaster/loremaster_trained_memory.png"     = "k:book_02d.png"

  # Merchant (5)
  "compendium/classes/merchant/expiration_date.png"  = "s:15,10"          # hourglass
  "compendium/classes/merchant/ive_heard_of_it.png"  = "s:0,4"            # speech bubble
  "compendium/classes/merchant/private_stock.png"    = "s:11,11"          # chest
  "compendium/classes/merchant/real_treasure.png"    = "s:4,17"           # diamond
  "compendium/classes/merchant/winds_of_trade.png"   = "s:11,12"          # gold coin stack

  # Mutant (5)
  "compendium/classes/mutant/mutant_akromorphosis.png"    = "s:9,17"      # claw
  "compendium/classes/mutant/mutant_biophagy.png"         = "s:2,1"       # stomach
  "compendium/classes/mutant/mutant_ecdysis.png"          = "s:10,17"     # feather
  "compendium/classes/mutant/mutant_genoclepsis.png"      = "7:I_Fang.png"
  "compendium/classes/mutant/mutant_teriomorphosis.png"   = "7:I_BatWing.png"

  # Necromancer (5)
  "compendium/classes/necromancer/beyond_the_realms_of_death.png" = "s:0,0"            # skull
  "compendium/classes/necromancer/children_of_the_grave.png"      = "k:skull_01b.png"
  "compendium/classes/necromancer/fear_is_the_key.png"            = "s:9,11"           # key
  "compendium/classes/necromancer/for_whom_the_bell_tolls.png"    = "s:8,11"           # horn
  "compendium/classes/necromancer/rondo_of_nightmare.png"         = "7:S_Shadow12.png"

  # Orator (5)
  "compendium/classes/orator/orator_condemn.png"         = "s:3,0"        # silenced
  "compendium/classes/orator/orator_encourage.png"       = "s:1,4"        # round chat
  "compendium/classes/orator/orator_my_trust_in_you.png" = "s:6,0"        # charmed heart
  "compendium/classes/orator/orator_persuasive.png"      = "s:0,4"        # square chat
  "compendium/classes/orator/orator_unexpected_ally.png" = "s:5,3"        # heal/ally

  # Pilot (5)
  "compendium/classes/pilot/compression_tech.png"             = "7:Ac_Medal02.png" # gear emblem
  "compendium/classes/pilot/pilot_flexible_configuration.png" = "s:4,4"            # anvil
  "compendium/classes/pilot/pilot_heart_in_the_engine.png"    = "s:0,1"            # heart
  "compendium/classes/pilot/pilot_personal_vehicle.png"       = "7:I_Cannon01.png"
  "compendium/classes/pilot/pilot_strong_grip.png"            = "s:1,8"            # steel gauntlet

  # Rogue (5)
  "compendium/classes/rogue/rogue_cheap_shot.png"    = "s:6,5"            # dagger
  "compendium/classes/rogue/rogue_dodge.png"         = "s:12,3"           # air gust
  "compendium/classes/rogue/rogue_high_speed.png"    = "s:2,8"            # boots
  "compendium/classes/rogue/rogue_see_you_later.png" = "s:8,4"            # steal/escape
  "compendium/classes/rogue/rogue_soul_steal.png"    = "7:S_Dagger04.png"

  # Sharpshooter (5)
  "compendium/classes/sharpshooter/sharpshooter_barrage.png"               = "s:4,3"          # raining arrows
  "compendium/classes/sharpshooter/sharpshooter_crossfire.png"             = "s:4,6"          # crossbow
  "compendium/classes/sharpshooter/sharpshooter_hawkeye.png"               = "s:3,3"          # headshot
  "compendium/classes/sharpshooter/sharpshooter_ranged_weapon_mastery.png" = "s:3,6"          # bow
  "compendium/classes/sharpshooter/sharpshooter_warning_shot.png"          = "7:S_Bow06.png"

  # Spiritist (5)
  "compendium/classes/spiritist/spiritist_healing_power.png"    = "s:5,3"            # heal
  "compendium/classes/spiritist/spiritist_ritual_spiritism.png" = "k:spellbook_01d.png"
  "compendium/classes/spiritist/spiritist_spiritual_magic.png"  = "7:S_Holy08.png"
  "compendium/classes/spiritist/spiritist_support_magic.png"    = "7:S_Buff03.png"
  "compendium/classes/spiritist/spiritist_vismagus.png"         = "7:S_Holy05.png"

  # Symbolist (5)
  "compendium/classes/symbolist/symbolist_magic_symbols.png"       = "s:0,11"         # runestone
  "compendium/classes/symbolist/symbolist_mirages.png"             = "s:1,11"         # mirror
  "compendium/classes/symbolist/symbolist_personal_touch.png"      = "s:0,21"         # hand casting magic
  "compendium/classes/symbolist/symbolist_symbolic_connection.png" = "k:scroll_01c.png"
  "compendium/classes/symbolist/symbolist_symbolism.png"           = "k:scroll_01f.png"

  # Tinkerer (5)
  "compendium/classes/tinkerer/tinkerer_emergency_item.png" = "s:9,8"     # pouch
  "compendium/classes/tinkerer/tinkerer_gadgets.png"        = "s:4,4"     # anvil
  "compendium/classes/tinkerer/tinkerer_potion_rain.png"    = "s:4,9"     # pot_red+
  "compendium/classes/tinkerer/tinkerer_secret_formula.png" = "s:11,13"   # open scroll
  "compendium/classes/tinkerer/tinkerer_visionary.png"      = "s:12,10"   # bomb

  # Wayfarer (5)
  "compendium/classes/wayfarer/wayfarer_faithful_companion.png" = "s:10,19" # horse
  "compendium/classes/wayfarer/wayfarer_resourceful.png"        = "s:0,10"  # knapsack
  "compendium/classes/wayfarer/wayfarer_tavern_talk.png"        = "s:2,4"   # campfire
  "compendium/classes/wayfarer/wayfarer_treasure_hunter.png"    = "s:11,11" # chest
  "compendium/classes/wayfarer/wayfarer_well_traveled.png"      = "s:12,13" # map

  # Weaponmaster (5 unique PNG paths; Breach & Breach (Variant) share weaponmaster_breach.png)
  "compendium/classes/weaponmaster/weaponmaster_bladestorm.png"           = "s:1,3"            # slash
  "compendium/classes/weaponmaster/weaponmaster_bone_crusher.png"         = "s:4,10"           # hammer
  "compendium/classes/weaponmaster/weaponmaster_breach.png"               = "7:S_Sword07.png"
  "compendium/classes/weaponmaster/weaponmaster_counterattack.png"        = "7:S_Sword10.png"
  "compendium/classes/weaponmaster/weaponmaster_melee_weapon_mastery.png" = "s:9,5"            # dual swords
}

# ===========================================================================
# D2. CASTER SPELLS (38/38 unique within each list)
# ===========================================================================
$spells = @{
  # Elementalist spells (13/13 unique)
  "compendium/classes/elementalist/spells/boulder.png"          = "7:S_Earth01.png"
  "compendium/classes/elementalist/spells/elemental_shroud.png" = "7:S_Buff02.png"
  "compendium/classes/elementalist/spells/elemental_weapon.png" = "s:2,5"           # magic sword
  "compendium/classes/elementalist/spells/flare.png"            = "7:S_Fire04.png"
  "compendium/classes/elementalist/spells/fulgur.png"           = "7:S_Thunder01.png"
  "compendium/classes/elementalist/spells/glacies.png"          = "7:S_Ice01.png"
  "compendium/classes/elementalist/spells/iceberg.png"          = "7:S_Ice06.png"
  "compendium/classes/elementalist/spells/ignis.png"            = "7:S_Fire01.png"
  "compendium/classes/elementalist/spells/soaring_strike.png"   = "7:S_Wind05.png"
  "compendium/classes/elementalist/spells/terra.png"            = "7:S_Earth04.png"
  "compendium/classes/elementalist/spells/thunderbolt.png"      = "7:S_Thunder05.png"
  "compendium/classes/elementalist/spells/ventus.png"           = "7:S_Wind01.png"
  "compendium/classes/elementalist/spells/vortex.png"           = "7:S_Water05.png"

  # Entropist spells (12/12 unique)
  "compendium/classes/entropist/spells/acceleration.png" = "s:6,2"            # repeat
  "compendium/classes/entropist/spells/anomaly.png"      = "7:S_Magic06.png"
  "compendium/classes/entropist/spells/dark_weapon.png"  = "7:S_Shadow06.png"
  "compendium/classes/entropist/spells/dispel.png"       = "7:S_Light02.png"
  "compendium/classes/entropist/spells/divination.png"   = "7:I_Eye.png"
  "compendium/classes/entropist/spells/drain_spirit.png" = "7:P_Blue04.png"
  "compendium/classes/entropist/spells/drain_vigor.png"  = "7:P_Red04.png"
  "compendium/classes/entropist/spells/gamble.png"       = "s:13,13"          # dice
  "compendium/classes/entropist/spells/mirror.png"       = "s:1,11"           # mirror
  "compendium/classes/entropist/spells/omega.png"        = "7:S_Shadow15.png"
  "compendium/classes/entropist/spells/stop.png"         = "s:15,10"          # hourglass
  "compendium/classes/entropist/spells/umbra.png"        = "7:S_Shadow02.png"

  # Spiritist spells (13/13 unique)
  "compendium/classes/spiritist/spells/aura.png"          = "7:S_Buff04.png"
  "compendium/classes/spiritist/spells/awaken.png"        = "s:8,21"          # sun
  "compendium/classes/spiritist/spells/barrier.png"       = "7:S_Buff08.png"
  "compendium/classes/spiritist/spells/cleanse.png"       = "7:S_Holy01.png"
  "compendium/classes/spiritist/spells/enrage.png"        = "s:9,0"           # burn/rage
  "compendium/classes/spiritist/spells/hallucination.png" = "s:5,0"           # dizzy
  "compendium/classes/spiritist/spells/heal.png"          = "s:5,3"           # heal
  "compendium/classes/spiritist/spells/lux.png"           = "7:S_Light01.png"
  "compendium/classes/spiritist/spells/mercy.png"         = "s:6,0"           # charmed heart
  "compendium/classes/spiritist/spells/reinforce.png"     = "7:S_Buff01.png"
  "compendium/classes/spiritist/spells/soul_shroud.png"   = "7:S_Buff10.png"
  "compendium/classes/spiritist/spells/soul_weapon.png"   = "7:S_Holy06.png"
  "compendium/classes/spiritist/spells/torpor.png"        = "s:7,0"           # sleep
}

# ===========================================================================
# D3. SUB-CHOICES: Arcanum (9), Magiseeds (20), Therioforms (12), Gadgets (3+2)
# ===========================================================================
$subChoices = @{
  # Arcanum (9/9 unique)
  "compendium/classes/arcanist/arcanum/arcanum-of-the-forge.png"    = "s:4,4"           # anvil
  "compendium/classes/arcanist/arcanum/arcanum-of-the-frost.png"    = "7:S_Ice03.png"
  "compendium/classes/arcanist/arcanum/arcanum-of-the-gate.png"     = "k:gem_01f.png"
  "compendium/classes/arcanist/arcanum/arcanum-of-the-grimoire.png" = "k:spellbook_02a.png"
  "compendium/classes/arcanist/arcanum/arcanum-of-the-oak.png"      = "s:5,12"          # leafy plant
  "compendium/classes/arcanist/arcanum/arcanum-of-the-sky.png"      = "7:S_Wind03.png"
  "compendium/classes/arcanist/arcanum/arcanum-of-the-sword.png"    = "7:W_Sword020.png"
  "compendium/classes/arcanist/arcanum/arcanum-of-the-tower.png"    = "k:crystal_01d.png"
  "compendium/classes/arcanist/arcanum/arcanum-of-the-wheel.png"    = "k:crystal_01h.png"

  # Magiseeds (20/20 unique)
  "compendium/classes/floralist/magiseeds/arctic-narcissus.png"      = "s:11,21"        # snowflake
  "compendium/classes/floralist/magiseeds/blazing-chrysanthemum.png" = "7:S_Fire02.png"
  "compendium/classes/floralist/magiseeds/desert-dahlia.png"         = "s:8,21"         # sun
  "compendium/classes/floralist/magiseeds/golden-ginkgo.png"         = "s:14,11"        # autumn leaf
  "compendium/classes/floralist/magiseeds/grave-asphodel.png"        = "7:S_Shadow04.png"
  "compendium/classes/floralist/magiseeds/hermit-iris.png"           = "k:flower_01a.png"
  "compendium/classes/floralist/magiseeds/hookleaf-nightshade.png"   = "7:S_Poison01.png"
  "compendium/classes/floralist/magiseeds/horned-hawthorn.png"       = "k:flower_02a.png"
  "compendium/classes/floralist/magiseeds/lunar-magnolia.png"        = "s:10,21"        # moon
  "compendium/classes/floralist/magiseeds/ocean-lotus.png"           = "7:S_Water01.png"
  "compendium/classes/floralist/magiseeds/pilgrim-gazalia.png"       = "s:3,12"         # seedling
  "compendium/classes/floralist/magiseeds/prancing-dandelion.png"    = "7:S_Wind02.png"
  "compendium/classes/floralist/magiseeds/regal-protea.png"          = "s:1,12"         # flower bulb
  "compendium/classes/floralist/magiseeds/remedy-lily.png"           = "s:5,3"          # heal
  "compendium/classes/floralist/magiseeds/serrated-rose.png"         = "s:0,12"         # mushrooms
  "compendium/classes/floralist/magiseeds/silver-strelitzia.png"     = "s:13,11"        # herb1
  "compendium/classes/floralist/magiseeds/star-peony.png"            = "7:S_Light04.png"
  "compendium/classes/floralist/magiseeds/striped-orchid.png"        = "s:4,12"         # growing plant
  "compendium/classes/floralist/magiseeds/wardwattle.png"            = "s:15,11"        # green leaf
  "compendium/classes/floralist/magiseeds/wrathful-carnation.png"    = "7:S_Fire05.png"

  # Therioforms (12/12 unique)
  "compendium/classes/mutant/therioforms/amphibia.png"       = "7:I_FrogLeg.png"
  "compendium/classes/mutant/therioforms/arpaktida.png"      = "7:I_BirdsBeak.png"
  "compendium/classes/mutant/therioforms/dynamotheria.png"   = "s:4,1"             # muscle
  "compendium/classes/mutant/therioforms/electrophora.png"   = "7:S_Thunder02.png"
  "compendium/classes/mutant/therioforms/neurophagodia.png"  = "s:3,1"             # brain
  "compendium/classes/mutant/therioforms/placophora.png"     = "7:I_SolidShell.png"
  "compendium/classes/mutant/therioforms/pneumophora.png"    = "s:1,1"             # lungs
  "compendium/classes/mutant/therioforms/polypoda.png"       = "7:I_Tentacle.png"
  "compendium/classes/mutant/therioforms/pterotheria.png"    = "7:I_BatWing.png"
  "compendium/classes/mutant/therioforms/pyrophora.png"      = "7:S_Fire03.png"
  "compendium/classes/mutant/therioforms/tachytheria.png"    = "7:I_RabbitPaw.png"
  "compendium/classes/mutant/therioforms/toxicophora.png"    = "7:S_Poison03.png"

  # Tinkerer gadgets (5/5 unique)
  "compendium/classes/tinkerer/gadget/alchemy.png"           = "s:10,9"           # rare green potion
  "compendium/classes/tinkerer/gadget/infusion-basic.png"    = "s:0,18"           # red orb
  "compendium/classes/tinkerer/gadget/infusion-advanced.png" = "s:2,18"           # green orb
  "compendium/classes/tinkerer/gadget/infusion-superior.png" = "s:3,18"           # yellow orb
  "compendium/classes/tinkerer/gadget/magitech.png"          = "s:1,18"           # blue orb
}

Apply-Map $classes
Apply-Map $archetypes
Apply-Map $basicEquipment
Apply-Map $skills
Apply-Map $spells
Apply-Map $subChoices

$sheetImg.Dispose()

Write-Host "=== Arcane Icon Diversify Complete ==="
Write-Host ("  Classes         : {0}" -f $classes.Count)
Write-Host ("  Archetypes      : {0}" -f $archetypes.Count)
Write-Host ("  Basic Equipment : {0}" -f $basicEquipment.Count)
Write-Host ("  Skills          : {0}" -f $skills.Count)
Write-Host ("  Spells          : {0}" -f $spells.Count)
Write-Host ("  Sub-choices     : {0}" -f $subChoices.Count)
Write-Host ("  Total written   : {0}" -f $count)
