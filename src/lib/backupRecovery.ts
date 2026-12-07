import crypto from "crypto";
import { Business, CustomerSubscription, BillingEvent, CustomerAccount, GeneratedSite, Proposal, UserAppPreferences } from "../types";
import { getLocalBusinessCache, setLocalBusinessCache } from "./businessPersistence";
import { getCanonicalAuditLogs, recordCanonicalAuditEvent } from "./canonicalAuditTrail";
import { isSimulatedBusinessRecord } from "./businessTruth";
import { mergeBusinessRecords, resolveDeterministicBusinessId } from "./businessIdentity";
import { getLocalUserSites, loadUserAppPreferences, saveUserAppPreferences, setLocalUserSites } from "./sitePersistence";
import { getActiveSessionUid, hasSessionLifecycleStarted, readScopedStorageJSON } from "./persistenceSync";
import {
  clearDurableSubdir,
  deleteDurableFile,
  listDurableJsonFiles,
  readAtomicJson,
  writeAtomicJson
} from "../../server/durableStore";

/**
 * SITESCOUT AI — PRODUCTION BACKUP, RESTORATION & DISASTER RECOVERY ENGINE
 *
 * Provides complete, secret-scrubbed, tamper-evident backup creation, SHA-256 checksum
 * + schema verification, durable file-backed storage, isolated dry-run verification,
 * and owner-authorized merge / confirmed-replace restoration with pre-restore safety snapshots.
 */

const BACKUP_SUBDIR = "backups";

export interface BackupMetadataSummary {
  customerAccountsCount: number;
  businessesCount: number;
  crmStagesCount: number;
  websiteProjectsCount: number;
  proposalsCount?: number;
  invoicesCount?: number;
  paymentsCount?: number;
  subscriptionsCount: number;
  billingEventsCount: number;
  supportTicketsCount: number;
  auditLogsCount: number;
  hasUserPreferences?: boolean;
  totalEntities: number;
}

export interface CanonicalBackupData {
  customerAccounts: CustomerAccount[];
  businesses: Business[];
  crmStages: Array<{ businessId: string; stage: string; updatedAt: string }>;
  websiteProjects: any[];
  proposals?: Proposal[];
  invoices?: any[];
  payments?: any[];
  userPreferences?: UserAppPreferences | null;
  crmRecords?: {
    activities?: Record<string, any[]>;
    notes?: Record<string, any[]>;
    followups?: Record<string, any[]>;
    tasks?: Record<string, any[]>;
  };
  subscriptions: CustomerSubscription[];
  billingEvents: BillingEvent[];
  supportTickets: any[];
  auditLogs: any[];
}

export interface CanonicalBackupSnapshot {
  backupId: string;
  version: "1.0.0";
  environment: "production" | "staging" | "isolated_test";
  ownerUid?: string;
  createdAt: string;
  retentionDays: number;
  retentionExpiryDate: string;
  checksumSha256: string;
  creator: { uid: string; displayName: string; role: string };
  summary: BackupMetadataSummary;
  data: CanonicalBackupData;
  isRestored?: boolean;
}

export interface BackupIntegrityReport {
  valid: boolean;
  checksumMatches: boolean;
  schemaValid?: boolean;
  computedChecksum: string;
  storedChecksum: string;
  isExpired: boolean;
  daysRemaining: number;
  errors: string[];
}

export interface RestorationResult {
  success: boolean;
  targetNamespace: string;
  restoredCounts: Record<string, number>;
  durationMs: number;
  errors: string[];
}

export interface BackupConflictItem {
  entityType: "business" | "site" | "proposal" | "preferences";
  id: string;
  name?: string;
  reason: string;
  currentUpdatedAt?: string;
  backupUpdatedAt?: string;
}

export interface OwnerRestorationResult {
  success: boolean;
  mode: "merge" | "replace";
  preRestoreBackupId?: string;
  conflictsDetected: BackupConflictItem[];
  restoredCounts: {
    businesses: number;
    websiteProjects: number;
    proposals: number;
    preferencesRestored: boolean;
  };
  skippedNewerCount: number;
  errors: string[];
}

