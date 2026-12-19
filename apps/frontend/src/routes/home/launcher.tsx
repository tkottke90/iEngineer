import { useVisibleSections } from '@/sections';

export function Launcher() {
  const sections = useVisibleSections();
  return (
    <section aria-labelledby="launcher-title">
      <h2 id="launcher-title" class="sr-only">
        Sections
      </h2>
      <ul class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {sections.map((section) => {
          const Icon = section.icon;
          return (
            <li key={section.path}>
              <a
                href={section.path}
                class="ht-plate flex h-full flex-col gap-2 hover:[--edge:var(--color-brand-500)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500 focus-visible:[--edge:var(--color-brand-500)]"
              >
                <span class="flex items-center gap-2.5 text-base font-bold tracking-[0.05em] uppercase">
                  <Icon aria-hidden="true" class="size-5 text-brand-500" />
                  {section.label}
                </span>
                <span class="text-sm text-text-muted">{section.description}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
