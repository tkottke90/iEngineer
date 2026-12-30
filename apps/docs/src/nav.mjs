// The sidebar. Pages directly in content/docs/ are listed first; each folder below it is a section, headed
// and placed by the `section` and `sectionOrder` of its index.md.

const byOrder = (a, b) =>
  (a.data.order ?? Infinity) - (b.data.order ?? Infinity) ||
  a.data.title.localeCompare(b.data.title);

/** A section's pages in runs that share a `group` front-matter value: the sidebar's sub-headings. */
function groupsOf(pages) {
  const groups = [];
  for (const item of pages) {
    const title = item.data.group ?? null;
    if (groups.at(-1)?.title === title) groups.at(-1).pages.push(item);
    else groups.push({ title, pages: [item] });
  }
  return groups;
}

export function navTree(items) {
  const pages = [];
  const folders = new Map();
  for (const item of items) {
    const [, folder] = /\/docs\/([^/]+)\//.exec(item.inputPath) ?? [];
    if (!folder) pages.push(item);
    else if (folders.has(folder)) folders.get(folder).push(item);
    else folders.set(folder, [item]);
  }

  const sections = [...folders].map(([folder, members]) => {
    const index = members.find((item) => item.inputPath.endsWith(`/${folder}/index.md`));
    // Without this the build would have to show the folder's slug.
    if (!index?.data.section) {
      throw new Error(`content/docs/${folder}/index.md needs a "section" heading`);
    }
    return {
      id: folder,
      title: index.data.section,
      order: index.data.sectionOrder ?? Infinity,
      pages: members.sort(byOrder),
      groups: groupsOf(members),
    };
  });

  return {
    pages: pages.sort(byOrder),
    sections: sections.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title)),
  };
}
