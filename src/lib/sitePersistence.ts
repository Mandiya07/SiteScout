import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where
} from "firebase/firestore";
import { db, auth } from "./firebase";
import { sanitizePublicPreview } from "./security";
import type {
  GeneratedSite,
  PersistenceSaveResult,
  Proposal,
  SaveState,
  UserAppPreferences
} from "../types";
import {
  assertRecordOwnership,
  detectConcurrencyConflict,
  enqueuePendingSync,
  getActiveSessionUid,
  getPersistenceRemoteAdapter,
  hasSessionLifecycleStarted,
  isOfflineError,
  readScopedStorageJSON,
  registerPendingSyncExecutor,
  removePendingSyncItem,
  removeScopedStorageKey,
  writeScopedStorageJSON
} from "./persistenceSync";
import { getDeletedSiteIds } from "./businessPersistence";
import { isSimulatedBusinessRecord } from "./businessTruth";

export const USER_SITES_BASE_KEY = "sitescout_user_sites";
export const SITE_ITEM_BASE_PREFIX = "site_";
export const UNCONFIRMED_DRAFT_BASE_PREFIX = "sitescout_unconfirmed_site_draft_";
export const USER_PREFS_BASE_KEY = "sitescout_user_preferences_v1";

export interface UnconfirmedSiteDraft {
  site: GeneratedSite;
  ownerUid: string;
  baseVersion?: number;
  baseUpdatedAt?: string;
  savedAt: string;
}

function stripUndefined<T extends Record<string, any>>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function resolveSiteOwnerUid(explicitUid?: string | null): string | null {
  if (typeof explicitUid === "string" && explicitUid.trim().length > 0) {
    return explicitUid.trim();
  }
  const active = getActiveSessionUid();
  if (active) return active;
  if (hasSessionLifecycleStarted()) return null;
  return auth?.currentUser?.uid || null;
}

export function getUnconfirmedSiteDraft(
  siteId: string,
  uid?: string | null
): UnconfirmedSiteDraft | null {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid || !siteId) return null;
  const draft = readScopedStorageJSON<UnconfirmedSiteDraft>(
    `${UNCONFIRMED_DRAFT_BASE_PREFIX}${siteId}`,
    ownerUid
  );
  if (!draft || draft.ownerUid !== ownerUid || !draft.site) return null;
  return draft;
}

export function saveUnconfirmedSiteDraft(
  site: GeneratedSite,
  uid: string,
  meta?: { baseVersion?: number; baseUpdatedAt?: string }
): void {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid || !site?.id) return;
  const draft: UnconfirmedSiteDraft = {
    site,
    ownerUid,
    baseVersion: meta?.baseVersion ?? site.version,
    baseUpdatedAt: meta?.baseUpdatedAt ?? site.updatedAt,
    savedAt: new Date().toISOString()
  };
  writeScopedStorageJSON(`${UNCONFIRMED_DRAFT_BASE_PREFIX}${site.id}`, draft, ownerUid);
}

export function clearUnconfirmedSiteDraft(siteId: string, uid?: string | null): void {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid || !siteId) return;
  removeScopedStorageKey(`${UNCONFIRMED_DRAFT_BASE_PREFIX}${siteId}`, ownerUid);
}

export function getLocalUserSites(uid?: string | null): GeneratedSite[] {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid) return [];
  const deleted = getDeletedSiteIds(ownerUid);
  const raw = readScopedStorageJSON<GeneratedSite[]>(USER_SITES_BASE_KEY, ownerUid);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s) =>
      s &&
      typeof s.id === "string" &&
      !deleted.has(s.id) &&
      assertRecordOwnership(s, ownerUid, { allowAssignedClient: true })
  );
}

export function setLocalUserSites(sites: GeneratedSite[], uid: string): void {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid) return;
  const deleted = getDeletedSiteIds(ownerUid);
  const filtered = (sites || []).filter(
    (s) =>
      s &&
      typeof s.id === "string" &&
      !deleted.has(s.id) &&
      assertRecordOwnership(s, ownerUid, { allowAssignedClient: true })
  );
  writeScopedStorageJSON(USER_SITES_BASE_KEY, filtered, ownerUid);
  filtered.forEach((s) => {
    writeScopedStorageJSON(`${SITE_ITEM_BASE_PREFIX}${s.id}`, s, ownerUid);
  });
}

