import { AppLayout } from '@/components/layout/app-layout';

export function NotFound() {
  return (
    <AppLayout>
      <section aria-labelledby="not-found-title" class="ht-plate max-w-xl">
        <h1 id="not-found-title" class="ht-plate-title">
          Page not found
        </h1>
        <p class="mt-3 text-text-muted">This page is not built yet, or the address is wrong.</p>
      </section>
    </AppLayout>
  );
}
