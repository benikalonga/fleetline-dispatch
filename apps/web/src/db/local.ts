import type { Table } from 'dexie';
import type { StopStatus, TripStatus } from '@fleetline/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Hub { id: string; code: string; label: string; type: string }
export interface Vehicle { id: string; code: string; type: string; capacity: number; odometerKm: number; fuelBaseline: number; status: string }
export interface Driver { id: string; code: string; label: string; active: boolean }
export interface Stop { id: string; seq: number; destinationCode: string; consigneeRef: string; parcels: number; deliveredParcels: number; status: StopStatus; failureReason?: string | null }
export interface Trip extends Pending {
  id: string;
  tripNo: string | null;
  originHub: string;
  status: TripStatus;
  driverCode: string | null;
  vehicleCode: string | null;
  plannedStart: string;
  startOdometer?: number | null;
  stops: Stop[];
}
export interface FuelLog extends Pending { id: string; vehicleCode: string; odometerKm: number; centilitres: number; cost: number; lPer100Km: number | null; anomaly: boolean; at: string }

class FleetDb extends BaseDb {
  declare hubs: Table<Hub, string>;
  declare vehicles: Table<Vehicle, string>;
  declare drivers: Table<Driver, string>;
  declare trips: Table<Trip, string>;
  declare fuel: Table<FuelLog, string>;
  declare services: Table<{ id: string; vehicleCode: string }, string>;

  constructor() {
    super('fleetline');
    this.version(1).stores({
      ...BASE_STORES,
      hubs: 'id',
      vehicles: 'id, status',
      drivers: 'id',
      trips: 'id, status, driverCode, plannedStart',
      fuel: 'id, vehicleCode, at',
      services: 'id, vehicleCode',
    });
  }
}

export const db = new FleetDb();

export const ENTITY_TABLES: Record<string, string> = {
  hub: 'hubs',
  vehicle: 'vehicles',
  driver: 'drivers',
  trip: 'trips',
  fuel: 'fuel',
  service: 'services',
};

/** Optimistically patch one stop inside a locally cached trip. */
export async function patchStop(tripId: string, stopId: string, patch: Partial<Stop>): Promise<void> {
  const trip = await db.trips.get(tripId);
  if (!trip) return;
  await db.trips.put({ ...trip, stops: trip.stops.map((s) => (s.id === stopId ? { ...s, ...patch } : s)), _pending: 1 });
}
