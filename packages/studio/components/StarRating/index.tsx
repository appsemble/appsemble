import { Icon } from '@appsemble/react-components';
import classNames from 'classnames';
import { type MouseEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { FormattedNumber, useIntl } from 'react-intl';

import styles from './index.module.css';
import { messages } from './messages.js';

export interface StarRatingProps {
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
   * The name for the buttons.
   *
   * This is useful if the component is used as a form element.
   */
  readonly name?: string;

  /**
   * The change event that is triggered if a star is clicked.
   *
   * Specifying this makes the component interactive.
   */
  readonly onChange?: (event: MouseEvent<HTMLButtonElement>, value: number) => void;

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
  className,
  count,
  name,
  onChange,
  value,
}: StarRatingProps): ReactNode {
  const { formatMessage } = useIntl();
  const [localRating, setLocalRating] = useState(value);

  const onClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      onChange(event, Number(event.currentTarget.value));
    },
    [onChange],
  );

  const onMouseLeave = useCallback(() => setLocalRating(value), [value]);

  const onMouseEnter = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => setLocalRating(Number(event.currentTarget.value)),
    [],
  );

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
        stars.map((star) => (
          <Icon
            aria-label={formatMessage(messages.rate, { stars: star })}
            className={classNames(styles.starButton, styles.starIcon)}
            component="button"
            icon="star"
            iconSize="2x"
            key={star}
            name={name}
            onClick={onClick}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            size="medium"
            solid={star <= localRating}
            type="button"
            value={star}
          />
        ))
      ) : (
        <div className={styles.wrapper}>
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
