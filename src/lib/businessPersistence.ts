import { doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs } from "firebase/firestore";
import { db, auth, handleFirestoreError, OperationType } from "./firebase";
import { Business, SaveState } from "../types";
import {
  resolveDeterministicBusinessId,
  mergeBusinessRecords,
  deduplicateAndIngestBusinesses,
  matchBusinessRecord,
  LeadTombstone,
  buildLeadTombstone,
  matchesLeadTombstone,
  filterOutDeletedLeads
} from "./businessIdentity";
import { isSimulatedBusinessRecord, classifyBusinessRecord } from "./businessTruth";
import {
  getActiveSessionUid,
  hasSessionLifecycleStarted,
  registerSessionClearHandler,
  readScopedStorageJSON,
  writeScopedStorageJSON,
  removeScopedStorageKey,
  assertRecordOwnership,
  enqueuePendingSync,
  removePendingSyncItem,
  registerPendingSyncExecutor,
  getPersistenceRemoteAdapter,
  isOfflineError
} from "./persistenceSync";

/**
 * MICRO-PHASE 9B + 20A-2: CANONICAL BUSINESS PERSISTENCE SERVICE
 *
 * Provides a single authoritative persistence layer for all Business and Prospect
 * operations across SiteScout AI with strict per-UID account isolation,
 * explicit remote confirmation tracking, concurrency protection, and durable sync queuing.
 */

export const BUSINESS_CACHE_KEY = "sitescout_user_businesses";
export const DELETED_LEADS_CACHE_KEY = "sitescout_deleted_leads_v1";
export const DELETED_SITES_CACHE_KEY = "sitescout_deleted_sites_v1";
export const OFFLINE_SEARCH_CACHE_KEY = "sitescout_search_cache_v1";

// Per-UID in-memory registries (strictly separated by user ID)
const memoryBusinessByUid = new Map<string, Map<string, Business>>();
const memoryDeletedTombstonesByUid = new Map<string, Map<string, LeadTombstone>>();
const memoryDeletedSiteIdsByUid = new Map<string, Set<string>>();

// Legacy unauthenticated node/unit-test store used ONLY when no session lifecycle is active and no userId is supplied
const legacyBusinessStore = new Map<string, Business>();
const legacyDeletedTombstones = new Map<string, LeadTombstone>();
const legacyDeletedSiteIds = new Set<string>();

function resolveBucketUid(explicitUserId?: string): string | null {
  if (typeof explicitUserId === "string" && explicitUserId.trim().length > 0) {
    return explicitUserId.trim();
  }
  const active = getActiveSessionUid();
  if (active) return active;
  if (hasSessionLifecycleStarted()) {
    // Signed-out session: must NEVER fall back to global/legacy cache
    return null;
  }
  const firebaseUid = auth?.currentUser?.uid;
  return typeof firebaseUid === "string" && firebaseUid.trim().length > 0 ? firebaseUid.trim() : null;
}

function getOrCreateUidMap<V>(outer: Map<string, Map<string, V>>, uid: string): Map<string, V> {
  let inner = outer.get(uid);
  if (!inner) {
    inner = new Map<string, V>();
    outer.set(uid, inner);
  }
  return inner;
}

function getOrCreateUidSet(outer: Map<string, Set<string>>, uid: string): Set<string> {
  let inner = outer.get(uid);
  if (!inner) {
    inner = new Set<string>();
    outer.set(uid, inner);
  }
  return inner;
}

function clearInMemoryAccountCaches(): void {
  memoryBusinessByUid.clear();
  memoryDeletedTombstonesByUid.clear();
  memoryDeletedSiteIdsByUid.clear();
  legacyBusinessStore.clear();
  legacyDeletedTombstones.clear();
  legacyDeletedSiteIds.clear();
}

registerSessionClearHandler(() => {
  clearInMemoryAccountCaches();
});

// Register durable pending-sync flush executor for businesses
registerPendingSyncExecutor("business", async (item) => {
  const uid = item.ownerUid;
  const adapter = getPersistenceRemoteAdapter();
  try {
    if (item.operation === "delete") {
      if (adapter?.deleteBusiness) {
        await adapter.deleteBusiness(uid, item.entityId);
        return { success: true };
      }
      if (db && auth?.currentUser && auth.currentUser.uid === uid && !item.entityId.startsWith("demo-")) {
        await deleteDoc(doc(db, "businesses", item.entityId));
        return { success: true };
      }
      return { success: false, error: "Firestore authentication unavailable for pending delete sync." };
    }

    const payload = item.payload as Business;
    if (adapter?.saveBusiness) {
      await adapter.saveBusiness(uid, payload);
      return { success: true };
    }
    if (db && auth?.currentUser && auth.currentUser.uid === uid && !item.entityId.startsWith("demo-")) {
      const docPayload: Record<string, any> = { ...payload, userId: uid, ownerId: payload.ownerId || uid };
      Object.keys(docPayload).forEach((key) => {
        if (docPayload[key] === undefined) delete docPayload[key];
      });
      await setDoc(doc(db, "businesses", item.entityId), docPayload, { merge: true });
      return { success: true };
    }
    return { success: false, error: "Firestore authentication unavailable for pending sync." };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
});

/**
 * Clears the in-memory and local storage store (for QA testing and cache resets).
 */
export function clearBusinessPersistenceStore(userId?: string): void {
  if (userId) {
    memoryBusinessByUid.delete(userId);
    memoryDeletedTombstonesByUid.delete(userId);
    memoryDeletedSiteIdsByUid.delete(userId);
    removeScopedStorageKey(BUSINESS_CACHE_KEY, userId);
    removeScopedStorageKey(DELETED_LEADS_CACHE_KEY, userId);
    removeScopedStorageKey(DELETED_SITES_CACHE_KEY, userId);
    removeScopedStorageKey(OFFLINE_SEARCH_CACHE_KEY, userId);
    return;
  }

  clearInMemoryAccountCaches();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(BUSINESS_CACHE_KEY);
      localStorage.removeItem(DELETED_LEADS_CACHE_KEY);
      localStorage.removeItem(DELETED_SITES_CACHE_KEY);
    }
  } catch {
    // Non-fatal
  }
}

export function isDemoRecord(b: any): boolean {
  return isSimulatedBusinessRecord(b);
}

/**
 * Normalizes classification tags on loaded legacy/cached/Firestore records without deleting historical data.
 */
