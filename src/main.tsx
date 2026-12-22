import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ModuleBoundary } from './shared/ui/ModuleBoundary';
import './index.css';
import { schedulePrioritizedTask } from './lib/modernScheduler';
import {
  startWebVitalsTelemetry,
  updateServiceWorkerStatus,
} from './lib/webVitalsMonitor';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ModuleBoundary vi={document.documentElement.lang !== 'en'}>
      <App />
    </ModuleBoundary>
  </React.StrictMode>
);

// Start native PerformanceObserver Core Web Vitals & fetchLater telemetry
startWebVitalsTelemetry();

// Register offline-first PWA Service Worker at background priority after initial paint
const isProdBuild = Boolean(
  (import.meta as unknown as { env?: { PROD?: boolean } }).env?.PROD
);
if (
  isProdBuild &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator
) {
  void schedulePrioritizedTask(
    async () => {
      try {
        updateServiceWorkerStatus('registering');
        await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        await navigator.serviceWorker.ready;
        updateServiceWorkerStatus('active');
      } catch {
        updateServiceWorkerStatus('unsupported');
      }
    },
    { priority: 'background' }
  );
}
