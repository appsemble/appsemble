import classNames from 'classnames';
import { type ComponentProps, type TargetedEvent, type VNode } from 'preact';
import { useCallback } from 'preact/hooks';

import { Button, useValuePicker } from '../index.js';

interface ButtonOptionProps extends Omit<ComponentProps<typeof Button>, 'value'> {
  readonly activeClassName: string;

  readonly multiple?: boolean;

  readonly value: unknown;
}

export function ButtonOption({
  activeClassName,
  className,
  multiple,
  value,
  ...props
}: ButtonOptionProps): VNode {
  const { name, onChange, value: currentValue } = useValuePicker();
  const values = currentValue as unknown[];

  const onClick = useCallback(
    (event: TargetedEvent<HTMLButtonElement>) => {
      if (multiple) {
        const index = values.indexOf(value);
        if (index === -1) {
          onChange(event, [...values, value]);
        } else {
          onChange(event, [...values.slice(0, index), ...values.slice(index + 1)]);
        }
      } else {
        onChange(event, value);
      }
    },
    [multiple, onChange, value, values],
  );

  const active = multiple ? values.includes(value) : value === currentValue;

  return (
    <Button
      aria-pressed={active}
      name={name}
      {...props}
      className={classNames(className, { [activeClassName]: active })}
      onClick={onClick}
    />
  );
}