const SENSITIVE_KEY_PATTERN =
  /^(password|passwd|pwd|passwordHash|password_hash|secret|signingSecret|signing_secret|token|sessionToken|session_token|bearerToken|oauthToken|accessToken|access_token|refreshToken|refresh_token|idToken|id_token|apiKey|api_key|webhookSecret|webhook_secret|clientSecret|client_secret|privateKey|private_key|private_key_id|authorization|authHeader|tamperProofToken|cvv|cvc|cardNumber|card_number|credential|auth_secret)$/i;

export function sanitizeDataForBackup<T>(input: T): T {
  if (input === null || input === undefined) {
    return input;
  }
  if (typeof input === "string") {
    return input
      .replace(/Bearer\s+[A-Za-z0-9\-_.]{8,}/gi, "Bearer [REDACTED]")
      .replace(/AIza[0-9A-Za-z\-_]{25,}/g, "[REDACTED_API_KEY]")
      .replace(/(?:sk_live|sk_test|pk_live|whsec|ghp|gho)_[A-Za-z0-9]{10,}/g, "[REDACTED_SECRET]")
      .replace(/(password|secret|token|apiKey)=([^&\s]+)/gi, "$1=[REDACTED]") as any;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeDataForBackup(item)) as any;
  }
  if (typeof input === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        continue; // Omit secret fields completely from backup snapshots
      }
      out[k] = sanitizeDataForBackup(v);
    }
    return out as T;
  }
  return input;
}

// In-memory backup vault backed by durable JSON files on disk
const backupVault = new Map<string, CanonicalBackupSnapshot>();
const isolatedRestorationStore = new Map<string, Map<string, any>>();

function hydrateVaultFromDisk(): void {
  const files = listDurableJsonFiles<CanonicalBackupSnapshot>(BACKUP_SUBDIR);
  for (const snap of files) {
    if (snap && snap.backupId && !backupVault.has(snap.backupId)) {
      backupVault.set(snap.backupId, snap);
    }
  }
}

/**
 * Computes deterministic SHA-256 hash of backup entity data.
 */
export function computeDataChecksum(data: CanonicalBackupData): string {
  const serialized = JSON.stringify(data);
  return crypto.createHash("sha256").update(serialized).digest("hex");
}

/**
 * Validates structural backup schema integrity.
 */