export function normalizeLoadedRecordClassification(b: Business): Business {
  if (!b || typeof b !== "object") return b;
  if (isSimulatedBusinessRecord(b)) {
    return {
      ...b,
      isDemo: true,
      dataType: "demo",
      verificationState: "DEMO",
      recordClassification: "SIMULATED",
      pipelineEligibility: "DEMO_ONLY",
      demoLabel: b.demoLabel || "SIMULATED — NOT A REAL BUSINESS"
    };
  }
  const classified = classifyBusinessRecord(b);
  return {
    ...b,
    recordClassification: b.recordClassification || classified.classification,
    pipelineEligibility: b.pipelineEligibility || classified.eligibility,
    reviewState: b.reviewState || (classified.classification === "REQUIRES_REVIEW" ? "NEEDS_REVERIFICATION" : undefined)
  };
}

/**
 * Retrieves all active deleted-lead tombstones from memory & UID-scoped local storage.
 */
export function getDeletedLeadTombstones(userId?: string): LeadTombstone[] {
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) {
    return [];
  }

  if (bucketUid) {
    const uidMap = getOrCreateUidMap(memoryDeletedTombstonesByUid, bucketUid);
    const cached = readScopedStorageJSON<LeadTombstone[]>(DELETED_LEADS_CACHE_KEY, bucketUid);
    if (Array.isArray(cached)) {
      cached.forEach((t) => {
        if (t && t.tombstoneId && !uidMap.has(t.tombstoneId)) {
          uidMap.set(t.tombstoneId, t);
        }
      });
    }
    return Array.from(uidMap.values());
  }

  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(DELETED_LEADS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((t: LeadTombstone) => {
            if (t && t.tombstoneId && !legacyDeletedTombstones.has(t.tombstoneId)) {
              legacyDeletedTombstones.set(t.tombstoneId, t);
            }
          });
        }
      }
    }
  } catch {
    // Non-fatal
  }
  const preSessionTombstones = [...legacyDeletedTombstones.values()];
  if (preSessionTombstones.length === 0) {
    for (const uidMap of memoryDeletedTombstonesByUid.values()) {
      for (const t of uidMap.values()) {
        preSessionTombstones.push(t);
      }
    }
  }
  return preSessionTombstones;
}

function setDeletedLeadTombstonesLocal(tombstones: LeadTombstone[], userId?: string): void {
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) return;

  try {
    const map = new Map<string, LeadTombstone>();
    const targetMap = bucketUid
      ? getOrCreateUidMap(memoryDeletedTombstonesByUid, bucketUid)
      : legacyDeletedTombstones;

    tombstones.forEach((t) => {
      if (t && t.tombstoneId) {
        map.set(t.tombstoneId, t);
        targetMap.set(t.tombstoneId, t);
      }
    });
    const list = Array.from(map.values()).slice(-1000);
    if (bucketUid) {
      writeScopedStorageJSON(DELETED_LEADS_CACHE_KEY, list, bucketUid);
    } else if (typeof localStorage !== "undefined") {
      localStorage.setItem(DELETED_LEADS_CACHE_KEY, JSON.stringify(list));
    }
  } catch {
    // Non-fatal
  }
}

export async function addDeletedLeadTombstone(
  tombstone: LeadTombstone,
  userId?: string
): Promise<void> {
  if (!tombstone || !tombstone.tombstoneId) return;
  const bucketUid = resolveBucketUid(userId);
  const current = getDeletedLeadTombstones(bucketUid || undefined);
  setDeletedLeadTombstonesLocal([...current, tombstone], bucketUid || undefined);

  if (db && auth?.currentUser && bucketUid && !bucketUid.startsWith("preview_") && !bucketUid.startsWith("demo-")) {
    try {
      const payload: Record<string, any> = { ...tombstone };
      Object.keys(payload).forEach((k) => {
        if (payload[k] === undefined) delete payload[k];
      });
      await setDoc(doc(db, "users", bucketUid, "deletedLeads", tombstone.tombstoneId), payload, { merge: true });
    } catch (err) {
      if (!isOfflineError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `users/${bucketUid}/deletedLeads/${tombstone.tombstoneId}`);
      }
    }
  }
}

export async function fetchDeletedLeadTombstones(userId?: string): Promise<LeadTombstone[]> {
  const bucketUid = resolveBucketUid(userId);
  const local = getDeletedLeadTombstones(bucketUid || undefined);
  if (!bucketUid || !db || !auth?.currentUser || bucketUid.startsWith("preview_") || bucketUid.startsWith("demo-")) {
    return local;
  }

  try {
    const snap = await getDocs(collection(db, "users", bucketUid, "deletedLeads"));
    const remote: LeadTombstone[] = [];
    snap.forEach((d) => {
      const data = d.data() as LeadTombstone;
      if (data && data.tombstoneId) remote.push(data);
    });
    if (remote.length > 0) {
      setDeletedLeadTombstonesLocal([...local, ...remote], bucketUid);
    }
    return getDeletedLeadTombstones(bucketUid);
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to fetch remote deletedLeads tombstones:", err);
    return local;
  }
}

export function purgeDeletedLeadsFromOfflineSearchCache(
  tombstones: LeadTombstone[],
  userId?: string
): void {
  if (!tombstones || tombstones.length === 0) return;
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) return;

  try {
    const entries = bucketUid
      ? readScopedStorageJSON<any[]>(OFFLINE_SEARCH_CACHE_KEY, bucketUid)
      : (typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(OFFLINE_SEARCH_CACHE_KEY) || "null") : null);

    if (!Array.isArray(entries)) return;
    const cleaned = entries
      .map((entry: any) => {
        if (!entry || !Array.isArray(entry.businesses)) return entry;
        return {
          ...entry,
          businesses: filterOutDeletedLeads(entry.businesses, tombstones)
        };
      })
      .filter((entry: any) => entry && Array.isArray(entry.businesses) && entry.businesses.length > 0);

    if (bucketUid) {
      writeScopedStorageJSON(OFFLINE_SEARCH_CACHE_KEY, cleaned, bucketUid);
    } else if (typeof localStorage !== "undefined") {
      localStorage.setItem(OFFLINE_SEARCH_CACHE_KEY, JSON.stringify(cleaned));
    }
  } catch {
    // Non-fatal
  }
}

/**
 * Deleted Site Tombstones (ensures deleted website previews remain deleted per account across reloads/devices)
 */
