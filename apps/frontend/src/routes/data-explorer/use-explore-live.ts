import { useEffect } from 'preact/hooks';
import type { ExploreModel } from '@/models/explore-query.model';
import {
  exploreSignals as defaultSignals,
  type ExploreSignals,
} from '@/services/explore-live.service';

/**
 * While the result on screen is live, listens to its session's signal and lets the model fetch it again
 * (Docs/Specs/live-session-charts.md §2). A hidden tab fetches nothing; shown again, it catches up once if a signal came
 * meanwhile.
 */
export function useExploreLive(
  model: ExploreModel,
  signals: ExploreSignals = defaultSignals,
  doc: Document = document,
): void {
  const live = model.result.value?.live === true;
  useEffect(() => {
    if (!live) return;
    let missed = false;
    const hidden = () => doc.visibilityState === 'hidden';
    const leave = signals.subscribe((signal) => {
      if (hidden()) missed = true;
      else model.onSignal(signal);
    });
    const onVisibility = () => {
      if (hidden() || !missed) return;
      missed = false;
      void model.refresh();
    };
    doc.addEventListener('visibilitychange', onVisibility);
    return () => {
      leave();
      doc.removeEventListener('visibilitychange', onVisibility);
    };
  }, [live, model, signals, doc]);
}
