import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Globe,
  RefreshCw,
  Server,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { Footer } from './Footer';
import {
  getAppRole,
  isNativeApp,
  saveServerUrl,
  testServerConnection,
} from '../lib/serverConfig';
import { resetSocketForServerChange } from '../lib/socket';

export function ServerSetupScreen({
  initialUrl = '',
  canCancel = false,
  onCancel,
  onConfigured,
}) {
  const role = getAppRole();
  const [urlInput, setUrlInput] = useState(initialUrl || '');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState(null); // { ok, error, latencyMs, data, url }

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    const result = await testServerConnection(urlInput);
    setTestResult(result);
    setTesting(false);
    return result;
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    let result = testResult;
    if (!result || result.url !== urlInput.trim().replace(/\/+$/, '') || !result.ok) {
      result = await handleTest();
    }
    if (!result.ok) {
      setSaving(false);
      return;
    }

    const saved = await saveServerUrl(result.url);
    resetSocketForServerChange();
    setSaving(false);
    if (onConfigured) onConfigured(saved);
  };

  const accentText = role === 'police' ? 'text-blue-400' : 'text-rose-400';
  const accentBtn =
    role === 'police'
      ? 'bg-blue-600 hover:bg-blue-500 shadow-blue-950/50'
      : 'bg-rose-600 hover:bg-rose-500 shadow-rose-950/50';

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#080C15] text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        {canCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <ShieldAlert className={`h-5 w-5 ${accentText}`} />
            <span className="font-display text-sm font-bold text-white">SurakshaNet</span>
          </div>
        )}
        <span className={`font-mono text-xs uppercase tracking-wider ${accentText}`}>
          {role ? `${role} · Server Setup` : 'Server Setup'}
        </span>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-8">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/95 p-6 shadow-2xl">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-sky-400">
              <Server className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white">Server Connection</h1>
              <p className="text-xs text-slate-400">
                Enter your SurakshaNet laptop URL or Cloudflare Tunnel
              </p>
            </div>
          </div>

          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Server Base URL
              </label>
              <div className="relative">
                <Globe className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-500" />
                <input
                  type="url"
                  required
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    setTestResult(null);
                  }}
                  placeholder="https://xxxx.trycloudflare.com"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 py-3 pl-10 pr-4 font-mono text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none sm:text-sm"
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                {!isNativeApp() && (
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput(window.location.origin);
                      setTestResult(null);
                    }}
                    className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-sky-300 hover:border-sky-500"
                  >
                    Use Current Origin
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput('http://192.168.1.10:3000');
                    setTestResult(null);
                  }}
                  className="rounded-md border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-slate-400 hover:text-slate-200"
                >
                  LAN Example
                </button>
              </div>
            </div>

            {testResult && (
              <div
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                  testResult.ok
                    ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                )}
                <div>
                  {testResult.ok ? (
                    <>
                      <div className="font-bold">Connected ({testResult.latencyMs} ms)</div>
                      <div className="mt-0.5 font-mono text-[11px] text-emerald-300">
                        Radius {testResult.data.radiusKm}km · {testResult.data.onDutyCount} unit(s)
                        online
                      </div>
                    </>
                  ) : (
                    <div>{testResult.error}</div>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing || !urlInput.trim()}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-3 text-xs font-bold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
                {testing ? 'Testing...' : 'Test Connection'}
              </button>

              <button
                type="submit"
                disabled={saving || testing || !urlInput.trim()}
                className={`rounded-xl py-3 text-xs font-bold text-white shadow-lg transition active:scale-[0.98] disabled:opacity-50 ${accentBtn}`}
              >
                {saving ? 'Connecting...' : 'Save & Continue'}
              </button>
            </div>
          </form>

          <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-[11px] leading-relaxed text-slate-400">
            Accepts either your Cloudflare HTTPS URL (
            <span className="font-mono text-slate-300">https://...trycloudflare.com</span>) or a
            local Wi-Fi / hotspot IP (
            <span className="font-mono text-slate-300">http://192.168.x.x:3000</span>).
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
