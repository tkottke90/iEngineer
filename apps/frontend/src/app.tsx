import { LocationProvider, Route, Router } from 'preact-iso';
import { Home } from '@/routes/home/home';
import { NotFound } from '@/routes/not-found';
import { sections } from '@/sections';

export function App() {
  return (
    <LocationProvider>
      <Router>
        <Route path="/" component={Home} />
        {/* Not built yet: the sections render NotFound inside the shell. */}
        {sections.map((section) => (
          <Route key={section.path} path={section.path} component={NotFound} />
        ))}
        <Route path="/preferences" component={NotFound} />
        <Route default component={NotFound} />
      </Router>
    </LocationProvider>
  );
}
