import { useEffect, useState } from 'react';
import type { GeoPosition } from '../types';

export type GeoStatus = 'idle' | 'locating' | 'ready' | 'denied' | 'unavailable';

export function useGeolocation(active: boolean) {
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [status, setStatus] = useState<GeoStatus>('idle');

  useEffect(() => {
    if (!active) {
      setStatus('idle');
      return;
    }
    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      return;
    }

    let cancelled = false;
    setStatus('locating');

    let watchId: number;
    try {
      watchId = navigator.geolocation.watchPosition(
        (result) => {
          if (cancelled) return;
          setPosition({
            lat: result.coords.latitude,
            lng: result.coords.longitude,
            accuracy: result.coords.accuracy,
          });
          setStatus('ready');
        },
        (err) => {
          if (cancelled) return;
          if (err.code === err.PERMISSION_DENIED) {
            setStatus('denied');
          } else {
            setStatus((current) => (current === 'ready' ? 'ready' : 'unavailable'));
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 2000,
          timeout: 20000,
        },
      );
    } catch {
      setStatus('unavailable');
      return;
    }

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [active]);

  return { position, status };
}
