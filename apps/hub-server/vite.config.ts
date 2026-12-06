import { existsSync } from 'node:fs';
import { join } from 'node:path';
import mdx from '@mdx-js/rollup';
import { honoPreact } from 'hono-preact/vite';
import { nodeAdapter } from 'hono-preact/adapter-node';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

/**
 * Dev-only workaround for hono-preact 0.8.0: its dev middleware hands every
 * request except `/@…` and `/node_modules/…` to the SSR app, so the client
 * entry's `import "/src/routes.ts"` (and every module below it) comes back as
 * the HTML page and hydration fails with a MIME-type error. Rewrite requests
 * for real files under /src to Vite's equivalent `/@fs/<abs path>` URL, which
 * the framework passes through to Vite's module middleware. `enforce: 'pre'`
 * registers this ahead of the framework's middleware.
 */
function devSourceModulesPlugin(): Plugin {
  return {
    name: 'hub-dev-source-modules',
    enforce: 'pre',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? '';
        const q = url.indexOf('?');
        const path = q === -1 ? url : url.slice(0, q);
        if (path.startsWith('/src/')) {
          const file = join(server.config.root, decodeURIComponent(path));
          if (existsSync(file)) req.url = `/@fs${file}${q === -1 ? '' : url.slice(q)}`;
        }
        next();
      });
    },
  };
}

function pipelinePlugin(): Plugin {
  return {
    name: 'hub-pipeline',
    configureServer(server) {
      server.httpServer?.once('listening', () => {
        // Load through Vite's SSR module graph so the pipeline shares module
        // instances (realtime channels, state) with page loaders.
        server
          .ssrLoadModule('/src/server/bootstrap.ts')
          .then((m) => m.ensurePipelineStarted())
          .catch(console.error);
        const addr = server.httpServer?.address();
        const { address, port } =
          typeof addr === 'object' && addr ? addr : { address: 'localhost', port: '?' };
        const host = address === '::' || address === '0.0.0.0' ? 'localhost' : address;
        console.log(`[hub] Listening on http://${host}:${port}`);
      });
    },
  };
}

export default defineConfig({
  // Bind all interfaces so the dashboard is reachable from other devices on the
  // LAN (e.g. a tablet at the rig). Vite defaults to localhost-only.
  server: {
    host: true,
    // hono-preact's dev server attaches its own WebSocket upgrade handler to
    // the HTTP server and answers every upgrade, which corrupts Vite's HMR
    // socket on the same port ("Invalid WebSocket frame: RSV1 must be clear")
    // and leaves the page polling for a restart. Serve HMR on its own port.
    hmr: { port: Number(process.env.HUB_HMR_PORT ?? 24678) },
  },
  plugins: [
    devSourceModulesPlugin(),
    mdx({ jsxImportSource: 'preact' }),
    honoPreact({ adapter: nodeAdapter() }),
    pipelinePlugin(),
  ],
  // The client entry is virtual, so Vite's startup dep scan never sees its
  // imports; discovering them on first page load re-optimizes deps mid-load and
  // briefly runs two Preact copies (hooks error `reading '__H'`). Pre-bundle
  // everything the client entry imports.
  optimizeDeps: {
    include: [
      'preact',
      'preact/hooks',
      'preact/jsx-runtime',
      'preact-iso',
      'hono-preact',
      'hono-preact/internal/runtime',
      // Session explorer charts: scales, array helpers and path generators only.
      'd3-scale',
      'd3-array',
      'd3-shape',
      // Overlay editor (dynamically imported): one copy of each CodeMirror
      // package, or extensions from different instances don't combine.
      'codemirror',
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/lang-html',
      '@codemirror/lang-css',
      '@codemirror/lang-javascript',
      '@codemirror/autocomplete',
    ],
  },
  ssr: {
    // hono-preact uses import.meta.env.PROD which requires Vite's transform
    // pipeline. Without this, the SSR module runner loads it via Node native
    // ESM where import.meta.env is undefined, crashing ClientScript on render.
    noExternal: ['hono-preact'],
  },
});
