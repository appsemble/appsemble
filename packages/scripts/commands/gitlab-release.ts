import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { logger, readData } from '@appsemble/node-utils';
import { type PackageJson } from 'type-fest';

import { getReleaseNotes } from '../lib/changelog.js';
import { type AssetLink, gitlab, type Release } from '../lib/gitlab.js';

export const command = 'gitlab-release';
export const description = 'Create a GitLab release.';

const { CI_COMMIT_TAG, CI_JOB_TOKEN } = process.env;

/**
 * Read `package.json` for all packages in the given directory.
 *
 * @param dirname The directory to read package names from.
 * @returns A list of package.json file contents.
 */
async function readPackages(dirname: string): Promise<PackageJson[]> {
  const packageDirs = await readdir(dirname);
  return Promise.all(
    packageDirs.map(async (name) => {
      const [pkg] = await readData<PackageJson>(join(dirname, name, 'package.json'));
      return pkg;
    }),
  );
}

/**
 * Create a GitLab release.
 */
export async function handler(): Promise<void> {
  const releaseNotes = await getReleaseNotes();
  logger.info('## Release notes');
  logger.info('');
  logger.info(releaseNotes);
  const packages = (await readPackages('packages'))
    .filter((pkg) => !pkg.private)
    .map<AssetLink>(({ name, version }) => ({
      // eslint-disable-next-line @typescript-eslint/naming-convention
      link_type: 'package',
      name: `${name}@${version}`,
      url: `https://www.npmjs.com/package/${name}/v/${version}`,
    }))
    .sort((a, b) => b.name.localeCompare(a.name));
  const blocks = (await readPackages('blocks'))
    .map<AssetLink>(({ name, version }) => ({
      name: `${name}@${version}`,
      url: `https://appsemble.app/en/blocks/${name}/${version}`,
    }))
    .sort((a, b) => b.name.localeCompare(a.name));
  const reportLinks: AssetLink[] = [];
  for (const [filename, name] of [
    ['appsemble-image.cdx.json', 'SBOM (container image)'],
    ['appsemble-dependencies.cdx.json', 'SBOM (npm dependencies)'],
  ]) {
    const path = `packages/generic/sbom/${CI_COMMIT_TAG}/${filename}`;
    await gitlab.put(path, await readFile(filename), {
      headers: {
        authorization: null,
        'content-type': 'application/octet-stream',
        'job-token': CI_JOB_TOKEN,
      },
    });
    reportLinks.push({
      // eslint-disable-next-line @typescript-eslint/naming-convention
      direct_asset_path: `/${filename}`,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      link_type: 'package',
      name,
      url: gitlab.getUri({ url: path }),
    });
  }
  logger.info('Creating GitLab release');
  await gitlab.post('releases', {
    // eslint-disable-next-line @typescript-eslint/naming-convention
    tag_name: CI_COMMIT_TAG,
    description: releaseNotes,
    assets: {
      links: [
        ...packages,
        ...blocks,
        ...reportLinks,
        {
          // eslint-disable-next-line @typescript-eslint/naming-convention
          link_type: 'image',
          name: `appsemble/appsemble#${CI_COMMIT_TAG}`,
          url: 'https://hub.docker.com/r/appsemble/appsemble',
        },
      ],
    },
  } as Release);
  logger.info('Successfully created GitLab release');
}
