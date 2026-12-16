import { useEffect, useState } from 'react';
import { angleDelta, normalizeBearing } from '../shared/game.js';

export type CompassStatus = 'waiting' | 'ready' | 'unavailable';

type CompassEvent = DeviceOrientationEvent & {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
};

type OrientationEventWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

/**
 * Ask for the compass on iOS. Call this inside a tap handler.
 */
export async function requestCompassPermission(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.DeviceOrientationEvent === 'undefined') return;
  const api = window.DeviceOrientationEvent as OrientationEventWithPermission;
  if (typeof api.requestPermission !== 'function') return;
  try {
    await api.requestPermission();
  } catch {
    /* the game falls back to drag-to-look */
  }
}

export function useCompass(active: boolean) {
  const [heading, setHeading] = useState(0);
  const [status, setStatus] = useState<CompassStatus>('waiting');

  useEffect(() => {
    if (!active) return;

    let disposed = false;
    let gotReading = false;
    let smoothed: number | null = null;
    let pending: number | null = null;
    let frame = 0;
    let timeout = 0;

    const commit = () => {
      frame = 0;
      if (disposed || pending === null) return;
      if (smoothed === null) {
        smoothed = pending;
      } else {
        smoothed = normalizeBearing(smoothed + angleDelta(smoothed, pending) * 0.35);
      }
      pending = null;
      setHeading(normalizeBearing(smoothed));
    };

    const onOrientation = (event: Event) => {
      const e = event as CompassEvent;
      let next: number | null = null;

      if (
        typeof e.webkitCompassHeading === 'number' &&
        Number.isFinite(e.webkitCompassHeading) &&
        (typeof e.webkitCompassAccuracy !== 'number' || e.webkitCompassAccuracy >= 0)
      ) {
        next = e.webkitCompassHeading;
      } else if (e.absolute === true && typeof e.alpha === 'number' && Number.isFinite(e.alpha)) {
        next = 360 - e.alpha;
      }

      if (next === null) return;

      gotReading = true;
      setStatus('ready');
      pending = normalizeBearing(next);
      if (!frame) frame = window.requestAnimationFrame(commit);
    };

    window.addEventListener('deviceorientationabsolute', onOrientation, true);
    window.addEventListener('deviceorientation', onOrientation, true);

    timeout = window.setTimeout(() => {
      if (!disposed && !gotReading) setStatus('unavailable');
    }, 1800);

    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('deviceorientationabsolute', onOrientation, true);
      window.removeEventListener('deviceorientation', onOrientation, true);
    };
  }, [active]);

  return { heading, status };
}
