import {
  fuelAnomaly,
  fuelLogSchema,
  litresPer100Km,
  maintenanceDue,
  maintenanceSchema,
  stopArriveSchema,
  stopCompleteSchema,
  stopOutcome,
  transition,
  tripAssignSchema,
  tripCancelSchema,
  tripCreateSchema,
  tripFinishSchema,
  tripStartSchema,
  type TripEvent,
  type TripStatus,
} from '@fleetline/shared';
import type { Conn } from '../db/pool';
import { DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

export const DISPATCH_SCOPE = 'DISPATCH';
const ts = (iso: string) => iso.slice(0, 23).replace('T', ' ');

function role(ctx: RequestContext, ...roles: string[]) {
  if (!roles.some((r) => ctx.roles.includes(r))) throw new DomainError(`Requires role ${roles.join(' or ')}`, 'FORBIDDEN');
}

/** Trip snapshots go to the dispatch board and to the assigned driver's phone. */
async function tripChanges(conn: Conn, id: string, previousDriver?: string | null): Promise<Change[]> {
  const [t] = await conn.query('SELECT * FROM trips WHERE id = ?', [id]);
  const stops = await conn.query('SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY seq', [id]);
  const data = {
    id, tripNo: t.trip_no, originHub: t.origin_hub, status: t.trip_status, driverCode: t.driver_code, vehicleCode: t.vehicle_code,
    plannedStart: t.planned_start, startedAt: t.started_at, finishedAt: t.finished_at, startOdometer: t.start_odometer, endOdometer: t.end_odometer,
    stops: stops.map((s: any) => ({
      id: s.id, seq: s.seq, destinationCode: s.destination_code, consigneeRef: s.consignee_ref, parcels: s.parcels, deliveredParcels: s.delivered_parcels,
      status: s.stop_status, failureReason: s.failure_reason, arrivedAt: s.arrived_at, completedAt: s.completed_at,
    })),
  };
  const out: Change[] = [{ entity: 'trip', id, scope: DISPATCH_SCOPE, data }];
  if (t.driver_code) out.push({ entity: 'trip', id, scope: t.driver_code, data });
  if (previousDriver && previousDriver !== t.driver_code) out.push({ entity: 'trip', id, op: 'delete', scope: previousDriver, data: {} });
  return out;
}

async function vehicleChange(conn: Conn, code: string): Promise<Change> {
  const [v] = await conn.query('SELECT * FROM vehicles WHERE code = ?', [code]);
  return { entity: 'vehicle', id: code, data: { id: code, code, type: v.vehicle_type, capacity: v.capacity_parcels, odometerKm: v.odometer_km, fuelBaseline: Number(v.fuel_baseline_l100), status: v.vehicle_status } };
}

async function lockTrip(conn: Conn, id: string) {
  const [t] = await conn.query('SELECT * FROM trips WHERE id = ? FOR UPDATE', [id]);
  if (!t) throw new NotFoundError('Trip');
  return t;
}

function step(status: TripStatus, event: TripEvent): TripStatus {
  try {
    return transition(status, event);
  } catch (e) {
    throw new DomainError((e as Error).message, 'STATE');
  }
}

function asDriver(ctx: RequestContext, trip: { driver_code: string | null }) {
  invariant(trip.driver_code && ctx.scopes.includes(trip.driver_code), 'This trip is not assigned to this device');
}

/** Overdue plans block a vehicle from being dispatched. */
export async function overduePlans(conn: Conn, vehicleCode: string): Promise<string[]> {
  const [v] = await conn.query('SELECT * FROM vehicles WHERE code = ?', [vehicleCode]);
  const plans = await conn.query('SELECT * FROM maintenance_plans WHERE vehicle_type = ?', [v.vehicle_type]);
  const out: string[] = [];
  for (const p of plans) {
    const [last] = await conn.query('SELECT odometer_km, service_date FROM maintenance_records WHERE vehicle_code = ? AND plan_code = ? ORDER BY service_date DESC LIMIT 1', [vehicleCode, p.code]);
    const due = maintenanceDue(
      { code: p.code, everyKm: p.every_km, everyDays: p.every_days },
      { odometerKm: last?.odometer_km ?? 0, date: last?.service_date ?? '2000-01-01' },
      { odometerKm: v.odometer_km, date: new Date().toISOString().slice(0, 10) },
    );
    if (due.status === 'OVERDUE') out.push(p.code);
  }
  return out;
}

const create = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DISPATCHER');
  const t = tripCreateSchema.parse(data);
  const codes = [t.originHub, ...t.stops.map((s) => s.destinationCode)];
  const hubs: any[] = await conn.query('SELECT code FROM hubs WHERE code IN (?)', [[...new Set(codes)]]);
  const unknown = codes.filter((c) => !hubs.some((h) => h.code === c));
  invariant(!unknown.length, `Unknown hub/site codes: ${[...new Set(unknown)].join(', ')}`);
  const [{ n }] = await conn.query('SELECT COUNT(*) AS n FROM trips');
  await conn.query('INSERT INTO trips (id, trip_no, origin_hub, planned_start, created_by) VALUES (?, ?, ?, ?, ?)', [
    t.id, `TRP-${String(Number(n) + 1).padStart(6, '0')}`, t.originHub, ts(t.plannedStart), ctx.actorId,
  ]);
  let seq = 0;
  for (const s of t.stops) {
    await conn.query('INSERT INTO trip_stops (id, trip_id, seq, destination_code, consignee_ref, parcels) VALUES (?, ?, ?, ?, ?, ?)', [s.id, t.id, ++seq, s.destinationCode, s.consigneeRef, s.parcels]);
  }
  return tripChanges(conn, t.id);
};

