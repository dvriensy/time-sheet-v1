/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { TimesheetEntry, GeofenceSettings, ReminderSettings, SecurityAuditLog, SyncSettings, AppSettings, FutureShift, SubmittedTimesheet, WorkDispatch, DispatchReply, AuditRecord, OfflineQueueItem } from '../types';
import { DEFAULT_GEOFENCE, MOCK_TIMESHEETS, MOCK_SECURITY_LOGS } from '../data/mockData';
import { db } from '../lib/firebase';
import { doc, setDoc, getDoc, getDocs, collection, deleteDoc, updateDoc, onSnapshot } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { getAlbertaHoliday } from './albertaHolidays';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const auth = getAuth();
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
      emailVerified: auth.currentUser?.emailVerified || null,
      isAnonymous: auth.currentUser?.isAnonymous || null,
      tenantId: auth.currentUser?.tenantId || null,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Safe localStorage helper to guard against QuotaExceededError and private-mode issues
export function safeSetItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.warn('[storage] LocalStorage write failed for key "' + key + '" (QuotaExceededError):', error);
    return false;
  }
}

/**
 * Recursively removes any keys with `undefined` values from an object or array.
 * Firestore setDoc/updateDoc strictly rejects undefined fields.
 */
export function cleanForFirestore<T>(data: T): T {
  if (data === null || data === undefined) {
    return data;
  }
  if (Array.isArray(data)) {
    return data.map(item => cleanForFirestore(item)) as unknown as T;
  }
  if (typeof data === 'object' && !(data instanceof Date)) {
    const cleaned: Record<string, any> = {};
    for (const [key, value] of Object.entries(data as Record<string, any>)) {
      if (value !== undefined) {
        cleaned[key] = cleanForFirestore(value);
      }
    }
    return cleaned as T;
  }
  return data;
}

export async function safeSetDoc(docRef: any, data: any) {
  return setDoc(docRef, cleanForFirestore(data));
}

// Storage keys
const KEY_TIMESHEETS = 'timesheets_tracker_records';
const KEY_GEOFENCE = 'timesheets_tracker_geofence';
const KEY_REMINDERS = 'timesheets_tracker_reminders';
const KEY_SECURITY_LOGS = 'timesheets_tracker_security_logs';
const KEY_SYNC = 'timesheets_tracker_sync';
const KEY_APP_SETTINGS = 'timesheets_tracker_app_settings';
const KEY_FUTURE_SHIFTS = 'timesheets_tracker_future_shifts';
const KEY_SUBMITTED_TIMESHEETS = 'timesheets_tracker_submitted';
const KEY_WORK_DISPATCHES = 'timesheets_tracker_work_dispatches';
const KEY_AUDIT_TRAIL = 'timesheets_tracker_audit_trail';
const KEY_OFFLINE_QUEUE = 'timesheets_tracker_offline_queue';

// Offline Queue Management
export function getOfflineQueue(): OfflineQueueItem[] {
  const raw = localStorage.getItem(KEY_OFFLINE_QUEUE);
  return raw ? JSON.parse(raw) : [];
}

export function enqueueOfflineOp(
  operation: 'WRITE' | 'DELETE',
  collectionName: string,
  documentId: string,
  payload?: any
) {
  const queue = getOfflineQueue();
  const filtered = queue.filter(q => q.documentId !== documentId || q.collectionName !== collectionName);
  filtered.push({
    id: `off-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    operation,
    collectionName,
    documentId,
    payload,
    timestamp: new Date().toISOString()
  });
  safeSetItem(KEY_OFFLINE_QUEUE, JSON.stringify(filtered));
  window.dispatchEvent(new Event('offline-queue-changed'));
}

export async function flushOfflineQueue() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const queue = getOfflineQueue();
  if (queue.length === 0) return;

  console.log(`[Offline Sync] Flushing ${queue.length} queued items to Firestore...`);
  const remaining: OfflineQueueItem[] = [];

  for (const item of queue) {
    try {
      if (item.operation === 'WRITE' && item.payload) {
        await safeSetDoc(doc(db, item.collectionName, item.documentId), item.payload);
      } else if (item.operation === 'DELETE') {
        await deleteDoc(doc(db, item.collectionName, item.documentId));
      }
    } catch (err) {
      console.warn(`[Offline Sync] Could not process queue item ${item.id}:`, err);
      remaining.push(item);
    }
  }

  safeSetItem(KEY_OFFLINE_QUEUE, JSON.stringify(remaining));
  window.dispatchEvent(new Event('offline-queue-changed'));
  window.dispatchEvent(new Event('storage-sync'));
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    console.log('[Network] Device reconnected online. Auto-syncing offline queue...');
    flushOfflineQueue();
  });
}

// Audit Record Trail Management
export function getAuditTrail(): AuditRecord[] {
  initializeStorage();
  const raw = localStorage.getItem(KEY_AUDIT_TRAIL);
  return raw ? JSON.parse(raw) : [];
}

export function addAuditRecord(
  action: AuditRecord['action'],
  entityType: AuditRecord['entityType'],
  entityId: string,
  changeDetails: string,
  reason?: string
): AuditRecord {
  const currentUserObj = getCurrentUser();
  const userId = currentUserObj ? currentUserObj.username : 'system';
  const userFullName = currentUserObj ? currentUserObj.fullName : 'System User';

  const record: AuditRecord = {
    id: `audit-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toISOString(), // UTC ISO 8601
    userId,
    userFullName,
    action,
    entityType,
    entityId,
    changeDetails,
    reason: reason || ''
  };

  const logs = getAuditTrail();
  logs.unshift(record);
  if (logs.length > 500) logs.pop(); // Keep last 500 audit logs
  safeSetItem(KEY_AUDIT_TRAIL, JSON.stringify(logs));

  syncAuditRecordToFirestore(record);
  window.dispatchEvent(new Event('storage-sync'));
  return record;
}

export async function syncAuditRecordToFirestore(record: AuditRecord) {
  try {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      enqueueOfflineOp('WRITE', 'auditTrail', record.id, record);
      return;
    }
    await safeSetDoc(doc(db, 'auditTrail', record.id), record);
  } catch (err) {
    console.error('Firestore syncAuditRecordToFirestore error:', err);
    enqueueOfflineOp('WRITE', 'auditTrail', record.id, record);
  }
}

// Pay Period Locking Verification
export function isPayPeriodLocked(dateStr: string, username?: string): { locked: boolean; reason?: string; submissionId?: string } {
  const currentUsername = username || localStorage.getItem(KEY_CURRENT_USER);
  if (!currentUsername) return { locked: false };

  const submissions = getSubmittedTimesheets();
  const userSubmissions = submissions.filter(
    s => s.username === currentUsername && (s.status === 'submitted' || s.status === 'approved')
  );

  for (const sub of userSubmissions) {
    if (dateStr >= sub.startDate && dateStr <= sub.endDate) {
      return {
        locked: true,
        reason: `Pay Period Locked: Date ${dateStr} belongs to a ${sub.status.toUpperCase()} timesheet pay period (${sub.startDate} to ${sub.endDate}).`,
        submissionId: sub.id
      };
    }
  }

  return { locked: false };
}

// Overlapping Shift Prevention
export function parseTimeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function checkShiftOverlap(
  newShift: { date: string; startTime: string; endTime: string; username?: string },
  ignoreEntryId?: string
): { overlaps: boolean; conflictingEntry?: TimesheetEntry } {
  const targetUsername = newShift.username || localStorage.getItem(KEY_CURRENT_USER);
  if (!targetUsername) return { overlaps: false };

  const allEntries = getTimesheets();
  const dateEntries = allEntries.filter(
    e => e.username === targetUsername && e.date === newShift.date && e.id !== ignoreEntryId
  );

  let newStart = parseTimeToMinutes(newShift.startTime);
  let newEnd = parseTimeToMinutes(newShift.endTime);

  if (newEnd <= newStart) {
    newEnd += 1440; // 24-hour overnight shift adjustment
  }

  for (const existing of dateEntries) {
    let existStart = parseTimeToMinutes(existing.startTime);
    let existEnd = parseTimeToMinutes(existing.endTime);
    if (existEnd <= existStart) {
      existEnd += 1440;
    }

    if (newStart < existEnd && newEnd > existStart) {
      return {
        overlaps: true,
        conflictingEntry: existing
      };
    }
  }

  return { overlaps: false };
}


// Background Firestore Sync Writers
export async function syncUserToFirestore(user: UserAccount) {
  try {
    await safeSetDoc(doc(db, 'users', user.username), user);
  } catch (err) {
    console.error('Firestore syncUserToFirestore error:', err);
    handleFirestoreError(err, OperationType.WRITE, `users/${user.username}`);
  }
}

export async function deleteUserFromFirestore(username: string) {
  try {
    await deleteDoc(doc(db, 'users', username));
  } catch (err) {
    console.error('Firestore deleteUserFromFirestore error:', err);
    handleFirestoreError(err, OperationType.DELETE, `users/${username}`);
  }
}

export async function syncTimesheetToFirestore(entry: TimesheetEntry) {
  try {
    await safeSetDoc(doc(db, 'timesheets', entry.id), entry);
  } catch (err) {
    console.error('Firestore syncTimesheetToFirestore error:', err);
    handleFirestoreError(err, OperationType.WRITE, `timesheets/${entry.id}`);
  }
}

export async function deleteTimesheetFromFirestore(id: string) {
  try {
    await deleteDoc(doc(db, 'timesheets', id));
  } catch (err) {
    console.error('Firestore deleteTimesheetFromFirestore error:', err);
    handleFirestoreError(err, OperationType.DELETE, `timesheets/${id}`);
  }
}

export async function syncActiveSessionToFirestore(username: string, session: ActiveSession) {
  try {
    await safeSetDoc(doc(db, 'activeSessions', username), session);
  } catch (err) {
    console.error('Firestore syncActiveSessionToFirestore error:', err);
    handleFirestoreError(err, OperationType.WRITE, `activeSessions/${username}`);
  }
}

export async function deleteActiveSessionFromFirestore(username: string) {
  try {
    await deleteDoc(doc(db, 'activeSessions', username));
  } catch (err) {
    console.error('Firestore deleteActiveSessionFromFirestore error:', err);
    handleFirestoreError(err, OperationType.DELETE, `activeSessions/${username}`);
  }
}

export async function syncTimeOffRequestToFirestore(request: TimeOffRequest) {
  try {
    await safeSetDoc(doc(db, 'timeOffRequests', request.id), request);
  } catch (err) {
    console.error('Firestore syncTimeOffRequestToFirestore error:', err);
    handleFirestoreError(err, OperationType.WRITE, `timeOffRequests/${request.id}`);
  }
}

export async function syncFutureShiftToFirestore(shift: FutureShift) {
  try {
    await safeSetDoc(doc(db, 'futureShifts', shift.id), shift);
  } catch (err) {
    console.error('Firestore syncFutureShiftToFirestore error:', err);
    handleFirestoreError(err, OperationType.WRITE, `futureShifts/${shift.id}`);
  }
}

export async function syncSubmittedTimesheetToFirestore(submission: SubmittedTimesheet) {
  try {
    await safeSetDoc(doc(db, 'submittedTimesheets', submission.id), submission);
  } catch (err) {
    console.error('Firestore syncSubmittedTimesheetToFirestore error:', err);
    handleFirestoreError(err, OperationType.WRITE, `submittedTimesheets/${submission.id}`);
  }
}

export async function deleteSubmittedTimesheetFromFirestore(id: string) {
  try {
    await deleteDoc(doc(db, 'submittedTimesheets', id));
  } catch (err) {
    console.error('Firestore deleteSubmittedTimesheetFromFirestore error:', err);
    handleFirestoreError(err, OperationType.DELETE, `submittedTimesheets/${id}`);
  }
}

export async function deleteFutureShiftFromFirestore(id: string) {
  try {
    await deleteDoc(doc(db, 'futureShifts', id));
  } catch (err) {
    console.error('Firestore deleteFutureShiftFromFirestore error:', err);
    handleFirestoreError(err, OperationType.DELETE, `futureShifts/${id}`);
  }
}

