import { defineMessages } from 'react-intl';
import type { MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly rate: { readonly stars: number | bigint };
  readonly rated: { readonly rating: MessageValue };
}>({
  rate: {
    id: 'studio.fpRDGv',
    defaultMessage: 'Rate {stars, plural, one {# star} other {# stars}}',
  },
  rated: {
    id: 'studio.WUYNud',
    defaultMessage: 'Rated {rating} out of 5',
  },
});
