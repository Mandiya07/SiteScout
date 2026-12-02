import { doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs } from "firebase/firestore";
import { db, auth, handleFirestoreError, OperationType } from "./firebase";
import { Business } from "../types";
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

/**
 * MICRO-PHASE 9B: CANONICAL BUSINESS PERSISTENCE SERVICE
 * 
 * Provides a single authoritative persistence layer for all Business and Prospect
 * operations across SiteScout AI. Eliminates fragmented, inconsistent write paths,
 * protects against accidental data loss, enforces deterministic identity, prevents
 * duplicate leads, and ensures deleted leads & sites stay permanently deleted.
 */

export const BUSINESS_CACHE_KEY = "sitescout_user_businesses";
export const DELETED_LEADS_CACHE_KEY = "sitescout_deleted_leads_v1";
export const DELETED_SITES_CACHE_KEY = "sitescout_deleted_sites_v1";
export const OFFLINE_SEARCH_CACHE_KEY = "sitescout_search_cache_v1";

// In-memory runtime persistence registries for testing, node execution, and fast cache
const memoryBusinessStore = new Map<string, Business>();
const memoryDeletedTombstones = new Map<string, LeadTombstone>();
const memoryDeletedSiteIds = new Set<string>();

/**
 * Clears the in-memory and local storage store (for QA testing and cache resets).
 */
export function clearBusinessPersistenceStore(): void {
  memoryBusinessStore.clear();
  memoryDeletedTombstones.clear();
  memoryDeletedSiteIds.clear();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(BUSINESS_CACHE_KEY);
      localStorage.removeItem(DELETED_LEADS_CACHE_KEY);
      localStorage.removeItem(DELETED_SITES_CACHE_KEY);
    }
  } catch (err) {
    // Non-fatal
  }
}

export function isDemoRecord(b: any): boolean {
  if (!b) return false;
  if (b.isDemo === true) return true;
  if (b.dataType === "demo") return true;
  if (typeof b.id === "string" && b.id.startsWith("demo-")) return true;
  if (b.verificationState === "DEMO") return true;
  if (b.evidence?.verificationStatus === "sample_demo") return true;
  return false;
}

/**
 * Retrieves all active deleted-lead tombstones from memory & localStorage.
 */
export function getDeletedLeadTombstones(): LeadTombstone[] {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(DELETED_LEADS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((t: LeadTombstone) => {
            if (t && t.tombstoneId && !memoryDeletedTombstones.has(t.tombstoneId)) {
              memoryDeletedTombstones.set(t.tombstoneId, t);
            }
          });
        }
      }
    }
  } catch (err) {
    // Non-fatal
  }
  return Array.from(memoryDeletedTombstones.values());
}

function setDeletedLeadTombstonesLocal(tombstones: LeadTombstone[]): void {
  try {
    const map = new Map<string, LeadTombstone>();
    tombstones.forEach(t => {
      if (t && t.tombstoneId) {
        map.set(t.tombstoneId, t);
        memoryDeletedTombstones.set(t.tombstoneId, t);
      }
    });
    const list = Array.from(map.values()).slice(-1000);
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DELETED_LEADS_CACHE_KEY, JSON.stringify(list));
    }
  } catch (err) {
    // Non-fatal
  }
}