export function validateBackupSchema(snapshot: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!snapshot || typeof snapshot !== "object") {
    return { valid: false, errors: ["Invalid snapshot: Payload must be an object."] };
  }
  if (!snapshot.backupId || typeof snapshot.backupId !== "string") {
    errors.push("Missing valid backupId.");
  }
  if (snapshot.version !== "1.0.0") {
    errors.push(`Unsupported backup version: '${snapshot.version}'. Expected '1.0.0'.`);
  }
  if (!snapshot.data || typeof snapshot.data !== "object") {
    errors.push("Missing backup data payload.");
    return { valid: false, errors };
  }

  const requiredArrays: Array<keyof CanonicalBackupData> = [
    "customerAccounts",
    "businesses",
    "crmStages",
    "websiteProjects",
    "subscriptions",
    "billingEvents",
    "supportTickets",
    "auditLogs"
  ];
  for (const field of requiredArrays) {
    if (!Array.isArray(snapshot.data[field])) {
      errors.push(`Invalid backup schema: data.${field} must be an array.`);
    }
  }

  if (!snapshot.summary || typeof snapshot.summary !== "object") {
    errors.push("Missing backup summary metadata.");
  } else if (Array.isArray(snapshot.data.businesses) && snapshot.data.businesses.length !== snapshot.summary.businessesCount) {
    errors.push(
      `Metadata mismatch: Businesses array length (${snapshot.data.businesses.length}) does not match summary header (${snapshot.summary.businessesCount}).`
    );
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 1. Creates a complete, secret-scrubbed, tamper-evident backup snapshot.
 * If collection or atomic disk persistence fails, aborts cleanly without leaving partial snapshots.
 */
export async function createCanonicalBackup(options: {
  environment?: "production" | "staging" | "isolated_test";
  retentionDays?: number;
  ownerUid?: string;
  creator?: { uid: string; displayName: string; role: string };
  customData?: Partial<CanonicalBackupData>;
  persistToDisk?: boolean;
  simulateWriteFailure?: boolean;
} = {}): Promise<CanonicalBackupSnapshot> {
  const env = options.environment || "production";
  const retentionDays = options.retentionDays || 30;
  const ownerUid =
    options.ownerUid ||
    (hasSessionLifecycleStarted() ? getActiveSessionUid() || options.creator?.uid : undefined);
  const now = new Date();
  const expiryDate = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000);
  const backupId = `bck_${env}_${now.toISOString().replace(/[:.]/g, "-")}_${crypto.randomBytes(4).toString("hex")}`;

  // Gather canonical datasets cleanly (excluding simulated/demo records)
  const rawBusinesses = (options.customData?.businesses || getLocalBusinessCache(ownerUid)).filter(
    (b) => b && !isSimulatedBusinessRecord(b)
  );
  const auditLogs = options.customData?.auditLogs || getCanonicalAuditLogs();

  const customerAccounts: CustomerAccount[] =
    options.customData?.customerAccounts ||
    (rawBusinesses.map((b) => b.customerAccount).filter(Boolean) as CustomerAccount[]);

  const subscriptions: CustomerSubscription[] =
    options.customData?.subscriptions ||
    (rawBusinesses.map((b) => b.activeSubscription).filter(Boolean) as CustomerSubscription[]);

  const crmStages =
    options.customData?.crmStages ||
    rawBusinesses.map((b) => ({
      businessId: b.id,
      stage: b.salesStage || "DISCOVERED",
      updatedAt: b.updatedAt || now.toISOString()
    }));

  const localSites: GeneratedSite[] = ownerUid ? getLocalUserSites(ownerUid) : [];
  const businessProjects = rawBusinesses.map((b) => b.customerProject).filter(Boolean);
  const websiteProjects =
    options.customData?.websiteProjects ||
    (localSites.length > 0 ? [...localSites, ...businessProjects] : businessProjects);

  const proposals: Proposal[] =
    options.customData?.proposals ||
    [
      ...localSites.map((s) => s.proposal).filter((p): p is Proposal => Boolean(p)),
      ...rawBusinesses.flatMap((b) => (b.commercialDocuments || []) as any[])
    ];

  const invoices =
    options.customData?.invoices || rawBusinesses.flatMap((b) => b.invoices || []);
  const payments =
    options.customData?.payments || rawBusinesses.flatMap((b) => b.payments || []);
  const billingEvents: BillingEvent[] =
    options.customData?.billingEvents || rawBusinesses.flatMap((b) => b.billingEvents || []);
  const supportTickets =
    options.customData?.supportTickets || rawBusinesses.flatMap((b) => b.supportTickets || []);

  const userPreferences: UserAppPreferences | null =
    options.customData?.userPreferences !== undefined
      ? options.customData.userPreferences
      : ownerUid
        ? await loadUserAppPreferences(ownerUid)
        : null;

  const crmRecords: CanonicalBackupData["crmRecords"] = options.customData?.crmRecords || (() => {
    if (!ownerUid) return undefined;
    const activities: Record<string, any[]> = {};
    const notes: Record<string, any[]> = {};
    const followups: Record<string, any[]> = {};
    const tasks: Record<string, any[]> = {};
    for (const biz of rawBusinesses) {
      const a = readScopedStorageJSON<any[]>(`sitescout_activities_${biz.id}`, ownerUid);
      if (a?.length) activities[biz.id] = a;
      const n = readScopedStorageJSON<any[]>(`sitescout_notes_${biz.id}`, ownerUid);
      if (n?.length) notes[biz.id] = n;
      const f = readScopedStorageJSON<any[]>(`sitescout_followups_${biz.id}`, ownerUid);
      if (f?.length) followups[biz.id] = f;
      const t = readScopedStorageJSON<any[]>(`sitescout_tasks_${biz.id}`, ownerUid);
      if (t?.length) tasks[biz.id] = t;
    }
    return { activities, notes, followups, tasks };
  })();

  // Scrub ALL secrets, bearer tokens, API keys, and webhook credentials before checksum & storage
  const data: CanonicalBackupData = sanitizeDataForBackup({
    customerAccounts,
    businesses: rawBusinesses,
    crmStages,
    websiteProjects,
    ...(proposals.length > 0 || options.customData?.proposals ? { proposals } : {}),
    ...(invoices.length > 0 || options.customData?.invoices ? { invoices } : {}),
    ...(payments.length > 0 || options.customData?.payments ? { payments } : {}),
    ...(userPreferences ? { userPreferences } : {}),
    ...(crmRecords ? { crmRecords } : {}),
    subscriptions,
    billingEvents,
    supportTickets,
    auditLogs
  });

  const checksumSha256 = computeDataChecksum(data);

  const summary: BackupMetadataSummary = {
    customerAccountsCount: data.customerAccounts.length,
    businessesCount: data.businesses.length,
    crmStagesCount: data.crmStages.length,
    websiteProjectsCount: data.websiteProjects.length,
    proposalsCount: data.proposals?.length || 0,
    invoicesCount: data.invoices?.length || 0,
    paymentsCount: data.payments?.length || 0,
    subscriptionsCount: data.subscriptions.length,
    billingEventsCount: data.billingEvents.length,
    supportTicketsCount: data.supportTickets.length,
    auditLogsCount: data.auditLogs.length,
    hasUserPreferences: Boolean(data.userPreferences),
    totalEntities:
      data.customerAccounts.length +
      data.businesses.length +
      data.crmStages.length +
      data.websiteProjects.length +
      (data.proposals?.length || 0) +
      (data.invoices?.length || 0) +
      (data.payments?.length || 0) +
      data.subscriptions.length +
      data.billingEvents.length +
      data.supportTickets.length +
      data.auditLogs.length
  };

  const snapshot: CanonicalBackupSnapshot = {
    backupId,
    version: "1.0.0",
    environment: env,
    ...(ownerUid ? { ownerUid } : {}),
    createdAt: now.toISOString(),
    retentionDays,
    retentionExpiryDate: expiryDate.toISOString(),
    checksumSha256,
    creator: options.creator || {
      uid: ownerUid || "system_backup_runner",
      displayName: "System Backup Automation",
      role: "ADMIN"
    },
    summary,
    data
  };

  if (options.simulateWriteFailure) {
    throw new Error("Simulated backup persistence failure: Incomplete backup aborted.");
  }

  // Persist atomically BEFORE registering in vault so no partial snapshot can enter backupVault
  if (options.persistToDisk !== false) {
    try {
      writeAtomicJson(BACKUP_SUBDIR, `${backupId}.json`, snapshot);
    } catch (err: any) {
      throw new Error(`Backup storage write failed (incomplete backup discarded): ${err?.message || err}`);
    }
  }

  backupVault.set(backupId, snapshot);

  try {
    await recordCanonicalAuditEvent({
      eventType: "BACKUP_CREATED",
      category: "SYSTEM_ACTION",
      outcome: "SUCCESS",
      actor: { actorId: snapshot.creator.uid, role: "SYSTEM" },
      targetEntity: { entityType: "system", entityId: backupId },
      action: "backup_create",
      metadata: {
        environment: env,
        totalEntities: summary.totalEntities,
        checksum: checksumSha256.substring(0, 16)
      }
    });
  } catch {
    // Non-fatal audit logging failure
  }

  return snapshot;
}

