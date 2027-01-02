#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const errors = [];
const ok = [];

function check(cond, passMsg, failMsg) {
	if (cond) ok.push(passMsg);
	else errors.push(failMsg);
}

// 1. system.json TPL 1.0 trademark hygiene
const systemJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'system.json'), 'utf8'));
const title = String(systemJson.title || '');
const desc = String(systemJson.description || '');
// TPL 1.0 forbids using "Fabula" as the product title, while allowing "(Compatible with Fabula Ultima)" compatibility notice
const titleBeforeCompat = title.replace(/\(Compatible with Fabula Ultima\)/i, '').trim();
check(
	!/fabula/i.test(titleBeforeCompat),
	`system.json title ok: "${title}"`,
	`system.json title violates TPL 1.0 naming rule: "${title}"`,
);
check(
	/requires the Fabula Ultima Core Rulebook/i.test(desc),
	'system.json description includes Core Rulebook requirement',
	'system.json description missing "requires the Fabula Ultima Core Rulebook"',
);

// 2. Forbidden non-OFL / freeware font directories
const forbiddenFontDirs = [
	'styles/fonts/credit-valley',
	'styles/fonts/chronotype',
	'styles/fonts/reactor7',
	'styles/fonts/evil-font',
	'styles/fonts/fnt-bs',
	'styles/fonts/old-retro-labels-tfb',
];
for (const rel of forbiddenFontDirs) {
	check(
		!fs.existsSync(path.join(repoRoot, rel)),
		`Removed forbidden font dir: ${rel}`,
		`Forbidden non-OFL font dir still present: ${rel}`,
	);
}

// 3. Forbidden Pixeltier license & unused files
const forbiddenFiles = [
	'styles/static/compendium/license.txt',
	'styles/static/ui/logo2.png',
	'styles/static/art-reference-master-list.txt',
	'styles/static/compendium/compendium-art-reference-master-list.txt',
];
for (const rel of forbiddenFiles) {
	check(
		!fs.existsSync(path.join(repoRoot, rel)),
		`Removed forbidden/unused file: ${rel}`,
		`Forbidden/unused file still present: ${rel}`,
	);
}

// 4. Required legal notices
for (const doc of ['COPYRIGHT.md', 'NOTICE.md']) {
	const full = path.join(repoRoot, doc);
	const exists = fs.existsSync(full);
	check(exists, `Present: ${doc}`, `Missing required legal file: ${doc}`);
	if (exists) {
		const txt = fs.readFileSync(full, 'utf8');
		check(
			txt.includes('Fabula-Ultima-Third-Party-Tabletop-License-1.0.pdf'),
			`${doc} cites TPL 1.0 URL`,
			`${doc} missing TPL 1.0 URL`,
		);
		check(
			txt.includes('Shikashi') && txt.includes('7Soul1') && txt.includes('SwisserDev'),
			`${doc} credits Shikashi, 7Soul1, and SwisserDev`,
			`${doc} missing one or more required icon pack attributions`,
		);
	}
}

// 5. Cleanup report must have zero remaining gap-review items
const reportPath = path.join(repoRoot, 'ASSET-CLEANUP-REPORT.json');
check(fs.existsSync(reportPath), 'ASSET-CLEANUP-REPORT.json present', 'Missing ASSET-CLEANUP-REPORT.json');
if (fs.existsSync(reportPath)) {
	const report = JSON.parse(fs.readFileSync(reportPath, 'utf8').replace(/^\uFEFF/, ''));
	const gapCount = Number(report?.summary?.['gap-review'] ?? -1);
	const gapItems = Array.isArray(report?.gapReviewItems) ? report.gapReviewItems.length : -1;
	check(
		gapCount === 0 && gapItems === 0,
		`ASSET-CLEANUP-REPORT.json gap-review = 0 (cc0-gap-filled=${report?.summary?.['cc0-gap-filled'] ?? 0}, deleted=${report?.summary?.deleted ?? 0})`,
		`Unresolved gap-review items remain: summary=${gapCount}, items=${gapItems}`,
	);
}

// 6. Verify CSS accent image path fix & zero external Google Fonts imports
const mainCss = fs.readFileSync(path.join(repoRoot, 'styles/projectfu.css'), 'utf8');
check(
	!mainCss.includes("url('static/ui/logo.png')"),
	'styles/projectfu.css uses corrected relative asset URLs',
	"styles/projectfu.css still has broken url('static/ui/logo.png')",
);
const typoCss = fs.readFileSync(path.join(repoRoot, 'styles/css/utils/typography.css'), 'utf8');
check(
	!typoCss.includes('fonts.googleapis.com'),
	'styles/css/utils/typography.css has zero external Google Fonts imports',
	'styles/css/utils/typography.css still imports fonts.googleapis.com',
);

console.log(`=== Arcane ProjectFU Compliance Audit ===`);
console.log(`PASS: ${ok.length}, FAIL: ${errors.length}`);
if (errors.length > 0) {
	for (const err of errors) console.error(`  [FAIL] ${err}`);
	process.exit(1);
}
console.log('ALL COMPLIANCE GATES PASSED.');