export async function refetchFromFirestore(onSyncCallback?: () => void) {
  try {
    // 1. Sync Users
    const usersSnap = await getDocs(collection(db, 'users'));
    if (!usersSnap.empty) {
      const firestoreUsers: UserAccount[] = [];
      usersSnap.forEach(docSnap => {
        firestoreUsers.push(docSnap.data() as UserAccount);
      });
      safeSetItem(KEY_USERS_LIST, JSON.stringify(firestoreUsers));
    }

    // 2. Sync Timesheets
    const timesheetsSnap = await getDocs(collection(db, 'timesheets'));
    if (!timesheetsSnap.empty) {
      const firestoreTimesheets: TimesheetEntry[] = [];
      timesheetsSnap.forEach(docSnap => {
        firestoreTimesheets.push(docSnap.data() as TimesheetEntry);
      });
      safeSetItem(KEY_TIMESHEETS, JSON.stringify(firestoreTimesheets));
    }

    // 3. Sync Active Sessions
    const sessionsSnap = await getDocs(collection(db, 'activeSessions'));
    const firestoreSessions: Record<string, ActiveSession> = {};
    sessionsSnap.forEach(docSnap => {
      firestoreSessions[docSnap.id] = docSnap.data() as ActiveSession;
    });
    safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(firestoreSessions));

    // 4. Sync Time-Off Requests
    const timeOffSnap = await getDocs(collection(db, 'timeOffRequests'));
    if (!timeOffSnap.empty) {
      const firestoreTimeOff: TimeOffRequest[] = [];
      timeOffSnap.forEach(docSnap => {
        firestoreTimeOff.push(docSnap.data() as TimeOffRequest);
      });
      safeSetItem(KEY_TIME_OFF_REQUESTS, JSON.stringify(firestoreTimeOff));
    }

    // 5. Sync Future Shifts
    const futureShiftsSnap = await getDocs(collection(db, 'futureShifts'));
    if (!futureShiftsSnap.empty) {
      const firestoreFutureShifts: FutureShift[] = [];
      futureShiftsSnap.forEach(docSnap => {
        firestoreFutureShifts.push(docSnap.data() as FutureShift);
      });
      safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(firestoreFutureShifts));
    }

    // 6. Sync Submitted Timesheets
    const submittedTimesheetsSnap = await getDocs(collection(db, 'submittedTimesheets'));
    if (!submittedTimesheetsSnap.empty) {
      const firestoreSubmitted: SubmittedTimesheet[] = [];
      submittedTimesheetsSnap.forEach(docSnap => {
        firestoreSubmitted.push(docSnap.data() as SubmittedTimesheet);
      });
      safeSetItem(KEY_SUBMITTED_TIMESHEETS, JSON.stringify(firestoreSubmitted));
    }

    // 7. Sync Work Dispatches
    const workDispatchesSnap = await getDocs(collection(db, 'workDispatches'));
    if (!workDispatchesSnap.empty) {
      const firestoreDispatches: WorkDispatch[] = [];
      workDispatchesSnap.forEach(docSnap => {
        firestoreDispatches.push(docSnap.data() as WorkDispatch);
      });
      firestoreDispatches.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(firestoreDispatches));
    }

    if (onSyncCallback) onSyncCallback();
    window.dispatchEvent(new Event('storage-sync'));
  } catch (err) {
    console.warn('Refetch from Firestore encountered an issue:', err);
  }
}

export async function initializeFirebaseSync(onSyncCallback?: () => void) {
  try {
    // 1. Sync Users
    const usersSnap = await getDocs(collection(db, 'users'));
    if (usersSnap.empty) {
      // Seed Firestore with local users (if any exist)
      const localUsers = getAllUsers();
      for (const u of localUsers) {
        await safeSetDoc(doc(db, 'users', u.username), u);
      }
    } else {
      // Overwrite local storage with firestore users
      const firestoreUsers: UserAccount[] = [];
      usersSnap.forEach(docSnap => {
        firestoreUsers.push(docSnap.data() as UserAccount);
      });
      safeSetItem(KEY_USERS_LIST, JSON.stringify(firestoreUsers));
    }

    // 2. Sync Timesheets
    const timesheetsSnap = await getDocs(collection(db, 'timesheets'));
    if (timesheetsSnap.empty) {
      const localTimesheets = getTimesheetsAllRaw();
      for (const t of localTimesheets) {
        await safeSetDoc(doc(db, 'timesheets', t.id), t);
      }
    } else {
      const firestoreTimesheets: TimesheetEntry[] = [];
      timesheetsSnap.forEach(docSnap => {
        firestoreTimesheets.push(docSnap.data() as TimesheetEntry);
      });
      safeSetItem(KEY_TIMESHEETS, JSON.stringify(firestoreTimesheets));
    }

    // 3. Sync Active Sessions
    const sessionsSnap = await getDocs(collection(db, 'activeSessions'));
    const firestoreSessions: Record<string, ActiveSession> = {};
    sessionsSnap.forEach(docSnap => {
      firestoreSessions[docSnap.id] = docSnap.data() as ActiveSession;
    });
    safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(firestoreSessions));

    // 4. Sync Time-Off Requests
    const timeOffSnap = await getDocs(collection(db, 'timeOffRequests'));
    if (timeOffSnap.empty) {
      const localTimeOff = getTimeOffRequests();
      for (const tr of localTimeOff) {
        await safeSetDoc(doc(db, 'timeOffRequests', tr.id), tr);
      }
    } else {
      const firestoreTimeOff: TimeOffRequest[] = [];
      timeOffSnap.forEach(docSnap => {
        firestoreTimeOff.push(docSnap.data() as TimeOffRequest);
      });
      safeSetItem(KEY_TIME_OFF_REQUESTS, JSON.stringify(firestoreTimeOff));
    }

    // 4.5 Sync Future Shifts
    const futureShiftsSnap = await getDocs(collection(db, 'futureShifts'));
    if (futureShiftsSnap.empty) {
      const localFutureShifts = getFutureShifts();
      for (const fs of localFutureShifts) {
        await safeSetDoc(doc(db, 'futureShifts', fs.id), fs);
      }
    } else {
      const firestoreFutureShifts: FutureShift[] = [];
      futureShiftsSnap.forEach(docSnap => {
        firestoreFutureShifts.push(docSnap.data() as FutureShift);
      });
      safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(firestoreFutureShifts));
    }

    // 4.6 Sync Submitted Timesheets
    const submittedTimesheetsSnap = await getDocs(collection(db, 'submittedTimesheets'));
    if (!submittedTimesheetsSnap.empty) {
      const firestoreSubmitted: SubmittedTimesheet[] = [];
      submittedTimesheetsSnap.forEach(docSnap => {
        firestoreSubmitted.push(docSnap.data() as SubmittedTimesheet);
      });
      safeSetItem(KEY_SUBMITTED_TIMESHEETS, JSON.stringify(firestoreSubmitted));
    }

    // 4.7 Sync Work Dispatches (Chat/Extra Work)
    const workDispatchesSnap = await getDocs(collection(db, 'workDispatches'));
    if (workDispatchesSnap.empty) {
      const initialDispatches: WorkDispatch[] = [
        {
          id: 'disp-1',
          managerUsername: 'derek_vriens',
          managerName: 'Derek Vriens',
          title: 'Weekend Logistics Assistant',
          shiftDetails: 'Saturday, July 18, 9:00 AM - 5:00 PM',
          description: 'We need help logging outgoing cargo inventory and handling immediate customer queries. Please reply here if available!',
          rateBonus: '1.5x Overtime Multiplier',
          createdAt: new Date(Date.now() - 3600000 * 2).toISOString(),
          replies: [
            {
              id: 'rep-1',
              username: 'bruce_wayne',
              fullName: 'Bruce Wayne',
              message: 'I can cover the morning slot up to 1:00 PM if needed!',
              timestamp: new Date(Date.now() - 3600000).toISOString(),
              isAvailableToWork: false
            }
          ],
          isClosed: false
        }
      ];
      for (const d of initialDispatches) {
        await safeSetDoc(doc(db, 'workDispatches', d.id), d);
      }
      safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(initialDispatches));
    } else {
      const firestoreDispatches: WorkDispatch[] = [];
      workDispatchesSnap.forEach(docSnap => {
        firestoreDispatches.push(docSnap.data() as WorkDispatch);
      });
      firestoreDispatches.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(firestoreDispatches));
    }

    if (onSyncCallback) onSyncCallback();

    // 5. Setup Real-time Listeners
    onSnapshot(collection(db, 'users'), (snap) => {
      const updatedUsers: UserAccount[] = [];
      snap.forEach(docSnap => {
        updatedUsers.push(docSnap.data() as UserAccount);
      });
      if (updatedUsers.length > 0) {
        safeSetItem(KEY_USERS_LIST, JSON.stringify(updatedUsers));
        if (onSyncCallback) onSyncCallback();
        window.dispatchEvent(new Event('storage-sync'));
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'users');
    });

    onSnapshot(collection(db, 'timesheets'), (snap) => {
      const updatedTimesheets: TimesheetEntry[] = [];
      snap.forEach(docSnap => {
        updatedTimesheets.push(docSnap.data() as TimesheetEntry);
      });
      safeSetItem(KEY_TIMESHEETS, JSON.stringify(updatedTimesheets));
      if (onSyncCallback) onSyncCallback();
      window.dispatchEvent(new Event('storage-sync'));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'timesheets');
    });

    onSnapshot(collection(db, 'activeSessions'), (snap) => {
      const updatedSessions: Record<string, ActiveSession> = {};
      snap.forEach(docSnap => {
        updatedSessions[docSnap.id] = docSnap.data() as ActiveSession;
      });
      safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(updatedSessions));
      if (onSyncCallback) onSyncCallback();
      window.dispatchEvent(new Event('storage-sync'));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'activeSessions');
    });

    onSnapshot(collection(db, 'timeOffRequests'), (snap) => {
      const updatedRequests: TimeOffRequest[] = [];
      snap.forEach(docSnap => {
        updatedRequests.push(docSnap.data() as TimeOffRequest);
      });
      safeSetItem(KEY_TIME_OFF_REQUESTS, JSON.stringify(updatedRequests));
      if (onSyncCallback) onSyncCallback();
      window.dispatchEvent(new Event('storage-sync'));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'timeOffRequests');
    });

    onSnapshot(collection(db, 'futureShifts'), (snap) => {
      const updatedShifts: FutureShift[] = [];
      snap.forEach(docSnap => {
        updatedShifts.push(docSnap.data() as FutureShift);
      });
      safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(updatedShifts));
      if (onSyncCallback) onSyncCallback();
      window.dispatchEvent(new Event('storage-sync'));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'futureShifts');
    });

    onSnapshot(collection(db, 'submittedTimesheets'), (snap) => {
      const updatedSubmitted: SubmittedTimesheet[] = [];
      snap.forEach(docSnap => {
        updatedSubmitted.push(docSnap.data() as SubmittedTimesheet);
      });
      safeSetItem(KEY_SUBMITTED_TIMESHEETS, JSON.stringify(updatedSubmitted));
      if (onSyncCallback) onSyncCallback();
      window.dispatchEvent(new Event('storage-sync'));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'submittedTimesheets');
    });

    onSnapshot(collection(db, 'workDispatches'), (snap) => {
      const updatedDispatches: WorkDispatch[] = [];
      snap.forEach(docSnap => {
        updatedDispatches.push(docSnap.data() as WorkDispatch);
      });
      updatedDispatches.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(updatedDispatches));
      if (onSyncCallback) onSyncCallback();
      window.dispatchEvent(new Event('storage-sync'));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'workDispatches');
    });

  } catch (err) {
    console.error('Firebase synchronization failed to initialize:', err);
    handleFirestoreError(err, OperationType.GET, null);
  }
}

// Initialize data if not already present
export function initializeStorage() {
  if (!localStorage.getItem(KEY_TIMESHEETS)) {
    safeSetItem(KEY_TIMESHEETS, JSON.stringify(MOCK_TIMESHEETS));
  }
  if (!localStorage.getItem(KEY_GEOFENCE)) {
    safeSetItem(KEY_GEOFENCE, JSON.stringify(DEFAULT_GEOFENCE));
  }
  if (!localStorage.getItem(KEY_REMINDERS)) {
    const defaultReminders: ReminderSettings = {
      clockInReminder: true,
      clockInTime: '09:00',
      clockOutReminder: true,
      clockOutTime: '17:00',
      geofenceReminder: true,
      dailyShiftReminder: true,
      dailyShiftReminderTime: '17:00',
      pushNotificationsEnabled: true
    };
    safeSetItem(KEY_REMINDERS, JSON.stringify(defaultReminders));
  }
  if (!localStorage.getItem(KEY_SECURITY_LOGS)) {
    safeSetItem(KEY_SECURITY_LOGS, JSON.stringify(MOCK_SECURITY_LOGS));
  }
  if (!localStorage.getItem(KEY_SYNC)) {
    const defaultSync: SyncSettings = {
      orgId: '',
      workspaceName: '',
      enabled: false,
      lastSyncTime: '',
      conflictPolicy: 'client_wins'
    };
    safeSetItem(KEY_SYNC, JSON.stringify(defaultSync));
  }
  if (!localStorage.getItem(KEY_APP_SETTINGS)) {
    const defaultAppSettings: AppSettings = {
      biometricLockEnabled: true,
      privacyMode: false,
      hourlyRateDefault: 45
    };
    safeSetItem(KEY_APP_SETTINGS, JSON.stringify(defaultAppSettings));
  }
}