export function getDeletedSiteIds(userId?: string): Set<string> {
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) {
    return new Set();
  }

  if (bucketUid) {
    const uidSet = getOrCreateUidSet(memoryDeletedSiteIdsByUid, bucketUid);
    const cached = readScopedStorageJSON<string[]>(DELETED_SITES_CACHE_KEY, bucketUid);
    if (Array.isArray(cached)) {
      cached.forEach((id) => {
        if (typeof id === "string" && id.trim()) uidSet.add(id.trim());
      });
    }
    return new Set(uidSet);
  }

  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(DELETED_SITES_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((id) => {
            if (typeof id === "string" && id.trim()) legacyDeletedSiteIds.add(id.trim());
          });
        }
      }
    }
  } catch {
    // Non-fatal
  }
  const preSessionSiteIds = new Set(legacyDeletedSiteIds);
  if (preSessionSiteIds.size === 0) {
    for (const uidSet of memoryDeletedSiteIdsByUid.values()) {
      for (const id of uidSet) {
        preSessionSiteIds.add(id);
      }
    }
  }
  return preSessionSiteIds;
}

function saveDeletedSiteIdsLocal(ids: Set<string>, userId?: string): void {
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) return;

  try {
    const targetSet = bucketUid
      ? getOrCreateUidSet(memoryDeletedSiteIdsByUid, bucketUid)
      : legacyDeletedSiteIds;
    ids.forEach((id) => targetSet.add(id));

    if (bucketUid) {
      writeScopedStorageJSON(DELETED_SITES_CACHE_KEY, Array.from(targetSet), bucketUid);
    } else if (typeof localStorage !== "undefined") {
      localStorage.setItem(DELETED_SITES_CACHE_KEY, JSON.stringify(Array.from(targetSet)));
    }
  } catch {
    // Non-fatal
  }
}

export async function fetchDeletedSiteIds(userId?: string): Promise<Set<string>> {
  const bucketUid = resolveBucketUid(userId);
  const local = getDeletedSiteIds(bucketUid || undefined);
  if (!bucketUid || !db || !auth?.currentUser || bucketUid.startsWith("preview_") || bucketUid.startsWith("demo-")) {
    return local;
  }

  try {
    const snap = await getDocs(collection(db, "users", bucketUid, "deletedSites"));
    snap.forEach((d) => {
      const data = d.data() as { siteId?: string };
      const id = data?.siteId || d.id;
      if (id) local.add(id);
    });
    saveDeletedSiteIdsLocal(local, bucketUid);
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to fetch deletedSites tombstones:", err);
  }
  return local;
}

export async function deleteSiteRecord(
  siteId: string,
  userId?: string,
  previewToken?: string
): Promise<{ success: boolean; persistedToFirestore?: boolean; error?: string }> {
  if (!siteId) return { success: false, error: "Missing siteId" };
  const bucketUid = resolveBucketUid(userId);

  const deletedSet = getDeletedSiteIds(bucketUid || undefined);
  deletedSet.add(siteId);
  saveDeletedSiteIdsLocal(deletedSet, bucketUid || undefined);

  try {
    if (bucketUid) {
      removeScopedStorageKey(`site_${siteId}`, bucketUid);
      const cachedSites = readScopedStorageJSON<any[]>("sitescout_user_sites", bucketUid);
      if (Array.isArray(cachedSites)) {
        writeScopedStorageJSON(
          "sitescout_user_sites",
          cachedSites.filter((s) => s && s.id !== siteId),
          bucketUid
        );
      }
    } else if (typeof localStorage !== "undefined") {
      localStorage.removeItem(`site_${siteId}`);
      const rawSites = localStorage.getItem("sitescout_user_sites");
      if (rawSites) {
        const parsed = JSON.parse(rawSites);
        if (Array.isArray(parsed)) {
          localStorage.setItem(
            "sitescout_user_sites",
            JSON.stringify(parsed.filter((s: any) => s && s.id !== siteId))
          );
        }
      }
    }
  } catch {
    // Non-fatal
  }

  const adapter = getPersistenceRemoteAdapter();
  let persistedToFirestore = false;
  let remoteError: string | undefined;

  if (bucketUid && adapter?.deleteSite) {
    try {
      await adapter.deleteSite(bucketUid, siteId);
      persistedToFirestore = true;
    } catch (err: any) {
      remoteError = err?.message || "Failed to delete site remotely";
      enqueuePendingSync({
        entityType: "site",
        entityId: siteId,
        ownerUid: bucketUid,
        operation: "delete",
        payload: { id: siteId, previewToken },
        lastError: remoteError,
        status: isOfflineError(err) ? "SYNC_PENDING" : "SYNC_FAILED"
      });
    }
    return { success: !remoteError, persistedToFirestore, error: remoteError };
  }

  if (db && auth?.currentUser && bucketUid && !bucketUid.startsWith("preview_") && !bucketUid.startsWith("demo-")) {
    try {
      await setDoc(
        doc(db, "users", bucketUid, "deletedSites", siteId),
        { siteId, deletedAt: new Date().toISOString() },
        { merge: true }
      );
      await deleteDoc(doc(db, "sites", siteId));
      persistedToFirestore = true;
    } catch (err: any) {
      remoteError = err?.message || "Firestore deletion failed";
      if (!isOfflineError(err)) {
        handleFirestoreError(err, OperationType.DELETE, `sites/${siteId}`);
      }
      enqueuePendingSync({
        entityType: "site",
        entityId: siteId,
        ownerUid: bucketUid,
        operation: "delete",
        payload: { id: siteId, previewToken },
        lastError: remoteError,
        status: isOfflineError(err) ? "SYNC_PENDING" : "SYNC_FAILED"
      });
    }

    try {
      await deleteDoc(doc(db, "publicPreviews", siteId));
    } catch {
      // Non-fatal
    }

    if (previewToken && previewToken !== siteId) {
      try {
        await deleteDoc(doc(db, "publicPreviews", previewToken));
      } catch {
        // Non-fatal
      }
    }
  }

  return { success: !remoteError, persistedToFirestore, error: remoteError };
}

/**
 * Retrieves the local storage business cache strictly scoped to the target/active user.
 * Permanently filters out synthetic/demo records, tombstoned deleted leads, and collapses duplicates.
 */
