import { useBlock } from '@appsemble/preact';
import { AppAssetDownloadButton, Modal, useToggle } from '@appsemble/preact-components';
import { type Remapper } from '@appsemble/sdk';
import { type VNode } from 'preact';

import styles from './index.module.css';
import { type FileField } from '../../../block.js';

interface ImageFieldProps {
  readonly field: FileField;
  readonly label?: unknown;
  readonly name?: Remapper;
  readonly source: Blob | string;
}

export function ImageField({
  field: { rounded = false, size = 128 },
  label,
  name,
  source,
}: ImageFieldProps): VNode {
  const { utils } = useBlock();
  const modal = useToggle();
  const img = source as string;
  const src = /^(https?:)?\/\//.test(img) ? img : utils.asset(img);

  const alt = (label || utils.remap(name, source)) as string;

  return (
    <>
      <button className={`${styles.button} ${styles.root}`} onClick={modal.enable} type="button">
        <span className={`image mr-3 is-${size}x${size} ${styles.root}`}>
          <img
            alt={alt || utils.formatMessage('enlargeImage')}
            className={`${styles.img} ${rounded && 'is-rounded'}`}
            src={src}
          />
        </span>
      </button>
      <Modal
        closeButtonLabel={utils.formatMessage('closeImage')}
        isActive={modal.enabled}
        onClose={modal.disable}
      >
        <AppAssetDownloadButton label={utils.formatMessage('downloadImage')} src={src} />
        <figure className="image">
          <img alt={alt} src={src} />
        </figure>
      </Modal>
    </>
  );
}
