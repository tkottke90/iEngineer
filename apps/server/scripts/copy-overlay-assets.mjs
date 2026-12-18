// tsc emits only compiled TypeScript: copy the overlay browser files and seed templates next to the built code, where
// the server reads them at runtime (src/entities/overlays/static-assets.ts).
import { cpSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
for (const dir of ['browser', 'seeds']) {
  cpSync(
    path.join(root, 'src/entities/overlays', dir),
    path.join(root, 'dist/entities/overlays', dir),
    {
      recursive: true,
    },
  );
}