const assign = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DISPATCHER');
  const a = tripAssignSchema.parse(data);
  const trip = await lockTrip(conn, a.tripId);
  const next = step(trip.trip_status, 'ASSIGN');
  const [driver] = await conn.query('SELECT * FROM drivers WHERE code = ?', [a.driverCode]);
  invariant(driver?.active, `Driver ${a.driverCode} is not active`);
  const [v] = await conn.query('SELECT * FROM vehicles WHERE code = ? FOR UPDATE', [a.vehicleCode]);
  invariant(v, `Unknown vehicle ${a.vehicleCode}`);
  invariant(v.vehicle_status === 'AVAILABLE' || trip.vehicle_code === v.code, `Vehicle ${v.code} is ${v.vehicle_status}`);
  const [{ parcels }] = await conn.query('SELECT CAST(SUM(parcels) AS SIGNED) AS parcels FROM trip_stops WHERE trip_id = ?', [trip.id]);
  invariant(Number(parcels) <= v.capacity_parcels, `Load of ${parcels} parcels exceeds vehicle capacity ${v.capacity_parcels}`);
  const overdue = await overduePlans(conn, v.code);
  invariant(!overdue.length, `Vehicle ${v.code} has overdue maintenance: ${overdue.join(', ')}`);
  const [busy] = await conn.query("SELECT trip_no FROM trips WHERE driver_code = ? AND trip_status IN ('ASSIGNED', 'IN_TRANSIT') AND id <> ?", [a.driverCode, trip.id]);
  invariant(!busy, `Driver already has active trip ${busy?.trip_no}`);

  const changes: Change[] = [];
  if (trip.vehicle_code && trip.vehicle_code !== v.code) {
    await conn.query("UPDATE vehicles SET vehicle_status = 'AVAILABLE' WHERE code = ?", [trip.vehicle_code]);
    changes.push(await vehicleChange(conn, trip.vehicle_code));
  }
  await conn.query("UPDATE vehicles SET vehicle_status = 'IN_USE' WHERE code = ?", [v.code]);
  await conn.query('UPDATE trips SET trip_status = ?, driver_code = ?, vehicle_code = ? WHERE id = ?', [next, a.driverCode, v.code, trip.id]);
  return [...changes, await vehicleChange(conn, v.code), ...(await tripChanges(conn, trip.id, trip.driver_code))];
};

