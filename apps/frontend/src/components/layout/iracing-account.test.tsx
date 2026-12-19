import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { User } from '@/models/user.model';
import { ApiError } from '@/services/api';
import { accountLabel, IracingAccount } from './iracing-account';

const base = { sub: 's', displayName: 'Jane Doe', email: null };

describe('accountLabel', () => {
  it('joins the name and the id', () => {
    expect(accountLabel('1000', 'Jane Doe')).toBe('Jane Doe · 1000');
  });

  it('shows the bare id without a name', () => {
    expect(accountLabel('1000', null)).toBe('1000');
  });
});

describe('IracingAccount', () => {
  const host = document.createElement('div');
  let actions: { accept: Mock<() => Promise<unknown>>; dismiss: Mock<() => Promise<unknown>> };
  let onUnlink: Mock<() => void>;

  beforeEach(() => {
    actions = {
      accept: vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined),
      dismiss: vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined),
    };
    onUnlink = vi.fn<() => void>();
  });

  afterEach(() => act(() => render(null, host)));

  function mount(user: User) {
    act(() => render(<IracingAccount user={user} actions={actions} onUnlink={onUnlink} />, host));
  }

  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text);

  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

  it('shows the linked account with Unlink', () => {
    mount(new User({ ...base, iracingId: '1000', iracingName: 'Jane Doe' }));
    expect(host.textContent).toContain('Jane Doe · 1000');
    act(() => button('Unlink')!.click());
    expect(onUnlink).toHaveBeenCalledOnce();
  });

  it('names the unlink button as the page asks', () => {
    act(() =>
      render(
        <IracingAccount
          user={new User({ ...base, iracingId: '1000' })}
          actions={actions}
          onUnlink={onUnlink}
          unlinkLabel="Clear"
        />,
        host,
      ),
    );
    act(() => button('Clear')!.click());
    expect(onUnlink).toHaveBeenCalledOnce();
  });

  it('leaves out its own label where a panel names it', () => {
    act(() =>
      render(<IracingAccount user={new User(base)} actions={actions} titled={false} />, host),
    );
    expect(host.textContent).not.toContain('iRacing account');
  });

  it('links to Preferences instead of unlinking when it is not given onUnlink', () => {
    act(() =>
      render(
        <IracingAccount user={new User({ ...base, iracingId: '1000' })} actions={actions} />,
        host,
      ),
    );
    const manage = [...host.querySelectorAll('a')].find(
      (a) => a.textContent === 'Manage in Preferences',
    );
    expect(manage?.getAttribute('href')).toBe('/preferences/general');
    expect(button('Unlink')).toBeUndefined();
  });

  it('explains how to link an account when none is linked', () => {
    mount(new User(base));
    expect(host.textContent).toContain(
      'Sign in to the iEngineer desktop app and join an iRacing session to link your account.',
    );
    expect(button('Unlink')).toBeUndefined();
  });

  it('offers a different account seen in iRacing instead of the linked one', () => {
    mount(
      new User({
        ...base,
        iracingId: '1000',
        iracingPending: { id: '2000', name: 'John Smith', reason: 'different' },
      }),
    );
    expect(host.textContent).toContain(
      'Seen in iRacing as John Smith · 2000. Use this account instead of 1000?',
    );
  });

  it("says when the account seen is another user's", () => {
    mount(
      new User({ ...base, iracingPending: { id: '2000', name: 'John Smith', reason: 'taken' } }),
    );
    expect(host.textContent).toContain(
      "iRacing account 2000 (John Smith) is linked to another user. Running it in a session proves it's yours.",
    );
    expect(host.textContent).not.toContain('Sign in to the iEngineer desktop app');
  });

  it('links the pending account with Use this account', async () => {
    mount(new User({ ...base, iracingPending: { id: '2000', name: null, reason: 'taken' } }));
    act(() => button('Use this account')!.click());
    await settle();
    expect(actions.accept).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('forgets the pending account with Dismiss', async () => {
    mount(new User({ ...base, iracingPending: { id: '2000', name: null, reason: 'different' } }));
    act(() => button('Dismiss')!.click());
    await settle();
    expect(actions.dismiss).toHaveBeenCalledOnce();
  });

  it("shows the server's reason when an action fails", async () => {
    actions.accept.mockRejectedValue(
      new ApiError(409, 'x', 'nothing_pending', 'There is no iRacing account waiting to be linked'),
    );
    mount(new User({ ...base, iracingPending: { id: '2000', name: null, reason: 'taken' } }));
    act(() => button('Use this account')!.click());
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'There is no iRacing account waiting to be linked',
    );
  });

  it('says the server could not be reached when the request fails outright', async () => {
    actions.dismiss.mockRejectedValue(new TypeError('Failed to fetch'));
    mount(new User({ ...base, iracingPending: { id: '2000', name: null, reason: 'taken' } }));
    act(() => button('Dismiss')!.click());
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });
});
