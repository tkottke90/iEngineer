import { Router } from 'express';
import { AuthRouter } from '../../handlers/auth.js';
import { createPipelineRouter } from '../../handlers/pipeline.js';
import { createDashboardRouter } from '../../handlers/dashboard.js';
import { createRequireLive } from '../../live-viewers.js';
import { createMetricsRouter } from '../../handlers/metrics.js';
import { createExploreRouter } from '../../handlers/explore.js';
import { createSessionsRouter } from '../../handlers/sessions.js';
import { createFuelSettingsRouter } from '../../handlers/fuel-settings.js';
import {
  createOverlayEditorRouter,
  createStyleEditorRouter,
} from '../../handlers/overlay-editor.js';
import { createUploadMiddleware } from '../../handlers/overlay-upload.js';
import { createAppRouter } from '../../handlers/app.js';
import { createUsersRouter } from '../../handlers/users.js';
import { createAgentTokensRouter } from '../../handlers/agent-tokens.js';
import { requireUser } from '../../middleware/auth.js';
import { createClientsRouter } from '../../handlers/clients.js';
import { createSchedulesRouter } from '../../handlers/schedules.js';
import { createDiscordRouter } from '../../handlers/discord.js';
import { createDiscordInteractionsRouter } from '../../handlers/discord-interactions.js';
import { getVersion } from '../../handlers/version.js';
import { requireDesktopUser } from '../../entities/desktop-auth.js';
import { createClientDownloadsRouter } from '../../handlers/client-downloads.js';
import { createClientRelease } from '../../entities/client-release.js';
import { SERVER_VERSION } from '../../version.js';

export const v1_Router = Router();

// The server's version, for the desktop client's mismatch check (Docs/Specs/release-deployment.md §2): unauthenticated.
v1_Router.get('/version', getVersion);

v1_Router.use('/auth', AuthRouter);
// The live session's race data and dashboard: signed-in users who may watch it (Docs/Specs/session-bindings.md §5).
const requireLive = createRequireLive();
v1_Router.use(createPipelineRouter({ requireUser, requireLive }));
v1_Router.use(createDashboardRouter({ requireUser, requireLive }));
// Configurable metrics: signed-in users only.
v1_Router.use('/metrics', createMetricsRouter({ requireUser }));
// The Data Explorer's ad-hoc queries: signed-in users only, over sessions they may see.
v1_Router.use('/explore', createExploreRouter({ requireUser }));
// A session's race event history: signed-in users only.
v1_Router.use('/sessions', createSessionsRouter({ requireUser }));
// Fuel settings per car and track, for the estimate without in-car fuel: signed-in users only.
v1_Router.use('/fuel-settings', createFuelSettingsRouter({ requireUser }));
// The overlay and style editor: signed-in users, each item to its owner and viewers (Docs/Specs/overlay-ownership.md).
const upload = createUploadMiddleware();
v1_Router.use('/overlays', createOverlayEditorRouter({ requireUser, upload }));
v1_Router.use('/styles', createStyleEditorRouter({ requireUser, upload }));
// Endurance race schedules: signed-in users, each schedule to its members (Docs/Specs/schedule-core.md).
v1_Router.use('/schedules', createSchedulesRouter({ requireUser }));
// Discord (Docs/Specs/discord-core.md): the interactions endpoint is public, Discord signing each request; it is mounted
// before the bot routes, which are signed-in users', each on their own bot.
v1_Router.use('/discord/interactions', createDiscordInteractionsRouter());
v1_Router.use('/discord', createDiscordRouter({ requireUser }));
// Everyone who has signed in, for sharing overlays and styles: signed-in users only.
v1_Router.use('/users', createUsersRouter({ requireUser }));
// The tokens a user's LLM agents use (Docs/Specs/mcp-server.md): browser sign-in only, never a token.
v1_Router.use('/agent-tokens', createAgentTokensRouter({ requireUser }));
// App-wide settings the browser needs, such as the public address for overlay URLs: signed-in users only.
v1_Router.use('/app', createAppRouter({ requireUser }));
// The Windows client's installers, streamed from the server's own Release: signed-in users only
// (Docs/Specs/client-download.md). Not under /clients, which takes desktop tokens. GITHUB_API_URL is for the e2e run's
// fake GitHub only, so it is not a config key.
v1_Router.use(
  '/downloads',
  createClientDownloadsRouter({
    requireUser,
    release: createClientRelease({
      fetch,
      version: SERVER_VERSION,
      now: Date.now,
      apiUrl: process.env.GITHUB_API_URL || undefined,
    }),
    fetch,
    version: SERVER_VERSION,
  }),
);
// Desktop clients registering to the user signed in on them: desktop access tokens only (Docs/Specs/iracing-account-link.md).
v1_Router.use('/clients', createClientsRouter({ requireDesktopUser }));
