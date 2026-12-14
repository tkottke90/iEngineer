import type { DashboardDTO } from '@iracing-engineer/types';
import { createContext, type ComponentChildren } from 'preact';
import { useContext } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { isSampleName, samples } from './samples';

const DashboardContext = createContext<DashboardDTO>(samples.live);

/** Serves sample data (?sample=live|stale|none) until the live feed is wired in; only this file changes then. */
export function DashboardProvider({ children }: { children: ComponentChildren }) {
  const { query } = useLocation();
  const dashboard = isSampleName(query.sample) ? samples[query.sample] : samples.live;
  return <DashboardContext.Provider value={dashboard}>{children}</DashboardContext.Provider>;
}

export function useDashboard(): DashboardDTO {
  return useContext(DashboardContext);
}
