import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db, type Trip } from '../db/local';
import { getSession } from '../sync/session';
import { syncManager } from '../sync/manager';

interface DraftStop { id: string; destinationCode: string; consigneeRef: string; parcels: string }
const blank = (): DraftStop => ({ id: crypto.randomUUID(), destinationCode: '', consigneeRef: 'CNS_', parcels: '1' });

export function Dispatch() {
  const hubs = useLiveQuery(() => db.hubs.toArray(), [], []);
  const vehicles = useLiveQuery(() => db.vehicles.toArray(), [], []);
  const drivers = useLiveQuery(() => db.drivers.toArray(), [], []);
  const board = useLiveQuery(() => db.trips.where('status').anyOf('PLANNED', 'ASSIGNED', 'IN_TRANSIT').sortBy('plannedStart'), [], []);
  const [origin, setOrigin] = useState('HUB_A');
  const [when, setWhen] = useState(new Date(Date.now() + 36e5).toISOString().slice(0, 16));
  const [stops, setStops] = useState<DraftStop[]>([blank()]);
  const [assign, setAssign] = useState<Record<string, { driver: string; vehicle: string }>>({});
  const isDispatcher = getSession().roles.split(',').includes('DISPATCHER');

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const id = crypto.randomUUID();
    const data = { id, originHub: origin, plannedStart: new Date(when).toISOString(), stops: stops.map((s) => ({ id: s.id, destinationCode: s.destinationCode, consigneeRef: s.consigneeRef, parcels: Number(s.parcels) })) };
    const row: Trip = { id, tripNo: null, originHub: origin, status: 'PLANNED', driverCode: null, vehicleCode: null, plannedStart: data.plannedStart, stops: data.stops.map((s, i) => ({ ...s, seq: i + 1, deliveredParcels: 0, status: 'PENDING' as const })), _pending: 1 };
    await db.transaction('rw', db.trips, db.outbox, async () => {
      await db.trips.put(row);
      await syncManager.enqueue('trip', 'create', data, { table: 'trips', id });
    });
    setStops([blank()]);
  };

  const doAssign = async (tripId: string) => {
    const a = assign[tripId];
    if (!a?.driver || !a.vehicle) return;
    await db.trips.update(tripId, { status: 'ASSIGNED', driverCode: a.driver, vehicleCode: a.vehicle, _pending: 1 });
    await syncManager.enqueue('trip', 'assign', { tripId, driverCode: a.driver, vehicleCode: a.vehicle });
  };

  if (!isDispatcher) return <Card><Empty>Set roles to DISPATCHER and scope to DISPATCH in Settings to use the dispatch board.</Empty></Card>;

  return (
    <>
      <Card title="Dispatch board">
        {board.length === 0 && <Empty>No open trips.</Empty>}
        <ul className="list">
          {board.map((t) => (
            <li key={t.id}>
              <div>
                <strong>{t.tripNo ?? 'new'} · {t.status}</strong> <PendingTag pending={t._pending} />
                <p className="muted">{t.originHub} → {t.stops.map((s) => s.destinationCode).join(' → ')} · {t.stops.reduce((a, s) => a + s.parcels, 0)} parcels</p>
                {t.driverCode && <p className="muted">{t.driverCode} · {t.vehicleCode}</p>}
              </div>
              {t.status !== 'IN_TRANSIT' && (
                <div className="row">
                  <select value={assign[t.id]?.driver ?? ''} onChange={(e) => setAssign({ ...assign, [t.id]: { driver: e.target.value, vehicle: assign[t.id]?.vehicle ?? '' } })} style={{ width: 'auto' }}>
                    <option value="">Driver</option>{drivers.map((d) => <option key={d.id} value={d.code}>{d.code}</option>)}
                  </select>
                  <select value={assign[t.id]?.vehicle ?? ''} onChange={(e) => setAssign({ ...assign, [t.id]: { driver: assign[t.id]?.driver ?? '', vehicle: e.target.value } })} style={{ width: 'auto' }}>
                    <option value="">Vehicle</option>{vehicles.filter((v) => v.status === 'AVAILABLE' || v.code === t.vehicleCode).map((v) => <option key={v.id} value={v.code}>{v.code} ({v.capacity})</option>)}
                  </select>
                  <button className="primary" onClick={() => void doAssign(t.id)}>Assign</button>
                  <button className="danger" onClick={() => void syncManager.enqueue('trip', 'cancel', { tripId: t.id, reason: prompt('Cancel reason') || 'Cancelled by dispatcher' })}>Cancel</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Plan a trip">
        <form className="form" onSubmit={create}>
          <div className="grid">
            <Field label="Origin hub"><select value={origin} onChange={(e) => setOrigin(e.target.value)}>{hubs.filter((h) => h.type === 'DEPOT').map((h) => <option key={h.id} value={h.code}>{h.code}</option>)}</select></Field>
            <Field label="Planned start"><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          </div>
          {stops.map((s, i) => (
            <div className="grid" key={s.id}>
              <Field label={`Stop ${i + 1}`}><select value={s.destinationCode} onChange={(e) => setStops(stops.map((x, j) => (i === j ? { ...x, destinationCode: e.target.value } : x)))} required><option value="">—</option>{hubs.map((h) => <option key={h.id} value={h.code}>{h.code}</option>)}</select></Field>
              <Field label="Consignee ref"><input value={s.consigneeRef} onChange={(e) => setStops(stops.map((x, j) => (i === j ? { ...x, consigneeRef: e.target.value.toUpperCase() } : x)))} /></Field>
              <Field label="Parcels"><input type="number" min={1} value={s.parcels} onChange={(e) => setStops(stops.map((x, j) => (i === j ? { ...x, parcels: e.target.value } : x)))} /></Field>
            </div>
          ))}
          <div className="row">
            <button type="button" onClick={() => setStops([...stops, blank()])}>+ Stop</button>
            <button className="primary">Create trip</button>
          </div>
        </form>
      </Card>
    </>
  );
}