// Users list key
const KEY_USERS_LIST = 'timesheets_tracker_users_list';
const KEY_CURRENT_USER = 'timesheets_tracker_current_user';

export interface UserAccount {
  username: string;
  password?: string;
  passwordHash?: string;
  firstName: string;
  lastName: string;
  fullName: string;
  hourlyRate?: number;
  avatarUrl?: string; // Holds Base64 string or image URL
  bio?: string;
  email?: string;
  phone?: string;
  department?: string;
  role?: 'employee' | 'manager';
}

export function updateUserAccount(updated: Partial<UserAccount>): UserAccount | null {
  const currentUsername = localStorage.getItem(KEY_CURRENT_USER);
  if (!currentUsername) return null;

  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  
  const index = users.findIndex(u => u.username === currentUsername);
  if (index === -1) return null;

  const original = users[index];
  
  const updatedUser: UserAccount = {
    ...original,
    ...updated,
  };

  if (updated.fullName !== undefined) {
    const trimmed = updated.fullName.trim();
    updatedUser.fullName = trimmed;
    const parts = trimmed.split(/\s+/);
    updatedUser.firstName = parts[0] || trimmed;
    updatedUser.lastName = parts.slice(1).join(' ') || '';
  } else {
    updatedUser.fullName = `${updated.firstName !== undefined ? updated.firstName : original.firstName} ${updated.lastName !== undefined ? updated.lastName : original.lastName}`.trim();
  }

  users[index] = updatedUser;
  safeSetItem(KEY_USERS_LIST, JSON.stringify(users));
  syncUserToFirestore(updatedUser);
  return updatedUser;
}

export function managerUpdateUserAccount(username: string, updated: Partial<UserAccount>): UserAccount | null {
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  
  const index = users.findIndex(u => u.username === username);
  if (index === -1) return null;

  const original = users[index];
  
  const updatedUser: UserAccount = {
    ...original,
    ...updated,
  };
  
  if (updated.firstName !== undefined || updated.lastName !== undefined) {
    const fName = updated.firstName !== undefined ? updated.firstName : original.firstName;
    const lName = updated.lastName !== undefined ? updated.lastName : original.lastName;
    updatedUser.fullName = `${fName} ${lName}`.trim();
  }

  users[index] = updatedUser;
  safeSetItem(KEY_USERS_LIST, JSON.stringify(users));
  syncUserToFirestore(updatedUser);
  return updatedUser;
}

export function registerUser(fullName: string, username: string, password?: string, hourlyRate?: number, autoLogin: boolean = true): boolean {
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  
  const targetUsername = username.trim().toLowerCase();
  const exists = users.some(u => u.username === targetUsername);
  if (exists) return false;
  
  const trimmedName = fullName.trim();
  const nameParts = trimmedName.split(/\s+/);
  const firstName = nameParts[0] || trimmedName;
  const lastName = nameParts.slice(1).join(' ') || '';
  
  const newUser: UserAccount = {
    username: targetUsername,
    password: password || '123456', // default if not specified
    firstName,
    lastName,
    fullName: trimmedName,
    hourlyRate: hourlyRate,
    role: (targetUsername === 'derek_vriens' || trimmedName.toLowerCase() === 'derek vriens') ? 'manager' : 'employee'
  };
  
  users.push(newUser);
  safeSetItem(KEY_USERS_LIST, JSON.stringify(users));
  
  if (autoLogin) {
    // Set current user
    safeSetItem(KEY_CURRENT_USER, targetUsername);
  }
  
  // Seed initial data
  seedInitialDataForUser(targetUsername, hourlyRate);
  
  // Sync to Firestore
  syncUserToFirestore(newUser);
  
  return true;
}

export function loginUser(usernameOrName: string, password?: string): boolean {
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  
  const query = usernameOrName.trim().toLowerCase();
  const found = users.find(u => 
    u.username.toLowerCase() === query || 
    u.fullName.toLowerCase() === query
  );
  if (found) {
    // Let derek_vriens in easily, or any user if password matches, or if no password is set/supplied
    if (!found.password || !password || found.password === password) {
      safeSetItem(KEY_CURRENT_USER, found.username);
      return true;
    }
  }
  return false;
}

export async function registerUserClient(fullName: string, username: string, password?: string, hourlyRate?: number, autoLogin: boolean = true): Promise<{ success: boolean; error?: string; user?: UserAccount }> {
  const targetUsername = username.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  if (!targetUsername) {
    return { success: false, error: "Invalid username format." };
  }

  try {
    const userDocRef = doc(db, 'users', targetUsername);
    const userSnap = await getDoc(userDocRef);
    if (userSnap.exists()) {
      return { success: false, error: `An account with the username "@${targetUsername}" already exists in the cloud database.` };
    }

    const trimmedName = fullName.trim();
    const nameParts = trimmedName.split(/\s+/);
    const firstName = nameParts[0] || trimmedName;
    const lastName = nameParts.slice(1).join(' ') || '';

    const newUser: UserAccount = {
      username: targetUsername,
      password: password || '123456',
      firstName,
      lastName,
      fullName: trimmedName,
      hourlyRate: hourlyRate || 45,
      role: (targetUsername === 'derek_vriens' || trimmedName.toLowerCase() === 'derek vriens') ? 'manager' : 'employee',
      department: 'Operations',
      email: `${targetUsername}@ledger-demo.com`,
      phone: `+1 (555) 01${Math.floor(Math.random() * 90) + 10}-${Math.floor(Math.random() * 9000) + 1000}`,
      bio: 'Registered contractor account.'
    };

    await safeSetDoc(userDocRef, newUser);

    const usersRaw = localStorage.getItem(KEY_USERS_LIST);
    const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
    if (!users.some(u => u.username === targetUsername)) {
      users.push(newUser);
      safeSetItem(KEY_USERS_LIST, JSON.stringify(users));
    }

    if (autoLogin) {
      safeSetItem(KEY_CURRENT_USER, targetUsername);
    }

    seedInitialDataForUser(targetUsername, hourlyRate || 45);
    window.dispatchEvent(new Event('storage-sync'));

    return { success: true, user: newUser };
  } catch (err: any) {
    console.error("Firestore client-side registration error:", err);
    return { success: false, error: err.message || "Failed to register account." };
  }
}

export async function loginUserClient(usernameOrName: string, password?: string): Promise<{ success: boolean; user?: UserAccount; error?: string }> {
  const queryVal = usernameOrName.trim().toLowerCase();
  
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  let found = users.find(u => 
    u.username.toLowerCase() === queryVal || 
    u.fullName.toLowerCase() === queryVal
  );

  if (!found) {
    try {
      const userDocRef = doc(db, 'users', queryVal);
      const userSnap = await getDoc(userDocRef);
      if (userSnap.exists()) {
        found = userSnap.data() as UserAccount;
      } else {
        const usersSnap = await getDocs(collection(db, 'users'));
        usersSnap.forEach(docSnap => {
          const u = docSnap.data() as UserAccount;
          if (u.fullName?.toLowerCase() === queryVal) {
            found = u;
          }
        });
      }

      if (found) {
        users.push(found);
        safeSetItem(KEY_USERS_LIST, JSON.stringify(users));
      }
    } catch (err: any) {
      console.error("Firestore client-side login query error:", err);
    }
  }

  if (found) {
    if (!found.password || !password || found.password === password) {
      safeSetItem(KEY_CURRENT_USER, found.username);
      window.dispatchEvent(new Event('storage-sync'));
      return { success: true, user: found };
    } else {
      return { success: false, error: "Incorrect password." };
    }
  }

  return { success: false, error: "Account not found." };
}

export function getCurrentUser(): UserAccount | null {
  const username = localStorage.getItem(KEY_CURRENT_USER);
  if (!username) return null;
  
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  const found = users.find(u => u.username === username);
  if (!found) return null;
  
  // Dynamic fallback for firstName & lastName if missing from legacy account
  if (!found.firstName || !found.lastName) {
    const parts = (found.fullName || '').split(' ');
    found.firstName = parts[0] || found.username || 'Employee';
    found.lastName = parts.slice(1).join(' ') || '';
  }
  
  if (!found.fullName) {
    found.fullName = `${found.firstName} ${found.lastName}`.trim() || found.username || 'Employee';
  }
  
  if (!found.role) {
    found.role = (found.username === 'derek_vriens' || found.fullName.toLowerCase() === 'derek vriens') ? 'manager' : 'employee';
  }

  // Strict crash protection fallbacks
  if (found.hourlyRate === undefined || found.hourlyRate === null || isNaN(found.hourlyRate)) {
    found.hourlyRate = 45;
  }
  if (!found.password) {
    found.password = '123456';
  }
  if (!found.department) {
    found.department = 'Operations';
  }
  
  return found;
}

export function getAllUsers(): UserAccount[] {
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  return users.map(found => {
    const parts = (found.fullName || '').split(' ');
    const firstName = found.firstName || parts[0] || found.username || 'Employee';
    const lastName = found.lastName || parts.slice(1).join(' ') || '';
    const fullName = found.fullName || `${firstName} ${lastName}`.trim() || found.username || 'Employee';
    const hourlyRate = (found.hourlyRate === undefined || found.hourlyRate === null || isNaN(found.hourlyRate)) ? 45 : found.hourlyRate;
    const password = found.password || '123456';
    const department = found.department || 'Operations';
    const role = found.role || ((found.username === 'derek_vriens' || fullName.toLowerCase() === 'derek vriens') ? 'manager' : 'employee');
    return {
      ...found,
      firstName,
      lastName,
      fullName,
      hourlyRate,
      password,
      department,
      role
    };
  });
}

export function logoutUser() {
  localStorage.removeItem(KEY_CURRENT_USER);
}

function seedInitialDataForUser(username: string, hourlyRate?: number) {
  // Disable seeding so that any new account starts totally blank
  return;
}

// Timesheets
export function getTimesheetsAllRaw(): TimesheetEntry[] {
  initializeStorage();
  const raw = localStorage.getItem(KEY_TIMESHEETS);
  return raw ? JSON.parse(raw) : [];
}

export function getTimesheets(): TimesheetEntry[] {
  const all = getTimesheetsAllRaw();
  const currentUser = localStorage.getItem(KEY_CURRENT_USER);
  if (!currentUser) return [];
  
  // Filter user entries and find any sandbox/seed timesheet entries
  const userEntries = all.filter(e => e.username === currentUser);
  const sandboxEntries = userEntries.filter(e => e.id.startsWith('ts-seed-'));
  
  if (sandboxEntries.length > 0) {
    // Auto-remove sandbox entries from local storage
    const others = all.filter(e => e.username !== currentUser || !e.id.startsWith('ts-seed-'));
    safeSetItem(KEY_TIMESHEETS, JSON.stringify(others));
    
    // Auto-remove sandbox entries from firestore in the background
    sandboxEntries.forEach(entry => {
      deleteTimesheetFromFirestore(entry.id);
    });
    
    return userEntries.filter(e => !e.id.startsWith('ts-seed-'));
  }
  
  return userEntries;
}

export function saveTimesheets(entries: TimesheetEntry[]) {
  const currentUser = localStorage.getItem(KEY_CURRENT_USER);
  if (!currentUser) return;
  
  const all = getTimesheetsAllRaw();
  const others = all.filter(e => e.username !== currentUser);
  const marked = entries.map(e => ({ ...e, username: currentUser }));
  
  safeSetItem(KEY_TIMESHEETS, JSON.stringify([...marked, ...others]));
}

