import { type IconReference } from '@appsemble/lang-sdk';
import { type BulmaColor, type BulmaSize } from '@appsemble/types';
import classNames from 'classnames';
import { type ComponentChild, type ComponentProps, type TargetedEvent } from 'preact';
import { forwardRef } from 'preact/compat';
import { useCallback, useContext } from 'preact/hooks';

import styles from './index.module.css';
import { FormComponentContext } from '../FormComponent/index.js';
import { Icon } from '../Icon/index.js';

type CheckboxProps = Omit<
  ComponentProps<'input'>,
  'label' | 'onChange' | 'onInput' | 'role' | 'size' | 'title' | 'value'
> & {
  /**
   * If true, render an error color.
   */
  error?: boolean;

  /**
   * This is fired when the input value has changed.
   */
  onChange: (event: TargetedEvent<HTMLInputElement>, value: boolean) => void;

  /**
   * The title to display right of the checkbox.
   */
  label?: ComponentChild;

  /**
   * Whether or not the checkbox is checked.
   */
  value?: boolean;

  /**
   * The color of the checkbox.
   */
  color?: BulmaColor;

  /**
   * The size of the checkbox.
   *
   * @default 'normal'
   */
  size?: BulmaSize;

  icon?: IconReference;
};

/**
 * A Bulma styled form select element.
 */
export const IconCheckbox = forwardRef<HTMLInputElement, CheckboxProps>(
  (
    {
      className,
      error,
      label,
      name,
      onChange,
      value,
      id = name,
      size = 'normal',
      color,
      icon,
      ...props
    },
    ref,
  ) => {
    const handleChange = useCallback(
      (event: TargetedEvent<HTMLInputElement>) => {
        onChange(event, event.currentTarget.checked);
      },
      [onChange],
    );

    const aria = useContext(FormComponentContext);

    return (
      <span className={className}>
        <input
          {...aria}
          {...props}
          checked={value}
          className={styles.checkbox}
          id={id}
          name={name}
          onChange={handleChange}
          ref={ref}
          type="checkbox"
        />
        <label className={classNames(styles[size], color ? styles[color] : null)} htmlFor={id}>
          {icon ? <Icon icon={icon} /> : null}
          {label}
        </label>
      </span>
    );
  },
);
