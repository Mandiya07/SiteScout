import { CmsActivityEntry, GeneratedSite } from "../../src/types";
import {
  ClientActorIdentity,
  verifyClientSiteOwnership
} from "../../src/lib/siteScoutPackages";
import {
  applyOwnerCmsConfiguration,
  ensureSiteCmsState,
  OwnerCmsConfigPatch,
  publishClientCmsDraft,
  resolvePublishedSiteProjection,
  restoreClientCmsVersion,
  sanitizeSiteForClientCms,
  saveClientCmsDraft,
  validateAndRegisterCmsMedia,
  ClientCmsDraftPatch,
  MediaRegistrationInput
} from "../../src/lib/cmsModules";
import { generateStaticHtml } from "../../src/lib/htmlGenerator";
import { AuthenticatedUser, isAdminUser } from "../authSecurity";
import {
  listDurableJsonFiles,
  readAtomicJson,
  sanitizeSafeSegment,
  writeAtomicJson,
  deleteDurableFile
} from "../durableStore";
import { detectConcurrencyConflict } from "../../src/lib/persistenceSync";
import {
  listCmsSitesFromFirestoreRest,
  readCmsSiteFromFirestoreRest,
  upsertCmsSiteToFirestoreRest
} from "./cmsFirestoreAdapter";

const CMS_SITES_SUBDIR = "cms_sites";

export interface CmsPersistenceHook {
  onBeforeWriteSite?: (site: GeneratedSite, operation: string) => void;
  onBeforeWritePublish?: (site: GeneratedSite) => void;
}

let testPersistenceHook: CmsPersistenceHook | null = null;

export function setCmsTestPersistenceHook(hook: CmsPersistenceHook | null): void {
  testPersistenceHook = hook;
}

export function resolveCmsActorFromAuthUser(user?: AuthenticatedUser | null): ClientActorIdentity | null {
  if (!user || !user.uid) return null;
  const admin = isAdminUser(user);
  return {
    uid: user.uid,
    email: user.email || undefined,
    role: user.isOwner ? "owner" : admin ? "admin" : "client"
  };
}

function siteFilename(siteId: string): string {
  return `${sanitizeSafeSegment(siteId)}.json`;
}

export function loadStoredCmsSite(siteId: string): GeneratedSite | null {
  try {
    return readAtomicJson<GeneratedSite>(CMS_SITES_SUBDIR, siteFilename(siteId));
  } catch {
    return null;
  }
}

export function persistStoredCmsSite(site: GeneratedSite, operation: string): GeneratedSite {
  if (testPersistenceHook?.onBeforeWriteSite) {
    testPersistenceHook.onBeforeWriteSite(site, operation);
  }
  const initialized = ensureSiteCmsState(site);
  writeAtomicJson(CMS_SITES_SUBDIR, siteFilename(initialized.id), initialized);
  return initialized;
}

export function deleteStoredCmsSite(siteId: string): boolean {
  try {
    return deleteDurableFile(CMS_SITES_SUBDIR, siteFilename(siteId));
  } catch {
    return false;
  }
}

export function listStoredCmsSitesForActor(user: AuthenticatedUser): GeneratedSite[] {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor) return [];
  const all = listDurableJsonFiles<GeneratedSite>(CMS_SITES_SUBDIR);
  const authorized: GeneratedSite[] = [];
  for (const s of all) {
    if (!s || !s.id) continue;
    const ownership = verifyClientSiteOwnership(s, actor);
    if (ownership.authorized) {
      authorized.push(actor.role === "client" ? sanitizeSiteForClientCms(s) : ensureSiteCmsState(s));
    }
  }
  return authorized;
}

export function findCmsSiteByPreviewToken(token: string): GeneratedSite | null {
  if (!token) return null;
  const direct = loadStoredCmsSite(token);
  if (direct) return direct;
  const all = listDurableJsonFiles<GeneratedSite>(CMS_SITES_SUBDIR);
  return all.find((s) => s.previewToken === token || s.id === token) || null;
}

