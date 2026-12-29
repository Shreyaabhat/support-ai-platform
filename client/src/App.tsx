import { BrowserRouter, Route, Routes } from 'react-router';
import AppShell from './components/AppShell';
import LoginPage from './pages/LoginPage';
import NotFoundPage from './pages/NotFoundPage';
import { AdminHome, AgentHome, CustomerHome } from './pages/PlaceholderPages';
import { GuestOnly, RequireAuth, RequireRole, RootRedirect } from './routes/guards';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<RootRedirect />} />

        <Route element={<GuestOnly />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>

        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route element={<RequireRole allow={['CUSTOMER']} />}>
              <Route path="/customer" element={<CustomerHome />} />
            </Route>
            <Route element={<RequireRole allow={['AGENT']} />}>
              <Route path="/agent" element={<AgentHome />} />
            </Route>
            <Route element={<RequireRole allow={['ADMIN']} />}>
              <Route path="/admin" element={<AdminHome />} />
            </Route>
          </Route>
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}