export function getLocalBusinessCache(userId?: string): Business[] {
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) {
    return [];
  }

  const tombstones = getDeletedLeadTombstones(bucketUid || undefined);

  if (bucketUid) {
    const uidMem = getOrCreateUidMap(memoryBusinessByUid, bucketUid);
    const cached = readScopedStorageJSON<Business[]>(BUSINESS_CACHE_KEY, bucketUid);
    if (Array.isArray(cached)) {
      const ownedAndActive = filterOutDeletedLeads(
        cached.filter(
          (b) =>
            !isDemoRecord(b) &&
            assertRecordOwnership(b, bucketUid)
        ),
        tombstones
      );
      const deduped = deduplicateAndIngestBusinesses([], ownedAndActive, { defaultUserId: bucketUid }).consolidated;
      if (deduped.length !== cached.length) {
        writeScopedStorageJSON(BUSINESS_CACHE_KEY, deduped, bucketUid);
      }
      for (const [id, record] of uidMem.entries()) {
        if (isDemoRecord(record) || matchesLeadTombstone(record, tombstones) || !assertRecordOwnership(record, bucketUid)) {
          uidMem.delete(id);
        }
      }
      deduped.forEach((b) => {
        if (b.id && !uidMem.has(b.id)) {
          uidMem.set(b.id, b);
        }
      });
      return deduped;
    }

    const memActive = filterOutDeletedLeads(
      Array.from(uidMem.values()).filter((b) => !isDemoRecord(b) && assertRecordOwnership(b, bucketUid)),
      tombstones
    );
    return deduplicateAndIngestBusinesses([], memActive, { defaultUserId: bucketUid }).consolidated;
  }

  // Unauthenticated legacy Node test path (only when session lifecycle has not started)
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(BUSINESS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const activeOnly = filterOutDeletedLeads(
            parsed.filter((b) => !isDemoRecord(b)),
            tombstones
          );
          const deduped = deduplicateAndIngestBusinesses([], activeOnly).consolidated;
          if (deduped.length !== parsed.length) {
            localStorage.setItem(BUSINESS_CACHE_KEY, JSON.stringify(deduped));
          }
          for (const [id, record] of legacyBusinessStore.entries()) {
            if (isDemoRecord(record) || matchesLeadTombstone(record, tombstones)) {
              legacyBusinessStore.delete(id);
            }
          }
          deduped.forEach((b) => {
            if (b.id && !legacyBusinessStore.has(b.id)) {
              legacyBusinessStore.set(b.id, b);
            }
          });
          return deduped;
        }
      }
    }
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to read local storage cache:", err);
  }
  const preSessionRecords: Business[] = [...legacyBusinessStore.values()];
  if (preSessionRecords.length === 0) {
    for (const uidMap of memoryBusinessByUid.values()) {
      for (const rec of uidMap.values()) {
        preSessionRecords.push(rec);
      }
    }
  }
  const memActive = filterOutDeletedLeads(
    preSessionRecords.filter((b) => !isDemoRecord(b)),
    tombstones
  );
  return deduplicateAndIngestBusinesses([], memActive).consolidated;
}

/**
 * Updates the local storage business cache strictly scoped to the target/active user.
 */
export function setLocalBusinessCache(businesses: Business[], userId?: string): void {
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) {
    return;
  }

  const tombstones = getDeletedLeadTombstones(bucketUid || undefined);
  try {
    const activeOnly = filterOutDeletedLeads(
      businesses.filter((b) => !isDemoRecord(b) && (!bucketUid || assertRecordOwnership(b, bucketUid))),
      tombstones
    );
    const deduped = deduplicateAndIngestBusinesses(
      [],
      activeOnly,
      bucketUid ? { defaultUserId: bucketUid } : undefined
    ).consolidated;

    if (bucketUid) {
      const uidMem = getOrCreateUidMap(memoryBusinessByUid, bucketUid);
      uidMem.clear();
      deduped.forEach((b) => {
        if (b.id) uidMem.set(b.id, b);
      });
      writeScopedStorageJSON(BUSINESS_CACHE_KEY, deduped, bucketUid);
    } else {
      legacyBusinessStore.clear();
      deduped.forEach((b) => {
        if (b.id) legacyBusinessStore.set(b.id, b);
      });
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(BUSINESS_CACHE_KEY, JSON.stringify(deduped));
      }
    }
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to write local storage cache:", err);
  }
}

export interface SaveBusinessOptions {
  allowPartialUpdate?: boolean;
  expectedUpdatedAt?: string;
  expectedVersion?: number;
  enforceConcurrencyLock?: boolean;
  throwOnFirestoreError?: boolean;
  requireRemoteConfirmation?: boolean;
  rejectInvalidData?: boolean;
  allowRestoreDeleted?: boolean;
}

export interface SaveBusinessResult {
  success: boolean;
  business: Business;
  isNew: boolean;
  persistedToFirestore: boolean;
  persistedLocally?: boolean;
  queuedForSync?: boolean;
  saveState?: SaveState;
  lastSavedAt?: string;
  concurrencyConflict?: boolean;
  error?: string;
}

/**
 * Validates business record integrity before saving.
 */
