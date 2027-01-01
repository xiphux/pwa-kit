/**
 * Checks the package as others will install it: packs it, lints the tarball,
 * installs it into an empty project, and there imports and measures every entry.
 *
 *   pnpm build && pnpm check:package
 */
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

/** For each page and worker entry: minified and compressed. */
const MAX_BYTES = 3 * 1024;

const root = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'pwa-kit-pack-'));
const problems: string[] = [];

function run(command: string, args: string[], cwd = root) {
  execFileSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
}

function attempt(what: string, check: () => void) {
  console.log(`\n== ${what}`);
  try {
    check();
  } catch {
    problems.push(what);
  }
}

async function measure(entry: string, installed: string) {
  const { outputFiles } = await build({
    stdin: {
      contents: `export * from '${entry}';`,
      resolveDir: installed,
    },
    bundle: true,
    format: 'esm',
    minify: true,
    write: false,
  });
  const bytes = gzipSync(outputFiles[0]?.contents ?? '').length;
  console.log(`${entry}: ${bytes} bytes compressed`);
  if (bytes > MAX_BYTES) problems.push(`${entry} is over ${MAX_BYTES} bytes`);
}

try {
  run('pnpm', ['pack', '--pack-destination', work]);
  const tarball = join(
    work,
    readdirSync(work).find((file) => file.endsWith('.tgz')) ?? '',
  );
  const bin = (name: string) => join(root, 'node_modules/.bin', name);
  attempt('publint', () => run(bin('publint'), [tarball, '--strict']));
  // The package is ESM only, so the profile leaves out what only CommonJS needs.
  attempt('attw', () => run(bin('attw'), ['--profile', 'esm-only', tarball]));

  const installed = join(work, 'node_modules/@xiphux/pwa-kit');
  mkdirSync(installed, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', installed, '--strip-components=1']);
  const manifest = JSON.parse(
    readFileSync(join(installed, 'package.json'), 'utf8'),
  ) as { name: string; exports: object };
  const entries = Object.keys(manifest.exports)
    .filter((path) => path !== './package.json')
    .map((path) => manifest.name + path.slice(1));

  for (const entry of entries) {
    attempt(`import ${entry}`, () =>
      run(
        process.execPath,
        ['--input-type=module', '-e', `await import('${entry}')`],
        work,
      ),
    );
  }
  console.log('\n== size');
  for (const entry of entries.filter((name) => !name.endsWith('/server'))) {
    await measure(entry, work);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(`\nFailed: ${problems.join(', ')}`);
  process.exit(1);
}
