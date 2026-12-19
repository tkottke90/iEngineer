import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listItem } from '@/testing/schedules';
import { ScheduleList, type ScheduleListApi } from '@/models/schedule-list.model';
import { ScheduleListPage } from './list-page';

const nav = vi.hoisted(() => ({ route: vi.fn(), query: {} as Record<string, string> }));
vi.mock('preact-iso', () => ({
  useLocation: () => ({ route: nav.route, path: '/schedule', query: nav.query }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <>
      <header data-testid="sub-header">{subHeader}</header>
      <main>{children}</main>
    </>
  ),
}));

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

const ITEMS = [
  listItem({ id: 1, name: 'Daytona 24', status: 'signup_open', isOwner: true }),
  listItem({
    id: 2,
    name: 'Spa 24',
    status: 'draft',
    isOwner: false,
    owner: { userId: 2, name: 'Ben' },
    missing: ['stintMin'],
  }),
  listItem({ id: 3, name: 'Sebring 12', status: 'completed', isOwner: true }),
];

describe('ScheduleListPage', () => {
  let host: HTMLDivElement;
  let api: ScheduleListApi;

  const mount = async () => {
    await act(() => render(<ScheduleListPage list={new ScheduleList(api)} />, host));
    await settle();
  };
  const buttons = () => [...host.querySelectorAll('button')];
  const button = (text: string) => buttons().find((b) => b.textContent?.startsWith(text))!;
  const rowNames = () =>
    [...host.querySelectorAll('ul[aria-label="Schedules"] > li')].map(
      (li) => li.querySelector('.font-bold')?.textContent,
    );

  beforeEach(() => {
    host = document.createElement('div');
    nav.route.mockReset();
    nav.query = {};
    api = {
      listSchedules: vi.fn().mockResolvedValue(ITEMS),
      createSchedule: vi.fn().mockResolvedValue({ id: 9 }),
      copySchedule: vi.fn().mockResolvedValue({ id: 8 }),
    };
  });

  afterEach(() => render(null, host));

  it('puts the count, the filters and "+ New schedule" in the sub-header', async () => {
    await mount();
    const sub = host.querySelector('[data-testid="sub-header"]')!;
    expect(sub.querySelector('[aria-current="page"]')?.textContent).toBe('Schedules');
    expect(sub.querySelector('[role="group"][aria-label="Status"]')).not.toBe(null);
    expect([...sub.querySelectorAll('button')].at(-1)?.textContent).toBe('+ New schedule');
    expect(host.querySelector('main section.ht-plate h1')).toBe(null);
  });

  it('lists every schedule with a count on each filter', async () => {
    await mount();
    expect(rowNames()).toEqual(['Daytona 24', 'Spa 24', 'Sebring 12']);
    expect(button('All').textContent).toBe('All · 3');
    expect(button('Draft').textContent).toBe('Draft · 1');
    expect(button('Live').textContent).toBe('Live · 0');
    expect(host.textContent).toContain('2 in use or planned · 1 completed');
  });

  it('filters by the status in the URL, and keeps a new choice there', async () => {
    nav.query = { status: 'draft' };
    await mount();
    expect(rowNames()).toEqual(['Spa 24']);
    expect(button('Draft').getAttribute('aria-pressed')).toBe('true');

    act(() => button('Completed').click());
    expect(nav.route).toHaveBeenCalledWith('/schedule?status=completed', true);
    act(() => button('All').click());
    expect(nav.route).toHaveBeenLastCalledWith('/schedule', true);
  });

  it('offers Copy only on schedules the member owns', async () => {
    await mount();
    const copies = buttons()
      .filter((b) => b.textContent === 'Copy')
      .map((b) => b.getAttribute('aria-label'));
    expect(copies).toEqual(['Copy Daytona 24', 'Copy Sebring 12']);
  });

  it('names the owner, the main action and where each schedule stands', async () => {
    await mount();
    expect(host.textContent).toContain('Owner: Ben');
    expect(host.textContent).toContain('Stint length not set');
    const actions = [...host.querySelectorAll('a[aria-label]')].map((a) => a.textContent);
    expect(actions).toEqual(['Manage', 'Manage', 'View']);
  });

  it('makes a new Draft and tells the member what to do next', async () => {
    await mount();
    await act(async () => button('+ New schedule').click());
    await settle();
    expect(api.createSchedule).toHaveBeenCalled();
    const notice = host.querySelector('[role="status"]')!;
    expect(notice.textContent).toContain('Created a Draft.');
    expect(notice.querySelector('a')?.getAttribute('href')).toBe('/schedule/9');
  });

  it('says why the list could not load, and retries', async () => {
    api.listSchedules = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(ITEMS);
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't reach the server",
    );
    await act(async () => button('Retry').click());
    await settle();
    expect(rowNames()).toHaveLength(3);
  });
});
