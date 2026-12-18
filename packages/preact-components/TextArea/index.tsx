import classNames from 'classnames';
import { type ComponentProps, type RefObject, type TargetedEvent } from 'preact';
import { forwardRef } from 'preact/compat';
import { useCallback, useContext } from 'preact/hooks';

import { FormComponentContext } from '../FormComponent/index.js';
import { useCombinedRefs } from '../useCombinedRefs.js';

export interface TextAreaProps extends Omit<
  ComponentProps<'textarea'>,
  'label' | 'loading' | 'onChange' | 'onInput'
> {
  /**
   * Whether to render the input in an error state.
   */
  error?: boolean;

  /**
   * Indicate the text area is in a loading state.
   */
  loading?: boolean;

  /**
   * This is fired when the input value has changed.
   */
  onChange?: (event: TargetedEvent<HTMLTextAreaElement>, value: string) => void;

  /**
   * The ref to use for the error link
   */
  readonly errorLinkRef?: RefObject<HTMLElement>;
}

/**
 * A Bulma styled textarea element.
 */
export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  ({ errorLinkRef, error, name, loading, onChange, readOnly, id = name, ...props }, ref) => {
    const handleChange = useCallback(
      (event: TargetedEvent<HTMLTextAreaElement>) => {
        onChange?.(event, event.currentTarget.value);
      },
      [onChange],
    );

    const combinedRef = useCombinedRefs(
      ref as RefObject<HTMLTextAreaElement>,
      errorLinkRef as RefObject<HTMLElement>,
    );

    const aria = useContext(FormComponentContext);

    return (
      <textarea
        {...aria}
        {...props}
        className={classNames('textarea', {
          'has-background-white-bis': readOnly,
          'is-danger': error,
          'is-loading': loading,
        })}
        id={id}
        name={name}
        onChange={handleChange}
        readOnly={readOnly}
        ref={combinedRef}
      />
    );
  },
);
