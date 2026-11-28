import { Router } from 'express';
import { maintenanceDue } from '@fleetline/shared';
import { pool } from '../db/pool';
import { ah, requireRole } from '../http/context';

export const domainRouter = Router();

/** Maintenance forecast for every vehicle and applicable plan. */
domainRouter.get(
  '/reports/maintenance',
  ah(async (_req, res) => {
    const vehicles: any[] = await pool.query('SELECT * FROM vehicles ORDER BY code');
    const plans: any[] = await pool.query('SELECT * FROM maintenance_plans');
    const last: any[] = await pool.query(
      `SELECT r.vehicle_code, r.plan_code, r.odometer_km, r.service_date FROM maintenance_records r
       JOIN (SELECT vehicle_code, plan_code, MAX(service_date) AS d FROM maintenance_records GROUP BY vehicle_code, plan_code) x
         ON x.vehicle_code = r.vehicle_code AND x.plan_code = r.plan_code AND x.d = r.service_date`,
    );
    const today = new Date().toISOString().slice(0, 10);
    const rows = vehicles.flatMap((v) =>
      plans
        .filter((p) => p.vehicle_type === v.vehicle_type)
        .map((p) => {
          const l = last.find((x) => x.vehicle_code === v.code && x.plan_code === p.code);
          return {
            vehicle: v.code,
            ...maintenanceDue({ code: p.code, everyKm: p.every_km, everyDays: p.every_days }, { odometerKm: l?.odometer_km ?? 0, date: l?.service_date ?? '2000-01-01' }, { odometerKm: v.odometer_km, date: today }),
          };
        }),
    );
    res.json({ asOf: today, items: rows });
  }),
);

/** Delivery KPIs: on-time-in-full style success rate per driver. */
domainRouter.get(
  '/reports/delivery-performance',
  requireRole('DISPATCHER'),
  ah(async (_req, res) => {
    const rows = await pool.query(
      `SELECT t.driver_code, COUNT(*) AS stops,
              CAST(SUM(s.stop_status = 'DELIVERED') AS SIGNED) AS delivered,
              CAST(SUM(s.stop_status = 'PARTIAL') AS SIGNED) AS partial,
              CAST(SUM(s.stop_status = 'FAILED') AS SIGNED) AS failed,
              ROUND(100 * SUM(s.delivered_parcels) / NULLIF(SUM(s.parcels), 0), 1) AS parcel_success_pct
       FROM trip_stops s JOIN trips t ON t.id = s.trip_id WHERE t.trip_status = 'COMPLETED' GROUP BY t.driver_code`,
    );
    res.json({ drivers: rows });
  }),
);

domainRouter.get(
  '/reports/fuel',
  ah(async (_req, res) => {
    const rows = await pool.query(
      `SELECT vehicle_code, COUNT(*) AS fills, ROUND(AVG(l_per_100km), 1) AS avg_l100, CAST(SUM(anomaly) AS SIGNED) AS anomalies, CAST(SUM(cost) AS SIGNED) AS cost
       FROM fuel_logs GROUP BY vehicle_code ORDER BY vehicle_code`,
    );
    res.json({ vehicles: rows });
  }),
);