export async function addDeletedLeadTombstone(
  tombstone: LeadTombstone,
  userId?: string
): Promise<void> {
  if (!tombstone || !tombstone.tombstoneId) return;
  const current = getDeletedLeadTombstones();
  setDeletedLeadTombstonesLocal([...current, tombstone]);

  if (db && auth.currentUser && userId && !userId.startsWith("preview_") && !userId.startsWith("demo-")) {
    try {
      const payload: Record<string, any> = { ...tombstone };
      Object.keys(payload).forEach(k => {
        if (payload[k] === undefined) delete payload[k];
      });
      await setDoc(doc(db, "users", userId, "deletedLeads", tombstone.tombstoneId), payload, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${userId}/deletedLeads/${tombstone.tombstoneId}`);
    }
  }
}

export async function fetchDeletedLeadTombstones(userId?: string): Promise<LeadTombstone[]> {
  const local = getDeletedLeadTombstones();
  if (!userId || !db || !auth.currentUser || userId.startsWith("preview_") || userId.startsWith("demo-")) {
    return local;
  }

  try {
    const snap = await getDocs(collection(db, "users", userId, "deletedLeads"));
    const remote: LeadTombstone[] = [];
    snap.forEach(d => {
      const data = d.data() as LeadTombstone;
      if (data && data.tombstoneId) remote.push(data);
    });
    if (remote.length > 0) {
      setDeletedLeadTombstonesLocal([...local, ...remote]);
    }
    return getDeletedLeadTombstones();
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to fetch remote deletedLeads tombstones:", err);
    return local;
  }
}

export function purgeDeletedLeadsFromOfflineSearchCache(tombstones: LeadTombstone[]): void {
  if (!tombstones || tombstones.length === 0) return;
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(OFFLINE_SEARCH_CACHE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw);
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
    localStorage.setItem(OFFLINE_SEARCH_CACHE_KEY, JSON.stringify(cleaned));
  } catch (err) {
    // Non-fatal
  }
}

/**
 * Deleted Site Tombstones (ensures deleted website previews remain deleted across reloads/devices)
 */
export function getDeletedSiteIds(): Set<string> {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(DELETED_SITES_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach(id => {
            if (typeof id === "string" && id.trim()) memoryDeletedSiteIds.add(id.trim());
          });
        }
      }
    }
  } catch (err) {
    // Non-fatal
  }
  return new Set(memoryDeletedSiteIds);
}

function saveDeletedSiteIdsLocal(ids: Set<string>): void {
  try {
    ids.forEach(id => memoryDeletedSiteIds.add(id));
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DELETED_SITES_CACHE_KEY, JSON.stringify(Array.from(memoryDeletedSiteIds)));
    }
  } catch (err) {
    // Non-fatal
  }
}

export async function fetchDeletedSiteIds(userId?: string): Promise<Set<string>> {
  const local = getDeletedSiteIds();
  if (!userId || !db || !auth.currentUser || userId.startsWith("preview_") || userId.startsWith("demo-")) {
    return local;
  }

  try {
    const snap = await getDocs(collection(db, "users", userId, "deletedSites"));
    snap.forEach(d => {
      const data = d.data() as { siteId?: string };
      const id = data?.siteId || d.id;
      if (id) local.add(id);
    });
    saveDeletedSiteIdsLocal(local);
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to fetch deletedSites tombstones:", err);
  }
  return local;
}

export async function deleteSiteRecord(
  siteId: string,
  userId?: string,
  previewToken?: string
): Promise<{ success: boolean }> {
  if (!siteId) return { success: false };

  const deletedSet = getDeletedSiteIds();
  deletedSet.add(siteId);
  saveDeletedSiteIdsLocal(deletedSet);

  try {
    if (typeof localStorage !== "undefined") {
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
  } catch (err) {
    // Non-fatal
  }

  if (db && auth.currentUser && userId && !userId.startsWith("preview_") && !userId.startsWith("demo-")) {
    try {
      await setDoc(doc(db, "users", userId, "deletedSites", siteId), {
        siteId,
        deletedAt: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${userId}/deletedSites/${siteId}`);
    }

    try {
      await deleteDoc(doc(db, "sites", siteId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `sites/${siteId}`);
    }

    try {
      await deleteDoc(doc(db, "publicPreviews", siteId));
    } catch (err) {
      // Non-fatal if doc didn't exist at sites ID
    }

    if (previewToken && previewToken !== siteId) {
      try {
        await deleteDoc(doc(db, "publicPreviews", previewToken));
      } catch (err) {
        // Non-fatal
      }
    }
  }

  return { success: true };
}

/**
 * Retrieves the local storage business cache safely in browser environments.
 * Permanently filters out synthetic/demo records, tombstoned deleted leads, and collapses duplicates.
 */
export function getLocalBusinessCache(): Business[] {
  const tombstones = getDeletedLeadTombstones();
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(BUSINESS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          // Permanently purge demo records & tombstoned deleted leads
          const activeOnly = filterOutDeletedLeads(
            parsed.filter(b => !isDemoRecord(b)),
            tombstones
          );
          const deduped = deduplicateAndIngestBusinesses([], activeOnly).consolidated;
          if (deduped.length !== parsed.length) {
            localStorage.setItem(BUSINESS_CACHE_KEY, JSON.stringify(deduped));
          }
          // Sync memory store
          for (const [id, record] of memoryBusinessStore.entries()) {
            if (isDemoRecord(record) || matchesLeadTombstone(record, tombstones)) {
              memoryBusinessStore.delete(id);
            }
          }
          deduped.forEach(b => {
            if (b.id && !memoryBusinessStore.has(b.id)) {
              memoryBusinessStore.set(b.id, b);
            }
          });
          return deduped;
        }
      }
    }
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to read local storage cache:", err);
  }
  const memActive = filterOutDeletedLeads(
    Array.from(memoryBusinessStore.values()).filter(b => !isDemoRecord(b)),
    tombstones
  );
  return deduplicateAndIngestBusinesses([], memActive).consolidated;
}

