import { defineRoutes, contentRoutes } from 'hono-preact';
import DocsLayout from './docs/DocsLayout.js';
import { requireEditor } from './auth/guard.js';

export default defineRoutes([
  {
    path: '/',
    view: () => import('./pages/home.js'),
    server: () => import('./pages/home.server.js'),
  },
  {
    path: '/login',
    view: () => import('./pages/login.js'),
    server: () => import('./pages/login.server.js'),
  },
  {
    // Overlay editor: everything below is gated by the shared secret.
    path: '/overlays',
    use: requireEditor,
    children: [
      {
        path: '',
        view: () => import('./pages/overlays/list.js'),
        server: () => import('./pages/overlays/list.server.js'),
      },
      {
        path: ':slug',
        view: () => import('./pages/overlays/edit.js'),
        server: () => import('./pages/overlays/edit.server.js'),
      },
    ],
  },
  {
    // Results are open like the dashboard; managing definitions needs the secret.
    path: '/metrics',
    children: [
      {
        path: '',
        view: () => import('./pages/metrics/index.js'),
        server: () => import('./pages/metrics/index.server.js'),
      },
      {
        path: 'manage',
        use: requireEditor,
        view: () => import('./pages/metrics/manage.js'),
        server: () => import('./pages/metrics/manage.server.js'),
      },
    ],
  },
  {
    path: '/explorer',
    view: () => import('./pages/explorer/index.js'),
    server: () => import('./pages/explorer/index.server.js'),
  },
  {
    path: '/docs',
    layout: () => import('./docs/DocsLayout.js'),
    children: [...contentRoutes(import.meta.glob('./docs/**/*.mdx'), { wrapper: DocsLayout })],
  },
]);
