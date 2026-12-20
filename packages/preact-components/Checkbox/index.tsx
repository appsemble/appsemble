import { type BulmaColor, type BulmaSize } from '@appsemble/types';
import classNames from 'classnames';
import { type ComponentChild, type ComponentProps, type TargetedEvent } from 'preact';
import { forwardRef } from 'preact/compat';
import { useCallback, useContext } from 'preact/hooks';

import { FormComponentContext } from '../FormComponent/index.js';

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
   * Whether the component should render as a switch or as a square checkbox.
   */
  switch?: boolean;

  /**
   * Style options for when the checkbox is displaying as a switch.
   *
   * Does nothing if `switch` is set to `false`.
   */
  switchOptions?: {
    outlined?: boolean;
    thin?: boolean;
    rounded?: boolean;
  };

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
};

/**
 * A Bulma styled form select element.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  (
    {
      className,
      error,
      label,
      name,
      onChange,
      value,
      id = name,
      switch: isSwitch,
      switchOptions,
      size = 'normal',
      color,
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
          className={classNames(isSwitch ? 'switch' : 'is-checkradio', {
            [`is-${color}`]: color,
            [`is-${size}`]: size,
            'is-outlined': switchOptions?.outlined,
            'is-thin': switchOptions?.thin,
            'is-rounded': switchOptions?.rounded,
          })}
          id={id}
          name={name}
          onChange={handleChange}
          ref={ref}
          type="checkbox"
        />
        <label className={classNames({ 'is-danger': error })} htmlFor={id}>
          {label}
        </label>
      </span>
    );
  },
);
