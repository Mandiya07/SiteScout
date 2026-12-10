import type { PendingSyncItem, SyncEntityType } from "../types";
export type { PendingSyncItem, SyncEntityType };

export const PENDING_SYNC_BASE_KEY = "sitescout_pending_sync_v1";

export const LEGACY_UNSCOPED_EXACT_KEYS = [
  "sitescout_user_businesses",
  "sitescout_deleted_leads_v1",
  "sitescout_deleted_sites_v1",
  "sitescout_search_cache_v1",
  "sitescout_user_sites",
  "sitescout_search_history_v1",
  "sitescout_custom_sequences",
  "sitescout_preview_user",
  "sitescout_outreach_dispatches",
] as const;

export const LEGACY_UNSCOPED_PREFIXES = [
  "site_",
  "sitescout_activities_",
  "sitescout_notes_",
  "sitescout_followups_",
  "sitescout_leads_",
  "sitescout_audit_",
  "sitescout_tasks_",
  "sitescout_enrollments_",
  "sitescout_qual_audit_",
] as const;

export interface PersistenceRemoteAdapter {
  saveBusiness?: (uid: string, business: any) => Promise<void>;
  loadBusinesses?: (uid: string) => Promise<any[]>;
  deleteBusiness?: (uid: string, businessId: string) => Promise<void>;
  saveSite?: (uid: string, site: any, options?: { forceOverwrite?: boolean }) => Promise<{ version?: number; updatedAt?: string } | void>;
  loadSite?: (uid: string, siteId: string) => Promise<any | null>;
  loadSites?: (uid: string) => Promise<any[]>;
  deleteSite?: (uid: string, siteId: string) => Promise<void>;
  saveProposal?: (uid: string, proposal: any) => Promise<void>;
  savePreferences?: (uid: string, prefs: any) => Promise<void>;
  loadPreferences?: (uid: string) => Promise<any | null>;
  saveCrmRecord?: (uid: string, collectionName: string, docId: string, data: any) => Promise<void>;
  loadCrmCollection?: (uid: string, collectionName: string) => Promise<any[]>;
  deleteCrmRecord?: (uid: string, collectionName: string, docId: string) => Promise<void>;
  saveBackup?: (uid: string, backup: any) => Promise<void>;
  loadBackups?: (uid: string) => Promise<any[]>;
}

let activeSessionUid: string | null = null;
let sessionLifecycleStarted = false;
let sessionGeneration = 0;
let remoteAdapter: PersistenceRemoteAdapter | null = null;

const sessionClearHandlers: Array<(prevUid: string | null, nextUid: string | null) => void> = [];
const pendingSyncListeners: Array<(uid: string | null, items: PendingSyncItem[]) => void> = [];
const syncExecutors = new Map<SyncEntityType, (item: PendingSyncItem) => Promise<{ success: boolean; error?: string }>>();
const inFlightFlushByUid = new Map<string, Promise<{ attempted: number; succeeded: number; failed: number; remaining: number }>>();

// Node / non-DOM scoped fallback storage for tests and SSR environments
const nodeMemoryStorage = new Map<string, string>();

function normalizeUid(uid?: string | null): string | null {
  if (typeof uid !== "string") return null;
  const trimmed = uid.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getStorageBackend(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, val: string) => void;
  removeItem: (key: string) => void;
  keys: () => string[];
} {
  if (typeof localStorage !== "undefined") {
    return {
      getItem: (k) => {
        try {
          return localStorage.getItem(k);
        } catch {
          return null;
        }
      },
      setItem: (k, v) => {
        try {
          localStorage.setItem(k, v);
        } catch {
          // ignore storage quota errors gracefully
        }
      },
      removeItem: (k) => {
        try {
          localStorage.removeItem(k);
        } catch {
          // ignore
        }
      },
      keys: () => {
        try {
          const out: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k) out.push(k);
          }
          return out;
        } catch {
          return [];
        }
      },
    };
  }

  return {
    getItem: (k) => nodeMemoryStorage.get(k) ?? null,
    setItem: (k, v) => {
      nodeMemoryStorage.set(k, v);
    },
    removeItem: (k) => {
      nodeMemoryStorage.delete(k);
    },
    keys: () => Array.from(nodeMemoryStorage.keys()),
  };
}

