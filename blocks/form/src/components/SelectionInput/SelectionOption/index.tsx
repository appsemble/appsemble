import { useBlock } from '@appsemble/preact';
import { Button } from '@appsemble/preact-components';
import { type RefObject, type VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import styles from './index.module.css';
import { type SelectionChoice } from '../../../../block.js';
import { Content } from '../Content/index.js';
import { Header } from '../Header/index.js';
import { Image } from '../Image/index.js';

interface SelectionOptionProps {
  readonly disabled?: boolean;
  readonly inline?: boolean;
  readonly option: SelectionChoice;
  readonly onAdd: (id: number | string) => void;
  readonly onRemove: (id: number | string) => void;
  readonly selected?: boolean;
  readonly mayRemove?: boolean;
}

export function SelectionOption({
  disabled,
  inline = false,
  mayRemove = false,
  onAdd,
  onRemove,
  option,
  selected = false,
}: SelectionOptionProps): VNode {
  const { utils } = useBlock();
  const { id, image, imageInline } = option;
  const alignment = image?.alignment || 'default';
  const label = (utils.remap(option.header, option) as string | undefined) ?? id;

  const [isVisible, setIsVisible] = useState(false);

  const ref = useRef<HTMLDivElement>(null);

  const onClick = (): void => {
    if (selected && mayRemove) {
      onRemove(id);
    } else {
      onAdd(id);
    }
  };

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
            observer.unobserve(entry.target);
          }
        }
      },
      {
        // Trigger when 10% of the ref is visible
        threshold: 0.1,
      },
    );

    if (ref.current) {
      observer.observe(ref.current);
    }

    return () => {
      if (ref.current) {
        // eslint-disable-next-line react-hooks/exhaustive-deps
        observer.unobserve(ref.current);
      }
    };
  }, [id]);

  return (
    <div
      className={`${styles.option} has-text-left is-flex my-1 p-2`}
      ref={(ref as RefObject<HTMLDivElement>) || undefined}
    >
      {image && !imageInline ? (
        <div className={styles.image}>
          {alignment === 'default' ? (
            <Image id={id} image={image} isVisible={isVisible} option={option} />
          ) : null}
        </div>
      ) : null}
      <div className={`${styles.contentWrapper} is-inline-block`}>
        {image && imageInline ? (
          <figure className={`image ${styles.image}`}>
            <Image id={id} image={image} isVisible={isVisible} option={option} />
          </figure>
        ) : null}
        <Header id={id} isVisible={isVisible} option={option} />
        <Content option={option} />
      </div>
      <div className="is-flex is-flex-direction-column is-justify-content-end">
        <Button
          aria-label={
            inline
              ? String(label)
              : utils.formatMessage(
                  selected ? (mayRemove ? 'selectionRemove' : 'selectionSelected') : 'selectionAdd',
                  { option: label },
                )
          }
          aria-pressed={inline ? selected : undefined}
          disabled={disabled || (selected ? !mayRemove : undefined)}
          icon={selected ? (inline || !mayRemove ? 'check' : 'xmark') : 'plus'}
          onClick={onClick}
        />
      </div>
    </div>
  );
}
