import { type Writable } from 'node:stream';

import { CoreV1Api, Log } from '@kubernetes/client-node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getLogs } from './logs.js';

describe('getLogs', () => {
  beforeEach(() => {
    vi.spyOn(CoreV1Api.prototype, 'listNamespacedPod').mockResolvedValue({
      items: [
        {
          metadata: { name: 'appsemble-7d9f8', ownerReferences: [{ kind: 'ReplicaSet' }] },
          status: { phase: 'Running' },
        },
      ],
    } as Awaited<ReturnType<CoreV1Api['listNamespacedPod']>>);
    vi.spyOn(Log.prototype, 'log').mockImplementation(
      (namespace: string, podName: string, containerName: string, stream: Writable) => {
        stream.end(
          [
            '2026-12-01 10:00:00 [verbose]: Deployment api-foo-1 scaled to 1 replicas successfully',
            '2026-12-01 10:00:01 [verbose]: Deployment api-foo-12 scaled to 1 replicas successfully',
            '2026-12-01 10:00:02 [verbose]: Scaling deployment api-foo-1-bar-5 to 0 replicas ...',
            "2026-12-01 10:00:03 [silly]: Deleting deployment 'api-foo-1' from namespace companion-containers-appsemble ...",
            '2026-12-01 10:00:04 [verbose]: Forwarding request to http://api-foo-1.companion-containers-appsemble.svc.cluster.local/status',
          ].join('\n'),
        );
        return Promise.resolve(new AbortController());
      },
    );
  });

  it('should only return Appsemble log lines about the requested deployment', async () => {
    const logs = await getLogs('api-foo-1', true);

    expect(logs).toStrictEqual([
      {
        fromAppsemble: true,
        entries: [
          '2026-12-01 10:00:00 [verbose]: Deployment api-foo-1 scaled to 1 replicas successfully',
          "2026-12-01 10:00:03 [silly]: Deleting deployment 'api-foo-1' from namespace companion-containers-appsemble ...",
          '2026-12-01 10:00:04 [verbose]: Forwarding request to http://api-foo-1.companion-containers-appsemble.svc.cluster.local/status',
        ],
      },
    ]);
  });
});