/**
 * 2. Verifies cryptographic integrity, schema shape, and retention validity of a backup snapshot.
 */
export function verifyBackupIntegrity(snapshot: CanonicalBackupSnapshot): BackupIntegrityReport {
  const errors: string[] = [];

  if (!snapshot || typeof snapshot !== "object") {
    return {
      valid: false,
      checksumMatches: false,
      schemaValid: false,
      computedChecksum: "",
      storedChecksum: "",
      isExpired: true,
      daysRemaining: 0,
      errors: ["Invalid snapshot: Payload is not a valid object."]
    };
  }

  const schemaCheck = validateBackupSchema(snapshot);
  if (!schemaCheck.valid) {
    errors.push(...schemaCheck.errors);
  }

  if (!snapshot.checksumSha256) {
    errors.push("Missing required SHA-256 checksum in backup header.");
  }

  const computedChecksum = snapshot.data ? computeDataChecksum(snapshot.data) : "";
  const checksumMatches = Boolean(snapshot.checksumSha256) && computedChecksum === snapshot.checksumSha256;
  if (!checksumMatches) {
    errors.push(
      `Checksum verification failed! Data has been modified or corrupted. Expected: ${snapshot.checksumSha256}, Computed: ${computedChecksum}`
    );
  }

  const now = Date.now();
  const expiryTime = new Date(snapshot.retentionExpiryDate).getTime();
  const isExpired = isNaN(expiryTime) || now > expiryTime;
  const daysRemaining = Math.max(0, Math.round((expiryTime - now) / (1000 * 60 * 60 * 24)));

  if (isExpired) {
    errors.push(`Backup has passed its retention expiry date (${snapshot.retentionExpiryDate}).`);
  }

  return {
    valid: errors.length === 0,
    checksumMatches,
    schemaValid: schemaCheck.valid,
    computedChecksum,
    storedChecksum: snapshot.checksumSha256,
    isExpired,
    daysRemaining,
    errors
  };
}

