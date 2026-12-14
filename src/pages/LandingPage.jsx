import React, { useEffect, useState } from 'react';
import {
  Download,
  Monitor,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  UserCheck,
} from 'lucide-react';
import { Footer } from '../components/Footer';
import { isStandalonePwa } from '../lib/pushClient';
import { Link } from '../lib/router';

export function LandingPage() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [installed, setInstalled] = useState(() => isStandalonePwa());

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setInstalled(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#080C15] text-slate-100">
      {/* Subtle tactical coordinate grid backdrop */}
      <div
        className="pointer-events-none fixed inset-0 opacity-20"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(51,65,85,0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(51,65,85,0.35) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      />

      <header className="relative z-10 mx-auto flex w-full max-w-5xl items-center justify-between px-5 pt-6">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/40 bg-rose-500/15 shadow-lg shadow-rose-950/40">
            <ShieldAlert className="h-6 w-6 text-rose-400" />
          </div>
          <div>
            <div className="font-display text-lg font-bold tracking-tight text-white">
              SurakshaNet <span className="text-slate-400">· सुरक्षानेट</span>
            </div>
            <div className="font-mono text-[11px] uppercase tracking-widest text-emerald-400">
              Live Emergency Response Grid
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {deferredPrompt && !installed && (
            <button
              type="button"
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25"
            >
              <Download className="h-4 w-4" />
              Install App
            </button>
          )}
          <Link
            to="/dashboard"
            className="hidden items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/90 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-500/60 hover:text-white sm:inline-flex"
          >
            <Monitor className="h-4 w-4 text-sky-400" />
            Control Room
          </Link>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-5 py-8">
        <div className="mb-8 max-w-2xl">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
            Real-Time Citizen-to-Patrol Dispatch
          </div>
          <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-white sm:text-5xl">
            Every second counts when help is one hold away.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
            Select your role to join the live grid on this device. Citizens view nearby active
            patrols privately; Police receive instant siren alerts, distance, and live dispatch
            routes.
          </p>
        </div>

        {/* Primary Role Selection */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Link
            to="/citizen"
            className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-rose-500/35 bg-gradient-to-br from-rose-950/60 via-slate-900/95 to-slate-950 p-6 shadow-xl transition hover:border-rose-400 active:scale-[0.99]"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-rose-600 text-white shadow-lg shadow-rose-900/50">
                  <UserCheck className="h-6 w-6" />
                </span>
                <span className="font-mono text-xs uppercase tracking-widest text-rose-300/90">
                  नागरिक ऐप
                </span>
              </div>
              <h2 className="mt-5 font-display text-2xl font-bold text-white">I am a Citizen</h2>
              <p className="mt-2 text-sm text-slate-300">
                See on-duty patrols around you privately. Hold SOS for 1.5s to alert the nearest
                officers with live ETA tracking.
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-rose-500/20 pt-4 text-sm font-semibold text-rose-300 group-hover:text-rose-200">
              <span>Open Citizen App</span>
              <span className="font-mono transition-transform group-hover:translate-x-1">-&gt;</span>
            </div>
          </Link>

          <Link
            to="/police"
            className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-blue-500/35 bg-gradient-to-br from-blue-950/60 via-slate-900/95 to-slate-950 p-6 shadow-xl transition hover:border-blue-400 active:scale-[0.99]"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-900/50">
                  <Shield className="h-6 w-6" />
                </span>
                <span className="font-mono text-xs uppercase tracking-widest text-blue-300/90">
                  पुलिस ऐप
                </span>
              </div>
              <h2 className="mt-5 font-display text-2xl font-bold text-white">I am Police</h2>
              <p className="mt-2 text-sm text-slate-300">
                Sign in with Patrol ID, go on duty with live GPS + Wake Lock, and respond to nearby
                SOS alerts with siren &amp; Web Push.
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-blue-500/20 pt-4 text-sm font-semibold text-blue-300 group-hover:text-blue-200">
              <span>Open Police Terminal</span>
              <span className="font-mono transition-transform group-hover:translate-x-1">-&gt;</span>
            </div>
          </Link>
        </div>

        {/* Projector & Demo Utilities */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Link
            to="/dashboard"
            className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/75 px-4 py-3.5 text-sm transition hover:border-sky-500/50 hover:bg-slate-900"
          >
            <div className="flex items-center gap-3">
              <Monitor className="h-5 w-5 text-sky-400" />
              <div>
                <div className="font-semibold text-white">Control Room / नियंत्रण कक्ष</div>
                <div className="text-xs text-slate-400">Dark projector dashboard &amp; timelines</div>
              </div>
            </div>
            <span className="font-mono text-xs text-sky-400">/dashboard</span>
          </Link>

          <Link
            to="/demo"
            className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/75 px-4 py-3.5 text-sm transition hover:border-amber-500/50 hover:bg-slate-900"
          >
            <div className="flex items-center gap-3">
              <SlidersHorizontal className="h-5 w-5 text-amber-400" />
              <div>
                <div className="font-semibold text-white">Demo Simulator &amp; GPS Override</div>
                <div className="text-xs text-slate-400">Simulate patrols, Fake SOS, drag markers</div>
              </div>
            </div>
            <span className="font-mono text-xs text-amber-400">/demo</span>
          </Link>
        </div>
      </main>

      <Footer />
    </div>
  );
}
