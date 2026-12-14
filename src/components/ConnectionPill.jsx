import React from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { useSocketStatus } from '../lib/socket';

export function ConnectionPill({ compact = false }) {
  const status = useSocketStatus();

  const isConnected = status === 'connected';
  const isReconnecting = status === 'reconnecting';

  const label = isConnected
    ? 'Connection: Connected'
    : isReconnecting
    ? 'Connection: Reconnecting...'
    : 'Connection: Offline';

  const style = isConnected
    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
    : isReconnecting
    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
    : 'border-rose-500/40 bg-rose-500/15 text-rose-200';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono font-semibold ${
        compact ? 'text-[10px]' : 'text-[11px]'
      } ${style}`}
    >
      {isConnected ? (
        <Wifi className="h-3 w-3 text-emerald-400" />
      ) : (
        <WifiOff className={`h-3 w-3 ${isReconnecting ? 'animate-pulse text-amber-300' : 'text-rose-400'}`} />
      )}
      <span>{label}</span>
    </span>
  );
}
