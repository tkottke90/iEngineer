import { AppLayout } from '@/components/layout/app-layout';
import { useDashboard } from '@/dashboard/context';
import { Launcher } from './launcher';
import { PlayerCar } from './player-car';
import { SessionStrip } from './session-strip';

export function Home() {
  const dashboard = useDashboard();

  return (
    <AppLayout subHeader={<SessionStrip dashboard={dashboard} />}>
      <h1 class="sr-only">Home</h1>
      <div class="flex flex-col gap-6">
        <PlayerCar dashboard={dashboard} />
        <Launcher />
      </div>
    </AppLayout>
  );
}
