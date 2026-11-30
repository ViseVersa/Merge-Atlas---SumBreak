/**
 * Publishes the production build to GitHub Pages.
 *
 *   npm run deploy
 *
 * Rebuilds, then replaces the contents of the `gh-pages` branch on `origin`
 * with the `dist` folder. GitHub Pages serves that branch. The build uses
 * relative asset paths (`base: './'` in vite.config.ts), so it works from the
 * repository's sub-path without further configuration.
 */
import { execSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit' });
const read = (cmd, cwd = root) => execSync(cmd, { cwd }).toString().trim();

const remote = read('git remote get-url origin');
const sha = read('git rev-parse --short HEAD');

run('npm run build');

// Pages must serve the files as they are (no Jekyll processing).
writeFileSync(resolve(dist, '.nojekyll'), '');

// `dist` is git-ignored, so it gets a throwaway repository of its own for the push.
const scratch = resolve(dist, '.git');
rmSync(scratch, { recursive: true, force: true });
try {
  run('git init -q -b gh-pages', dist);
  run('git add -A', dist);
  run(`git commit -q -m "Deploy ${sha}"`, dist);
  // gh-pages only ever holds the latest build, so replacing it is intended.
  run(`git push -f "${remote}" gh-pages`, dist);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log(`\nPublished build ${sha} to the gh-pages branch of ${remote}`);
