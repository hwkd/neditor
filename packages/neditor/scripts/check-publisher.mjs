/**
 * Refuses a publish that would freeze `catalog:` into the registry manifest.
 *
 * The four devDependencies are declared with pnpm's workspace-only `catalog:`
 * protocol. `pnpm publish` rewrites those to the real ranges in
 * pnpm-workspace.yaml before packing; `npm publish` does not — it never
 * resolves a range, so the manifest goes to the registry saying
 * `"happy-dom": "catalog:"`, a specifier npm's own parser rejects.
 *
 * Consumers are unaffected, since devDependencies are ignored on an installed
 * package. The damage is to the published artifact: registry UIs and SBOM
 * scanners read a range nothing outside a pnpm workspace can resolve, and npm
 * forbids republishing a version, so it cannot be corrected afterwards.
 *
 * The check is on the user agent rather than on a packed tarball because the
 * tarball is the wrong subject: a pack this script ran itself would be npm's
 * either way. What decides the outcome is which CLI drives the publish, and
 * that is what this reads. It fails closed — an absent user agent is not a
 * pnpm publish.
 *
 * It also refuses a publish whose README pins `@neditor/core@<version>` (the
 * CDN example) to a version other than the manifest's: a stale pin ships in
 * the tarball and tells readers to load an older build.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The `@neditor/core@<version>` pins in `readme` that are not `version`, each
 * as the text found. A pin is the package name, `@`, and a semver-shaped
 * version, with an optional pre-release or build suffix.
 */
export function stalePins(readme, version) {
  const stale = [];

  for (const match of readme.matchAll(/@neditor\/core@(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?)/g)) {
    if (match[1] !== version) {
      stale.push(match[0]);
    }
  }

  return stale;
}

function main() {
  const manifest = JSON.parse(
    readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
  );
  const readme = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');
  const stale = stalePins(readme, manifest.version);

  if (stale.length > 0) {
    console.error(
      [
        '',
        `Refusing to publish: README.md pins a version other than ${manifest.version}.`,
        ...stale.map((pin) => `  stale pin: ${pin}`),
        '',
        `Change each to @neditor/core@${manifest.version}, or publish the version it names.`,
        '',
      ].join('\n'),
    );
    process.exit(1);
  }

  const agent = process.env.npm_config_user_agent ?? '';

  if (!agent.startsWith('pnpm/')) {
    const seen = agent === '' ? '(npm_config_user_agent not set)' : agent;

    console.error(
      [
        '',
        'Refusing to publish: this is not `pnpm publish`.',
        `  saw: ${seen}`,
        '',
        'The devDependencies use pnpm’s `catalog:` protocol. Only pnpm resolves it',
        'at pack time; npm ships the literal string "catalog:" to the registry, and',
        'a published version can never be replaced.',
        '',
        'Run `pnpm publish` from packages/neditor instead.',
        '',
      ].join('\n'),
    );
    process.exit(1);
  }

  console.warn(`publisher: ${agent.split(' ')[0]} — catalog: ranges will be resolved at pack time`);
}

// Only when run as the script, so the check above can be imported and tried.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
