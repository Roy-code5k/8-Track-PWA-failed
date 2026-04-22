import { useEffect, useState } from 'react';
import { useNetworkStore } from '../../store/networkStore';
import { Wifi, WifiOff, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import db from '../../lib/db';

/**
 * Sticky offline / sync status banner.
 *
 * States:
 *  - offline    → amber/red bar with WifiOff icon
 *  - syncing    → gold pulsing bar with spinner
 *  - error      → orange bar, some items failed to sync
 *  - done       → brief green flash, then hides
 *  - idle/online → hidden
 */
export default function OfflineBanner() {
    const { isOnline, isSyncing, lastSyncedAt } = useNetworkStore();
    const [syncState, setSyncState] = useState('idle'); // 'idle' | 'syncing' | 'done' | 'error'
    const [pendingCount, setPendingCount] = useState(0);
    const [shown, setShown] = useState(false);

    // Listen to CustomEvents from syncManager
    useEffect(() => {
        const handler = (e) => {
            setSyncState(e.detail);
            if (e.detail === 'done') {
                setTimeout(() => setSyncState('idle'), 3000);
            }
        };
        window.addEventListener('sync-status', handler);
        return () => window.removeEventListener('sync-status', handler);
    }, []);

    // Poll pending count from IndexedDB so the banner can show "N changes queued"
    useEffect(() => {
        const update = async () => {
            try {
                const count = await db.syncQueue
                    .filter(item => item.synced === false)
                    .count();
                setPendingCount(count);
            } catch {
                setPendingCount(0);
            }
        };
        update();
        const interval = setInterval(update, 3000);
        return () => clearInterval(interval);
    }, [isOnline, lastSyncedAt]);

    // Decide visibility
    const shouldShow = !isOnline || syncState === 'syncing' || syncState === 'done' || syncState === 'error';

    useEffect(() => {
        setShown(shouldShow);
    }, [shouldShow]);

    if (!shown) return null;

    // ── Banner Config per state ────────────────────────────────────────────────
    const configs = {
        offline: {
            bg: 'rgba(30, 12, 12, 0.97)',
            border: 'rgba(232, 92, 92, 0.4)',
            glow: 'rgba(232, 92, 92, 0.08)',
            icon: <WifiOff className="w-4 h-4" style={{ color: '#E85C5C' }} />,
            dot: '#E85C5C',
            title: 'You\'re offline',
            subtitle: pendingCount > 0
                ? `${pendingCount} change${pendingCount !== 1 ? 's' : ''} queued — will sync on reconnect`
                : 'Changes will be saved locally and synced when you reconnect',
        },
        syncing: {
            bg: 'rgba(22, 16, 5, 0.97)',
            border: 'rgba(232, 168, 56, 0.4)',
            glow: 'rgba(232, 168, 56, 0.08)',
            icon: <RefreshCw className="w-4 h-4 animate-spin" style={{ color: '#E8A838' }} />,
            dot: '#E8A838',
            title: 'Syncing changes',
            subtitle: `Pushing ${pendingCount > 0 ? pendingCount : ''} local update${pendingCount !== 1 ? 's' : ''} to the server…`,
        },
        done: {
            bg: 'rgba(8, 20, 12, 0.97)',
            border: 'rgba(76, 175, 125, 0.4)',
            glow: 'rgba(76, 175, 125, 0.08)',
            icon: <CheckCircle2 className="w-4 h-4" style={{ color: '#4CAF7D' }} />,
            dot: '#4CAF7D',
            title: 'All changes synced',
            subtitle: 'Your data is up to date',
        },
        error: {
            bg: 'rgba(22, 10, 5, 0.97)',
            border: 'rgba(232, 140, 56, 0.4)',
            glow: 'rgba(232, 140, 56, 0.08)',
            icon: <AlertTriangle className="w-4 h-4" style={{ color: '#E88038' }} />,
            dot: '#E88038',
            title: 'Sync incomplete',
            subtitle: 'Some changes couldn\'t sync — will retry when reconnected',
        },
    };

    const state = !isOnline ? 'offline' : (syncState !== 'idle' ? syncState : 'offline');
    const cfg = configs[state] || configs.offline;

    return (
        <div
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[200] flex items-center gap-3 px-5 py-3 rounded-2xl shadow-2xl border backdrop-blur-xl transition-all duration-300 animate-in slide-in-from-bottom-2 fade-in"
            style={{
                background: cfg.bg,
                borderColor: cfg.border,
                boxShadow: `0 0 40px ${cfg.glow}, 0 8px 32px rgba(0,0,0,0.5)`,
                minWidth: 320,
                maxWidth: 500,
            }}
        >
            {/* Animated dot */}
            <span
                className="w-2 h-2 rounded-full flex-shrink-0"
                style={{
                    background: cfg.dot,
                    boxShadow: `0 0 8px ${cfg.dot}`,
                    animation: state === 'offline' ? 'pulse 2s infinite' : 'none',
                }}
            />

            {/* Icon */}
            <span className="flex-shrink-0">{cfg.icon}</span>

            {/* Text */}
            <div className="flex-1 min-w-0">
                <p className="text-[13px] font-bold text-white leading-tight">{cfg.title}</p>
                <p className="text-[11px] font-medium leading-tight mt-0.5 truncate" style={{ color: 'rgba(255,255,255,0.5)' }}>
                    {cfg.subtitle}
                </p>
            </div>

            {/* Wifi badge */}
            <div
                className="flex-shrink-0 p-1.5 rounded-lg"
                style={{ background: `${cfg.dot}18`, border: `1px solid ${cfg.dot}30` }}
            >
                {isOnline
                    ? <Wifi className="w-3.5 h-3.5" style={{ color: cfg.dot }} />
                    : <WifiOff className="w-3.5 h-3.5" style={{ color: cfg.dot }} />
                }
            </div>
        </div>
    );
}
