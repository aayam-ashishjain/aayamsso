import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import PortalLogin from './pages/PortalLogin';
import SsoLogin from './pages/SsoLogin';
import ChangePassword from './pages/ChangePassword';
import SuperAdminDashboard from './pages/SuperAdminDashboard';
import OrgAdminDashboard from './pages/OrgAdminDashboard';

function ProtectedRoute({ requiredMode, children }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Loading AayamSSO...</div>;
  }
  if (!user) return <Navigate to="/login" replace />;
  if (requiredMode && user.portalMode !== requiredMode) {
    return <Navigate to={user.portalMode === 'super_admin' ? '/admin' : '/org-admin'} replace />;
  }
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<PortalLogin />} />
      <Route path="/sso/login" element={<SsoLogin />} />
      <Route path="/change-password" element={<ChangePassword />} />
      <Route
        path="/admin"
        element={
          <ProtectedRoute requiredMode="super_admin">
            <SuperAdminDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/org-admin"
        element={
          <ProtectedRoute requiredMode="org_admin">
            <OrgAdminDashboard />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
