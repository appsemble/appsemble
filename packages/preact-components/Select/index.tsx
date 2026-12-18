import classNames from 'classnames';
import {
  type ComponentProps,
  type RefObject,
  type TargetedEvent,
  toChildArray,
  type VNode,
} from 'preact';
import { forwardRef } from 'preact/compat';
import { useCallback, useContext } from 'preact/hooks';

import { FormComponentContext } from '../FormComponent/index.js';
import { Option, type OptionProps } from '../Option/index.js';
import { useCombinedRefs } from '../useCombinedRefs.js';

export interface SelectProps extends Omit<
  ComponentProps<'select'>,
  'loading' | 'onChange' | 'onInput' | 'role'
> {
  /**
   * A custom class name to add to the select box.
   */
  className?: string;

  /**
   * Whether or not the element should take as much space as it can.
   */
  fullWidth?: boolean;

  /**
   * Indicate the select box is in a loading state.
   */
  loading?: boolean;

  /**
   * This is fired when the input value has changed.
   */
  onChange?: (event: TargetedEvent<HTMLSelectElement>, value?: any) => void;

  /**
   * The current value.
   */
  value: any;

  /**
   * The ref to use for the error link
   */
  readonly errorLinkRef?: RefObject<HTMLElement>;

  // TODO: comment me well
  /**
   * The placeholder
   */
  readonly placeholder?: string;

  // TODO: comment me well
  /*
   * The readonly attribute
   */
  readonly readOnly?: boolean;
}

/**
 * A Bulma styled form select element.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      children,
      className,
      fullWidth,
      loading,
      name,
      onChange,
      placeholder,
      value,
      errorLinkRef,
      id = name,
      readOnly,
      ...props
    },
    ref,
  ) => {
    const childArray = toChildArray(children).filter(
      (child) => typeof child !== 'string' && typeof child !== 'number' && child.type === Option,
    ) as VNode<OptionProps>[];

    const handleChange = useCallback(
      (event: TargetedEvent<HTMLSelectElement>) => {
        onChange?.(event, childArray[Number(event.currentTarget.value)].props.value);
      },
      [childArray, onChange],
    );

    let hasValue: boolean | undefined;
    const options = childArray.map((child, index) => {
      const selected = child.props.value === value;
      hasValue ||= selected;
      return <option key={child.key} {...child.props} selected={selected} value={index} />;
    });
    if (!hasValue) {
      options.unshift(
        <option className="is-hidden" selected>
          {placeholder}
        </option>,
      );
    }

    const combinedRef = useCombinedRefs(
      ref as RefObject<HTMLSelectElement>,
      errorLinkRef as RefObject<HTMLSelectElement>,
    );

    const aria = useContext(FormComponentContext);

    return (
      <div
        className={classNames('select', className, {
          'is-loading': loading,
          'is-fullwidth': fullWidth,
        })}
      >
        <select
          className={classNames({ 'is-fullwidth': fullWidth })}
          disabled={readOnly}
          id={id}
          name={name}
          onChange={handleChange}
          ref={combinedRef}
          {...aria}
          {...props}
        >
          {options}
        </select>
      </div>
    );
  },
);
