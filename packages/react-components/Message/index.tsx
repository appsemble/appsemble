import { type BulmaColor } from '@appsemble/types';
import { getMessageIcon } from '@appsemble/web-utils';
import classNames from 'classnames';
import { type ReactNode, type Ref } from 'react';

import styles from './index.module.css';
import { Icon } from '../index.js';

interface MessageProps {
  /**
   * The message content.
   */
  readonly children: ReactNode;

  /**
   * Additional class names to assign to the message element.
   */
  readonly className?: string;

  /**
   * The message type.
   */
  readonly color?: BulmaColor;

  /**
   * An optional header for the message.
   */
  readonly header?: ReactNode;

  /**
   * A ref to the message element.
   */
  readonly ref?: Ref<HTMLDivElement>;
}

export function Message({ children, className, color, header, ref }: MessageProps): ReactNode {
  const icon = getMessageIcon(color);

  return (
    <div className={classNames('message', className, { [`is-${color}`]: color })} ref={ref}>
      {header ? <h6 className="message-header">{header}</h6> : null}
      <div className={classNames('message-body', { [styles.body]: icon })}>
        {icon ? (
          <>
            <Icon
              className={classNames(styles.icon, { 'has-text-danger': color === 'danger' })}
              icon={icon}
            />
            <div className={styles.content}>{children}</div>
          </>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
