import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { formatMinor, fuelAnomaly, litresPer100Km, toMinor } from '@fleetline/shared';
import { Card, Field } from '../components/ui';
import { db } from '../db/local';
import { syncManager } from '../sync/manager';

export function Fuel() {
  const vehicles = useLiveQuery(() => db.vehicles.toArray(), [], []);
  const [vehicle, setVehicle] = useState('');
  const [odo, setOdo] = useState('');
  const [litres, setLitres] = useState('');
  const [cost, setCost] = useState('');
  const logs = useLiveQuery(() => (vehicle ? db.fuel.where('vehicleCode').equals(vehicle).reverse().sortBy('at') : []), [vehicle], []);
  const v = vehicles.find((x) => x.code === vehicle);
  const prev = logs[0];
  const cl = Math.round(Number(litres) * 100);
  const l100 = prev && odo ? litresPer100Km(prev.odometerKm, Number(odo), cl) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = crypto.randomUUID();
    let minor = 0;
    try { minor = toMinor(cost || '0', 'USD'); } catch { return; }
    await db.transaction('rw', db.fuel, db.outbox, async () => {
      await db.fuel.put({ id, vehicleCode: vehicle, odometerKm: Number(odo), centilitres: cl, cost: minor, lPer100Km: l100, anomaly: !!v && fuelAnomaly(l100, v.fuelBaseline), at: new Date().toISOString(), _pending: 1 });
      await syncManager.enqueue('fuel', 'log', { id, vehicleCode: vehicle, odometerKm: Number(odo), centilitres: cl, cost: minor, at: new Date().toISOString() }, { table: 'fuel', id });
    });
    setOdo(''); setLitres(''); setCost('');
  };

  return (
    <>
      <Card title="Log a full-tank fill">
        <form className="form" onSubmit={submit}>
          <div className="grid">
            <Field label="Vehicle">
              <select value={vehicle} onChange={(e) => setVehicle(e.target.value)} required>
                <option value="">—</option>
                {vehicles.map((x) => <option key={x.id} value={x.code}>{x.code} · {x.type}</option>)}
              </select>
            </Field>
            <Field label="Odometer (km)" hint={prev ? `Last fill at ${prev.odometerKm} km` : undefined}><input type="number" inputMode="numeric" value={odo} onChange={(e) => setOdo(e.target.value)} required /></Field>
            <Field label="Litres"><input inputMode="decimal" value={litres} onChange={(e) => setLitres(e.target.value)} required /></Field>
            <Field label="Cost (USD)"><input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} required /></Field>
          </div>
          {l100 !== null && v && <p className={fuelAnomaly(l100, v.fuelBaseline) ? 'error' : 'muted'}>{l100} L/100 km (baseline {v.fuelBaseline}){fuelAnomaly(l100, v.fuelBaseline) ? ' - unusually high, will be flagged' : ''}</p>}
          <button className="primary">Save fill</button>
        </form>
      </Card>
      {logs.length > 0 && (
        <Card title={`Recent fills · ${vehicle}`}>
          <ul className="list">
            {logs.slice(0, 10).map((l) => (
              <li key={l.id}><span>{new Date(l.at).toLocaleDateString()} · {l.odometerKm} km · {(l.centilitres / 100).toFixed(2)} L</span><span>{l.lPer100Km ?? '—'} L/100 {l.anomaly && <span className="tag tag-danger">anomaly</span>} {formatMinor(l.cost, 'USD')}</span></li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