export function getCachedSiteById(siteId: string, uid?: string | null): GeneratedSite | null {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid || !siteId) return null;
  const deleted = getDeletedSiteIds(ownerUid);
  if (deleted.has(siteId)) return null;

  const direct = readScopedStorageJSON<GeneratedSite>(`${SITE_ITEM_BASE_PREFIX}${siteId}`, ownerUid);
  if (direct && assertRecordOwnership(direct, ownerUid, { allowAssignedClient: true })) return direct;

  const all = getLocalUserSites(ownerUid);
  return all.find((s) => s.id === siteId || s.previewToken === siteId) || null;
}

export function resolveDraftVsServer(
  localDraft: UnconfirmedSiteDraft | null,
  serverSite: GeneratedSite | null
): {
  status: "MATCH" | "LOCAL_AHEAD" | "CONFLICT" | "SERVER_ONLY" | "NONE";
  resolvedSite: GeneratedSite | null;
  hasConflict: boolean;
} {
  if (!localDraft && !serverSite) {
    return { status: "NONE", resolvedSite: null, hasConflict: false };
  }
  if (!localDraft && serverSite) {
    return { status: "SERVER_ONLY", resolvedSite: serverSite, hasConflict: false };
  }
  if (localDraft && !serverSite) {
    return { status: "LOCAL_AHEAD", resolvedSite: localDraft.site, hasConflict: false };
  }

  const draft = localDraft!;
  const remote = serverSite!;
  const serverAdvanced = detectConcurrencyConflict({
    localBaseVersion: draft.baseVersion,
    localBaseUpdatedAt: draft.baseUpdatedAt,
    remoteVersion: remote.version,
    remoteUpdatedAt: remote.updatedAt
  });

  if (serverAdvanced) {
    return { status: "CONFLICT", resolvedSite: remote, hasConflict: true };
  }

  return { status: "LOCAL_AHEAD", resolvedSite: draft.site, hasConflict: false };
}

/**
 * Authoritative website project & draft save with explicit confirmation,
 * ownership checks, concurrency detection, and pending sync queuing.
 */
