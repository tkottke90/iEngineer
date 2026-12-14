import { LocationProvider, Route, Router } from 'preact-iso';
import { DashboardProvider } from '@/dashboard/context';
import { Home } from '@/routes/home/home';
import { NotFound } from '@/routes/not-found';
import { sections } from '@/sections';

export function App() {
  return (
    <LocationProvider>
      {/* Inside LocationProvider: it picks the sample from the query string. */}
      <DashboardProvider>
        <Router>
          <Route path="/" component={Home} />
          {/* Not built yet: the sections render NotFound inside the shell. */}
          {sections.map((section) => (
            <Route key={section.path} path={section.path} component={NotFound} />
          ))}
          <Route path="/preferences" component={NotFound} />
          <Route default component={NotFound} />
        </Router>
      </DashboardProvider>
    </LocationProvider>
  );
}
