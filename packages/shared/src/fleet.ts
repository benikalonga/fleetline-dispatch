import { z } from 'zod';
import { codeSchema, idSchema, isoDateSchema } from './sync';

export const TRIP_STATUSES = ['PLANNED', 'ASSIGNED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];
export type TripEvent = 'ASSIGN' | 'START' | 'FINISH' | 'CANCEL';

const TRANSITIONS: Record<TripStatus, Partial<Record<TripEvent, TripStatus>>> = {
  PLANNED: { ASSIGN: 'ASSIGNED', CANCEL: 'CANCELLED' },
  ASSIGNED: { ASSIGN: 'ASSIGNED', START: 'IN_TRANSIT', CANCEL: 'CANCELLED' },
  IN_TRANSIT: { FINISH: 'COMPLETED' },
  COMPLETED: {},
  CANCELLED: {},
};

/** Trip lifecycle guard: returns the next status or throws for an illegal event. */
export function transition(from: TripStatus, event: TripEvent): TripStatus {
  const to = TRANSITIONS[from][event];
  if (!to) throw new RangeError(`Cannot ${event} a trip that is ${from}`);
  return to;
}

export type StopStatus = 'PENDING' | 'ARRIVED' | 'DELIVERED' | 'PARTIAL' | 'FAILED';
export const FAILURE_REASONS = ['CONSIGNEE_ABSENT', 'REFUSED', 'DAMAGED', 'SITE_CLOSED', 'NO_ACCESS'] as const;

export function stopOutcome(parcels: number, delivered: number): StopStatus {
  if (delivered <= 0) return 'FAILED';
  return delivered >= parcels ? 'DELIVERED' : 'PARTIAL';
}

const ts = z.string().datetime();
const km = z.number().int().nonnegative().max(5_000_000);

export const tripCreateSchema = z.object({
  id: idSchema,
  originHub: codeSchema,
  plannedStart: ts,
  stops: z
    .array(z.object({ id: idSchema, destinationCode: codeSchema, consigneeRef: z.string().regex(/^CNS_[A-Z0-9]{4,20}$/, 'Consignee ref like CNS_XXXX'), parcels: z.number().int().positive().max(10_000) }))
    .min(1)
    .max(50),
});
export const tripAssignSchema = z.object({ tripId: idSchema, driverCode: codeSchema, vehicleCode: codeSchema });
export const tripStartSchema = z.object({ tripId: idSchema, odometerKm: km, at: ts });
export const tripFinishSchema = z.object({ tripId: idSchema, odometerKm: km, at: ts });
export const tripCancelSchema = z.object({ tripId: idSchema, reason: z.string().min(3).max(200) });
export const stopArriveSchema = z.object({ stopId: idSchema, at: ts });
export const stopCompleteSchema = z.object({
  stopId: idSchema,
  deliveredParcels: z.number().int().nonnegative(),
  consigneeRef: z.string().min(1),
  failureReason: z.enum(FAILURE_REASONS).optional(),
  at: ts,
});
export const fuelLogSchema = z.object({
  id: idSchema,
  vehicleCode: codeSchema,
  odometerKm: km,
  /** Centilitres to keep integers (4520 = 45.20 L). */
  centilitres: z.number().int().positive().max(200_000),
  cost: z.number().int().nonnegative(),
  at: ts,
});
export const maintenanceSchema = z.object({ id: idSchema, vehicleCode: codeSchema, planCode: codeSchema, odometerKm: km, date: isoDateSchema, cost: z.number().int().nonnegative() });

/** Litres per 100 km between two consecutive full-tank fills (cl / km). */
export function litresPer100Km(prevOdometer: number, odometer: number, centilitres: number): number | null {
  const distance = odometer - prevOdometer;
  if (distance <= 0) return null;
  return Math.round((centilitres / distance) * 10) / 10;
}

export function fuelAnomaly(lPer100: number | null, baseline: number, tolerance = 0.25): boolean {
  return lPer100 !== null && lPer100 > baseline * (1 + tolerance);
}

export interface MaintenancePlan {
  code: string;
  everyKm: number;
  everyDays: number;
}

export interface MaintenanceDue {
  code: string;
  kmRemaining: number;
  daysRemaining: number;
  status: 'OK' | 'DUE_SOON' | 'OVERDUE';
}

/** Whichever limit (distance or time) comes first triggers the service. */
export function maintenanceDue(
  plan: MaintenancePlan,
  last: { odometerKm: number; date: string },
  now: { odometerKm: number; date: string },
  soonKm = 500,
  soonDays = 7,
): MaintenanceDue {
  const kmRemaining = last.odometerKm + plan.everyKm - now.odometerKm;
  const days = Math.floor((Date.parse(now.date) - Date.parse(last.date)) / 86_400_000);
  const daysRemaining = plan.everyDays - days;
  const status = kmRemaining <= 0 || daysRemaining <= 0 ? 'OVERDUE' : kmRemaining <= soonKm || daysRemaining <= soonDays ? 'DUE_SOON' : 'OK';
  return { code: plan.code, kmRemaining, daysRemaining, status };
}
