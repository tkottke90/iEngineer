import {
  AGENT_IDLE_DAYS,
  AGENT_TOKEN_DAYS,
  AGENT_TOKEN_NAME_MAX,
  type AgentScope,
  type AgentToken,
  type AgentTokenCreated,
  type AgentTokenDays,
} from '@iracing-engineer/types';
import { batch, useSignal } from '@preact/signals';
import { useCallback, useEffect } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { attempt } from '@/models/overlay-list.model';
import { agentTokensApi, type AgentTokensApi } from '@/services/agent-tokens.service';
import { usePublicUrl } from '@/services/app.service';
import { copyText } from '@/utilities/clipboard';
import { PreferencesLayout, PreferencesPanel } from './preferences-layout';

const SCOPES: { scope: AgentScope; label: string; detail: string }[] = [
  {
    scope: 'overlays:read',
    label: 'Read overlays and styles',
    detail: 'Read and preview the ones you can see.',
  },
  {
    scope: 'overlays:write',
    label: 'Change your overlays and styles',
    detail: 'Create and edit your own. A save goes on air. Includes reading.',
  },
  {
    scope: 'live:read',
    label: 'Read your live session',
    detail: 'Your car’s data and events while you race.',
  },
];

const dateOf = (iso: string) => new Date(iso).toLocaleDateString();

