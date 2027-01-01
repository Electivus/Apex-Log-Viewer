import { useSyncExternalStore } from 'react';

export const WIDE = 1120;
export const TALL = 600;

const onResize = (listener: () => void) => {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
};

export const usePanelFits = (width: number, height = 0) =>
  useSyncExternalStore(onResize, () => window.innerWidth >= width && window.innerHeight >= height);