export function validateBusinessRecord(
  input: Partial<Business>,
  isNew: boolean = false,
  existingRecord?: Business | null
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, errors: ["Invalid business record: Payload must be a valid non-null object"] };
  }

  const rawName = input.name || (input as any).businessName;
  if (isNew && (!rawName || typeof rawName !== "string" || rawName.trim().length === 0)) {
    errors.push("Invalid business record: Business name is required for creation");
  } else if (rawName !== undefined && (typeof rawName !== "string" || rawName.trim().length === 0)) {
    errors.push("Invalid business record: Business name cannot be empty");
  }

  if (input.rating !== undefined && input.rating !== null) {
    if (typeof input.rating !== "number" || isNaN(input.rating) || input.rating < 0 || input.rating > 5) {
      errors.push("Invalid business record: Rating must be a number between 0 and 5");
    }
  }

  if (input.reviewsCount !== undefined && input.reviewsCount !== null) {
    if (typeof input.reviewsCount !== "number" || isNaN(input.reviewsCount) || input.reviewsCount < 0 || !Number.isInteger(input.reviewsCount)) {
      errors.push("Invalid business record: Reviews count must be a non-negative integer");
    }
  }

  if (input.presenceScore !== undefined && input.presenceScore !== null) {
    if (typeof input.presenceScore !== "number" || isNaN(input.presenceScore) || input.presenceScore < 0 || input.presenceScore > 100) {
      errors.push("Invalid business record: Presence score must be a number between 0 and 100");
    }
  }

  if (input.opportunityScore !== undefined && input.opportunityScore !== null) {
    if (typeof input.opportunityScore !== "number" || isNaN(input.opportunityScore) || input.opportunityScore < 0 || input.opportunityScore > 100) {
      errors.push("Invalid business record: Opportunity score must be a number between 0 and 100");
    }
  }

  if (input.paidAmount !== undefined && input.paidAmount !== null) {
    if (typeof input.paidAmount !== "number" || isNaN(input.paidAmount) || input.paidAmount < 0) {
      errors.push("Invalid business record: Paid amount cannot be negative");
    }
  }

  if (input.totalContractValue !== undefined && input.totalContractValue !== null) {
    if (typeof input.totalContractValue !== "number" || isNaN(input.totalContractValue) || input.totalContractValue < 0) {
      errors.push("Invalid business record: Total contract value cannot be negative");
    }
  }

  const validVerificationStates = ["DEMO", "UNVERIFIED", "CANDIDATE", "VERIFIED", "CONTACT_READY"];
  if (input.verificationState && !validVerificationStates.includes(input.verificationState)) {
    errors.push(`Invalid business record: Verification state '${input.verificationState}' is unrecognized`);
  }

  const validApprovalStatuses = ["PENDING", "APPROVED", "REJECTED", "CHANGES_REQUESTED"];
  if (input.previewApprovalStatus && !validApprovalStatuses.includes(input.previewApprovalStatus)) {
    errors.push(`Invalid business record: Preview approval status '${input.previewApprovalStatus}' is unrecognized`);
  }

  const validContractStatuses = ["NOT_SENT", "SENT", "SIGNED", "DECLINED", "EXPIRED"];
  if (input.contractStatus && !validContractStatuses.includes(input.contractStatus)) {
    errors.push(`Invalid business record: Contract status '${input.contractStatus}' is unrecognized`);
  }

  const validPaymentStatuses = ["UNPAID", "PENDING", "PARTIALLY_PAID", "PAID", "FAILED", "REFUNDED"];
  if (input.paymentStatus && !validPaymentStatuses.includes(input.paymentStatus)) {
    errors.push(`Invalid business record: Payment status '${input.paymentStatus}' is unrecognized`);
  }

  const validDealOutcomes = ["OPEN", "WON", "LOST"];
  if (input.dealOutcome && !validDealOutcomes.includes(input.dealOutcome)) {
    errors.push(`Invalid business record: Deal outcome '${input.dealOutcome}' is unrecognized`);
  }

  if (existingRecord && input.id && existingRecord.id && input.id !== existingRecord.id) {
    errors.push(`Invalid business record: Cannot mutate existing canonical record ID '${existingRecord.id}' to '${input.id}'`);
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * 1. Authoritative Create / Update Operation
 */
export async function saveBusinessRecord(
  businessInput: Partial<Business> & { id?: string },
  userId?: string,
  options?: SaveBusinessOptions
): Promise<SaveBusinessResult> {
  if (!businessInput || typeof businessInput !== "object") {
    throw new Error("Invalid business record: Payload must be a valid object");
  }

  const rawName = businessInput.name || (businessInput as any).businessName;
  if (!rawName && !businessInput.id) {
    throw new Error("Invalid business record: Business name is required for creation");
  }

  const effectiveUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !effectiveUid && options?.requireRemoteConfirmation) {
    return {
      success: false,
      business: businessInput as Business,
      isNew: false,
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      saveState: "SAVE_FAILED",
      error: "Authentication required to persist business records."
    };
  }

  // Enforce record ownership on explicit cross-user write attempt
  if (effectiveUid && !assertRecordOwnership(businessInput, effectiveUid)) {
    return {
      success: false,
      business: businessInput as Business,
      isNew: false,
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      saveState: "SAVE_FAILED",
      error: `Unauthorized: Cannot save business owned by another user (${businessInput.ownerId || businessInput.userId}).`
    };
  }

  // 1. Resolve deterministic identity
  const identity = resolveDeterministicBusinessId(businessInput);
  let targetId = identity.businessId;

  // 1A. Hard Quarantine: Reject simulated/demo records from real business persistence
  if (isSimulatedBusinessRecord(businessInput)) {
    const quarantinedRecord: Business = {
      ...(businessInput as Business),
      id: targetId,
      isDemo: true,
      dataType: "demo",
      verificationState: "DEMO",
      recordClassification: "SIMULATED",
      pipelineEligibility: "DEMO_ONLY",
      qualificationStatus: "DISQUALIFIED",
      demoLabel: "SIMULATED — NOT A REAL BUSINESS"
    };
    return {
      success: false,
      business: quarantinedRecord,
      isNew: false,
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      saveState: "SAVE_FAILED",
      error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic records cannot be saved to the genuine business pipeline."
    };
  }

  // 1B. Reject previously deleted leads unless explicitly restored
  if (!options?.allowRestoreDeleted) {
    const tombstones = getDeletedLeadTombstones(effectiveUid || undefined);
    if (matchesLeadTombstone(businessInput, tombstones)) {
      return {
        success: false,
        business: businessInput as Business,
        isNew: false,
        persistedToFirestore: false,
        persistedLocally: false,
        queuedForSync: false,
        saveState: "SAVE_FAILED",
        error: "Lead was previously deleted"
      };
    }
  }

  // 2. Lookup existing record strictly in current account's caches and Firestore
  const memMap = effectiveUid ? getOrCreateUidMap(memoryBusinessByUid, effectiveUid) : legacyBusinessStore;
  let existingRecord: Business | null = memMap.get(targetId) || null;
  if (!existingRecord && businessInput.id) {
    existingRecord = memMap.get(businessInput.id) || null;
  }

  const cachedList = getLocalBusinessCache(effectiveUid || undefined);
  if (!existingRecord) {
    existingRecord = cachedList.find((b) => b.id === targetId || b.id === businessInput.id) || null;
  }
  if (!existingRecord) {
    const canonicalMatch = matchBusinessRecord(businessInput, cachedList);
    if (canonicalMatch.matched && canonicalMatch.matchedBusiness) {
      existingRecord = canonicalMatch.matchedBusiness;
      targetId = existingRecord.id;
    }
  }

  const isDemo = businessInput.isDemo === true || (typeof targetId === "string" && targetId.startsWith("demo-"));
  if (!existingRecord && db && !isDemo && auth?.currentUser && effectiveUid && !effectiveUid.startsWith("preview_")) {
    try {
      const snap = await getDoc(doc(db, "businesses", targetId));
      if (snap.exists()) {
        const remoteBiz = snap.data() as Business;
        if (!assertRecordOwnership(remoteBiz, effectiveUid)) {
          return {
            success: false,
            business: businessInput as Business,
            isNew: false,
            persistedToFirestore: false,
            persistedLocally: false,
            queuedForSync: false,
            saveState: "SAVE_FAILED",
            error: "Unauthorized: Remote business record belongs to a different account."
          };
        }
        existingRecord = remoteBiz;
        memMap.set(targetId, existingRecord);
      }
    } catch {
      // Non-fatal if offline
    }
  }

  const isNew = !existingRecord;

  // 3. Enforce Record Validation
  const validationInput =
    existingRecord && existingRecord.id !== businessInput.id
      ? { ...businessInput, id: existingRecord.id }
      : businessInput;
  const validation = validateBusinessRecord(validationInput, isNew, existingRecord);
  if (!validation.valid) {
    const errorMsg = validation.errors.join("; ");
    if (options?.rejectInvalidData !== false) {
      throw new Error(errorMsg);
    }
  }

  // 4. Concurrency Check
  if (existingRecord && options?.enforceConcurrencyLock) {
    let conflict = false;

    if (options.expectedUpdatedAt) {
      const existingTime = new Date(existingRecord.updatedAt || 0).getTime();
      const expectedTime = new Date(options.expectedUpdatedAt).getTime();
      if (existingTime > expectedTime) conflict = true;
    }

    if (options.expectedVersion !== undefined) {
      const currentVersion = existingRecord.version || 1;
      if (currentVersion > options.expectedVersion) conflict = true;
    }

    if (conflict) {
      return {
        success: false,
        business: existingRecord,
        isNew: false,
        persistedToFirestore: false,
        persistedLocally: false,
        queuedForSync: false,
        saveState: "SAVE_FAILED",
        concurrencyConflict: true,
        error: `Concurrency conflict: Record was updated at ${existingRecord.updatedAt} (v${existingRecord.version || 1}) after client read state`
      };
    }
  }

  // 5. Construct canonical business object
  const now = new Date().toISOString();
  const baseObject: Business = existingRecord || {
    id: targetId,
    name: rawName || "Local Establishment",
    category: businessInput.category || "General Trade",
    address: businessInput.address || "Unspecified Location",
    phone: businessInput.phone || "Unlisted",
    reviewsCount: businessInput.reviewsCount || 0,
    rating: businessInput.rating || 0,
    presence: businessInput.presence || {
      hasWebsite: false,
      hasEmail: false,
      facebookStatus: "none",
      instagramStatus: "none",
      googleProfileQuality: "fair",
      reviewCountStatus: "few",
      photosStatus: "missing",
      descriptionQuality: "fair",
      openingHoursStatus: "missing",
      contactCompleteness: "missing"
    },
    description: businessInput.description || "",
    verificationState: businessInput.verificationState || "CANDIDATE",
    salesStage: businessInput.salesStage || "DISCOVERED",
    previewApprovalStatus: businessInput.previewApprovalStatus || "PENDING",
    contractStatus: businessInput.contractStatus || "NOT_SENT",
    paymentStatus: businessInput.paymentStatus || "UNPAID",
    dealOutcome: businessInput.dealOutcome || "OPEN",
    isDemo: businessInput.isDemo ?? false,
    dataType: businessInput.dataType ?? "real",
    evidence: businessInput.evidence,
    directorySource: businessInput.directorySource,
    userId: effectiveUid || businessInput.userId,
    ownerId: effectiveUid || businessInput.ownerId,
    createdAt: businessInput.createdAt || now,
    updatedAt: now,
    version: 1
  };

  const mergedBusiness: Business = mergeBusinessRecords(baseObject, {
    ...businessInput,
    id: targetId,
    updatedAt: now
  });

  if (existingRecord) {
    mergedBusiness.version = Math.max((existingRecord.version || 1) + 1, businessInput.version || 1);
  } else {
    mergedBusiness.version = Math.max(1, businessInput.version || 1);
  }

  if (effectiveUid) {
    mergedBusiness.userId = mergedBusiness.userId || effectiveUid;
    mergedBusiness.ownerId = mergedBusiness.ownerId || effectiveUid;
  }

  const classified = classifyBusinessRecord(mergedBusiness);
  mergedBusiness.recordClassification = mergedBusiness.recordClassification || classified.classification;
  mergedBusiness.pipelineEligibility = mergedBusiness.pipelineEligibility || classified.eligibility;
  if (classified.classification === "REQUIRES_REVIEW" && !mergedBusiness.reviewState) {
    mergedBusiness.reviewState = "PENDING";
  }

  // 6. Attempt authoritative remote persistence BEFORE marking SAVED
  const adapter = getPersistenceRemoteAdapter();
  let persistedToFirestore = false;
  let firestoreError: string | undefined;
  let remoteAttempted = false;
  let offlineDetected = typeof navigator !== "undefined" && navigator.onLine === false;

  if (effectiveUid && adapter?.saveBusiness && !isDemo) {
    remoteAttempted = true;
    try {
      await adapter.saveBusiness(effectiveUid, mergedBusiness);
      persistedToFirestore = true;
    } catch (err: any) {
      firestoreError = err?.message || String(err);
      offlineDetected = isOfflineError(err);
      if (options?.throwOnFirestoreError) {
        throw new Error(`Firestore persistence failed: ${firestoreError}`);
      }
    }
  } else if (db && !isDemo && auth?.currentUser && effectiveUid && !effectiveUid.startsWith("preview_")) {
    remoteAttempted = true;
    try {
      const docPayload: Record<string, any> = { ...mergedBusiness };
      Object.keys(docPayload).forEach((key) => {
        if (docPayload[key] === undefined) delete docPayload[key];
      });
      await setDoc(doc(db, "businesses", targetId), docPayload, { merge: true });
      persistedToFirestore = true;
    } catch (err: any) {
      firestoreError = err?.message || String(err);
      offlineDetected = isOfflineError(err);
      console.warn(`[BusinessPersistence] Firestore write error for ${targetId}:`, firestoreError);
      if (options?.throwOnFirestoreError) {
        throw new Error(`Firestore persistence failed: ${firestoreError}`);
      }
    }
  }

  let saveState: SaveState = "SAVED";
  let queuedForSync = false;

  if (persistedToFirestore) {
    saveState = "SAVED";
    mergedBusiness.saveState = "SAVED";
    mergedBusiness.lastSavedAt = now;
    mergedBusiness.syncError = undefined;
    if (effectiveUid) {
      removePendingSyncItem(effectiveUid, "business", targetId);
    }
  } else if (remoteAttempted) {
    saveState = offlineDetected ? "SYNC_PENDING" : "SAVE_FAILED";
    mergedBusiness.saveState = saveState;
    mergedBusiness.syncError = firestoreError;
    if (effectiveUid) {
      enqueuePendingSync({
        entityType: "business",
        entityId: targetId,
        ownerUid: effectiveUid,
        operation: "upsert",
        payload: mergedBusiness,
        lastError: firestoreError,
        status: offlineDetected ? "SYNC_PENDING" : "SYNC_FAILED"
      });
      queuedForSync = true;
    }
  } else {
    // Offline or unauthenticated node execution
    saveState = effectiveUid ? "SYNC_PENDING" : "SYNC_PENDING";
    mergedBusiness.saveState = saveState;
    if (effectiveUid) {
      enqueuePendingSync({
        entityType: "business",
        entityId: targetId,
        ownerUid: effectiveUid,
        operation: "upsert",
        payload: mergedBusiness,
        lastError: offlineDetected ? "Device offline" : "Pending cloud sync",
        status: "SYNC_PENDING"
      });
      queuedForSync = true;
    }
  }

  // 7. Always preserve locally in the active user's isolated store so edits are never silently lost
  memMap.set(targetId, mergedBusiness);
  const currentCache = getLocalBusinessCache(effectiveUid || undefined).filter(
    (b) => b.id !== targetId && b.id !== businessInput.id
  );
  currentCache.unshift(mergedBusiness);
  setLocalBusinessCache(currentCache, effectiveUid || undefined);

  const failedRemoteConfirmation =
    (remoteAttempted && !persistedToFirestore) ||
    Boolean(options?.requireRemoteConfirmation && !persistedToFirestore);

  return {
    success: !failedRemoteConfirmation,
    business: mergedBusiness,
    isNew,
    persistedToFirestore,
    persistedLocally: true,
    queuedForSync,
    saveState,
    lastSavedAt: persistedToFirestore ? now : existingRecord?.lastSavedAt,
    error: firestoreError || (failedRemoteConfirmation ? "Remote confirmation failed" : undefined)
  };
}

