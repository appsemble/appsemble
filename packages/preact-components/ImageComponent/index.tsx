import { AppAssetDownloadButton } from '../AppAssetDownloadButton/index.js';
import { Modal, useToggle } from '../index.js';
import { Fragment, type VNode } from 'preact';
import { type MutableRef, useCallback, useEffect, useRef, useState } from 'preact/hooks';

import styles from './index.module.css';

const appAssetPattern = /\/api\/apps\/\d+\/assets\//;

function getDevicePixelRatio(): number {
  if (typeof window === 'undefined') {
    return 1;
  }

  const ratio = window.devicePixelRatio || 1;

  if (ratio >= 2.5) {
    return 3;
  }

  if (ratio >= 1.5) {
    return 2;
  }

  return 1;
}

interface ImageComponentProps {
  /**
   * Base size of the image.
   *
   * The displayed dimensions are calculated based on the aspect ratio.
   *
   * When set to `auto`, no fixed image dimensions are applied
   *
   * @default 48
   */
  readonly size: 'auto' | number;

  /**
   * The aspect ratio the image should be displayed in.
   *
   * @default square
   */
  readonly aspectRatio?: '4:3' | '9:16' | '16:9' | 'square';

  /**
   * Is the image rounded.
   *
   * @default false
   */
  readonly rounded?: boolean;

  /**
   * The id of the image.
   */
  readonly id: number | string;

  /**
   * The src of the image to display.
   */
  readonly src: string;

  /**
   * The alt image to display.
   */
  readonly alt: string;

  /**
   * Open a fullscreen preview of the image when it is clicked.
   *
   * When false, the click is left to propagate to surrounding elements instead.
   *
   * @default true
   */
  readonly openPreview?: boolean;

  /**
   * The accessible label of the button that closes the preview.
   */
  readonly closeButtonLabel: string;

  /**
   * The accessible label of the button that downloads the image from the preview.
   */
  readonly downloadLabel: string;

  /**
   * The accessible label of the button that opens the preview of an image without alt text.
   */
  readonly enlargeLabel: string;
}

export function ImageComponent({
  alt,
  aspectRatio = 'square',
  closeButtonLabel,
  downloadLabel,
  enlargeLabel,
  id,
  openPreview = true,
  rounded,
  size = 48,
  src,
}: ImageComponentProps): VNode {
  const modal = useToggle();

  const [isVisible, setIsVisible] = useState(false);

  const imgRef = useRef<HTMLImageElement>();

  let width = size === 'auto' ? null : size;
  let height = size === 'auto' ? null : size;
  if (aspectRatio !== 'square' && size !== 'auto') {
    const [w, h] = aspectRatio.split(':').map(Number);
    if (w > h) {
      width = (w / h) * size;
    } else {
      height = (h / w) * size;
    }
  }

  const isAppAsset = appAssetPattern.test(src);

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
        // Trigger when 10% of the image is visible
        threshold: 0.1,
      },
    );

    if (imgRef.current) {
      observer.observe(imgRef.current);
    }

    return () => {
      if (imgRef.current) {
        // eslint-disable-next-line react-hooks/exhaustive-deps
        observer.unobserve(imgRef.current);
      }
    };
  }, [src]);

  const handleClick = useCallback(
    (e: MouseEvent) => {
      if (!openPreview) {
        return;
      }
      e.stopPropagation();
      modal.enable();
    },
    [modal, openPreview],
  );

  return (
    <Fragment key={id}>
      {src ? (
        <>
          <button className={`${styles.button} ${styles.root}`} onClick={handleClick} type="button">
            <span
              className={`image mr-2 ${styles.root}`}
              // eslint-disable-next-line react/forbid-dom-props
              style={{ width: `${width}px`, height: `${height}px` }}
            >
              <img
                alt={alt || (openPreview ? enlargeLabel : '')}
                className={`${styles.img} ${rounded && 'is-rounded'}`}
                ref={imgRef as MutableRef<HTMLImageElement>}
                src={
                  isVisible
                    ? isAppAsset
                      ? size === 'auto'
                        ? src
                        : `${src}${src.includes('?') ? '&' : '?'}width=${Math.ceil(width! * getDevicePixelRatio())}&height=${Math.ceil(height! * getDevicePixelRatio())}`
                      : src
                    : undefined
                }
              />
            </span>
          </button>
          <Modal
            closeButtonLabel={closeButtonLabel}
            isActive={modal.enabled}
            onClose={modal.disable}
          >
            <AppAssetDownloadButton label={downloadLabel} src={src} />
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events,jsx-a11y/no-noninteractive-element-interactions */}
            <figure
              className="image"
              onClick={(e) => {
                e.stopPropagation();
              }}
            >
              <img alt={alt} src={src} />
            </figure>
          </Modal>
        </>
      ) : null}
    </Fragment>
  );
}
