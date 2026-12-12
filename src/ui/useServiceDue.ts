import { useMemo } from 'react';
import { latestKnownOdometer, serviceDueList, type ServiceDue } from '../domain/serviceDue';
import { useFuelLog } from './fuelLog';

/**
 * The selected car's service reminders (#6), most urgent first: one per kind
 * with an interval, measured from its last service of that kind against the
 * latest known odometer — the highest of its fill-ups and its services.
 *
 * In-app only: measured when a screen draws, so nothing reminds anyone while
 * the app is closed (#4). Whoever shows them says so.
 */
export function useServiceDue(): readonly ServiceDue[] {
  const { vehicles, selectedVehicleId, fillUps, services } = useFuelLog();
  const intervals = vehicles.find((vehicle) => vehicle.id === selectedVehicleId)?.serviceIntervals;
  return useMemo(() => {
    if (intervals === undefined) return [];
    const history = services.map((s) => ({ kind: s.kind, date: new Date(s.date), odometer: s.odometer }));
    const latest = latestKnownOdometer(
      fillUps.map((f) => f.odometer),
      services,
    );
    return serviceDueList(intervals, history, latest, new Date());
  }, [intervals, services, fillUps]);
}
