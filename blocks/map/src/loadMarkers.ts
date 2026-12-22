import { type BootstrapParams } from '@appsemble/sdk';
import {
  type LatLngBounds,
  type LayerGroup,
  type LeafletEvent,
  type LeafletKeyboardEvent,
  type Map,
  Marker,
} from 'leaflet';

import { createIcon } from './createIcon.js';

export function makeFilter(fields: [string, string], bounds: LatLngBounds): string {
  const [lon, lat] = fields;
  const east = bounds.getEast();
  const north = bounds.getNorth();
  const south = bounds.getSouth();
  const west = bounds.getWest();

  return `${lat} gt ${west} and ${lat} lt ${east} and ${lon} gt ${south} and ${lon} lt ${north}`;
}

interface BlockMarker {
  id: number | string;
}

export function loadMarkers(
  markers: BlockMarker[],
  fetched: Set<number | string>,
  data: any,
  params: BootstrapParams,
  target: LayerGroup | Map,
): void {
  if (!Array.isArray(markers)) {
    return;
  }
  for (const marker of markers) {
    if (fetched.has(marker.id)) {
      return;
    }
    fetched.add(marker.id);
    const lat = params.utils.remap(params.parameters.latitude, marker) as number;
    const lng = params.utils.remap(params.parameters.longitude, marker) as number;
    if (Number.isNaN(Number(lat)) || Number.isNaN(Number(lng))) {
      return;
    }
    const title = params.utils.remap(params.parameters.markerLabel, marker) as string;
    const name = title || params.utils.formatMessage('marker');
    createIcon(params, data && data.id === marker.id).then((icon) =>
      new Marker([lat, lng], { icon, title })
        // Leaflet only names markers through the title, which also shows as a tooltip.
        .on('add', ({ target: added }: LeafletEvent) =>
          (added as Marker).getElement()?.setAttribute('aria-label', name),
        )
        .on('click', () => params.actions.onMarkerClick(marker))
        // Leaflet makes markers focusable buttons, but doesn't activate them with the keyboard.
        .on('keydown', ({ originalEvent }: LeafletKeyboardEvent) => {
          if (originalEvent.key === 'Enter' || originalEvent.key === ' ') {
            originalEvent.preventDefault();
            params.actions.onMarkerClick(marker);
          }
        })
        .addTo(target),
    );
  }
}
