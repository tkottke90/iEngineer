import { LocationProvider, Route, Router } from 'preact-iso';
import { Home } from '@/routes/home';
import { NotFound } from '@/routes/not-found';

export function App() {
  return (
    <LocationProvider>
      <Router>
        <Route path="/" component={Home} />
        <Route default component={NotFound} />
      </Router>
    </LocationProvider>
  );
}
