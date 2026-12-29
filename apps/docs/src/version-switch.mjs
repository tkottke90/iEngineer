// The version dropdown and the old-version banner. An old release's pages are never rebuilt, so they learn of
// newer versions from /versions.json at run time (Docs/Specs/docs-site.md, In the browser).

export function versionHome(version, latest) {
  return version === latest ? '/latest/' : `/v/${version}/`;
}

/** The same page in another version. */
export function targetUrl(pathname, prefix, chosen, latest) {
  const page = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
  return versionHome(chosen, latest) + page;
}

export function isOutdated(built, latest) {
  const [major, minor] = built.split('.').map(Number);
  const [latestMajor, latestMinor] = latest.split('.').map(Number);
  return major < latestMajor || (major === latestMajor && minor < latestMinor);
}

async function exists(url) {
  try {
    return (await fetch(url, { method: 'HEAD' })).ok;
  } catch {
    return false;
  }
}

async function start() {
  const { version: built, prefix } = document.body.dataset;
  let data;
  try {
    const response = await fetch('/versions.json', { cache: 'no-cache' });
    if (!response.ok) return;
    data = await response.json();
  } catch {
    return; // The static version label stays.
  }
  const { latest, versions } = data ?? {};
  if (typeof latest !== 'string' || !Array.isArray(versions)) return;

  const select = document.getElementById('version-select');
  for (const version of versions) {
    const label = version === latest ? `v${version} (latest)` : `v${version}`;
    select.add(new Option(label, version, false, version === built));
  }
  // A build that has dropped off the list still names itself.
  if (!versions.includes(built)) select.add(new Option(`v${built}`, built, false, true));
  select.hidden = false;
  document.getElementById('version-label').hidden = true;

  select.addEventListener('change', async () => {
    const target = targetUrl(location.pathname, prefix, select.value, latest);
    location.assign((await exists(target)) ? target : versionHome(select.value, latest));
  });

  if (isOutdated(built, latest)) {
    const banner = document.getElementById('version-banner');
    banner.querySelector('[data-latest-link]').href = versionHome(latest, latest);
    banner.hidden = false;
  }
}

if (typeof document !== 'undefined') start();