export async function saveWebsiteProject(
  site: GeneratedSite,
  uid?: string | null,
  options?: {
    expectedVersion?: number;
    expectedUpdatedAt?: string;
    forceOverwrite?: boolean;
    requireRemoteConfirmation?: boolean;
  }
): Promise<PersistenceSaveResult<GeneratedSite>> {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid) {
    return {
      success: false,
      saveState: "SAVE_FAILED",
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      error: "Authentication required to save website project."
    };
  }

  if (!site || typeof site !== "object" || !site.id) {
    return {
      success: false,
      saveState: "SAVE_FAILED",
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      error: "Invalid website project payload: missing site id."
    };
  }

  if (!assertRecordOwnership(site, ownerUid, { allowAssignedClient: true })) {
    return {
      success: false,
      saveState: "SAVE_FAILED",
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      error: `Unauthorized: Website ${site.id} belongs to another account.`
    };
  }

  const now = new Date().toISOString();
  const baseVersion = options?.expectedVersion ?? site.version ?? 0;
  const baseUpdatedAt = options?.expectedUpdatedAt ?? site.updatedAt;

  // Persist unconfirmed local draft BEFORE attempting network save so refresh/error cannot discard edits
  saveUnconfirmedSiteDraft(site, ownerUid, {
    baseVersion: baseVersion || undefined,
    baseUpdatedAt
  });

  const adapter = getPersistenceRemoteAdapter();

  // Remote concurrency check against latest server state when available
  if (!options?.forceOverwrite && (options?.expectedVersion !== undefined || options?.expectedUpdatedAt !== undefined)) {
    let remoteSite: GeneratedSite | null = null;
    try {
      if (adapter?.loadSite) {
        remoteSite = await adapter.loadSite(ownerUid, site.id);
      } else if (db && auth?.currentUser && auth.currentUser.uid === ownerUid) {
        const snap = await getDoc(doc(db, "sites", site.id));
        if (snap.exists()) {
          remoteSite = snap.data() as GeneratedSite;
        }
      }
    } catch {
      // Offline / transient check skipped; local concurrency check below still runs
    }

    if (!remoteSite) {
      remoteSite = getCachedSiteById(site.id, ownerUid);
    }

    if (
      remoteSite &&
      detectConcurrencyConflict({
        localBaseVersion: baseVersion,
        localBaseUpdatedAt: baseUpdatedAt,
        remoteVersion: remoteSite.version,
        remoteUpdatedAt: remoteSite.updatedAt
      })
    ) {
      return {
        success: false,
        saveState: "SAVE_FAILED",
        persistedToFirestore: false,
        persistedLocally: true,
        queuedForSync: false,
        concurrencyConflict: true,
        remoteVersion: remoteSite.version,
        remoteUpdatedAt: remoteSite.updatedAt,
        error: `Concurrency conflict: A newer version (v${remoteSite.version || 1}) exists on the server. Reload or confirm overwrite.`,
        data: remoteSite
      };
    }
  }

  const nextVersion = Math.max((site.version || 0) + 1, 1);
  const preparedSite: GeneratedSite = {
    ...site,
    ownerId: site.ownerId || ownerUid,
    userId: site.userId || ownerUid,
    createdAt: site.createdAt || now,
    updatedAt: now,
    lastEditedAt: now,
    version: nextVersion,
    currentVersion: nextVersion
  };

  let persistedToFirestore = false;
  let remoteAttempted = false;
  let remoteError: string | undefined;
  let offlineDetected = typeof navigator !== "undefined" && navigator.onLine === false;
  const isSimulatedSite =
    isSimulatedBusinessRecord(preparedSite) || preparedSite.isDemo === true;

  if (adapter?.saveSite && !isSimulatedSite) {
    remoteAttempted = true;
    try {
      const adapterRes = await adapter.saveSite(ownerUid, preparedSite, {
        forceOverwrite: options?.forceOverwrite
      });
      if (adapterRes && typeof adapterRes === "object") {
        if (adapterRes.version) {
          preparedSite.version = adapterRes.version;
          preparedSite.currentVersion = adapterRes.version;
        }
        if (adapterRes.updatedAt) {
          preparedSite.updatedAt = adapterRes.updatedAt;
        }
      }
      persistedToFirestore = true;
    } catch (err: any) {
      remoteError = err?.message || String(err);
      offlineDetected = isOfflineError(err);
    }
  } else if (db && auth?.currentUser && auth.currentUser.uid === ownerUid && !isSimulatedSite) {
    remoteAttempted = true;
    try {
      const isDirectOwner = preparedSite.ownerId === ownerUid || preparedSite.userId === ownerUid;
      const savedSitePayload: GeneratedSite = {
        ...preparedSite,
        saveState: "SAVED",
        lastSavedAt: now
      };
      const cleanPayload = stripUndefined(savedSitePayload);
      await setDoc(doc(db, "sites", preparedSite.id), cleanPayload, { merge: true });

      const previewKey = preparedSite.previewToken || preparedSite.id;
      const cleanPreview = sanitizePublicPreview(savedSitePayload);
      await setDoc(doc(db, "publicPreviews", previewKey), stripUndefined(cleanPreview), { merge: true });
      if (previewKey !== preparedSite.id) {
        await setDoc(doc(db, "publicPreviews", preparedSite.id), stripUndefined(cleanPreview), { merge: true });
      }

      if (isDirectOwner && preparedSite.proposal?.id) {
        await setDoc(
          doc(db, "proposals", preparedSite.proposal.id),
          stripUndefined({
            ...preparedSite.proposal,
            siteId: preparedSite.id,
            ownerId: ownerUid,
            userId: ownerUid,
            updatedAt: now
          }),
          { merge: true }
        );
      }

      persistedToFirestore = true;
    } catch (err: any) {
      remoteError = err?.message || String(err);
      offlineDetected = isOfflineError(err);
      console.warn(`[SitePersistence] Firestore save failed for ${preparedSite.id}:`, remoteError);
    }
  }

  let saveState: SaveState;
  let queuedForSync = false;

  if (persistedToFirestore) {
    saveState = "SAVED";
    preparedSite.saveState = "SAVED";
    preparedSite.lastSavedAt = now;
    preparedSite.syncError = undefined;
    clearUnconfirmedSiteDraft(preparedSite.id, ownerUid);
    removePendingSyncItem(ownerUid, "site", preparedSite.id);
  } else {
    saveState = offlineDetected || !remoteAttempted ? "SYNC_PENDING" : "SAVE_FAILED";
    preparedSite.saveState = saveState;
    preparedSite.syncError = remoteError || (offlineDetected ? "Device offline" : "Pending cloud sync");
    enqueuePendingSync({
      entityType: "site",
      entityId: preparedSite.id,
      ownerUid,
      operation: "upsert",
      payload: preparedSite,
      lastError: preparedSite.syncError,
      status: offlineDetected || !remoteAttempted ? "SYNC_PENDING" : "SYNC_FAILED"
    });
    queuedForSync = true;
  }

  // Update UID-scoped site caches while retaining accurate saveState (never falsely "SAVED")
  const existingList = getLocalUserSites(ownerUid);
  const nextList = [preparedSite, ...existingList.filter((s) => s.id !== preparedSite.id)];
  setLocalUserSites(nextList, ownerUid);

  const failedRemote =
    (remoteAttempted && !persistedToFirestore) ||
    Boolean(options?.requireRemoteConfirmation && !persistedToFirestore);

  return {
    success: !failedRemote,
    saveState,
    persistedToFirestore,
    persistedLocally: true,
    queuedForSync,
    lastSavedAt: persistedToFirestore ? now : site.lastSavedAt,
    error: remoteError || (failedRemote ? "Cloud confirmation unavailable" : undefined),
    data: preparedSite
  };
}

