import type { Preferences } from '@iracing-engineer/types';
import { CalendarDays, ChartLine, Gauge, House, MonitorPlay, type LucideIcon } from 'lucide-preact';
import { useCurrentUser } from '@/services/user.service';

export interface NavItem {
  path: string;
  label: string;
  /** For the phone tab bar. */
  shortLabel: string;
  icon: LucideIcon;
}

export interface Section extends NavItem {
  description: string;
}

// The Home launcher reads this list; the header nav and the phone tab bar read navItems.
export const sections: Section[] = [
  {
    path: '/race-control',
    label: 'Race Control',
    shortLabel: 'Race',
    description: 'Strategy, stints and the camera.',
    icon: Gauge,
  },
  {
    path: '/stream-control',
    label: 'Stream Control',
    shortLabel: 'Stream',
    description: 'What the broadcast shows.',
    icon: MonitorPlay,
  },
  {
    path: '/data-explorer',
    label: 'Data Explorer',
    shortLabel: 'Data',
    description: 'Laps and series for the session.',
    icon: ChartLine,
  },
  {
    path: '/schedule',
    label: 'Schedule',
    shortLabel: 'Schedule',
    description: 'Plan who drives and spots in endurance races.',
    icon: CalendarDays,
  },
];

export const home: NavItem = { path: '/', label: 'Home', shortLabel: 'Home', icon: House };

export const navItems: NavItem[] = [home, ...sections];

const STREAM_CONTROL = '/stream-control';

/**
 * The sections the user wants (Docs/Specs/preferences.md §3): streaming off leaves out Stream Control, whose routes
 * still open by URL. Without preferences (no user yet) every section shows.
 */
export function visibleSections(preferences: Preferences | null | undefined): Section[] {
  return preferences?.streaming.enabled === false
    ? sections.filter((s) => s.path !== STREAM_CONTROL)
    : sections;
}

/** The launcher's sections for the signed-in user. */
export function useVisibleSections(): Section[] {
  return visibleSections(useCurrentUser().value?.preferences);
}

/** The header's and tab bar's items for the signed-in user. */
export function useVisibleNavItems(): NavItem[] {
  return [home, ...useVisibleSections()];
}

export function isCurrent(item: NavItem, path: string): boolean {
  if (item.path === '/') return path === '/';
  return path === item.path || path.startsWith(`${item.path}/`);
}
