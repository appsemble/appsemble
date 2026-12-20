import classNames from 'classnames';
import { type HTMLAttributes, type VNode } from 'preact';
import { useRef } from 'preact/hooks';

import styles from './index.module.css';
import { useScrollTo } from '../../utils/useScrollTo.js';

type Level = 1 | 2 | 3 | 4 | 5 | 6;

type HeadingComponentType = `h${Level}`;

interface TitleProps extends Omit<HTMLAttributes<HTMLHeadingElement>, 'role' | 'size'> {
  /**
   * If the title has a title and `anchor` is true, an anchor will be rendered.
   */
  readonly anchor?: boolean;

  /**
   * The header level.
   *
   * By default this is determined from the specified size.
   */
  readonly level?: 1 | 2 | 3 | 4 | 5 | 6;

  /**
   * The size of the header.
   *
   * @default 3
   */
  readonly size?: 3 | 4 | 5 | 6;
}

/**
 * A bulma styled title element.
 */
export function Title({
  anchor,
  children,
  className,
  id,
  size = 3,
  level = (size - 2) as TitleProps['size'],
  ...props
}: TitleProps): VNode {
  const ref = useRef<HTMLHeadingElement>(null);

  useScrollTo(ref);

  const Component = `h${level}` as HeadingComponentType;

  return (
    <Component
      className={classNames(`title is-${size} `, styles.root, className)}
      id={id}
      ref={ref}
      {...props}
    >
      {id && anchor ? (
        <span className={styles.content}>
          <a className={styles.anchor} href={`#${id}`}>
            <span className="fas fa-link fa-xs has-text-grey-lighter" />
          </a>
          {children}
        </span>
      ) : (
        children
      )}
    </Component>
  );
}
