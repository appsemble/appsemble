import classNames from 'classnames';
import { type ComponentProps, type RefObject, type TargetedEvent } from 'preact';
import { forwardRef } from 'preact/compat';
import { useCallback, useContext } from 'preact/hooks';

import { FormComponentContext } from '../FormComponent/index.js';
import { useCombinedRefs } from '../useCombinedRefs.js';

export interface InputProps extends Omit<
  ComponentProps<'input'>,
  'label' | 'loading' | 'onChange' | 'onInput' | 'pattern'
> {
  /**
   * If specified, a datalist element will be rendered to provided auto complete options.
   */
  datalist?: string[];

  /**
   * Whether to render the input in an error state.
   */
  error?: boolean;

  /**
   * The id of a datalist element with auto complete options.
   */
  list?: string;

  /**
   * Indicate the select box is in a loading state.
   */
  loading?: boolean;

  /**
   * This is fired when the input value has changed.
   *
   * If the input type is `number`, the value is a number, otherwise it is a string.
   */
  onChange?: (event: TargetedEvent<HTMLInputElement>, value: number | string) => void;

  /**
   * A regular expression the input must match.
   */
  pattern?: RegExp | string;

  /**
   * The HTML input type.
   *
   * This may be extended if necessary.
   *
   */
  // XXX 'date' should be removed.
  type?:
    'color' | 'date' | 'email' | 'number' | 'password' | 'search' | 'tel' | 'text' | 'time' | 'url';

  /**
   * The ref to use for the error link
   */
  readonly errorLinkRef?: RefObject<HTMLElement>;
}

/**
 * A Bulma styled form input element.
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      errorLinkRef,
      datalist,
      error,
      loading,
      name,
      onChange,
      pattern,
      readOnly,
      type,
      id = name,
      list,
      ...props
    },
    ref,
  ) => {
    const handleChange = useCallback(
      (event: TargetedEvent<HTMLInputElement>) => {
        const { currentTarget } = event;
        onChange?.(event, type === 'number' ? currentTarget.valueAsNumber : currentTarget.value);
      },
      [onChange, type],
    );

    const combinedRef = useCombinedRefs(
      ref as RefObject<HTMLDivElement>,
      errorLinkRef as RefObject<HTMLDivElement>,
    );

    const aria = useContext(FormComponentContext);

    return (
      <>
        {/* @ts-expect-error 2322 The input type varies, so no single input type variant fits */}
        <input
          {...aria}
          {...props}
          className={classNames('input', className, {
            'has-background-white-bis': readOnly,
            'is-danger': error,
            'is-loading': loading,
          })}
          id={id}
          list={datalist ? `${id}-dataset` : list}
          name={name}
          onInput={handleChange}
          pattern={pattern instanceof RegExp ? pattern.source : pattern}
          readOnly={readOnly}
          ref={combinedRef}
          type={type}
        />
        {datalist ? (
          <datalist data-testid="test-id-datalist" id={datalist ? `${id}-dataset` : undefined}>
            {datalist.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        ) : null}
      </>
    );
  },
);
