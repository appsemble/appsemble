// eslint-disable-next-line unicorn/import-style
import crypto from 'node:crypto';

import { request, setTestApp } from 'axios-test-instance';
import Koa from 'koa';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { studioRouter } from './index.js';
import { setArgv } from '../../utils/argv.js';

beforeAll(async () => {
  setArgv({ host: 'https://app.example:9999' });
  const app = new Koa();
  app.use(studioRouter);
  await setTestApp(app);
});

beforeEach(() => {
  vi.spyOn(crypto, 'randomBytes').mockImplementation((size) => Buffer.alloc(size));
});

it('should serve the studio index page with correct headers', async () => {
  setArgv({
    host: 'http://localhost:9999',
  });
  const response = await request.get('/');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response).toMatchInlineSnapshot(`
    HTTP/1.1 200 OK
    Content-Security-Policy: base-uri 'self'; connect-src *; default-src 'self'; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'none' http://localhost:9999; frame-src *.localhost:9999 http://localhost:9999; img-src * blob: data:; object-src 'none'; script-src 'nonce-AAAAAAAAAAAAAAAAAAAAAA==' 'self' 'sha256-5mi8ajC8h68MD7GxJelaANikcCXg0uGeBLMt22jg0H8=' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com
    Content-Type: text/html; charset=utf-8
    Referrer-Policy: strict-origin-when-cross-origin

    {
      "data": {
        "nonce": "AAAAAAAAAAAAAAAAAAAAAA==",
        "settings": "<script>window.settings={"enableRegistration":true,"logins":[],"customDomainAppCollection":null,"uploadChunkSize":8388608}</script>",
      },
      "filename": "studio/index.html",
    }
  `);
});

it('should pass login options from argv to the studio', async () => {
  setArgv({
    disableRegistration: true,
    host: 'http://localhost:9999',
    gitlabClientId: 'GitLab secret',
    googleClientId: 'Google secret',
    sentryDsn: 'https://secret@sentry.io/42',
    sentryAllowedDomains: '*',
  });
  const response = await request.get('/');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response).toMatchInlineSnapshot(`
    HTTP/1.1 200 OK
    Content-Security-Policy: base-uri 'self'; connect-src *; default-src 'self' https://sentry.io; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'none' http://localhost:9999; frame-src *.localhost:9999 http://localhost:9999; img-src * blob: data:; object-src 'none'; report-uri https://sentry.io/api/42/security/?sentry_key=secret; script-src 'nonce-AAAAAAAAAAAAAAAAAAAAAA==' 'self' 'sha256-VQcaa/D0gX6sXnQKOs/O7NSv2Io6Uemf5gzSYj/3ZdY=' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com
    Content-Type: text/html; charset=utf-8
    Referrer-Policy: strict-origin-when-cross-origin

    {
      "data": {
        "nonce": "AAAAAAAAAAAAAAAAAAAAAA==",
        "settings": "<script>window.settings={"enableRegistration":false,"logins":[{"authorizationUrl":"https:\\u002F\\u002Fgitlab.com\\u002Foauth\\u002Fauthorize","clientId":"GitLab secret","icon":"gitlab","name":"GitLab","scope":"email openid profile"},{"authorizationUrl":"https:\\u002F\\u002Faccounts.google.com\\u002Fo\\u002Foauth2\\u002Fauth","clientId":"Google secret","icon":"google","name":"Google","scope":"email openid profile"}],"sentryDsn":"https:\\u002F\\u002Fsecret@sentry.io\\u002F42","customDomainAppCollection":null,"uploadChunkSize":8388608}</script>",
      },
      "filename": "studio/index.html",
    }
  `);
});
