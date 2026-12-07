import type { FuelStatistics, StatisticsWindow } from './fuelStatistics';

/**
 * What a car costs to run, fuel and service together (#6), for the
 * dashboard's range. Fuel-only figures stay in `FuelStatistics`, unchanged;
 * these sit beside them.
 *
 * Service counts when it is **dated inside the window** — unlike a fill-up, it
 * fuels no distance, so nothing straddles the edge (#51). Cost per mile
 * spreads it over the same distance the fuel figure uses, so the two are
 * directly comparable: `runningCostPerMile − costPerMile` is service's share.
 */
export interface ServiceCosts {
  readonly serviceSpend: number;
  readonly serviceCount: number;
  /** Fuel spend plus service spend. */
  readonly runningCost: number;
  /** `null` with no distance tracked, as `costPerMile` is. */
  readonly runningCostPerMile: number | null;
}

export function computeServiceCosts(
  services: readonly { readonly date: Date; readonly cost: number }[],
  fuel: Pick<FuelStatistics, 'totalSpent' | 'costPerMile' | 'milesTracked'>,
  window: StatisticsWindow = {},
): ServiceCosts {
  const from = window.from?.getTime();
  const windowed = from !== undefined && Number.isFinite(from);

  let serviceSpend = 0;
  let serviceCount = 0;
  for (const s of services) {
    const at = s.date.getTime();
    // A cost or date no gate would have let in is not a service to count.
    if (!Number.isFinite(at) || !Number.isFinite(s.cost) || s.cost < 0) continue;
    if (windowed && at < (from as number)) continue;
    serviceSpend += s.cost;
    serviceCount += 1;
  }

  // Service alone, over a tracked distance, still has a cost per mile.
  const perMile = fuel.milesTracked > 0 ? (fuel.costPerMile ?? 0) + serviceSpend / fuel.milesTracked : 0;
  const runningCostPerMile = perMile > 0 ? perMile : null;

  return {
    serviceSpend,
    serviceCount,
    runningCost: fuel.totalSpent + serviceSpend,
    runningCostPerMile,
  };
}
