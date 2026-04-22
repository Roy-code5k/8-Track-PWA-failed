import { create } from 'zustand';

/**
 * Tracks real-time network + sync status.
 * Updated by:
 *  - window 'online' / 'offline' listeners in App.jsx
 *  - CustomEvent('sync-status') dispatched by syncManager.js
 */
export const useNetworkStore = create((set) => ({
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isSyncing: false,
    lastSyncedAt: null,
    pendingCount: 0,   // number of unsynced ops in the queue

    setOnline: (v) => set({ isOnline: v }),
    setSyncing: (v) => set({ isSyncing: v }),
    setLastSynced: () => set({ lastSyncedAt: new Date(), isSyncing: false }),
    setPendingCount: (n) => set({ pendingCount: n }),
}));
