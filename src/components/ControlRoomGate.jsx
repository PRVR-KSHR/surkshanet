import React, { useState } from 'react';
import { ArrowLeft, KeyRound, Monitor } from 'lucide-react';
import { Footer } from './Footer';
import { Link } from '../lib/router';
import { apiFetch } from '../lib/serverConfig';
import { saveControlRoomKey } from '../lib/session';

export function ControlRoomGate({ title = 'Control Room Access', onAuthenticated }) {
  const [keyInput, setKeyInput] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submitKey = async (candidate) => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch('/api/login/dashboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: candidate }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Invalid Control Room key.');
        return;
      }
      saveControlRoomKey(candidate);
      onAuthenticated(candidate);
    } catch {
      setError('Unable to reach server.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#060913] text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Home
        </Link>
        <span className="font-mono text-xs uppercase tracking-wider text-sky-400">
          Authorized Operators Only
        </span>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-8">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/95 p-6 shadow-2xl">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-600/25 text-sky-400">
              <Monitor className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white">{title}</h1>
              <p className="text-xs text-slate-400">नियंत्रण कक्ष प्रमाणीकरण · Control Key Required</p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitKey(keyInput.trim());
            }}
            className="space-y-4"
          >
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Control Room Passkey
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-500" />
                <input
                  type="password"
                  required
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="Enter CONTROL_ROOM_KEY"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 py-3 pl-10 pr-4 font-mono text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setKeyInput('CTRL-112')}
                className="mt-2 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-sky-300 hover:border-sky-500"
              >
                Use Demo Key (CTRL-112)
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-sky-600 py-3.5 text-sm font-bold text-white shadow-lg hover:bg-sky-500 disabled:opacity-60"
            >
              {loading ? 'Verifying...' : 'Enter Control Room'}
            </button>
          </form>
        </div>
      </main>

      <Footer />
    </div>
  );
}
