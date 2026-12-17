import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly jsonError: NoMessageValues;
  readonly yamlError: { readonly error: MessageValue };
  readonly remapperError: { readonly error: MessageValue };
  readonly showEditor: NoMessageValues;
  readonly hideEditor: NoMessageValues;
}>({
  jsonError: {
    id: 'studio.BdFDsh',
    defaultMessage: 'JSON error: The input value is not valid JSON.',
  },
  yamlError: {
    id: 'studio.3jkGv6',
    defaultMessage: 'YAML error: {error}',
  },
  remapperError: {
    id: 'studio.VT5lYT',
    defaultMessage: 'Remapper: {error}',
  },
  showEditor: {
    id: 'studio.7G12zF',
    defaultMessage: 'Show editor',
  },
  hideEditor: {
    id: 'studio.Hd2z8z',
    defaultMessage: 'Hide editor',
  },
});