/**
 * 3. Detects conflicts/duplicates before restoring a backup into live owner state.
 */
export function detectBackupConflicts(
  snapshot: CanonicalBackupSnapshot,
  targetUid: string
): BackupConflictItem[] {
  const conflicts: BackupConflictItem[] = [];
  const currentBusinesses = getLocalBusinessCache(targetUid);
  const currentSites = getLocalUserSites(targetUid);

  for (const backupBiz of snapshot.data?.businesses || []) {
    const resolved = resolveDeterministicBusinessId(backupBiz);
    const existing = currentBusinesses.find((b) => b.id === backupBiz.id || b.id === resolved.businessId);
    if (existing) {
      const currMs = Date.parse(existing.updatedAt || "0") || 0;
      const bckMs = Date.parse(backupBiz.updatedAt || "0") || 0;
      conflicts.push({
        entityType: "business",
        id: existing.id,
        name: existing.name,
        reason:
          currMs > bckMs
            ? "Existing business record is newer than backup snapshot."
            : "Matching business ID/entity already exists in current pipeline.",
        currentUpdatedAt: existing.updatedAt,
        backupUpdatedAt: backupBiz.updatedAt
      });
    }
  }

  for (const proj of snapshot.data?.websiteProjects || []) {
    if (!proj?.id) continue;
    const existingSite = currentSites.find((s) => s.id === proj.id);
    if (existingSite) {
      const currMs = Date.parse(existingSite.updatedAt || "0") || 0;
      const bckMs = Date.parse(proj.updatedAt || "0") || 0;
      conflicts.push({
        entityType: "site",
        id: existingSite.id,
        name: existingSite.businessName,
        reason:
          currMs > bckMs
            ? "Existing website draft is newer than backup snapshot."
            : "Matching website project already exists.",
        currentUpdatedAt: existingSite.updatedAt,
        backupUpdatedAt: proj.updatedAt
      });
    }
  }

  return conflicts;
}

/**
 * 4. Owner-Authorized Safe Restoration (Non-Destructive Merge default; Explicit Confirmation for Replace).
 * Automatically captures a pre-restoration backup BEFORE applying any changes.
 */