/**
 * 2. Authoritative Single Record Retrieval
 */
export async function getBusinessRecord(
  businessId: string,
  userId?: string
): Promise<Business | null> {
  if (!businessId) return null;
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) {
    return null;
  }

  const tombstones = getDeletedLeadTombstones(bucketUid || undefined);
  const memMap = bucketUid ? getOrCreateUidMap(memoryBusinessByUid, bucketUid) : legacyBusinessStore;

  if (memMap.has(businessId)) {
    const mem = memMap.get(businessId)!;
    if (matchesLeadTombstone(mem, tombstones)) return null;
    if (bucketUid && !assertRecordOwnership(mem, bucketUid)) return null;
    return mem;
  }

  const cachedList = getLocalBusinessCache(bucketUid || undefined);
  const cached = cachedList.find((b) => b.id === businessId);
  if (cached) {
    memMap.set(businessId, cached);
    return cached;
  }

  if (db && !businessId.startsWith("demo-") && auth?.currentUser && bucketUid && !bucketUid.startsWith("preview_")) {
    try {
      const snap = await getDoc(doc(db, "businesses", businessId));
      if (snap.exists()) {
        const data = snap.data() as Business;
        if (!assertRecordOwnership(data, bucketUid)) return null;
        if (matchesLeadTombstone(data, tombstones)) return null;
        memMap.set(businessId, data);
        const updatedCache = cachedList.filter((b) => b.id !== businessId);
        updatedCache.unshift(data);
        setLocalBusinessCache(updatedCache, bucketUid);
        return data;
      }
    } catch (err) {
      console.warn(`[BusinessPersistence] Firestore fetch failed for ${businessId}:`, err);
    }
  }

  return null;
}

