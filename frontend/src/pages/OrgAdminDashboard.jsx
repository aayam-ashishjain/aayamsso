import React, { useEffect, useState } from 'react';
import { UserPlus, KeyRound, Shield } from 'lucide-react';
import Navbar from '../components/Navbar';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../api/client';

export default function OrgAdminDashboard() {
  const [context, setContext] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create User form
  const [newUser, setNewUser] = useState({
    email: '',
    fullName: '',
    tempPassword: '',
    selectedRolesByApp: {}
  });

  // Edit Roles Modal state
  const [editing, setEditing] = useState(null); // { user, app, isActive, roleIds }
  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPw, setResetPw] = useState('');

  async function loadAll() {
    setError('');
    try {
      const [ctx, u] = await Promise.all([
        apiRequest('/api/org-admin/context'),
        apiRequest('/api/org-admin/users')
      ]);
      setContext(ctx);
      setUsers(u.users || []);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function toggleNewUserRole(appId, roleId) {
    setNewUser((prev) => {
      const current = prev.selectedRolesByApp[appId] || [];
      const next = current.includes(roleId)
        ? current.filter((id) => id !== roleId)
        : [...current, roleId];
      return {
        ...prev,
        selectedRolesByApp: { ...prev.selectedRolesByApp, [appId]: next }
      };
    });
  }

  async function handleCreateUser(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const appAssignments = Object.entries(newUser.selectedRolesByApp)
        .filter(([, roleIds]) => roleIds.length > 0)
        .map(([applicationId, roleIds]) => ({ applicationId, roleIds }));

      await apiRequest('/api/org-admin/users', {
        method: 'POST',
        body: JSON.stringify({
          email: newUser.email,
          fullName: newUser.fullName,
          tempPassword: newUser.tempPassword,
          appAssignments
        })
      });

      setNewUser({ email: '', fullName: '', tempPassword: '', selectedRolesByApp: {} });
      setNotice('User added to organization.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleMembership(user) {
    setError('');
    try {
      await apiRequest(`/api/org-admin/users/${user.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !user.membership_active })
      });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleAppAccess(user, appAccess) {
    setError('');
    try {
      await apiRequest(`/api/org-admin/users/${user.id}/apps/${appAccess.applicationId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !appAccess.isActive })
      });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  function openRoleEditor(user, app) {
    const existing = (user.appAccess || []).find((a) => a.applicationId === app.id);
    setEditing({
      user,
      app,
      isActive: existing ? existing.isActive : true,
      roleIds: existing ? existing.roles.map((r) => r.role_id) : []
    });
  }

  async function saveRoleEditor() {
    if (!editing) return;
    setError('');
    try {
      await apiRequest(`/api/org-admin/users/${editing.user.id}/apps/${editing.app.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          isActive: editing.isActive,
          roleIds: editing.roleIds
        })
      });
      setEditing(null);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleResetPassword(e) {
    e.preventDefault();
    if (!resetTarget) return;
    setError('');
    try {
      await apiRequest(`/api/org-admin/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ tempPassword: resetPw })
      });
      setNotice(`Temporary password reset for ${resetTarget.email}.`);
      setResetTarget(null);
      setResetPw('');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  const linkedApps = context?.linkedApplications || [];

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
            {notice}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Add User Form */}
          <form onSubmit={handleCreateUser} className="h-fit rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-slate-900">
              <UserPlus className="h-4 w-4 text-indigo-600" />
              Add Organization User
            </h2>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Email Address *</label>
                <input
                  type="email"
                  required
                  value={newUser.email}
                  onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                  placeholder="member@company.in"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Full Name *</label>
                <input
                  required
                  value={newUser.fullName}
                  onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
                  placeholder="Neha Verma"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Temporary Password (min 8 chars for new users)
                </label>
                <input
                  type="password"
                  value={newUser.tempPassword}
                  onChange={(e) => setNewUser({ ...newUser, tempPassword: e.target.value })}
                  placeholder="User must change on first login"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="border-t border-slate-100 pt-3">
                <p className="mb-2 text-xs font-semibold uppercase text-slate-500">
                  Assign Applications & Roles
                </p>
                {linkedApps.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No applications are linked to this organization yet. Ask the Super Admin to link apps.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {linkedApps.map((app) => (
                      <div key={app.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <p className="text-xs font-bold text-slate-800">{app.name}</p>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {app.roles.map((r) => (
                            <label key={r.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                checked={(newUser.selectedRolesByApp[app.id] || []).includes(r.id)}
                                onChange={() => toggleNewUserRole(app.id, r.id)}
                              />
                              {r.role_code}
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="submit"
                className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Add User
              </button>
            </div>
          </form>

          {/* Users List */}
          <div className="space-y-4 lg:col-span-2">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                Organization Users ({users.length})
              </h2>
              <span className="text-xs text-slate-500">
                Org Code: <strong className="text-indigo-700">{context?.organization?.org_code}</strong>
              </span>
            </div>

            {users.map((u) => (
              <div key={u.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{u.full_name}</h3>
                      {u.is_org_admin && (
                        <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">
                          Org Admin
                        </span>
                      )}
                      <StatusBadge active={u.membership_active} activeLabel="Org Active" inactiveLabel="Org Deactivated" />
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{u.email}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        setResetTarget(u);
                        setResetPw('');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Reset Password
                    </button>
                    <button
                      onClick={() => toggleMembership(u)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {u.membership_active ? 'Deactivate User' : 'Activate User'}
                    </button>
                  </div>
                </div>

                <div className="mt-4 border-t border-slate-100 pt-3">
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase text-slate-500">
                    <Shield className="h-3.5 w-3.5" />
                    Per-Application Access & Roles
                  </p>
                  <div className="space-y-2">
                    {linkedApps.map((app) => {
                      const access = (u.appAccess || []).find((a) => a.applicationId === app.id);
                      return (
                        <div
                          key={app.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-800">{app.name}</span>
                              {access ? (
                                <StatusBadge active={access.isActive} activeLabel="Enabled" inactiveLabel="Disabled" />
                              ) : (
                                <span className="text-xs text-slate-400">Not assigned</span>
                              )}
                            </div>
                            {access && access.roles.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {access.roles.map((r) => (
                                  <span
                                    key={r.role_id}
                                    className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700"
                                  >
                                    {r.role_code}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => openRoleEditor(u, app)}
                              className="rounded border border-indigo-200 bg-white px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
                            >
                              {access ? 'Edit Roles' : 'Grant Access'}
                            </button>
                            {access && (
                              <button
                                onClick={() => toggleAppAccess(u, access)}
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                              >
                                {access.isActive ? 'Deactivate for App' : 'Activate for App'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* Edit App Roles Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              {editing.app.name} Roles — {editing.user.full_name}
            </h3>
            <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={editing.isActive}
                onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
              />
              Enable user access to {editing.app.name}
            </label>
            <div className="mt-4 space-y-2 rounded-xl bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase text-slate-500">Select one or more roles</p>
              {editing.app.roles.map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={editing.roleIds.includes(r.id)}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...editing.roleIds, r.id]
                        : editing.roleIds.filter((id) => id !== r.id);
                      setEditing({ ...editing, roleIds: next });
                    }}
                  />
                  <span className="font-mono text-xs font-semibold">{r.role_code}</span>
                  <span className="text-xs text-slate-500">({r.role_name})</span>
                </label>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={saveRoleEditor}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Save Access
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Temp Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleResetPassword} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Reset Temp Password</h3>
            <p className="mt-1 text-xs text-slate-500">
              {resetTarget.email} will be forced to set a new password on next login.
            </p>
            <input
              type="password"
              required
              minLength={8}
              value={resetPw}
              onChange={(e) => setResetPw(e.target.value)}
              placeholder="New temporary password (min 8 chars)"
              className="mt-4 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Reset Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