const start = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DRIVER');
  const s = tripStartSchema.parse(data);
  const trip = await lockTrip(conn, s.tripId);
  asDriver(ctx, trip);
  const next = step(trip.trip_status, 'START');
  const [v] = await conn.query('SELECT odometer_km FROM vehicles WHERE code = ? FOR UPDATE', [trip.vehicle_code]);
  invariant(s.odometerKm >= v.odometer_km, `Odometer ${s.odometerKm} is below the last recorded ${v.odometer_km} km`);
  await conn.query('UPDATE trips SET trip_status = ?, started_at = ?, start_odometer = ? WHERE id = ?', [next, ts(s.at), s.odometerKm, trip.id]);
  await conn.query('UPDATE vehicles SET odometer_km = ? WHERE code = ?', [s.odometerKm, trip.vehicle_code]);
  return [await vehicleChange(conn, trip.vehicle_code), ...(await tripChanges(conn, trip.id))];
};

async function lockStop(conn: Conn, ctx: RequestContext, stopId: string) {
  const [s] = await conn.query('SELECT * FROM trip_stops WHERE id = ? FOR UPDATE', [stopId]);
  if (!s) throw new NotFoundError('Stop');
  const trip = await lockTrip(conn, s.trip_id);
  asDriver(ctx, trip);
  invariant(trip.trip_status === 'IN_TRANSIT', 'Start the trip before working on stops');
  return { s, trip };
}

const arrive = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DRIVER');
  const a = stopArriveSchema.parse(data);
  const { s, trip } = await lockStop(conn, ctx, a.stopId);
  invariant(s.stop_status === 'PENDING', `Stop is already ${s.stop_status}`);
  await conn.query("UPDATE trip_stops SET stop_status = 'ARRIVED', arrived_at = ? WHERE id = ?", [ts(a.at), s.id]);
  return tripChanges(conn, trip.id);
};

const complete = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DRIVER');
  const c = stopCompleteSchema.parse(data);
  const { s, trip } = await lockStop(conn, ctx, c.stopId);
  invariant(s.stop_status === 'PENDING' || s.stop_status === 'ARRIVED', `Stop is already ${s.stop_status}`);
  invariant(c.deliveredParcels <= s.parcels, `Only ${s.parcels} parcels are on this stop`);
  const outcome = stopOutcome(s.parcels, c.deliveredParcels);
  // Proof of delivery: the consignee confirms with their reference; failures need a reason.
  if (outcome !== 'FAILED') invariant(c.consigneeRef === s.consignee_ref, 'Consignee reference does not match - delivery not confirmed');
  if (outcome !== 'DELIVERED') invariant(c.failureReason, 'A reason is required for partial or failed deliveries');
  await conn.query('UPDATE trip_stops SET stop_status = ?, delivered_parcels = ?, failure_reason = ?, arrived_at = COALESCE(arrived_at, ?), completed_at = ? WHERE id = ?', [
    outcome, c.deliveredParcels, c.failureReason ?? null, ts(c.at), ts(c.at), s.id,
  ]);
  return tripChanges(conn, trip.id);
};

const finish = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DRIVER');
  const f = tripFinishSchema.parse(data);
  const trip = await lockTrip(conn, f.tripId);
  asDriver(ctx, trip);
  const next = step(trip.trip_status, 'FINISH');
  const [open] = await conn.query("SELECT seq FROM trip_stops WHERE trip_id = ? AND stop_status IN ('PENDING', 'ARRIVED') LIMIT 1", [trip.id]);
  invariant(!open, `Stop ${open?.seq} is still open`);
  invariant(f.odometerKm >= trip.start_odometer, 'End odometer is below start odometer');
  await conn.query('UPDATE trips SET trip_status = ?, finished_at = ?, end_odometer = ? WHERE id = ?', [next, ts(f.at), f.odometerKm, trip.id]);
  await conn.query("UPDATE vehicles SET vehicle_status = 'AVAILABLE', odometer_km = GREATEST(odometer_km, ?) WHERE code = ?", [f.odometerKm, trip.vehicle_code]);
  return [await vehicleChange(conn, trip.vehicle_code), ...(await tripChanges(conn, trip.id))];
};

