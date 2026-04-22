import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from './store/authStore';
import { useNetworkStore } from './store/networkStore';
import { startSyncManager } from './lib/syncManager';
import LandingPage from './pages/LandingPage';
import AuthPage from './pages/AuthPage';
import PrivacyPage from './pages/PrivacyPage';
import TermsPage from './pages/TermsPage';
import GoogleCallbackPage from './pages/GoogleCallbackPage';
import Layout from './components/layout/Layout';
import ErrorBoundary from './components/common/ErrorBoundary';
import { ToastProvider } from './components/common/Toast';
import OfflineBanner from './components/common/OfflineBanner';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 1000 * 60 * 5,
    },
  },
});

function ProtectedRoute({ children }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  return isAuthenticated ? children : <Navigate to="/auth" replace />;
}

/**
 * SyncBootstrapper — mounts once, registers online/offline listeners,
 * and starts the background sync manager.
 */
function SyncBootstrapper() {
  const qc = useQueryClient();
  const setOnline = useNetworkStore((s) => s.setOnline);
  const setSyncing = useNetworkStore((s) => s.setSyncing);
  const setLastSynced = useNetworkStore((s) => s.setLastSynced);

  // ── Effect 1: Initialization ───────────────────────────────────────────────
  // Mounts once and starts the sync engine.
  useEffect(() => {
    startSyncManager(qc);

    // Track online / offline state in Zustand
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [qc, setOnline]);

  // ── Effect 2: Sync Status Listener ─────────────────────────────────────────
  // Bridges syncManager events to our global Zustand store.
  useEffect(() => {
    const handleSyncStatus = (e) => {
      if (e.detail === 'syncing') setSyncing(true);
      else if (e.detail === 'done') {
        setLastSynced();
      } else {
        setSyncing(false);
      }
    };
    window.addEventListener('sync-status', handleSyncStatus);
    return () => window.removeEventListener('sync-status', handleSyncStatus);
  }, [setSyncing, setLastSynced]);

  return null;
}

function AppContent() {
  return (
    <>
      <SyncBootstrapper />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        />
      </Routes>
      {/* Global floating offline / sync banner */}
      <OfflineBanner />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <ToastProvider>
            <AppContent />
          </ToastProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
