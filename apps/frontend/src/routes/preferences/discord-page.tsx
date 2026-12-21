import { useMemo } from 'preact/hooks';
import { DiscordBot } from '@/models/discord-bot.model';
import { DiscordPanel } from './discord-panel';
import { PreferencesLayout, PreferencesPanel } from './preferences-layout';

const newModel = () => new DiscordBot();

/** `/preferences/discord` (Docs/Specs/discord-core.md §1): the caller's own Discord bot. */
export function DiscordPage({ modelFor = newModel }: { modelFor?: () => DiscordBot }) {
  const model = useMemo(modelFor, [modelFor]);
  return (
    <PreferencesLayout page="discord">
      <PreferencesPanel title="Discord">
        <DiscordPanel model={model} />
      </PreferencesPanel>
    </PreferencesLayout>
  );
}
