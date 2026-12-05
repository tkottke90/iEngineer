import { useEffect, useRef, useState } from 'preact/hooks';

export type DataSource = 'live' | 'sample';
export type Background = 'checker' | 'dark' | 'light' | 'green';

interface Props {
  /** Preview session URL (`/o/_preview/<id>/`), or null before the first preview. */
  url: string | null;
  /** Bumped on every preview update so the frame reloads. */
  revision: number;
  width: number | null;
  height: number | null;
}

const SIZES = [
  { id: 'overlay', label: 'Overlay size' },
  { id: '1920x1080', label: '1920 × 1080' },
  { id: '1280x720', label: '1280 × 720' },
] as const;

/**
 * Sandboxed live preview. `sandbox="allow-scripts"` without allow-same-origin:
 * template code runs with an opaque origin, so it cannot call hub actions or
 * read the editor. The frame is rendered at the overlay's real size and
 * scaled to fit the pane.
 */
export function PreviewPane({ url, revision, width, height }: Props) {
  const [source, setSource] = useState<DataSource>('live');
  const [bg, setBg] = useState<Background>('checker');
  const [size, setSize] = useState<(typeof SIZES)[number]['id']>('overlay');
  const box = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(600);

  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    // Resizing the stage height inside the observer callback would re-trigger
    // it in the same frame; apply the new width on the next frame instead.
    const ro = new ResizeObserver(([e]) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setBoxWidth((w) => (Math.abs(w - e.contentRect.width) < 1 ? w : e.contentRect.width)),
      );
    });
    ro.observe(box.current);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, []);

  const [w, h] =
    size === 'overlay'
      ? [width ?? 1920, height ?? 1080]
      : (size.split('x').map(Number) as [number, number]);
  const scale = Math.min(1, boxWidth / w);

  return (
    <div class="preview">
      <div class="preview__controls" role="group" aria-label="Preview options">
        <label>
          Data
          <select
            value={source}
            onChange={(e) => setSource((e.target as HTMLSelectElement).value as DataSource)}
          >
            <option value="live">Live session</option>
            <option value="sample">Sample</option>
          </select>
        </label>
        <label>
          Background
          <select
            value={bg}
            onChange={(e) => setBg((e.target as HTMLSelectElement).value as Background)}
          >
            <option value="checker">Transparent</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="green">Chroma green</option>
          </select>
        </label>
        <label>
          Size
          <select
            value={size}
            onChange={(e) => setSize((e.target as HTMLSelectElement).value as typeof size)}
          >
            {SIZES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id === 'overlay' && width && height
                  ? `${s.label} (${width} × ${height})`
                  : s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        class={`preview__stage preview__stage--${bg}`}
        ref={box}
        style={{ height: `${h * scale}px` }}
      >
        {url ? (
          <iframe
            key={`${url}#${revision}#${source}`}
            title="Overlay preview"
            sandbox="allow-scripts"
            src={`${url}?source=${source}&r=${revision}`}
            style={{ width: `${w}px`, height: `${h}px`, transform: `scale(${scale})` }}
          />
        ) : (
          <p class="empty">Preparing preview…</p>
        )}
      </div>
    </div>
  );
}
