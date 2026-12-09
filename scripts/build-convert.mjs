// Builds p2r3/convert (src/convert/, a git subtree that is never edited) and installs the result
// into public/convert/, where the app loads it from (see src/imageSource/convertAdapter.js).
//
//   node scripts/build-convert.mjs [--skip-install] [--skip-cache]
//   bun run build:convert
//
// Needs bun (https://bun.sh), which convert's own build uses. Run it once, and again after
// src/convert/ is updated. It takes a while: convert's prebuilt tools are downloaded and its
// format list is generated in a headless browser (puppeteer).
//
//   1. bun install                       convert's dependencies
//   2. bun run build:assemble --all      downloads its third-party sources and PATCHES them (see below)
//   3. bun run build                     convert's own build (assemble, tsc, vite build) -> src/convert/dist
//   4. bun run cache:build               dist/cache.json: its list of formats, so it starts in a second instead of a minute
//   5. copy dist -> public/convert       (+ ready.json, which tells the app that the converter exists)
//
// Why step 2 is separate, and why git is told not to look above src/convert/:
// convert patches the sources it downloads with `git apply --directory=built/<name>`, run in
// src/convert/. That is fine in convert's own repo. Here src/convert/ is a folder inside OUR repo,
// and git apply then silently SKIPS every patch that is not inside the folder it was started in
// ("Skipped patch ...", exit code 0). The sources stay unpatched and the vite build fails with
// errors like `"SimpleTTS" is not exported by "built/espeakng.js/js/espeakng-simple.js"`.
// GIT_CEILING_DIRECTORIES stops git from finding our repo, so it behaves as in convert's own.
// A requirement that was assembled unpatched looks "up to date" to convert (its hash only covers
// the inputs), so the first run after this fix assembles everything again with --force.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const convertDir = join(root, 'src', 'convert');
const distDir = join(convertDir, 'dist');
const outDir = join(root, 'public', 'convert');
const args = new Set(process.argv.slice(2));

// git must not find our repository above src/convert/ (see the comment at the top)
const env = { ...process.env, GIT_CEILING_DIRECTORIES: join(root, 'src') };

// written after an assemble that went through with the fix, so that --force is only needed once
const assembledMarker = join(convertDir, '.cache', 'assembled-outside-parent-repo');

// Two outputs that only exist if their patch was applied (convert's recipe/*/esm.patch and export.patch).
const PATCH_CHECKS = [
  { file: 'built/espeakng.js/js/espeakng-simple.js', text: 'export const SimpleTTS' },
  { file: 'built/rpgmvp-decrypter/scripts/Decrypter.js', text: 'export function Decrypter' },
];

function fail(message) {
  console.error(`\nbuild-convert: ${message}`);
  process.exit(1);
}

function run(command, commandArgs, { allowFailure = false } = {}) {
  console.log(`\n> ${command} ${commandArgs.join(' ')}   (in src/convert)`);
  const result = spawnSync(command, commandArgs, { cwd: convertDir, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error || result.status !== 0) {
    if (allowFailure) return false;
    fail(`"${command} ${commandArgs.join(' ')}" failed.`);
  }
  return true;
}

if (!existsSync(join(convertDir, 'package.json'))) fail('src/convert/ is missing (it is a git subtree of p2r3/convert).');
if (spawnSync('bun', ['--version'], { shell: process.platform === 'win32' }).status !== 0) {
  fail('bun is not installed. Get it from https://bun.sh, convert is built with it.');
}

if (!args.has('--skip-install')) run('bun', ['install', '--frozen-lockfile']);

// 2. assemble first (and again with --force the first time, see above), then check that the patches went in
const assembleArgs = ['run', 'build:assemble', '--all'];
if (args.has('--force') || !existsSync(assembledMarker)) assembleArgs.push('--force');
run('bun', assembleArgs);
for (const { file, text } of PATCH_CHECKS) {
  const path = join(convertDir, file);
  if (!existsSync(path) || !readFileSync(path, 'utf8').includes(text)) {
    fail(`src/convert/${file} was not patched ("${text}" is missing), so the build would fail.\n`
      + 'git apply probably skipped the patches. Is git installed and on the PATH? '
      + 'Try again with --force; if it still fails, delete src/convert/built and src/convert/.cache and run this again.');
  }
}
mkdirSync(dirname(assembledMarker), { recursive: true });
writeFileSync(assembledMarker, new Date().toISOString());

run('bun', ['run', 'build']);

let hasCache = false;
if (!args.has('--skip-cache')) {
  run('bun', ['run', 'cache:build'], { allowFailure: true });
  hasCache = existsSync(join(distDir, 'cache.json'));
  if (!hasCache) console.warn('\nbuild-convert: no cache.json (puppeteer failed?). The converter still works, but its first start is slow.');
}

if (!existsSync(join(distDir, 'index.html'))) fail('the build produced no src/convert/dist/index.html.');

rmSync(outDir, { recursive: true, force: true });
cpSync(distDir, outDir, { recursive: true });
writeFileSync(join(outDir, 'ready.json'), JSON.stringify({ builtAt: new Date().toISOString(), hasCache }, null, 2));
console.log(`\nbuild-convert: done. The converter is in public/convert/ (cache.json: ${hasCache ? 'yes' : 'no'}).`);
