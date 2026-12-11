import { useBlock } from '@appsemble/preact';
import { AppAssetDownloadButton, Modal, useToggle } from '@appsemble/preact-components';
import { Fragment, type VNode } from 'preact';

import styles from './index.module.css';
import { type Image } from '../../../block.js';

interface ImageFieldProps {
  /**
   * The definition used to render out the field.
   */
  readonly field: Image;

  /**
   * The index of the row that was clicked.
   */
  readonly index: number;

  /**
   * The data to display.
   */
  readonly item: unknown;

  /**
   * The index of the sub row that was clicked.
   */
  readonly repeatedIndex: number;
}

export function ImageField({ field, index, item, repeatedIndex }: ImageFieldProps): VNode {
  const {
    utils: { asset, formatMessage, remap },
  } = useBlock();

  const img = remap(field.image.file, item, { index, repeatedIndex }) as string;
  const alt =
    (remap(field.image.alt, item, { index, repeatedIndex }) as string) ||
    (remap(field.label, {}) as string);
  const src = /^(https?:)?\/\//.test(img) ? img : asset(img);

  const modal = useToggle();

  const {
    image: { width },
  } = field;

  return (
    <Fragment key={index}>
      {img ? (
        <>
          <button
            className={`${styles.button} ${styles.root}`}
            onClick={modal.enable}
            type="button"
          >
            <span className={`is-block mr-3 ${styles.root}`}>
              <img
                alt={
                  alt
                    ? formatMessage('enlargeNamedImage', { name: alt })
                    : formatMessage('enlargeImage')
                }
                className={styles.img}
                src={src}
                width={width}
              />
            </span>
          </button>
          <Modal
            closeButtonLabel={formatMessage('closeImage')}
            isActive={modal.enabled}
            onClose={modal.disable}
          >
            <AppAssetDownloadButton label={formatMessage('downloadImage')} src={src} />
            <figure className="image">
              <img alt={alt || ''} src={src} />
            </figure>
          </Modal>
        </>
      ) : null}
    </Fragment>
  );
}