export function getCmsSiteForActor(
  siteId: string,
  user: AuthenticatedUser
): { status: number; site?: GeneratedSite; error?: string } {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor) return { status: 401, error: "Authentication required." };

  const stored = loadStoredCmsSite(siteId);
  if (!stored) {
    return { status: 404, error: "Website record not found in CMS." };
  }

  const ownership = verifyClientSiteOwnership(stored, actor);
  if (!ownership.authorized) {
    return { status: ownership.statusCode, error: ownership.reason };
  }

  if (actor.role === "client" && stored.cmsState?.accessStatus === "SUSPENDED") {
    return {
      status: 403,
      error: stored.cmsState.suspendedReason
        ? `Website CMS access suspended: ${stored.cmsState.suspendedReason}`
        : "Website CMS access is temporarily suspended."
    };
  }

  const outSite = actor.role === "client" ? sanitizeSiteForClientCms(stored) : ensureSiteCmsState(stored);
  return { status: 200, site: outSite };
}

export function createOrProvisionCmsSite(
  rawSite: GeneratedSite,
  user: AuthenticatedUser
): { status: number; site?: GeneratedSite; error?: string } {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor || (actor.role !== "admin" && actor.role !== "owner")) {
    return {
      status: 403,
      error: "Forbidden: Only owners or administrators can provision client websites."
    };
  }
  if (!rawSite || !rawSite.id || !rawSite.businessName) {
    return { status: 400, error: "Valid site object with id and businessName is required." };
  }

  const withOwner: GeneratedSite = {
    ...rawSite,
    ownerId: rawSite.ownerId || user.uid,
    userId: rawSite.userId || user.uid
  };

  try {
    const saved = persistStoredCmsSite(withOwner, "provision");
    return { status: 201, site: saved };
  } catch (err: any) {
    return { status: 500, error: err?.message || "Failed to provision client CMS site." };
  }
}

function checkCmsOptimisticConcurrency(
  stored: GeneratedSite,
  options?: { expectedUpdatedAt?: string; expectedVersion?: number }
): { conflict: boolean; remoteUpdatedAt?: string; remoteVersion?: number } {
  if (!options || (!options.expectedUpdatedAt && typeof options.expectedVersion !== "number")) {
    return { conflict: false };
  }
  const remoteUpdatedAt = stored.cmsState?.draftSnapshot?.updatedAt || stored.updatedAt;
  const remoteVersion = stored.currentVersion || stored.version || 1;
  const versionConflict =
    typeof options.expectedVersion === "number" &&
    remoteVersion > options.expectedVersion;
  let timestampConflict = false;
  if (options.expectedUpdatedAt && remoteUpdatedAt) {
    const remoteMs = Date.parse(remoteUpdatedAt);
    const expectedMs = Date.parse(options.expectedUpdatedAt);
    if (!Number.isNaN(remoteMs) && !Number.isNaN(expectedMs) && remoteMs > expectedMs) {
      timestampConflict = true;
    }
  }
  const hasConflict =
    versionConflict ||
    timestampConflict ||
    detectConcurrencyConflict({
      localBaseVersion: options.expectedVersion,
      localBaseUpdatedAt: options.expectedUpdatedAt,
      remoteVersion,
      remoteUpdatedAt
    });
  return { conflict: hasConflict, remoteUpdatedAt, remoteVersion };
}

export function saveDraftViaCmsService(
  siteId: string,
  patch: ClientCmsDraftPatch,
  user: AuthenticatedUser,
  options?: {
    isAutosave?: boolean;
    changeSummary?: string;
    seedSiteIfMissing?: GeneratedSite;
    expectedUpdatedAt?: string;
    expectedVersion?: number;
  }
): {
  status: number;
  site?: GeneratedSite;
  strippedProtectedFields?: string[];
  blockedSections?: string[];
  currentVersion?: number;
  updatedAt?: string;
  error?: string;
} {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor) return { status: 401, error: "Authentication required." };

  let stored = loadStoredCmsSite(siteId);
  if (!stored && options?.seedSiteIfMissing && options.seedSiteIfMissing.id === siteId) {
    // Only allow seeding if caller is owner/admin of the seed site
    const seedCheck = verifyClientSiteOwnership(options.seedSiteIfMissing, actor);
    if (seedCheck.authorized && (actor.role === "owner" || actor.role === "admin")) {
      stored = ensureSiteCmsState({
        ...options.seedSiteIfMissing,
        ownerId: options.seedSiteIfMissing.ownerId || user.uid,
        userId: options.seedSiteIfMissing.userId || user.uid
      });
    }
  }
  if (!stored) {
    return { status: 404, error: "Website record not found." };
  }

  const ownership = verifyClientSiteOwnership(stored, actor);
  if (!ownership.authorized) {
    return { status: ownership.statusCode, error: ownership.reason };
  }

  const cc = checkCmsOptimisticConcurrency(stored, options);
  if (cc.conflict) {
    return {
      status: 409,
      currentVersion: cc.remoteVersion,
      updatedAt: cc.remoteUpdatedAt,
      error: `Conflict: A newer version (v${cc.remoteVersion}) was saved from another session. Reload to review before overwriting.`
    };
  }

  const draftRes = saveClientCmsDraft(stored, patch, actor, options);
  if (!draftRes.success || !draftRes.site) {
    return { status: draftRes.statusCode, error: draftRes.error };
  }

  try {
    const persisted = persistStoredCmsSite(draftRes.site, "save_draft");
    const responseSite = actor.role === "client" ? sanitizeSiteForClientCms(persisted) : persisted;
    return {
      status: 200,
      site: responseSite,
      strippedProtectedFields: draftRes.strippedProtectedFields,
      blockedSections: draftRes.blockedSections
    };
  } catch (err: any) {
    return {
      status: 500,
      error: err?.message || "Failed to save draft changes cleanly. Previous state preserved."
    };
  }
}

