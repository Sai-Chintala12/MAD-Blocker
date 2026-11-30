// Writes rules/tracking-rules.json from src/shared/tracking.js.   npm run tracking
//   npm run tracking -- --check    fails if the file is out of date (the tests do the same)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildTrackingRules, validateTrackingRules } from '../src/shared/tracking.js';

const file = fileURLToPath(new URL('../rules/tracking-rules.json', import.meta.url));
const rules = buildTrackingRules();
const problems = validateTrackingRules(rules);
if (problems.length > 0) {
  console.error('Not written: the generated rules fail the check:\n  ' + problems.join('\n  '));
  process.exit(1);
}
const text = JSON.stringify(rules, null, 2) + '\n';
if (process.argv.includes('--check')) {
  let current = '';
  try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
  if (current !== text) {
    console.error('rules/tracking-rules.json is out of date. Run:  npm run tracking');
    process.exit(1);
  }
  console.log('tracking-rules.json is up to date');
} else {
  writeFileSync(file, text);
  console.log(`Wrote rules/tracking-rules.json (${rules.length} rules)`);
}
