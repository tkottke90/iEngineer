import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({ fetchClientDownloads: vi.fn() }));

vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({ children }: { children?: ComponentChildren }) => <div>{children}</div>,
}));
vi.mock('@/services/downloads.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/downloads.service')>()),
  fetchClientDownloads: service.fetchClientDownloads,
}));

const { GetClientPage, formatSize } = await import('./get-client-page');

const EXE = { kind: 'exe', name: 'iRacing.Engineer_1.1.0_x64-setup.exe', size: 4076554 };
const MSI = { kind: 'msi', name: 'iRacing.Engineer_1.1.0_x64_en-US.msi', size: 6004736 };

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe('GetClientPage', () => {
  let host: HTMLDivElement;
  const mount = async () => {
    act(() => render(<GetClientPage />, host));
    await settle();
  };
  const link = (kind: string) =>
    host.querySelector<HTMLAnchorElement>(`a[href="/api/v1/downloads/${kind}"]`);
  const panel = () => host.querySelector('section')!;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    service.fetchClientDownloads.mockReset();
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('says it is loading until the installers are known', () => {
    service.fetchClientDownloads.mockReturnValue(new Promise(() => undefined));
    act(() => render(<GetClientPage />, host));
    expect(panel().textContent).toContain('Loading…');
  });

  it('describes the client above the Windows heading', async () => {
    service.fetchClientDownloads.mockResolvedValue({ version: '1.1.0', files: [EXE, MSI] });
    await mount();

    const about = panel().querySelector('p');
    expect(about?.textContent).toContain('runs on the PC you race on, next to iRacing');
    expect(about?.compareDocumentPosition(panel().querySelector('h2')!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("says camera control is the user's to allow", async () => {
    service.fetchClientDownloads.mockResolvedValue({ version: '1.1.0', files: [EXE, MSI] });
    await mount();

    expect(panel().querySelector('p')?.textContent).toContain(
      "If you allow it in the client's settings, Race Control can also switch iRacing's camera on that PC",
    );
  });

  it('describes the client while the installers are loading', () => {
    service.fetchClientDownloads.mockReturnValue(new Promise(() => undefined));
    act(() => render(<GetClientPage />, host));

    expect(panel().querySelector('p')?.textContent).toContain(
      'runs on the PC you race on, next to iRacing',
    );
  });

  it('lists the installers under a Windows heading', async () => {
    service.fetchClientDownloads.mockResolvedValue({ version: '1.1.0', files: [EXE, MSI] });
    await mount();

    expect(panel().querySelector('h2')?.textContent).toBe('Windows');
  });

  it('offers the exe as a download link with only its name and size', async () => {
    service.fetchClientDownloads.mockResolvedValue({ version: '1.1.0', files: [EXE, MSI] });
    await mount();

    expect(link('exe')?.hasAttribute('download')).toBe(true);
    expect(link('exe')?.textContent).toBe('Executable (.exe)4.1 MB');
  });

  it('offers the msi as a download link with only its name and size', async () => {
    service.fetchClientDownloads.mockResolvedValue({ version: '1.1.0', files: [EXE, MSI] });
    await mount();

    expect(link('msi')?.hasAttribute('download')).toBe(true);
    expect(link('msi')?.textContent).toBe('Installer (.msi)6.0 MB');
  });

  it('shows an installer missing from the release as a disabled button', async () => {
    service.fetchClientDownloads.mockResolvedValue({ version: '1.1.0', files: [MSI] });
    await mount();

    expect(link('exe')).toBeNull();
    const missing = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Executable (.exe)'),
    );
    expect(missing?.disabled).toBe(true);
    expect(missing?.textContent).toBe('Executable (.exe)Not yet available');
    expect(link('msi')).not.toBeNull();
  });

  it('says the version has no installers yet when the release has none', async () => {
    service.fetchClientDownloads.mockResolvedValue({ version: '1.1.0', files: [] });
    await mount();

    expect(panel().textContent).toContain(
      'Version 1.1.0 has no installers yet. Try again in a few minutes.',
    );
    expect(host.querySelectorAll('a, button')).toHaveLength(0);
  });

  it('says GitHub could not be reached and loads again on Try again', async () => {
    service.fetchClientDownloads.mockRejectedValueOnce(new Error('502'));
    service.fetchClientDownloads.mockResolvedValueOnce({ version: '1.1.0', files: [EXE, MSI] });
    await mount();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't reach GitHub to find the installers.",
    );
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
    act(() => retry.click());
    await settle();

    expect(service.fetchClientDownloads).toHaveBeenCalledTimes(2);
    expect(link('exe')).not.toBeNull();
  });
});

describe('formatSize', () => {
  it('shows bytes as decimal megabytes with one place', () => {
    expect(formatSize(4076554)).toBe('4.1 MB');
    expect(formatSize(6004736)).toBe('6.0 MB');
  });
});