export function calculateHoursAndEarnings(startTime: string, endTime: string, breakMinutes: number, rate?: number) {
  if (!startTime || !endTime) {
    return { totalHours: 0, earnings: 0 };
  }
  const [startH, startM] = startTime.trim().split(':').map(Number);
  const [endH, endM] = endTime.trim().split(':').map(Number);
  
  if (isNaN(startH) || isNaN(startM) || isNaN(endH) || isNaN(endM)) {
    return { totalHours: 0, earnings: 0 };
  }

  let startVal = startH * 60 + startM;
  let endVal = endH * 60 + endM;
  
  // Handle cross-midnight clocking
  if (endVal < startVal) {
    endVal += 24 * 60;
  }
  
  const grossMinutes = Math.max(0, endVal - startVal);
  // Round gross duration up to the nearest half hour:
  // e.g. 7h 01m -> 7.5h gross, 7h 31m -> 8.0h gross
  const grossHalfHours = Math.ceil(grossMinutes / 30);
  const grossHours = grossHalfHours * 0.5;
  
  // Shifts under 5 hours (300 minutes) will not have lunch deduction (clamped to 0).
  // Clamp break deductions to zero to prevent negative hours on short shifts,
  // and ensure effective break never exceeds gross duration or gross hours.
  const rawBreak = Math.max(0, breakMinutes || 0);
  const effectiveBreakMinutes = grossMinutes < 300 
    ? 0 
    : Math.max(0, Math.min(grossMinutes, Math.min(grossHours * 60, rawBreak)));
  const breakHours = effectiveBreakMinutes / 60;
  const netHours = Math.max(0, grossHours - breakHours);
  const totalHours = Math.max(0, Number(netHours.toFixed(2)));
  
  return { totalHours, earnings: 0 };
}

export function calculateNetShiftDuration(startTime: string, endTime: string, breakMinutes: number = 0): number {
  return calculateHoursAndEarnings(startTime, endTime, breakMinutes).totalHours;
}


export function addTimesheetEntry(entry: Omit<TimesheetEntry, 'id' | 'totalHours' | 'earnings' | 'isSynced'>): TimesheetEntry {
  const currentUser = localStorage.getItem(KEY_CURRENT_USER) || 'guest';
  
  // 1. Pay period lock check
  const lockStatus = isPayPeriodLocked(entry.date, currentUser);
  if (lockStatus.locked) {
    throw new Error(lockStatus.reason);
  }

  // 2. Shift overlap check
  const overlapStatus = checkShiftOverlap({
    date: entry.date,
    startTime: entry.startTime,
    endTime: entry.endTime,
    username: currentUser
  });
  if (overlapStatus.overlaps) {
    throw new Error(`Shift Overlap Detected: This shift (${entry.startTime}–${entry.endTime}) overlaps with an existing entry (${overlapStatus.conflictingEntry?.project}: ${overlapStatus.conflictingEntry?.startTime}–${overlapStatus.conflictingEntry?.endTime}) on ${entry.date}.`);
  }

  const entries = getTimesheets();
  const { totalHours, earnings } = calculateHoursAndEarnings(entry.startTime, entry.endTime, entry.breakMinutes, entry.hourlyRate || 0);
  
  const newEntry: TimesheetEntry = {
    ...entry,
    username: currentUser,
    id: `ts-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    totalHours,
    earnings: 0,
    isSynced: false
  };
  
  entries.unshift(newEntry); // newest first
  saveTimesheets(entries);
  syncTimesheetToFirestore(newEntry);
  
  addAuditRecord(
    'CREATE',
    'timesheet',
    newEntry.id,
    `Created shift entry on ${entry.date} (${entry.startTime}–${entry.endTime}, Task: "${entry.project}", ${totalHours} hrs)`,
    entry.notes
  );
  
  addSecurityLog(
    'Manual timesheet edit',
    `Created timesheet card for task: ${entry.project} on ${entry.date} (Hours: ${totalHours})`,
    'data_privacy'
  );
  
  return newEntry;
}

export function updateTimesheetEntry(updated: TimesheetEntry) {
  const currentUser = updated.username || localStorage.getItem(KEY_CURRENT_USER) || 'guest';

  // 1. Pay period lock check
  const lockStatus = isPayPeriodLocked(updated.date, currentUser);
  if (lockStatus.locked) {
    throw new Error(lockStatus.reason);
  }

  // 2. Shift overlap check
  const overlapStatus = checkShiftOverlap({
    date: updated.date,
    startTime: updated.startTime,
    endTime: updated.endTime,
    username: currentUser
  }, updated.id);
  if (overlapStatus.overlaps) {
    throw new Error(`Shift Overlap Detected: Modified time (${updated.startTime}–${updated.endTime}) overlaps with existing entry (${overlapStatus.conflictingEntry?.project}: ${overlapStatus.conflictingEntry?.startTime}–${overlapStatus.conflictingEntry?.endTime}) on ${updated.date}.`);
  }

  const entries = getTimesheets();
  const index = entries.findIndex(e => e.id === updated.id);
  if (index !== -1) {
    const { totalHours, earnings } = calculateHoursAndEarnings(updated.startTime, updated.endTime, updated.breakMinutes, updated.hourlyRate || 0);
    const updatedEntry = {
      ...updated,
      username: currentUser,
      totalHours,
      earnings: 0,
      isSynced: false
    };
    entries[index] = updatedEntry;
    saveTimesheets(entries);
    syncTimesheetToFirestore(updatedEntry);

    addAuditRecord(
      'EDIT',
      'timesheet',
      updated.id,
      `Updated shift [${updated.id}] on ${updated.date} (${updated.startTime}–${updated.endTime}, Task: "${updated.project}", ${totalHours} hrs)`,
      updated.notes
    );

    addSecurityLog(
      'Manual timesheet edit',
      `Modified timesheet card [${updated.id}] on date ${updated.date}`,
      'data_privacy'
    );
  }
}

export function deleteTimesheetEntry(id: string) {
  const entries = getTimesheets();
  const target = entries.find(e => e.id === id);
  if (target) {
    // 1. Pay period lock check
    const lockStatus = isPayPeriodLocked(target.date, target.username);
    if (lockStatus.locked) {
      throw new Error(lockStatus.reason);
    }
  }

  const filtered = entries.filter(e => e.id !== id);
  saveTimesheets(filtered);
  deleteTimesheetFromFirestore(id);

  if (target) {
    addAuditRecord(
      'DELETE',
      'timesheet',
      id,
      `Deleted shift entry [${id}] on date ${target.date} (Task: "${target.project}")`,
      'Manual deletion'
    );
  }

  addSecurityLog(
    'Manual timesheet edit',
    `Deleted timesheet card [${id}]`,
    'data_privacy'
  );
}

// Geofence Settings
export function getGeofenceSettings(): GeofenceSettings {
  initializeStorage();
  const raw = localStorage.getItem(KEY_GEOFENCE);
  return raw ? JSON.parse(raw) : DEFAULT_GEOFENCE;
}

export function saveGeofenceSettings(settings: GeofenceSettings) {
  safeSetItem(KEY_GEOFENCE, JSON.stringify(settings));
  addSecurityLog(
    'GPS tracking geofence breached',
    `Geofence parameter re-configured. Center: [${settings.latitude.toFixed(4)}, ${settings.longitude.toFixed(4)}], Radius: ${settings.radius}m.`,
    'geofence'
  );
}

// Reminder Settings
export function getReminderSettings(): ReminderSettings {
  initializeStorage();
  const raw = localStorage.getItem(KEY_REMINDERS);
  if (!raw) {
    return {
      clockInReminder: true,
      clockInTime: '09:00',
      clockOutReminder: true,
      clockOutTime: '17:00',
      geofenceReminder: true,
      dailyShiftReminder: true,
      dailyShiftReminderTime: '17:00',
      pushNotificationsEnabled: true
    };
  }
  const parsed = JSON.parse(raw);
  return {
    clockInReminder: parsed.clockInReminder ?? true,
    clockInTime: parsed.clockInTime || '09:00',
    clockOutReminder: parsed.clockOutReminder ?? true,
    clockOutTime: parsed.clockOutTime || '17:00',
    geofenceReminder: parsed.geofenceReminder ?? true,
    dailyShiftReminder: parsed.dailyShiftReminder ?? true,
    dailyShiftReminderTime: parsed.dailyShiftReminderTime || '17:00',
    pushNotificationsEnabled: parsed.pushNotificationsEnabled ?? true
  };
}

export function saveReminderSettings(settings: ReminderSettings) {
  safeSetItem(KEY_REMINDERS, JSON.stringify(settings));
  addSecurityLog(
    'GDPR Right to Be Forgotten Audit',
    `Automatic reminder notifications re-configured. Clock-In: ${settings.clockInReminder ? 'Active' : 'Disabled'}, Clock-Out: ${settings.clockOutReminder ? 'Active' : 'Disabled'}.`,
    'data_privacy'
  );
}

// Sync Settings
export function getSyncSettings(): SyncSettings {
  initializeStorage();
  const raw = localStorage.getItem(KEY_SYNC);
  return raw ? JSON.parse(raw) : {
    orgId: '',
    workspaceName: '',
    enabled: false,
    lastSyncTime: '',
    conflictPolicy: 'client_wins'
  };
}

export function saveSyncSettings(settings: SyncSettings) {
  safeSetItem(KEY_SYNC, JSON.stringify(settings));
  addSecurityLog(
    'Sync status changed',
    `Workspace sync preferences modified. Workspace: "${settings.workspaceName || 'None'}", Synchronization: ${settings.enabled ? 'ONLINE' : 'OFFLINE'}.`,
    'sync'
  );
}

// App Settings
export function getAppSettings(): AppSettings {
  initializeStorage();
  const raw = localStorage.getItem(KEY_APP_SETTINGS);
  if (raw) {
    const parsed = JSON.parse(raw);
    return {
      biometricLockEnabled: parsed.biometricLockEnabled !== undefined ? parsed.biometricLockEnabled : true,
      privacyMode: parsed.privacyMode !== undefined ? parsed.privacyMode : false,
      hourlyRateDefault: parsed.hourlyRateDefault !== undefined ? parsed.hourlyRateDefault : 45,
      defaultStartTime: parsed.defaultStartTime !== undefined ? parsed.defaultStartTime : '07:30',
      defaultEndTime: parsed.defaultEndTime !== undefined ? parsed.defaultEndTime : '16:00',
      defaultBreakMinutes: parsed.defaultBreakMinutes !== undefined ? parsed.defaultBreakMinutes : 30,
    };
  }
  return {
    biometricLockEnabled: true,
    privacyMode: false,
    hourlyRateDefault: 45,
    defaultStartTime: '07:30',
    defaultEndTime: '16:00',
    defaultBreakMinutes: 30,
  };
}

export function saveAppSettings(settings: AppSettings) {
  safeSetItem(KEY_APP_SETTINGS, JSON.stringify(settings));
  addSecurityLog(
    'App preferences adjusted',
    `App settings changed. Biometric lock enabled: ${settings.biometricLockEnabled}, Privacy masking: ${settings.privacyMode}, Default Shift Hours: ${settings.defaultStartTime || '07:30'} to ${settings.defaultEndTime || '16:00'}, Default Break: ${settings.defaultBreakMinutes || 30} mins`,
    'auth'
  );
}

// Security Audit Logs
export function getSecurityLogs(): SecurityAuditLog[] {
  initializeStorage();
  const raw = localStorage.getItem(KEY_SECURITY_LOGS);
  return raw ? JSON.parse(raw) : [];
}

export function addSecurityLog(event: string, details: string, category: SecurityAuditLog['category']) {
  const logs = getSecurityLogs();
  const newLog: SecurityAuditLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    timestamp: new Date().toISOString(),
    event,
    details,
    category
  };
  logs.unshift(newLog);
  // Keep logs at max 100 entries
  if (logs.length > 100) {
    logs.pop();
  }
  safeSetItem(KEY_SECURITY_LOGS, JSON.stringify(logs));
}

export function clearSecurityLogs() {
  safeSetItem(KEY_SECURITY_LOGS, JSON.stringify([]));
}

// Exporters for Industry Privacy Compliance
export function exportTimesheetsAsCSV(): string {
  const entries = getTimesheets();
  if (entries.length === 0) return '';

  const headers = ['Date', 'Project', 'Start Time', 'End Time', 'Break (Mins)', 'Total Hours', 'Hourly Rate', 'Earnings ($)', 'Location', 'Notes', 'Geofenced'];
  const rows = entries.map(e => [
    e.date,
    `"${e.project.replace(/"/g, '""')}"`,
    e.startTime,
    e.endTime,
    e.breakMinutes,
    e.totalHours,
    e.hourlyRate,
    e.earnings,
    `"${e.locationName.replace(/"/g, '""')}"`,
    `"${e.notes.replace(/"/g, '""')}"`,
    (e.geofencedClockIn || e.geofencedClockOut) ? 'YES' : 'NO'
  ]);

  return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}

export function exportAllDataAsJSON(): string {
  const data = {
    app: 'Timesheet Tracker & Geofencer',
    exportedAt: new Date().toISOString(),
    timesheets: getTimesheets(),
    geofence: getGeofenceSettings(),
    reminders: getReminderSettings(),
    settings: getAppSettings(),
    sync: getSyncSettings(),
    securityAuditTrail: getSecurityLogs()
  };
  return JSON.stringify(data, null, 2);
}