export function publishDraftViaCmsService(
  siteId: string,
  user: AuthenticatedUser,
  options: {
    confirmed?: boolean;
    publishNote?: string;
    expectedUpdatedAt?: string;
    expectedVersion?: number;
  }
): {
  status: number;
  site?: GeneratedSite;
  publishedVersion?: number;
  publishedAt?: string;
  error?: string;
} {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor) return { status: 401, error: "Authentication required." };

  const stored = loadStoredCmsSite(siteId);
  if (!stored) {
    return { status: 404, error: "Website record not found." };
  }

  const ownership = verifyClientSiteOwnership(stored, actor);
  if (!ownership.authorized) {
    return { status: ownership.statusCode, error: ownership.reason };
  }

  const cc = checkCmsOptimisticConcurrency(stored, options);
  if (cc.conflict) {
    return {
      status: 409,
      error: `Conflict: Newer changes (v${cc.remoteVersion}) exist on the server. Reload before publishing.`
    };
  }

  const pubRes = publishClientCmsDraft(stored, actor, options);
  if (!pubRes.success || !pubRes.site) {
    return { status: pubRes.statusCode, error: pubRes.error };
  }

  try {
    // Validate static HTML compilation on live projection BEFORE atomic write
    const liveProjection = resolvePublishedSiteProjection(pubRes.site);
    const html = generateStaticHtml(liveProjection);
    if (!html || html.length < 200) {
      throw new Error("Compiled output failed validation. Existing live website remains untouched.");
    }

    if (testPersistenceHook?.onBeforeWritePublish) {
      testPersistenceHook.onBeforeWritePublish(pubRes.site);
    }

    const persisted = persistStoredCmsSite(pubRes.site, "publish_live");
    const responseSite = actor.role === "client" ? sanitizeSiteForClientCms(persisted) : persisted;
    return {
      status: 200,
      site: responseSite,
      publishedVersion: pubRes.publishedVersion,
      publishedAt: pubRes.publishedAt
    };
  } catch (err: any) {
    return {
      status: 500,
      error: err?.message || "Publishing failed. Previous live website remains untouched."
    };
  }
}

export function restoreVersionViaCmsService(
  siteId: string,
  targetVersion: number,
  user: AuthenticatedUser,
  options?: { publishImmediately?: boolean }
): { status: number; site?: GeneratedSite; error?: string } {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor) return { status: 401, error: "Authentication required." };

  const stored = loadStoredCmsSite(siteId);
  if (!stored) return { status: 404, error: "Website record not found." };

  const restoreRes = restoreClientCmsVersion(stored, targetVersion, actor, options);
  if (!restoreRes.success || !restoreRes.site) {
    return { status: restoreRes.statusCode, error: restoreRes.error };
  }

  try {
    const persisted = persistStoredCmsSite(restoreRes.site, "restore_version");
    const responseSite = actor.role === "client" ? sanitizeSiteForClientCms(persisted) : persisted;
    return { status: 200, site: responseSite };
  } catch (err: any) {
    return { status: 500, error: err?.message || "Failed to persist version restore." };
  }
}

