import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { showToast } from './lib/toast';

registerSW({
  onNeedRefresh() {
    showToast({
      title: 'Citadel Update Ready',
      description: 'Reload to apply the latest offline PWA build.',
      tone: 'info',
      durationMs: 8000,
    });
  },
  onOfflineReady() {
    showToast({
      title: 'Offline PWA Ready',
      description: 'Core app assets are cached for zero-signal operation.',
      tone: 'success',
      durationMs: 4000,
    });
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
