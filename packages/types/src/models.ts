export type FuelDataSource = 'live' | 'blended' | 'estimated';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface FuelModel {
  burnRatePerLap: number | null;
  burnRateConfidence: number;
  fuelRemaining: number | null;
  lapsRemaining: number | null;
  fuelToFinish: number | null;
  fuelDeficit: number | null;
  confidenceLevel: ConfidenceLevel;
  dataSource: FuelDataSource;
  lapsSinceCalibration: number;
  summary: string;
  timeRemaining: number | null;
}

export type DegradationSignal = 'nominal' | 'watch' | 'critical';

export interface TireModel {
  /** The compound name from the session's DriverTires, or null when unknown. */
  compound: string | null;
  lapAge: number;
  setsRemaining: number;
  paceDegradationTrend: number;
  degradationSignal: DegradationSignal;
  degradationConfidence: ConfidenceLevel;
}

export type BattleStatus = 'open' | 'closing' | 'battle' | 'resolved';

export interface GapModel {
  leadCarIdx: number;
  trailCarIdx: number;
  gapSeconds: number;
  gapTrend: number;
  closingRate: number;
  lapsToContact: number | null;
  battleStatus: BattleStatus;
}
