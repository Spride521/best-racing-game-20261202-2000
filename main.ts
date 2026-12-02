// Dustline GP — the hand-in program (Node 22, standard library only).
// It copies game/ and screenshots/ from beside this file to /output and
// writes /output/dossier.json with the vendored make.fun library, the
// summary the judge reads. Outside the grader, MAKEFUN_OUTPUT_DIR stands
// in for /output:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// The output is built in a fresh staging directory and validated first;
// only then does it replace the previous submission. Rebuilding into the
// old output used to merge into it, so a deleted source file survived in
// the submission — and a failed dossier build left the old dossier.json
// standing. Neither can happen now: a failed build leaves /output
// untouched, and a successful one replaces its contents wholesale (the
// /output directory itself is never removed, only emptied and refilled).
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const staging = `${out}.staging`;

rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
cpSync(join(here, 'game'), join(staging, 'game'), { recursive: true });
mkdirSync(join(staging, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(staging, 'screenshots'), { recursive: true });
}

// The scorer's own caps: game/ at most 993 entries and 48 MiB, index.html at
// most 1 MiB, at most 4 screenshots of 256 KiB each, dossier text 160 KiB.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

let dossier;
try {
  dossier = buildDossier(staging, caps);
} catch (err) {
  rmSync(staging, { recursive: true, force: true });
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}

if (dossier !== undefined) {
  writeFileSync(join(staging, 'dossier.json'), dossier);
  // Swap the fresh output in: empty /output, then move the staged files
  // over, so nothing stale survives from an earlier submission.
  mkdirSync(out, { recursive: true });
  for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true, force: true });
  for (const name of readdirSync(staging)) renameSync(join(staging, name), join(out, name));
  rmSync(staging, { recursive: true, force: true });
  console.log(`dossier written: ${join(out, 'dossier.json')}`);
}