export async function restoreOwnerBackup(
  snapshot: CanonicalBackupSnapshot,
  actor: { uid: string; role?: string; displayName?: string },
  options: {
    mode?: "merge" | "replace";
    confirmDestructiveReplace?: boolean;
    confirmationPhrase?: string;
    targetUid?: string;
  } = {}
): Promise<OwnerRestorationResult> {
  const mode = options.mode || "merge";

  // 1. Authorization Check
  if (!actor || !actor.uid) {
    return {
      success: false,
      mode,
      conflictsDetected: [],
      restoredCounts: { businesses: 0, websiteProjects: 0, proposals: 0, preferencesRestored: false },
      skippedNewerCount: 0,
      errors: ["Unauthorized: Authenticated owner or admin session required to restore backup."]
    };
  }

  const normalizedRole = (actor.role || "").toUpperCase();
  const isAdmin = normalizedRole === "ADMIN" || normalizedRole === "SUPER_ADMIN";
  const targetUid = options.targetUid || snapshot.ownerUid || actor.uid;

  if (!isAdmin && targetUid !== actor.uid) {
    return {
      success: false,
      mode,
      conflictsDetected: [],
      restoredCounts: { businesses: 0, websiteProjects: 0, proposals: 0, preferencesRestored: false },
      skippedNewerCount: 0,
      errors: ["Forbidden: You cannot restore backup data into another account."]
    };
  }

  // 2. Verify cryptographic integrity & schema
  const integrity = verifyBackupIntegrity(snapshot);
  if (!integrity.valid) {
    return {
      success: false,
      mode,
      conflictsDetected: [],
      restoredCounts: { businesses: 0, websiteProjects: 0, proposals: 0, preferencesRestored: false },
      skippedNewerCount: 0,
      errors: [`Cannot restore invalid/corrupted backup: ${integrity.errors.join("; ")}`]
    };
  }

  // 3. Enforce explicit confirmation for destructive replace mode
  if (mode === "replace") {
    if (!options.confirmDestructiveReplace || options.confirmationPhrase !== "CONFIRM_RESTORE_REPLACE") {
      return {
        success: false,
        mode,
        conflictsDetected: detectBackupConflicts(snapshot, targetUid),
        restoredCounts: { businesses: 0, websiteProjects: 0, proposals: 0, preferencesRestored: false },
        skippedNewerCount: 0,
        errors: [
          "Destructive replace restore requires explicit confirmDestructiveReplace=true and confirmationPhrase='CONFIRM_RESTORE_REPLACE'."
        ]
      };
    }
  }

  // 4. Capture automatic Pre-Restoration Safety Backup BEFORE modifying current state
  const preRestoreSnapshot = await createCanonicalBackup({
    environment: snapshot.environment,
    ownerUid: targetUid,
    creator: {
      uid: actor.uid,
      displayName: actor.displayName || "Pre-Restore Guard",
      role: normalizedRole || "ADMIN"
    }
  });

  const conflictsDetected = detectBackupConflicts(snapshot, targetUid);
  let restoredBusinessesCount = 0;
  let restoredSitesCount = 0;
  let restoredProposalsCount = 0;
  let skippedNewerCount = 0;
  let preferencesRestored = false;

  const currentBusinesses = getLocalBusinessCache(targetUid);
  const currentSites = getLocalUserSites(targetUid);

  const sanitizedBusinesses = (snapshot.data.businesses || [])
    .filter((b) => b && !isSimulatedBusinessRecord(b))
    .map((b) => ({ ...b, userId: targetUid, ownerId: targetUid }));

  if (mode === "replace") {
    setLocalBusinessCache(sanitizedBusinesses, targetUid);
    restoredBusinessesCount = sanitizedBusinesses.length;

    const sites = (snapshot.data.websiteProjects || [])
      .filter((p) => p && p.id && p.hero)
      .map((s) => ({ ...s, ownerId: targetUid, userId: targetUid }));
    setLocalUserSites(sites, targetUid);
    restoredSitesCount = sites.length;
  } else {
    // Non-destructive merge: preserve newer records, merge missing fields, add missing records
    const mergedMap = new Map<string, Business>();
    currentBusinesses.forEach((b) => mergedMap.set(b.id, b));

    for (const bck of sanitizedBusinesses) {
      const existing = mergedMap.get(bck.id);
      if (!existing) {
        mergedMap.set(bck.id, bck);
        restoredBusinessesCount++;
      } else {
        const currMs = Date.parse(existing.updatedAt || "0") || 0;
        const bckMs = Date.parse(bck.updatedAt || "0") || 0;
        if (currMs > bckMs) {
          // Existing live record is strictly newer — keep live record untouched without clobbering newer updates
          mergedMap.set(bck.id, { ...existing });
          skippedNewerCount++;
        } else {
          mergedMap.set(bck.id, mergeBusinessRecords(existing, bck));
          restoredBusinessesCount++;
        }
      }
    }
    setLocalBusinessCache(Array.from(mergedMap.values()), targetUid);

    const siteMap = new Map<string, GeneratedSite>();
    currentSites.forEach((s) => siteMap.set(s.id, s));
    for (const proj of snapshot.data.websiteProjects || []) {
      if (!proj?.id || !proj?.hero) continue;
      const existing = siteMap.get(proj.id);
      if (!existing) {
        siteMap.set(proj.id, { ...proj, ownerId: targetUid, userId: targetUid });
        restoredSitesCount++;
      } else {
        const currMs = Date.parse(existing.updatedAt || "0") || 0;
        const bckMs = Date.parse(proj.updatedAt || "0") || 0;
        if (currMs > bckMs) {
          skippedNewerCount++;
        } else {
          siteMap.set(proj.id, { ...proj, ownerId: targetUid, userId: targetUid });
          restoredSitesCount++;
        }
      }
    }
    setLocalUserSites(Array.from(siteMap.values()), targetUid);
  }

  restoredProposalsCount = (snapshot.data.proposals || []).length;

  if (snapshot.data.userPreferences) {
    await saveUserAppPreferences({
      ...snapshot.data.userPreferences,
      ownerUid: targetUid
    });
    preferencesRestored = true;
  }

  try {
    await recordCanonicalAuditEvent({
      eventType: "BACKUP_RESTORED",
      category: "ADMIN_ACTION",
      outcome: "SUCCESS",
      actor: { actorId: actor.uid, role: normalizedRole || "ADMIN" },
      targetEntity: { entityType: "system", entityId: snapshot.backupId },
      action: `backup_restore_${mode}`,
      metadata: {
        preRestoreBackupId: preRestoreSnapshot.backupId,
        restoredBusinessesCount,
        restoredSitesCount,
        skippedNewerCount
      }
    });
  } catch {
    // Non-fatal
  }

  return {
    success: true,
    mode,
    preRestoreBackupId: preRestoreSnapshot.backupId,
    conflictsDetected,
    restoredCounts: {
      businesses: restoredBusinessesCount,
      websiteProjects: restoredSitesCount,
      proposals: restoredProposalsCount,
      preferencesRestored
    },
    skippedNewerCount,
    errors: []
  };
}

