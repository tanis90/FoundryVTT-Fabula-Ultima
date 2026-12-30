import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	ZH_DISPLAY_NAMES,
	formatBilingualClassName,
	formatBilingualItemName,
	formatBilingualName,
} from '../../module/helpers/display-names.mjs';
import { createProjectFuWizardCapability } from '../../module/host-adapters/wizard.mjs';

const INVENTORY_PATH =
	'C:/Users/yangqi/.gemini/antigravity/brain/f3cf7916-cf76-4178-970d-7857fe42f9db/scratch/pack-names-inventory.json';

describe('display-names & autoFinish', () => {
	it('formats class, equipment, skill, and spell names as Chinese first + English second', () => {
		expect(formatBilingualName('Tinkerer', 'tinkerer')).toBe('工匠 Tinkerer');
		expect(formatBilingualName('Sharpshooter', 'sharpshooter')).toBe('神射手 Sharpshooter');
		expect(formatBilingualName('Rapier', 'rapier')).toBe('细剑 Rapier');
		expect(formatBilingualItemName({ name: 'Tinkerer', system: { fuid: 'tinkerer' } })).toBe('工匠 Tinkerer');
		expect(formatBilingualClassName('Sharpshooter')).toBe('神射手 Sharpshooter');
	});

	it('is strictly idempotent and preserves custom Chinese names and explicit non-zh locales', () => {
		const once = formatBilingualName('Tinkerer', 'tinkerer');
		expect(formatBilingualName(once, 'tinkerer')).toBe(once);
		expect(formatBilingualName('星辉魔导剑', 'custom-blade')).toBe('星辉魔导剑');
		expect(formatBilingualName('Tinkerer', 'tinkerer', { locale: 'en' })).toBe('Tinkerer');
		expect(formatBilingualName('', '')).toBe('');
	});

	it('covers all pack inventory entries when scratch inventory is present', () => {
		expect(Object.keys(ZH_DISPLAY_NAMES).length).toBeGreaterThanOrEqual(700);
		if (!fs.existsSync(INVENTORY_PATH)) return;
		const inv = JSON.parse(fs.readFileSync(INVENTORY_PATH, 'utf8'));
		const missing = [];
		for (const [pack, rows] of Object.entries(inv)) {
			for (const entry of rows) {
				const formatted = formatBilingualName(entry.name, entry.fuid);
				if (!/[\u4e00-\u9fff]/.test(formatted)) {
					missing.push(`${pack}: ${entry.fuid || entry.name}`);
				}
			}
		}
		expect(missing).toEqual([]);
	});

	it('exposes autoFinish: true on ProjectFU wizard capability', () => {
		const cap = createProjectFuWizardCapability();
		expect(cap.autoFinish).toBe(true);
	});
});