export function wipeAllLocalData() {
  localStorage.removeItem(KEY_TIMESHEETS);
  localStorage.removeItem(KEY_GEOFENCE);
  localStorage.removeItem(KEY_REMINDERS);
  localStorage.removeItem(KEY_SECURITY_LOGS);
  localStorage.removeItem(KEY_SYNC);
  localStorage.removeItem(KEY_APP_SETTINGS);
  
  // Reinitialize clean
  initializeStorage();
  
  addSecurityLog(
    'GDPR Right to Be Forgotten Audit',
    'User triggered structural data scrub. All timesheet records, geofences, and logs wiped securely.',
    'data_privacy'
  );
}

// Helpers for pay periods twice a month (1-15 and 16-end of month)
export interface PayPeriodGroup {
  periodStr: string;
  start: string;
  end: string;
  entries: TimesheetEntry[];
}

export function compareTimesheetEntriesEarlierFirst(a: TimesheetEntry, b: TimesheetEntry): number {
  const dateCmp = (a.date || '').localeCompare(b.date || '');
  if (dateCmp !== 0) return dateCmp;

  const startDiff = parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime);
  if (startDiff !== 0) return startDiff;

  const endDiff = parseTimeToMinutes(a.endTime) - parseTimeToMinutes(b.endTime);
  if (endDiff !== 0) return endDiff;

  const aOt = a.isOvertime ? 1 : 0;
  const bOt = b.isOvertime ? 1 : 0;
  if (aOt !== bOt) return aOt - bOt;

  return (a.id || '').localeCompare(b.id || '');
}

export function getPayPeriodsGrouped(): PayPeriodGroup[] {
  const entries = getTimesheets();
  const enrichedEntries = enrichEntriesWithOvertime(entries);
  const groups: { [key: string]: EnrichedTimesheetEntry[] } = {};
  
  enrichedEntries.forEach(entry => {
    const dateObj = new Date(entry.date + 'T00:00:00');
    const year = dateObj.getFullYear();
    const month = dateObj.getMonth(); // 0-11
    const day = dateObj.getDate();
    
    let startStr = '';
    let endStr = '';
    
    if (day <= 15) {
      startStr = `${year}-${String(month + 1).padStart(2, '0')}-01`;
      endStr = `${year}-${String(month + 1).padStart(2, '0')}-15`;
    } else {
      startStr = `${year}-${String(month + 1).padStart(2, '0')}-16`;
      const lastDay = new Date(year, month + 1, 0).getDate();
      endStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
    
    const key = `${startStr} to ${endStr}`;
    if (!groups[key]) {
      groups[key] = [];
    }
    groups[key].push(entry);
  });
  
  return Object.keys(groups).map(key => {
    const [start, end] = key.split(' to ');
    const periodEntries = [...groups[key]].sort(compareTimesheetEntriesEarlierFirst);
    return {
      periodStr: key,
      start,
      end,
      entries: periodEntries
    };
  }).sort((a, b) => b.start.localeCompare(a.start)); // newest pay periods first
}

export interface ActiveSession {
  username: string;
  fullName: string;
  isClockedIn: boolean;
  isOnBreak: boolean;
  startTime: string;
  project: string;
  location: string;
  notes: string;
  lastActiveTimestamp: string;
  secondsElapsed?: number;
  breakSecondsElapsed?: number;
  daySecondsElapsed?: number;
  dayBreakSecondsElapsed?: number;
  isOvertime?: boolean;
  isOutOfTown?: boolean;
  taskStartTimestamp?: number;
  clockInTimestamp?: number;
  flhaImageUrl?: string;
  flhaTimestamp?: string;
  flhaLocation?: string;
}

export function getActiveSessions(): Record<string, ActiveSession> {
  const raw = localStorage.getItem('timesheets_tracker_active_sessions');
  return raw ? JSON.parse(raw) : {};
}

export function updateActiveSession(session: Partial<ActiveSession>) {
  const currentUsername = localStorage.getItem('timesheets_tracker_current_user');
  if (!currentUsername) return;
  
  const currentUserObj = getCurrentUser();
  const fullName = currentUserObj ? currentUserObj.fullName : currentUsername;
  
  const all = getActiveSessions();
  const existing = all[currentUsername] || {
    username: currentUsername,
    fullName,
    isClockedIn: false,
    isOnBreak: false,
    startTime: '',
    project: '',
    location: '',
    notes: '',
    lastActiveTimestamp: new Date().toISOString()
  };
  
  const nextSession: ActiveSession = {
    ...existing,
    ...session,
    lastActiveTimestamp: new Date().toISOString()
  };

  if (session.flhaImageUrl === undefined && existing.flhaImageUrl) {
    nextSession.flhaImageUrl = existing.flhaImageUrl;
    nextSession.flhaTimestamp = existing.flhaTimestamp;
    nextSession.flhaLocation = existing.flhaLocation;
  } else if (session.flhaImageUrl === '') {
    delete nextSession.flhaImageUrl;
    delete nextSession.flhaTimestamp;
    delete nextSession.flhaLocation;
  }
  
  all[currentUsername] = nextSession;
  
  safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(all));
  syncActiveSessionToFirestore(currentUsername, all[currentUsername]);
}

export function updateActiveSessionFlha(flhaImageUrl: string | null, flhaTimestamp?: string | null, flhaLocation?: string) {
  const currentUsername = localStorage.getItem('timesheets_tracker_current_user');
  if (!currentUsername) return;
  const all = getActiveSessions();
  const existing = all[currentUsername];
  if (!existing) return;

  if (flhaImageUrl) {
    existing.flhaImageUrl = flhaImageUrl;
    existing.flhaTimestamp = flhaTimestamp || new Date().toISOString();
    existing.flhaLocation = flhaLocation || existing.location || 'General Site';
  } else {
    delete existing.flhaImageUrl;
    delete existing.flhaTimestamp;
    delete existing.flhaLocation;
  }
  existing.lastActiveTimestamp = new Date().toISOString();
  all[currentUsername] = existing;
  safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(all));
  syncActiveSessionToFirestore(currentUsername, existing);
  window.dispatchEvent(new Event('storage-sync'));
  window.dispatchEvent(new CustomEvent('timer-state-changed', { detail: { isClockedIn: existing.isClockedIn, session: existing } }));
}

export function clearActiveSessionLocally(username?: string) {
  const currentUsername = username || localStorage.getItem('timesheets_tracker_current_user');
  if (!currentUsername) return;
  
  const all = getActiveSessions();
  if (all[currentUsername]) {
    delete all[currentUsername];
    safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(all));
  }
}

export function clearActiveSession() {
  const currentUsername = localStorage.getItem('timesheets_tracker_current_user');
  if (!currentUsername) return;
  
  clearActiveSessionLocally(currentUsername);
  deleteActiveSessionFromFirestore(currentUsername);
}

export function startOneTapTimer(options?: {
  project?: string;
  location?: string;
  notes?: string;
  isOvertime?: boolean;
  isOutOfTown?: boolean;
}): ActiveSession | null {
  const currentUsername = localStorage.getItem('timesheets_tracker_current_user');
  if (!currentUsername) return null;

  const currentUserObj = getCurrentUser();
  const fullName = currentUserObj ? currentUserObj.fullName : currentUsername;
  
  const now = new Date();
  const nowMs = now.getTime();
  const startTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const todayStr = now.toISOString().slice(0, 10);
  const holiday = getAlbertaHoliday(todayStr);

  const newSession: ActiveSession = {
    username: currentUsername,
    fullName,
    isClockedIn: true,
    isOnBreak: false,
    startTime,
    project: options?.project || 'General Work',
    location: options?.location || 'General Site',
    notes: options?.notes || (holiday ? `Holiday: ${holiday}` : ''),
    lastActiveTimestamp: now.toISOString(),
    secondsElapsed: 0,
    breakSecondsElapsed: 0,
    daySecondsElapsed: 0,
    dayBreakSecondsElapsed: 0,
    isOvertime: options?.isOvertime || false,
    ...(options?.isOutOfTown ? { isOutOfTown: true } : {}),
    taskStartTimestamp: nowMs,
    clockInTimestamp: nowMs,
  };

  const all = getActiveSessions();
  all[currentUsername] = newSession;
  safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(all));
  syncActiveSessionToFirestore(currentUsername, newSession);

  window.dispatchEvent(new Event('storage-sync'));
  window.dispatchEvent(new CustomEvent('timer-state-changed', { detail: { isClockedIn: true, session: newSession } }));
  return newSession;
}

export function stopOneTapTimer(options?: {
  bypassLunch?: boolean;
  notes?: string;
  project?: string;
  location?: string;
  isOvertime?: boolean;
  isOutOfTown?: boolean;
  autoSplitOvertime?: boolean;
}): TimesheetEntry | null {
  const currentUsername = localStorage.getItem('timesheets_tracker_current_user');
  if (!currentUsername) return null;

  const all = getActiveSessions();
  const session = all[currentUsername];
  if (!session || !session.isClockedIn) return null;

  const now = new Date();
  const nowMs = now.getTime();
  const endStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

  // Calculate elapsed time from clockInTimestamp
  const clockInMs = session.clockInTimestamp || (nowMs - ((session.daySecondsElapsed || session.secondsElapsed || 0) * 1000));
  const elapsedSecs = Math.max(0, Math.floor((nowMs - clockInMs) / 1000));

  // Lunch deduction: under 5 hours (18000s) = 0 lunch deduction, otherwise 30m unless bypassLunch
  const isUnder5Hours = elapsedSecs < 18000;
  const breakMinutes = (options?.bypassLunch || isUnder5Hours) ? 0 : 30;
  const resolvedOutOfTown = options?.isOutOfTown !== undefined ? options.isOutOfTown : !!session.isOutOfTown;

  const entryPayload: Omit<TimesheetEntry, 'id' | 'totalHours' | 'earnings' | 'isSynced'> = {
    date: now.toISOString().slice(0, 10),
    startTime: session.startTime || endStr,
    endTime: endStr,
    breakMinutes,
    project: options?.project || session.project || 'General Work',
    locationName: options?.location || session.location || 'General Site',
    notes: options?.notes || session.notes || (options?.bypassLunch ? 'Standard shift (Worked through lunch).' : isUnder5Hours ? 'Shift under 5 hours (No lunch deduction).' : 'Standard shift logged via active timer (30m lunch auto-deducted).'),
    geofencedClockIn: false,
    geofencedClockOut: false,
    isOvertime: options?.isOvertime !== undefined ? options.isOvertime : !!session.isOvertime,
    ...(resolvedOutOfTown ? { isOutOfTown: true } : {}),
  };

  if (session.flhaImageUrl) {
    entryPayload.flhaImageUrl = session.flhaImageUrl;
    entryPayload.flhaTimestamp = session.flhaTimestamp || now.toISOString();
    entryPayload.flhaLocation = session.flhaLocation || entryPayload.locationName;
  }

  // Automatic split into 8h regular and remainder overtime if requested
  if (options?.autoSplitOvertime && !session.isOvertime) {
    const splitResult = splitShiftIntoRegularAndOvertime({
      date: entryPayload.date,
      startTime: entryPayload.startTime,
      endTime: entryPayload.endTime,
      breakMinutes: entryPayload.breakMinutes,
      project: entryPayload.project,
      locationName: entryPayload.locationName,
      notes: entryPayload.notes,
      regularThreshold: 8.0,
      isOutOfTown: resolvedOutOfTown,
      flhaImageUrl: entryPayload.flhaImageUrl,
      flhaTimestamp: entryPayload.flhaTimestamp,
      flhaLocation: entryPayload.flhaLocation
    });

    if (splitResult && splitResult.overtimeHours > 0) {
      const regEntry = addTimesheetEntry(splitResult.regularPayload);
      addTimesheetEntry(splitResult.overtimePayload);

      clearActiveSessionLocally(currentUsername);
      deleteActiveSessionFromFirestore(currentUsername);

      window.dispatchEvent(new Event('storage-sync'));
      window.dispatchEvent(new CustomEvent('timer-state-changed', { detail: { isClockedIn: false, entry: regEntry } }));
      return regEntry;
    }
  }

  const entry = addTimesheetEntry(entryPayload);

  clearActiveSessionLocally(currentUsername);
  deleteActiveSessionFromFirestore(currentUsername);

  window.dispatchEvent(new Event('storage-sync'));
  window.dispatchEvent(new CustomEvent('timer-state-changed', { detail: { isClockedIn: false, entry } }));
  return entry;
}

