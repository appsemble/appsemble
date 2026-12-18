import { type IconReference } from '@appsemble/lang-sdk';
import { type ComponentChild, type HTMLAttributes, type TargetedEvent, type VNode } from 'preact';
import { useCallback, useContext } from 'preact/hooks';

import styles from './index.module.css';
import { FormComponentContext, Icon, useValuePicker } from '../index.js';

interface RadioButtonProps<T> extends Omit<
  HTMLAttributes<HTMLInputElement>,
  'name' | 'onChange' | 'role' | 'value'
> {
  /**
   * The node to render as a label.
   */
  readonly children: ComponentChild;

  /**
   * The value represented by this radio button.
   */
  readonly value: T;

  /**
   * A function which returns how to represent the value in the DOM.
   */
  readonly valueToString?: (value: T) => string;

  /**
   * The class used for the wrapper div.
   */
  readonly wrapperClassName?: string;

  /**
   * The icon to render.
   */
  readonly icon?: IconReference;

  /**
   * Whether or not the radio button is disabled.
   */
  readonly disabled?: boolean;

  /**
   * Whether or not the radio button is read only.
   */
  readonly readOnly?: boolean;

  /**
   * Whether or not the radio button is required.
   */
  readonly required?: boolean;
}

/**
 * A Bulma styled form select element.
 */
export function RadioButton<T>({
  children,
  icon,
  id,
  value,
  valueToString = JSON.stringify,
  wrapperClassName,
  ...props
}: RadioButtonProps<T>): VNode {
  const { name, onChange, value: currentValue } = useValuePicker();
  const aria = useContext(FormComponentContext);

  const handleChange = useCallback(
    (event: TargetedEvent<HTMLInputElement>) => onChange(event, value),
    [onChange, value],
  );
  const handleClick = useCallback((event: TargetedEvent<HTMLInputElement>) => {
    const radioButton = event.target as HTMLInputElement;
    if (radioButton.readOnly) {
      event.preventDefault();
    }
  }, []);

  return (
    <div className={wrapperClassName}>
      <input
        {...aria}
        {...props}
        checked={value === currentValue}
        className={icon ? styles.iconradio : 'is-checkradio'}
        id={id}
        name={name}
        onChange={handleChange}
        onClick={handleClick}
        type="radio"
        value={valueToString(value)}
      />
      <label htmlFor={id}>
        {icon ? <Icon className={styles.icon} icon={icon} /> : null}
        {children}
      </label>
    </div>
  );
}
