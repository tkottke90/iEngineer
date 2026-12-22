import { readFileSync } from 'node:fs';
import path from 'node:path';

// The Windows installers on the GitHub Release of the server's version, as the fake GitHub (Environment/fake-github.ts)
// serves them and the Get client suite expects them. The names follow the real release's; the sizes are v1.1.0's.

/** The e2e server's version (apps/server/package.json), whose Release the Get client page offers. */
export const SERVER_VERSION: string = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'server', 'package.json'), 'utf8'),
).version;

export interface Installer {
  /** The button's label on the Get client page. */
  label: string;
  /** The Release asset's name for a version. */
  name: (version: string) => string;
  size: number;
  /** The size as the page shows it. */
  shownSize: string;
  /** The file's first bytes: the format's signature, so a saved file is recognisably the installer. */
  magic: number[];
}

export const CLIENT_INSTALLERS = {
  exe: {
    label: 'Executable (.exe)',
    name: (version) => `iRacing.Engineer_${version}_x64-setup.exe`,
    size: 4_076_554,
    shownSize: '4.1 MB',
    // "MZ", a Windows executable.
    magic: [0x4d, 0x5a],
  },
  msi: {
    label: 'Installer (.msi)',
    name: (version) => `iRacing.Engineer_${version}_x64_en-US.msi`,
    size: 6_004_736,
    shownSize: '6.0 MB',
    // An OLE compound file, which an MSI is.
    magic: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  },
} satisfies Record<'exe' | 'msi', Installer>;
