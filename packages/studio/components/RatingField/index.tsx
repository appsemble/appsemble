import { FormComponent } from '@appsemble/react-components';
import { type ComponentPropsWithoutRef, forwardRef, type ReactNode, useId } from 'react';

import { StarRating } from '../StarRating/index.js';

type RatingFieldProps = ComponentPropsWithoutRef<typeof StarRating> &
  Omit<ComponentPropsWithoutRef<typeof FormComponent>, 'children' | 'labelId'>;

/**
 * A star rating component wrapped in a form field.
 *
 * This makes the star rating compatible with our form layouts.
 */
export const RatingField = forwardRef<never, RatingFieldProps>(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  ({ count, name, onChange, value, ...props }, ref): ReactNode => {
    const labelId = useId();

    return (
      <FormComponent labelId={labelId} {...props}>
        <StarRating
          aria-labelledby={labelId}
          count={count}
          name={name}
          onChange={onChange}
          value={value}
        />
      </FormComponent>
    );
  },
);