export async function loadUserWebsiteProjects(uid: string): Promise<GeneratedSite[]> {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid) return [];

  const deletedSet = getDeletedSiteIds(ownerUid);
  const localCached = getLocalUserSites(ownerUid);
  const adapter = getPersistenceRemoteAdapter();
  let remoteSites: GeneratedSite[] = [];

  try {
    if (adapter?.loadSites) {
      remoteSites = await adapter.loadSites(ownerUid);
    } else if (db && auth?.currentUser && auth.currentUser.uid === ownerUid) {
      const qOwned = query(collection(db, "sites"), where("ownerId", "==", ownerUid));
      const snapOwned = await getDocs(qOwned);
      const seenIds = new Set<string>();
      snapOwned.forEach((d) => {
        const s = d.data() as GeneratedSite;
        if (s && s.id) {
          seenIds.add(s.id);
          remoteSites.push(s);
        }
      });

      try {
        const qAssigned = query(
          collection(db, "sites"),
          where("clientPortalConfig.assignedClientUids", "array-contains", ownerUid)
        );
        const snapAssigned = await getDocs(qAssigned);
        snapAssigned.forEach((d) => {
          const s = d.data() as GeneratedSite;
          if (s && s.id && !seenIds.has(s.id)) {
            seenIds.add(s.id);
            remoteSites.push(s);
          }
        });
      } catch {
        // Ignore if assigned client query index or permission is restricted for this session
      }
    } else {
      return localCached;
    }
  } catch (err) {
    console.warn("[SitePersistence] Remote site load failed, returning UID-scoped local cache:", err);
    return localCached;
  }

  const mergedMap = new Map<string, GeneratedSite>();
  for (const s of remoteSites) {
    if (!s?.id || deletedSet.has(s.id) || !assertRecordOwnership(s, ownerUid, { allowAssignedClient: true })) continue;
    mergedMap.set(s.id, { ...s, saveState: s.saveState || "SAVED" });
  }

  // Reconcile any unconfirmed local edits or pending sync items without losing work
  for (const local of localCached) {
    if (!local?.id || deletedSet.has(local.id) || !assertRecordOwnership(local, ownerUid, { allowAssignedClient: true })) continue;
    const draft = getUnconfirmedSiteDraft(local.id, ownerUid);
    const remote = mergedMap.get(local.id) || null;
    if (draft) {
      const res = resolveDraftVsServer(draft, remote);
      if (res.status === "LOCAL_AHEAD" && res.resolvedSite) {
        mergedMap.set(local.id, { ...res.resolvedSite, saveState: "SYNC_PENDING" });
        continue;
      }
    }
    if (!remote) {
      mergedMap.set(local.id, local);
    } else if (
      (local.saveState === "SYNC_PENDING" || local.saveState === "SAVE_FAILED" || local.saveState === "SYNC_FAILED") &&
      (local.version || 0) >= (remote.version || 0)
    ) {
      mergedMap.set(local.id, local);
    }
  }

  const result = Array.from(mergedMap.values()).sort(
    (a, b) => Date.parse(b.updatedAt || b.createdAt || "0") - Date.parse(a.updatedAt || a.createdAt || "0")
  );
  setLocalUserSites(result, ownerUid);
  return result;
}

