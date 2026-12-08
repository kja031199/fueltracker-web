import { describe, expect, test } from 'vitest';
import { computeFuelStatistics } from './fuelStatistics';
import { computeServiceCosts } from './serviceCosts';

const fill = (id: string, date: Date, odometer: number, gallons = 10, pricePerGallon = 4) => ({
  id,
  date,
  odometer,
  gallons,
  pricePerGallon,
  isFullTank: true,
  missedPreviousFillUp: false,
});

const fills = [
  fill('a', new Date(2026, 0, 1), 10_000),
  fill('b', new Date(2026, 1, 1), 10_300),
  fill('c', new Date(2026, 2, 1), 10_600),
];

describe('the cost of running a car (#6)', () => {
  test('adds service spend to fuel, and spreads both over the distance', () => {
    const fuel = computeFuelStatistics(fills);
    const costs = computeServiceCosts([{ date: new Date(2026, 1, 15), cost: 60 }], fuel);
    expect(costs.serviceSpend).toBe(60);
    expect(costs.serviceCount).toBe(1);
    expect(costs.runningCost).toBe(fuel.totalSpent + 60);
    // Fuel per mile is 80 / 600; service adds 60 / 600.
    expect(costs.runningCostPerMile).toBeCloseTo((80 + 60) / 600, 10);
  });

  test('fuel-only figures are not changed', () => {
    const fuel = computeFuelStatistics(fills);
    const before = { totalSpent: fuel.totalSpent, costPerMile: fuel.costPerMile };
    computeServiceCosts([{ date: new Date(2026, 1, 15), cost: 60 }], fuel);
    expect({ totalSpent: fuel.totalSpent, costPerMile: fuel.costPerMile }).toEqual(before);
  });

  test('counts only services dated inside the window', () => {
    const from = new Date(2026, 1, 1);
    const fuel = computeFuelStatistics(fills, { from });
    const costs = computeServiceCosts(
      [
        { date: new Date(2025, 11, 31), cost: 500 },
        { date: from, cost: 40 },
        { date: new Date(2026, 2, 1), cost: 20 },
      ],
      fuel,
      { from },
    );
    expect(costs.serviceSpend).toBe(60);
    expect(costs.serviceCount).toBe(2);
    // The window's distance is 600 miles (anchored on the fill-up before it),
    // and the fuel that covered it is 80.
    expect(costs.runningCostPerMile).toBeCloseTo((80 + 60) / 600, 10);
  });

  test('an invalid window is the whole history, as it is for fuel', () => {
    const fuel = computeFuelStatistics(fills);
    const costs = computeServiceCosts([{ date: new Date(2020, 0, 1), cost: 10 }], fuel, {
      from: new Date(Number.NaN),
    });
    expect(costs.serviceSpend).toBe(10);
  });

  test('with no distance, there is no cost per mile — but service spend still counts', () => {
    const fuel = computeFuelStatistics([fills[0]!]);
    const costs = computeServiceCosts([{ date: new Date(2026, 0, 5), cost: 30 }], fuel);
    expect(costs.runningCostPerMile).toBeNull();
    expect(costs.runningCost).toBe(fuel.totalSpent + 30);
  });

  test('service alone over a tracked distance still has a cost per mile', () => {
    const free = [fill('a', new Date(2026, 0, 1), 10_000, 10, 0), fill('b', new Date(2026, 1, 1), 10_500, 10, 0)];
    const fuel = computeFuelStatistics(free);
    expect(fuel.costPerMile).toBeNull();
    expect(computeServiceCosts([{ date: new Date(2026, 0, 2), cost: 50 }], fuel).runningCostPerMile).toBeCloseTo(
      0.1,
      10,
    );
  });

  test('warranty work counts as a service but adds nothing', () => {
    const fuel = computeFuelStatistics(fills);
    const costs = computeServiceCosts([{ date: new Date(2026, 1, 1), cost: 0 }], fuel);
    expect(costs.serviceCount).toBe(1);
    expect(costs.serviceSpend).toBe(0);
    expect(costs.runningCostPerMile).toBe(fuel.costPerMile);
  });

  test('nothing at all is zero spend and no cost per mile', () => {
    const costs = computeServiceCosts([], computeFuelStatistics([]));
    expect(costs).toEqual({ serviceSpend: 0, serviceCount: 0, runningCost: 0, runningCostPerMile: null });
  });

  test('a cost no gate would have let in is not counted', () => {
    const fuel = computeFuelStatistics(fills);
    const costs = computeServiceCosts(
      [
        { date: new Date(2026, 1, 1), cost: Number.POSITIVE_INFINITY },
        { date: new Date(2026, 1, 1), cost: Number.NaN },
        { date: new Date(2026, 1, 1), cost: -100 },
        { date: new Date(Number.NaN), cost: 5 },
        { date: new Date(2026, 1, 1), cost: 25 },
      ],
      fuel,
    );
    expect(costs.serviceSpend).toBe(25);
    expect(costs.serviceCount).toBe(1);
  });
});
