import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

/**
 * Runs Biome on planted mistakes. The rules for promises need type
 * information and are in nursery, so an upgrade could stop them in silence.
 */
const root = resolve(import.meta.dirname, '../..');
let dir = '';

beforeAll(() => {
  // Inside the project, so that its biome.jsonc applies.
  dir = mkdtempSync(join(root, 'tests/unit/planted-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function lint(code: string): string {
  const file = join(dir, 'planted.ts');
  writeFileSync(file, code);
  const run = spawnSync(
    join(root, 'node_modules/.bin/biome'),
    ['lint', '--error-on-warnings', file],
    { cwd: root, encoding: 'utf8' },
  );
  return `${run.status}\n${run.stdout}${run.stderr}`;
}

const work = 'async function work(): Promise<boolean> {\n  return true;\n}\n';

it('reports a promise that nothing waits for', () => {
  const out = lint(`${work}export function run() {\n  work();\n}\n`);
  expect(out).toMatch(/^1\n/);
  expect(out).toContain('lint/nursery/noFloatingPromises');
});

it('reports a promise used as a condition', () => {
  const out = lint(
    `${work}export function run() {\n  return work() ? 1 : 2;\n}\n`,
  );
  expect(out).toMatch(/^1\n/);
  expect(out).toContain('lint/nursery/noMisusedPromises');
});

it('accepts a promise that is awaited', () => {
  const out = lint(
    `${work}export async function run() {\n  return (await work()) ? 1 : 2;\n}\n`,
  );
  expect(out).toMatch(/^0\n/);
});
