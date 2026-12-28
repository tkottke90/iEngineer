import { LocationProvider, Route, Router } from 'preact-iso';
import { ReturnAfterSignIn } from '@/components/return-after-sign-in';
import { DataExplorer } from '@/routes/data-explorer/data-explorer';
import { MetricFieldPage } from '@/routes/data-explorer/metric-field-page';
import { MetricsPage } from '@/routes/data-explorer/metrics-page';
import { ReferencePage } from '@/routes/data-explorer/reference-page';
import { AgentsPage } from '@/routes/preferences/agents-page';
import { DiscordPage } from '@/routes/preferences/discord-page';
import { DrivingPage } from '@/routes/preferences/driving-page';
import { GeneralPage } from '@/routes/preferences/general-page';
import { PreferencesRedirect } from '@/routes/preferences/preferences-layout';
import { StreamingPage } from '@/routes/preferences/streaming-page';
import { GetClientPage } from '@/routes/get-client/get-client-page';
import { Home } from '@/routes/home/home';
import { NotFound } from '@/routes/not-found';
import { RaceControl } from '@/routes/race-control/race-control';
import { JoinPage } from '@/routes/schedule/join-page';
import { ScheduleListPage } from '@/routes/schedule/list-page';
import { GeneratePage } from '@/routes/schedule/generate-page';
import { SetupPage } from '@/routes/schedule/setup-page';
import { StreamBroadcast } from '@/routes/stream-control/broadcast';
import { StreamOverview } from '@/routes/stream-control/overview';
import { OverlayEditorPage } from '@/routes/stream-control/overlay-editor/overlay-editor';
import { StreamOverlays } from '@/routes/stream-control/overlays';
import { StreamControlRedirect } from '@/routes/stream-control/stream-control';
import { StyleEditorPage } from '@/routes/stream-control/styles/style-editor';
import { StreamStyles } from '@/routes/stream-control/styles/styles';
import { sections } from '@/sections';

// /mcp is the agents' endpoint. Links under /api (sign in, log out) are server pages: preact-iso must let the browser navigate to them.
export const CLIENT_ROUTES = /^\/(?!(api|mcp)(\/|$))/;

/** Sections with pages of their own; the others render NotFound inside the shell. */
const BUILT = ['/race-control', '/stream-control', '/data-explorer', '/schedule'];

export function App() {
  return (
    <LocationProvider scope={CLIENT_ROUTES}>
      <ReturnAfterSignIn />
      <Router>
        <Route path="/" component={Home} />
        <Route path="/race-control" component={RaceControl} />
        <Route path="/data-explorer" component={DataExplorer} />
        <Route path="/data-explorer/metrics" component={MetricsPage} />
        <Route path="/data-explorer/metrics/:id" component={MetricFieldPage} />
        <Route path="/data-explorer/reference" component={ReferencePage} />
        <Route path="/stream-control" component={StreamControlRedirect} />
        <Route path="/stream-control/overview" component={StreamOverview} />
        <Route path="/stream-control/broadcast" component={StreamBroadcast} />
        <Route path="/stream-control/overlays" component={StreamOverlays} />
        <Route path="/stream-control/overlays/:owner/:slug" component={OverlayEditorPage} />
        <Route path="/stream-control/styles" component={StreamStyles} />
        <Route path="/stream-control/styles/:owner/:slug" component={StyleEditorPage} />
        <Route path="/schedule" component={ScheduleListPage} />
        {/* Before /schedule/:id, which would take "join" as an id. */}
        <Route path="/schedule/join/:token" component={JoinPage} />
        <Route path="/schedule/:id" component={SetupPage} />
        <Route path="/schedule/:id/generate" component={GeneratePage} />
        {sections
          .filter((section) => !BUILT.includes(section.path))
          .map((section) => (
            <Route key={section.path} path={section.path} component={NotFound} />
          ))}
        <Route path="/get-client" component={GetClientPage} />
        <Route path="/preferences" component={PreferencesRedirect} />
        <Route path="/preferences/general" component={GeneralPage} />
        <Route path="/preferences/streaming" component={StreamingPage} />
        <Route path="/preferences/driving" component={DrivingPage} />
        <Route path="/preferences/discord" component={DiscordPage} />
        <Route path="/preferences/agents" component={AgentsPage} />
        <Route default component={NotFound} />
      </Router>
    </LocationProvider>
  );
}
