/**
 * The dashboard's headline stats, ported from `Shared/Statistics/KPI.swift`.
 *
 * A `KPI` is a **value**, not words (#94): which stat it is, its canonical
 * number (miles, US gallons, US MPG, the amount as typed), and what its
 * secondary line is about. The maths already happened in `fuelStatistics.ts`;
 * the words, units and currency are the screen's (`ui/kpiText.ts`). It used
 * to build the card's three strings here — "Total Spent", "Best: …", "/mo
 * avg" — which put English in the domain layer.
 *
 * Two details carried over deliberately:
 *
 * - **`id` is stable across unit changes**, while the title the screen builds
 *   from it is not. Switching to metric rewrites "Avg MPG" into "Avg
 *   L/100km", and a stable key is what lets the list update a card in place
 *   instead of tearing it down and building a new one.
 * - **`value` may be `null`**, meaning "no data yet" — distinct from a
 *   formatted zero. A new vehicle has no economy, and showing "0.0 MPG" would
 *   be a claim rather than an absence.
 *
 * As with the vehicle showdown, the upstream `icon` field is dropped: it holds
 * SF Symbol names, and `id` already identifies each card for the view layer.
 */

import type { FuelStatistics } from './fuelStatistics';
import type { Metric } from './metric';
import type { ServiceCosts } from './serviceCosts';

/** The cards, in display order. */
export const KPI_IDS = [
  'avgEconomy',
  'lastEconomy',
  'totalSpent',
  'costPerDistance',
  'avgPrice',
  'distanceTracked',
  'fillUps',
  'totalVolume',
] as const;

/**
 * The running-cost cards (#6), in display order: service spend, fuel plus
 * service, and the cost per mile with service. A set of their own, beside the
 * fuel cards, so the fuel-only figures stay exactly as they were.
 */
export const RUNNING_COST_KPI_IDS = ['serviceSpend', 'runningCost', 'runningCostPerDistance'] as const;

export type KpiId = (typeof KPI_IDS)[number] | (typeof RUNNING_COST_KPI_IDS)[number];

/** What a card's secondary line is about, with its canonical value. */
export type KpiDetail =
  | { readonly kind: 'bestEconomy'; readonly mpg: number }
  | { readonly kind: 'monthlySpend'; readonly amount: number }
  | { readonly kind: 'lastPrice'; readonly pricePerGallon: number }
  | { readonly kind: 'milesPerFill'; readonly miles: number }
  | { readonly kind: 'gallonsPerFill'; readonly gallons: number }
  | { readonly kind: 'costPerFill'; readonly amount: number }
  | { readonly kind: 'serviceCount'; readonly count: number };

export interface KPI {
  readonly id: KpiId;
  /**
   * The canonical value: MPG, an amount, a price per gallon, a cost per mile,
   * miles, a count, gallons. `null` means "no data yet", which is not the same
   * as a zero.
   */
  readonly value: number | null;
  readonly detail: KpiDetail | null;
  readonly metric: Metric;
}

/** The full KPI set for the dashboard, in canonical units. */
export function dashboardKPIs(stats: FuelStatistics): KPI[] {
  return [
    { id: 'avgEconomy', value: stats.averageMPG, detail: null, metric: 'economy' },
    {
      id: 'lastEconomy',
      value: stats.lastMPG,
      detail: stats.bestMPG === null ? null : { kind: 'bestEconomy', mpg: stats.bestMPG },
      metric: 'economy',
    },
    {
      id: 'totalSpent',
      value: stats.totalSpent,
      detail: stats.averageMonthlySpend === null ? null : { kind: 'monthlySpend', amount: stats.averageMonthlySpend },
      metric: 'spending',
    },
    { id: 'costPerDistance', value: stats.costPerMile, detail: null, metric: 'spending' },
    {
      id: 'avgPrice',
      value: stats.averagePricePerGallon,
      detail:
        stats.lastPricePerGallon === null ? null : { kind: 'lastPrice', pricePerGallon: stats.lastPricePerGallon },
      metric: 'price',
    },
    {
      id: 'distanceTracked',
      value: stats.milesTracked,
      detail:
        stats.averageMilesBetweenFillUps === null
          ? null
          : { kind: 'milesPerFill', miles: stats.averageMilesBetweenFillUps },
      metric: 'distance',
    },
    {
      id: 'fillUps',
      value: stats.fillUpCount,
      detail:
        stats.averageGallonsPerFillUp === null
          ? null
          : { kind: 'gallonsPerFill', gallons: stats.averageGallonsPerFillUp },
      metric: 'distance',
    },
    {
      id: 'totalVolume',
      value: stats.totalGallons,
      detail: stats.averageFillUpCost === null ? null : { kind: 'costPerFill', amount: stats.averageFillUpCost },
      metric: 'price',
    },
  ];
}

/** The running-cost cards for the same range, from `computeServiceCosts`. */
export function runningCostKPIs(costs: ServiceCosts): KPI[] {
  return [
    {
      id: 'serviceSpend',
      value: costs.serviceSpend,
      detail: { kind: 'serviceCount', count: costs.serviceCount },
      metric: 'spending',
    },
    { id: 'runningCost', value: costs.runningCost, detail: null, metric: 'spending' },
    { id: 'runningCostPerDistance', value: costs.runningCostPerMile, detail: null, metric: 'spending' },
  ];
}
