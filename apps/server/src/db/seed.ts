import { randomUUID } from 'node:crypto';
import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

/** Placeholder fleet: hub/site codes instead of addresses, driver codes instead of people. */
async function main(): Promise<void> {
  await withTx(async (conn) => {
    const hubs = [['HUB_A', 'DEPOT_A', 'DEPOT'], ['HUB_B', 'DEPOT_B', 'DEPOT'], ['SITE_001', 'CUSTOMER_SITE_001', 'CUSTOMER_SITE'], ['SITE_002', 'CUSTOMER_SITE_002', 'CUSTOMER_SITE'], ['SITE_003', 'CUSTOMER_SITE_003', 'CUSTOMER_SITE'], ['PTN_001', 'PARTNER_001', 'PARTNER']] as const;
    for (const [code, label, type] of hubs) {
      await conn.query('INSERT IGNORE INTO hubs VALUES (?, ?, ?)', [code, label, type]);
      await emit(conn, [{ entity: 'hub', id: code, data: { id: code, code, label, type } }]);
    }
    const vehicles = [['VEH-001', 'VAN', 120, 42_000, 11.5], ['VEH-002', 'VAN', 120, 18_500, 11.0], ['VEH-003', 'TRUCK', 600, 150_200, 28.0], ['VEH-004', 'MOTORBIKE', 12, 9_800, 3.2]] as const;
    for (const [code, type, cap, odo, base] of vehicles) {
      await conn.query('INSERT IGNORE INTO vehicles (code, vehicle_type, capacity_parcels, odometer_km, fuel_baseline_l100) VALUES (?, ?, ?, ?, ?)', [code, type, cap, odo, base]);
      await emit(conn, [{ entity: 'vehicle', id: code, data: { id: code, code, type, capacity: cap, odometerKm: odo, fuelBaseline: base, status: 'AVAILABLE' } }]);
    }
    for (const n of [1, 2, 3, 4]) {
      const code = `DRV_${String(n).padStart(3, '0')}`;
      await conn.query('INSERT IGNORE INTO drivers VALUES (?, ?, ?, 1)', [code, `DRIVER_${String(n).padStart(3, '0')}`, n === 3 ? 'C' : 'B']);
      await emit(conn, [{ entity: 'driver', id: code, scope: 'DISPATCH', data: { id: code, code, label: `DRIVER_${String(n).padStart(3, '0')}`, active: true } }]);
    }
    const plans = [['VAN_10K', 'VAN', 'Van service every 10 000 km', 10_000, 180], ['TRUCK_15K', 'TRUCK', 'Truck service every 15 000 km', 15_000, 120], ['MOTO_3K', 'MOTORBIKE', 'Motorbike service every 3 000 km', 3_000, 90]] as const;
    for (const [code, type, label, km, days] of plans) await conn.query('INSERT IGNORE INTO maintenance_plans VALUES (?, ?, ?, ?, ?)', [code, type, label, km, days]);
    // Recent services so seeded vehicles are dispatchable.
    const today = new Date().toISOString().slice(0, 10);
    for (const [veh, plan, odo] of [['VEH-001', 'VAN_10K', 40_000], ['VEH-002', 'VAN_10K', 17_000], ['VEH-003', 'TRUCK_15K', 145_000], ['VEH-004', 'MOTO_3K', 9_000]] as const) {
      const [exists] = await conn.query('SELECT id FROM maintenance_records WHERE vehicle_code = ?', [veh]);
      if (!exists) await conn.query('INSERT INTO maintenance_records VALUES (?, ?, ?, ?, ?, 0, ?)', [randomUUID(), veh, plan, odo, today, 'SEED']);
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
