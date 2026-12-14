import { LocationProvider, Route, Router } from 'preact-iso';
import { Home } from '@/routes/home/home';
import { NotFound } from '@/routes/not-found';
import { RaceControl } from '@/routes/race-control/race-control';
import { sections } from '@/sections';

// Links under /api (sign in, log out) are server pages: preact-iso must let the browser navigate to them.
export const CLIENT_ROUTES = /^\/(?!api(\/|$))/;

export function App() {
  return (
    <LocationProvider scope={CLIENT_ROUTES}>
      <Router>
        <Route path="/" component={Home} />
        {/* Sections not built yet render NotFound inside the shell. */}
        <Route path="/race-control" component={RaceControl} />
        {sections
          .filter((section) => section.path !== '/race-control')
          .map((section) => (
            <Route key={section.path} path={section.path} component={NotFound} />
          ))}
        <Route path="/preferences" component={NotFound} />
        <Route default component={NotFound} />
      </Router>
    </LocationProvider>
  );
}
