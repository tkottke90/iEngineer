import { useEffect, useMemo, useState } from 'preact/hooks';
import { OVERLAY_FIELDS, type OverlayField } from '@iracing-engineer/types';

interface Props {
  onInsert: (text: string) => void;
}

/** Value at a catalogue path; `[]` segments read the first array item. */
export function valueAt(data: unknown, path: string): unknown {
  let cur: unknown = data;
  for (const seg of path.split('.')) {
    if (cur === null || cur === undefined) return cur;
    const isArray = seg.endsWith('[]');
    cur = (cur as Record<string, unknown>)[isArray ? seg.slice(0, -2) : seg];
    if (isArray) cur = Array.isArray(cur) ? cur[0] : undefined;
  }
  return cur;
}

function show(v: unknown): string {
  if (v === undefined) return '';
  if (v === null) return 'null';
  if (Array.isArray(v)) return `[${v.length}]`;
  if (typeof v === 'object') return '{…}';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  return JSON.stringify(v);
}

/** What clicking a field inserts into the template. */
export function snippetFor(f: OverlayField): string {
  const arr = f.path.indexOf('[]');
  if (arr === -1) return `{{ ${f.path} }}`;
  const list = f.path.slice(0, arr);
  const rest = f.path.slice(arr + 3);
  const item = list === 'standings' ? 'd' : 'b';
  return `{% for ${item} in ${list} %}{{ ${item}${rest ? `.${rest}` : ''} }}{% endfor %}`;
}

/**
 * Searchable list of every catalogue field with its type, description and
 * the current live value; clicking inserts a snippet at the cursor.
 */
export function FieldReference({ onInsert }: Props) {
  const [query, setQuery] = useState('');
  const [data, setData] = useState<unknown>(null);

  useEffect(() => {
    let stop = false;
    let version = '';
    const load = async () => {
      try {
        const res = await fetch(`/o/_data?since=${version}`, { cache: 'no-store' });
        if (res.status === 200) {
          const body = await res.json();
          version = String(body.dataVersion);
          if (!stop) setData(body.data);
        }
      } catch {
        // Hub unreachable: keep the last values.
      }
      if (!stop) setTimeout(load, 2000);
    };
    void load();
    return () => {
      stop = true;
    };
  }, []);

  const fields = useMemo(() => {
    const q = query.trim().toLowerCase();
    return OVERLAY_FIELDS.filter(
      (f) => !q || f.path.toLowerCase().includes(q) || f.description.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <div class="fields">
      <input
        type="search"
        placeholder="Search fields…"
        value={query}
        onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
      />
      <p class="note">Click a field to insert it. Values are live from the current session.</p>
      <ul>
        {fields.map((f) => (
          <li key={f.path}>
            <button type="button" class="fields__item" onClick={() => onInsert(snippetFor(f))}>
              <code>{f.path}</code>
              <span class="fields__type">
                {f.type}
                {f.nullable ? ' | null' : ''}
              </span>
              <span class="fields__value">{show(valueAt(data, f.path))}</span>
              <span class="fields__desc">{f.description}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