/**
 * 3. Authoritative User Businesses Fetch
 */
export async function fetchUserBusinesses(userId?: string): Promise<Business[]> {
  const bucketUid = resolveBucketUid(userId);
  if (hasSessionLifecycleStarted() && !bucketUid) {
    return [];
  }

  const tombstones = await fetchDeletedLeadTombstones(bucketUid || undefined);
  const cachedList = filterOutDeletedLeads(getLocalBusinessCache(bucketUid || undefined), tombstones)
    .filter((b) => !isSimulatedBusinessRecord(b))
    .map(normalizeLoadedRecordClassification);

  const adapter = getPersistenceRemoteAdapter();
  let remoteRaw: Business[] = [];
  const staleRemoteIds: string[] = [];

  if (bucketUid && adapter?.loadBusinesses) {
    try {
      const loaded = await adapter.loadBusinesses(bucketUid);
      remoteRaw = loaded.filter((b) => !isDemoRecord(b) && assertRecordOwnership(b, bucketUid) && !matchesLeadTombstone(b, tombstones));
    } catch (err) {
      console.warn("[BusinessPersistence] Adapter loadBusinesses failed, using cache:", err);
      return cachedList;
    }
  } else if (bucketUid && db && auth?.currentUser && !bucketUid.startsWith("preview_") && !bucketUid.startsWith("demo-")) {
    try {
      const q = query(collection(db, "businesses"), where("userId", "==", bucketUid));
      const snap = await getDocs(q);
      snap.forEach((d) => {
        const biz = d.data() as Business;
        if (isDemoRecord(biz)) return;
        if (!assertRecordOwnership(biz, bucketUid)) return;
        if (matchesLeadTombstone(biz, tombstones)) {
          staleRemoteIds.push(biz.id || d.id);
          return;
        }
        remoteRaw.push(biz);
      });

      if (staleRemoteIds.length > 0) {
        staleRemoteIds.forEach((staleId) => {
          deleteDoc(doc(db, "businesses", staleId)).catch(() => {});
        });
      }
    } catch (err) {
      console.warn("[BusinessPersistence] Failed to fetch remote businesses, using cache:", err);
      return cachedList;
    }
  } else {
    return cachedList;
  }

  if (remoteRaw.length > 0 || cachedList.length > 0) {
    const remoteConsolidated = deduplicateAndIngestBusinesses([], remoteRaw, bucketUid ? { defaultUserId: bucketUid } : undefined).consolidated;
    const mergedList = [...remoteConsolidated];

    for (const localBiz of cachedList) {
      const match = matchBusinessRecord(localBiz, mergedList);
      if (match.matched && match.matchedBusiness) {
        const idx = mergedList.findIndex((b) => b.id === match.matchedBusiness!.id);
        if (idx !== -1) {
          const remoteBiz = mergedList[idx];
          const localTime = localBiz.updatedAt ? new Date(localBiz.updatedAt).getTime() : 0;
          const remoteTime = remoteBiz.updatedAt ? new Date(remoteBiz.updatedAt).getTime() : 0;
          mergedList[idx] =
            remoteTime > localTime
              ? mergeBusinessRecords(localBiz, remoteBiz)
              : mergeBusinessRecords(remoteBiz, localBiz);
        }
      } else {
        mergedList.push(localBiz);
      }
    }

    const finalConsolidated = filterOutDeletedLeads(
      deduplicateAndIngestBusinesses([], mergedList, bucketUid ? { defaultUserId: bucketUid } : undefined).consolidated,
      tombstones
    )
      .filter((b) => !isSimulatedBusinessRecord(b))
      .map(normalizeLoadedRecordClassification);
    setLocalBusinessCache(finalConsolidated, bucketUid || undefined);
    return finalConsolidated;
  }

  return cachedList;
}

