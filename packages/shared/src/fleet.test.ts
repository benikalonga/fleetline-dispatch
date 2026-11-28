import { describe, expect, it } from 'vitest';
import { fuelAnomaly, litresPer100Km, maintenanceDue, stopOutcome, transition } from './fleet';

describe('trip lifecycle', () => {
  it('allows the happy path', () => {
    expect(transition('PLANNED', 'ASSIGN')).toBe('ASSIGNED');
    expect(transition('ASSIGNED', 'START')).toBe('IN_TRANSIT');
    expect(transition('IN_TRANSIT', 'FINISH')).toBe('COMPLETED');
  });
  it('rejects illegal transitions', () => {
    expect(() => transition('PLANNED', 'START')).toThrow();
    expect(() => transition('IN_TRANSIT', 'CANCEL')).toThrow();
    expect(() => transition('COMPLETED', 'ASSIGN')).toThrow();
  });
  it('classifies deliveries', () => {
    expect(stopOutcome(5, 5)).toBe('DELIVERED');
    expect(stopOutcome(5, 3)).toBe('PARTIAL');
    expect(stopOutcome(5, 0)).toBe('FAILED');
  });
});

describe('fuel', () => {
  it('computes consumption and flags anomalies', () => {
    expect(litresPer100Km(10_000, 10_400, 4_800)).toBe(12);
    expect(litresPer100Km(10_000, 10_000, 4_800)).toBeNull();
    expect(fuelAnomaly(16, 12)).toBe(true);
    expect(fuelAnomaly(14, 12)).toBe(false);
  });
});

describe('maintenanceDue', () => {
  const plan = { code: 'SERVICE_A', everyKm: 10_000, everyDays: 180 };
  it('uses whichever limit comes first', () => {
    expect(maintenanceDue(plan, { odometerKm: 50_000, date: '2026-01-01' }, { odometerKm: 55_000, date: '2026-03-01' }).status).toBe('OK');
    expect(maintenanceDue(plan, { odometerKm: 50_000, date: '2026-01-01' }, { odometerKm: 59_700, date: '2026-03-01' }).status).toBe('DUE_SOON');
    expect(maintenanceDue(plan, { odometerKm: 50_000, date: '2026-01-01' }, { odometerKm: 51_000, date: '2026-07-15' }).status).toBe('OVERDUE');
  });
});
