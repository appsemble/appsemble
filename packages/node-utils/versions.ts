import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import faPkg from '@fortawesome/fontawesome-free/package.json' with { type: 'json' };
import bulmaPkg from 'bulma/package.json' with { type: 'json' };

import pkg from './package.json' with { type: 'json' };

const require = createRequire(import.meta.url);

export const { version } = pkg;
export const faVersion = faPkg.version;
// Theme stylesheets are cached under this value, so it changes with Bulma and the form controls.
export const bulmaVersion = createHash('sha256')
  .update(bulmaPkg.version)
  .update(readFileSync(require.resolve('@appsemble/utils/form-controls.css')))
  .digest('hex');
