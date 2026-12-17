import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './Login';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import './index.css';

// Unregister any legacy Service Workers or CacheStorage entries from the removed app
if (typeof window !== 'undefined') {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const reg of registrations) {
        void reg.unregister();
      }
    }).catch(() => undefined);
  }
  if ('caches' in window) {
    void window.caches.keys().then((keys) => {
      for (const key of keys) {
        void window.caches.delete(key);
      }
    }).catch(() => undefined);
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);
