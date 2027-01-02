#Requires -Version 5.1
<#
.SYNOPSIS
  ProjectFU 合规美术资产清洗脚本（以 Shikashi's Fantasy Icons v2 CC BY 4.0 为唯一像素主力）。
  只替换不可转授的受限文件（Pixeltier 付费包 & 画师定向授权），完整保留 55 个安全白名单文件（PD / CC0 / CC BY 3.0）。
#>
param(
  [string]$ShikashiSheet = "C:\Users\yangqi\.gemini\antigravity\brain\fff8744f-192d-4c2d-8d19-b5da29a011d6\scratch\shikashi\Shikashi's Fantasy Icons Pack v2\#1 - Transparent Icons.png",
  [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [switch]$StatusesOnly
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $ShikashiSheet)) {
  throw "找不到 Shikashi spritesheet: $ShikashiSheet"
}

$staticRoot = Join-Path $RepoRoot "styles\static"
$sheetImg = [System.Drawing.Image]::FromFile($ShikashiSheet)

# 55 个安全白名单文件（PD License Kit / CC0 / game-icons CC BY 3.0）
$safeExact = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
@(
  "styles/static/ui/Fabula Ultima Mod Logo - White Background.png",
  "styles/static/ui/chat-stagger.png",
  "styles/static/ui/codex-entry.svg",
  "styles/static/ui/hoplosphere-slot-occupied.png",
  "styles/static/ui/hoplosphere-slot.png",
  "styles/static/ui/mnemosphere-slot-occupied.png",
  "styles/static/ui/mnemosphere-slot.png",
  "styles/static/icons/beast.svg",
  "styles/static/icons/check-result.svg",
  "styles/static/icons/check.svg",
  "styles/static/icons/construct.svg",
  "styles/static/icons/demon.svg",
  "styles/static/icons/elemental.svg",
  "styles/static/icons/ful-martial.svg",
  "styles/static/icons/ful-sl-star.svg",
  "styles/static/icons/fus-martial.svg",
  "styles/static/icons/fus-sl-star.svg",
  "styles/static/icons/ful-offensive.svg",
  "styles/static/icons/fus-offensive.svg",
  "styles/static/icons/fus-star2-border.svg",
  "styles/static/icons/fus-star2.svg",
  "styles/static/icons/fus-weapon-enchant.svg",
  "styles/static/icons/humanoid.svg",
  "styles/static/icons/monster.svg",
  "styles/static/icons/plant.svg",
  "styles/static/icons/undead.svg"
) | ForEach-Object { [void]$safeExact.Add($_) }

function Test-IsSafe([string]$rel) {
  if ($safeExact.Contains($rel)) { return $true }
  if ($rel -match "^styles/static/affinities/[^/]+$") { return $true }
  if ($rel.StartsWith("styles/static/icons/inline/")) { return $true }
  return $false
}

