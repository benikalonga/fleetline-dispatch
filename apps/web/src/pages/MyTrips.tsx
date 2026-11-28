import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { Card, Empty, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { useSession } from '../sync/session';

export function MyTrips() {
  const { scope } = useSession();
  const driver = scope.split(',')[0] ?? '';
  const trips = useLiveQuery(() => db.trips.where('driverCode').equals(driver).reverse().sortBy('plannedStart'), [driver], []);
  const active = trips.filter((t) => t.status === 'ASSIGNED' || t.status === 'IN_TRANSIT');
  const done = trips.filter((t) => t.status === 'COMPLETED' || t.status === 'CANCELLED');
  const row = (t: (typeof trips)[number]) => {
    const resolved = t.stops.filter((s) => s.status !== 'PENDING' && s.status !== 'ARRIVED').length;
    return (
      <li key={t.id}>
        <div>
          <strong>{t.tripNo ?? 'pending'} · {t.vehicleCode}</strong> <PendingTag pending={t._pending} />
          <p className="muted">{t.originHub} → {t.stops.map((s) => s.destinationCode).join(' → ')}</p>
          <p className="muted">{new Date(t.plannedStart).toLocaleString()} · {resolved}/{t.stops.length} stops</p>
        </div>
        <Link to={`/trips/${t.id}`}><button className={t.status === 'COMPLETED' ? '' : 'primary'}>{t.status === 'ASSIGNED' ? 'Start' : 'Open'}</button></Link>
      </li>
    );
  };
  return (
    <>
      <Card title={`Active trips · ${driver}`}>
        {active.length === 0 && <Empty>No trips assigned to you right now.</Empty>}
        <ul className="list">{active.map(row)}</ul>
      </Card>
      {done.length > 0 && <Card title="History"><ul className="list">{done.slice(0, 20).map(row)}</ul></Card>}
    </>
  );
}
