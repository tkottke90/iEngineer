import { ClientScript, Head } from 'hono-preact';
import type { ComponentChildren } from 'preact';

export default function Layout({ children }: { children: ComponentChildren }) {
  return (
    <html lang="en">
      <Head defaultTitle="iEngineer Race Control">
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="stylesheet" href="/assets/dashboard.css" />
      </Head>
      <body>
        <main id="app">{children}</main>
        <ClientScript />
      </body>
    </html>
  );
}
