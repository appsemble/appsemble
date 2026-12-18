import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly title: NoMessageValues;
  readonly noResultsFound: NoMessageValues;
  readonly minCharLength: NoMessageValues;
  readonly searching: { readonly cleanedNeedle: MessageValue };
}>({
  title: {
    id: 'studio.xmcVZ0',
    defaultMessage: 'Search',
  },
  noResultsFound: {
    id: 'studio.hX5PAb',
    defaultMessage: 'No results found',
  },
  minCharLength: {
    id: 'studio.xHhWgf',
    defaultMessage: 'You need at least 3 characters to start searching',
  },
  searching: {
    id: 'studio.sZBZsJ',
    defaultMessage: 'Searching for: {cleanedNeedle}',
  },
});
