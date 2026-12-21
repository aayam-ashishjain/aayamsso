import React, { useEffect, useState } from 'react';
import { AppWindow, Building2, Plus, RefreshCw, Copy, Check, Link2, UserPlus } from 'lucide-react';
import Navbar from '../components/Navbar';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../api/client';

export default function SuperAdminDashboard() {
  const [tab, setTab] = useState('apps');
  const [overview, setOverview] = useState(null);
  const [apps, setApps] = useState([]);
  const [orgs, setOrgs] = useState([]);
  const [error, setError] = useState('');
  const [secretModal, setSecretModal] = useState(null);
  const [copied, setCopied] = useState(false);

  // Add Application Form
  const [newApp, setNewApp] = useState({
    appCode: '',
    name: '',
    description: '',
    redirectUris: 'http://localhost:5001/auth/callback',
    rolesText: 'ADMIN, USER'
  });

  // Add Role inline per App
  const [roleDrafts, setRoleDrafts] = useState({});

  // Add Organization Form
  const [newOrg, setNewOrg] = useState({
    orgCode: '',
    name: '',
    adminEmail: '',
    adminName: '',
    adminTempPassword: '',
    applicationIds: []
  });

  // Add Extra Org Admin inline per Org
  const [adminDrafts, setAdminDrafts] = useState({});
  // Link App inline per Org
  const [linkAppDraft, setLinkAppDraft] = useState({});

  async function loadAll() {
    setError('');
    try {
      const [ov, a, o] = await Promise.all([
        apiRequest('/api/admin/overview'),
        apiRequest('/api/admin/apps'),
        apiRequest('/api/admin/orgs')
      ]);
      setOverview(ov);
      setApps(a.applications || []);
      setOrgs(o.organizations || []);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function copyText(text) {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function handleCreateApp(e) {
    e.preventDefault();
    setError('');
    try {
      const roles = newApp.rolesText
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean)
        .map((r) => ({ roleCode: r.toUpperCase().replace(/\s+/g, '_'), roleName: r }));

      const data = await apiRequest('/api/admin/apps', {
        method: 'POST',
        body: JSON.stringify({
          appCode: newApp.appCode,
          name: newApp.name,
          description: newApp.description,
          redirectUris: newApp.redirectUris.split('\n').map((s) => s.trim()).filter(Boolean),
          roles
        })
      });

      setSecretModal({
        title: `Application Created: ${data.application.name}`,
        clientId: data.application.client_id,
        clientSecret: data.clientSecret
      });
      setNewApp({ appCode: '', name: '', description: '', redirectUris: '', rolesText: 'ADMIN, USER' });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleAppActive(app) {
    await apiRequest(`/api/admin/apps/${app.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !app.is_active })
    });
    await loadAll();
  }

  async function rotateSecret(app) {
    if (!confirm(`Rotate client_secret for ${app.name}? Existing secret will stop working immediately.`)) return;
    const data = await apiRequest(`/api/admin/apps/${app.id}/rotate-secret`, { method: 'POST' });
    setSecretModal({
      title: `Rotated Secret: ${app.name}`,
      clientId: data.application.client_id,
      clientSecret: data.clientSecret
    });
  }

  async function handleAddRole(appId) {
    const draft = roleDrafts[appId] || {};
    if (!draft.roleCode?.trim()) return;
    setError('');
    try {
      await apiRequest(`/api/admin/apps/${appId}/roles`, {
        method: 'POST',
        body: JSON.stringify({
          roleCode: draft.roleCode,
          roleName: draft.roleName || draft.roleCode
        })
      });
      setRoleDrafts((prev) => ({ ...prev, [appId]: { roleCode: '', roleName: '' } }));
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleRoleActive(role) {
    await apiRequest(`/api/admin/roles/${role.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !role.is_active })
    });
    await loadAll();
  }

  async function handleCreateOrg(e) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/admin/orgs', {
        method: 'POST',
        body: JSON.stringify(newOrg)
      });
      setNewOrg({
        orgCode: '',
        name: '',
        adminEmail: '',
        adminName: '',
        adminTempPassword: '',
        applicationIds: []
      });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleOrgActive(org) {
    await apiRequest(`/api/admin/orgs/${org.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !org.is_active })
    });
    await loadAll();
  }

  async function handleAddOrgAdmin(orgId) {
    const draft = adminDrafts[orgId] || {};
    if (!draft.email?.trim()) return;
    setError('');
    try {
      await apiRequest(`/api/admin/orgs/${orgId}/admins`, {
        method: 'POST',
        body: JSON.stringify({
          email: draft.email,
          fullName: draft.fullName,
          tempPassword: draft.tempPassword
        })
      });
      setAdminDrafts((prev) => ({ ...prev, [orgId]: { email: '', fullName: '', tempPassword: '' } }));
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleOrgAdminActive(orgId, admin) {
    await apiRequest(`/api/admin/orgs/${orgId}/admins/${admin.user_id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !admin.is_active })
    });
    await loadAll();
  }

  async function handleLinkApp(orgId) {
    const applicationId = linkAppDraft[orgId];
    if (!applicationId) return;
    setError('');
    try {
      await apiRequest(`/api/admin/orgs/${orgId}/apps`, {
        method: 'POST',
        body: JSON.stringify({ applicationId })
      });
      setLinkAppDraft((prev) => ({ ...prev, [orgId]: '' }));
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleOrgAppLink(orgId, link) {
    await apiRequest(`/api/admin/orgs/${orgId}/apps/${link.application_id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !link.is_active })
    });
    await loadAll();
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {overview && (
          <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Applications</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {overview.applications.active} <span className="text-sm font-normal text-slate-400">/ {overview.applications.total}</span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Organizations</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">
                {overview.organizations.active} <span className="text-sm font-normal text-slate-400">/ {overview.organizations.total}</span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Org Users</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{overview.users.total}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Active SSO Sessions</p>
              <p className="mt-1 text-2xl font-bold text-indigo-600">{overview.activeSessions}</p>
            </div>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        <div className="mb-6 flex gap-2 border-b border-slate-200">
          <button
            onClick={() => setTab('apps')}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ${
              tab === 'apps' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <AppWindow className="h-4 w-4" />
            Applications & Roles ({apps.length})
          </button>
          <button
            onClick={() => setTab('orgs')}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ${
              tab === 'orgs' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="h-4 w-4" />
            Organizations & Admins ({orgs.length})
          </button>
        </div>

        {tab === 'apps' && (
          <div className="grid gap-6 lg:grid-cols-3">
            <form onSubmit={handleCreateApp} className="h-fit rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-slate-900">
                <Plus className="h-4 w-4 text-indigo-600" />
                Register New Application
              </h2>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">App Code *</label>
                  <input
                    required
                    value={newApp.appCode}
                    onChange={(e) => setNewApp({ ...newApp, appCode: e.target.value.toLowerCase() })}
                    placeholder="ledgermint"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Display Name *</label>
                  <input
                    required
                    value={newApp.name}
                    onChange={(e) => setNewApp({ ...newApp, name: e.target.value })}
                    placeholder="LedgerMint"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Callback Redirect URIs (one per line) *</label>
                  <textarea
                    required
                    rows={3}
                    value={newApp.redirectUris}
                    onChange={(e) => setNewApp({ ...newApp, redirectUris: e.target.value })}
                    placeholder="https://ledgermint-api.onrender.com/api/auth/sso/callback"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Initial Roles (comma-separated)</label>
                  <input
                    value={newApp.rolesText}
                    onChange={(e) => setNewApp({ ...newApp, rolesText: e.target.value })}
                    placeholder="CA_PARTNER, ACCOUNTANT, AUDITOR"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  Create Application & Generate Credentials
                </button>
              </div>
            </form>

            <div className="space-y-4 lg:col-span-2">
              {apps.map((app) => (
                <div key={app.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">{app.name}</h3>
                        <code className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{app.app_code}</code>
                        <StatusBadge active={app.is_active} />
                      </div>
                      <p className="mt-1 font-mono text-xs text-slate-500">client_id: {app.client_id}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        Callbacks: {(app.redirect_uris || []).join(', ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => rotateSecret(app)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Rotate Secret
                      </button>
                      <button
                        onClick={() => toggleAppActive(app)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {app.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Application Roles
                    </p>
                    <div className="mb-3 flex flex-wrap gap-2">
                      {app.roles.map((r) => (
                        <button
                          key={r.id}
                          onClick={() => toggleRoleActive(r)}
                          title="Click to toggle active/inactive"
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                            r.is_active
                              ? 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                              : 'border-slate-200 bg-slate-100 text-slate-400 line-through hover:bg-slate-200'
                          }`}
                        >
                          {r.role_code}
                        </button>
                      ))}
                      {app.roles.length === 0 && <span className="text-xs text-slate-400">No roles yet.</span>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        placeholder="ROLE_CODE"
                        value={roleDrafts[app.id]?.roleCode || ''}
                        onChange={(e) =>
                          setRoleDrafts((p) => ({
                            ...p,
                            [app.id]: { ...p[app.id], roleCode: e.target.value.toUpperCase() }
                          }))
                        }
                        className="w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs uppercase"
                      />
                      <input
                        placeholder="Display Name"
                        value={roleDrafts[app.id]?.roleName || ''}
                        onChange={(e) =>
                          setRoleDrafts((p) => ({
                            ...p,
                            [app.id]: { ...p[app.id], roleName: e.target.value }
                          }))
                        }
                        className="w-44 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddRole(app.id)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        + Add Role
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {apps.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  No applications registered yet. Add LedgerMint or your next app on the left.
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'orgs' && (
          <div className="grid gap-6 lg:grid-cols-3">
            <form onSubmit={handleCreateOrg} className="h-fit rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-slate-900">
                <Plus className="h-4 w-4 text-indigo-600" />
                Create Organization
              </h2>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Organization Code *</label>
                  <input
                    required
                    value={newOrg.orgCode}
                    onChange={(e) => setNewOrg({ ...newOrg, orgCode: e.target.value.toUpperCase() })}
                    placeholder="SHARMA-CA"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Organization Name *</label>
                  <input
                    required
                    value={newOrg.name}
                    onChange={(e) => setNewOrg({ ...newOrg, name: e.target.value })}
                    placeholder="Sharma & Associates"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="border-t border-slate-100 pt-2">
                  <p className="mb-2 text-xs font-semibold text-slate-600">Primary Organization Admin</p>
                  <div className="space-y-2">
                    <input
                      type="email"
                      required
                      value={newOrg.adminEmail}
                      onChange={(e) => setNewOrg({ ...newOrg, adminEmail: e.target.value })}
                      placeholder="Admin Email *"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                    <input
                      value={newOrg.adminName}
                      onChange={(e) => setNewOrg({ ...newOrg, adminName: e.target.value })}
                      placeholder="Admin Full Name"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                    <input
                      type="password"
                      value={newOrg.adminTempPassword}
                      onChange={(e) => setNewOrg({ ...newOrg, adminTempPassword: e.target.value })}
                      placeholder="Temp Password (min 8 chars if new user)"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                {apps.length > 0 && (
                  <div className="border-t border-slate-100 pt-2">
                    <p className="mb-1.5 text-xs font-semibold text-slate-600">Link Applications</p>
                    <div className="space-y-1">
                      {apps.filter((a) => a.is_active).map((app) => (
                        <label key={app.id} className="flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={newOrg.applicationIds.includes(app.id)}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...newOrg.applicationIds, app.id]
                                : newOrg.applicationIds.filter((id) => id !== app.id);
                              setNewOrg({ ...newOrg, applicationIds: next });
                            }}
                          />
                          {app.name} ({app.app_code})
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <button
                  type="submit"
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  Create Organization
                </button>
              </div>
            </form>

            <div className="space-y-4 lg:col-span-2">
              {orgs.map((org) => (
                <div key={org.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">{org.name}</h3>
                        <code className="rounded bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                          {org.org_code}
                        </code>
                        <StatusBadge active={org.is_active} />
                      </div>
                      <p className="mt-1 text-xs text-slate-500">Active members: {org.active_user_count}</p>
                    </div>
                    <button
                      onClick={() => toggleOrgActive(org)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {org.is_active ? 'Deactivate Org' : 'Activate Org'}
                    </button>
                  </div>

                  {/* Linked Applications */}
                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase text-slate-500">
                      <Link2 className="h-3.5 w-3.5" />
                      Linked Applications
                    </p>
                    <div className="mb-2.5 flex flex-wrap gap-2">
                      {org.linkedApps.map((link) => (
                        <button
                          key={link.application_id}
                          onClick={() => toggleOrgAppLink(org.id, link)}
                          title="Click to activate/deactivate link"
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                            link.is_active
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-slate-100 text-slate-400 line-through'
                          }`}
                        >
                          {link.app_name} ({link.app_code})
                        </button>
                      ))}
                      {org.linkedApps.length === 0 && (
                        <span className="text-xs text-slate-400">No applications linked yet.</span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <select
                        value={linkAppDraft[org.id] || ''}
                        onChange={(e) => setLinkAppDraft((p) => ({ ...p, [org.id]: e.target.value }))}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      >
                        <option value="">Select application to link...</option>
                        {apps.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.app_code})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleLinkApp(org.id)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Link App
                      </button>
                    </div>
                  </div>

                  {/* Org Admins */}
                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase text-slate-500">
                      <UserPlus className="h-3.5 w-3.5" />
                      Organization Admins
                    </p>
                    <div className="mb-3 space-y-1.5">
                      {org.orgAdmins.map((admin) => (
                        <div
                          key={admin.user_id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-semibold text-slate-800">{admin.full_name}</span>{' '}
                            <span className="text-slate-500">({admin.email})</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusBadge active={admin.is_active} />
                            <button
                              onClick={() => toggleOrgAdminActive(org.id, admin)}
                              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-100"
                            >
                              {admin.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        placeholder="Add Org Admin email"
                        value={adminDrafts[org.id]?.email || ''}
                        onChange={(e) =>
                          setAdminDrafts((p) => ({ ...p, [org.id]: { ...p[org.id], email: e.target.value } }))
                        }
                        className="w-44 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        placeholder="Full name"
                        value={adminDrafts[org.id]?.fullName || ''}
                        onChange={(e) =>
                          setAdminDrafts((p) => ({ ...p, [org.id]: { ...p[org.id], fullName: e.target.value } }))
                        }
                        className="w-36 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="password"
                        placeholder="Temp password (if new)"
                        value={adminDrafts[org.id]?.tempPassword || ''}
                        onChange={(e) =>
                          setAdminDrafts((p) => ({ ...p, [org.id]: { ...p[org.id], tempPassword: e.target.value } }))
                        }
                        className="w-40 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddOrgAdmin(org.id)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        + Add Admin
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {secretModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">{secretModal.title}</h3>
            <p className="mt-1 text-xs text-amber-700">
              Copy this <code>client_secret</code> now. It is stored hashed and cannot be viewed again.
            </p>
            <div className="mt-4 space-y-3 rounded-xl bg-slate-50 p-4 font-mono text-xs">
              <div>
                <p className="text-slate-500">CLIENT_ID</p>
                <p className="mt-0.5 break-all font-semibold text-slate-900">{secretModal.clientId}</p>
              </div>
              <div>
                <p className="text-slate-500">CLIENT_SECRET</p>
                <p className="mt-0.5 break-all font-semibold text-indigo-700">{secretModal.clientSecret}</p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => copyText(`CLIENT_ID=${secretModal.clientId}\nCLIENT_SECRET=${secretModal.clientSecret}`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy Both'}
              </button>
              <button
                onClick={() => setSecretModal(null)}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
