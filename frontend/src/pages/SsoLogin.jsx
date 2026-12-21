import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api/client';
import GoogleSignInButton from '../components/GoogleSignInButton';

export default function SsoLogin() {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const clientId = params.get('client_id') || '';
  const redirectUri = params.get('redirect_uri') || '';
  const state = params.get('state') || '';

  const [appInfo, setAppInfo] = useState(null);
  const [clientError, setClientError] = useState('');
  const [orgCode, setOrgCode] = useState((params.get('org_code') || '').toUpperCase());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!clientId || !redirectUri) {
      setClientError('Missing client_id or redirect_uri. Launch login from your application.');
      return;
    }
    apiRequest(
      `/api/auth/client-info?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}`,
      { skipAuth: true }
    )
      .then((data) => setAppInfo(data))
      .catch((err) => setClientError(err.message));
  }, [clientId, redirectUri]);

  function handleSsoResponse(data) {
    if (data.requiresPasswordChange) {
      navigate('/change-password', { state: { passwordChangeToken: data.passwordChangeToken } });
      return;
    }
    if (data.completeUrl) {
      window.location.href = data.completeUrl;
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!orgCode.trim()) {
      setError('Organization Code is mandatory.');
      return;
    }
    setBusy(true);
    try {
      const data = await apiRequest('/api/auth/sso-login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          clientId,
          redirectUri,
          state,
          orgCode: orgCode.trim().toUpperCase(),
          email,
          password
        })
      });
      handleSsoResponse(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogle(credential) {
    setError('');
    if (!orgCode.trim()) {
      setError('Enter your mandatory Organization Code first, then click Continue with Google.');
      return;
    }
    setBusy(true);
    try {
      const data = await apiRequest('/api/auth/sso-login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          clientId,
          redirectUri,
          state,
          orgCode: orgCode.trim().toUpperCase(),
          googleCredential: credential
        })
      });
      handleSsoResponse(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (clientError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-lg font-bold text-rose-700">Invalid SSO Request</h1>
          <p className="mt-2 text-sm text-slate-600">{clientError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">AayamSSO</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            Sign in to {appInfo ? appInfo.appName : '...'}
          </h1>
          <p className="mt-1 text-sm text-slate-500">Enter your Organization Code and account credentials</p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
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
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium uppercase tracking-wide focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">Email Address</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@organization.in"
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
            disabled={busy || !appInfo}
            className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {busy ? 'Authenticating...' : `Continue to ${appInfo?.appName || 'Application'}`}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200" />
          <span className="text-xs font-medium uppercase text-slate-400">or</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <GoogleSignInButton onCredential={handleGoogle} disabled={busy || !appInfo} />
      </div>
    </div>
  );
}
