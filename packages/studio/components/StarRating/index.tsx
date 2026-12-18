import { Icon } from '@appsemble/react-components';
import classNames from 'classnames';
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { FormattedNumber, useIntl } from 'react-intl';

import styles from './index.module.css';
import { messages } from './messages.js';

export interface StarRatingProps {
  /**
   * The id of the element that names the rating if it is interactive.
   */
  readonly 'aria-labelledby'?: string;

  /**
   * An optional additional class name to add to the root element.
   */
  readonly className?: string;

  /**
   * An optional rating count.
   *
   * This will be rendered wrapped in brackets after the stars.
   */
  readonly count?: number;

  /**
   * The name for the radio buttons.
   *
   * This is useful if the component is used as a form element.
   */
  readonly name?: string;

  /**
   * The change event that is triggered if a star is chosen.
   *
   * Specifying this makes the component interactive.
   */
  readonly onChange?: (event: ChangeEvent<HTMLInputElement>, value: number) => void;

  /**
   * The current rating value.
   */
  readonly value?: number;
}

/**
 * Render a star rating component.
 *
 * If no value or change handler is specified, nothing is returned.
 */
export function StarRating({
  'aria-labelledby': ariaLabelledby,
  className,
  count,
  name,
  onChange,
  value,
}: StarRatingProps): ReactNode {
  const { formatMessage, formatNumber } = useIntl();
  const [localRating, setLocalRating] = useState(value);

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onChange(event, Number(event.currentTarget.value));
    },
    [onChange],
  );

  const onMouseLeave = useCallback(() => setLocalRating(value), [value]);

  useEffect(() => {
    setLocalRating(value);
  }, [value]);

  if (!onChange && !value) {
    return null;
  }

  const stars = [1, 2, 3, 4, 5];

  return (
    <span className={classNames(styles.container, className)}>
      {onChange ? (
        <span aria-labelledby={ariaLabelledby} role="radiogroup">
          {stars.map((star) => (
            <label className={styles.star} key={star}>
              <input
                aria-label={formatMessage(messages.rate, { stars: star })}
                checked={star === value}
                className="is-sr-only"
                name={name}
                onChange={handleChange}
                type="radio"
                value={star}
              />
              <Icon
                className={styles.starIcon}
                icon="star"
                iconSize="2x"
                onMouseEnter={() => setLocalRating(star)}
                onMouseLeave={onMouseLeave}
                size="large"
                solid={star <= localRating}
              />
            </label>
          ))}
        </span>
      ) : (
        // eslint-disable-next-line jsx-a11y-x/prefer-tag-over-role
        <div
          aria-label={formatMessage(messages.rated, {
            rating: formatNumber(value, { maximumFractionDigits: 1 }),
          })}
          className={styles.wrapper}
          role="img"
        >
          <span className={styles.starsInactive}>
            {stars.map((star) => (
              <Icon className={styles.starIcon} icon="star" key={star} solid={false} />
            ))}
          </span>
          {/* eslint-disable-next-line react/forbid-dom-props */}
          <span className={styles.starsActive} style={{ width: `${localRating * 20}%` }}>
            {stars.map((star) => (
              <Icon className={styles.starIcon} icon="star" key={star} />
            ))}
          </span>
        </div>
      )}
      {count == null || (
        <span>
          (<FormattedNumber value={count} />)
        </span>
      )}
    </span>
  );
}
