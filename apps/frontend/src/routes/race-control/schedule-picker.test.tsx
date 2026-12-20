import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchedulePicker } from './schedule-picker';

describe('SchedulePicker', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
  });

  afterEach(() => render(null, host));

  const two = [
    { id: 4, name: 'Daytona 24' },
    { id: 5, name: 'Spa 24' },
  ];

  it('shows nothing with one live schedule or none', () => {
    render(
      <SchedulePicker schedules={signal([two[0]])} scheduleId={signal(4)} onPick={vi.fn()} />,
      host,
    );
    expect(host.querySelector('select')).toBe(null);
  });

  it('lists two or more, with the shown one selected, and picks another', async () => {
    const onPick = vi.fn();
    render(<SchedulePicker schedules={signal(two)} scheduleId={signal(4)} onPick={onPick} />, host);
    const select = host.querySelector('select')!;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Daytona 24', 'Spa 24']);
    expect(select.value).toBe('4');

    await act(() => {
      select.value = '5';
      select.dispatchEvent(new Event('change'));
    });
    expect(onPick).toHaveBeenCalledWith(5);
  });

  it('asks for a choice while none is shown', () => {
    render(
      <SchedulePicker schedules={signal(two)} scheduleId={signal(null)} onPick={vi.fn()} />,
      host,
    );
    expect(host.querySelector('select')!.options[0].textContent).toBe('Choose a schedule');
  });
});
