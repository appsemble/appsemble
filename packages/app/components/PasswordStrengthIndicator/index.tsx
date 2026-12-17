import { ZxcvbnFactory, type ZxcvbnResult } from '@zxcvbn-ts/core';
import classNames from 'classnames';
import { useSimpleForm } from '@appsemble/preact-components';
import { type VNode } from 'preact';
import { useMemo } from 'preact/hooks';

import styles from './index.module.css';
import { messages } from './messages.js';
import { FormattedMessage } from '../IntlProvider/index.js';

interface PartialResult {
  score?: ZxcvbnResult['score'] | -1;
  feedback: ZxcvbnResult['feedback'];
}

interface PasswordStrengthIndicatorProps {
  readonly name: string;
  readonly minLength: number;
}

const zxcvbn = new ZxcvbnFactory();

const emptyResult: PartialResult = {
  feedback: {
    suggestions: ['required'],
    warning: 'required',
  },
};

/**
 * A password strength indicator using simple form.
 */
export function PasswordStrengthIndicator({
  minLength,
  name,
}: PasswordStrengthIndicatorProps): VNode {
  const { pristine, values } = useSimpleForm();

  const value = values[name];
  const result = useMemo(() => (value ? zxcvbn.check(value) : emptyResult), [value]);

  const {
    feedback: {
      suggestions: [suggestion],
      warning,
    },
    score = -1,
  } = result;

  const messageId =
    value.length < minLength ? 'minLength' : ((warning || suggestion) as keyof typeof messages);

  return (
    <div>
      <progress
        className={classNames(`progress is-small ${styles.progress}`, {
          'is-danger': score === 0,
          'is-warning': score === 1,
          'is-info': score === 3,
          'is-success': score === 4,
        })}
        max={5}
        value={score + 1}
      />
      {!pristine[name] && messageId ? <FormattedMessage {...messages[messageId]} /> : null}
    </div>
  );
}