export async function saveProposalRecord(
  proposal: Proposal,
  uid?: string | null,
  siteId?: string
): Promise<PersistenceSaveResult<Proposal>> {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid || !proposal?.id) {
    return {
      success: false,
      saveState: "SAVE_FAILED",
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      error: "Valid user session and proposal ID are required."
    };
  }

  const now = new Date().toISOString();
  const payload = {
    ...proposal,
    siteId: siteId || (proposal as any).siteId,
    ownerId: ownerUid,
    userId: ownerUid,
    updatedAt: now
  };

  writeScopedStorageJSON(`sitescout_proposal_${proposal.id}`, payload, ownerUid);

  const adapter = getPersistenceRemoteAdapter();
  let persisted = false;
  let remoteError: string | undefined;

  if (adapter?.saveProposal) {
    try {
      await adapter.saveProposal(ownerUid, payload);
      persisted = true;
    } catch (err: any) {
      remoteError = err?.message || String(err);
    }
  } else if (db && auth?.currentUser && auth.currentUser.uid === ownerUid) {
    try {
      await setDoc(doc(db, "proposals", proposal.id), stripUndefined(payload), { merge: true });
      persisted = true;
    } catch (err: any) {
      remoteError = err?.message || String(err);
    }
  }

  if (persisted) {
    removePendingSyncItem(ownerUid, "proposal", proposal.id);
    return {
      success: true,
      saveState: "SAVED",
      persistedToFirestore: true,
      persistedLocally: true,
      queuedForSync: false,
      lastSavedAt: now,
      data: payload
    };
  }

  const offline = isOfflineError(remoteError);
  enqueuePendingSync({
    entityType: "proposal",
    entityId: proposal.id,
    ownerUid,
    operation: "upsert",
    payload,
    lastError: remoteError || "Pending cloud sync",
    status: offline ? "SYNC_PENDING" : "SYNC_FAILED"
  });

  return {
    success: !remoteError,
    saveState: offline || !remoteError ? "SYNC_PENDING" : "SAVE_FAILED",
    persistedToFirestore: false,
    persistedLocally: true,
    queuedForSync: true,
    error: remoteError,
    data: payload
  };
}

export async function loadUserAppPreferences(uid: string): Promise<UserAppPreferences | null> {
  const ownerUid = resolveSiteOwnerUid(uid);
  if (!ownerUid) return null;

  const localPrefs = readScopedStorageJSON<UserAppPreferences>(USER_PREFS_BASE_KEY, ownerUid);
  const adapter = getPersistenceRemoteAdapter();

  try {
    if (adapter?.loadPreferences) {
      const remote = await adapter.loadPreferences(ownerUid);
      if (remote && assertRecordOwnership({ ownerId: remote.ownerUid }, ownerUid)) {
        writeScopedStorageJSON(USER_PREFS_BASE_KEY, remote, ownerUid);
        return remote;
      }
    } else if (db && auth?.currentUser && auth.currentUser.uid === ownerUid) {
      const snap = await getDoc(doc(db, "users", ownerUid, "preferences", "app"));
      if (snap.exists()) {
        const remote = snap.data() as UserAppPreferences;
        writeScopedStorageJSON(USER_PREFS_BASE_KEY, remote, ownerUid);
        return remote;
      }
    }
  } catch {
    // fallback to UID-scoped local prefs
  }

  return localPrefs;
}

