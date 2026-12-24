import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { loginFailed } from '@/services/api';
import { takeReturnPath } from '@/services/return-path';

/** Goes back to the page a sign-in interrupted, once it has returned to the app. Renders nothing. */
export function ReturnAfterSignIn(): null {
  const { path, route } = useLocation();
  useEffect(() => {
    // A failed sign-in keeps the page for the next try.
    if (path !== '/' || loginFailed(window.location.search)) return;
    const saved = takeReturnPath();
    if (saved) route(saved, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- only on the load sign-in returns to
  return null;
}
