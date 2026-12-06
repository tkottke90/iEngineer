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
 * scaled to fit inside the stage, which fills the panel.
 */
export function PreviewPane({ url, revision, width, height }: Props) {
  const [source, setSource] = useState<DataSource>('live');
  const [bg, setBg] = useState<Background>('checker');
  const [size, setSize] = useState<(typeof SIZES)[number]['id']>('overlay');
  const box = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ width: 600, height: 340 });

  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    // Apply the new size on the next frame: re-rendering inside the observer
    // callback can re-trigger it in the same frame.
    const ro = new ResizeObserver(([e]) => {
      cancelAnimationFrame(frame);
      const { width, height } = e.contentRect;
      frame = requestAnimationFrame(() =>
        setBoxSize((s) =>
          Math.abs(s.width - width) < 1 && Math.abs(s.height - height) < 1 ? s : { width, height },
        ),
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
  // Fit the whole overlay inside the stage, centred.
  const scale = Math.max(0, Math.min(1, boxSize.width / w, boxSize.height / h));
  const left = Math.max(0, (boxSize.width - w * scale) / 2);
  const top = Math.max(0, (boxSize.height - h * scale) / 2);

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
      <div class={`preview__stage preview__stage--${bg}`} ref={box}>
        {url ? (
          <iframe
            key={`${url}#${revision}#${source}`}
            title="Overlay preview"
            sandbox="allow-scripts"
            src={`${url}?source=${source}&r=${revision}`}
            style={{
              width: `${w}px`,
              height: `${h}px`,
              transform: `translate(${left}px, ${top}px) scale(${scale})`,
            }}
          />
        ) : (
          <p class="empty">Preparing preview…</p>
        )}
      </div>
    </div>
  );
}
