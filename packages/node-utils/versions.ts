import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import faPkg from '@fortawesome/fontawesome-free/package.json' with { type: 'json' };
import bulmaPkg from 'bulma/package.json' with { type: 'json' };
import { info as sassInfo } from 'sass';

import pkg from './package.json' with { type: 'json' };
import { createVariablesCss, processStyle } from './themeStyle.js';

const require = createRequire(import.meta.url);

export const { version } = pkg;
export const faVersion = faPkg.version;
// Theme stylesheets are cached under this value, so it changes with Bulma, the Sass compiler, the
// stylesheets every theme compiles and the code that generates the rest of a theme stylesheet.
export const bulmaVersion = createHash('sha256')
  .update(bulmaPkg.version)
  .update(sassInfo)
  .update(readFileSync(require.resolve('@appsemble/utils/form-controls.css')))
  .update(readFileSync(require.resolve('@appsemble/utils/theme.scss')))
  .update(processStyle({ displayFontFamily: 'Display' }))
  .update(createVariablesCss({ name: 'value' }))
  .digest('hex');
