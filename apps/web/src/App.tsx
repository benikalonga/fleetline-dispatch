import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { Dispatch } from './pages/Dispatch';
import { Fleet } from './pages/Fleet';
import { Fuel } from './pages/Fuel';
import { MyTrips } from './pages/MyTrips';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';
import { TripDetail } from './pages/TripDetail';

const NAV: NavItem[] = [
  { to: '/', label: 'My trips' },
  { to: '/fuel', label: 'Fuel' },
  { to: '/dispatch', label: 'Dispatch' },
  { to: '/fleet', label: 'Fleet' },
  { to: '/sync', label: 'Sync' },
  { to: '/settings', label: 'Settings' },
];

export function App() {
  return (
    <Layout title="FleetLine" nav={NAV}>
      <Routes>
        <Route path="/" element={<MyTrips />} />
        <Route path="/trips/:id" element={<TripDetail />} />
        <Route path="/fuel" element={<Fuel />} />
        <Route path="/dispatch" element={<Dispatch />} />
        <Route path="/fleet" element={<Fleet />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
