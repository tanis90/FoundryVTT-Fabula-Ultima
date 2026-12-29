import { ObjectUtils } from '../../helpers/object-utils.mjs';
import { readJsonFromSystemFile, systemAssetPath } from '../../helpers/system-utils.mjs';
import { Theme } from './theme.mjs';
import { getSystemSetting } from '../../settings.js';

/**
 * @typedef {Object} ThemeOptions
 *
 * === Controls - Default ===
 * @property {string} colorControlContent
 * @property {string} colorControlBorder
 * @property {string} colorControlFocusContent
 * @property {string} colorControlInactiveContent
 * @property {string} colorControlFill1
 * @property {string} colorControlFill2
 *
 * === Controls - Highlight ===
 * @property {string} colorControlHighlightContent
 * @property {string} colorControlHighlightBorder
 * @property {string} colorControlHighlightFill1
 * @property {string} colorControlHighlightFill2
 *
 * === Controls - Active ===
 * @property {string} colorControlActiveContent
 * @property {string} colorControlActiveBorder
 * @property {string} colorControlActiveFill1
 * @property {string} colorControlActiveFill2
 *
 * === Apps - Default ===
 * @property {string} colorAppBorder
 *
 * === Apps - Header ===
 * @property {string} colorAppHeaderContent
 * @property {string} colorAppHeaderFocusContent
 * @property {string} colorAppHeaderFill1
 * @property {string} colorAppHeaderFill2
 *
 * === Apps - Body ===
 * @property {string} colorAppBodyContent
 * @property {string} colorAppBodyContentSecondary
 * @property {string} colorAppBodyPrimaryFill1
 * @property {string} colorAppBodyPrimaryFill2
 * @property {string} colorAppNameSectionContent
 * @property {string} colorAppNameSectionShadow
 * @property {string} colorAppNameSectionFill1
 * @property {string} colorAppNameSectionFill2
 * @property {string} colorAppControlContent
 * @property {string} colorAppControlFocusContent
 * @property {string} colorAppControlBorder
 * @property {string} colorAppControlShadow
 * @property {string} colorAppControlFill1
 * @property {string} colorAppControlFill2
 * @property {string} colorAppControlHighlightContent
 * @property {string} colorAppControlHighlightBorder
 * @property {string} colorAppControlHighlightShadow
 * @property {string} colorAppControlHighlightFill1
 * @property {string} colorAppControlHighlightFill2
 * @property {string} colorAppControlActiveContent
 * @property {string} colorAppControlActiveBorder
 * @property {string} colorAppControlActiveShadow
 * @property {string} colorAppControlActiveFill1
 * @property {string} colorAppControlActiveFill2
 * @property {string} colorAppImageFill1
 * @property {string} colorAppImageFill2
 * @property {string} colorAppItemHeaderContent
 * @property {string} colorAppItemHeaderContentFocus
 * @property {string} colorAppItemHeaderFill1
 * @property {string} colorAppItemHeaderFill2
 * @property {string} colorAppItemHeaderShadow
 * @property {string} colorAppItemHighlightBorder
 * @property {string} colorAppItemHighlightFill1
 * @property {string} colorAppItemHighlightFill2
 * @property {string} colorAppClockBorder
 * @property {string} colorAppClockFill1
 * @property {string} colorAppClockFill2
 * @property {string} colorAppClockBg1
 * @property {string} colorAppClockBg2
 * @property {string} colorAppDetailSectionContentPrimary
 * @property {string} colorAppDetailSectionContentSecondary
 * @property {string} colorAppDetailSectionContentTertiary
 * @property {string} colorAppDetailSectionBorder
 * @property {string} colorAppDetailSectionShadow
 * @property {string} colorAppDetailSectionLabel
 * @property {string} colorAppDetailSectionPrimaryFill1
 * @property {string} colorAppDetailSectionPrimaryFill2
 * @property {string} colorAppSectionContentPrimary
 * @property {string} colorAppSectionContentSecondary
 * @property {string} colorAppSectionContentTertiary
 * @property {string} colorAppSectionBorder
 * @property {string} colorAppSectionPrimaryFill1
 * @property {string} colorAppSectionPrimaryFill2
 * @property {string} colorAppScrollbar
 * @property {string} colorAppScrollbarTrack
 *
 * === HUD ===
 * @property {string} colorHudBackgroundFill1
 * @property {string} colorHudBackgroundFill2
 *
 * === Images ===
 * @property {string} uiAccentImage
 * @property {string} appAccentImage
 * @property {string} appBgImage
 * @property {string} appSectionBgImage
 * @property {string} sidebarBgImage
 *
 * === Misc ===
 * @property {string} colorMiscShadowPrimary
 * @property {string} colorMiscShadowHighlight
 * @property {string} colorMiscBorderHighlight
 * @property {string} colorMiscScrollbar
 * @property {string} colorMiscScrollbarTrack
 *
 * === Advanced ===
 * @property {string} advanced
 */

