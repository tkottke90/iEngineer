import type { FuelModel } from '@iracing-engineer/types';

interface FuelGaugeProps {
  model: FuelModel;
}

const UNKNOWN = '—';

function fixed(value: number | null, digits: number): string {
  return value === null ? UNKNOWN : value.toFixed(digits);
}

export function FuelGauge({ model }: FuelGaugeProps) {
  const { fuelRemaining, fuelToFinish, fuelDeficit } = model;
  const pct =
    fuelRemaining !== null && fuelToFinish !== null
      ? Math.min(100, Math.max(0, (fuelRemaining / fuelToFinish) * 100))
      : 0;
  const isDeficit = fuelDeficit !== null && fuelDeficit > 0;

  return (
    <div class="fuel-gauge">
      <div class="fuel-bar">
        <div class="fuel-fill" style={{ width: `${pct}%` }} />
      </div>
      <div class="fuel-stats">
        <span>{fixed(fuelRemaining, 1)}L remaining</span>
        <span>{fixed(model.burnRatePerLap, 3)}L/lap</span>
        <span>{fixed(model.lapsRemaining, 1)} laps</span>
        {isDeficit && <span class="deficit">+{fuelDeficit.toFixed(2)}L needed</span>}
      </div>
      <div class="fuel-meta">
        <span class={`confidence-${model.confidenceLevel}`}>{model.confidenceLevel}</span>
        <span class="source">{model.dataSource}</span>
      </div>
    </div>
  );
}
