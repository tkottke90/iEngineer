import { AppLayout } from '@/components/layout/app-layout';
import { useDashboard } from '@/services/race-control.service';
import { Launcher } from './launcher';
import { PlayerCar } from './player-car';
import { SessionStrip } from './session-strip';

export function Home() {
  const snapshot = useDashboard().value;

  return (
    <AppLayout subHeader={<SessionStrip snapshot={snapshot} />}>
      <h1 class="sr-only">Home</h1>
      <div class="flex flex-col gap-6">
        <PlayerCar snapshot={snapshot} />
        <Launcher />
      </div>
    </AppLayout>
  );
}
