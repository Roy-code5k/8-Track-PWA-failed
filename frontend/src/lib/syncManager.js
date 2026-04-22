import api from './api';
import db from './db';

// ─── Module-level state ───────────────────────────────────────────────────────
let _queryClient = null;
let _isInitialized = false;
let _syncPromise = null;

const yieldToUI = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

/**
 * Bootstrap the sync manager (Phase 6).
 */
export function startSyncManager(queryClient) {
    _queryClient = queryClient;
    if (_isInitialized) return;
    _isInitialized = true;
    
    window.addEventListener('online', triggerSync);
    
    // Heartbeat (Phase 6)
    setInterval(async () => {
        if (!navigator.onLine) return;
        const hasPending = (await db.syncQueue.filter(q => q.synced === false).count()) > 0;
        if (hasPending && (await _canReachServer())) {
            triggerSync();
        }
    }, 30000);

    if (navigator.onLine) triggerSync();
}

/**
 * Backend health check (Step 6.3)
 */
async function _canReachServer() {
    try {
        await api.get('/auth/me', { timeout: 5000 });
        return true;
    } catch {
        return false;
    }
}

/**
 * Global Lock (Step 4.1)
 */
export function triggerSync() {
    if (!_queryClient) return null;
    if (_syncPromise) return _syncPromise;

    _syncPromise = _runSync().finally(() => {
        _syncPromise = null;
    });

    return _syncPromise;
}

// ─── Phase 4: Sync Engine (Core) ──────────────────────────────────────────────

async function _runSync() {
    try {
        const queue = await db.syncQueue
            .filter(q => q.synced === false)
            .toArray();
        
        // Sort in memory to avoid IndexedDB 'DataError' issues with sortBy on filtered queries
        queue.sort((a, b) => new Date(a.updatedAt) - new Date(b.updatedAt));

        if (queue.length === 0) {
            window.dispatchEvent(new CustomEvent('sync-status', { detail: 'idle' }));
            return;
        }

        window.dispatchEvent(new CustomEvent('sync-status', { detail: 'syncing' }));

        const modifiedResources = new Set();
        const BATCH_SIZE = 5;

        for (let i = 0; i < queue.length; i += BATCH_SIZE) {
            const batch = queue.slice(i, i + BATCH_SIZE);
            
            // Process batch concurrently (Step 4.2)
            await Promise.all(batch.map(async (item) => {
                const success = await _processItem(item);
                if (success) {
                    await db.syncQueue.update(item.id, { synced: true });
                    modifiedResources.add(item.resource);
                }
            }));

            await yieldToUI(); // Yielding (Step 4.2)
        }

        // ── Phase 7: Batch Invalidation ──────────────────────────────────────
        for (const res of modifiedResources) {
            _invalidate(res);
        }

        const hadErrors = (await db.syncQueue.filter(q => q.synced === false).count()) > 0;
        window.dispatchEvent(
            new CustomEvent('sync-status', { detail: hadErrors ? 'error' : 'done' })
        );

    } catch (err) {
        console.error('[SyncManager] Flush error:', err);
        window.dispatchEvent(new CustomEvent('sync-status', { detail: 'error' }));
    }
}

// ─── Step 4.3: Process Item (Idempotent) ──────────────────────────────────────

async function _processItem(item) {
    try {
        const table = _toTable(item.resource);
        if (!table) return false;

        const data = await db[table].get(item._id);
        if (!data && item.operation !== 'DELETE') return true; // Already gone

        const path = _toPath(item.resource);
        
        if (item.operation === 'DELETE') {
            await api.delete(`${path}/${item._id}`);
            return true;
        }

        // POST for CREATE, PUT for UPDATE
        if (item.operation === 'CREATE') {
            const res = await api.post(path, _cleanPayload(data));
            const serverItem = res.data?.task || res.data?.assignment || res.data?.attendance || res.data;
            
            // Phase 5: ID Reconciliation
            if (item._id.startsWith('temp-')) {
                await _reconcileId(item._id, serverItem._id, item.resource);
            }
        } else {
            await api.put(`${path}/${item._id}`, _cleanPayload(data));
        }

        return true;
    } catch (err) {
        console.warn(`[SyncManager] ${item.operation} failed for ${item._id}:`, err.message);
        return false;
    }
}

// ─── Phase 5: ID Reconciliation ───────────────────────────────────────────────

async function _reconcileId(tempId, serverId, resource) {
    if (tempId === serverId) return;

    const table = _toTable(resource);
    if (!table) return;

    await db.transaction('rw', db[table], db.syncQueue, async () => {
        const item = await db[table].get(tempId);
        if (item) {
            await db[table].delete(tempId);
            await db[table].put({ ...item, _id: serverId, synced: true });
        }

        // Update other queue entries referencing this tempId
        await db.syncQueue
            .where('_id').equals(tempId)
            .modify({ _id: serverId });
    });

    // Instant cache update
    const key = _toQueryKey(resource);
    if (key && _queryClient) {
        _queryClient.setQueryData([key], (old) => {
            if (!Array.isArray(old)) return old;
            return old.map(i => i._id === tempId ? { ...i, _id: serverId } : i);
        });
    }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function _cleanPayload(obj) {
    if (!obj) return {};
    const { _id, synced, updatedAt, ...rest } = obj;
    // temp IDs never go to server in payload
    const finalId = String(_id).startsWith('temp-') ? undefined : _id;
    return { ...rest, _id: finalId };
}

function _toPath(resource) {
    const map = { tasks: '/tasks', assignments: '/assignments', attendance: '/attendance' };
    return map[resource] || `/${resource}`;
}
function _toTable(resource) {
    const map = { tasks: 'tasks', assignments: 'assignments', attendance: 'attendance' };
    return map[resource] || null;
}
function _toQueryKey(resource) {
    const map = { tasks: 'tasks', assignments: 'assignments', attendance: 'attendance' };
    return map[resource] || null;
}
function _invalidate(resource) {
    if (!_queryClient) return;
    const key = _toQueryKey(resource);
    if (!key) return;

    _queryClient.invalidateQueries({ queryKey: [key] });

    // Additional side-effects
    if (resource === 'attendance') {
        _queryClient.invalidateQueries({ queryKey: ['subjects'] });
        _queryClient.invalidateQueries({ queryKey: ['global-attendance'] });
    }
}
