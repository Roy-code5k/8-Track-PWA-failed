import api from './api';
import db from './db';

/**
 * Creates a React Query `queryFn` that:
 *  1. Tries the real API endpoint.
 *  2. On success → persists the result into the provided Dexie table.
 *  3. On any network error (offline) → falls back to the Dexie table.
 *
 * @param {string} endpoint       - API path, e.g. '/subjects'
 * @param {Dexie.Table} table     - the Dexie table to cache into / read from
 * @param {function} [extract]    - optional: extracts the array from the response, e.g. r => r.data.subjects
 * @returns {function}            - async queryFn compatible with React Query
 */
export function offlineQuery(endpoint, table, extract) {
    return async () => {
        try {
            const res = await api.get(endpoint);
            const data = extract ? extract(res) : res.data;
            const rows = Array.isArray(data) ? data : [data];

            // Non-blocking incremental update (Upsert)
            if (rows.length > 0) {
                // Return data immediately, persist in background
                table.bulkPut(rows).catch(e => console.error('[offlineQuery] Background Put failed:', e));
            }

            return data;
        } catch (err) {
            const isNetworkError = !navigator.onLine
                || err.code === 'ERR_NETWORK'
                || err.message === 'Network Error';

            if (isNetworkError) {
                // Fall back to IndexedDB cache
                const cached = await table.toArray();
                return cached;
            }
            // Re-throw all other errors (4xx, 5xx) so React Query handles them
            throw err;
        }
    };
}