/**
 * 5. Restores a backup snapshot into an isolated target namespace (dry-run / verification).
 * Never touches live production collections.
 */
export async function restoreBackupToIsolatedTarget(
  snapshot: CanonicalBackupSnapshot,
  targetNamespace: string,
  options: { bypassIntegrityCheck?: boolean } = {}
): Promise<RestorationResult> {
  const start = Date.now();
  const errors: string[] = [];

  if (!targetNamespace || targetNamespace.trim().length === 0) {
    return {
      success: false,
      targetNamespace: "",
      restoredCounts: {},
      durationMs: 0,
      errors: ["Target namespace is required for isolated restoration."]
    };
  }

  if (!options.bypassIntegrityCheck) {
    const integrity = verifyBackupIntegrity(snapshot);
    if (!integrity.valid) {
      return {
        success: false,
        targetNamespace,
        restoredCounts: {},
        durationMs: Date.now() - start,
        errors: [`Cannot restore corrupted backup: ${integrity.errors.join("; ")}`]
      };
    }
  }

  let partition = isolatedRestorationStore.get(targetNamespace);
  if (!partition) {
    partition = new Map<string, any>();
    isolatedRestorationStore.set(targetNamespace, partition);
  }

  const restoredCounts: Record<string, number> = {
    customerAccounts: 0,
    businesses: 0,
    crmStages: 0,
    websiteProjects: 0,
    subscriptions: 0,
    billingEvents: 0,
    supportTickets: 0,
    auditLogs: 0
  };

  for (const biz of snapshot.data.businesses) {
    const namespacedId = `${targetNamespace}:${biz.id}`;
    partition.set(`biz:${namespacedId}`, { ...biz, restoredNamespace: targetNamespace });
    restoredCounts.businesses++;
  }

  for (const acc of snapshot.data.customerAccounts) {
    partition.set(`acc:${targetNamespace}:${acc.id}`, { ...acc, restoredNamespace: targetNamespace });
    restoredCounts.customerAccounts++;
  }

  for (const sub of snapshot.data.subscriptions) {
    partition.set(`sub:${targetNamespace}:${sub.id}`, { ...sub, restoredNamespace: targetNamespace });
    restoredCounts.subscriptions++;
  }

  for (const stage of snapshot.data.crmStages) {
    partition.set(`crm:${targetNamespace}:${stage.businessId}`, { ...stage, restoredNamespace: targetNamespace });
    restoredCounts.crmStages++;
  }

  for (const proj of snapshot.data.websiteProjects) {
    partition.set(`proj:${targetNamespace}:${proj.id}`, { ...proj, restoredNamespace: targetNamespace });
    restoredCounts.websiteProjects++;
  }

  for (const log of snapshot.data.auditLogs) {
    partition.set(`audit:${targetNamespace}:${log.eventId}`, { ...log, restoredNamespace: targetNamespace });
    restoredCounts.auditLogs++;
  }

  try {
    await recordCanonicalAuditEvent({
      eventType: "BACKUP_RESTORED_ISOLATED",
      category: "SYSTEM_ACTION",
      outcome: "SUCCESS",
      actor: { actorId: "disaster_recovery_engine", role: "SYSTEM" },
      targetEntity: { entityType: "system", entityId: snapshot.backupId },
      action: "backup_restore",
      metadata: {
        targetNamespace,
        entitiesRestored: Object.values(restoredCounts).reduce((a, b) => a + b, 0),
        durationMs: Date.now() - start
      }
    });
  } catch {
    // Non-fatal
  }

  return {
    success: errors.length === 0,
    targetNamespace,
    restoredCounts,
    durationMs: Date.now() - start,
    errors
  };
}

