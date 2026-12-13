/** @jsxRuntime automatic */
/** @jsxImportSource preact */
// The pragma above is required: this test dir is outside tsconfig's `include`,
// so tsx would otherwise compile JSX with the classic React runtime.
import { expect } from 'chai';
import { render, cleanup } from '@testing-library/preact';
import type { FuelModel } from '@iracing-engineer/types';
import { FuelGauge } from '../src/components/FuelGauge/index.js';

afterEach(cleanup);

const KNOWN: FuelModel = {
  burnRatePerLap: 2.5,
  burnRateConfidence: 1,
  fuelRemaining: 20,
  lapsRemaining: 8,
  fuelToFinish: 25,
  fuelDeficit: 5,
  confidenceLevel: 'high',
  dataSource: 'live',
  lapsSinceCalibration: 0,
  summary: '',
  timeRemaining: null,
};

const UNKNOWN: FuelModel = {
  ...KNOWN,
  burnRatePerLap: null,
  fuelRemaining: null,
  lapsRemaining: null,
  fuelToFinish: null,
  fuelDeficit: null,
  confidenceLevel: 'low',
};

describe('FuelGauge', () => {
  it('should show the fuel, burn rate and laps when every value is known', () => {
    const { getByText } = render(<FuelGauge model={KNOWN} />);
    getByText('20.0L remaining');
    getByText('2.500L/lap');
    getByText('8.0 laps');
  });

  it('should fill the bar to fuel remaining over fuel to finish when both are known', () => {
    const { container } = render(<FuelGauge model={KNOWN} />);
    const fill = container.querySelector<HTMLElement>('.fuel-fill');
    expect(fill?.style.width).to.equal('80%');
  });

  it('should show the deficit when it is above zero', () => {
    const { getByText } = render(<FuelGauge model={KNOWN} />);
    getByText('+5.00L needed');
  });

  it('should show a dash for each value that is null', () => {
    const { getByText } = render(<FuelGauge model={UNKNOWN} />);
    getByText('—L remaining');
    getByText('—L/lap');
    getByText('— laps');
  });

  it('should leave the bar empty when fuel to finish is null', () => {
    const { container } = render(<FuelGauge model={{ ...KNOWN, fuelToFinish: null }} />);
    const fill = container.querySelector<HTMLElement>('.fuel-fill');
    expect(fill?.style.width).to.equal('0%');
  });

  it('should not show a deficit line when the deficit is null', () => {
    const { container } = render(<FuelGauge model={UNKNOWN} />);
    expect(container.querySelector('.deficit')).to.equal(null);
  });
});