export async function deleteUserAccount(username: string): Promise<boolean> {
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  let users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  
  const exists = users.some(u => u.username === username);
  if (!exists) return false;
  
  // 1. Delete from Firestore first
  try {
    await deleteUserFromFirestore(username);
    await deleteActiveSessionFromFirestore(username);
  } catch (e) {
    console.error("Firestore account deletion error:", e);
  }

  // 2. Clear current session if user is deleting themselves
  const currentUsername = localStorage.getItem(KEY_CURRENT_USER);
  if (currentUsername === username) {
    localStorage.removeItem(KEY_CURRENT_USER);
  }
  
  // 3. Filter out user and write to local storage
  users = users.filter(u => u.username !== username);
  safeSetItem(KEY_USERS_LIST, JSON.stringify(users));
  
  // 4. Clear local active session
  const sessionsRaw = localStorage.getItem('timesheets_tracker_active_sessions');
  if (sessionsRaw) {
    const sessions = JSON.parse(sessionsRaw);
    delete sessions[username];
    safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(sessions));
  }
  
  // 5. Clear timesheets locally and in Firestore
  const entriesRaw = localStorage.getItem(KEY_TIMESHEETS);
  if (entriesRaw) {
    const entries: TimesheetEntry[] = JSON.parse(entriesRaw);
    const userTimesheets = entries.filter(e => e.username === username);
    for (const e of userTimesheets) {
      try {
        await deleteTimesheetFromFirestore(e.id);
      } catch (err) {
        console.error("Failed to delete timesheet in firestore:", err);
      }
    }
    const filteredEntries = entries.filter(e => e.username !== username);
    safeSetItem(KEY_TIMESHEETS, JSON.stringify(filteredEntries));
  }

  // 6. Clear future shifts locally and in Firestore
  const shiftsRaw = localStorage.getItem(KEY_FUTURE_SHIFTS);
  if (shiftsRaw) {
    const shifts: FutureShift[] = JSON.parse(shiftsRaw);
    const userShifts = shifts.filter(s => s.username === username);
    for (const s of userShifts) {
      try {
        await deleteFutureShiftFromFirestore(s.id);
      } catch (err) {
        console.error("Failed to delete future shift in firestore:", err);
      }
    }
    const filteredShifts = shifts.filter(s => s.username !== username);
    safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(filteredShifts));
  }

  // 7. Clear time off requests locally and in Firestore
  const requestsRaw = localStorage.getItem('timesheets_tracker_time_off_requests');
  if (requestsRaw) {
    const requests: TimeOffRequest[] = JSON.parse(requestsRaw);
    const userRequests = requests.filter(r => r.username === username);
    for (const r of userRequests) {
      try {
        await deleteDoc(doc(db, 'timeOffRequests', r.id));
      } catch (err) {
        console.error("Failed to delete timeoff request in firestore:", err);
      }
    }
    const filteredRequests = requests.filter(r => r.username !== username);
    safeSetItem('timesheets_tracker_time_off_requests', JSON.stringify(filteredRequests));
  }
  
  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export function resetUserPassword(username: string, fullName: string, newPassword: string): boolean {
  const usersRaw = localStorage.getItem(KEY_USERS_LIST);
  const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
  
  const targetUsername = username.trim().toLowerCase();
  const index = users.findIndex(u => u.username === targetUsername && u.fullName.toLowerCase() === fullName.trim().toLowerCase());
  if (index === -1) return false;
  
  users[index].password = newPassword.trim();
  safeSetItem(KEY_USERS_LIST, JSON.stringify(users));
  syncUserToFirestore(users[index]);
  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export interface EnrichedTimesheetEntry extends TimesheetEntry {
  regularHours: number;
  overtimeHours: number;
  earnings: number;
}

/**
 * Returns the work week start date (Monday YYYY-MM-DD) for a given date string.
 * Standard work week runs Monday to Sunday (Alberta Employment Standards / payroll standard).
 */
export function getWorkWeekStart(dateStr: string): string {
  if (!dateStr || !dateStr.includes('-')) return 'unknown';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return dateStr;
  
  // Use noon to avoid timezone or DST transitions shifting the date
  const d = new Date(year, month - 1, day, 12, 0, 0);
  const dayOfWeek = d.getDay(); // 0 is Sunday, 1 is Monday, ..., 6 is Saturday
  // Monday is day 1. If Sunday (0), shift -6 days. Otherwise shift (1 - dayOfWeek) days.
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);
  
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, '0');
  const dt = String(monday.getDate()).padStart(2, '0');
  return `${y}-${m}-${dt}`;
}

export interface OvertimeCalculationBreakdown {
  totalHours: number;
  regularHours: number;
  overtimeHours: number;
  dailyOvertimeHours: number;
  weeklyOvertimeHours: number;
  manualOvertimeHours: number;
  appliedOvertimeRule: 'daily' | 'weekly' | 'none';
  earnings: number;
}

/**
 * Calculates overtime breakdown for a collection of shifts within a work week:
 * - Daily overtime after 8.0 hours per day
 * - Weekly overtime after 44.0 hours per week
 * - Applies whichever total is greater without double-counting hours.
 * - Excludes manually flagged overtime shifts from auto-threshold calculations to avoid double-counting.
 */
export function calculateWorkWeekOvertime(
  entries: TimesheetEntry[],
  defaultHourlyRate: number = 45
): OvertimeCalculationBreakdown {
  let manualOvertimeHours = 0;
  let manualEarnings = 0;
  
  interface AutoShiftMeta {
    entry: TimesheetEntry;
    hours: number;
    rate: number;
    dailyReg: number;
    dailyOT: number;
  }
  const autoList: AutoShiftMeta[] = [];

  for (const entry of entries) {
    const rate = entry.hourlyRate || defaultHourlyRate;
    const hours = Math.max(0, typeof entry.totalHours === 'number'
      ? entry.totalHours
      : calculateHoursAndEarnings(entry.startTime, entry.endTime, entry.breakMinutes).totalHours);

    // Identify manually flagged overtime shifts (explicit isOvertime on raw entry or split overtime portion with regularHours === 0)
    const isManualOT = (entry.regularHours === 0 && (entry.overtimeHours || 0) > 0) || (!!entry.isOvertime && !(typeof entry.regularHours === 'number' && entry.regularHours > 0));

    if (isManualOT) {
      // Excluded from auto-threshold calculations to avoid double counting
      manualOvertimeHours += hours;
      manualEarnings += hours * rate * 1.5;
    } else {
      autoList.push({
        entry,
        hours,
        rate,
        dailyReg: 0,
        dailyOT: 0,
      });
    }
  }

  // 1. Calculate Daily Overtime (> 8h/day) for non-manual shifts
  const autoByDate: Record<string, AutoShiftMeta[]> = {};
  for (const item of autoList) {
    if (!autoByDate[item.entry.date]) {
      autoByDate[item.entry.date] = [];
    }
    autoByDate[item.entry.date].push(item);
  }

  let totalDailyOT = 0;
  let totalAutoHours = 0;

  for (const date in autoByDate) {
    const dayItems = autoByDate[date];
    dayItems.sort((a, b) => a.entry.startTime.localeCompare(b.entry.startTime));
    let runningDayHours = 0;
    for (const item of dayItems) {
      totalAutoHours += item.hours;
      const availableDailyReg = Math.max(0, 8.0 - runningDayHours);
      const reg = Math.min(item.hours, availableDailyReg);
      const ot = Math.max(0, item.hours - reg);
      item.dailyReg = reg;
      item.dailyOT = ot;
      runningDayHours += item.hours;
      totalDailyOT += ot;
    }
  }

  // 2. Calculate Weekly Overtime (> 44h/week) for non-manual shifts
  const totalWeeklyOT = Math.max(0, totalAutoHours - 44.0);

  // 3. Apply whichever total is greater without double-counting hours
  let autoOvertimeHours = 0;
  let autoRegularHours = 0;
  let appliedRule: 'daily' | 'weekly' | 'none' = 'none';

  if (totalWeeklyOT > totalDailyOT) {
    appliedRule = 'weekly';
    autoOvertimeHours = totalWeeklyOT;
    autoRegularHours = Math.max(0, totalAutoHours - totalWeeklyOT);
  } else if (totalDailyOT > 0) {
    appliedRule = 'daily';
    autoOvertimeHours = totalDailyOT;
    autoRegularHours = Math.max(0, totalAutoHours - totalDailyOT);
  } else {
    appliedRule = 'none';
    autoOvertimeHours = 0;
    autoRegularHours = totalAutoHours;
  }

  let autoEarnings = 0;
  if (appliedRule === 'weekly') {
    autoList.sort((a, b) => {
      if (a.entry.date !== b.entry.date) return a.entry.date.localeCompare(b.entry.date);
      return a.entry.startTime.localeCompare(b.entry.startTime);
    });
    let runningWeeklyReg = 0;
    for (const item of autoList) {
      const allowedReg = Math.max(0, 44.0 - runningWeeklyReg);
      const reg = Math.min(item.dailyReg, allowedReg);
      const ot = Math.max(0, item.hours - reg);
      runningWeeklyReg += reg;
      autoEarnings += (reg * item.rate) + (ot * item.rate * 1.5);
    }
  } else {
    for (const item of autoList) {
      autoEarnings += (item.dailyReg * item.rate) + (item.dailyOT * item.rate * 1.5);
    }
  }

  return {
    totalHours: Number((autoRegularHours + autoOvertimeHours + manualOvertimeHours).toFixed(2)),
    regularHours: Number(autoRegularHours.toFixed(2)),
    overtimeHours: Number((autoOvertimeHours + manualOvertimeHours).toFixed(2)),
    dailyOvertimeHours: Number(totalDailyOT.toFixed(2)),
    weeklyOvertimeHours: Number(totalWeeklyOT.toFixed(2)),
    manualOvertimeHours: Number(manualOvertimeHours.toFixed(2)),
    appliedOvertimeRule: appliedRule,
    earnings: Number((autoEarnings + manualEarnings).toFixed(2)),
  };
}

/**
 * Enriches a list of timesheet entries with daily and weekly overtime calculations:
 * - Daily overtime: hours > 8.0 per day
 * - Weekly overtime: hours > 44.0 per work week (Monday to Sunday)
 * - Applies whichever total is greater without double-counting hours.
 * - Manually flagged overtime shifts are excluded from auto-threshold calculations.
 */