export function getActiveSessionUid(): string | null {
  return activeSessionUid;
}

export function hasSessionLifecycleStarted(): boolean {
  return sessionLifecycleStarted;
}

export function getSessionGeneration(): number {
  return sessionGeneration;
}

export function isSessionCurrent(expectedUid: string | null, expectedGeneration: number): boolean {
  return activeSessionUid === normalizeUid(expectedUid) && sessionGeneration === expectedGeneration;
}

export function registerSessionClearHandler(
  handler: (prevUid: string | null, nextUid: string | null) => void
): () => void {
  sessionClearHandlers.push(handler);
  return () => {
    const idx = sessionClearHandlers.indexOf(handler);
    if (idx >= 0) sessionClearHandlers.splice(idx, 1);
  };
}

export function scrubGlobalUnscopedKeys(): number {
  const storage = getStorageBackend();
  let removedCount = 0;

  for (const exactKey of LEGACY_UNSCOPED_EXACT_KEYS) {
    if (storage.getItem(exactKey) !== null) {
      storage.removeItem(exactKey);
      removedCount++;
    }
  }

  for (const key of storage.keys()) {
    if (key.includes("::uid::")) continue;
    if (LEGACY_UNSCOPED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      storage.removeItem(key);
      removedCount++;
    }
  }

  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem("sitescout_preview_user");
    } catch {
      // ignore
    }
  }

  return removedCount;
}

export function clearUidScopedStorage(uid: string): number {
  const norm = normalizeUid(uid);
  if (!norm) return 0;
  const marker = `::uid::${encodeURIComponent(norm)}`;
  const storage = getStorageBackend();
  let removed = 0;
  for (const key of storage.keys()) {
    if (key.includes(marker)) {
      storage.removeItem(key);
      removed++;
    }
  }
  return removed;
}

export function clearAllSessionAccountCaches(prevUid: string | null, nextUid: string | null = null): void {
  scrubGlobalUnscopedKeys();
  for (const handler of sessionClearHandlers) {
    try {
      handler(prevUid, nextUid);
    } catch (err) {
      console.warn("[persistenceSync] Clear handler error:", err);
    }
  }
  notifyPendingSyncListeners(nextUid);
}

export function setActiveSessionUid(uid: string | null): number {
  const normalized = normalizeUid(uid);
  const prevUid = activeSessionUid;
  const changed = !sessionLifecycleStarted || prevUid !== normalized;

  if (changed) {
    sessionGeneration += 1;
    activeSessionUid = normalized;
    sessionLifecycleStarted = true;
    clearAllSessionAccountCaches(prevUid, normalized);
  }

  return sessionGeneration;
}

export function resetPersistenceSyncForTests(): void {
  const prevUid = activeSessionUid;
  activeSessionUid = null;
  sessionLifecycleStarted = false;
  sessionGeneration = 0;
  remoteAdapter = null;
  inFlightFlushByUid.clear();
  nodeMemoryStorage.clear();
  clearAllSessionAccountCaches(prevUid, null);
}

export function setPersistenceRemoteAdapter(adapter: PersistenceRemoteAdapter | null): void {
  remoteAdapter = adapter;
}

export function getPersistenceRemoteAdapter(): PersistenceRemoteAdapter | null {
  return remoteAdapter;
}

export function getScopedStorageKey(baseKey: string, explicitUid?: string | null): string | null {
  const resolved = normalizeUid(explicitUid) ?? activeSessionUid;
  if (!resolved) return null;
  return `${baseKey}::uid::${encodeURIComponent(resolved)}`;
}

