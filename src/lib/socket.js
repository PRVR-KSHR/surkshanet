import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { getServerBaseUrl } from './serverConfig';

let socketInstance = null;
let socketTargetUrl = null;
let currentStatus = 'disconnected'; // 'connected' | 'reconnecting' | 'disconnected'
const statusListeners = new Set();

function notifyStatus(next) {
  currentStatus = next;
  for (const fn of statusListeners) {
    fn(next);
  }
}

function attachLifecycleListeners(socket) {
  socket.on('connect', () => {
    notifyStatus('connected');
  });

  socket.on('disconnect', () => {
    notifyStatus('reconnecting');
  });

  socket.on('connect_error', () => {
    notifyStatus('reconnecting');
  });

  socket.io.on('reconnect_attempt', () => {
    notifyStatus('reconnecting');
  });

  socket.io.on('reconnect', () => {
    notifyStatus('connected');
  });

  socket.io.on('reconnect_failed', () => {
    notifyStatus('disconnected');
  });
}

/**
 * Connect to the configured base URL (Preferences inside Capacitor/role build,
 * or window.location.origin in browser). Never hardcode hosts.
 */
export function getSocket() {
  const target = getServerBaseUrl();
  if (!socketInstance || socketTargetUrl !== target) {
    if (socketInstance) {
      socketInstance.disconnect();
      socketInstance = null;
    }
    socketTargetUrl = target;
    notifyStatus('reconnecting');
    socketInstance = io(target, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
      randomizationFactor: 0.3,
      timeout: 10000,
    });
    attachLifecycleListeners(socketInstance);
    if (socketInstance.connected) {
      notifyStatus('connected');
    }
  }
  return socketInstance;
}

export function resetSocketForServerChange() {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
    socketTargetUrl = null;
  }
  return getSocket();
}

export function useSocketStatus() {
  const [status, setStatus] = useState(currentStatus);

  useEffect(() => {
    statusListeners.add(setStatus);
    const sock = getSocket();
    setStatus(sock.connected ? 'connected' : currentStatus);
    return () => {
      statusListeners.delete(setStatus);
    };
  }, []);

  return status;
}
