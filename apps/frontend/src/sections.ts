import { ChartLine, Gauge, Layers, MonitorPlay, type LucideIcon } from 'lucide-preact';

export interface Section {
  path: string;
  label: string;
  /** For the phone tab bar. */
  shortLabel: string;
  description: string;
  icon: LucideIcon;
}

// The header nav, the phone tab bar and the Home launcher all read this list.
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
    path: '/overlays',
    label: 'Overlays',
    shortLabel: 'Overlays',
    description: 'OBS overlay templates.',
    icon: Layers,
  },
];

export function isCurrentSection(section: Section, path: string): boolean {
  return path === section.path || path.startsWith(`${section.path}/`);
}
