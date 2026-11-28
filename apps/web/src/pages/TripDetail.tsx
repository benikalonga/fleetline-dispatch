import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { FAILURE_REASONS, stopOutcome } from '@fleetline/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db, patchStop, type Stop } from '../db/local';
import { syncManager } from '../sync/manager';

const now = () => new Date().toISOString();

function StopCard({ tripId, stop, active }: { tripId: string; stop: Stop; active: boolean }) {
  const [delivered, setDelivered] = useState(String(stop.parcels));
  const [ref, setRef] = useState('CNS_');
  const [reason, setReason] = useState('');
  const open = stop.status === 'PENDING' || stop.status === 'ARRIVED';
  const outcome = stopOutcome(stop.parcels, Number(delivered));

  const arrive = async () => {
    await patchStop(tripId, stop.id, { status: 'ARRIVED' });
    await syncManager.enqueue('stop', 'arrive', { stopId: stop.id, at: now() });
  };
  const complete = async () => {
    await patchStop(tripId, stop.id, { status: outcome, deliveredParcels: Number(delivered), failureReason: reason || null });
    await syncManager.enqueue('stop', 'complete', { stopId: stop.id, deliveredParcels: Number(delivered), consigneeRef: ref, failureReason: reason || undefined, at: now() });
  };

  return (
    <Card title={`Stop ${stop.seq} · ${stop.destinationCode}`} actions={<span className={`tag ${stop.status === 'DELIVERED' ? 'tag-ok' : stop.status === 'FAILED' ? 'tag-danger' : 'tag-warn'}`}>{stop.status}</span>}>
      <p className="muted">{stop.parcels} parcel(s) · consignee {stop.consigneeRef.slice(0, 6)}…</p>
      {active && stop.status === 'PENDING' && <button onClick={() => void arrive()}>Arrived</button>}
      {active && open && (
        <div className="form" style={{ marginTop: '0.75rem' }}>
          <div className="grid">
            <Field label="Parcels delivered"><input type="number" min={0} max={stop.parcels} value={delivered} onChange={(e) => setDelivered(e.target.value)} /></Field>
            <Field label="Consignee confirmation ref" hint="Read from the consignee's delivery slip"><input value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} /></Field>
          </div>
          {outcome !== 'DELIVERED' && (
            <Field label="Reason">
              <select value={reason} onChange={(e) => setReason(e.target.value)} required>
                <option value="">—</option>
                {FAILURE_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </Field>
          )}
          <button className="primary" disabled={outcome !== 'DELIVERED' && !reason} onClick={() => void complete()}>Confirm {outcome.toLowerCase()}</button>
        </div>
      )}
      {!open && stop.failureReason && <p className="muted">Reason: {stop.failureReason}</p>}
    </Card>
  );
}

export function TripDetail() {
  const { id = '' } = useParams();
  const trip = useLiveQuery(() => db.trips.get(id), [id]);
  const vehicle = useLiveQuery(() => (trip?.vehicleCode ? db.vehicles.get(trip.vehicleCode) : undefined), [trip?.vehicleCode]);
  const [odo, setOdo] = useState('');
  if (!trip) return <Empty>Trip not on this device.</Empty>;
  const allResolved = trip.stops.every((s) => s.status !== 'PENDING' && s.status !== 'ARRIVED');

  const start = async () => {
    await db.trips.update(id, { status: 'IN_TRANSIT', startOdometer: Number(odo), _pending: 1 });
    await syncManager.enqueue('trip', 'start', { tripId: id, odometerKm: Number(odo), at: now() });
    setOdo('');
  };
  const finish = async () => {
    await db.trips.update(id, { status: 'COMPLETED', _pending: 1 });
    await syncManager.enqueue('trip', 'finish', { tripId: id, odometerKm: Number(odo), at: now() });
  };

  return (
    <>
      <Card title={`${trip.tripNo ?? 'Trip'} · ${trip.status}`}>
        <p className="muted">From {trip.originHub} · vehicle {trip.vehicleCode} ({vehicle?.odometerKm ?? '?'} km) <PendingTag pending={trip._pending} /></p>
        {(trip.status === 'ASSIGNED' || (trip.status === 'IN_TRANSIT' && allResolved)) && (
          <div className="row">
            <input type="number" inputMode="numeric" placeholder="Odometer km" value={odo} onChange={(e) => setOdo(e.target.value)} style={{ flex: 1 }} />
            {trip.status === 'ASSIGNED' ? (
              <button className="primary" disabled={!odo || Number(odo) < (vehicle?.odometerKm ?? 0)} onClick={() => void start()}>Start trip</button>
            ) : (
              <button className="primary" disabled={!odo || Number(odo) < (trip.startOdometer ?? 0)} onClick={() => void finish()}>Finish trip</button>
            )}
          </div>
        )}
      </Card>
      {trip.stops.map((s) => <StopCard key={s.id} tripId={trip.id} stop={s} active={trip.status === 'IN_TRANSIT'} />)}
    </>
  );
}
