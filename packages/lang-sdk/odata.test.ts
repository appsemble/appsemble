import { describe, expect, it } from 'vitest';

import { parseResourceFilter, processLiteral } from './odata.js';

describe('parseResourceFilter', () => {
  it.each([
    ['$created gt 2020-01-01', '__created__'],
    ["$author/id eq 'a'", '__author__'],
    ["$group/id eq 'a'", '__group__'],
    ['title eq null', 'title'],
  ])('should name the property in %s', (filter, name) => {
    expect(parseResourceFilter(filter).value.left.raw).toBe(name);
  });

  it.each(["'$created'", "'it''s $created'"])('should not change the text %s', (text) => {
    const { right } = parseResourceFilter(`title eq ${text}`).value;
    expect(processLiteral(right)).toBe(text.slice(1, -1).replace("''", "'"));
  });
});

describe('processLiteral', () => {
  it.each(['NaN', 'INF', '2020-02-31', '2020-02-31T12:00:00+02:00'])(
    'should reject the unsupported literal %s',
    (literal) => {
      const { right } = parseResourceFilter(`value eq ${literal}`).value;
      expect(() => processLiteral(right)).toThrow(TypeError);
    },
  );
});
