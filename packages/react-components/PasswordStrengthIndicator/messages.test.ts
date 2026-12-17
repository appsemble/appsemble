import { Options } from '@zxcvbn-ts/core';
import { describe, expect, it } from 'vitest';

import { messages } from './messages.js';

describe('messages', () => {
  it('should match core messages', () => {
    const { translations } = new Options();
    const zxcvbnMessages = [
      ...new Set([...Object.keys(translations.suggestions), ...Object.keys(translations.warnings)]),
      'minLength',
      'required',
    ].sort();
    expect(Object.keys(messages).sort()).toStrictEqual(zxcvbnMessages);
  });
});
