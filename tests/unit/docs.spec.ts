import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** Each entry point, and the page that documents it. */
it.each([
  ['src/push/browser', 'push-browser'],
  ['src/push/worker', 'push-worker'],
  ['src/push/server', 'push-server'],
  ['src/update/browser', 'update'],
  ['src/update/worker', 'update'],
])('every export of %s is in the reference', (entry, page) => {
  const reference = read(`docs/reference/${page}.md`);
  const source = read(`${entry}/index.ts`);
  const names = [
    ...[...source.matchAll(/export (?:type )?\{([^}]+)\}/g)].flatMap(
      ([, list = '']) => list.split(',').map((name) => name.trim()),
    ),
    ...[...source.matchAll(/export (?:function|interface) (\w+)/g)].map(
      ([, name = '']) => name,
    ),
  ].filter(Boolean);
  expect(names).not.toHaveLength(0);
  const missing = names.filter(
    (name) => !new RegExp(`\\b${name}\\b`).test(reference),
  );
  expect(missing).toEqual([]);
});

/** GitHub's anchor for a heading. */
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replaceAll(' ', '-');

const anchors = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/^#+ (.+)$/gm)].map(
    ([, heading = '']) => anchor(heading),
  );

it.each([
  'README.md',
  'CHANGELOG.md',
  ...globSync(['docs/**/*.md', 'tests/device/*.md'], { cwd: root }),
])('every link in %s leads somewhere', (page) => {
  const broken = [...read(page).matchAll(/\]\((?!https?:)([^)]+)\)/g)]
    .map(([, link = '']) => link)
    .filter((link) => {
      const [path = '', hash] = link.split('#');
      const file = path ? join(root, dirname(page), path) : join(root, page);
      if (!existsSync(file)) return true;
      return hash !== undefined && !anchors(file).includes(hash);
    });
  expect(broken).toEqual([]);
});
