import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { type AppDefinition } from '@appsemble/lang-sdk';
import { PredefinedOrganizationRole, type Resource as ResourceType } from '@appsemble/types';
import { type AxiosResponse } from 'axios';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { App, Organization, OrganizationMember } from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { authorizeStudio, createTestUser } from '../../../../utils/test/authorization.js';

const contract = JSON.parse(
  readFileSync(
    new URL('../../../../../lang-sdk/__fixtures__/resourceContract.json', import.meta.url),
    'utf8',
  ),
);

let url: string;

beforeAll(async () => {
  setArgv({ host: 'http://localhost', secret: 'test' });
  await setTestApp(await createServer());
});

beforeEach(async () => {
  await Organization.create({ id: 'testorganization', name: 'Test' });
  const app = await App.create({
    definition: {
      name: 'Test App',
      defaultPage: 'Test',
      resources: { item: { schema: contract.schema } },
      pages: [{ name: 'Test', blocks: [] }],
    } as AppDefinition,
    path: 'test-app',
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
    OrganizationId: 'testorganization',
  });
  url = `/api/apps/${app.id}/resources/item`;
});

describe.each([false, true])('resource contract (client-generated IDs: %s)', (uuid) => {
  beforeEach(async () => {
    if (uuid) {
      const user = await createTestUser();
      await OrganizationMember.create({
        UserId: user.id,
        OrganizationId: 'testorganization',
        role: PredefinedOrganizationRole.Maintainer,
      });
      authorizeStudio();
    }
  });

  function createResource(resource: Record<string, unknown>): Promise<AxiosResponse<ResourceType>> {
    return uuid
      ? request.put<ResourceType>(`${url}/${randomUUID()}`, resource, {
          headers: { 'If-None-Match': '*' },
        })
      : request.post<ResourceType>(url, resource);
  }

  it('should answer every query', async () => {
    for (const resource of contract.resources) {
      const response = await createResource(resource);
      expect(response.status).toBe(201);
    }
    const query = async (params: Record<string, unknown>): Promise<unknown> => {
      const { data, status } = await request.get<ResourceType[]>(url, { params });
      return status === 200 ? data.map(({ name }) => name) : status;
    };

    const answers: Record<string, unknown[]> = {
      filters: [],
      queries: [],
      selections: [],
      invalidQueries: [],
    };
    for (const { filter } of contract.filters) {
      const names = await query({ $filter: filter, $orderby: 'name' });
      const count = await request.get(`${url}/$count`, { params: { $filter: filter } });
      answers.filters.push({ filter, names, count: count.data });
    }
    for (const { params } of contract.queries) {
      answers.queries.push({ params, names: await query(params) });
    }
    for (const { select } of contract.selections) {
      const params = { $select: select, $orderby: 'name', $top: 1 };
      const { data } = await request.get(url, { params });
      answers.selections.push({ select, resource: data[0] });
    }
    for (const params of contract.invalidQueries) {
      answers.invalidQueries.push([params, await query(params)]);
    }

    expect(answers).toStrictEqual({
      filters: contract.filters.map(({ filter, names }: any) => ({
        filter,
        names,
        count: names.length,
      })),
      queries: contract.queries,
      selections: contract.selections,
      invalidQueries: contract.invalidQueries.map((params: unknown) => [params, 400]),
    });
  });

  it.each<[string, any]>(contract.writes.map((write: any) => [write.title, write]))(
    'should hold when a client %s',
    async (title, { create, patch, result, status, update }) => {
      let response = await createResource(create);
      if (patch) {
        response = await request.patch(`${url}/${response.data.id}`, patch);
      } else if (update) {
        response = await request.put(`${url}/${response.data.id}`, update);
      }
      expect(response.status).toBe(status ?? (patch || update ? 200 : 201));

      const { data } = await request.get<ResourceType[]>(url);
      expect(data.map(({ $created, $updated, id, ...resource }) => resource)).toStrictEqual(
        result ? [result] : [],
      );
    },
  );
});
