/**
 * MICRO-PHASE 20A-2 Verification Suite (34 Tests):
 * Persistent Data, Account Isolation & Recovery
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

import {
  setActiveSessionUid,
  getActiveSessionUid,
  getSessionGeneration,
  isSessionCurrent,
  scrubGlobalUnscopedKeys,
  clearUidScopedStorage,
  getScopedStorageKey,
  readScopedStorageJSON,
  writeScopedStorageJSON,
  assertRecordOwnership,
  enqueuePendingSync,
  getPendingSyncQueue,
  flushPendingSyncQueue,
  setPersistenceRemoteAdapter,
  resetPersistenceSyncForTests,
  PendingSyncItem,
  PersistenceRemoteAdapter
} from "../lib/persistenceSync";

import {
  clearBusinessPersistenceStore,
  saveBusinessRecord,
  getBusinessRecord,
  fetchUserBusinesses,
  getLocalBusinessCache,
  setLocalBusinessCache,
  deleteBusinessRecord
} from "../lib/businessPersistence";

import {
  saveWebsiteProject,
  loadUserWebsiteProjects,
  getLocalUserSites,
  getUnconfirmedSiteDraft,
  saveUnconfirmedSiteDraft,
  clearUnconfirmedSiteDraft,
  resolveDraftVsServer,
  saveProposalRecord,
  saveUserAppPreferences,
  loadUserAppPreferences
} from "../lib/sitePersistence";

import {
  addBusinessActivity,
  getBusinessActivities,
  addBusinessNote,
  getBusinessNotes,
  addBusinessFollowUp,
  getBusinessFollowUps,
  updateProspectStage,
  createProspectFromVerifiedBusiness
} from "../lib/prospectCrm";

import {
  createCanonicalBackup,
  verifyBackupIntegrity,
  detectBackupConflicts,
  restoreOwnerBackup,
  restoreBackupToIsolatedTarget,
  getCanonicalBackup,
  listCanonicalBackups,
  sanitizeDataForBackup,
  clearBackupVaultForTesting
} from "../lib/backupRecovery";

import {
  writeAtomicJson,
  readAtomicJson,
  deleteDurableFile,
  clearDurableSubdir
} from "../../server/durableStore";

import {
  WebhookIdempotencyTracker,
  validateCsrfProtection
} from "../../server/apiSecurity";

import {
  processSandboxBillingWebhook,
  isWebhookEventProcessed,
  clearProcessedWebhookMemoryOnlyForTesting,
  resetWebhookIdempotencyTracker,
  verifyPaymentWebhookSignature
} from "../lib/stripeSandboxBilling";

import { evaluateProspectQualification } from "../lib/prospectQualification";
import { verifyFirebaseIdToken } from "../../server/authSecurity";
import { validateServerConfig } from "../lib/appConfig";
import { shouldQueryCicEswatiniDirectory, formatCicRecordAsRawBusiness } from "../../server/services/contactLookupService";
import { handleSearchProviderFailure } from "../lib/searchNormalization";
import { deduplicateAndIngestBusinesses } from "../lib/businessIdentity";
import { BillingEvent, Business, GeneratedSite, Proposal, UserAppPreferences } from "../types";

// =========================================================================
// Test Helpers & In-Memory Storage / Mock Remote Firestore Adapter
// =========================================================================

function createMockWebStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    }
  };
}

class InMemoryRemoteBackend {
  businesses = new Map<string, any>();
  sites = new Map<string, any>();
  proposals = new Map<string, any>();
  preferences = new Map<string, any>();
  crmRecords: Array<{ uid: string; col: string; docId: string; data: any }> = [];
  failNextSave = false;
  failReason = "Simulated Firestore permission-denied";
  offlineMode = false;
  saveCalls = 0;

  createAdapter(): PersistenceRemoteAdapter {
    return {
      saveBusiness: async (uid, biz) => {
        if (this.offlineMode) throw new Error("network offline: unavailable");
        if (this.failNextSave) throw new Error(this.failReason);
        this.saveCalls++;
        this.businesses.set(`${uid}::${biz.id}`, JSON.parse(JSON.stringify(biz)));
      },
      loadBusinesses: async (uid) => {
        if (this.offlineMode) throw new Error("network offline: unavailable");
        const out: any[] = [];
        for (const [k, v] of this.businesses.entries()) {
          if (k.startsWith(`${uid}::`)) out.push(JSON.parse(JSON.stringify(v)));
        }
        return out;
      },
      deleteBusiness: async (uid, businessId) => {
        this.businesses.delete(`${uid}::${businessId}`);
      },
      saveSite: async (uid, site, options) => {
        if (this.offlineMode) throw new Error("network offline: unavailable");
        if (this.failNextSave) throw new Error(this.failReason);
        const existing = this.sites.get(`${uid}::${site.id}`);
        if (!options?.forceOverwrite && existing && existing.version > (site.version || 0)) {
          throw new Error(`Version conflict: remote v${existing.version}`);
        }
        this.saveCalls++;
        this.sites.set(`${uid}::${site.id}`, JSON.parse(JSON.stringify(site)));
        return { version: site.version, updatedAt: site.updatedAt };
      },
      loadSite: async (uid, siteId) => {
        const v = this.sites.get(`${uid}::${siteId}`);
        return v ? JSON.parse(JSON.stringify(v)) : null;
      },
      loadSites: async (uid) => {
        const out: any[] = [];
        for (const [k, v] of this.sites.entries()) {
          if (k.startsWith(`${uid}::`)) out.push(JSON.parse(JSON.stringify(v)));
        }
        return out;
      },
      deleteSite: async (uid, siteId) => {
        this.sites.delete(`${uid}::${siteId}`);
      },
      saveProposal: async (uid, proposal) => {
        if (this.offlineMode) throw new Error("network offline: unavailable");
        if (this.failNextSave) throw new Error(this.failReason);
        this.proposals.set(`${uid}::${proposal.id}`, JSON.parse(JSON.stringify(proposal)));
      },
      savePreferences: async (uid, prefs) => {
        if (this.offlineMode) throw new Error("network offline: unavailable");
        if (this.failNextSave) throw new Error(this.failReason);
        this.preferences.set(uid, JSON.parse(JSON.stringify(prefs)));
      },
      loadPreferences: async (uid) => {
        const p = this.preferences.get(uid);
        return p ? JSON.parse(JSON.stringify(p)) : null;
      },
      saveCrmRecord: async (uid, col, docId, data) => {
        if (this.offlineMode) throw new Error("network offline: unavailable");
        if (this.failNextSave) throw new Error(this.failReason);
        this.crmRecords.push({ uid, col, docId, data: JSON.parse(JSON.stringify(data)) });
      }
    };
  }
}

function makeGenuineBusiness(overrides: Partial<Business> = {}): Business {
  const now = new Date().toISOString();
  return {
    id: overrides.id || "biz_real_mbabane_01",
    name: overrides.name || "Mbabane Precision Builders",
    category: overrides.category || "Construction",
    address: overrides.address || "Plot 19 Industrial Site, Mbabane, Eswatini",
    phone: overrides.phone || "+268 7612 3456",
    email: overrides.email || "contact@precisionbuilders.sz",
    description: overrides.description || "Commercial construction and civil engineering contractor",
    rating: 4.5,
    reviewsCount: 12,
    sourceUrl: "https://www.openstreetmap.org/node/442211",
    directorySource: "OpenStreetMap Overpass",
    createdAt: now,
    updatedAt: now,
    dataType: "real",
    isDemo: false,
    verificationState: "VERIFIED",
    presence: {
      hasWebsite: false,
      hasEmail: true,
      facebookStatus: "none",
      instagramStatus: "none",
      googleProfileQuality: "good",
      reviewCountStatus: "average",
      photosStatus: "sufficient",
      descriptionQuality: "good",
      openingHoursStatus: "complete",
      contactCompleteness: "complete",
      lastCheckedAt: now
    },
    evidence: {
      source: "OpenStreetMap Overpass",
      sourceUrls: ["https://www.openstreetmap.org/node/442211"],
      checkedAt: now,
      websiteVerified: false,
      verificationStatus: "verified_live_listing",
      notes: "Confirmed local listing"
    },
    ...overrides
  };
}

function makeSite(overrides: Partial<GeneratedSite> = {}): GeneratedSite {
  const now = new Date().toISOString();
  return {
    id: overrides.id || "site_mbabane_01",
    businessId: overrides.businessId || "biz_real_mbabane_01",
    businessName: overrides.businessName || "Mbabane Precision Builders",
    phone: "+268 7612 3456",
    address: "Plot 19 Industrial Site, Mbabane, Eswatini",
    category: "Construction",
    primaryColor: "#1d4ed8",
    secondaryColor: "#4338ca",
    accentColor: "#0ea5e9",
    backgroundColor: "#ffffff",
    textColor: "#0f172a",
    fontStyle: "sans",
    seo: {
      title: "Mbabane Precision Builders",
      description: "Construction contractors in Mbabane",
      keywords: "construction, mbabane"
    },
    hero: {
      title: "Trusted Construction in Mbabane",
      subtitle: "Commercial & Residential Building Experts",
      ctaPrimary: "Request Quote",
      ctaSecondary: "Our Projects"
    },
    about: {
      title: "About Us",
      history: "Serving Mbabane since 2015",
      mission: "Quality engineering",
      pitch: "On-time project delivery"
    },
    services: [{ title: "Civil Works", description: "Full structural construction", price: "Request Quote" }],
    features: [{ title: "Licensed", icon: "ShieldCheck", description: "CIC Registered" }],
    gallery: [],
    faqs: [],
    testimonials: [],
    blog: [],
    whatsappMessage: "Hello",
    contactPage: { title: "Contact", description: "Reach out", email: "contact@precisionbuilders.sz" },
    privacyPolicy: "Privacy policy",
    termsOfService: "Terms",
    notFoundPage: { title: "Not Found", message: "Missing page" },
    createdAt: now,
    updatedAt: now,
    version: 1,
    isDemo: false,
    dataType: "real",
    ...overrides
  };
}

let tempDataDir: string;
let remote: InMemoryRemoteBackend;

beforeEach(() => {
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sitescout_20a2_test_"));
  process.env.SITESCOUT_DATA_DIR = tempDataDir;
  (globalThis as any).localStorage = createMockWebStorage();
  (globalThis as any).sessionStorage = createMockWebStorage();

  resetPersistenceSyncForTests();
  clearBusinessPersistenceStore();
  clearBackupVaultForTesting();
  resetWebhookIdempotencyTracker();

  remote = new InMemoryRemoteBackend();
  setPersistenceRemoteAdapter(remote.createAdapter());
});

afterEach(() => {
  resetPersistenceSyncForTests();
  clearBackupVaultForTesting();
  clearDurableSubdir("webhook_idempotency");
  clearDurableSubdir("billing_webhooks");
  clearDurableSubdir("sandbox_sessions");
  try {
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup failures
  }
});

// =========================================================================
// 1. PERSISTENCE TESTS (Tests 1–7)
// =========================================================================

describe("Micro-Phase 20A-2: Persistence Tests (1-7)", () => {
  it("Test 1: Genuine prospect is persisted remotely & locally and survives reload", async () => {
    const uid = "user_alpha";
    setActiveSessionUid(uid);
    const biz = makeGenuineBusiness();

    const saveRes = await saveBusinessRecord(biz, uid);
    assert.strictEqual(saveRes.success, true);
    assert.strictEqual(saveRes.persistedToFirestore, true);
    assert.strictEqual(saveRes.saveState, "SAVED");

    // Simulate reload: clear browser cache & switch/rehydrate session from remote
    clearUidScopedStorage(uid);
    clearBusinessPersistenceStore(uid);
    const reloaded = await fetchUserBusinesses(uid);
    assert.strictEqual(reloaded.length, 1);
    assert.strictEqual(reloaded[0].name, "Mbabane Precision Builders");
    assert.strictEqual(reloaded[0].ownerId, uid);
  });

  it("Test 2: CRM notes, activities, and follow-ups persist cleanly to remote & UID-scoped cache", async () => {
    const uid = "user_alpha";
    setActiveSessionUid(uid);

    await addBusinessActivity("biz_crm_1", {
      businessId: "biz_crm_1",
      type: "preview_sent",
      title: "Sent preview link",
      description: "Initial WhatsApp outreach",
      timestamp: new Date().toISOString()
    }, uid);
    await addBusinessNote("biz_crm_1", { businessId: "biz_crm_1", content: "Owner requested quote on Friday" }, uid, "Owner");
    await addBusinessFollowUp("biz_crm_1", {
      businessId: "biz_crm_1",
      title: "Follow up on deposit",
      dueDate: "2026-12-12",
      channel: "whatsapp",
      status: "pending",
      notes: "Follow up on deposit"
    }, uid);

    const cols = new Set(remote.crmRecords.map((r) => r.col));
    assert.ok(cols.has("activities"));
    assert.ok(cols.has("notes"));
    assert.ok(cols.has("followups"));
    assert.strictEqual((await getBusinessNotes("biz_crm_1")).length, 1);
    assert.strictEqual((await getBusinessFollowUps("biz_crm_1")).length, 1);
    assert.ok((await getBusinessActivities("biz_crm_1", uid)).length >= 1);
  });

  it("Test 3: Prospect stage updates & lifecycle changes persist remotely", async () => {
    const uid = "user_alpha";
    setActiveSessionUid(uid);
    const biz = makeGenuineBusiness({ id: "biz_stage_01", ownerId: uid, userId: uid, salesStage: "DISCOVERED" });
    await saveBusinessRecord(biz, uid);

    const stageRes = await updateProspectStage(biz, "QUALIFIED", "Qualified after phone verification", "manual");
    assert.strictEqual(stageRes.success, true);
    assert.strictEqual(stageRes.stage, "QUALIFIED");
    assert.strictEqual(stageRes.saveState, "SAVED");

    const remoteSaved = await remote.createAdapter().loadBusinesses!(uid);
    assert.strictEqual(remoteSaved[0].salesStage, "QUALIFIED");
  });

  it("Test 4: Website project creation, editing & reload preserve incremented versions and edits", async () => {
    const uid = "user_alpha";
    setActiveSessionUid(uid);
    const siteV1 = makeSite({ id: "site_proj_1" });
    const res1 = await saveWebsiteProject(siteV1, uid);
    assert.strictEqual(res1.success, true);
    assert.strictEqual(res1.saveState, "SAVED");
    assert.strictEqual(res1.data?.version, 2);

    const editedSite = { ...res1.data!, hero: { ...res1.data!.hero, title: "Updated Hero Headline" } };
    const res2 = await saveWebsiteProject(editedSite, uid, { expectedVersion: 2 });
    assert.strictEqual(res2.success, true);
    assert.strictEqual(res2.data?.version, 3);

    // Clear local cache & reload from remote
    clearUidScopedStorage(uid);
    const reloaded = await loadUserWebsiteProjects(uid);
    assert.strictEqual(reloaded.length, 1);
    assert.strictEqual(reloaded[0].hero.title, "Updated Hero Headline");
    assert.strictEqual(reloaded[0].version, 3);
  });

  it("Test 5: Generated proposal saves remotely & locally with SAVED confirmation", async () => {
    const uid = "user_alpha";
    setActiveSessionUid(uid);
    const proposal: Proposal = {
      id: "prop_real_01",
      businessId: "biz_real_mbabane_01",
      businessName: "Mbabane Precision Builders",
      clientEmail: "contact@precisionbuilders.sz",
      clientName: "Mbabane Precision Builders",
      dateCreated: new Date().toISOString(),
      expiryDate: "2027-01-31",
      features: ["5-page mobile-first site", "WhatsApp CTA"],
      pricing: {
        packageName: "Starter Growth",
        packagePrice: 650,
        hostingPrice: 20,
        maintenancePrice: 29,
        domainPrice: 15,
        emailPrice: 0,
        seoPrice: 0,
        gbpOtpPrice: 0,
        logoPrice: 0,
        supportMonthlyPrice: 49,
        isRecurring: true
      },
      status: "sent",
      timeline: "7 days",
      terms: "50% deposit"
    };
    const res = await saveProposalRecord(proposal, uid, "site_proj_1");
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.saveState, "SAVED");
    assert.ok(remote.proposals.has(`${uid}::prop_real_01`));
  });

  it("Test 6: User preferences persist remotely and survive reload", async () => {
    const uid = "user_alpha";
    setActiveSessionUid(uid);
    const prefs: UserAppPreferences = {
      ownerUid: uid,
      darkMode: true,
      defaultCountry: "Eswatini",
      defaultCity: "Manzini",
      hasSeenOnboarding: true,
      updatedAt: new Date().toISOString()
    };
    const saveRes = await saveUserAppPreferences(prefs);
    assert.strictEqual(saveRes.success, true);
    assert.strictEqual(saveRes.saveState, "SAVED");

    clearUidScopedStorage(uid);
    const reloaded = await loadUserAppPreferences(uid);
    assert.ok(reloaded);
    assert.strictEqual(reloaded?.darkMode, true);
    assert.strictEqual(reloaded?.defaultCity, "Manzini");
  });

  it("Test 7: Server sandbox checkout session and webhook idempotency persist across simulated restarts", async () => {
    // 7a. Durable atomic storage (sandbox checkout sessions)
    const sessionRecord = { id: "cs_sandbox_restart_1", status: "PENDING_SANDBOX_CHECKOUT", uid: "owner_1", amount: 99 };
    writeAtomicJson("sandbox_sessions", "cs_sandbox_restart_1.json", sessionRecord);
    const reloadedSession = readAtomicJson<typeof sessionRecord>("sandbox_sessions", "cs_sandbox_restart_1.json");
    assert.deepStrictEqual(reloadedSession, sessionRecord);

    // 7b. WebhookIdempotencyTracker persisted across fresh instance (simulated restart)
    const trackerBefore = new WebhookIdempotencyTracker("webhook_idempotency");
    assert.strictEqual(trackerBefore.isProcessed("evt_restart_unique_1"), false);
    trackerBefore.recordProcessed("evt_restart_unique_1", "restart_check");
    const trackerAfterRestart = new WebhookIdempotencyTracker("webhook_idempotency");
    assert.strictEqual(trackerAfterRestart.isProcessed("evt_restart_unique_1"), true);

    // 7c. Stripe sandbox webhook event idempotency persisted across memory clear
    const secret = "whsec_test_persistence_secret";
    setActiveSessionUid("owner_1");
    const nowIso = new Date().toISOString();
    const billingBiz = makeGenuineBusiness({
      id: "biz_1",
      ownerId: "owner_1",
      userId: "owner_1",
      customerAccount: {
        id: "cus_1",
        customerId: "cus_1",
        businessId: "biz_1",
        businessName: "Mbabane Precision Builders",
        ownerUserId: "owner_1",
        primaryEmail: "owner@precision.sz",
        accountStatus: "ACTIVE",
        activeSubscriptionId: "sub_1",
        currentPlanId: "plan_basic",
        currentSubscriptionStatus: "TRIAL",
        createdAt: nowIso,
        updatedAt: nowIso,
        auditTrail: []
      },
      activeSubscription: {
        id: "sub_1",
        subscriptionId: "sub_1",
        customerId: "cus_1",
        businessId: "biz_1",
        planId: "plan_basic",
        planName: "Starter",
        status: "TRIAL",
        billingInterval: "MONTHLY",
        currency: "USD",
        unitPrice: 49,
        startDate: nowIso,
        currentPeriodStart: nowIso,
        currentPeriodEnd: nowIso,
        renewalDate: nowIso,
        entitlementsSnapshot: {} as any,
        auditTrail: [],
        createdAt: nowIso,
        updatedAt: nowIso
      }
    });
    const event: BillingEvent = {
      id: "evt_bill_persist_1",
      eventId: "evt_bill_persist_1",
      eventType: "invoice.paid",
      customerId: "cus_1",
      businessId: "biz_1",
      provider: "stripe",
      eventTimestamp: nowIso,
      processedAt: nowIso,
      status: "PROCESSED",
      isSandbox: true,
      payload: { transactionId: "tx_test_1", amountPaid: 49, currency: "USD" }
    };
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac("sha256", secret).update(`${ts}.${JSON.stringify(event)}`).digest("hex");
    const headers = { "stripe-signature": `t=${ts},v1=${sig}` };
    const first = await processSandboxBillingWebhook(billingBiz, event, headers, secret);
    assert.strictEqual(first.success, true);
    assert.strictEqual(first.eventStatus, "PROCESSED");

    // Clear in-memory Set only -> disk ledger still knows event was processed!
    clearProcessedWebhookMemoryOnlyForTesting();
    assert.strictEqual(isWebhookEventProcessed("evt_bill_persist_1"), true);
    const replay = await processSandboxBillingWebhook(billingBiz, event, headers, secret);
    assert.strictEqual(replay.eventStatus, "IGNORED_DUPLICATE");
  });
});

// =========================================================================
// 2. ACCOUNT ISOLATION TESTS (Tests 8–14)
// =========================================================================

describe("Micro-Phase 20A-2: Account Isolation Tests (8-14)", () => {
  it("Test 8: User B sees zero prospects, sites, CRM records, or preferences saved by User A", async () => {
    setActiveSessionUid("user_A");
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_a1", name: "User A Roofing" }), "user_A");
    await saveWebsiteProject(makeSite({ id: "site_a1", businessName: "User A Roofing" }), "user_A");
    await saveUserAppPreferences({ ownerUid: "user_A", darkMode: true, defaultCity: "Mbabane", updatedAt: new Date().toISOString() });

    setActiveSessionUid("user_B");
    assert.strictEqual(getLocalBusinessCache("user_B").length, 0);
    assert.strictEqual(getLocalUserSites("user_B").length, 0);
    assert.strictEqual((await fetchUserBusinesses("user_B")).length, 0);
    assert.strictEqual((await loadUserWebsiteProjects("user_B")).length, 0);
    assert.strictEqual(await loadUserAppPreferences("user_B"), null);
  });

  it("Test 9: Browser storage keys are strictly separated by ::uid:: and legacy unscoped keys are scrubbed", async () => {
    (globalThis as any).localStorage.setItem("sitescout_user_sites", JSON.stringify([{ id: "stale_leak" }]));
    (globalThis as any).localStorage.setItem("sitescout_user_businesses", JSON.stringify([{ id: "stale_biz" }]));
    (globalThis as any).localStorage.setItem("site_legacy_123", JSON.stringify({ id: "site_legacy_123" }));

    setActiveSessionUid("user_A");
    assert.strictEqual((globalThis as any).localStorage.getItem("sitescout_user_sites"), null);
    assert.strictEqual((globalThis as any).localStorage.getItem("sitescout_user_businesses"), null);
    assert.strictEqual((globalThis as any).localStorage.getItem("site_legacy_123"), null);

    writeScopedStorageJSON("sitescout_search_history_v1", [{ category: "Solar" }], "user_A");
    writeScopedStorageJSON("sitescout_search_history_v1", [{ category: "Plumbing" }], "user_B");

    const keyA = getScopedStorageKey("sitescout_search_history_v1", "user_A")!;
    const keyB = getScopedStorageKey("sitescout_search_history_v1", "user_B")!;
    assert.ok(keyA.includes("::uid::user_A"));
    assert.ok(keyB.includes("::uid::user_B"));
    assert.notStrictEqual(keyA, keyB);
    assert.strictEqual(readScopedStorageJSON<any[]>("sitescout_search_history_v1", "user_A")?.[0].category, "Solar");
    assert.strictEqual(readScopedStorageJSON<any[]>("sitescout_search_history_v1", "user_B")?.[0].category, "Plumbing");
  });

  it("Test 10: Pending sync queue & unconfirmed drafts are strictly isolated during account switch", async () => {
    setActiveSessionUid("user_A");
    saveUnconfirmedSiteDraft(makeSite({ id: "site_draft_A", hero: { title: "Draft A", subtitle: "", ctaPrimary: "", ctaSecondary: "" } }), "user_A");
    enqueuePendingSync({
      entityType: "business",
      entityId: "biz_pending_A",
      ownerUid: "user_A",
      operation: "upsert",
      payload: makeGenuineBusiness({ id: "biz_pending_A", ownerId: "user_A", userId: "user_A" })
    });
    assert.strictEqual(getPendingSyncQueue("user_A").length, 1);

    setActiveSessionUid("user_B");
    assert.strictEqual(getPendingSyncQueue().length, 0);
    assert.strictEqual(getUnconfirmedSiteDraft("site_draft_A"), null);
    const flushB = await flushPendingSyncQueue("user_B");
    assert.strictEqual(flushB.attempted, 0);

    // Switch back to User A -> User A's draft & pending sync remain untouched
    setActiveSessionUid("user_A");
    assert.strictEqual(getPendingSyncQueue("user_A").length, 1);
    assert.strictEqual(getUnconfirmedSiteDraft("site_draft_A", "user_A")?.site.hero.title, "Draft A");
  });

  it("Test 11: Sign-out exposes zero private cached or in-memory user data", async () => {
    setActiveSessionUid("user_A");
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_priv_1" }), "user_A");
    await saveWebsiteProject(makeSite({ id: "site_priv_1" }), "user_A");

    // Sign out
    setActiveSessionUid(null);
    assert.strictEqual(getActiveSessionUid(), null);
    assert.deepStrictEqual(getLocalBusinessCache(), []);
    assert.deepStrictEqual(getLocalUserSites(), []);
    assert.deepStrictEqual(getPendingSyncQueue(), []);
    assert.strictEqual(readScopedStorageJSON("sitescout_user_businesses"), null);
  });

  it("Test 12: Ownership enforcement blocks cross-account writes and reads", async () => {
    setActiveSessionUid("user_A");
    const bizA = makeGenuineBusiness({ id: "biz_owned_A", ownerId: "user_A", userId: "user_A" });
    await saveBusinessRecord(bizA, "user_A");

    setActiveSessionUid("user_B");
    assert.strictEqual(assertRecordOwnership(bizA, "user_B"), false);
    const maliciousBizSave = await saveBusinessRecord({ ...bizA, name: "Hijacked" }, "user_B");
    assert.strictEqual(maliciousBizSave.success, false);
    assert.strictEqual(maliciousBizSave.saveState, "SAVE_FAILED");

    const siteA = makeSite({ id: "site_owned_A", ownerId: "user_A", userId: "user_A" });
    const maliciousSiteSave = await saveWebsiteProject(siteA, "user_B");
    assert.strictEqual(maliciousSiteSave.success, false);
    assert.ok(maliciousSiteSave.error?.toLowerCase().includes("unauthorized"));
  });

  it("Test 13: Concurrent session switch invalidates stale in-flight async operations cleanly", async () => {
    const genA = getSessionGeneration();
    setActiveSessionUid("user_A");
    const startedGen = getSessionGeneration();
    assert.ok(startedGen > genA);
    assert.strictEqual(isSessionCurrent("user_A", startedGen), true);

    // Simulate user switching account while User A fetch is still in-flight
    setActiveSessionUid("user_B");
    assert.strictEqual(isSessionCurrent("user_A", startedGen), false);
    assert.strictEqual(isSessionCurrent("user_B", getSessionGeneration()), true);
  });

  it("Test 14: Similar business names across two accounts stay strictly isolated by owner UID", async () => {
    setActiveSessionUid("user_A");
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_same_a", name: "Apex Builders" }), "user_A");

    setActiveSessionUid("user_B");
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_same_b", name: "Apex Builders" }), "user_B");

    const listA = await fetchUserBusinesses("user_A");
    const listB = await fetchUserBusinesses("user_B");
    assert.strictEqual(listA.length, 1);
    assert.strictEqual(listB.length, 1);
    assert.strictEqual(listA[0].ownerId, "user_A");
    assert.strictEqual(listB[0].ownerId, "user_B");
  });
});

// =========================================================================
// 3. SAVE, ERROR & SYNCHRONIZATION TESTS (Tests 15–19)
// =========================================================================

describe("Micro-Phase 20A-2: Save, Error & Synchronization Tests (15-19)", () => {
  it("Test 15: Failed remote writes report SAVE_FAILED and never claim SAVED before confirmation", async () => {
    const uid = "user_sync_1";
    setActiveSessionUid(uid);
    remote.failNextSave = true;

    const bizRes = await saveBusinessRecord(makeGenuineBusiness({ id: "biz_fail_1" }), uid, { requireRemoteConfirmation: true });
    assert.strictEqual(bizRes.success, false);
    assert.strictEqual(bizRes.persistedToFirestore, false);
    assert.strictEqual(bizRes.saveState, "SAVE_FAILED");
    assert.ok(bizRes.error?.includes("Simulated Firestore"));

    remote.failNextSave = true;
    const siteRes = await saveWebsiteProject(makeSite({ id: "site_fail_1" }), uid);
    assert.strictEqual(siteRes.success, false);
    assert.strictEqual(siteRes.persistedToFirestore, false);
    assert.strictEqual(siteRes.saveState, "SAVE_FAILED");
    assert.strictEqual(siteRes.queuedForSync, true);
  });

  it("Test 16: Failed website save preserves local unconfirmed draft and keeps previous confirmed server version intact", async () => {
    const uid = "user_sync_2";
    setActiveSessionUid(uid);
    const v1 = await saveWebsiteProject(makeSite({ id: "site_draft_preserve", hero: { title: "Confirmed V1", subtitle: "", ctaPrimary: "", ctaSecondary: "" } }), uid);
    assert.strictEqual(v1.saveState, "SAVED");

    remote.failNextSave = true;
    const failedEdit = { ...v1.data!, hero: { ...v1.data!.hero, title: "Unsaved Local Edit" } };
    const failRes = await saveWebsiteProject(failedEdit, uid);
    assert.strictEqual(failRes.success, false);
    assert.strictEqual(failRes.saveState, "SAVE_FAILED");

    // Server still has confirmed V1, while UID-scoped unconfirmed draft holds "Unsaved Local Edit"
    const remoteStored = await remote.createAdapter().loadSite!(uid, "site_draft_preserve");
    assert.strictEqual(remoteStored.hero.title, "Confirmed V1");
    const recoveredDraft = getUnconfirmedSiteDraft("site_draft_preserve", uid);
    assert.strictEqual(recoveredDraft?.site.hero.title, "Unsaved Local Edit");
  });

  it("Test 17: Offline edit queues SYNC_PENDING and flushes cleanly to SAVED when back online", async () => {
    const uid = "user_offline_sync";
    setActiveSessionUid(uid);
    remote.offlineMode = true;

    const offlineBiz = await saveBusinessRecord(makeGenuineBusiness({ id: "biz_off_1" }), uid);
    const offlineSite = await saveWebsiteProject(makeSite({ id: "site_off_1" }), uid);
    assert.strictEqual(offlineBiz.saveState, "SYNC_PENDING");
    assert.strictEqual(offlineSite.saveState, "SYNC_PENDING");
    assert.strictEqual(getPendingSyncQueue(uid).length, 2);

    // Reconnect and flush
    remote.offlineMode = false;
    const flushRes = await flushPendingSyncQueue(uid);
    assert.strictEqual(flushRes.attempted, 2);
    assert.strictEqual(flushRes.succeeded, 2);
    assert.strictEqual(flushRes.remaining, 0);
    assert.strictEqual(getPendingSyncQueue(uid).length, 0);
    assert.strictEqual(getUnconfirmedSiteDraft("site_off_1", uid), null);
    assert.strictEqual((await remote.createAdapter().loadBusinesses!(uid)).length, 1);
    assert.strictEqual((await remote.createAdapter().loadSites!(uid)).length, 1);
  });

  it("Test 18: Retry synchronization deduplicates pending writes and avoids duplicate submissions", async () => {
    const uid = "user_dedupe_sync";
    setActiveSessionUid(uid);
    remote.offlineMode = true;

    // Repeatedly save same site offline -> single pending queue item (updated payload)
    await saveWebsiteProject(makeSite({ id: "site_dedupe_1", hero: { title: "Edit 1", subtitle: "", ctaPrimary: "", ctaSecondary: "" } }), uid);
    await saveWebsiteProject(makeSite({ id: "site_dedupe_1", hero: { title: "Edit 2", subtitle: "", ctaPrimary: "", ctaSecondary: "" } }), uid);
    assert.strictEqual(getPendingSyncQueue(uid).length, 1);

    // Simulate concurrent flush calls while online -> only executes once cleanly
    remote.offlineMode = false;
    const [f1, f2] = await Promise.all([flushPendingSyncQueue(uid), flushPendingSyncQueue(uid)]);
    assert.strictEqual(f1.succeeded, 1);
    assert.strictEqual(f2.succeeded, 1);
    assert.strictEqual(remote.saveCalls, 1);
    assert.strictEqual((await remote.createAdapter().loadSite!(uid, "site_dedupe_1")).hero.title, "Edit 2");
  });

  it("Test 19: Stale draft concurrency conflict is detected and refuses silent overwrite unless explicitly confirmed", async () => {
    const uid = "user_conflict";
    setActiveSessionUid(uid);
    const v1 = await saveWebsiteProject(makeSite({ id: "site_conflict_1", version: 0 }), uid);
    assert.strictEqual(v1.data?.version, 1);

    // Simulate another tab/device advancing remote to v2
    const v2 = await saveWebsiteProject({ ...v1.data!, hero: { ...v1.data!.hero, title: "Remote Tab V2" } }, uid, { expectedVersion: 1 });
    assert.strictEqual(v2.data?.version, 2);

    // Older tab still thinks base is v1
    const staleDraft = { ...v1.data!, hero: { ...v1.data!.hero, title: "Stale Tab Edit" } };
    saveUnconfirmedSiteDraft(staleDraft, uid, { baseVersion: 1 });
    const draftResolution = resolveDraftVsServer(getUnconfirmedSiteDraft("site_conflict_1", uid), v2.data!);
    assert.strictEqual(draftResolution.status, "CONFLICT");
    assert.strictEqual(draftResolution.hasConflict, true);

    const conflictAttempt = await saveWebsiteProject(staleDraft, uid, { expectedVersion: 1 });
    assert.strictEqual(conflictAttempt.success, false);
    assert.strictEqual(conflictAttempt.concurrencyConflict, true);
    assert.strictEqual(conflictAttempt.remoteVersion, 2);
  });
});

// =========================================================================
// 4. BACKUP & RECOVERY TESTS (Tests 20–28)
// =========================================================================

describe("Micro-Phase 20A-2: Backup & Recovery Tests (20-28)", () => {
  it("Test 20: Owner backup covers all key domains, computes SHA-256 checksum, and persists durably", async () => {
    const uid = "owner_backup_1";
    setActiveSessionUid(uid);
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_bck_1", ownerId: uid, userId: uid }), uid);
    await saveWebsiteProject(makeSite({ id: "site_bck_1", ownerId: uid, userId: uid }), uid);
    await saveUserAppPreferences({ ownerUid: uid, darkMode: false, defaultCountry: "Eswatini", updatedAt: new Date().toISOString() });

    const snapshot = await createCanonicalBackup({
      environment: "production",
      ownerUid: uid,
      customData: {
        proposals: [{
          id: "prop_bck_1",
          businessId: "biz_bck_1",
          businessName: "Mbabane Precision Builders",
          clientEmail: "contact@precisionbuilders.sz",
          clientName: "Mbabane Precision Builders",
          dateCreated: new Date().toISOString(),
          expiryDate: "2027-01-31",
          features: ["Web"],
          pricing: {
            packageName: "Starter",
            packagePrice: 500,
            hostingPrice: 20,
            maintenancePrice: 20,
            domainPrice: 15,
            emailPrice: 0,
            seoPrice: 0,
            gbpOtpPrice: 0,
            logoPrice: 0,
            supportMonthlyPrice: 40,
            isRecurring: true
          },
          status: "sent",
          timeline: "7 days",
          terms: "Net 7"
        }],
        invoices: [{ id: "inv_1", total: 500 }],
        payments: [{ id: "pay_1", amount: 500 }]
      }
    });

    assert.ok(snapshot.backupId.startsWith("bck_"));
    assert.strictEqual(snapshot.checksumSha256.length, 64);
    assert.strictEqual(snapshot.data.businesses.length, 1);
    assert.strictEqual(snapshot.data.websiteProjects.length, 1);
    assert.strictEqual(snapshot.data.proposals?.length, 1);
    assert.strictEqual(snapshot.data.invoices?.length, 1);
    assert.strictEqual(snapshot.data.payments?.length, 1);
    assert.ok(snapshot.data.userPreferences);

    const integrity = verifyBackupIntegrity(snapshot);
    assert.strictEqual(integrity.valid, true);
    assert.strictEqual(integrity.checksumMatches, true);
    assert.ok(getCanonicalBackup(snapshot.backupId));
  });

  it("Test 21: Secret-scrubbing removes API keys, webhook secrets, and tokens from backups", async () => {
    const dirtyPayload = {
      businesses: [{ id: "biz_sec", name: "Safe Co", apiKey: "AIzaSySecretKey123", webhookSecret: "whsec_super_secret" }],
      nested: { accessToken: "ya29.secret_oauth", passwordHash: "$2b$10$hash" }
    };
    const scrubbed = sanitizeDataForBackup(dirtyPayload);
    const json = JSON.stringify(scrubbed);
    assert.ok(!json.includes("AIzaSySecretKey123"));
    assert.ok(!json.includes("whsec_super_secret"));
    assert.ok(!json.includes("ya29.secret_oauth"));
    assert.ok(!json.includes("$2b$10$hash"));
    assert.strictEqual(scrubbed.businesses[0].apiKey, undefined);
    assert.strictEqual(scrubbed.nested.passwordHash, undefined);
  });

  it("Test 22: Incomplete or failed backup creation aborts cleanly and stores nothing corrupt", async () => {
    const uid = "owner_bck_fail";
    setActiveSessionUid(uid);
    await assert.rejects(
      async () => {
        await createCanonicalBackup({ ownerUid: uid, simulateWriteFailure: true });
      },
      /Simulated backup persistence failure/
    );
    assert.strictEqual(listCanonicalBackups().length, 0);
  });

  it("Test 23: Tampered or corrupted backup fails integrity validation and is rejected cleanly on restore", async () => {
    const uid = "owner_tamper";
    setActiveSessionUid(uid);
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_t1", ownerId: uid, userId: uid }), uid);
    const snapshot = await createCanonicalBackup({ ownerUid: uid });

    // Corrupt a single character inside backup data
    const tampered = JSON.parse(JSON.stringify(snapshot));
    tampered.data.businesses[0].name = "Tampered Corp";

    const report = verifyBackupIntegrity(tampered);
    assert.strictEqual(report.valid, false);
    assert.strictEqual(report.checksumMatches, false);

    const restoreRes = await restoreOwnerBackup(tampered, { uid, role: "ADMIN" });
    assert.strictEqual(restoreRes.success, false);
    assert.ok(restoreRes.errors[0].includes("Cannot restore invalid/corrupted backup"));
    assert.strictEqual(getLocalBusinessCache(uid)[0].name, "Mbabane Precision Builders");
  });

  it("Test 24: Safe non-destructive merge restore adds missing data without clobbering newer live records", async () => {
    const uid = "owner_merge";
    setActiveSessionUid(uid);
    const oldTime = "2026-01-01T10:00:00.000Z";
    const newTime = "2026-12-01T10:00:00.000Z";

    const snapshotBizA = makeGenuineBusiness({ id: "biz_a", name: "Old Name A", updatedAt: oldTime, ownerId: uid, userId: uid });
    const snapshotBizB = makeGenuineBusiness({ id: "biz_b", name: "Missing Record B", updatedAt: oldTime, ownerId: uid, userId: uid });
    setLocalBusinessCache([snapshotBizA, snapshotBizB], uid);
    const backup = await createCanonicalBackup({ ownerUid: uid });

    // Live state evolves: Biz A updated newer; Biz B accidentally deleted
    setLocalBusinessCache([makeGenuineBusiness({ id: "biz_a", name: "Newer Live Name A", updatedAt: newTime, ownerId: uid, userId: uid })], uid);

    const conflicts = detectBackupConflicts(backup, uid);
    assert.strictEqual(conflicts.length, 1);

    const restoreRes = await restoreOwnerBackup(backup, { uid, role: "ADMIN" }, { mode: "merge", targetUid: uid });
    assert.strictEqual(restoreRes.success, true);
    assert.strictEqual(restoreRes.mode, "merge");
    assert.strictEqual(restoreRes.skippedNewerCount, 1);
    const afterCache = getLocalBusinessCache(uid);
    assert.strictEqual(afterCache.length, 2);
    assert.strictEqual(afterCache.find((b) => b.id === "biz_a")?.name, "Newer Live Name A");
    assert.strictEqual(afterCache.find((b) => b.id === "biz_b")?.name, "Missing Record B");
  });

  it("Test 25: Destructive replace restore requires explicit confirmation phrase before executing", async () => {
    const uid = "owner_replace";
    setActiveSessionUid(uid);
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_rep_1", ownerId: uid, userId: uid }), uid);
    const snapshot = await createCanonicalBackup({ ownerUid: uid });

    // Missing confirmation phrase -> must be rejected cleanly
    const rejected = await restoreOwnerBackup(snapshot, { uid, role: "ADMIN" }, { mode: "replace", targetUid: uid });
    assert.strictEqual(rejected.success, false);
    assert.ok(rejected.errors[0].includes("CONFIRM_RESTORE_REPLACE"));

    // Confirmed replace -> succeeds
    const confirmed = await restoreOwnerBackup(snapshot, { uid, role: "ADMIN" }, {
      mode: "replace",
      confirmDestructiveReplace: true,
      confirmationPhrase: "CONFIRM_RESTORE_REPLACE",
      targetUid: uid
    });
    assert.strictEqual(confirmed.success, true);
    assert.strictEqual(confirmed.mode, "replace");
  });

  it("Test 26: Pre-restoration safety backup is automatically created before modifying live state", async () => {
    const uid = "owner_prerestore";
    setActiveSessionUid(uid);
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_orig", name: "Original Co", ownerId: uid, userId: uid }), uid);
    const oldBackup = await createCanonicalBackup({ ownerUid: uid });

    // Change live data before restoring old backup
    setLocalBusinessCache([makeGenuineBusiness({ id: "biz_new_live", name: "Live Before Restore", ownerId: uid, userId: uid })], uid);

    const res = await restoreOwnerBackup(oldBackup, { uid, role: "ADMIN" }, {
      mode: "replace",
      confirmDestructiveReplace: true,
      confirmationPhrase: "CONFIRM_RESTORE_REPLACE",
      targetUid: uid
    });
    assert.strictEqual(res.success, true);
    assert.ok(res.preRestoreBackupId);
    const preSnapshot = getCanonicalBackup(res.preRestoreBackupId!);
    assert.ok(preSnapshot);
    assert.strictEqual(preSnapshot?.data.businesses[0].name, "Live Before Restore");
  });

  it("Test 27: Non-owner / unauthorized user is forbidden from restoring another account's backup", async () => {
    setActiveSessionUid("owner_victim");
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_v1", ownerId: "owner_victim", userId: "owner_victim" }), "owner_victim");
    const victimBackup = await createCanonicalBackup({ ownerUid: "owner_victim" });

    const attempt = await restoreOwnerBackup(victimBackup, { uid: "attacker_user", role: "USER" });
    assert.strictEqual(attempt.success, false);
    assert.ok(attempt.errors[0].includes("Forbidden"));
  });

  it("Test 28: Isolated disaster recovery verification restores cleanly without altering live data", async () => {
    const uid = "owner_drill";
    setActiveSessionUid(uid);
    await saveBusinessRecord(makeGenuineBusiness({ id: "biz_drill_1", ownerId: uid, userId: uid }), uid);
    const snapshot = await createCanonicalBackup({ ownerUid: uid });

    const isoRes = await restoreBackupToIsolatedTarget(snapshot, `drill_${Date.now()}`);
    assert.strictEqual(isoRes.success, true);
    assert.strictEqual(isoRes.restoredCounts.businesses, 1);
    assert.strictEqual(getLocalBusinessCache(uid).length, 1);
  });
});

// =========================================================================
// 5. REGRESSION TESTS (Tests 29–34)
// =========================================================================

describe("Micro-Phase 20A-2: Regression Tests (29-34)", () => {
  it("Test 29: Simulated/demo records never enter genuine owner backups or genuine qualification", async () => {
    const uid = "owner_reg_sim";
    setActiveSessionUid(uid);
    const demoBiz: Business = {
      ...makeGenuineBusiness({ id: "demo-fake-1", name: "Demo Sandpit Business" }),
      isDemo: true,
      dataType: "demo"
    };
    const qual = evaluateProspectQualification(demoBiz);
    assert.strictEqual(qual.status, "DISQUALIFIED");

    const snapshot = await createCanonicalBackup({
      ownerUid: uid,
      customData: { businesses: [demoBiz, makeGenuineBusiness({ id: "biz_real_keep", ownerId: uid, userId: uid })] }
    });
    assert.strictEqual(snapshot.data.businesses.length, 1);
    assert.strictEqual(snapshot.data.businesses[0].id, "biz_real_keep");
  });

  it("Test 30: Micro-Phase 20A-0R auth hardening rejects preview/test bypass tokens", async () => {
    let rejectedCount = 0;
    for (const forged of ["test_portal_admin", "sess_forged", "preview_super_admin", "dev_token"]) {
      const res = await verifyFirebaseIdToken(forged);
      if (!res.valid) rejectedCount++;
    }
    assert.strictEqual(rejectedCount, 4);
  });

  it("Test 31: Micro-Phase 20A-1 live directory truth & CIC Eswatini parsing remain intact", () => {
    assert.strictEqual(shouldQueryCicEswatiniDirectory({ category: "Construction", city: "Mbabane", country: "Eswatini" }), true);
    const cicRec = formatCicRecordAsRawBusiness(
      {
        register_company: "Swazi Civil Contractors",
        register_telephone: "+268 2404 1122",
        register_email: "info@swazicivil.sz",
        register_physical_address: "Mbabane",
        register_grade: "B1",
        register_category: "Building Works"
      },
      "Construction",
      "Mbabane, Eswatini"
    );
    assert.ok(cicRec);
    assert.strictEqual(cicRec?.email, "info@swazicivil.sz");
    const outage = handleSearchProviderFailure("OpenStreetMap", "503", false);
    assert.strictEqual(outage.isFallback, false);
    assert.deepStrictEqual(outage.businesses, []);
  });

  it("Test 32: Legacy pre-20A-2 genuine business record saves cleanly with owner & version migration", async () => {
    const uid = "owner_legacy_mig";
    setActiveSessionUid(uid);
    const legacyBiz = makeGenuineBusiness({ id: "biz_legacy_2025", ownerId: undefined, userId: undefined, version: undefined });
    const res = await saveBusinessRecord(legacyBiz, uid);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.business.ownerId, uid);
    assert.strictEqual(res.business.version, 1);
    assert.strictEqual(res.business.dataType, "real");
  });

  it("Test 33: Deterministic deduplication merges duplicate leads cleanly per owner", () => {
    const b1 = makeGenuineBusiness({ id: "biz_d1", name: "Royal Swazi Builders", phone: "+268 7600 1111", email: undefined });
    const b2 = makeGenuineBusiness({ id: "biz_d2", name: "Royal Swazi Builders", phone: "+268 7600 1111", email: "sales@royalswazi.sz" });
    const deduped = deduplicateAndIngestBusinesses([b1], [b2], { defaultUserId: "owner_dup" });
    assert.strictEqual(deduped.consolidated.length, 1);
    assert.strictEqual(deduped.consolidated[0].email, "sales@royalswazi.sz");
  });

  it("Test 34: CSRF, config safety & billing webhook signature verification remain intact", () => {
    const badCsrf = validateCsrfProtection(
      { method: "POST", headers: { origin: "https://evil.example.com" } } as any,
      ["https://sitescout.ai"]
    );
    assert.strictEqual(badCsrf.allowed, false);

    const cfg = validateServerConfig({ NODE_ENV: "production", APP_SECRET: "strong_secret_value" });
    assert.strictEqual(typeof cfg.isValid, "boolean");

    const secret = "whsec_reg_check";
    const body = JSON.stringify({ id: "evt_sig_1", type: "checkout.session.completed" });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    const verified = verifyPaymentWebhookSignature({ "stripe-signature": `t=${ts},v1=${sig}` }, body, secret);
    assert.strictEqual(verified.verified, true);
  });
});