# Shikashi 语义调色板 (col, row)
$S = @{
  skull=@(0,0); poison=@(1,0); blind=@(2,0); silence=@(3,0); curse=@(4,0); dizzy=@(5,0); charm=@(6,0); sleep=@(7,0); paralyze=@(8,0); burn=@(9,0); sweat=@(10,0)
  heart=@(0,1); lungs=@(1,1); stomach=@(2,1); brain=@(3,1); muscle=@(4,1)
  up=@(0,2); down=@(1,2); up_diag=@(2,2); down_diag=@(3,2); curve_up=@(4,2); curve_down=@(5,2); repeat=@(6,2)
  bleed=@(0,3); slash=@(1,3); bolt=@(2,3); headshot=@(3,3); arrows=@(4,3); heal=@(5,3); bandage_arm=@(6,3); gear=@(7,3); sword_shield=@(7,3); guard=@(8,3); fire=@(9,3); dark=@(10,3); fist_hit=@(11,3); air=@(12,3); earth=@(13,3); psychic=@(14,3); light=@(15,3)
  chat_sq=@(0,4); chat_rd=@(1,4); campfire=@(2,4); tent=@(3,4); anvil=@(4,4); pick=@(5,4); chop=@(6,4); spellbook=@(7,4); steal=@(8,4)
  wood_sword=@(0,5); sword=@(1,5); magic_sword=@(2,5); katana=@(3,5); gladius=@(4,5); saber=@(5,5); dagger=@(6,5); broad_dagger=@(7,5); sai=@(8,5); dual_swords=@(9,5); war_axe=@(10,5); battle_axe=@(11,5); flail=@(12,5); club=@(13,5); whip=@(14,5); fist=@(15,5)
  buckler=@(0,6); wood_shield=@(1,6); shield=@(2,6); bow=@(3,6); crossbow=@(4,6); slingshot=@(5,6); boomerang=@(6,6); staff=@(7,6); staff_blue=@(8,6); staff_red=@(9,6); staff_green=@(10,6); staff_yellow=@(11,6)
  hat=@(0,7); helm1=@(1,7); helm2=@(2,7); helm3=@(3,7); iron_armor=@(4,7); steel_armor=@(5,7); leather_armor=@(6,7); plate_armor=@(7,7); tunic_blue=@(8,7); tunic_green=@(9,7); pants=@(10,7); dress=@(13,7); cloak=@(14,7); belt=@(15,7)
  glove=@(0,8); gauntlet=@(1,8); boots=@(2,8); steel_boots=@(3,8); ring=@(4,8); diamond_ring=@(5,8); amulet=@(6,8); beads=@(7,8); tribal_neck=@(8,8); pouch=@(9,8)
  pot_red=@(0,9); pot_blue=@(1,9); pot_green=@(2,9); pot_yellow=@(3,9); pot_red2=@(4,9); pot_blue2=@(5,9); pot_green2=@(6,9); pot_yellow2=@(7,9); pot_rare_r=@(8,9); pot_rare_b=@(9,9); pot_rare_g=@(10,9); pot_rare_y=@(11,9); brew_r=@(12,9); brew_o=@(13,9); brew_p=@(14,9); bandage=@(15,9)
  knapsack=@(0,10); tool_axe=@(1,10); pickaxe=@(2,10); shovel=@(3,10); hammer=@(4,10); grapple=@(5,10); telescope=@(7,10); study=@(8,10); lantern=@(9,10); torch=@(10,10); candle=@(11,10); bomb=@(12,10); rope=@(13,10); trap=@(14,10); hourglass=@(15,10)
  runestone=@(0,11); mirror=@(1,11); shackles=@(2,11); lyre=@(3,11); violin=@(4,11); ocarina=@(5,11); flute=@(6,11); panpipes=@(7,11); horn=@(8,11); key=@(9,11); keys=@(10,11); chest=@(11,11); mortar=@(12,11); herb1=@(13,11); herb2=@(14,11); herb3=@(15,11)
  purse=@(6,12); coin=@(7,12); coins_b=@(8,12); coins_s=@(9,12); coins_g=@(10,12); coins_big=@(11,12); ice_gem=@(14,12); ruby=@(15,12)
  book_b=@(0,13); book_r=@(1,13); book_g=@(2,13); book_y=@(3,13); book_br=@(4,13); book_o=@(5,13); book_k=@(6,13); book_p=@(7,13); open_book=@(8,13); letter=@(9,13); scroll=@(10,13); open_scroll=@(11,13); map=@(12,13); dice=@(13,13); card=@(14,13); wine=@(15,13)
  diamond=@(4,17); claw=@(9,17); feather=@(10,17)
  orb_r=@(0,18); orb_b=@(1,18); orb_g=@(2,18); orb_y=@(3,18); orb_p=@(4,18); orb_k=@(5,18)
  cauldron=@(8,19); horse=@(10,19)
  hand_magic=@(0,21); mscroll_g=@(1,21); mscroll_r=@(2,21); mscroll_o=@(3,21); mscroll_b=@(4,21); mscroll_p=@(5,21); sun=@(8,21); moon=@(10,21); snow=@(11,21); hot=@(12,21); cold=@(13,21)
}

