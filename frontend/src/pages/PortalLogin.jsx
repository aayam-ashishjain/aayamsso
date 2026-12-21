import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Building2, Lock } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import GoogleSignInButton from '../components/GoogleSignInButton';

export default function PortalLogin() {
  const [mode, setMode] = useState('super_admin');
  const [orgCode, setOrgCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const { saveSession } = useAuth();
  const navigate = useNavigate();

  async function finishLogin(data) {
    if (data.requiresPasswordChange) {
      navigate('/change-password', { state: { passwordChangeToken: data.passwordChangeToken } });
      return;
    }
    saveSession(data);
    navigate(data.user.portalMode === 'super_admin' ? '/admin' : '/org-admin');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await apiRequest('/api/auth/portal-login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          mode,
          orgCode: mode === 'org_admin' ? orgCode.trim().toUpperCase() : undefined,
          email,
          password
        })
      });
      await finishLogin(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogle(credential) {
    setError('');
    if (mode === 'org_admin' && !orgCode.trim()) {
      setError('Enter your Organization Code first, then click Continue with Google.');
      return;
    }
    setBusy(true);
    try {
      const data = await apiRequest('/api/auth/portal-login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          mode,
          orgCode: mode === 'org_admin' ? orgCode.trim().toUpperCase() : undefined,
          googleCredential: credential
        })
      });
      await finishLogin(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">AayamSSO Console</h1>
          <p className="mt-1 text-sm text-slate-500">Central Identity & Access Management</p>
        </div>

        <div className="mb-6 grid grid-cols-2 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('super_admin');
              setError('');
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-sm font-medium transition ${
              mode === 'super_admin' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Lock className="h-4 w-4" />
            Super Admin
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('org_admin');
              setError('');
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-sm font-medium transition ${
              mode === 'org_admin' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="h-4 w-4" />
            Org Admin
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'org_admin' && (
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">
                Organization Code <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                value={orgCode}
                onChange={(e) => setOrgCode(e.target.value.toUpperCase())}
                placeholder="e.g. DEMO-CA"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase tracking-wide focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">Email Address</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={mode === 'super_admin' ? 'admin.aayamdev@gmail.com' : 'orgadmin@company.in'}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {busy ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200" />
          <span className="text-xs font-medium uppercase text-slate-400">or</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <GoogleSignInButton onCredential={handleGoogle} disabled={busy} />
      </div>
    </div>
  );
}