const cancel = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DISPATCHER');
  const c = tripCancelSchema.parse(data);
  const trip = await lockTrip(conn, c.tripId);
  const next = step(trip.trip_status, 'CANCEL');
  await conn.query('UPDATE trips SET trip_status = ?, cancel_reason = ? WHERE id = ?', [next, c.reason, trip.id]);
  const changes: Change[] = [];
  if (trip.vehicle_code) {
    await conn.query("UPDATE vehicles SET vehicle_status = 'AVAILABLE' WHERE code = ?", [trip.vehicle_code]);
    changes.push(await vehicleChange(conn, trip.vehicle_code));
  }
  return [...changes, ...(await tripChanges(conn, trip.id))];
};

const fuel = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'DRIVER');
  const f = fuelLogSchema.parse(data);
  const [v] = await conn.query('SELECT * FROM vehicles WHERE code = ? FOR UPDATE', [f.vehicleCode]);
  invariant(v, `Unknown vehicle ${f.vehicleCode}`);
  const [prev] = await conn.query('SELECT odometer_km FROM fuel_logs WHERE vehicle_code = ? ORDER BY odometer_km DESC LIMIT 1', [v.code]);
  invariant(!prev || f.odometerKm > prev.odometer_km, `Odometer must exceed the previous fill (${prev?.odometer_km} km)`);
  const l100 = prev ? litresPer100Km(prev.odometer_km, f.odometerKm, f.centilitres) : null;
  const anomaly = fuelAnomaly(l100, Number(v.fuel_baseline_l100));
  const driver = ctx.scopes[0] ?? ctx.actorId;
  await conn.query('INSERT INTO fuel_logs (id, vehicle_code, driver_code, odometer_km, centilitres, cost, l_per_100km, anomaly, logged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    f.id, v.code, driver, f.odometerKm, f.centilitres, f.cost, l100, anomaly ? 1 : 0, ts(f.at),
  ]);
  await conn.query('UPDATE vehicles SET odometer_km = GREATEST(odometer_km, ?) WHERE code = ?', [f.odometerKm, v.code]);
  const log = { id: f.id, vehicleCode: v.code, driverCode: driver, odometerKm: f.odometerKm, centilitres: f.centilitres, cost: f.cost, lPer100Km: l100, anomaly, at: f.at };
  return [await vehicleChange(conn, v.code), { entity: 'fuel', id: f.id, scope: driver, data: log }, { entity: 'fuel', id: f.id, scope: DISPATCH_SCOPE, data: log }];
};

const maintenance = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'WORKSHOP');
  const m = maintenanceSchema.parse(data);
  const [v] = await conn.query('SELECT * FROM vehicles WHERE code = ? FOR UPDATE', [m.vehicleCode]);
  invariant(v, `Unknown vehicle ${m.vehicleCode}`);
  const [p] = await conn.query('SELECT * FROM maintenance_plans WHERE code = ? AND vehicle_type = ?', [m.planCode, v.vehicle_type]);
  invariant(p, `Plan ${m.planCode} does not apply to ${v.vehicle_type}`);
  await conn.query('INSERT INTO maintenance_records (id, vehicle_code, plan_code, odometer_km, service_date, cost, recorded_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    m.id, v.code, p.code, m.odometerKm, m.date, m.cost, ctx.actorId,
  ]);
  await conn.query('UPDATE vehicles SET odometer_km = GREATEST(odometer_km, ?) WHERE code = ?', [m.odometerKm, v.code]);
  return [await vehicleChange(conn, v.code), { entity: 'service', id: m.id, data: { ...m, recordedBy: ctx.actorId } }];
};

export const fleetCommands: CommandRegistry = {
  'trip.create': create,
  'trip.assign': assign,
  'trip.start': start,
  'trip.finish': finish,
  'trip.cancel': cancel,
  'stop.arrive': arrive,
  'stop.complete': complete,
  'fuel.log': fuel,
  'maintenance.complete': maintenance,
};
