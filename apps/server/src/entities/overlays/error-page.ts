const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The app's panel (`.ht-plate` and `.ht-plate-title` in apps/frontend/src/index.css, colours from the theme's tokens),
// inlined: an overlay page cannot load the app's stylesheet. The page is transparent, so in OBS only the card shows.
const CARD_CSS = `html,body{margin:0;background:transparent}
body{padding:12px;color:#e4e4e4;font:14px/1.45 "Chakra Petch","Rajdhani",ui-sans-serif,system-ui,sans-serif}
.plate{--cut:16px;--bw:3px;--edge:#4a4a4a;--tab:#a3ce42;position:relative;isolation:isolate;display:inline-block;
box-sizing:border-box;max-width:min(28rem,100%);padding:16px 20px;filter:drop-shadow(0 6px 10px rgb(0 0 0/.55))}
.plate[data-tone=danger]{--edge:#e0573c;--tab:#e0573c}
.plate::before,.plate::after{content:'';position:absolute;z-index:-1;--c:var(--cut);clip-path:polygon(var(--c) 0,
calc(100% - var(--c)) 0,100% var(--c),100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,var(--c) 100%,
0 calc(100% - var(--c)),0 var(--c))}
.plate::before{inset:0;background:var(--edge)}
.plate::after{inset:var(--bw);--c:calc(var(--cut) - var(--bw)*.586);background:linear-gradient(180deg,#1c1c1c,#151515)}
h1{display:flex;align-items:center;gap:10px;margin:0;font-size:13px;font-weight:700;letter-spacing:.14em;
text-transform:uppercase;color:#9a9a9a}
h1::before{content:'';flex-shrink:0;width:18px;height:5px;transform:skewX(-30deg);background:var(--tab)}
p{margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}`;

/** A small card in the app's panel style on a transparent page: what OBS shows when an overlay cannot render. */
export function errorPage(
  title: string,
  detail: string,
  tone: 'normal' | 'danger' = 'normal',
): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escapeHtml(title)}</title><style>${CARD_CSS}</style>
<body><div class="plate" data-tone="${tone}"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></div></body>`;
}