/**
 * Updates the local storage business cache safely, strictly ensuring no demo, deleted, or duplicate leads remain.
 */
export function setLocalBusinessCache(businesses: Business[]): void {
  const tombstones = getDeletedLeadTombstones();
  try {
    const activeOnly = filterOutDeletedLeads(
      businesses.filter(b => !isDemoRecord(b)),
      tombstones
    );
    const deduped = deduplicateAndIngestBusinesses([], activeOnly).consolidated;
    memoryBusinessStore.clear();
    deduped.forEach(b => {
      if (b.id) memoryBusinessStore.set(b.id, b);
    });
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(BUSINESS_CACHE_KEY, JSON.stringify(deduped));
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
  rejectInvalidData?: boolean;
  allowRestoreDeleted?: boolean;
}

export interface SaveBusinessResult {
  success: boolean;
  business: Business;
  isNew: boolean;
  persistedToFirestore: boolean;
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

  // 1. Name requirement
  const rawName = input.name || (input as any).businessName;
  if (isNew && (!rawName || typeof rawName !== "string" || rawName.trim().length === 0)) {
    errors.push("Invalid business record: Business name is required for creation");
  } else if (rawName !== undefined && (typeof rawName !== "string" || rawName.trim().length === 0)) {
    errors.push("Invalid business record: Business name cannot be empty");
  }

  // 2. Numeric Range & Bounds Validation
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

  // 3. Enum Values Validation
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

  // 4. Immutability & Identity Validation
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
 * - Blocks saving leads that were previously deleted (tombstone check).
 * - Guarantees deterministic identity & canonical duplicate collapse.
 * - Merges with existing record if already present to preserve evidence, ownership, and activity history.
 * - Enforces concurrency protection: Prevents stale updates from silently overwriting newer data.
 * - Persists to Firestore `/businesses/{business.id}`.
 * - Synchronizes memory and local storage caches.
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

  // 1. Resolve deterministic identity
  const identity = resolveDeterministicBusinessId(businessInput);
  let targetId = identity.businessId;

  // 1B. Reject previously deleted leads unless explicitly restored
  if (!options?.allowRestoreDeleted) {
    const tombstones = getDeletedLeadTombstones();
    if (matchesLeadTombstone(businessInput, tombstones)) {
      return {
        success: false,
        business: businessInput as Business,
        isNew: false,
        persistedToFirestore: false,
        error: "Lead was previously deleted"
      };
    }
  }

  // 2. Lookup existing record across caches (by ID OR canonical entity match) and Firestore
  let existingRecord: Business | null = memoryBusinessStore.get(targetId) || null;
  if (!existingRecord && businessInput.id) {
    existingRecord = memoryBusinessStore.get(businessInput.id) || null;
  }

  const cachedList = getLocalBusinessCache();
  if (!existingRecord) {
    existingRecord = cachedList.find(b => b.id === targetId || b.id === businessInput.id) || null;
  }
  if (!existingRecord) {
    const canonicalMatch = matchBusinessRecord(businessInput, cachedList);
    if (canonicalMatch.matched && canonicalMatch.matchedBusiness) {
      existingRecord = canonicalMatch.matchedBusiness;
      targetId = existingRecord.id;
    }
  }

  // If not found in cache and Firestore is online, check remote
  const isDemo = businessInput.isDemo === true || (typeof targetId === "string" && targetId.startsWith("demo-"));
  if (!existingRecord && db && !isDemo && auth.currentUser && !userId?.startsWith("preview_")) {
    try {
      const snap = await getDoc(doc(db, "businesses", targetId));
      if (snap.exists()) {
        existingRecord = snap.data() as Business;
        memoryBusinessStore.set(targetId, existingRecord);
      }
    } catch (e) {
      // Non-fatal if offline
    }
  }

  const isNew = !existingRecord;

  // 3. Enforce Record Validation
  const validationInput = existingRecord && existingRecord.id !== businessInput.id
    ? { ...businessInput, id: existingRecord.id }
    : businessInput;
  const validation = validateBusinessRecord(validationInput, isNew, existingRecord);
  if (!validation.valid) {
    const errorMsg = validation.errors.join("; ");
    if (options?.rejectInvalidData !== false) {
      throw new Error(errorMsg);
    }
  }

  // 4. Concurrency Check: If enforceConcurrencyLock is set, check expected timestamp or version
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
    userId: userId || businessInput.userId,
    ownerId: userId || businessInput.ownerId,
    createdAt: businessInput.createdAt || now,
    updatedAt: now,
    version: 1
  };

  // Merge incoming data over base object safely (preserves evidence, ownership, lifecycle milestones)
  const mergedBusiness: Business = mergeBusinessRecords(baseObject, {
    ...businessInput,
    id: targetId,
    updatedAt: now
  });

  if (userId) {
    if (!mergedBusiness.userId) mergedBusiness.userId = userId;
    if (!mergedBusiness.ownerId) mergedBusiness.ownerId = userId;
  }

  // 6. Persist to Firestore first if active
  let persistedToFirestore = false;
  let firestoreError: string | undefined;

  if (db && !isDemo && auth.currentUser && !userId?.startsWith("preview_")) {
    try {
      const docPayload: Record<string, any> = { ...mergedBusiness };
      Object.keys(docPayload).forEach(key => {
        if (docPayload[key] === undefined) delete docPayload[key];
      });

      await setDoc(doc(db, "businesses", targetId), docPayload, { merge: true });
      persistedToFirestore = true;
    } catch (err: any) {
      firestoreError = err.message || String(err);
      console.warn(`[BusinessPersistence] Firestore write error for ${targetId}:`, firestoreError);
      if (options?.throwOnFirestoreError) {
        throw new Error(`Firestore persistence failed: ${firestoreError}`);
      }
    }
  }

  // 7. Update In-Memory & Local Storage Cache after validation & persistence checks
  memoryBusinessStore.set(targetId, mergedBusiness);
  const currentCache = getLocalBusinessCache().filter(b => b.id !== targetId && b.id !== businessInput.id);
  currentCache.unshift(mergedBusiness);
  setLocalBusinessCache(currentCache);

  return {
    success: true,
    business: mergedBusiness,
    isNew,
    persistedToFirestore,
    error: firestoreError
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
  const tombstones = getDeletedLeadTombstones();

  // 1. Check memory store
  if (memoryBusinessStore.has(businessId)) {
    const mem = memoryBusinessStore.get(businessId)!;
    if (matchesLeadTombstone(mem, tombstones)) return null;
    return mem;
  }

  // 2. Check local storage cache
  const cachedList = getLocalBusinessCache();
  const cached = cachedList.find(b => b.id === businessId);
  if (cached) {
    memoryBusinessStore.set(businessId, cached);
    return cached;
  }

  // 3. Query Firestore if active
  if (db && !businessId.startsWith("demo-") && auth.currentUser && !userId?.startsWith("preview_")) {
    try {
      const snap = await getDoc(doc(db, "businesses", businessId));
      if (snap.exists()) {
        const data = snap.data() as Business;
        if (matchesLeadTombstone(data, tombstones)) {
          return null;
        }
        memoryBusinessStore.set(businessId, data);
        const updatedCache = cachedList.filter(b => b.id !== businessId);
        updatedCache.unshift(data);
        setLocalBusinessCache(updatedCache);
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
 * Reconciles remote Firestore leads with local cache using canonical entity matching,
 * while strictly suppressing tombstoned deleted leads across sessions and devices.
 */
export async function fetchUserBusinesses(userId?: string): Promise<Business[]> {
  const tombstones = await fetchDeletedLeadTombstones(userId);
  const cachedList = filterOutDeletedLeads(getLocalBusinessCache(), tombstones);

  if (!userId || !db || !auth.currentUser || userId.startsWith("preview_") || userId.startsWith("demo-")) {
    return cachedList;
  }

  try {
    const q = query(collection(db, "businesses"), where("userId", "==", userId));
    const snap = await getDocs(q);
    const remoteRaw: Business[] = [];
    const staleRemoteIds: string[] = [];

    snap.forEach(d => {
      const biz = d.data() as Business;
      if (isDemoRecord(biz)) return;
      if (matchesLeadTombstone(biz, tombstones)) {
        staleRemoteIds.push(biz.id || d.id);
        return;
      }
      remoteRaw.push(biz);
    });

    // Background clean up any tombstoned documents still present remotely
    if (staleRemoteIds.length > 0) {
      staleRemoteIds.forEach(staleId => {
        deleteDoc(doc(db, "businesses", staleId)).catch(() => {});
      });
    }

    if (remoteRaw.length > 0 || cachedList.length > 0) {
      // Collapse duplicates within remote first, then reconcile local cache preserving newer timestamps per entity
      const remoteConsolidated = deduplicateAndIngestBusinesses([], remoteRaw, { defaultUserId: userId }).consolidated;
      const mergedList = [...remoteConsolidated];

      for (const localBiz of cachedList) {
        const match = matchBusinessRecord(localBiz, mergedList);
        if (match.matched && match.matchedBusiness) {
          const idx = mergedList.findIndex(b => b.id === match.matchedBusiness!.id);
          if (idx !== -1) {
            const remoteBiz = mergedList[idx];
            const localTime = localBiz.updatedAt ? new Date(localBiz.updatedAt).getTime() : 0;
            const remoteTime = remoteBiz.updatedAt ? new Date(remoteBiz.updatedAt).getTime() : 0;
            mergedList[idx] = remoteTime > localTime
              ? mergeBusinessRecords(localBiz, remoteBiz)
              : mergeBusinessRecords(remoteBiz, localBiz);
          }
        } else {
          mergedList.push(localBiz);
        }
      }

      const finalConsolidated = filterOutDeletedLeads(
        deduplicateAndIngestBusinesses([], mergedList, { defaultUserId: userId }).consolidated,
        tombstones
      );
      setLocalBusinessCache(finalConsolidated);
      return finalConsolidated;
    }
  } catch (err) {
    console.warn("[BusinessPersistence] Failed to fetch remote businesses, using cache:", err);
  }

  return cachedList;
}

/**
 * 4. Authoritative Business Deletion
 * Permanently tombstones the lead (locally and in Firestore /users/{uid}/deletedLeads),
 * purges matching records & duplicate variants from caches and offline search cache,
 * and deletes the Firestore /businesses record.
 */
export async function deleteBusinessRecord(
  businessId: string,
  userId?: string,
  options?: {
    throwOnFirestoreError?: boolean;
    businessRecord?: Partial<Business>;
    skipTombstone?: boolean;
  }
): Promise<{ success: boolean; error?: string }> {
  if (!businessId) return { success: false, error: "Missing businessId" };

  // Capture full snapshot before deletion so tombstone covers phone/domain/email/address variants
  const existingSnapshot: Partial<Business> =
    memoryBusinessStore.get(businessId) ||
    getLocalBusinessCache().find(b => b.id === businessId) ||
    options?.businessRecord ||
    { id: businessId };

  const snapshotWithId: Partial<Business> & { id?: string } = {
    ...existingSnapshot,
    id: businessId
  };

  let tombstonesToPurge: LeadTombstone[] = [];
  if (!options?.skipTombstone) {
    const primaryTombstone = buildLeadTombstone(snapshotWithId);
    tombstonesToPurge.push(primaryTombstone);
    await addDeletedLeadTombstone(primaryTombstone, userId);

    // If snapshot came from cache AND caller passed a slightly richer record, also tombstone caller snapshot
    if (options?.businessRecord && options.businessRecord !== existingSnapshot) {
      const extraTombstone = buildLeadTombstone({ ...options.businessRecord, id: businessId });
      if (extraTombstone.tombstoneId !== primaryTombstone.tombstoneId) {
        tombstonesToPurge.push(extraTombstone);
        await addDeletedLeadTombstone(extraTombstone, userId);
      }
    }
  }

  // Purge exact ID + any matching canonical duplicates from memory & local storage cache
  const matchedIdsToDelete = new Set<string>([businessId]);
  const allCached = getLocalBusinessCache();
  for (const cached of allCached) {
    if (
      cached.id === businessId ||
      (tombstonesToPurge.length > 0 && matchesLeadTombstone(cached, tombstonesToPurge))
    ) {
      matchedIdsToDelete.add(cached.id);
    }
  }

  for (const idToPurge of matchedIdsToDelete) {
    memoryBusinessStore.delete(idToPurge);
  }

  const remainingCache = allCached.filter(b => !matchedIdsToDelete.has(b.id));
  setLocalBusinessCache(remainingCache);

  if (tombstonesToPurge.length > 0) {
    purgeDeletedLeadsFromOfflineSearchCache(tombstonesToPurge);
  }

  // Remove from Firestore
  let firestoreError: string | undefined;
  if (db && !businessId.startsWith("demo-") && auth.currentUser && !userId?.startsWith("preview_")) {
    for (const idToDelete of matchedIdsToDelete) {
      if (idToDelete.startsWith("demo-")) continue;
      try {
        await deleteDoc(doc(db, "businesses", idToDelete));
      } catch (err: any) {
        firestoreError = err.message || "Firestore deletion failed";
        handleFirestoreError(err, OperationType.DELETE, `businesses/${idToDelete}`);
        if (options?.throwOnFirestoreError) {
          return { success: false, error: firestoreError };
        }
      }
    }
  }

  return { success: true, error: firestoreError };
}

/**
 * 5. Ingest & Persist Batch
 * Authoritative single entry point for search results, CSV imports, and CRM sync records.
 * Strictly excludes demo records and permanently deleted (tombstoned) leads, and eliminates all duplicates.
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
  const tombstones = getDeletedLeadTombstones();
  const realActiveCandidates = filterOutDeletedLeads(
    incomingCandidates.filter(c => !isDemoRecord(c)),
    tombstones
  );
  const currentList = filterOutDeletedLeads(getLocalBusinessCache(), tombstones);
  const ingestion = deduplicateAndIngestBusinesses(currentList, realActiveCandidates, { defaultUserId: userId });

  // Update memory and local cache immediately
  setLocalBusinessCache(ingestion.consolidated);

  let persistedCount = 0;
  let failedCount = 0;

  // Persist new and updated businesses through the canonical persistence layer
  for (const biz of [...ingestion.added, ...ingestion.updated]) {
    try {
      const res = await saveBusinessRecord(biz, userId);
      if (res.success) persistedCount++;
      else failedCount++;
    } catch (err) {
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
