// Sidebar sections start closed, and the ones the reader opened stay open on the next page. The section
// holding the current page always opens, so the reader can see where they are.

const KEY = 'docs-open-sections';

function readOpened() {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
  } catch {
    return new Set(); // Storage blocked or unreadable: every section starts closed.
  }
}

const opened = readOpened();
for (const section of document.querySelectorAll('details[data-section]')) {
  const id = section.dataset.section;
  section.open = opened.has(id) || section.querySelector('[aria-current="page"]') !== null;
  section.addEventListener('toggle', () => {
    if (section.open) opened.add(id);
    else opened.delete(id);
    try {
      localStorage.setItem(KEY, JSON.stringify([...opened]));
    } catch {
      // The choice lasts for this page only.
    }
  });
}

// The sidebar and the page scroll apart from each other on a wide screen. Brings the current page's link into the
// sidebar's view, moving nothing else, and gives the page the keyboard so arrows and space scroll it.
const aside = document.querySelector('.doc-aside');
const current = aside?.querySelector('[aria-current="page"]');
if (aside && current && aside.scrollHeight > aside.clientHeight) {
  const offset = current.getBoundingClientRect().top - aside.getBoundingClientRect().top;
  aside.scrollTop += offset - (aside.clientHeight - current.offsetHeight) / 2;
}
document.querySelector('.doc-scroll')?.focus({ preventScroll: true });