/**
 * 4. Authoritative Business Deletion
 */
export async function deleteBusinessRecord(
  businessId: string,
  userId?: string,
  options?: {
    throwOnFirestoreError?: boolean;
    businessRecord?: Partial<Business>;
    skipTombstone?: boolean;
  }
): Promise<{ success: boolean; persistedToFirestore?: boolean; error?: string }> {
  if (!businessId) return { success: false, error: "Missing businessId" };
  const bucketUid = resolveBucketUid(userId);
  const memMap = bucketUid ? getOrCreateUidMap(memoryBusinessByUid, bucketUid) : legacyBusinessStore;

  const existingSnapshot: Partial<Business> =
    memMap.get(businessId) ||
    getLocalBusinessCache(bucketUid || undefined).find((b) => b.id === businessId) ||
    options?.businessRecord ||
    { id: businessId };

  if (bucketUid && !assertRecordOwnership(existingSnapshot, bucketUid)) {
    return { success: false, error: "Unauthorized: Cannot delete another account's business record." };
  }

  const snapshotWithId: Partial<Business> & { id?: string } = {
    ...existingSnapshot,
    id: businessId
  };

  let tombstonesToPurge: LeadTombstone[] = [];
  if (!options?.skipTombstone) {
    const primaryTombstone = buildLeadTombstone(snapshotWithId);
    tombstonesToPurge.push(primaryTombstone);
    await addDeletedLeadTombstone(primaryTombstone, bucketUid || undefined);

    if (options?.businessRecord && options.businessRecord !== existingSnapshot) {
      const extraTombstone = buildLeadTombstone({ ...options.businessRecord, id: businessId });
      if (extraTombstone.tombstoneId !== primaryTombstone.tombstoneId) {
        tombstonesToPurge.push(extraTombstone);
        await addDeletedLeadTombstone(extraTombstone, bucketUid || undefined);
      }
    }
  }

  const matchedIdsToDelete = new Set<string>([businessId]);
  const allCached = getLocalBusinessCache(bucketUid || undefined);
  for (const cached of allCached) {
    if (
      cached.id === businessId ||
      (tombstonesToPurge.length > 0 && matchesLeadTombstone(cached, tombstonesToPurge))
    ) {
      matchedIdsToDelete.add(cached.id);
    }
  }

  for (const idToPurge of matchedIdsToDelete) {
    memMap.delete(idToPurge);
  }

  const remainingCache = allCached.filter((b) => !matchedIdsToDelete.has(b.id));
  setLocalBusinessCache(remainingCache, bucketUid || undefined);

  if (tombstonesToPurge.length > 0) {
    purgeDeletedLeadsFromOfflineSearchCache(tombstonesToPurge, bucketUid || undefined);
  }

  const adapter = getPersistenceRemoteAdapter();
  let firestoreError: string | undefined;
  let persistedToFirestore = false;

  if (bucketUid && adapter?.deleteBusiness && !businessId.startsWith("demo-")) {
    for (const idToDelete of matchedIdsToDelete) {
      try {
        await adapter.deleteBusiness(bucketUid, idToDelete);
        persistedToFirestore = true;
      } catch (err: any) {
        firestoreError = err?.message || "Firestore deletion failed";
        enqueuePendingSync({
          entityType: "business",
          entityId: idToDelete,
          ownerUid: bucketUid,
          operation: "delete",
          payload: { id: idToDelete },
          lastError: firestoreError,
          status: isOfflineError(err) ? "SYNC_PENDING" : "SYNC_FAILED"
        });
        if (options?.throwOnFirestoreError) {
          return { success: false, persistedToFirestore: false, error: firestoreError };
        }
      }
    }
  } else if (db && !businessId.startsWith("demo-") && auth?.currentUser && bucketUid && !bucketUid.startsWith("preview_")) {
    for (const idToDelete of matchedIdsToDelete) {
      if (idToDelete.startsWith("demo-")) continue;
      try {
        await deleteDoc(doc(db, "businesses", idToDelete));
        persistedToFirestore = true;
      } catch (err: any) {
        firestoreError = err?.message || "Firestore deletion failed";
        if (!isOfflineError(err)) {
          handleFirestoreError(err, OperationType.DELETE, `businesses/${idToDelete}`);
        }
        enqueuePendingSync({
          entityType: "business",
          entityId: idToDelete,
          ownerUid: bucketUid,
          operation: "delete",
          payload: { id: idToDelete },
          lastError: firestoreError,
          status: isOfflineError(err) ? "SYNC_PENDING" : "SYNC_FAILED"
        });
        if (options?.throwOnFirestoreError) {
          return { success: false, persistedToFirestore: false, error: firestoreError };
        }
      }
    }
  }

  return { success: !firestoreError, persistedToFirestore, error: firestoreError };
}

/**
 * 5. Ingest & Persist Batch
 */
export async function ingestAndPersistBusinesses(
  incomingCandidates: Partial<Business>[],
  userId?: string
): Promise<{
  consolidated: Business[];
  added: Business[];
  updated: Business[];
  unchanged: Business[];
  persistedCount: number;
  failedCount: number;
}> {
  const bucketUid = resolveBucketUid(userId);
  const tombstones = getDeletedLeadTombstones(bucketUid || undefined);
  const realActiveCandidates = filterOutDeletedLeads(
    incomingCandidates.filter((c) => !isDemoRecord(c)),
    tombstones
  );
  const currentList = filterOutDeletedLeads(getLocalBusinessCache(bucketUid || undefined), tombstones);
  const ingestion = deduplicateAndIngestBusinesses(
    currentList,
    realActiveCandidates,
    bucketUid ? { defaultUserId: bucketUid } : undefined
  );

  setLocalBusinessCache(ingestion.consolidated, bucketUid || undefined);

  let persistedCount = 0;
  let failedCount = 0;

  for (const biz of [...ingestion.added, ...ingestion.updated]) {
    try {
      const res = await saveBusinessRecord(biz, bucketUid || undefined);
      if (res.success || res.persistedLocally) persistedCount++;
      else failedCount++;
    } catch {
      failedCount++;
    }
  }

  return {
    consolidated: ingestion.consolidated,
    added: ingestion.added,
    updated: ingestion.updated,
    unchanged: ingestion.unchanged,
    persistedCount,
    failedCount
  };
}
