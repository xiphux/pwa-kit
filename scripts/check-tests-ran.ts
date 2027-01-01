/**
 * Fails unless Vitest ran every unit test file on disk. A run that finds none
 * fails by itself, but one that finds only some of them passes.
 *
 *   node scripts/check-tests-ran.ts <Vitest's JSON report>
 */
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const report = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as {
  testResults: { name: string }[];
};
const ran = new Set(report.testResults.map(({ name }) => resolve(name)));
const files = globSync('tests/unit/**/*.spec.ts', { cwd: root });
const missed = files.filter((file) => !ran.has(resolve(root, file)));

if (files.length === 0 || missed.length > 0) {
  console.error(`${files.length} test files, of which these did not run:`);
  for (const file of missed) console.error(`  ${file}`);
  process.exit(1);
}
console.log(`All ${files.length} test files ran.`);