export function getIsolatedRestoredEntities(targetNamespace: string): any[] {
  const partition = isolatedRestorationStore.get(targetNamespace);
  if (!partition) return [];
  return Array.from(partition.values());
}

/**
 * Lists all active backup snapshots (hydrating from durable disk vault if needed).
 */
export function listCanonicalBackups(): Array<{
  backupId: string;
  environment: string;
  ownerUid?: string;
  createdAt: string;
  retentionExpiryDate: string;
  totalEntities: number;
  checksumSha256: string;
  summary: BackupMetadataSummary;
}> {
  hydrateVaultFromDisk();
  return Array.from(backupVault.values())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((b) => ({
      backupId: b.backupId,
      environment: b.environment,
      ownerUid: b.ownerUid,
      createdAt: b.createdAt,
      retentionExpiryDate: b.retentionExpiryDate,
      totalEntities: b.summary.totalEntities,
      checksumSha256: b.checksumSha256,
      summary: b.summary
    }));
}

/**
 * Retrieves a specific backup by ID (checking memory vault and disk).
 */
export function getCanonicalBackup(backupId: string): CanonicalBackupSnapshot | null {
  if (backupVault.has(backupId)) {
    return backupVault.get(backupId)!;
  }
  const fromDisk = readAtomicJson<CanonicalBackupSnapshot>(BACKUP_SUBDIR, `${backupId}.json`);
  if (fromDisk && fromDisk.backupId === backupId) {
    backupVault.set(backupId, fromDisk);
    return fromDisk;
  }
  return null;
}

/**
 * Prunes expired backups past their retention date.
 */
export function pruneExpiredBackups(): { prunedCount: number; remainingCount: number } {
  hydrateVaultFromDisk();
  const now = Date.now();
  let prunedCount = 0;

  for (const [id, snapshot] of backupVault.entries()) {
    const expiry = new Date(snapshot.retentionExpiryDate).getTime();
    if (!isNaN(expiry) && now > expiry) {
      backupVault.delete(id);
      deleteDurableFile(BACKUP_SUBDIR, `${id}.json`);
      prunedCount++;
    }
  }

  return {
    prunedCount,
    remainingCount: backupVault.size
  };
}

/**
 * Clears backup vaults (for testing and isolation).
 */
export function clearBackupVaultForTesting(): void {
  backupVault.clear();
  isolatedRestorationStore.clear();
  clearDurableSubdir(BACKUP_SUBDIR);
}
