import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer, createTestUser, models, setArgv } from '@appsemble/server';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { setTestApp } from 'axios-test-instance';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';

import { initAxios } from '../../lib/initAxios.js';
import { authorizeCLI } from '../../lib/testUtils.js';
import { handler } from './import.js';

const { App, BlockVersion, Organization, OrganizationMember } = models;

describe('app import', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'appsemble-import-'));
  });

  afterEach(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('should import an app into the organization', async () => {
    setArgv({ host: 'http://localhost', secret: 'test', aesSecret: 'testSecret' });
    const testApp = await setTestApp(await createServer());
    const remote = testApp.defaults.baseURL!;
    initAxios({ remote });
    const user = await createTestUser();
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    await OrganizationMember.create({
      OrganizationId: 'testorganization',
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });
    await Organization.create({ id: 'appsemble', name: 'Appsemble' });
    await BlockVersion.create({ name: 'test', OrganizationId: 'appsemble', version: '0.0.0' });
    const zip = new JSZip();
    zip.file(
      'app-definition.yaml',
      stringify({
        name: 'Imported App',
        defaultPage: 'Test Page',
        pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
      }),
    );
    const path = join(directory, 'app.zip');
    await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }));

    await handler({
      clientCredentials: await authorizeCLI('apps:write', testApp),
      organization: 'testorganization',
      path,
      remote,
    } as Parameters<typeof handler>[0]);

    const apps = await App.findAll({ attributes: ['OrganizationId', 'definition'] });
    expect(apps.map((app) => [app.OrganizationId, app.definition.name])).toStrictEqual([
      ['testorganization', 'Imported App'],
    ]);
  });
});
