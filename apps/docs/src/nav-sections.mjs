// Keeps the sidebar sections the reader closed closed on the next page. The section holding the current
// page always opens, so the reader can see where they are.

const KEY = 'docs-closed-sections';

function readClosed() {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
  } catch {
    return new Set(); // Storage blocked or unreadable: every section stays open.
  }
}

const closed = readClosed();
for (const section of document.querySelectorAll('details[data-section]')) {
  const id = section.dataset.section;
  section.open = !closed.has(id) || section.querySelector('[aria-current="page"]') !== null;
  section.addEventListener('toggle', () => {
    if (section.open) closed.delete(id);
    else closed.add(id);
    try {
      localStorage.setItem(KEY, JSON.stringify([...closed]));
    } catch {
      // The choice lasts for this page only.
    }
  });
}