export function uploadMediaViaCmsService(
  siteId: string,
  input: MediaRegistrationInput,
  user: AuthenticatedUser
): { status: number; asset?: any; deduplicated?: boolean; site?: GeneratedSite; error?: string } {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor) return { status: 401, error: "Authentication required." };

  const stored = loadStoredCmsSite(siteId);
  if (!stored) return { status: 404, error: "Website record not found." };

  const isOwnerOrAdmin = actor.role === "owner" || actor.role === "admin";
  if (!isOwnerOrAdmin && stored.cmsState?.accessStatus === "SUSPENDED") {
    return { status: 403, error: "Access suspended: media uploads are disabled." };
  }

  const ownership = verifyClientSiteOwnership(stored, actor);
  if (!ownership.authorized) {
    return { status: ownership.statusCode, error: ownership.reason };
  }

  if (!isOwnerOrAdmin && stored.cmsState?.restrictedSections?.includes("media")) {
    return { status: 403, error: "Media management is locked for this website by the administrator." };
  }

  const initialized = ensureSiteCmsState(stored);
  const reg = validateAndRegisterCmsMedia(
    initialized.cmsState!.mediaLibrary,
    input,
    actor.email || actor.uid || "Client"
  );
  if (!reg.success || !reg.mediaLibrary) {
    return { status: reg.statusCode, error: reg.error };
  }

  const nextSite: GeneratedSite = {
    ...initialized,
    cmsState: {
      ...initialized.cmsState!,
      mediaLibrary: reg.mediaLibrary,
      activityLog: [
        {
          id: `cms_act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          actor: actor.email || actor.uid || "User",
          actorRole: (isOwnerOrAdmin ? (actor.role === "admin" ? "admin" : "owner") : "client") as CmsActivityEntry["actorRole"],
          action: "MEDIA_UPLOADED" as const,
          summary: reg.deduplicated
            ? `Reused existing media asset '${reg.asset?.fileName}' via content-hash deduplication.`
            : `Uploaded media asset '${reg.asset?.fileName}' to ${reg.asset?.folder}.`
        },
        ...(initialized.cmsState!.activityLog || [])
      ].slice(0, 120)
    }
  };

  try {
    const persisted = persistStoredCmsSite(nextSite, "media_upload");
    const responseSite = actor.role === "client" ? sanitizeSiteForClientCms(persisted) : persisted;
    return {
      status: reg.statusCode,
      asset: reg.asset,
      deduplicated: reg.deduplicated,
      site: responseSite
    };
  } catch (err: any) {
    return { status: 500, error: err?.message || "Failed to store uploaded media asset." };
  }
}

export function deleteMediaViaCmsService(
  siteId: string,
  assetId: string,
  user: AuthenticatedUser,
  confirmed: boolean
): { status: number; site?: GeneratedSite; error?: string } {
  if (!confirmed) {
    return { status: 400, error: "Explicit confirmation is required to delete a media asset." };
  }

  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor) return { status: 401, error: "Authentication required." };

  const stored = loadStoredCmsSite(siteId);
  if (!stored) return { status: 404, error: "Website record not found." };

  const isOwnerOrAdmin = actor.role === "owner" || actor.role === "admin";
  if (!isOwnerOrAdmin && stored.cmsState?.accessStatus === "SUSPENDED") {
    return { status: 403, error: "Access suspended: media deletion is disabled." };
  }

  const ownership = verifyClientSiteOwnership(stored, actor);
  if (!ownership.authorized) {
    return { status: ownership.statusCode, error: ownership.reason };
  }

  const initialized = ensureSiteCmsState(stored);
  const existing = initialized.cmsState!.mediaLibrary || [];
  const target = existing.find((a) => a.id === assetId);
  if (!target) {
    return { status: 404, error: "Media asset not found." };
  }

  const nextLibrary = existing.filter((a) => a.id !== assetId);
  const nextSite: GeneratedSite = {
    ...initialized,
    cmsState: {
      ...initialized.cmsState!,
      mediaLibrary: nextLibrary,
      activityLog: [
        {
          id: `cms_act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          actor: actor.email || actor.uid || "User",
          actorRole: (isOwnerOrAdmin ? (actor.role === "admin" ? "admin" : "owner") : "client") as CmsActivityEntry["actorRole"],
          action: "MEDIA_DELETED" as const,
          summary: `Removed media asset '${target.fileName}' from media library.`
        },
        ...(initialized.cmsState!.activityLog || [])
      ].slice(0, 120)
    }
  };

  try {
    const persisted = persistStoredCmsSite(nextSite, "media_delete");
    const responseSite = actor.role === "client" ? sanitizeSiteForClientCms(persisted) : persisted;
    return { status: 200, site: responseSite };
  } catch (err: any) {
    return { status: 500, error: err?.message || "Failed to delete media asset." };
  }
}