function Save-ShikashiTile([string]$dstPath, [int[]]$coord, [int]$size = 64, [string]$badge = "") {
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
  $g.Clear([System.Drawing.Color]::Transparent)
  $srcRect = New-Object System.Drawing.Rectangle(($coord[0] * 32), ($coord[1] * 32), 32, 32)
  $dstRect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
  $g.DrawImage($sheetImg, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)

  if ($badge -eq "up" -or $badge -eq "down") {
    $bCoord = if ($badge -eq "up") { $S.up } else { $S.down }
    $bs = [int]($size * 0.45)
    $bSrc = New-Object System.Drawing.Rectangle(($bCoord[0] * 32), ($bCoord[1] * 32), 32, 32)
    $bDst = New-Object System.Drawing.Rectangle(($size - $bs), ($size - $bs), $bs, $bs)
    $g.DrawImage($sheetImg, $bDst, $bSrc, [System.Drawing.GraphicsUnit]::Pixel)
  } elseif ($badge -eq "immunity") {
    $bSrc = New-Object System.Drawing.Rectangle(($S.guard[0] * 32), ($S.guard[1] * 32), 32, 32)
    $bs = [int]($size * 0.42)
    $bDst = New-Object System.Drawing.Rectangle(($size - $bs), 0, $bs, $bs)
    $g.DrawImage($sheetImg, $bDst, $bSrc, [System.Drawing.GraphicsUnit]::Pixel)
  }
  $g.Dispose()
  # 输出统一为 PNG 格式（浏览器对 .webp/.png 后缀均按魔数解码，确保零依赖）
  $bmp.Save($dstPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Save-CleanPattern([string]$dstPath, [int]$w = 64, [int]$h = 64, [string]$kind = "subtle") {
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::Transparent)
  if ($kind -eq "border") {
    $pen1 = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 226, 232, 200), 2)
    $pen2 = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 28, 66, 62), 2)
    $g.DrawRectangle($pen2, 1, 1, $w - 3, $h - 3)
    $g.DrawRectangle($pen1, 3, 3, $w - 7, $h - 7)
    $pen1.Dispose(); $pen2.Dispose()
  } elseif ($kind -eq "subtle") {
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(14, 255, 255, 255), 1)
    for ($x = 0; $x -lt $w; $x += 16) {
      $g.DrawLine($pen, $x, 0, $x + 16, 16)
      $g.DrawLine($pen, $x + 16, 0, $x, 16)
    }
    $pen.Dispose()
  }
  $g.Dispose()
  $bmp.Save($dstPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

# 智能语义映射到 Shikashi
function Resolve-Shikashi([string]$rel) {
  $low = $rel.ToLowerInvariant()
  $name = [System.IO.Path]::GetFileNameWithoutExtension($low)

  # 1. 背景纹理 / UI 装饰
  if ($low -match "styles/static/ui/(themes)/") { return @{ kind="keep-theme-rewrite"; key="theme"; tier="procedural-ui" } }
  if ($low -match "styles/static/ui/(acento|bkg|hojitas|page_deco|simbol_deco|patterns/|backgrounds/)") {
    return @{ kind="pattern"; style="subtle"; tier="procedural-ui" }
  }
  if ($low -match "pixel-border") { return @{ kind="pattern"; style="border"; tier="procedural-ui" } }
  if ($low -match "pc_bg\.svg$") { return @{ kind="svg-bg"; tier="procedural-ui" } }
  if ($low -match "styles/static/ui/(logo|logo2|pfu-logo|equipment-doll)") {
    $k = if ($low -match "doll") { "plate_armor" } else { "magic_sword" }
    return @{ kind="tile"; key=$k; tier="gap-review" }
  }
  if ($low -match "styles/static/ui/combat-hud/pixel/|pointer\.png$") {
    if ($name -match "fp|feather") { return @{ kind="tile"; key="feather"; tier="exact" } }
    if ($name -match "zenit") { return @{ kind="tile"; key="coin"; tier="exact" } }
    if ($name -match "edit") { return @{ kind="tile"; key="open_scroll"; tier="category-mapped" } }
    if ($name -match "lock") { return @{ kind="tile"; key="key"; tier="category-mapped" } }
    if ($name -match "up") { return @{ kind="tile"; key="up"; tier="exact" } }
    if ($name -match "down") { return @{ kind="tile"; key="down"; tier="exact" } }
    if ($name -match "left") { return @{ kind="tile"; key="curve_down"; tier="category-mapped" } }
    if ($name -match "right|pointer|start") { return @{ kind="tile"; key="up_diag"; tier="category-mapped" } }
    if ($name -match "stop") { return @{ kind="tile"; key="skull"; tier="category-mapped" } }
    if ($name -match "move") { return @{ kind="tile"; key="repeat"; tier="category-mapped" } }
    return @{ kind="tile"; key="gear"; tier="category-mapped" }
  }

  # 2. 元素图标 affinities/icons/*
  if ($low -match "affinities/icons/") {
    if ($name -match "fire") { return @{ kind="tile"; key="fire"; tier="exact" } }
    if ($name -match "ice") { return @{ kind="tile"; key="snow"; tier="exact" } }
    if ($name -match "bolt") { return @{ kind="tile"; key="bolt"; tier="exact" } }
    if ($name -match "air") { return @{ kind="tile"; key="air"; tier="exact" } }
    if ($name -match "earth") { return @{ kind="tile"; key="earth"; tier="exact" } }
    if ($name -match "light") { return @{ kind="tile"; key="light"; tier="exact" } }
    if ($name -match "dark") { return @{ kind="tile"; key="dark"; tier="exact" } }
    if ($name -match "poison") { return @{ kind="tile"; key="poison"; tier="exact" } }
    if ($name -match "water") { return @{ kind="tile"; key="sweat"; tier="category-mapped" } }
    return @{ kind="tile"; key="slash"; tier="exact" } # physical
  }

  # 3. 角色卡核心图标：attributes / resources / checks / actions / weapons
  if ($low -match "icons/attributes/") {
    if ($name -match "dex") { return @{ kind="tile"; key="steal"; tier="gap-review" } }
    if ($name -match "ins") { return @{ kind="tile"; key="brain"; tier="exact" } }
    if ($name -match "mig") { return @{ kind="tile"; key="muscle"; tier="exact" } }
    return @{ kind="tile"; key="psychic"; tier="gap-review" } # wlp
  }
  if ($low -match "icons/resources/") {
    if ($name -match "hp") { return @{ kind="tile"; key="heart"; tier="exact" } }
    if ($name -match "mp") { return @{ kind="tile"; key="pot_blue"; tier="exact" } }
    if ($name -match "ip") { return @{ kind="tile"; key="pouch"; tier="exact" } }
    if ($name -match "fp") { return @{ kind="tile"; key="feather"; tier="exact" } }
    if ($name -match "up") { return @{ kind="tile"; key="skull"; tier="category-mapped" } }
    if ($name -match "xp") { return @{ kind="tile"; key="sun"; tier="category-mapped" } }
    return @{ kind="tile"; key="coin"; tier="exact" }
  }
  if ($low -match "icons/checks/") {
    if ($name -match "accuracy") { return @{ kind="tile"; key="headshot"; tier="exact" } }
    if ($name -match "magic") { return @{ kind="tile"; key="hand_magic"; tier="exact" } }
    if ($name -match "group") { return @{ kind="tile"; key="dual_swords"; tier="gap-review" } }
    if ($name -match "opposed") { return @{ kind="tile"; key="slash"; tier="gap-review" } }
    return @{ kind="tile"; key="dice"; tier="exact" }
  }
  if ($low -match "icons/actions/") {
    if ($name -match "attack") { return @{ kind="tile"; key="slash"; tier="exact" } }
    if ($name -match "guard") { return @{ kind="tile"; key="guard"; tier="exact" } }
    if ($name -match "hinder") { return @{ kind="tile"; key="shackles"; tier="exact" } }
    if ($name -match "study") { return @{ kind="tile"; key="study"; tier="exact" } }
    if ($name -match "spell") { return @{ kind="tile"; key="spellbook"; tier="exact" } }
    if ($name -match "skill") { return @{ kind="tile"; key="hand_magic"; tier="exact" } }
    if ($name -match "inventory") { return @{ kind="tile"; key="pouch"; tier="exact" } }
    if ($name -match "equipment") { return @{ kind="tile"; key="gear"; tier="exact" } }
    return @{ kind="tile"; key="repeat"; tier="category-mapped" }
  }
  if ($low -match "icons/weapons/") {
    if ($name -match "arcane") { return @{ kind="tile"; key="staff_blue"; tier="exact" } }
    if ($name -match "bow") { return @{ kind="tile"; key="bow"; tier="exact" } }
    if ($name -match "brawling") { return @{ kind="tile"; key="fist"; tier="exact" } }
    if ($name -match "dagger") { return @{ kind="tile"; key="dagger"; tier="exact" } }
    if ($name -match "firearm") { return @{ kind="tile"; key="bomb"; tier="gap-review" } }
    if ($name -match "flail") { return @{ kind="tile"; key="flail"; tier="exact" } }
    if ($name -match "heavy") { return @{ kind="tile"; key="battle_axe"; tier="exact" } }
    if ($name -match "spear") { return @{ kind="tile"; key="staff_yellow"; tier="gap-review" } }
    if ($name -match "sword") { return @{ kind="tile"; key="sword"; tier="exact" } }
    if ($name -match "thrown") { return @{ kind="tile"; key="boomerang"; tier="exact" } }
    return @{ kind="tile"; key="sword"; tier="category-mapped" }
  }

  # 4. 状态图标 statuses/*（支持 Up/Down/Immunity 角标自动合成；28 个核心状态零重复语义对齐）
  if ($low -match "styles/static/statuses/") {
    $badge = ""
    if ($low -match "immunities/") { $badge = "immunity" }
    elseif ($name -match "up$") { $badge = "up" }
    elseif ($name -match "down$") { $badge = "down" }

    $k = "dice"
    $tier = "exact"
    if ($name -match "poison") { $k = "poison" }
    elseif ($name -match "dazed") { $k = "dizzy" }
    elseif ($name -match "enraged") { $k = "burn" }
    elseif ($name -match "shaken") { $k = "curse" }
    elseif ($name -match "sleep") { $k = "sleep" }
    elseif ($name -match "slow") { $k = "hourglass" }
    elseif ($name -match "weak") { $k = "sweat" }
    elseif ($name -match "ko2") { $k = "bandage_arm" }
    elseif ($name -match "ko|dead") { $k = "skull" }
    elseif ($name -match "crisis") { $k = "heart" }
    elseif ($name -match "guard") { $k = "sword_shield" }
    elseif ($name -match "cover") { $k = "guard" }
    elseif ($name -match "barrier") { $k = "shield" }
    elseif ($name -match "aura|ward") { $k = "light" }
    elseif ($name -match "accel|haste") { $k = "repeat" }
    elseif ($name -match "flying") { $k = "air" }
    elseif ($name -match "focus") { $k = "study" }
    elseif ($name -match "regen") { $k = "heal" }
    elseif ($name -match "reflect") { $k = "mirror" }
    elseif ($name -match "provok") { $k = "horn" }
    elseif ($name -match "pressure") { $k = "earth" }
    elseif ($name -match "stagger") { $k = "fist_hit" }
    elseif ($name -match "dex") { $k = "steal" }
    elseif ($name -match "ins") { $k = "brain" }
    elseif ($name -match "mig") { $k = "muscle" }
    elseif ($name -match "wlp") { $k = "psychic" }
    elseif ($name -match "^hp") { $k = "pot_red" }
    elseif ($name -match "mp") { $k = "pot_blue" }
    elseif ($name -match "ip") { $k = "pouch" }
    elseif ($name -match "fp|fabula") { $k = "feather" }
    elseif ($name -match "accuracy") { $k = "headshot" }
    elseif ($name -match "damage") { $k = "slash" }
    elseif ($name -match "magic") { $k = "hand_magic" }
    elseif ($name -match "spellplus") { $k = "mscroll_p" }
    elseif ($name -match "spell") { $k = "spellbook" }
    elseif ($name -match "ultima") { $k = "orb_p" }
    elseif ($name -match "diamond") { $k = "diamond" }
    elseif ($name -match "blank") { $k = "runestone" }
    elseif ($name -match "fire") { $k = "fire" }
    elseif ($name -match "ice") { $k = "snow" }
    elseif ($name -match "bolt") { $k = "bolt" }
    elseif ($name -match "air") { $k = "air" }
    elseif ($name -match "earth") { $k = "earth" }
    elseif ($name -match "light") { $k = "light" }
    elseif ($name -match "dark") { $k = "dark" }
    elseif ($name -match "exp") { $k = "sun" }
    else { $k = "runestone"; $tier = "category-mapped" }
    return @{ kind="tile"; key=$k; badge=$badge; tier=$tier }
  }

  # 5. 合集包 compendium/*（关键词精准匹配 + 稳定哈希分散到 Shikashi 同类图标）
  if ($low -match "compendium/weapons/|compendium/weapon-modules/") {
    if ($name -match "greatsword|katana|blade|sword") { $k = if ($name -match "katana"){"katana"}elseif($name -match "magic|rune"){"magic_sword"}else{"sword"}; return @{ kind="tile"; key=$k; tier="exact" } }
    if ($name -match "axe") { return @{ kind="tile"; key="battle_axe"; tier="exact" } }
    if ($name -match "dagger|knife|sai") { return @{ kind="tile"; key="dagger"; tier="exact" } }
    if ($name -match "bow|crossbow") { $k = if($name -match "crossbow"){"crossbow"}else{"bow"}; return @{ kind="tile"; key=$k; tier="exact" } }
    if ($name -match "staff|wand|tome|arcane") { return @{ kind="tile"; key="staff_blue"; tier="exact" } }
    if ($name -match "flail|whip|chain") { $k = if($name -match "whip"){"whip"}else{"flail"}; return @{ kind="tile"; key=$k; tier="exact" } }
    if ($name -match "hammer|mace|club") { return @{ kind="tile"; key="hammer"; tier="exact" } }
    if ($name -match "pistol|rifle|gun|cannon|firearm") { return @{ kind="tile"; key="bomb"; tier="gap-review" } }
    if ($name -match "fist|knuckle|claw|brawl") { return @{ kind="tile"; key="fist"; tier="exact" } }
    if ($name -match "shuriken|thrown|boomerang") { return @{ kind="tile"; key="boomerang"; tier="exact" } }
    if ($name -match "shield") { return @{ kind="tile"; key="shield"; tier="exact" } }
    return @{ kind="tile"; key="saber"; tier="category-mapped" }
  }
  if ($low -match "compendium/armor/") {
    if ($name -match "shield") { $k = if($name -match "runic"){"shield"}else{"buckler"}; return @{ kind="tile"; key=$k; tier="exact" } }
    if ($name -match "plate") { return @{ kind="tile"; key="plate_armor"; tier="exact" } }
    if ($name -match "robe|cloak") { return @{ kind="tile"; key="cloak"; tier="exact" } }
    if ($name -match "tunic|shirt|garb") { return @{ kind="tile"; key="tunic_blue"; tier="exact" } }
    return @{ kind="tile"; key="leather_armor"; tier="exact" }
  }
  if ($low -match "compendium/consumables/") {
    if ($name -match "tent") { return @{ kind="tile"; key="tent"; tier="exact" } }
    if ($name -match "elixir") { return @{ kind="tile"; key="pot_rare_b"; tier="exact" } }
    if ($name -match "remedy") { return @{ kind="tile"; key="pot_green2"; tier="exact" } }
    if ($name -match "tonic") { return @{ kind="tile"; key="pot_red2"; tier="exact" } }
    if ($name -match "shard") { return @{ kind="tile"; key="ice_gem"; tier="exact" } }
    return @{ kind="tile"; key="pot_yellow"; tier="category-mapped" }
  }
  if ($low -match "compendium/technospheres/") {
    $orbs = @("orb_r","orb_b","orb_g","orb_y","orb_p","orb_k")
    if ($name -match "fire|flame|ember|solar") { return @{ kind="tile"; key="orb_r"; tier="exact" } }
    if ($name -match "arctic|ice|frost|water|aqua") { return @{ kind="tile"; key="orb_b"; tier="exact" } }
    if ($name -match "wind|air|toxic|poison|flora|nature") { return @{ kind="tile"; key="orb_g"; tier="exact" } }
    if ($name -match "bolt|thunder|light|gold|bless|brave") { return @{ kind="tile"; key="orb_y"; tier="exact" } }
    if ($name -match "dark|shadow|void|curse|soul") { return @{ kind="tile"; key="orb_k"; tier="exact" } }
    $h = [Math]::Abs($name.GetHashCode()) % $orbs.Count
    return @{ kind="tile"; key=$orbs[$h]; tier="category-mapped" }
  }
  if ($low -match "compendium/rare-equipment/") {
    if ($name -match "ring") { $k = if($name -match "blue|diamond|prism"){"diamond_ring"}else{"ring"}; return @{ kind="tile"; key=$k; tier="exact" } }
    if ($name -match "amulet|neck|pendant|charm") { return @{ kind="tile"; key="amulet"; tier="exact" } }
    if ($name -match "boot|shoe") { return @{ kind="tile"; key="steel_boots"; tier="exact" } }
    if ($name -match "glove|gauntlet|bracer") { return @{ kind="tile"; key="gauntlet"; tier="exact" } }
    if ($name -match "helm|crown|hat|circlet|mask") { return @{ kind="tile"; key="helm3"; tier="exact" } }
    if ($name -match "cloak|mantle|cape|robe") { return @{ kind="tile"; key="cloak"; tier="exact" } }
    if ($name -match "belt|sash") { return @{ kind="tile"; key="belt"; tier="exact" } }
    if ($name -match "shield") { return @{ kind="tile"; key="shield"; tier="exact" } }
    if ($name -match "armor|plate|mail") { return @{ kind="tile"; key="steel_armor"; tier="exact" } }
    if ($name -match "sword|blade|axe|bow|staff|spear|dagger") { return @{ kind="tile"; key="magic_sword"; tier="category-mapped" } }
    return @{ kind="tile"; key="diamond"; tier="category-mapped" }
  }
  if ($low -match "compendium/classes/") {
    if ($name -match "card|mulligan|ace|high_or_low|double") { return @{ kind="tile"; key="card"; tier="exact" } }
    if ($name -match "fire|flame|burn|flare|igni") { return @{ kind="tile"; key="fire"; tier="exact" } }
    if ($name -match "ice|frost|snow|glac") { return @{ kind="tile"; key="snow"; tier="exact" } }
    if ($name -match "bolt|lightn|thunder|spark") { return @{ kind="tile"; key="bolt"; tier="exact" } }
    if ($name -match "wind|air|gale|gust") { return @{ kind="tile"; key="air"; tier="exact" } }
    if ($name -match "earth|stone|rock|quake") { return @{ kind="tile"; key="earth"; tier="exact" } }
    if ($name -match "light|holy|lux|sun|heal|cure|reviv") { return @{ kind="tile"; key="heal"; tier="exact" } }
    if ($name -match "dark|shadow|umbra|death|necro|curse") { return @{ kind="tile"; key="dark"; tier="exact" } }
    if ($name -match "poison|toxic|venom") { return @{ kind="tile"; key="poison"; tier="exact" } }
    if ($name -match "song|chant|music|melody|verse|tone|key") { return @{ kind="tile"; key="lyre"; tier="exact" } }
    if ($name -match "alchem|potion|brew|elixir|mix") { return @{ kind="tile"; key="cauldron"; tier="exact" } }
    if ($name -match "sword|blade|slash|strike|cut|weapon|duel") { return @{ kind="tile"; key="slash"; tier="category-mapped" } }
    if ($name -match "shield|guard|protect|defen|fortress|aegis") { return @{ kind="tile"; key="guard"; tier="category-mapped" } }
    if ($name -match "bow|arrow|shot|aim|snipe") { return @{ kind="tile"; key="arrows"; tier="category-mapped" } }
    if ($name -match "book|tome|lore|study|scholar|ritual|symbol") { return @{ kind="tile"; key="spellbook"; tier="category-mapped" } }
    if ($name -match "gold|zenit|trade|merchant|coin") { return @{ kind="tile"; key="coins_g"; tier="category-mapped" } }
    if ($name -match "plant|flower|seed|garden|flora|leaf") { return @{ kind="tile"; key="herb1"; tier="category-mapped" } }
    if ($name -match "beast|wolf|claw|fang|wild|chimera|mutant") { return @{ kind="tile"; key="claw"; tier="category-mapped" } }
    if ($name -match "mech|pilot|vehicle|gear|tinker|gadget|magitech") { return @{ kind="tile"; key="gear"; tier="category-mapped" } }
    $skillPool = @("hand_magic","mscroll_b","mscroll_r","mscroll_g","mscroll_o","mscroll_p","runestone","psychic","dual_swords","open_book","hourglass","orb_p")
    $h = [Math]::Abs($name.GetHashCode()) % $skillPool.Count
    return @{ kind="tile"; key=$skillPool[$h]; tier="category-mapped" }
  }

  return @{ kind="tile"; key="runestone"; tier="gap-review" }
}

# 执行扫描与替换
$scanRoot = if ($StatusesOnly) { Join-Path $staticRoot "statuses" } else { $staticRoot }
$allFiles = Get-ChildItem $scanRoot -Recurse -File
$stats = @{ safe=0; exact=0; "category-mapped"=0; "procedural-ui"=0; "gap-review"=0; deleted=0 }
$gapItems = @()

foreach ($f in $allFiles) {
  $rel = $f.FullName.Substring($RepoRoot.Length + 1).Replace('\', '/')
  if ($rel.EndsWith(".txt")) {
    if ($rel -eq "styles/static/compendium/license.txt") {
      Remove-Item $f.FullName -Force
      $stats.deleted++
    }
    continue
  }
  if (Test-IsSafe $rel) {
    $stats.safe++
    continue
  }
  $res = Resolve-Shikashi $rel
  if ($res.kind -eq "keep-theme-rewrite") {
    # 主题 JSON 去掉对原画师背景图路径的硬引用（回退纯色渐变）
    $json = Get-Content $f.FullName -Raw
    $json = $json -replace '"appBgImage"\s*:\s*"[^"]*"', '"appBgImage": ""'
    $json = $json -replace '"sidebarBgImage"\s*:\s*"[^"]*"', '"sidebarBgImage": ""'
    Set-Content -Path $f.FullName -Value $json -Encoding UTF8
    $stats["procedural-ui"]++
  } elseif ($res.kind -eq "pattern") {
    Save-CleanPattern $f.FullName 64 64 $res.style
    $stats["procedural-ui"]++
  } elseif ($res.kind -eq "svg-bg") {
    $svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 64"><rect width="240" height="64" rx="6" fill="#1d3b38" fill-opacity="0.88" stroke="#c8d6a8" stroke-width="2"/></svg>'
    Set-Content -Path $f.FullName -Value $svg -Encoding UTF8
    $stats["procedural-ui"]++
  } else {
    $coord = $S[$res.key]
    $badge = if ($res.badge) { $res.badge } else { "" }
    Save-ShikashiTile $f.FullName $coord 64 $badge
    $stats[$res.tier]++
    if ($res.tier -eq "gap-review") {
      $gapItems += [PSCustomObject]@{ path=$rel; fallback_shikashi=$res.key }
    }
  }
}

$sheetImg.Dispose()

$reportPath = Join-Path $RepoRoot "ASSET-CLEANUP-REPORT.json"
if ($StatusesOnly -and (Test-Path $reportPath)) {
  $existing = Get-Content $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $existing.generatedAt = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssZ")
  if ($existing.PSObject.Properties.Match("statusesRefreshed").Count -gt 0) {
    $existing.statusesRefreshed = $allFiles.Count
  } else {
    $existing | Add-Member -NotePropertyName "statusesRefreshed" -NotePropertyValue $allFiles.Count
  }
  $existing | ConvertTo-Json -Depth 5 | Set-Content -Path $reportPath -Encoding UTF8
  Write-Host "=== Arcane Status Icons Refresh Complete ($($allFiles.Count) files) ==="
  $stats.GetEnumerator() | Sort-Object Name | ForEach-Object { Write-Host ("  {0,-18}: {1}" -f $_.Name, $_.Value) }
} else {
  $report = [PSCustomObject]@{
    generatedAt = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssZ")
    primaryIconPack = "Shikashi's Fantasy Icons Pack v2 (CC BY 4.0, Matt Firth / shikashipx & game-icons.net)"
    summary = $stats
    gapReviewItems = $gapItems
  }
  $report | ConvertTo-Json -Depth 5 | Set-Content -Path $reportPath -Encoding UTF8

  Write-Host "=== Arcane Asset Cleanup Complete ==="
  $stats.GetEnumerator() | Sort-Object Name | ForEach-Object { Write-Host ("  {0,-18}: {1}" -f $_.Name, $_.Value) }
  Write-Host "Gap review items ($($gapItems.Count)):"
  $gapItems | ForEach-Object { Write-Host "  - $($_.path)  (temp: $($_.fallback_shikashi))" }
}
