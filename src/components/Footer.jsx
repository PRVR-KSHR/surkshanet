import React from 'react';

export function Footer({ compact = false }) {
  return (
    <footer
      className={`w-full border-t border-slate-800/80 bg-[#060913]/95 text-center text-slate-400 backdrop-blur-sm ${
        compact ? 'px-3 py-1.5 text-[11px]' : 'px-4 py-2.5 text-xs'
      }`}
    >
      <span className="font-mono tracking-wide text-amber-300/90">
        DEMO - simulated deployment. Not connected to Dial 112.
      </span>
    </footer>
  );
}
