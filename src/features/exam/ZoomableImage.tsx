import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, ErrorState } from '../../components/ui';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
const STEP = 0.5;
/** Obrázky otázek jsou vykreslené pro dvojnásobnou hustotu pixelů. */
const DENSITY = 2;

const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Tlačítka přiblížení; patří k `ZoomableImage`. */
export function ZoomControls({ zoom, onZoom }: { zoom: number; onZoom: (zoom: number) => void }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Přiblížení">
      <Button
        size="sm"
        className="px-2.5!"
        aria-label="Oddálit"
        disabled={zoom <= MIN_ZOOM}
        onClick={() => onZoom(clamp(zoom - STEP))}
      >
        −
      </Button>
      <Button
        size="sm"
        className="px-2! tabular-nums"
        aria-label={`Přiblížení ${Math.round(zoom * 100)} %, vrátit na 100 %`}
        onClick={() => onZoom(1)}
      >
        {Math.round(zoom * 100)} %
      </Button>
      <Button
        size="sm"
        className="px-2.5!"
        aria-label="Přiblížit"
        disabled={zoom >= MAX_ZOOM}
        onClick={() => onZoom(clamp(zoom + STEP))}
      >
        +
      </Button>
    </div>
  );
}

/**
 * Obrázek otázky s přiblížením tlačítky i dvěma prsty. Posouvá se běžným posunem (vodorovně uvnitř
 * rámu, svisle stránkou). Přiblížení drží rodič, takže se obrázek ani odpovědi při něm nemění.
 */
export function ZoomableImage({
  src,
  alt,
  zoom,
  onZoom,
}: {
  src: string;
  alt: string;
  zoom: number;
  onZoom: (zoom: number) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const previousZoom = useRef(zoom);
  const [naturalWidth, setNaturalWidth] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);

  // Střed výřezu zůstane při změně přiblížení na místě.
  useLayoutEffect(() => {
    const el = frame.current;
    if (el && previousZoom.current !== zoom) {
      const ratio = zoom / previousZoom.current;
      el.scrollLeft = (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2;
    }
    previousZoom.current = zoom;
  }, [zoom]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let start: { distance: number; zoom: number } | null = null;
    const distance = (t: TouchList) =>
      Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
    const onStart = (event: TouchEvent) => {
      start =
        event.touches.length === 2
          ? { distance: distance(event.touches), zoom: previousZoom.current }
          : null;
    };
    const onMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 2) return;
      event.preventDefault();
      onZoom(clamp((start.zoom * distance(event.touches)) / start.distance));
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
    };
  }, [onZoom]);

  return (
    <div>
      <div
        ref={frame}
        data-zoom-frame={zoom > 1 ? 'zoomed' : 'fit'}
        // Přiblížený obrázek jde posouvat šipkami.
        tabIndex={zoom > 1 ? 0 : undefined}
        role="region"
        aria-label="Zadání úlohy"
        className="overflow-x-auto rounded-lg bg-white"
      >
        {failed ? (
          <ErrorState
            title="Obrázek úlohy se nepodařilo načíst"
            description={`${alt}: ${src.split('/').slice(-3).join('/')}`}
            onRetry={() => {
              setFailed(false);
              setRound((n) => n + 1);
            }}
          />
        ) : (
          <img
            key={round}
            src={src}
            alt={alt}
            draggable={false}
            onLoad={(event) => setNaturalWidth(event.currentTarget.naturalWidth)}
            onError={() => setFailed(true)}
            className="mx-auto block h-auto max-w-none"
            style={{
              width: `calc(min(100%, ${(naturalWidth ?? 1520) / DENSITY}px) * ${zoom})`,
            }}
          />
        )}
      </div>
    </div>
  );
}