export function enrichEntriesWithOvertime(entries: TimesheetEntry[], usersList?: UserAccount[]): EnrichedTimesheetEntry[] {
  if (!entries || entries.length === 0) return [];
  const users = usersList || (typeof localStorage !== 'undefined' ? getAllUsers() : []);
  
  // 1. Group entries by user and by work week (Monday to Sunday)
  const userWeekGroups: Record<string, TimesheetEntry[]> = {};
  for (const entry of entries) {
    const user = entry.username || 'guest';
    const weekStart = getWorkWeekStart(entry.date);
    const key = `${user}__${weekStart}`;
    if (!userWeekGroups[key]) {
      userWeekGroups[key] = [];
    }
    userWeekGroups[key].push(entry);
  }

  const enrichedResult: EnrichedTimesheetEntry[] = [];

  // 2. Process each (user, work week) group
  for (const key in userWeekGroups) {
    const weekEntries = userWeekGroups[key];
    const username = key.split('__')[0];
    const defaultRate = users.find(u => u.username === username)?.hourlyRate || 45;

    // Separate manual overtime shifts from auto shifts
    const manualList: EnrichedTimesheetEntry[] = [];
    interface AutoShiftMeta {
      entry: TimesheetEntry;
      hours: number;
      rate: number;
      dailyReg: number;
      dailyOT: number;
    }
    const autoList: AutoShiftMeta[] = [];

    for (const entry of weekEntries) {
      const rate = entry.hourlyRate || defaultRate;
      const hours = Math.max(0, typeof entry.totalHours === 'number'
        ? entry.totalHours
        : calculateHoursAndEarnings(entry.startTime, entry.endTime, entry.breakMinutes).totalHours);

      const isManualOT = (entry.regularHours === 0 && (entry.overtimeHours || 0) > 0) || (!!entry.isOvertime && !(typeof entry.regularHours === 'number' && entry.regularHours > 0));

      if (isManualOT) {
        // Manually flagged overtime shift:
        // Excluded from auto-threshold calculations to avoid double-counting.
        const earnings = Number((hours * rate * 1.5).toFixed(2));
        manualList.push({
          ...entry,
          totalHours: hours,
          regularHours: 0,
          overtimeHours: hours,
          earnings,
          isOvertime: true,
        });
      } else {
        autoList.push({
          entry,
          hours,
          rate,
          dailyReg: 0,
          dailyOT: 0,
        });
      }
    }

    // Step A: Calculate Daily Overtime (> 8h / day) on auto shifts
    // Group auto shifts by date
    const autoByDate: Record<string, AutoShiftMeta[]> = {};
    for (const item of autoList) {
      if (!autoByDate[item.entry.date]) {
        autoByDate[item.entry.date] = [];
      }
      autoByDate[item.entry.date].push(item);
    }

    let totalDailyOT = 0;
    let totalAutoHours = 0;

    for (const date in autoByDate) {
      const dayItems = autoByDate[date];
      dayItems.sort((a, b) => a.entry.startTime.localeCompare(b.entry.startTime));
      let runningDayHours = 0;
      for (const item of dayItems) {
        totalAutoHours += item.hours;
        const availableDailyReg = Math.max(0, 8.0 - runningDayHours);
        const reg = Math.min(item.hours, availableDailyReg);
        const ot = Math.max(0, item.hours - reg);
        item.dailyReg = reg;
        item.dailyOT = ot;
        runningDayHours += item.hours;
        totalDailyOT += ot;
      }
    }

    // Step B: Calculate Weekly Overtime (> 44h / week) on auto shifts
    const totalWeeklyOT = Math.max(0, totalAutoHours - 44.0);

    // Step C: Apply whichever total is greater without double counting
    if (totalWeeklyOT > totalDailyOT) {
      // Weekly overtime is greater than daily overtime!
      // Total regular hours for the auto shifts are capped at 44.
      // Sort auto shifts chronologically across the week
      autoList.sort((a, b) => {
        if (a.entry.date !== b.entry.date) {
          return a.entry.date.localeCompare(b.entry.date);
        }
        return a.entry.startTime.localeCompare(b.entry.startTime);
      });

      let runningWeeklyReg = 0;
      for (const item of autoList) {
        const remainingWeeklyCap = Math.max(0, 44.0 - runningWeeklyReg);
        const finalReg = Math.min(item.dailyReg, remainingWeeklyCap);
        const finalOT = item.hours - finalReg;
        runningWeeklyReg += finalReg;

        const regH = Number(finalReg.toFixed(2));
        const otH = Number(finalOT.toFixed(2));
        const earnings = Number(((regH * item.rate) + (otH * item.rate * 1.5)).toFixed(2));

        enrichedResult.push({
          ...item.entry,
          totalHours: item.hours,
          regularHours: regH,
          overtimeHours: otH,
          earnings,
          isOvertime: otH > 0,
        });
      }
    } else {
      // Daily overtime is greater than or equal to weekly overtime!
      // Keep the daily allocation
      for (const item of autoList) {
        const regH = Number(item.dailyReg.toFixed(2));
        const otH = Number(item.dailyOT.toFixed(2));
        const earnings = Number(((regH * item.rate) + (otH * item.rate * 1.5)).toFixed(2));

        enrichedResult.push({
          ...item.entry,
          totalHours: item.hours,
          regularHours: regH,
          overtimeHours: otH,
          earnings,
          isOvertime: otH > 0,
        });
      }
    }

    // Add all manual entries
    for (const item of manualList) {
      enrichedResult.push(item);
    }
  }

  // Maintain chronological descending order (newest date and latest startTime first)
  return enrichedResult.sort((a, b) => {
    if (a.date !== b.date) {
      return b.date.localeCompare(a.date);
    }
    return b.startTime.localeCompare(a.startTime);
  });
}

/**
 * Returns enriched entries preserving existing regularHours/overtimeHours breakdown
 * when already calculated (e.g., full-week pay period enrichment), or computes them
 * via enrichEntriesWithOvertime if any entry lacks the breakdown.
 */
export function ensureEntriesWithOvertime(entries: TimesheetEntry[], usersList?: UserAccount[]): EnrichedTimesheetEntry[] {
  if (!entries || entries.length === 0) return [];
  const allPrecomputed = entries.every(
    e => typeof (e as EnrichedTimesheetEntry).regularHours === 'number' &&
      typeof (e as EnrichedTimesheetEntry).overtimeHours === 'number'
  );
  if (allPrecomputed) {
    return entries.map(e => {
      const reg = Number((e as EnrichedTimesheetEntry).regularHours) || 0;
      const ot = Number((e as EnrichedTimesheetEntry).overtimeHours) || 0;
      const tot = typeof e.totalHours === 'number' ? e.totalHours : Number((reg + ot).toFixed(2));
      return {
        ...e,
        totalHours: tot,
        regularHours: reg,
        overtimeHours: ot,
        earnings: typeof e.earnings === 'number' ? e.earnings : 0,
      };
    });
  }
  return enrichEntriesWithOvertime(entries, usersList);
}


