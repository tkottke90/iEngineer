// The zoom on documentation screenshots (Docs/Specs/docs-screenshots.md, Zoom). The `shot` tag writes each figure's
// link and dialog; without this script the link opens the image file.

function setFullSize(dialog, full) {
  dialog.classList.toggle('full', full);
  dialog.querySelector('.shot-zoom').setAttribute('aria-pressed', String(full));
}

document.addEventListener('click', (event) => {
  const open = event.target.closest('.shot-open');
  if (open) {
    // A modified click asks for a new tab or a download: leave it to the link.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const dialog = open.closest('.shot').querySelector('dialog');
    setFullSize(dialog, false);
    // Closing a modal dialog returns focus to the link.
    dialog.showModal();
    return;
  }

  const dialog = event.target.closest('.shot-dialog');
  if (!dialog) return;
  // The content fills the dialog, so a click on the dialog itself is one on its backdrop.
  if (event.target === dialog || event.target.closest('.shot-close')) dialog.close();
  else if (event.target.closest('.shot-zoom')) {
    setFullSize(dialog, !dialog.classList.contains('full'));
  }
});
