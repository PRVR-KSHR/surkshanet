import React from 'react';
import { BatteryCharging, ExternalLink, ShieldAlert, X } from 'lucide-react';
import { isNativeAndroid, openBatteryOptimizationSettings } from '../lib/nativeBridge';

const OEM_STEPS = [
  {
    brand: 'Samsung (One UI)',
    steps:
      'Settings -> Apps -> SurakshaNet Police -> Battery -> select "Unrestricted". Also disable "Put unused apps to sleep" for this app.',
  },
  {
    brand: 'Xiaomi / Redmi / POCO (MIUI / HyperOS)',
    steps:
      'Settings -> Apps -> Manage apps -> SurakshaNet Police -> Battery saver -> "No restrictions". Enable "Autostart" too.',
  },
  {
    brand: 'Oppo / Realme / OnePlus (ColorOS / OxygenOS)',
    steps:
      'Settings -> App management -> SurakshaNet Police -> Battery usage -> enable "Allow background activity" and "Allow auto-launch".',
  },
  {
    brand: 'Vivo / iQOO (FuntouchOS)',
    steps:
      'Settings -> Battery -> Background power consumption management -> SurakshaNet Police -> "High background power usage".',
  },
];

export function BatteryGuidanceModal({ open, onClose, ignoringBatteryOpt }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[950] flex items-end justify-center bg-black/75 p-3 backdrop-blur-sm sm:items-center">
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-amber-500/40 bg-slate-900 p-5 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
              <BatteryCharging className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Disable Battery Optimisation
              </h2>
              <p className="text-[11px] text-amber-200">
                Required so Android does not silence SOS alerts when locked
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-xs leading-relaxed text-slate-300">
          <div className="flex items-center gap-2 font-semibold text-white">
            <ShieldAlert className="h-4 w-4 text-rose-400" />
            Status:{' '}
            {ignoringBatteryOpt ? (
              <span className="text-emerald-400">Unrestricted (Recommended)</span>
            ) : (
              <span className="text-amber-300">Restricted / Optimized (Alerts can fail!)</span>
            )}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            Aggressive Android battery savers kill WebSocket connections and background GPS after
            5–10 minutes unless the app is set to Unrestricted.
          </p>
        </div>

        {isNativeAndroid() && (
          <button
            type="button"
            onClick={() => openBatteryOptimizationSettings()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-3 text-xs font-extrabold uppercase tracking-wider text-slate-950 shadow-lg hover:bg-amber-400"
          >
            <ExternalLink className="h-4 w-4" />
            Open Android Battery Settings
          </button>
        )}

        <div className="mt-4 space-y-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Phone Brand Steps
          </div>
          {OEM_STEPS.map((item) => (
            <div
              key={item.brand}
              className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
            >
              <div className="font-bold text-sky-300">{item.brand}</div>
              <div className="mt-1 text-[11px] leading-relaxed text-slate-300">{item.steps}</div>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-bold text-white hover:bg-slate-700"
        >
          Done
        </button>
      </div>
    </div>
  );
}