export async function saveUserAppPreferences(
  prefs: Omit<UserAppPreferences, "updatedAt"> & { updatedAt?: string }
): Promise<PersistenceSaveResult<UserAppPreferences>> {
  const ownerUid = resolveSiteOwnerUid(prefs.ownerUid);
  if (!ownerUid) {
    return {
      success: false,
      saveState: "SAVE_FAILED",
      persistedToFirestore: false,
      persistedLocally: false,
      queuedForSync: false,
      error: "Authentication required to save user preferences."
    };
  }

  const now = new Date().toISOString();
  const payload: UserAppPreferences = {
    ...prefs,
    ownerUid,
    updatedAt: now
  };
  writeScopedStorageJSON(USER_PREFS_BASE_KEY, payload, ownerUid);

  const adapter = getPersistenceRemoteAdapter();
  let persisted = false;
  let errorMsg: string | undefined;

  if (adapter?.savePreferences) {
    try {
      await adapter.savePreferences(ownerUid, payload);
      persisted = true;
    } catch (err: any) {
      errorMsg = err?.message || String(err);
    }
  } else if (db && auth?.currentUser && auth.currentUser.uid === ownerUid) {
    try {
      await setDoc(doc(db, "users", ownerUid, "preferences", "app"), stripUndefined(payload), { merge: true });
      persisted = true;
    } catch (err: any) {
      errorMsg = err?.message || String(err);
    }
  }

  if (persisted) {
    removePendingSyncItem(ownerUid, "user_preferences", ownerUid);
    return {
      success: true,
      saveState: "SAVED",
      persistedToFirestore: true,
      persistedLocally: true,
      queuedForSync: false,
      lastSavedAt: now,
      data: payload
    };
  }

  enqueuePendingSync({
    entityType: "user_preferences",
    entityId: ownerUid,
    ownerUid,
    operation: "upsert",
    payload,
    lastError: errorMsg || "Pending cloud sync",
    status: "SYNC_PENDING"
  });

  return {
    success: !errorMsg,
    saveState: errorMsg ? "SAVE_FAILED" : "SYNC_PENDING",
    persistedToFirestore: false,
    persistedLocally: true,
    queuedForSync: true,
    error: errorMsg,
    data: payload
  };
}

// Register pending-sync executors for sites, proposals, and preferences
registerPendingSyncExecutor("site", async (item) => {
  const adapter = getPersistenceRemoteAdapter();
  try {
    if (item.operation === "delete") {
      if (adapter?.deleteSite) {
        await adapter.deleteSite(item.ownerUid, item.entityId);
        return { success: true };
      }
      if (db && auth?.currentUser && auth.currentUser.uid === item.ownerUid) {
        await deleteDoc(doc(db, "sites", item.entityId));
        return { success: true };
      }
      return { success: false, error: "Remote auth unavailable" };
    }

    const site = item.payload as GeneratedSite;
    if (adapter?.saveSite) {
      await adapter.saveSite(item.ownerUid, site);
      clearUnconfirmedSiteDraft(item.entityId, item.ownerUid);
      return { success: true };
    }
    if (db && auth?.currentUser && auth.currentUser.uid === item.ownerUid) {
      await setDoc(doc(db, "sites", item.entityId), stripUndefined({ ...site, saveState: "SAVED", lastSavedAt: new Date().toISOString() }), { merge: true });
      clearUnconfirmedSiteDraft(item.entityId, item.ownerUid);
      return { success: true };
    }
    return { success: false, error: "Remote auth unavailable" };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
});

registerPendingSyncExecutor("proposal", async (item) => {
  const adapter = getPersistenceRemoteAdapter();
  try {
    if (adapter?.saveProposal) {
      await adapter.saveProposal(item.ownerUid, item.payload);
      return { success: true };
    }
    if (db && auth?.currentUser && auth.currentUser.uid === item.ownerUid) {
      await setDoc(doc(db, "proposals", item.entityId), stripUndefined(item.payload), { merge: true });
      return { success: true };
    }
    return { success: false, error: "Remote auth unavailable" };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
});

registerPendingSyncExecutor("user_preferences", async (item) => {
  const adapter = getPersistenceRemoteAdapter();
  try {
    if (adapter?.savePreferences) {
      await adapter.savePreferences(item.ownerUid, item.payload);
      return { success: true };
    }
    if (db && auth?.currentUser && auth.currentUser.uid === item.ownerUid) {
      await setDoc(doc(db, "users", item.ownerUid, "preferences", "app"), stripUndefined(item.payload), { merge: true });
      return { success: true };
    }
    return { success: false, error: "Remote auth unavailable" };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
});
