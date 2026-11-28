import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import type { MaintenanceDue } from '@fleetline/shared';
import { Card } from '../components/ui';
import { db } from '../db/local';
import { apiGet } from '../sync/api';

export function Fleet() {
  const vehicles = useLiveQuery(() => db.vehicles.toArray(), [], []);
  const [due, setDue] = useState<Array<MaintenanceDue & { vehicle: string }> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    apiGet<{ items: Array<MaintenanceDue & { vehicle: string }> }>('/reports/maintenance').then((r) => setDue(r.items), (e: Error) => setErr(e.message));
  }, []);
  return (
    <>
      <Card title="Vehicles">
        <table>
          <thead><tr><th>Code</th><th>Type</th><th className="num">Capacity</th><th className="num">Odometer</th><th>Status</th></tr></thead>
          <tbody>{vehicles.map((v) => <tr key={v.id}><td>{v.code}</td><td>{v.type}</td><td className="num">{v.capacity}</td><td className="num">{v.odometerKm} km</td><td>{v.status}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="Maintenance forecast (online)">
        {err && <p className="muted">Unavailable offline: {err}</p>}
        <table>
          <thead><tr><th>Vehicle</th><th>Plan</th><th className="num">km left</th><th className="num">days left</th><th>Status</th></tr></thead>
          <tbody>
            {due?.map((d) => (
              <tr key={`${d.vehicle}-${d.code}`}><td>{d.vehicle}</td><td>{d.code}</td><td className="num">{d.kmRemaining}</td><td className="num">{d.daysRemaining}</td>
                <td><span className={`tag ${d.status === 'OK' ? 'tag-ok' : d.status === 'DUE_SOON' ? 'tag-warn' : 'tag-danger'}`}>{d.status}</span></td></tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
