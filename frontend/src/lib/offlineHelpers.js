import db, { addToSyncQueue } from './db';

// ─── Phase 2: Client ID Strategy ─────────────────────────────────────────────
export function tempId() {
    return `temp-${crypto.randomUUID()}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// ATTENDANCE  (simple write resource — only CREATE, no update/delete)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mark attendance locally and queue a CREATE for later sync.
 * Attendance records are always created fresh (no edit/delete needed from UI).
 */
export async function markAttendanceOffline(record) {
    // Upsert locally: update if a record for this subject+date exists
    const existing = await db.attendance
        .where('subjectId').equals(record.subjectId)
        .filter(r => r.date?.slice(0, 10) === record.date.slice(0, 10))
        .first();

    if (existing) {
        await db.attendance.update(existing.id, {
            status: record.status,
            updatedAt: new Date(),
        });
    } else {
        await db.attendance.add({
            ...record,
            synced: false,
            updatedAt: new Date(),
        });
    }

    // Attendance is simple CREATE. 
    // We use a composite key of subject + date for idempotency.
    const eid = record.subjectId + '_' + record.date.slice(0, 10);
    await addToSyncQueue('attendance', 'CREATE', _clean(record), eid);
}

// ─────────────────────────────────────────────────────────────────────────────
// TASKS
// ─────────────────────────────────────────────────────────────────────────────

export async function saveTaskOffline(task, clientTempId) {
    const id = task._id || clientTempId || tempId();
    
    // Phase 2: All operations use _id as identity
    const cleanTask = {
        ...task,
        _id: id,
        synced: false,
        updatedAt: new Date()
    };

    // Dexie v4: _id is primary key, put() is an atomic upsert
    await db.tasks.put(cleanTask);

    // Phase 3: Enqueue logic handles dedup/merging
    const op = String(id).startsWith('temp-') ? 'CREATE' : 'UPDATE';
    await addToSyncQueue('tasks', op, _clean(cleanTask), id);
}

export async function deleteTaskOffline(taskId) {
    await db.tasks.where('_id').equals(taskId).delete();

    // Deduplicated queue handles cleanup
    await addToSyncQueue('tasks', 'DELETE', { _id: taskId }, taskId);
}

// ─────────────────────────────────────────────────────────────────────────────
// ASSIGNMENTS
// ─────────────────────────────────────────────────────────────────────────────

export async function saveAssignmentOffline(assignment, clientTempId) {
    const id = assignment._id || clientTempId || tempId();
    
    const cleanAssignment = {
        ...assignment,
        _id: id,
        synced: false,
        updatedAt: new Date()
    };

    // Dexie v4: _id is primary key
    await db.assignments.put(cleanAssignment);

    const op = String(id).startsWith('temp-') ? 'CREATE' : 'UPDATE';
    await addToSyncQueue('assignments', op, _clean(cleanAssignment), id);
}

export async function deleteAssignmentOffline(assignmentId) {
    await db.assignments.where('_id').equals(assignmentId).delete();
    await addToSyncQueue('assignments', 'DELETE', { _id: assignmentId }, assignmentId);
}

// ─────────────────────────────────────────────────────────────────────────────
// Internal
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Strip client-only fields before storing in the queue payload.
 * _id that starts with tmp_ must NEVER go to the server.
 * synced / updatedAt / _offline are also local-only.
 */
function _clean(obj) {
    const { _offline, synced, updatedAt, ...rest } = obj;
    if (rest._id && String(rest._id).startsWith('tmp_')) {
        delete rest._id;
    }
    return rest;
}