/**
 * @typedef ThemeOptionField
 * @property {String} label
 * @property {'color'|'image'|'text'} type
 * @property {String} default
 */

/**
 * @type {Readonly<Record<String, ThemeOptionField>>}
 */
export const ThemeOptionFields = ObjectUtils.deepFreeze({
	/* Controls - Default */
	colorControlContent: { label: 'FU.ColorControlContentLabel', type: 'color' },
	colorControlFocusContent: { label: 'FU.ColorControlFocusContentLabel', type: 'color' },
	colorControlInactiveContent: { label: 'FU.ColorControlInactiveContentLabel', type: 'color' },
	colorControlBorder: { label: 'FU.ColorControlBorderLabel', type: 'color' },
	colorControlFill1: { label: 'FU.ColorControlFill1Label', type: 'color' },
	colorControlFill2: { label: 'FU.ColorControlFill2Label', type: 'color' },

	/* Controls - Highlight */
	colorControlHighlightContent: { label: 'FU.ColorControlHighlightContentLabel', type: 'color' },
	colorControlHighlightBorder: { label: 'FU.ColorControlHighlightBorderLabel', type: 'color' },
	colorControlHighlightFill1: { label: 'FU.ColorControlHighlightFill1Label', type: 'color' },
	colorControlHighlightFill2: { label: 'FU.ColorControlHighlightFill2Label', type: 'color' },

	/* Controls - Active */
	colorControlActiveContent: { label: 'FU.ColorControlActiveContentLabel', type: 'color' },
	colorControlActiveBorder: { label: 'FU.ColorControlActiveBorderLabel', type: 'color' },
	colorControlActiveFill1: { label: 'FU.ColorControlActiveFill1Label', type: 'color' },
	colorControlActiveFill2: { label: 'FU.ColorControlActiveFill2Label', type: 'color' },

	/* Apps - Default */
	colorAppBorder: { label: 'FU.ColorAppBorderLabel', type: 'color' },

	/* Apps - Header */
	colorAppHeaderContent: { label: 'FU.ColorAppHeaderContentLabel', type: 'color' },
	colorAppHeaderFocusContent: { label: 'FU.ColorAppHeaderContentFocusContentLabel', type: 'color' },
	colorAppHeaderFill1: { label: 'FU.ColorAppHeaderFill1Label', type: 'color' },
	colorAppHeaderFill2: { label: 'FU.ColorAppHeaderFill2Label', type: 'color' },

	/* Apps - Name Section */
	colorAppNameSectionContent: { label: 'FU.ColorAppHeaderNameSectionContentLabel', type: 'color' },
	colorAppNameSectionShadow: { label: 'FU.ColorAppHeaderNameSectionShadowLabel', type: 'color' },
	colorAppNameSectionFill1: { label: 'FU.ColorAppHeaderNameSectionFill1Label', type: 'color' },
	colorAppNameSectionFill2: { label: 'FU.ColorAppHeaderNameSectionFill2Label', type: 'color' },

	/* Apps - Body */
	colorAppBodyContent: { label: 'FU.ColorAppBodyContentLabel', type: 'color' },
	colorAppBodyContentSecondary: { label: 'FU.ColorAppBodyContentSecondaryLabel', type: 'color' },
	colorAppBodyPrimaryFill1: { label: 'FU.ColorAppBodyPrimaryFill1Label', type: 'color' },
	colorAppBodyPrimaryFill2: { label: 'FU.ColorAppBodyPrimaryFill2Label', type: 'color' },

	/* Apps - Controls */
	colorAppControlContent: { label: 'FU.ColorAppControlContentLabel', type: 'color' },
	colorAppControlFocusContent: { label: 'FU.ColorAppControlFocusContentLabel', type: 'color' },
	colorAppControlBorder: { label: 'FU.ColorAppControlBorderLabel', type: 'color' },
	colorAppControlShadow: { label: 'FU.ColorAppControlShadowLabel', type: 'color' },
	colorAppControlFill1: { label: 'FU.ColorControlFill1Label', type: 'color' },
	colorAppControlFill2: { label: 'FU.ColorControlFill2Label', type: 'color' },
	colorAppControlHighlightContent: { label: 'FU.ColorAppControlHighlightContentLabel', type: 'color' },
	colorAppControlHighlightBorder: { label: 'FU.ColorAppControlHighlightBorderLabel', type: 'color' },
	colorAppControlHighlightShadow: { label: 'FU.ColorAppControlHighlightShadowLabel', type: 'color' },
	colorAppControlHighlightFill1: { label: 'FU.ColorAppControlHighlightFill1Label', type: 'color' },
	colorAppControlHighlightFill2: { label: 'FU.ColorAppControlHighlightFill2Label', type: 'color' },
	colorAppControlActiveContent: { label: 'FU.ColorAppControlActiveContentLabel', type: 'color' },
	colorAppControlActiveBorder: { label: 'FU.ColorAppControlActiveBorderLabel', type: 'color' },
	colorAppControlActiveShadow: { label: 'FU.ColorAppControlActiveShadowLabel', type: 'color' },
	colorAppControlActiveFill1: { label: 'FU.ColorAppControlActiveFill1Label', type: 'color' },
	colorAppControlActiveFill2: { label: 'FU.ColorAppControlActiveFill2Label', type: 'color' },

	/* Apps - Item Header */
	colorAppItemHeaderContent: { label: 'FU.ColorAppItemHeaderContentLabel', type: 'color' },
	colorAppItemHeaderContentFocus: { label: 'FU.ColorAppItemHeaderContentFocusLabel', type: 'color' },
	colorAppItemHeaderFill1: { label: 'FU.ColorAppItemHeaderFill1Label', type: 'color' },
	colorAppItemHeaderFill2: { label: 'FU.ColorAppItemHeaderFill2Label', type: 'color' },
	colorAppItemHeaderShadow: { label: 'FU.ColorAppItemHeaderShadowLabel', type: 'color' },
	colorAppItemHighlightBorder: { label: 'FU.ColorAppItemHighlightBorderLabel', type: 'color' },
	colorAppItemHighlightFill1: { label: 'FU.ColorAppItemHighlightFill1Label', type: 'color' },
	colorAppItemHighlightFill2: { label: 'FU.ColorAppItemHighlightFill2Label', type: 'color' },

	/* Apps - Clock */
	colorAppClockBorder: { label: 'FU.ColorAppClockBorderLabel', type: 'color' },
	colorAppClockFill1: { label: 'FU.ColorAppClockFill1Label', type: 'color' },
	colorAppClockFill2: { label: 'FU.ColorAppClockFill2Label', type: 'color' },
	colorAppClockBg1: { label: 'FU.ColorAppClockBg1Label', type: 'color' },
	colorAppClockBg2: { label: 'FU.ColorAppClockBg2Label', type: 'color' },

	/* Apps - Image */
	colorAppImageFill1: { label: 'FU.ColorAppImageFill1Label', type: 'color' },
	colorAppImageFill2: { label: 'FU.ColorAppImageFill2Label', type: 'color' },

	/* Apps - Section */
	colorAppSectionContentPrimary: { label: 'FU.ColorAppSectionContentPrimaryLabel', type: 'color' },
	colorAppSectionContentSecondary: { label: 'FU.ColorAppSectionContentSecondaryLabel', type: 'color' },
	colorAppSectionContentTertiary: { label: 'FU.ColorAppSectionContentTertiaryLabel', type: 'color' },
	colorAppSectionBorder: { label: 'FU.ColorAppSectionBorderLabel', type: 'color' },
	colorAppSectionPrimaryFill1: { label: 'FU.ColorAppSectionFill1Label', type: 'color' },
	colorAppSectionPrimaryFill2: { label: 'FU.ColorAppSectionFill2Label', type: 'color' },

	/* Apps - Detail Section */
	colorAppDetailSectionContentPrimary: { label: 'FU.ColorAppDetailSectionContentPrimaryLabel', type: 'color' },
	colorAppDetailSectionContentSecondary: { label: 'FU.ColorAppDetailSectionContentSecondaryLabel', type: 'color' },
	colorAppDetailSectionContentTertiary: { label: 'FU.ColorAppDetailSectionContentTertiaryLabel', type: 'color' },
	colorAppDetailSectionShadow: { label: 'FU.ColorAppDetailSectionShadowLabel', type: 'color' },
	colorAppDetailSectionPrimaryFill1: { label: 'FU.ColorAppDetailSectionPrimaryFill1Label', type: 'color' },
	colorAppDetailSectionPrimaryFill2: { label: 'FU.ColorAppDetailSectionPrimaryFill2Label', type: 'color' },

	/* Apps - Scrollbar */
	colorAppScrollbar: { label: 'FU.ColorAppScrollbarLabel', type: 'color' },
	colorAppScrollbarTrack: { label: 'FU.ColorAppScrollbarTrackLabel', type: 'color' },

	/* Combat HUD */
	colorHudBackgroundFill1: { label: 'FU.ColorHudBackgroundFill1Label', type: 'color' },
	colorHudBackgroundFill2: { label: 'FU.ColorHudBackgroundFill2Label', type: 'color' },

	/* Misc */
	colorMiscShadowPrimary: { label: 'FU.ColorMiscShadowPrimaryLabel', type: 'color' },
	colorMiscShadowHighlight: { label: 'FU.ColorMiscShadowHighlightLabel', type: 'color' },
	colorMiscBorderHighlight: { label: 'FU.ColorMiscBorderHighlightLabel', type: 'color' },
	colorAppItemContent: { label: 'FU.ColorAppItemContentLabel', type: 'color' },
	colorAppControlContentShadow: { label: 'FU.ColorAppControlContentShadowLabel', type: 'color' },
	colorMiscScrollbar: { label: 'FU.ColorMiscScrollbarLabel', type: 'color' },
	colorMiscScrollbarTrack: { label: 'FU.ColorMiscScrollbarTrackLabel', type: 'color' },

	/* Images */
	uiAccentImage: { label: 'FU.UiAccentImageLabel', type: 'image' },
	appAccentImage: { label: 'FU.AppAccentImageLabel', type: 'image' },
	appBgImage: { label: 'FU.AppBgImageLabel', type: 'image' },
	appBgBlendMode: { label: 'FU.AppBgBlendModeLabel', type: 'text', default: 'overlay;' },
	appBgSize: { label: 'FU.AppBgSizeLabel', type: 'text', default: '100% auto;' },
	appSectionBgImage: { label: 'FU.AppSectionBgImageLabel', type: 'image' },
	sidebarBgImage: { label: 'FU.SidebarBgImageLabel', type: 'image' },

	/* Advanced */
	advanced: {
		label: 'FU.AdvancedLabel',
		hint: 'FU.AdvancedHint',
		type: 'multiline-text',
	},
});

