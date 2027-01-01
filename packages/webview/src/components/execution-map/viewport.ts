import type { Box, Flow, Point, Size } from './mapLayout';

export type Viewport = Readonly<{ zoom: number; x: number; y: number }>;

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.5;
export const READABLE_ZOOM = 0.45;
const REVEAL_MARGIN = 24;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const wholeZoom = (map: Size, view: Size) => Math.min(1, view.width / map.width, view.height / map.height);

export const bestFlow = (sizeOf: (flow: Flow) => Size, view: Size): Flow =>
  wholeZoom(sizeOf('down'), view) > wholeZoom(sizeOf('right'), view) ? 'down' : 'right';

export function fitViewport(map: Size, view: Size, anchor?: Box): Viewport {
  if (!view.width || !view.height || !map.width || !map.height) {
    return { zoom: 1, x: 0, y: 0 };
  }
  const zoom = Math.max(anchor ? READABLE_ZOOM : MIN_ZOOM, wholeZoom(map, view));
  const place = (room: number, size: number, center: number | undefined) => {
    const slack = room - size * zoom;
    return slack >= 0 || center === undefined ? slack / 2 : clamp(room / 2 - center * zoom, slack, 0);
  };
  return {
    zoom,
    x: place(view.width, map.width, anchor && anchor.x + anchor.width / 2),
    y: place(view.height, map.height, anchor && anchor.y + anchor.height / 2)
  };
}

export function zoomAround({ zoom, x, y }: Viewport, factor: number, point: Point): Viewport {
  const next = clamp(zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const ratio = next / zoom;
  return { zoom: next, x: point.x - (point.x - x) * ratio, y: point.y - (point.y - y) * ratio };
}

export const panBy = ({ zoom, x, y }: Viewport, dx: number, dy: number): Viewport => ({ zoom, x: x + dx, y: y + dy });

export function revealBox(viewport: Viewport, box: Box, view: Size): Viewport {
  const shift = (at: number, size: number, offset: number, room: number) => {
    const start = at * viewport.zoom + offset;
    const end = start + size * viewport.zoom;
    if (start < REVEAL_MARGIN) {
      return REVEAL_MARGIN - start;
    }
    return end > room - REVEAL_MARGIN ? Math.max(room - REVEAL_MARGIN - end, REVEAL_MARGIN - start) : 0;
  };
  const dx = shift(box.x, box.width, viewport.x, view.width);
  const dy = shift(box.y, box.height, viewport.y, view.height);
  return dx || dy ? panBy(viewport, dx, dy) : viewport;
}

export type CardDetail = 'far' | 'middle' | 'near';

export const detailAt = (zoom: number): CardDetail => (zoom < 0.6 ? 'far' : zoom < 0.95 ? 'middle' : 'near');
