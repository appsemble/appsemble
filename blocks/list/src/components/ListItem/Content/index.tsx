import { useBlock } from '@appsemble/preact';
import { Icon } from '@appsemble/preact-components';
import { type VNode } from 'preact';

import styles from './index.module.css';
import { type Field, type Item } from '../../../../block.js';
import { Image } from '../Image/index.js';

interface ContentComponentProps {
  readonly index: number;
  readonly item: Item;
  readonly isVisible: boolean;
  readonly onItemClick: (event: Event) => void;
  readonly itemHref: string | undefined;
}

export function ContentComponent({
  index,
  isVisible,
  item,
  itemHref,
  onItemClick,
}: ContentComponentProps): VNode {
  const {
    actions,
    parameters: {
      item: { content },
    },
    utils: { remap },
  } = useBlock();

  const contentHTML = (field: Field, label: unknown, value: unknown): VNode => (
    <div className={`${styles.fieldWrapper} is-flex`}>
      <span className={`${styles.itemField} mr-1 is-inline-block`}>
        {field.icon ? <Icon icon={field.icon} /> : null}
        {label == null ? null : (
          <span>
            {label}
            {value ? ': ' : null}
          </span>
        )}
        {value ? (
          <strong className="has-text-bold">
            {typeof value === 'string' ? value : JSON.stringify(value)}
          </strong>
        ) : null}
      </span>
    </div>
  );

  const itemControl = (children: VNode): VNode =>
    actions.onClick.type === 'noop' ? (
      children
    ) : actions.onClick.type === 'link' ? (
      <a className={`${styles.item} has-text-left is-block`} href={itemHref}>
        {children}
      </a>
    ) : (
      <button
        className={`${styles.item} has-text-left is-block`}
        onClick={onItemClick}
        type="button"
      >
        {children}
      </button>
    );

  const imageField = content && 'image' in content ? content.image : undefined;
  const image = imageField ? (
    <Image field={imageField} index={index} isVisible={isVisible} item={item} />
  ) : null;

  return (
    <div>
      {image ? (
        <figure className={`image ${styles.image}`}>
          {/* An image with a preview is a button of its own, so it stays out of the item's link or button */}
          {imageField?.openPreview === false ? itemControl(image) : image}
        </figure>
      ) : null}
      {content && 'fields' in content
        ? content.fields?.map((field) => {
            let value;
            let label;

            if (field.value) {
              value = remap(field.value, item);
            }

            if (field.label) {
              label = remap(field.label, item);
            }

            return (
              // There is nothing that is guaranteed to be unique in these items.
              <div className={`${styles.fieldWrapper} is-flex`} key={0}>
                {itemControl(contentHTML(field, label, value))}
              </div>
            );
          })
        : null}
    </div>
  );
}