export function readScopedStorageJSON<T>(baseKey: string, explicitUid?: string | null): T | null {
  if (sessionLifecycleStarted && !activeSessionUid && !normalizeUid(explicitUid)) {
    return null;
  }
  const key = getScopedStorageKey(baseKey, explicitUid);
  if (!key) return null;
  const raw = getStorageBackend().getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeScopedStorageJSON(
  baseKey: string,
  value: unknown,
  explicitUid?: string | null
): boolean {
  if (sessionLifecycleStarted && !activeSessionUid && !normalizeUid(explicitUid)) {
    return false;
  }
  const key = getScopedStorageKey(baseKey, explicitUid);
  if (!key) return false;
  try {
    getStorageBackend().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeScopedStorageKey(baseKey: string, explicitUid?: string | null): void {
  const key = getScopedStorageKey(baseKey, explicitUid);
  if (!key) return;
  getStorageBackend().removeItem(key);
}

export function assertRecordOwnership(
  record: {
    userId?: string | null;
    ownerId?: string | null;
    clientPortalConfig?: { assignedClientUids?: string[] | null } | null;
  } | null | undefined,
  uid?: string | null,
  options?: { isAdmin?: boolean; allowAssignedClient?: boolean }
): boolean {
  const resolvedUid = normalizeUid(uid);
  if (!resolvedUid) return false;
  if (!record) return true;
  if (options?.isAdmin) return true;

  if (options?.allowAssignedClient) {
    const assigned = record.clientPortalConfig?.assignedClientUids;
    if (Array.isArray(assigned) && assigned.some((u) => normalizeUid(u) === resolvedUid)) {
      return true;
    }
  }

  const owner = normalizeUid(record.ownerId);
  const user = normalizeUid(record.userId);

  if (owner && owner !== resolvedUid) return false;
  if (user && user !== resolvedUid) return false;
  return true;
}

export function detectConcurrencyConflict(params: {
  localBaseVersion?: number;
  localBaseUpdatedAt?: string;
  remoteVersion?: number;
  remoteUpdatedAt?: string;
}): boolean {
  const { localBaseVersion, localBaseUpdatedAt, remoteVersion, remoteUpdatedAt } = params;
  if (
    typeof remoteVersion === "number" &&
    typeof localBaseVersion === "number" &&
    remoteVersion > localBaseVersion
  ) {
    return true;
  }
  if (
    typeof remoteVersion !== "number" &&
    remoteUpdatedAt &&
    localBaseUpdatedAt
  ) {
    const remoteMs = Date.parse(remoteUpdatedAt);
    const localMs = Date.parse(localBaseUpdatedAt);
    if (!Number.isNaN(remoteMs) && !Number.isNaN(localMs) && remoteMs > localMs) {
      return true;
    }
  }
  return false;
}

export function isOfflineError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  const msg = String((err as any)?.message || err || "").toLowerCase();
  const code = String((err as any)?.code || "").toLowerCase();
  return (
    code.includes("unavailable") ||
    msg.includes("offline") ||
    msg.includes("network") ||
    msg.includes("failed to fetch") ||
    msg.includes("client is offline")
  );
}

// =========================================================================
// PER-UID DURABLE PENDING SYNC QUEUE
// =========================================================================

export function subscribePendingSync(
  listener: (uid: string | null, items: PendingSyncItem[]) => void
): () => void {
  pendingSyncListeners.push(listener);
  return () => {
    const idx = pendingSyncListeners.indexOf(listener);
    if (idx >= 0) pendingSyncListeners.splice(idx, 1);
  };
}

function notifyPendingSyncListeners(uid: string | null): void {
  const items = uid ? getPendingSyncQueue(uid) : [];
  for (const listener of pendingSyncListeners) {
    try {
      listener(uid, items);
    } catch {
      // ignore UI listener errors
    }
  }
}

export function getPendingSyncQueue(explicitUid?: string | null): PendingSyncItem[] {
  const uid = normalizeUid(explicitUid) ?? activeSessionUid;
  if (!uid) return [];
  const items = readScopedStorageJSON<PendingSyncItem[]>(PENDING_SYNC_BASE_KEY, uid);
  return Array.isArray(items) ? items.filter((item) => item.ownerUid === uid) : [];
}

export function enqueuePendingSync(input: {
  entityType: SyncEntityType;
  entityId: string;
  ownerUid: string;
  operation: "upsert" | "delete";
  payload: any;
  lastError?: string;
  status?: "SYNC_PENDING" | "SYNC_FAILED";
}): PendingSyncItem | null {
  const uid = normalizeUid(input.ownerUid);
  if (!uid || !input.entityId) return null;

  const existing = getPendingSyncQueue(uid);
  const itemId = `${input.entityType}::${input.entityId}`;
  const now = new Date().toISOString();
  const prev = existing.find((item) => item.id === itemId);

  const nextItem: PendingSyncItem = {
    id: itemId,
    entityType: input.entityType,
    entityId: input.entityId,
    ownerUid: uid,
    operation: input.operation,
    payload: input.payload,
    createdAt: prev?.createdAt || now,
    updatedAt: now,
    attempts: prev ? prev.attempts : 0,
    lastError: input.lastError || prev?.lastError,
    status: input.status || "SYNC_PENDING",
  };

  const filtered = existing.filter((item) => item.id !== itemId);
  filtered.push(nextItem);
  writeScopedStorageJSON(PENDING_SYNC_BASE_KEY, filtered, uid);
  notifyPendingSyncListeners(uid);
  return nextItem;
}

export function markPendingSyncFailed(
  ownerUid: string,
  entityType: SyncEntityType,
  entityId: string,
  errorMsg: string
): PendingSyncItem | null {
  const uid = normalizeUid(ownerUid);
  if (!uid) return null;
  const existing = getPendingSyncQueue(uid);
  const itemId = `${entityType}::${entityId}`;
  let updatedItem: PendingSyncItem | null = null;

  const next = existing.map((item) => {
    if (item.id !== itemId) return item;
    updatedItem = {
      ...item,
      attempts: item.attempts + 1,
      lastError: errorMsg,
      status: "SYNC_FAILED",
      updatedAt: new Date().toISOString(),
    };
    return updatedItem;
  });

  if (updatedItem) {
    writeScopedStorageJSON(PENDING_SYNC_BASE_KEY, next, uid);
    notifyPendingSyncListeners(uid);
  }
  return updatedItem;
}

export function removePendingSyncItem(
  ownerUid: string,
  entityType: SyncEntityType,
  entityId: string
): void {
  const uid = normalizeUid(ownerUid);
  if (!uid) return;
  const existing = getPendingSyncQueue(uid);
  const itemId = `${entityType}::${entityId}`;
  const next = existing.filter((item) => item.id !== itemId);
  if (next.length !== existing.length) {
    writeScopedStorageJSON(PENDING_SYNC_BASE_KEY, next, uid);
    notifyPendingSyncListeners(uid);
  }
}

export function clearPendingSyncQueue(ownerUid: string): void {
  const uid = normalizeUid(ownerUid);
  if (!uid) return;
  removeScopedStorageKey(PENDING_SYNC_BASE_KEY, uid);
  notifyPendingSyncListeners(uid);
}

export function registerPendingSyncExecutor(
  entityType: SyncEntityType,
  executor: (item: PendingSyncItem) => Promise<{ success: boolean; error?: string }>
): void {
  syncExecutors.set(entityType, executor);
}

export async function flushPendingSyncQueue(
  explicitUid?: string | null,
  customExecutor?: (item: PendingSyncItem) => Promise<{ success: boolean; error?: string }>
): Promise<{ attempted: number; succeeded: number; failed: number; remaining: number }> {
  const uid = normalizeUid(explicitUid) ?? activeSessionUid;
  if (!uid) {
    return { attempted: 0, succeeded: 0, failed: 0, remaining: 0 };
  }

  const existingFlight = inFlightFlushByUid.get(uid);
  if (existingFlight) {
    return existingFlight;
  }

  const runPromise = (async () => {
    const queue = getPendingSyncQueue(uid);
    if (queue.length === 0) {
      return { attempted: 0, succeeded: 0, failed: 0, remaining: 0 };
    }

    let attempted = 0;
    let succeeded = 0;
    let failed = 0;

    for (const item of queue) {
      // Stop processing if account switched away mid-flush
      if (sessionLifecycleStarted && activeSessionUid !== uid) {
        break;
      }

      const executor = customExecutor || syncExecutors.get(item.entityType);
      if (!executor) {
        continue;
      }

      attempted += 1;
      try {
        const res = await executor(item);
        if (res.success) {
          removePendingSyncItem(uid, item.entityType, item.entityId);
          succeeded += 1;
        } else {
          markPendingSyncFailed(uid, item.entityType, item.entityId, res.error || "Sync failed");
          failed += 1;
        }
      } catch (err: any) {
        markPendingSyncFailed(uid, item.entityType, item.entityId, err?.message || "Sync exception");
        failed += 1;
      }
    }

    const remaining = getPendingSyncQueue(uid).length;
    return { attempted, succeeded, failed, remaining };
  })();

  inFlightFlushByUid.set(uid, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightFlushByUid.delete(uid);
  }
}
