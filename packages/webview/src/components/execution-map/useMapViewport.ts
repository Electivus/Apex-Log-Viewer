import type React from 'react';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { Box, Flow, MapLayout, Point, Size } from './mapLayout';
import { bestFlow, fitViewport, panBy, revealBox, zoomAround, type Viewport } from './viewport';

const DRAG_THRESHOLD = 4;
/** From this on, a wheel event comes from the notch of a mouse and zooms. A trackpad sends less and pans. */
const WHEEL_NOTCH = 100;

type Chosen = Viewport & Readonly<{ smooth: boolean }>;
type Drag = { pointer: number; from: Point; viewport: Viewport; moved: boolean };

export function useMapViewport(layoutFor: (flow: Flow) => MapLayout, entry: number, covered: number) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<Size>({ width: 0, height: 0 });
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const drag = useRef<Drag | null>(null);
  const layoutFlow = flow ?? 'right';
  const layout = layoutFor(layoutFlow);
  const viewport: Viewport = chosen ?? fitViewport(layout.size, view, layout.boxes.get(entry));

  const open: Size = { width: Math.max(0, view.width - covered), height: view.height };

  const flowIn = (size: Size) => bestFlow(way => layoutFor(way).size, size);
  const measured = useEffectEvent((size: Size) => {
    setView(size);
    // A hidden panel has no size.
    if (flow === null && size.width && size.height) {
      setFlow(flowIn(size));
    }
  });

  useLayoutEffect(() => {
    if (!stage) {
      return;
    }
    const measure = () => measured({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);

  const move = (change: (from: Viewport) => Viewport, smooth: boolean) =>
    setChosen(previous => ({ ...change(previous ?? viewport), smooth }));

  const onWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault();
    const { left, top } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const point = { x: event.clientX - left, y: event.clientY - top };
    const zooms = event.ctrlKey || event.metaKey || event.deltaMode !== 0 || Math.abs(event.deltaY) >= WHEEL_NOTCH;
    if (zooms) {
      move(from => zoomAround(from, Math.exp(-event.deltaY / (event.ctrlKey ? 100 : 400)), point), false);
    } else {
      move(from => panBy(from, -event.deltaX, -event.deltaY), false);
    }
  });

  // React listens to the wheel passively, and a passive listener cannot keep the page from zooming.
  useEffect(() => {
    if (!stage) {
      return;
    }
    const listener = (event: WheelEvent) => onWheel(event);
    stage.addEventListener('wheel', listener, { passive: false });
    return () => stage.removeEventListener('wheel', listener);
  }, [stage]);

  const dragHandlers = {
    onPointerDown: (event: React.PointerEvent) => {
      drag.current =
        event.button === 0
          ? { pointer: event.pointerId, from: { x: event.clientX, y: event.clientY }, viewport, moved: false }
          : null;
    },
    onPointerMove: (event: React.PointerEvent) => {
      const current = drag.current;
      if (!current || current.pointer !== event.pointerId || !event.buttons) {
        return;
      }
      const dx = event.clientX - current.from.x;
      const dy = event.clientY - current.from.y;
      if (!current.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) {
        return;
      }
      if (!current.moved) {
        current.moved = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      setChosen({ ...panBy(current.viewport, dx, dy), smooth: false });
    },
    onClickCapture: (event: React.MouseEvent) => {
      if (drag.current?.moved) {
        event.stopPropagation();
      }
      drag.current = null;
    }
  };

  return {
    layout,
    setStage,
    viewport,
    smooth: chosen?.smooth ?? false,
    dragHandlers,
    fit: () => {
      const next = open.width && open.height ? flowIn(open) : layoutFlow;
      setFlow(next);
      setChosen({ ...fitViewport(layoutFor(next).size, open), smooth: next === layoutFlow });
    },
    zoomBy: (factor: number) => move(from => zoomAround(from, factor, { x: view.width / 2, y: view.height / 2 }), true),
    pan: (dx: number, dy: number) => move(from => panBy(from, dx, dy), true),
    reveal: (box: Box) => {
      const revealed = revealBox(viewport, box, open);
      if (view.width && revealed !== viewport) {
        setChosen({ ...revealed, smooth: true });
      }
    }
  };
}
