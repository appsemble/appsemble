import { Button, Content } from '@appsemble/react-components';
import { type Asset } from '@appsemble/types';
import { type ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';

import styles from './index.module.css';
import { messages } from './messages.js';
import { downloadAsset } from '../downloadAsset.js';
import { useApp } from '../../index.js';

export function AssetPreview({ asset }: { readonly asset: Asset }): ReactNode {
  const { app } = useApp();

  if (!asset) {
    return null;
  }

  const url = `/api/apps/${app.id}/assets/${asset.id}`;
  const downloadUrl = `${url}/download`;
  // Media elements cannot send the credentials of the Studio user.
  const src = app.passwordToken ? `${url}?passwordToken=${app.passwordToken}` : url;
  const isImage = asset.mime.startsWith('image/');
  const isAudio = asset.mime.startsWith('audio/');
  const isVideo = asset.mime.startsWith('video/');

  return (
    <Content className={styles.preview}>
      <Button
        className="is-fullwidth mb-2"
        icon="download"
        onClick={() => {
          downloadAsset(downloadUrl, asset.filename || asset.name || asset.id);
        }}
      >
        <FormattedMessage {...messages.download} />
      </Button>
      <div className="box">
        {isImage ? <img alt={asset.filename || `Asset ${asset.id}`} src={src} /> : null}
        {/* eslint-disable-next-line jsx-a11y-x/media-has-caption */}
        {isAudio ? <audio controls src={src} /> : null}
        {/* eslint-disable-next-line jsx-a11y-x/media-has-caption */}
        {isVideo ? <video controls src={src} /> : null}
        {!isImage && !isAudio && !isVideo ? <FormattedMessage {...messages.notSupported} /> : null}
      </div>
    </Content>
  );
}
