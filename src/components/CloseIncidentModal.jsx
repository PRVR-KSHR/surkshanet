import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from 'lucide-react';

const CLOSING_REASONS = [
  'Verified Safe - Identity Confirmed',
  'Police Assistance Provided',
  'False / Misleading Alarm',
  'Unable to Locate Citizen',
  'Duplicate Alert',
  'Other',
];

export function CloseIncidentModal({ incident, onClose, onConfirm, submitting = false }) {
  const [closingReason, setClosingReason] = useState(CLOSING_REASONS[0]);
  const [closingNote, setClosingNote] = useState('');
  const [error, setError] = useState('');

  if (!incident) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const note = closingNote.trim();
    if (!closingReason) {
      setError('Select a closing reason.');
      return;
    }
    if (note.length < 3) {
      setError('Enter a closing note (at least 3 characters).');
      return;
    }
    setError('');
    onConfirm({
      incidentId: incident.id,
      closingReason,
      closingNote: note,
    });
  };

  return (
    <div className="fixed inset-0 z-[1050] flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-mono text-xs font-bold text-emerald-400">
              CLOSE INCIDENT · {incident.id}
            </div>
            <h2 className="mt-0.5 font-display text-lg font-bold text-white">
              {incident.citizenName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {incident.duress && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/60 bg-rose-950/70 p-3 text-xs text-rose-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div>
              <strong>CRITICAL DURESS ALERT:</strong> Confirm physical safety in person before
              closing.
            </div>
          </div>
        )}

        {!incident.duress && incident.cancelRequested && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/60 bg-amber-950/60 p-3 text-xs text-amber-100">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <strong>Cancel requested:</strong> Proceed with caution. Verify identity before
              standing down.
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Mandatory Closing Reason
            </label>
            <select
              value={closingReason}
              onChange={(e) => setClosingReason(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
            >
              {CLOSING_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {reason}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Mandatory Closing Note
            </label>
            <textarea
              rows={3}
              required
              value={closingNote}
              onChange={(e) => setClosingNote(e.target.value)}
              placeholder="e.g. Met citizen at gate, verified ID, situation normal."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-xs font-bold text-slate-300"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-[2] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold uppercase tracking-wider text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Closing...' : 'Confirm & Close Incident'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
