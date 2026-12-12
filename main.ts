// Token Launch Radar — entrypoint (Node 22+, standard library only).
//
// Reads the sealed DefiLlama snapshot, ranks every protocol that records no
// token and is not a wrapped/staked/bridged product of a traded one, and
// writes the four things the gate reads:
//
//   /output/board.json     the ranked board (rows with implied value + farm plan)
//   /output/data.js        the same board as window.RADAR for the dashboard
//   /output/dashboard/     the static page (board, detail view, filters)
//   /output/screenshots/   board / detail / filtered captures of that page
//   /output/dossier.json   buildDossier's summary, written last, byte-exact
//
// In the grader the snapshot is mounted at /input/snapshot.json and /output
// is writable. Locally:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json
//
// The program is deterministic: same snapshot in, same bytes out. It reads no
// clock, no randomness and no network; the only date it prints is the
// snapshot's own as_of.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** Read `--name value` or `--name=value` from argv, else the fallback. */
function option(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === `--${name}` && i + 1 < argv.length) return argv[i + 1]!;
    if (argv[i]!.startsWith(`--${name}=`)) return argv[i]!.slice(name.length + 3);
  }
  return fallback;
}

/** Copy a directory's plain files (no dotfiles, no subdirectories). */
function copyPlainFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

function fail(message: string): never {
  process.stderr.write(`token-launch-radar: ${message}\n`);
  process.exit(1);
}

const inputArg = option('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  fail(`no snapshot at ${inputFile}; pass --input <snapshot.json|directory>`);
}
const out = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar = buildRadar(snapshot);
const issue = boardIssue(radar.rows, snapshot);
if (issue !== null) fail(`model produced a board the gate refuses: ${issue}`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: radar.rows })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

const dashboardFiles = copyPlainFiles(join(here, 'dashboard'), join(out, 'dashboard'));
if (!dashboardFiles.includes('index.html')) fail('dashboard/index.html is missing');
const screenshots = copyPlainFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (screenshots.length < 3) {
  fail(`screenshots/ holds ${screenshots.length} images; the board, a detail view and a filtered view are required`);
}

// Dossier last: the scorer rebuilds it from /output and compares bytes, so
// nothing may be written after it.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const watchlistCovered = radar.rows.filter((row) => row.watchlist).length;
process.stdout.write(
  [
    `token-launch-radar: snapshot as of ${radar.as_of}, ${radar.protocols_total} protocols`,
    `  board: ${radar.rows.length} pre-token rows, watchlist covered ${watchlistCovered}/${radar.watchlist_size}`,
    `  set aside: ${radar.live_token_size} with a trading token (the comparable set), ${radar.excluded_size} wrapped/staked/bridged products`,
    `  wrote board.json, data.js, dashboard/ (${dashboardFiles.length} files), screenshots/ (${screenshots.length} images), dossier.json to ${out}`,
    '',
  ].join('\n'),
);
