# Documentation for iEngineer

The site at https://docs.iengineer.racing (design: `Docs/Specs/docs-site.md`).

```bash
npm run build:packages            # once, from the repo root
npm run dev -w apps/docs          # local server with reload
npm run build -w apps/docs        # static site in apps/docs/dist
npm test -w apps/docs
```

To add a page, create a Markdown file in `content/docs/` with a `title` and an `order` (its place in the
sidebar). Link to other pages with root paths such as `/docs/getting-started/`; the build adds the version prefix.

Screenshots are generated, not taken by hand (`AGENTS.md`). From the repo root, with Docker running:

```bash
npm run docs:shots          # rewrite the images that changed
npm run docs:shots:check    # compare only
```

A release publishes the site. Nothing publishes between releases.
