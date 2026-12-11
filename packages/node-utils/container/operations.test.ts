import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';

import { type V1Deployment } from '@kubernetes/client-node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { updateCompanionContainers } from './operations.js';

interface JsonPatchOperation {
  op: 'add' | 'replace';
  path: string;
  value: unknown;
}

type Resource = Record<string, unknown>;

function applyJsonPatch(resource: Resource, operations: JsonPatchOperation[]): Resource {
  const patched = structuredClone(resource);
  for (const { op, path, value } of operations) {
    const keys = path.split('/').slice(1);
    const key = keys.pop()!;
    let parent = patched;
    for (const segment of keys) {
      parent = parent[segment] as Resource;
    }
    if (op === 'replace' && !(key in parent)) {
      throw new Error(`Cannot replace missing ${path}`);
    }
    parent[key] = value;
  }
  return patched;
}

describe('updateCompanionContainers', () => {
  const pdfGenerator = 'registry.gitlab.com/appsemble/core-images/pdf-generator-api:main';
  const oldImage = `${pdfGenerator}@sha256:${'a'.repeat(64)}`;
  const newImage = `${pdfGenerator}@sha256:${'b'.repeat(64)}`;

  // Kubernetes API resources by their URL path
  let resources: Map<string, Resource>;
  let server: Server;
  let kubeconfigDir: string;

  function deployments(): V1Deployment[] {
    return [...resources]
      .filter(([path]) => path.includes('/deployments/'))
      .map(([, deployment]) => deployment);
  }

  beforeEach(async () => {
    resources = new Map();
    server = createServer(async (request, response) => {
      const { pathname } = new URL(request.url!, 'http://localhost');
      const body = await text(request);
      let status = 200;
      let resource: unknown;
      if (request.method === 'GET') {
        resource = {
          items: [...resources]
            .filter(([path]) => path.startsWith(`${pathname}/`))
            .map(([, item]) => item),
        };
      } else if (request.method === 'POST') {
        const created = JSON.parse(body) as { metadata: { name: string } };
        resources.set(`${pathname}/${created.metadata.name}`, created);
        status = 201;
        resource = created;
      } else {
        // Kubernetes applies all operations of a JSON patch, or none.
        try {
          resource = applyJsonPatch(resources.get(pathname)!, JSON.parse(body));
          resources.set(pathname, resource as Resource);
        } catch {
          status = 422;
          resource = { kind: 'Status', status: 'Failure', code: status };
        }
      }
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(resource));
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;

    kubeconfigDir = await mkdtemp(join(tmpdir(), 'kubeconfig-'));
    const kubeconfig = join(kubeconfigDir, 'config');
    await writeFile(
      kubeconfig,
      JSON.stringify({
        apiVersion: 'v1',
        kind: 'Config',
        clusters: [
          {
            name: 'fake',
            cluster: { server: `http://127.0.0.1:${port}`, 'insecure-skip-tls-verify': true },
          },
        ],
        users: [{ name: 'fake', user: {} }],
        contexts: [{ name: 'fake', context: { cluster: 'fake', user: 'fake' } }],
        'current-context': 'fake',
      }),
    );
    vi.stubEnv('KUBECONFIG', kubeconfig);
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('HOST', 'https://appsemble.app');

    await updateCompanionContainers([{ name: 'pdf', image: oldImage, port: 3000 }], 'pdf', '1');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await rm(kubeconfigDir, { recursive: true });
  });

  it('moves a running companion container to the image of the updated definition', async () => {
    await updateCompanionContainers([{ name: 'pdf', image: newImage, port: 3000 }], 'pdf', '1');

    expect(
      deployments().map((deployment) => deployment.spec?.template.spec?.containers[0].image),
    ).toStrictEqual([newImage]);
  });

  it('keeps a running companion container unchanged if the new image is not whitelisted', async () => {
    const [before] = deployments();

    await updateCompanionContainers(
      [{ name: 'pdf', image: 'registry.example.com/pdf-generator-api:main', port: 3000 }],
      'pdf',
      '1',
    );

    expect(deployments()).toStrictEqual([before]);
  });
});