const themeFiles = Object.freeze({
	ResonanceTeal: systemAssetPath('ui/themes/resonance-teal.json'),
	Default: systemAssetPath('ui/themes/greenly-default.json'),
	ReactorFive: systemAssetPath('ui/themes/reactor-five.json'),
	BravelyRed: systemAssetPath('ui/themes/bravely-red.json'),
	AncientForest: systemAssetPath('ui/themes/ancient-forest.json'),
	FabulaKnights: systemAssetPath('ui/themes/fabula-knights.json'),
});

/**
 * @type {Record<String, Object>} Instantiated themes.
 */
let systemThemes;

async function getSystemThemes(reload = false) {
	if (!systemThemes || reload) {
		systemThemes = {};
		for (const [label, filePath] of Object.entries(themeFiles)) {
			const json = await readJsonFromSystemFile(filePath);
			if (json) {
				systemThemes[label] = json;
			}
		}
	}
	return systemThemes;
}

// TODO: Remove or?
/**
 * @desc The default theme.
 * @type {ThemeOptions}
 */
const defaultTheme = Object.freeze({
	theme: 'resonance-teal',
	colorControlContent: '#f2f9fc',
	colorControlFocusContent: '#ffffff',
	colorControlInactiveContent: '#8eaab6',
	colorControlBorder: '#4e8094',
	colorControlFill1: '#1b2f3a',
	colorControlFill2: '#22374a',
	colorControlHighlightContent: '#ffffff',
	colorControlHighlightBorder: '#a8e6f2',
	colorControlHighlightFill1: '#2b658a',
	colorControlHighlightFill2: '#1c506d',
	colorControlActiveContent: '#ffffff',
	colorControlActiveBorder: '#a8e6f2',
	colorControlActiveFill1: '#2b658a',
	colorControlActiveFill2: '#1c506d',
	colorAppBorder: '#5c8fa3',
	colorAppHeaderContent: '#f2f9fc',
	colorAppHeaderFocusContent: '#ffffff',
	colorAppHeaderFill1: '#1b2f3a',
	colorAppHeaderFill2: '#14242d',
	colorAppNameSectionContent: '#f2f9fc',
	colorAppNameSectionShadow: '#00000000',
	colorAppNameSectionFill1: '#1b2f3a',
	colorAppNameSectionFill2: '#14242d',
	colorAppBodyContent: '#f2f9fc',
	colorAppBodyContentSecondary: '#c4d8e0',
	colorAppBodyPrimaryFill1: '#2b3849',
	colorAppBodyPrimaryFill2: '#19384c',
	colorAppControlContent: '#f2f9fc',
	colorAppControlFocusContent: '#ffffff',
	colorAppControlBorder: '#4e8094',
	colorAppControlContentShadow: '#00000000',
	colorAppControlShadow: '#00000000',
	colorAppControlFill1: '#1b2f3a',
	colorAppControlFill2: '#22374a',
	colorAppControlHighlightContent: '#ffffff',
	colorAppControlHighlightBorder: '#a8e6f2',
	colorAppControlHighlightShadow: '#00000000',
	colorAppControlHighlightFill1: '#2b658a',
	colorAppControlHighlightFill2: '#1c506d',
	colorAppControlActiveContent: '#ffffff',
	colorAppControlActiveBorder: '#a8e6f2',
	colorAppControlActiveShadow: '#00000000',
	colorAppControlActiveFill1: '#2b658a',
	colorAppControlActiveFill2: '#1c506d',
	colorAppItemContent: '#c4d8e0',
	colorAppItemHeaderContent: '#f2f9fc',
	colorAppItemHeaderContentFocus: '#ffffff',
	colorAppItemHeaderFill1: '#26757a',
	colorAppItemHeaderFill2: '#1b595e',
	colorAppItemHeaderShadow: '#00000000',
	colorAppItemHighlightBorder: '#a8e6f2',
	colorAppItemHighlightFill1: '#2b658a',
	colorAppItemHighlightFill2: '#1c506d',
	colorAppClockBorder: '#a8e6f2',
	colorAppClockFill1: '#26757a',
	colorAppClockFill2: '#2b658a',
	colorAppClockBg1: '#0e1b22',
	colorAppClockBg2: '#14242d',
	colorAppImageFill1: '#0e1b22',
	colorAppImageFill2: '#14242d',
	colorAppSectionContentPrimary: '#f2f9fc',
	colorAppSectionContentSecondary: '#c4d8e0',
	colorAppSectionContentTertiary: '#8eaab6',
	colorAppSectionBorder: '#467385',
	colorAppSectionPrimaryFill1: '#1b2f3a',
	colorAppSectionPrimaryFill2: '#14242d',
	colorAppDetailSectionContentPrimary: '#f2f9fc',
	colorAppDetailSectionContentSecondary: '#c4d8e0',
	colorAppDetailSectionContentTertiary: '#8eaab6',
	colorAppDetailSectionBorder: '#467385',
	colorAppDetailSectionShadow: '#00000000',
	colorAppDetailSectionLabel: '#c4d8e0',
	colorAppDetailSectionPrimaryFill1: '#1b2f3a',
	colorAppDetailSectionPrimaryFill2: '#14242d',
	colorAppScrollbar: '#5c9eb5',
	colorAppScrollbarTrack: '#00000000',
	colorHudBackgroundFill1: '#22374a',
	colorHudBackgroundFill2: '#19384c',
	colorMiscShadowPrimary: '#00000000',
	colorMiscShadowHighlight: '#6edaf8',
	colorMiscBorderHighlight: '#a8e6f2',
	colorMiscScrollbar: '#5c9eb5',
	colorMiscScrollbarTrack: '#00000000',
	uiAccentImage: '',
	appAccentImage: '',
	appBgImage: '',
	appSectionBgImage: '',
	sidebarBgImage: '',
	advanced: [
		':root {',
		'  --pfu-ui-accent-width: 0px;',
		'  --pfu-ui-accent-height: 0px;',
		'  --pfu-ui-accent-position-top: 0px;',
		'  --pfu-ui-accent-position-left: 0px;',
		'  --pfu-ui-accent-clip-path: inset(0 0 0 0);',
		'  --pfu-app-accent-width: 0px;',
		'  --pfu-app-accent-height: 0px;',
		'  --pfu-app-accent-position-top: 0px;',
		'  --pfu-app-accent-position-left: 0px;',
		'  --pfu-border-radius: 0px;',
		'  --pfu-border-radius-small: 0px;',
		'  --pfu-border-radius-medium: 0px;',
		'  --pfu-border-radius-large: 0px;',
		'  --pfu-border-width: 1px;',
		'  --pfu-control-shadow: none;',
		'  --pfu-backdrop-filter: blur(14px) saturate(1.22) brightness(0.74);',
		'  --pfu-app-bg-blend-mode: normal;',
		'  --pfu-app-bg-size: cover;',
		'  --pfu-app-bg-image: none;',
		'  --pfu-app-section-bg-image: none;',
		'  --pfu-sidebar-bg-image: none;',
		'  --pfu-app-accent-image: none;',
		'  --pfu-color-app-body-primary-fill: linear-gradient(180deg, #2b3849db 0%, #22374adb 48%, #19384ce0 100%);',
		'  --pfu-color-app-section-primary-fill: linear-gradient(180deg, #1b2f3ae6 0%, #14242deb 100%);',
		'  --pfu-color-app-section-secondary-fill: linear-gradient(180deg, #1b2f3ae6 0%, #14242deb 100%);',
		'  --pfu-color-app-detail-section-primary-fill-to-bottom: linear-gradient(180deg, #1b2f3ae6 0%, #14242deb 100%);',
		'  --pfu-color-app-detail-section-primary-fill-to-right: linear-gradient(180deg, #1b2f3ae6 0%, #14242deb 100%);',
		'}',
	].join('\n'),
});

function initialize() {
	if (getSystemSetting('themeFoundry')) {
		document.body.classList.add('apply-theme-foundry');
	}
	Theme.from(getSystemSetting('theme')).apply();
	Hooks.once('ready', () => {
		const MODULE_ID = 'projectfu-theme'; // Replace with the module's ID
		if (game.modules.get(MODULE_ID)?.active) {
			ui.notifications.warn(`The module "${game.modules.get(MODULE_ID).title}" is no longer needed with this system version and should be disabled.`, { permanent: true });
			console.warn(`[PFU] Module "${MODULE_ID}" is active but no longer required.`);
		}
	});
}

export const Themes = Object.freeze({
	getSystemThemes,
	defaultTheme,
	initialize,
});
