import { readFile } from 'node:fs/promises';

/**
 * This plugin's version, from its own package.json. A command's `this.config` describes `sf`, the CLI
 * that loaded the plugin, and `npm_package_version` names the project of an npm script, if any.
 */
export async function pluginVersion(): Promise<string> {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return manifest.version;
}
