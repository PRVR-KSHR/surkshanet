import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { registerServiceWorker } from './lib/pushClient';
import { isNativeApp } from './lib/serverConfig';

if (!isNativeApp()) {
  registerServiceWorker();
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