export interface SplitShiftResult {
  regularPayload: Omit<TimesheetEntry, 'id' | 'totalHours' | 'earnings' | 'isSynced'> & {
    regularHours: number;
    overtimeHours: number;
    isOvertime: boolean;
  };
  overtimePayload: Omit<TimesheetEntry, 'id' | 'totalHours' | 'earnings' | 'isSynced'> & {
    regularHours: number;
    overtimeHours: number;
    isOvertime: boolean;
  };
  splitTime: string;
  regularHours: number;
  overtimeHours: number;
  totalHours: number;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

export function splitShiftIntoRegularAndOvertime(params: {
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes?: number;
  project?: string;
  locationName?: string;
  notes?: string;
  hourlyRate?: number;
  regularThreshold?: number; // default 8.0 hours
  isOutOfTown?: boolean;
  flhaImageUrl?: string;
  flhaTimestamp?: string;
  flhaLocation?: string;
}): SplitShiftResult | null {
  const {
    date,
    startTime,
    endTime,
    breakMinutes = 0,
    project = 'General Work',
    locationName = 'Job Site',
    notes = '',
    hourlyRate,
    regularThreshold = 8.0,
    isOutOfTown = false,
    flhaImageUrl,
    flhaTimestamp,
    flhaLocation
  } = params;

  if (!startTime || !endTime) return null;

  const startMins = parseTimeToMinutes(startTime);
  let endMins = parseTimeToMinutes(endTime);
  if (endMins < startMins) {
    endMins += 1440; // overnight midnight rollover support
  }

  const grossMinutes = Math.max(0, endMins - startMins);
  const rawBreak = Math.max(0, breakMinutes || 0);
  const effectiveBreakMinutes = grossMinutes < 300 
    ? 0 
    : Math.max(0, Math.min(grossMinutes, rawBreak));
  const grossHalfHours = Math.ceil(grossMinutes / 30);
  const grossHours = grossHalfHours * 0.5;
  const breakHours = effectiveBreakMinutes / 60;
  const netHours = Math.max(0, Number(Math.max(0, grossHours - breakHours).toFixed(2)));

  const regularHours = Number(Math.min(regularThreshold, netHours).toFixed(2));
  const overtimeHours = Number(Math.max(0, netHours - regularHours).toFixed(2));

  // Determine split transition point in time
  // Regular shift takes regularHours and the break
  const regularGrossMinutes = (regularHours * 60) + effectiveBreakMinutes;
  const splitMins = startMins + Math.round(regularGrossMinutes);
  const splitTime = formatMinutesToHHMM(splitMins);

  const cleanNotes = notes ? notes.trim() : '';

  const regularPayload = {
    date,
    startTime,
    endTime: splitTime,
    breakMinutes: effectiveBreakMinutes,
    project,
    locationName,
    notes: cleanNotes ? `${cleanNotes} [Regular Shift: ${regularHours}h]` : `Regular shift (${regularHours} hrs)`,
    hourlyRate,
    regularHours,
    overtimeHours: 0,
    isOvertime: false,
    ...(isOutOfTown ? { isOutOfTown: true } : {}),
    flhaImageUrl,
    flhaTimestamp,
    flhaLocation: flhaLocation || locationName,
  };

  const overtimePayload = {
    date,
    startTime: splitTime,
    endTime,
    breakMinutes: 0,
    project,
    locationName,
    notes: cleanNotes ? `${cleanNotes} [Overtime Shift: ${overtimeHours}h @ 1.5x]` : `Overtime shift (${overtimeHours} hrs @ 1.5x)`,
    hourlyRate,
    regularHours: 0,
    overtimeHours,
    isOvertime: true,
    ...(isOutOfTown ? { isOutOfTown: true } : {}),
    flhaImageUrl,
    flhaTimestamp,
    flhaLocation: flhaLocation || locationName,
  };

  return {
    regularPayload,
    overtimePayload,
    splitTime,
    regularHours,
    overtimeHours,
    totalHours: netHours
  };
}

export function splitExistingTimesheetEntry(entryId: string, regularThreshold: number = 8.0): { success: boolean; regularEntry?: TimesheetEntry; overtimeEntry?: TimesheetEntry; message?: string } {
  const entries = getTimesheets();
  const existing = entries.find(e => e.id === entryId);
  if (!existing) {
    return { success: false, message: 'Timesheet entry not found.' };
  }

  const splitResult = splitShiftIntoRegularAndOvertime({
    date: existing.date,
    startTime: existing.startTime,
    endTime: existing.endTime,
    breakMinutes: existing.breakMinutes,
    project: existing.project,
    locationName: existing.locationName,
    notes: existing.notes,
    hourlyRate: existing.hourlyRate,
    regularThreshold,
    isOutOfTown: !!existing.isOutOfTown,
    flhaImageUrl: existing.flhaImageUrl,
    flhaTimestamp: existing.flhaTimestamp,
    flhaLocation: existing.flhaLocation
  });

  if (!splitResult || splitResult.overtimeHours <= 0) {
    return { success: false, message: `This shift is ${existing.totalHours} hrs and does not exceed ${regularThreshold} regular hours to split.` };
  }

  // Update existing entry to be the regular portion
  updateTimesheetEntry({
    ...existing,
    endTime: splitResult.splitTime,
    breakMinutes: splitResult.regularPayload.breakMinutes,
    notes: splitResult.regularPayload.notes,
    isOvertime: false,
    regularHours: splitResult.regularHours,
    overtimeHours: 0,
  });

  // Create new entry for the overtime portion
  const overtimeEntry = addTimesheetEntry(splitResult.overtimePayload);

  addAuditRecord(
    'EDIT',
    'timesheet',
    existing.id,
    `Split day into 2 shifts: ${splitResult.regularHours} hrs regular (${existing.startTime}–${splitResult.splitTime}) + ${splitResult.overtimeHours} hrs overtime (${splitResult.splitTime}–${existing.endTime})`
  );

  window.dispatchEvent(new Event('storage-sync'));
  return {
    success: true,
    overtimeEntry,
    message: `Split into ${splitResult.regularHours} hrs regular and ${splitResult.overtimeHours} hrs overtime.`
  };
}

export function acknowledgeFutureShift(id: string): boolean {
  const shifts = getFutureShifts();
  const index = shifts.findIndex(s => s.id === id);
  if (index === -1) return false;
  
  shifts[index].acknowledged = true;
  safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(shifts));
  syncFutureShiftToFirestore(shifts[index]);
  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export interface TimeOffRequest {
  id: string;
  username: string;
  fullName: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: 'pending' | 'approved' | 'denied';
  createdAt: string;
  acknowledgedByRequester: boolean;
  managerNotes?: string;
  respondedAt?: string;
}

const KEY_TIME_OFF_REQUESTS = 'timesheets_tracker_time_off_requests';

export function getTimeOffRequests(): TimeOffRequest[] {
  const raw = localStorage.getItem(KEY_TIME_OFF_REQUESTS);
  return raw ? JSON.parse(raw) : [];
}

export function addTimeOffRequest(startDate: string, endDate: string, reason: string): TimeOffRequest | null {
  const currentUserObj = getCurrentUser();
  if (!currentUserObj) return null;

  const requests = getTimeOffRequests();
  const newRequest: TimeOffRequest = {
    id: 'tr_' + Math.random().toString(36).substr(2, 9),
    username: currentUserObj.username,
    fullName: currentUserObj.fullName,
    startDate,
    endDate,
    reason,
    status: 'pending',
    createdAt: new Date().toISOString(),
    acknowledgedByRequester: false
  };

  requests.push(newRequest);
  safeSetItem(KEY_TIME_OFF_REQUESTS, JSON.stringify(requests));
  syncTimeOffRequestToFirestore(newRequest);
  return newRequest;
}

export function respondToTimeOffRequest(id: string, status: 'approved' | 'denied', managerNotes?: string): boolean {
  const requests = getTimeOffRequests();
  const idx = requests.findIndex(r => r.id === id);
  if (idx === -1) return false;

  requests[idx].status = status;
  requests[idx].managerNotes = managerNotes;
  requests[idx].respondedAt = new Date().toISOString();
  requests[idx].acknowledgedByRequester = false; // reset so requester gets notified

  safeSetItem(KEY_TIME_OFF_REQUESTS, JSON.stringify(requests));
  syncTimeOffRequestToFirestore(requests[idx]);
  return true;
}

export function acknowledgeTimeOffResponse(id: string): boolean {
  const requests = getTimeOffRequests();
  const idx = requests.findIndex(r => r.id === id);
  if (idx === -1) return false;

  requests[idx].acknowledgedByRequester = true;
  safeSetItem(KEY_TIME_OFF_REQUESTS, JSON.stringify(requests));
  syncTimeOffRequestToFirestore(requests[idx]);
  return true;
}

export function deleteTimeOffRequest(id: string): boolean {
  const requests = getTimeOffRequests();
  const filtered = requests.filter(r => r.id !== id);
  if (requests.length === filtered.length) return false;

  safeSetItem(KEY_TIME_OFF_REQUESTS, JSON.stringify(filtered));
  
  // Async Firestore deletion
  try {
    deleteDoc(doc(db, 'timeOffRequests', id)).catch(err => {
      console.error('Firestore deleteTimeOffRequest error:', err);
    });
  } catch (err) {
    console.error('deleteDoc call error:', err);
  }

  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export function getFutureShifts(): FutureShift[] {
  const raw = localStorage.getItem(KEY_FUTURE_SHIFTS);
  return raw ? JSON.parse(raw) : [];
}

export function addFutureShift(username: string, date: string, startTime: string, endTime: string, project: string, notes?: string, location?: string): FutureShift | null {
  const users = getAllUsers();
  const foundUser = users.find(u => u.username === username);
  const fullName = foundUser ? foundUser.fullName : username;

  const shifts = getFutureShifts();
  const newShift: FutureShift = {
    id: 'fs_' + Math.random().toString(36).substr(2, 9),
    username,
    fullName,
    date,
    startTime,
    endTime,
    project,
    location: location || 'General Site',
    notes: notes || '',
    createdAt: new Date().toISOString()
  };

  shifts.push(newShift);
  safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(shifts));
  syncFutureShiftToFirestore(newShift);
  
  window.dispatchEvent(new Event('storage-sync'));
  return newShift;
}

export function updateFutureShift(updatedShift: FutureShift): boolean {
  const shifts = getFutureShifts();
  const index = shifts.findIndex(s => s.id === updatedShift.id);
  if (index === -1) return false;

  shifts[index] = { ...shifts[index], ...updatedShift };
  safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(shifts));
  syncFutureShiftToFirestore(shifts[index]);

  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export function deleteFutureShift(id: string): boolean {
  const shifts = getFutureShifts();
  const filtered = shifts.filter(s => s.id !== id);
  if (shifts.length === filtered.length) return false;
  
  safeSetItem(KEY_FUTURE_SHIFTS, JSON.stringify(filtered));
  deleteFutureShiftFromFirestore(id);
  
  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

// Pay Period Report Comments & Carry Over Hours helpers (per user & pay period)
export interface PayPeriodReportMeta {
  comments: string;
  carryOverHours: string;
}

const KEY_PAY_PERIOD_REPORT_META = 'timesheets_tracker_pay_period_report_meta';

export function getPayPeriodReportMeta(
  username: string,
  startDate: string,
  endDate: string
): PayPeriodReportMeta {
  try {
    const raw = localStorage.getItem(KEY_PAY_PERIOD_REPORT_META);
    if (!raw) return { comments: '', carryOverHours: '' };
    const all = JSON.parse(raw) as Record<string, PayPeriodReportMeta>;
    const key = `${username}_${startDate}_${endDate}`;
    return all[key] || { comments: '', carryOverHours: '' };
  } catch {
    return { comments: '', carryOverHours: '' };
  }
}

export function savePayPeriodReportMeta(
  username: string,
  startDate: string,
  endDate: string,
  meta: PayPeriodReportMeta
): void {
  try {
    const raw = localStorage.getItem(KEY_PAY_PERIOD_REPORT_META);
    const all: Record<string, PayPeriodReportMeta> = raw ? JSON.parse(raw) : {};
    const key = `${username}_${startDate}_${endDate}`;
    const trimmedComments = meta.comments;
    const trimmedCarryOver = meta.carryOverHours;
    if (!trimmedComments.trim() && !trimmedCarryOver.trim()) {
      delete all[key];
    } else {
      all[key] = {
        comments: trimmedComments,
        carryOverHours: trimmedCarryOver
      };
    }
    safeSetItem(KEY_PAY_PERIOD_REPORT_META, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
}

// Submitted Timesheets API helpers
export function getSubmittedTimesheets(): SubmittedTimesheet[] {
  const raw = localStorage.getItem(KEY_SUBMITTED_TIMESHEETS);
  return raw ? JSON.parse(raw) : [];
}

export function addSubmittedTimesheet(
  startDate: string,
  endDate: string,
  totalHours: number,
  regularHours: number,
  overtimeHours: number,
  entries: TimesheetEntry[],
  comments?: string,
  carryOverHours?: number
): SubmittedTimesheet | null {
  const username = localStorage.getItem(KEY_CURRENT_USER);
  if (!username) return null;
  
  const users = getAllUsers();
  const foundUser = users.find(u => u.username === username);
  const fullName = foundUser ? foundUser.fullName : username;

  const trimmedComments = comments?.trim();
  const validCarryOver =
    typeof carryOverHours === 'number' && !Number.isNaN(carryOverHours)
      ? Number(carryOverHours.toFixed(2))
      : undefined;

  const sortedEntries = [...entries].sort(compareTimesheetEntriesEarlierFirst);
  const submissions = getSubmittedTimesheets();
  const newSubmission: SubmittedTimesheet = {
    id: `sub_${username}_${startDate}_${endDate}`,
    username,
    fullName,
    startDate,
    endDate,
    totalHours,
    regularHours,
    overtimeHours,
    submittedAt: new Date().toISOString(),
    status: 'submitted',
    entries: sortedEntries,
    ...(trimmedComments ? { comments: trimmedComments } : {}),
    ...(validCarryOver !== undefined ? { carryOverHours: validCarryOver } : {})
  };

  const filtered = submissions.filter(s => s.id !== newSubmission.id);
  filtered.push(newSubmission);
  
  safeSetItem(KEY_SUBMITTED_TIMESHEETS, JSON.stringify(filtered));
  syncSubmittedTimesheetToFirestore(newSubmission);

  addAuditRecord(
    'SUBMIT',
    'submitted_timesheet',
    newSubmission.id,
    `Submitted timesheet for pay period ${startDate} to ${endDate} (${totalHours} hrs, Reg: ${regularHours}, OT: ${overtimeHours})`,
    'User submission'
  );
  
  window.dispatchEvent(new Event('storage-sync'));
  return newSubmission;
}

export function updateSubmittedTimesheetReportMeta(
  id: string,
  comments: string,
  carryOverHours?: number
): SubmittedTimesheet | null {
  const submissions = getSubmittedTimesheets();
  const index = submissions.findIndex(s => s.id === id);
  if (index === -1) return null;

  const updated: SubmittedTimesheet = { ...submissions[index] };
  const trimmedComments = comments.trim();
  if (trimmedComments) {
    updated.comments = trimmedComments;
  } else {
    delete updated.comments;
  }

  if (typeof carryOverHours === 'number' && !Number.isNaN(carryOverHours)) {
    updated.carryOverHours = Number(carryOverHours.toFixed(2));
  } else {
    delete updated.carryOverHours;
  }

  submissions[index] = updated;
  safeSetItem(KEY_SUBMITTED_TIMESHEETS, JSON.stringify(submissions));
  syncSubmittedTimesheetToFirestore(updated);
  window.dispatchEvent(new Event('storage-sync'));
  return updated;
}

export function respondToSubmittedTimesheet(id: string, status: 'approved' | 'rejected'): boolean {
  const submissions = getSubmittedTimesheets();
  const index = submissions.findIndex(s => s.id === id);
  if (index === -1) return false;
  
  submissions[index].status = status;
  safeSetItem(KEY_SUBMITTED_TIMESHEETS, JSON.stringify(submissions));
  syncSubmittedTimesheetToFirestore(submissions[index]);

  addAuditRecord(
    status === 'approved' ? 'APPROVE' : 'REJECT',
    'submitted_timesheet',
    id,
    `Manager ${status.toUpperCase()} timesheet submission [${id}] for user ${submissions[index].username} (${submissions[index].startDate} to ${submissions[index].endDate})`,
    `Status updated to ${status}`
  );
  
  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export function deleteSubmittedTimesheet(id: string): boolean {
  const submissions = getSubmittedTimesheets();
  const filtered = submissions.filter(s => s.id !== id);
  if (submissions.length === filtered.length) return false;
  
  safeSetItem(KEY_SUBMITTED_TIMESHEETS, JSON.stringify(filtered));
  deleteSubmittedTimesheetFromFirestore(id);
  
  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export function getWorkDispatches(): WorkDispatch[] {
  const raw = localStorage.getItem(KEY_WORK_DISPATCHES);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as WorkDispatch[];
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (err) {
    return [];
  }
}

export async function syncWorkDispatchToFirestore(dispatch: WorkDispatch) {
  try {
    await safeSetDoc(doc(db, 'workDispatches', dispatch.id), dispatch);
  } catch (err) {
    console.error('Firestore syncWorkDispatchToFirestore error:', err);
    handleFirestoreError(err, OperationType.WRITE, `workDispatches/${dispatch.id}`);
  }
}

export function addWorkDispatch(title: string, shiftDetails: string, description: string, rateBonus?: string): WorkDispatch | null {
  const username = localStorage.getItem(KEY_CURRENT_USER);
  if (!username) return null;
  
  const users = getAllUsers();
  const foundUser = users.find(u => u.username === username);
  const fullName = foundUser ? foundUser.fullName : username;

  const dispatches = getWorkDispatches();
  const newDispatch: WorkDispatch = {
    id: `disp-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    managerUsername: username,
    managerName: fullName,
    title: title.trim(),
    shiftDetails: shiftDetails.trim(),
    description: description.trim(),
    rateBonus: rateBonus?.trim() || undefined,
    createdAt: new Date().toISOString(),
    replies: [],
    isClosed: false
  };

  dispatches.unshift(newDispatch);
  safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(dispatches));
  syncWorkDispatchToFirestore(newDispatch);
  
  window.dispatchEvent(new Event('storage-sync'));
  return newDispatch;
}

export function addDispatchReply(dispatchId: string, message: string, isAvailableToWork: boolean): boolean {
  const username = localStorage.getItem(KEY_CURRENT_USER);
  if (!username) return false;
  
  const users = getAllUsers();
  const foundUser = users.find(u => u.username === username);
  const fullName = foundUser ? foundUser.fullName : username;

  const dispatches = getWorkDispatches();
  const index = dispatches.findIndex(d => d.id === dispatchId);
  if (index === -1) return false;

  const newReply: DispatchReply = {
    id: `rep-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
    username,
    fullName,
    avatarUrl: foundUser?.avatarUrl,
    message: message.trim(),
    timestamp: new Date().toISOString(),
    isAvailableToWork
  };

  dispatches[index].replies.push(newReply);
  safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(dispatches));
  syncWorkDispatchToFirestore(dispatches[index]);

  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export function toggleCloseWorkDispatch(dispatchId: string): boolean {
  const dispatches = getWorkDispatches();
  const index = dispatches.findIndex(d => d.id === dispatchId);
  if (index === -1) return false;

  dispatches[index].isClosed = !dispatches[index].isClosed;
  safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(dispatches));
  syncWorkDispatchToFirestore(dispatches[index]);

  window.dispatchEvent(new Event('storage-sync'));
  return true;
}

export function deleteWorkDispatch(dispatchId: string): boolean {
  const dispatches = getWorkDispatches();
  const filtered = dispatches.filter(d => d.id !== dispatchId);
  if (dispatches.length === filtered.length) return false;

  safeSetItem(KEY_WORK_DISPATCHES, JSON.stringify(filtered));
  try {
    deleteDoc(doc(db, 'workDispatches', dispatchId));
  } catch (err) {
    console.error('Firestore deleteWorkDispatch error:', err);
  }

  window.dispatchEvent(new Event('storage-sync'));
  return true;
}



