import React, { useEffect, useState } from 'react';
import { ServerSetupScreen } from './components/ServerSetupScreen';
import { RouterProvider, useRouter } from './lib/router';
import {
  getAppRole,
  getEnvServerUrl,
  loadSavedServerUrl,
  probeSameOriginBackend,
  requiresServerSetup,
} from './lib/serverConfig';
import { CitizenPage } from './pages/CitizenPage';
import { DashboardPage } from './pages/DashboardPage';
import { DemoPage } from './pages/DemoPage';
import { LandingPage } from './pages/LandingPage';
import { PolicePage } from './pages/PolicePage';

function AppRoutes() {
  const { pathname } = useRouter();
  const appRole = getAppRole();
  const needsSetup = requiresServerSetup();

  const [bootChecked, setBootChecked] = useState(!needsSetup);
  const [serverUrl, setServerUrl] = useState(() => getEnvServerUrl() || '');
  const [needsRemoteSetup, setNeedsRemoteSetup] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    let active = true;
    loadSavedServerUrl().then(async (saved) => {
      if (!active) return;
      if (saved) {
        setServerUrl(saved);
        setNeedsRemoteSetup(false);
        setBootChecked(true);
        return;
      }
      if (!needsSetup) {
        const sameOriginHealthy = await probeSameOriginBackend();
        if (!active) return;
        setNeedsRemoteSetup(!sameOriginHealthy);
      }
      setBootChecked(true);
    });
    return () => {
      active = false;
    };
  }, [needsSetup]);

  if (!bootChecked) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#080C15] font-mono text-xs text-slate-400">
        Loading SurakshaNet...
      </div>
    );
  }

  if (((needsSetup || needsRemoteSetup) && !serverUrl) || showSettings) {
    return (
      <ServerSetupScreen
        initialUrl={serverUrl}
        canCancel={Boolean(serverUrl) || (!needsSetup && !needsRemoteSetup)}
        onCancel={() => setShowSettings(false)}
        onConfigured={(url) => {
          setServerUrl(url);
          setNeedsRemoteSetup(false);
          setShowSettings(false);
        }}
      />
    );
  }

  const allowSettingsIcon = needsSetup || needsRemoteSetup || Boolean(serverUrl);

  // Role-locked builds (VITE_APP_ROLE=citizen | police) never expose other roles or Landing/Dashboard
  if (appRole === 'citizen') {
    return (
      <CitizenPage
        roleLocked
        serverUrl={serverUrl}
        onOpenServerSettings={() => setShowSettings(true)}
      />
    );
  }

  if (appRole === 'police') {
    return (
      <PolicePage
        roleLocked
        serverUrl={serverUrl}
        onOpenServerSettings={() => setShowSettings(true)}
      />
    );
  }

  if (pathname === '/citizen') {
    return (
      <CitizenPage
        serverUrl={serverUrl}
        onOpenServerSettings={allowSettingsIcon ? () => setShowSettings(true) : undefined}
      />
    );
  }
  if (pathname === '/police') {
    return (
      <PolicePage
        serverUrl={serverUrl}
        onOpenServerSettings={allowSettingsIcon ? () => setShowSettings(true) : undefined}
      />
    );
  }
  if (pathname === '/dashboard') return <DashboardPage />;
  if (pathname === '/demo') return <DemoPage />;
  return <LandingPage />;
}

export function App() {
  return (
    <RouterProvider>
      <AppRoutes />
    </RouterProvider>
  );
}
