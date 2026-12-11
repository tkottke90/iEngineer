import { Button } from '@/components/ui/button';
import { Scene } from '@/components/scene';

export function Home() {
  return (
    <main class="mx-auto max-w-3xl space-y-4 p-6">
      <h1 class="text-2xl font-semibold">BeamNG Track</h1>
      <Scene />
      <Button>Get started</Button>
    </main>
  );
}
