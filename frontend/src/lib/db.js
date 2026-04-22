import Dexie from 'dexie';

const db = new Dexie('8TrackDB');

// ─── Version history ──────────────────────────────────────────────────────────
// Keep old versions as migration anchors so existing data is preserved.

db.version(1).stores({
    subjects:    '++id, userId, name, status',
    attendance:  '++id, subjectId, date, status',
    assignments: '++id, userId, subjectId, dueDate, status',
    tasks:       '++id, userId, completed, priority',
    syncQueue:   '++id, resource, op, synced, createdAt',
});

db.version(2).stores({
    subjects:    '++id, userId, name, status',
    attendance:  '++id, subjectId, date, status',
    assignments: '++id, userId, subjectId, dueDate, status',
    tasks:       '++id, userId, completed, priority',
    exams:       '++id, userId, subjectId',
    schedule:    '++id, userId',
    syncQueue:   '++id, resource, op, synced, createdAt, tempId',
});

// Version 3 — Full offline-first schema
// • tasks / assignments gain: _id index, synced flag, updatedAt timestamp
// • syncQueue redesigned: operation, entityId (tempId or realId)
// • read-cache stores remain: subjects, exams, schedule
db.version(4).stores({
    subjects:    '++id, userId, name, status',
    attendance:  '++id, subjectId, date, status',
    assignments: '_id, userId, subjectId, dueDate, status, synced, updatedAt',
    tasks:       '_id, userId, completed, priority, synced, updatedAt',
    exams:       '++id, userId, subjectId',
    schedule:    '++id, userId',
    // _id in syncQueue matches the entity's _id for deduplication
    syncQueue:   '++id, _id, resource, operation, synced, updatedAt'
}).upgrade(async (tx) => {
    // Migration: ensure every task/assignment has a stable _id for the new primary key
    const migrateTable = async (tableName) => {
        const table = tx.table(tableName);
        const oldData = await table.toArray();
        const migrated = oldData.map(item => ({
            ...item,
            _id: item._id || `temp-${crypto.randomUUID()}`
        }));
        await table.clear();
        await table.bulkPut(migrated);
    };
    await migrateTable('tasks');
    await migrateTable('assignments');
});

export default db;

// ─── Queue helpers ────────────────────────────────────────────────────────────

/**
 * Add an operation to the sync queue with DEDUPLICATION (Phase 3).
 */
export const addToSyncQueue = async (resource, operation, payload, entityId) => {
    // We use entityId (which is the _id) as the lookup key in the queue
    const existing = await db.syncQueue
        .where('_id').equals(entityId)
        .filter(q => q.synced === false)
        .first();

    if (existing) {
        // MERGE logic:
        // If we're deleting, the whole operation becomes a DELETE
        if (operation === 'DELETE') {
            await db.syncQueue.update(existing.id, {
                operation: 'DELETE',
                payload: { _id: entityId },
                updatedAt: new Date()
            });
        } else {
            // Otherwise merge the payload (updates keep merging)
            await db.syncQueue.update(existing.id, {
                payload: { ...existing.payload, ...payload },
                updatedAt: new Date()
            });
        }
    } else {
        await db.syncQueue.add({
            _id: entityId, // Using _id as the property for deduplication
            resource,
            operation,
            payload,
            synced: false,
            updatedAt: new Date(),
        });
    }
};
