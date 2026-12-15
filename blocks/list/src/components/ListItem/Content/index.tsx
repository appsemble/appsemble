import { useBlock } from '@appsemble/preact';
import { Icon } from '@appsemble/preact-components';
import { type VNode } from 'preact';

import styles from './index.module.css';
import { type Field, type Item } from '../../../../block.js';
import { Image } from '../Image/index.js';
import { ItemControl } from '../ItemControl/index.js';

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

  const imageField = content && 'image' in content ? content.image : undefined;
  const image = imageField ? (
    <Image field={imageField} index={index} isVisible={isVisible} item={item} />
  ) : null;

  return (
    <div>
      {image ? (
        <figure className={`image ${styles.image}`}>
          {/* An image with a preview is a button of its own, so it stays out of the item's link or button */}
          {imageField?.openPreview === false ? (
            <ItemControl
              className={`${styles.item} has-text-left is-block`}
              href={itemHref}
              onClick={onItemClick}
            >
              {image}
            </ItemControl>
          ) : (
            image
          )}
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
                <ItemControl
                  className={`${styles.item} has-text-left is-block`}
                  href={itemHref}
                  onClick={onItemClick}
                >
                  {contentHTML(field, label, value)}
                </ItemControl>
              </div>
            );
          })
        : null}
    </div>
  );
}
