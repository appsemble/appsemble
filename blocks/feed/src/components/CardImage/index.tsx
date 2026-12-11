import { useBlock } from '@appsemble/preact';
import { AppAssetDownloadButton, Modal, useToggle } from '@appsemble/preact-components';
import { type VNode } from 'preact';

import styles from './index.module.css';

interface CardImageProps {
  /**
   * The alt text for the image.
   */
  readonly alt: string;

  /**
   * The class name that is applied to the button.
   */
  readonly className?: string;

  /**
   * The image source.
   */
  readonly src: string;
}

export function CardImage({ alt, className, src }: CardImageProps): VNode {
  const { utils } = useBlock();
  const modal = useToggle();

  return (
    <>
      <button
        className={`${styles.figure} ${styles.button} ${className}`}
        onClick={modal.enable}
        type="button"
      >
        <span className={styles.figure}>
          <img
            alt={alt || utils.formatMessage('enlargeImage')}
            className={styles.image}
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
