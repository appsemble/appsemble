# ![](https://gitlab.com/appsemble/appsemble/-/raw/0.42.9/config/assets/logo.svg) Appsemble App Service Worker

> Service worker for Appsemble apps

[![GitLab CI](https://gitlab.com/appsemble/appsemble/badges/0.42.9/pipeline.svg)](https://gitlab.com/appsemble/appsemble/-/releases/0.42.9)
[![Prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://prettier.io)

## Table of Contents

- [Usage](#usage)
- [License](#license)

## Usage

This internal package is responsible for making Appsemble apps work offline.

Responses are stored in separate caches, so an app member never gets the responses of someone else:

| Cache                   | Contents                                                       | Deleted when                               |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------------ |
| `appsemble`             | The app itself: pages, blocks, styles, messages and its assets | The Appsemble version changes              |
| `appsemble-guest`       | Resources and assets requested without a session               | The Appsemble version changes              |
| `appsemble-member-{id}` | Resources and assets requested by an app member                | The session ends or another one is started |

The app creates and deletes the cache of an app member using the functions in
[`memberCache.ts`](memberCache.ts). If the server is temporarily unavailable, the app member keeps
using the app with the stored responses, also after a restart.

A resource request holds the access token of an app member, or an unsigned token that only names
them if the app has none, but the request of an image does not. Every tab therefore holds a shared
[web lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API) with its cache name and service
worker client id. Assets use the cache of the requesting tab.

## License

[LGPL-3.0-only](https://gitlab.com/appsemble/appsemble/-/blob/0.42.9/LICENSE.md) ©
[Appsemble](https://appsemble.com)
