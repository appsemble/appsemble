import { Button, Checkbox, ModalCard, useToggle } from '@appsemble/react-components';
import { type Asset } from '@appsemble/types';
import { type ChangeEvent, type ReactNode } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { Link } from 'react-router-dom';

import { messages } from './messages.js';
import { downloadAsset } from '../downloadAsset.js';
import { useApp } from '../../index.js';
import { AssetPreview } from '../AssetPreview/index.js';

interface AssetRowProps {
  /**
   * The asset to render a row fow.
   */
  readonly asset: Asset;

  readonly onSelect: (event: ChangeEvent<HTMLInputElement>, checked: boolean) => void;

  readonly isSelected: boolean;
}

/**
 * Render a table row in the asset overview.
 */
export function AssetRow({ asset, isSelected, onSelect }: AssetRowProps): ReactNode {
  const { app } = useApp();
  const { formatMessage } = useIntl();
  const preview = useToggle();
  const downloadUrl = `/api/apps/${app.id}/assets/${asset.id}/download`;

  return (
    <tr key={asset.id}>
      <td>
        <Checkbox
          className="is-inline-block mt-2"
          name={`asset${asset.id}`}
          onChange={onSelect}
          value={isSelected}
        />
        <Button
          aria-label={formatMessage(messages.download)}
          color="primary"
          icon="download"
          onClick={() => {
            downloadAsset(downloadUrl, asset.filename || asset.name || asset.id);
          }}
        />
      </td>
      <td>{asset.name || asset.id}</td>
      <td>
        {asset.resourceId == null ? null : (
          <Link to={`./resources/${asset.resourceType}/${asset.resourceId}`}>
            {asset.resourceId}
          </Link>
        )}
      </td>
      <td>{asset.mime}</td>
      <td>{asset.filename}</td>
      <td>
        <Button onClick={preview.enable}>
          <FormattedMessage {...messages.preview} />
        </Button>
      </td>
      <ModalCard
        isActive={preview.enabled}
        onClose={preview.disable}
        title={<FormattedMessage {...messages.preview} />}
      >
        <AssetPreview asset={asset} />
      </ModalCard>
    </tr>
  );
}
