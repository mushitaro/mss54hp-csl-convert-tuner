/**
 * Puts MAIN on the STAGING URL, without main knowing anything about it.
 *
 * `mss54hp-csl-convert-tuner-staging.pages.dev` — its own Pages project, so that its URL, its
 * install and its home-screen label are all separate from the development build's. What lands
 * there is the release candidate: whatever `main` holds right now, byte for byte, so it can be
 * opened on a phone before it becomes the release.
 *
 * It needs no D1 and no secret: the project is a static host and creating one is the whole setup.
 *
 * ## The cwd is load-bearing, and it was wrong
 *
 * This script used to run the final `wrangler pages deploy` from ITS OWN directory — the development
 * worktree. `wrangler pages deploy <dir>` uploads the directory you name, but it compiles Pages
 * Functions from `./functions` relative to its CWD, which is somewhere else entirely. So every
 * staging deploy shipped main's static export together with DEVELOPMENT's sync API.
 *
 * That was not theoretical. Measured 2026-08-27, before the fix:
 *
 *   503  https://mss54hp-csl-convert-tuner-staging.pages.dev/api/sessions
 *   401  https://mss54hp-csl-convert-tuner-preview.pages.dev/api/sessions
 *
 * ACW's 401 is the endpoint working — it wants its upload token. Staging's 503 is the same
 * endpoint deployed onto a project with no D1 bound, failing at the first query. A static site with
 * no functions would have answered 404.
 *
 * Two things were wrong with that, and the smaller one is the broken endpoint. `sessionSync` is
 * `preview-only` BY DECISION, not by immaturity: production's privacy policy says sessions never
 * leave the device, and `verify:features` asserts the stage because that sentence depends on it.
 * The release candidate was carrying the half of the feature that sentence is about.
 *
 * The header's old claim — "main has no functions/, so there is nothing to bind" — was reasoning
 * about the wrong directory. It never mattered what main had.
 *
 * So: wrangler runs in MAIN, and the check below refuses outright if a `functions/` ever appears
 * there. A release candidate that quietly grows a backend is exactly what this URL exists to catch.
 *
 * ## Why this script exists rather than a line in package.json
 *
 * Because main cannot deploy itself and must not learn how. It has no `wrangler.jsonc`, no deploy
 * script and no branding step — it is the production source and the operator asked for it to stay
 * exactly that. So the tooling lives HERE, on the development branch, and reaches across into
 * main's worktree to build it.
 *
 * ## The three steps, and why they are three
 *
 *   1. `npm run build`   in main's worktree — whole, as GitHub Pages runs it, so what staging shows is
 *                        what a push would publish: main's own build decides that the calibration
 *                        definition stays out, and ends by checking that it did.
 *   2. `brand-preview`   over that export — S CSL TUNER, "— STAGING", the M ICON dev set, variant
 *                        `staging` — then `check-branding` reads it back.
 *   3. `gen-sw`          in main's worktree, AGAIN — it names the service worker's cache after a hash
 *                        of the export, and step 2 has just changed the export. Without it the next
 *                        deploy differing only in branding would share a cache name and be served the
 *                        previous one's assets.
 *
 * Until 2026-12-29 this ran `next build` itself and then the rest of main's steps one by one, read out
 * of main's `build` script. That went wrong twice: it dropped `build-id` when main gained it (measured
 * 2026-08-27: staging carried no build id), and it would have put the definition on staging once
 * main's build left it out.
 *
 * Nothing is written into main's tree except `out/`, which is gitignored.
 *
 * ## What it does NOT do
 *
 * It does not touch `mss54hp-csl-convert-tuner.tsunagi.app`. That is GitHub Pages, deployed from
 * main by `.github/workflows/deploy.yml` on push, and this script has no path to it.
 *
 * Usage: npm run deploy:staging
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** main's worktree. `git worktree add ../E46M3CSL_TuningTool-main main` if it is not there. */
const MAIN = resolve(process.cwd(), '..', 'E46M3CSL_TuningTool-main');
const PROJECT = 'mss54hp-csl-convert-tuner-staging';
/** The project's production branch, so the deploy lands on the bare apex rather than an alias. */
const BRANCH = 'main';
/** The environment's variant. brand-preview.mjs writes it to `app-variant` and looks its label up in
 *  brand-label.mjs (STAGING, so S CSL TUNER). Not `preview`: that one belongs to the development
 *  build. */
const VARIANT = 'staging';

const run = (cmd, args, cwd) => {
    console.log(`\n$ ${cmd} ${args.join(' ')}${cwd === process.cwd() ? '' : `    (in ${cwd})`}`);
    execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
};

if (!existsSync(MAIN)) {
    console.error(`No worktree at ${MAIN}.\n`
        + `Create one with:  git worktree add "${MAIN}" main && cd "${MAIN}" && npm ci`);
    process.exit(1);
}
if (!existsSync(resolve(MAIN, 'node_modules'))) {
    console.error(`${MAIN} has no node_modules. Run \`npm ci\` there first.`);
    process.exit(1);
}

// What is actually about to be published, said out loud. A release candidate deployed from a stale
// worktree is the failure this line exists to make visible.
const head = execFileSync('git', ['-C', MAIN, 'log', '-1', '--format=%h %s'], { encoding: 'utf8' }).trim();
const branch = execFileSync('git', ['-C', MAIN, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
console.log(`Publishing ${branch} @ ${head}\n  -> https://${PROJECT}.pages.dev`);
if (branch !== 'main') {
    console.error(`\nThat worktree is on '${branch}', not main. Refusing.`);
    process.exit(1);
}

// A release candidate must be static. If main ever carries a `functions/`, wrangler would compile
// and publish it onto a project with no bindings — which is how the 503 above came to exist, only
// this time it would be main's own doing and would survive to production's repository.
if (existsSync(resolve(MAIN, 'functions'))) {
    console.error('');
    console.error(`${MAIN} carries a functions/ directory.`);
    console.error('Staging is main, unmodified, and main is a static export — Pages Functions');
    console.error('there would publish an API onto a project with no D1 bound. Take it out of');
    console.error('main, or change this script deliberately. Refusing.');
    process.exit(1);
}

run('npm', ['run', 'build'], MAIN);
run('node', [resolve('scripts', 'brand-preview.mjs'), resolve(MAIN, 'out'), VARIANT], process.cwd());
run('node', [resolve('scripts', 'check-branding.mjs'), resolve(MAIN, 'out'), VARIANT], process.cwd());
run('node', [resolve(MAIN, 'scripts', 'gen-sw.mjs')], MAIN);
// In MAIN, not here — see the header. Everything wrangler needs is on the command line, so it
// wants no `wrangler.jsonc`, and finding none is the correct outcome rather than a missing step.
// wrangler itself, and its login, are this worktree's (scripts/wrangler.mjs) — main has neither.
run('node', [resolve('scripts', 'wrangler.mjs'), 'pages', 'deploy', resolve(MAIN, 'out'),
    '--project-name', PROJECT, '--branch', BRANCH], MAIN);