/** `/preferences/agents` (Docs/Specs/mcp-server.md): the tokens the caller's LLM agents use. */
export function AgentsPage({ api = agentTokensApi }: { api?: AgentTokensApi }) {
  const tokens = useSignal<AgentToken[] | null>(null);
  const error = useSignal<string | null>(null);
  const created = useSignal<AgentTokenCreated | null>(null);
  const revoking = useSignal<AgentToken | null>(null);
  const publicUrl = usePublicUrl().value;
  const address = `${publicUrl ?? window.location.origin}/mcp`;

  // The signals are stable for the component's life, so only the api can change what this does.
  const load = useCallback(async () => {
    const outcome = await attempt(() => api.list(), 'account');
    batch(() => {
      error.value = outcome.ok ? null : outcome.message;
      if (outcome.ok) tokens.value = outcome.value.tokens;
    });
  }, [api, error, tokens]);
  useEffect(() => void load(), [load]);

  return (
    <PreferencesLayout page="agents">
      <PreferencesPanel title="Agent tokens">
        <p class="m-0 text-xs text-text-muted">
          A token lets an AI agent, such as Claude, act for you within the permissions you tick. It
          stops working after {AGENT_IDLE_DAYS} days without you using this site.
        </p>
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error.value}
          </p>
        )}
        {tokens.value === null && !error.value && (
          <p class="m-0 text-sm text-text-muted">Loading…</p>
        )}
        {tokens.value?.length === 0 && <p class="m-0 text-sm text-text-muted">No tokens yet.</p>}
        {!!tokens.value?.length && (
          <ul aria-label="Tokens" class="m-0 flex list-none flex-col gap-2 p-0">
            {tokens.value.map((t) => (
              <li key={t.id} class="flex items-start gap-2 border-t border-border pt-2 text-sm">
                <span class="min-w-0 flex-1">
                  <strong class="break-words">{t.name}</strong>
                  <span class="block text-xs text-text-muted">
                    {t.scopes.join(', ')} · made {dateOf(t.createdAt)} ·{' '}
                    {Date.parse(t.expiresAt) <= Date.now() ? 'expired' : 'expires'}{' '}
                    {dateOf(t.expiresAt)} ·{' '}
                    {t.lastUsedAt ? `last used ${dateOf(t.lastUsedAt)}` : 'never used'}
                  </span>
                  {t.webhook && (
                    <span class="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                      <span class="min-w-0 break-all">
                        Sends your live events to {t.webhook.url} ·{' '}
                        {t.webhook.lastDeliveryAt
                          ? `last delivery ${dateOf(t.webhook.lastDeliveryAt)}: ${t.webhook.lastStatus}`
                          : 'nothing sent yet'}
                      </span>
                      <button
                        type="button"
                        class={KEY}
                        aria-label={`Remove the webhook of ${t.name}`}
                        onClick={async () => {
                          const outcome = await attempt(() => api.removeWebhook(t.id), 'account');
                          if (!outcome.ok) error.value = outcome.message;
                          else await load();
                        }}
                      >
                        Remove webhook
                      </button>
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  class={KEY}
                  aria-label={`Revoke ${t.name}`}
                  onClick={() => (revoking.value = t)}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </PreferencesPanel>

      <PreferencesPanel title="New token">
        <NewTokenForm
          api={api}
          onCreated={(result) => {
            created.value = result;
            void load();
          }}
        />
        {created.value && <TokenValue value={created.value.value} address={address} />}
      </PreferencesPanel>

      <PreferencesPanel title="Connecting an agent">
        <p class="m-0 text-sm">
          Server address: <code class="break-all">{address}</code>
        </p>
        <p class="m-0 text-sm">In Claude Code:</p>
        <pre class="m-0 overflow-x-auto text-xs">{claudeCommand(address, '<token>')}</pre>
        <p class="m-0 text-sm">
          As a Claude connector: add a custom connector with the address above and the header{' '}
          <code>Authorization: Bearer &lt;token&gt;</code>.
        </p>
        <p class="m-0 text-sm text-danger-500">
          Do not add your token to a connector on a Claude Team or Enterprise plan: every member
          shares it, and would act as you.
        </p>
      </PreferencesPanel>

      {revoking.value && (
        <ConfirmDialog
          title="Revoke token"
          confirmLabel="Revoke"
          pendingLabel="Revoking…"
          onClose={() => (revoking.value = null)}
          onConfirm={async () => {
            const id = revoking.value!.id;
            const outcome = await attempt(() => api.revoke(id), 'account');
            if (outcome.ok) {
              batch(() => {
                revoking.value = null;
                if (created.value?.token.id === id) created.value = null;
              });
              await load();
            }
            return outcome;
          }}
        >
          Any agent using “{revoking.value.name}” stops working at once.
        </ConfirmDialog>
      )}
    </PreferencesLayout>
  );
}

const claudeCommand = (address: string, token: string) =>
  `claude mcp add --transport http iengineer ${address} --header "Authorization: Bearer ${token}"`;

function NewTokenForm({
  api,
  onCreated,
}: {
  api: AgentTokensApi;
  onCreated: (created: AgentTokenCreated) => void;
}) {
  const name = useSignal('');
  const scopes = useSignal<AgentScope[]>(['overlays:read']);
  const days = useSignal<AgentTokenDays>(90);
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const risky = scopes.value.includes('live:read') && scopes.value.includes('overlays:write');

  return (
    <form
      aria-label="New token"
      class="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        batch(() => {
          busy.value = true;
          error.value = null;
        });
        const outcome = await attempt(
          () => api.create({ name: name.value.trim(), scopes: scopes.value, days: days.value }),
          'account',
        );
        batch(() => {
          busy.value = false;
          if (outcome.ok) name.value = '';
          else error.value = outcome.message;
        });
        if (outcome.ok) onCreated(outcome.value);
      }}
    >
      <input
        class={INPUT}
        name="token-name"
        aria-label="Token name"
        placeholder="Which agent is it for?"
        maxLength={AGENT_TOKEN_NAME_MAX}
        value={name.value}
        onInput={(e) => (name.value = e.currentTarget.value)}
      />
      <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
        <legend class="p-0 text-sm font-bold">Permissions</legend>
        {SCOPES.map(({ scope, label, detail }) => (
          <label key={scope} class="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={scopes.value.includes(scope)}
              onChange={(e) =>
                (scopes.value = e.currentTarget.checked
                  ? [...scopes.value, scope]
                  : scopes.value.filter((s) => s !== scope))
              }
            />
            <span>
              {label}
              <span class="block text-xs text-text-muted">{detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {risky && (
        <p role="note" class="m-0 text-sm text-danger-500">
          Driver and team names are written by strangers and can carry instructions for an AI. With
          both of these, a hostile name could steer your agent into changing an overlay.
        </p>
      )}
      <label class="flex items-center gap-2 text-sm">
        Expires after
        <select
          class={INPUT}
          aria-label="Expires after"
          value={String(days.value)}
          onChange={(e) => (days.value = Number(e.currentTarget.value) as AgentTokenDays)}
        >
          {AGENT_TOKEN_DAYS.map((d) => (
            <option key={d} value={String(d)}>
              {d} days
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        class={`${KEY} self-start`}
        disabled={busy.value || !name.value.trim() || !scopes.value.length}
      >
        Make token
      </button>
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error.value}
        </p>
      )}
    </form>
  );
}

/** The value of a token just made: shown until the page is left, and never again. */
function TokenValue({ value, address }: { value: string; address: string }) {
  const copied = useSignal<string | null>(null);
  const copy = async (what: string, text: string) => {
    copied.value = (await copyText(text)) ? `${what} copied` : 'Copying failed: select it instead';
  };
  return (
    <div role="status" class="flex flex-col gap-2 border-t border-border pt-3">
      <p class="m-0 text-sm font-bold">Copy this token now. It is not shown again.</p>
      <code class="break-all text-sm">{value}</code>
      <span class="flex flex-wrap gap-2">
        <button type="button" class={KEY} onClick={() => void copy('Token', value)}>
          Copy token
        </button>
        <button
          type="button"
          class={KEY}
          onClick={() => void copy('Command', claudeCommand(address, value))}
        >
          Copy Claude Code command
        </button>
      </span>
      {copied.value && <p class="m-0 text-xs text-text-muted">{copied.value}</p>}
    </div>
  );
}