export function updateOwnerCmsConfigViaService(
  siteId: string,
  configPatch: OwnerCmsConfigPatch,
  user: AuthenticatedUser
): { status: number; site?: GeneratedSite; error?: string } {
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor || (actor.role !== "admin" && actor.role !== "owner")) {
    return {
      status: 403,
      error: "Forbidden: Only owners or administrators can update CMS configuration and client access."
    };
  }

  const stored = loadStoredCmsSite(siteId);
  if (!stored) {
    return { status: 404, error: "Website record not found." };
  }

  const cfgRes = applyOwnerCmsConfiguration(stored, configPatch, actor);
  if (!cfgRes.success || !cfgRes.site) {
    return { status: cfgRes.statusCode, error: cfgRes.error };
  }

  try {
    const persisted = persistStoredCmsSite(cfgRes.site, "owner_config");
    return { status: 200, site: persisted };
  } catch (err: any) {
    return { status: 500, error: err?.message || "Failed to update CMS owner configuration." };
  }
}

function getSiteTimestampMs(site: GeneratedSite | null | undefined): number {
  if (!site) return 0;
  const candidate = site.cmsState?.draftSnapshot?.updatedAt || site.updatedAt || site.createdAt || "0";
  const parsed = Date.parse(candidate);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Hydrates local durable cache from Firestore REST when running on cold serverless instances
 * or when cloud Firestore has a newer version saved from another container.
 */
export async function hydrateCmsSiteFromCloudIfNeeded(
  siteId: string,
  idToken?: string | null
): Promise<GeneratedSite | null> {
  const local = loadStoredCmsSite(siteId);
  if (!idToken) return local;
  const cloud = await readCmsSiteFromFirestoreRest(siteId, idToken);
  if (!cloud.found || !cloud.site) return local;
  if (!local || getSiteTimestampMs(cloud.site) > getSiteTimestampMs(local)) {
    writeAtomicJson(CMS_SITES_SUBDIR, siteFilename(cloud.site.id), cloud.site);
    return cloud.site;
  }
  return local;
}

export async function listCmsSitesWithCloudSync(
  user: AuthenticatedUser,
  idToken?: string | null
): Promise<GeneratedSite[]> {
  const localSites = listStoredCmsSitesForActor(user);
  const actor = resolveCmsActorFromAuthUser(user);
  if (!actor || !idToken) return localSites;

  const isPrivileged = actor.role === "admin" || actor.role === "owner";
  const cloudSites = await listCmsSitesFromFirestoreRest(user.uid, idToken, isPrivileged);
  if (cloudSites.length === 0) return localSites;

  const byId = new Map<string, GeneratedSite>();
  for (const s of localSites) {
    if (s?.id) byId.set(s.id, s);
  }
  for (const cs of cloudSites) {
    const ownership = verifyClientSiteOwnership(cs, actor);
    if (!ownership.authorized) continue;
    const sanitized = actor.role === "client" ? sanitizeSiteForClientCms(cs) : ensureSiteCmsState(cs);
    const existing = byId.get(cs.id);
    if (!existing || getSiteTimestampMs(sanitized) > getSiteTimestampMs(existing)) {
      byId.set(cs.id, sanitized);
      // Cache full server doc locally on cold-start container (not sanitized strip if possible)
      writeAtomicJson(CMS_SITES_SUBDIR, siteFilename(cs.id), ensureSiteCmsState(cs));
    }
  }
  return Array.from(byId.values());
}

export async function syncCmsSiteWriteToCloud(
  siteId: string,
  idToken?: string | null,
  options: { syncPublicPreview?: boolean } = {}
): Promise<{ synced: boolean; error?: string }> {
  if (!idToken) return { synced: false };
  const fullSite = loadStoredCmsSite(siteId);
  if (!fullSite) return { synced: false };
  return upsertCmsSiteToFirestoreRest(fullSite, idToken, options);
}
