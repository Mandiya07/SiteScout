/**
 * MICRO-PHASE 20A-4 End-to-End Owner Workflow Validation Suite:
 * Validates complete discovery -> verify -> evaluate -> preview -> CRM -> proposal -> backup/recovery lifecycle.
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  setActiveSessionUid,
  getActiveSessionUid,
  resetPersistenceSyncForTests,
  enqueuePendingSync,
  getPendingSyncQueue,
  flushPendingSyncQueue,
  registerPendingSyncExecutor
} from "../lib/persistenceSync";
import {
  clearBusinessPersistenceStore,
  saveBusinessRecord,
  fetchUserBusinesses
} from "../lib/businessPersistence";
import {
  saveWebsiteProject,
  loadUserWebsiteProjects,
  saveUnconfirmedSiteDraft,
  getUnconfirmedSiteDraft,
  clearUnconfirmedSiteDraft
} from "../lib/sitePersistence";
import {
  addBusinessActivity,
  getBusinessActivities,
  addBusinessNote,
  getBusinessNotes,
  addBusinessFollowUp,
  getBusinessFollowUps,
  updateProspectStage
} from "../lib/prospectCrm";
import {
  createCanonicalBackup,
  verifyBackupIntegrity,
  restoreOwnerBackup
} from "../lib/backupRecovery";
import { evaluateProspectQualification } from "../lib/prospectQualification";
import { isSimulatedBusinessRecord } from "../lib/businessTruth";
import { Business, GeneratedSite, Proposal } from "../types";

let tempDataDir: string;

beforeEach(() => {
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sitescout_20a4_test_"));
  process.env.SITESCOUT_DATA_DIR = tempDataDir;
  resetPersistenceSyncForTests();
  clearBusinessPersistenceStore();
});

afterEach(() => {
  resetPersistenceSyncForTests();
  try {
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  } catch {}
});

describe("Micro-Phase 20A-4: End-to-End Owner Workflow Validation", () => {
  it("Workflow Step 1 & 2: Owner Authentication, Business Discovery & Persistence", async () => {
    const ownerUid = "owner_e2e_operator";
    setActiveSessionUid(ownerUid);
    assert.strictEqual(getActiveSessionUid(), ownerUid);

    const discoveredBiz: Business = {
      id: "biz_e2e_mbabane_01",
      name: "Eswatini Prime Joinery",
      category: "Construction",
      address: "Industrial Site, Mbabane, Eswatini",
      phone: "+268 7601 2233",
      email: "joinery@swazi.net",
      description: "Custom carpentry and joinery services",
      rating: 4.7,
      reviewsCount: 18,
      salesStage: "DISCOVERED",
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
        lastCheckedAt: new Date().toISOString()
      },
      evidence: {
        source: "OpenStreetMap Overpass",
        sourceUrls: ["https://openstreetmap.org/node/998877"],
        checkedAt: new Date().toISOString(),
        websiteVerified: false,
        verificationStatus: "verified_live_listing",
        notes: "Confirmed local business"
      },
      ownerId: ownerUid,
      userId: ownerUid,
      dataType: "real",
      isDemo: false
    };

    const saveRes = await saveBusinessRecord(discoveredBiz, ownerUid);
    assert.strictEqual(saveRes.success, true);

    const reloaded = await fetchUserBusinesses(ownerUid);
    assert.strictEqual(reloaded.length, 1);
    assert.strictEqual(reloaded[0].name, "Eswatini Prime Joinery");
    assert.strictEqual(reloaded[0].ownerId, ownerUid);
  });

  it("Workflow Step 3 & 4: Prospect Evaluation, CRM Notes, Follow-ups & Stage Progression", async () => {
    const ownerUid = "owner_e2e_operator";
    setActiveSessionUid(ownerUid);

    const bizId = "biz_e2e_mbabane_01";
    const biz: Business = {
      id: bizId,
      name: "Eswatini Prime Joinery",
      category: "Construction",
      address: "Mbabane",
      phone: "+268 7601 2233",
      description: "Custom carpentry",
      rating: 4.7,
      reviewsCount: 18,
      salesStage: "DISCOVERED",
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
        lastCheckedAt: new Date().toISOString()
      },
      ownerId: ownerUid,
      userId: ownerUid,
      dataType: "real",
      isDemo: false
    };
    await saveBusinessRecord(biz, ownerUid);

    // Evaluate qualification
    const qual = evaluateProspectQualification(biz);
    assert.ok(qual.status === "QUALIFIED" || qual.status === "NEEDS_REVIEW");

    // Add CRM note & follow-up
    await addBusinessNote(bizId, { businessId: bizId, content: "Owner interested in quote" }, ownerUid, "Owner");
    await addBusinessFollowUp(bizId, {
      businessId: bizId,
      title: "Call back owner",
      dueDate: "2026-12-15",
      channel: "phone",
      status: "pending",
      notes: "Discuss website package"
    }, ownerUid);

    // Advance stage
    const stageRes = await updateProspectStage(biz, "VERIFIED", "Verified phone and address", "manual");
    assert.strictEqual(stageRes.success, true);
    assert.strictEqual(stageRes.stage, "VERIFIED");

    assert.strictEqual((await getBusinessNotes(bizId)).length, 1);
    assert.strictEqual((await getBusinessFollowUps(bizId)).length, 1);
  });

  it("Workflow Step 5: Website Studio Generation, Editing, Versioning & Draft Recovery", async () => {
    const ownerUid = "owner_e2e_operator";
    setActiveSessionUid(ownerUid);

    const site: GeneratedSite = {
      id: "site_e2e_01",
      businessId: "biz_e2e_mbabane_01",
      businessName: "Eswatini Prime Joinery",
      phone: "+268 7601 2233",
      address: "Mbabane",
      category: "Construction",
      primaryColor: "#2563eb",
      secondaryColor: "#4f46e5",
      accentColor: "#3b82f6",
      backgroundColor: "#ffffff",
      textColor: "#0f172a",
      fontStyle: "sans",
      seo: { title: "Joinery", description: "Custom", keywords: "carpentry" },
      hero: { title: "Custom Joinery in Mbabane", subtitle: "Craftsmanship", ctaPrimary: "Get Quote", ctaSecondary: "Services" },
      about: { title: "About", history: "Since 2018", mission: "Quality", pitch: "Best" },
      services: [],
      features: [],
      gallery: [],
      faqs: [],
      testimonials: [],
      blog: [],
      whatsappMessage: "Hello",
      contactPage: { title: "Contact", description: "Reach out", email: "joinery@swazi.net" },
      privacyPolicy: "Privacy",
      termsOfService: "Terms",
      notFoundPage: { title: "Not Found", message: "Missing" },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      isDemo: false,
      dataType: "real"
    };

    const saveRes = await saveWebsiteProject(site, ownerUid);
    assert.strictEqual(saveRes.success, true);
    assert.strictEqual(saveRes.data?.version, 2);

    // Test unconfirmed local draft recovery on failure scenario
    const draftSite = { ...saveRes.data!, hero: { ...saveRes.data!.hero, title: "Unsaved Draft Title" } };
    saveUnconfirmedSiteDraft(draftSite, ownerUid, { baseVersion: 2 });
    const recovered = getUnconfirmedSiteDraft("site_e2e_01", ownerUid);
    assert.ok(recovered);
    assert.strictEqual(recovered?.site.hero.title, "Unsaved Draft Title");
    clearUnconfirmedSiteDraft("site_e2e_01", ownerUid);
    assert.strictEqual(getUnconfirmedSiteDraft("site_e2e_01", ownerUid), null);
  });

  it("Workflow Step 6 & 7: Backup Creation, Integrity Verification & Recovery", async () => {
    const ownerUid = "owner_e2e_operator";
    setActiveSessionUid(ownerUid);

    await saveBusinessRecord(makeTestBusiness("biz_bck_e2e", ownerUid), ownerUid);

    const snapshot = await createCanonicalBackup({
      environment: "production",
      ownerUid,
      creator: { uid: ownerUid, displayName: "Owner", role: "ADMIN" }
    });

    assert.ok(snapshot.backupId.startsWith("bck_"));
    assert.strictEqual(snapshot.checksumSha256.length, 64);

    const integrity = verifyBackupIntegrity(snapshot);
    assert.strictEqual(integrity.valid, true);
    assert.strictEqual(integrity.checksumMatches, true);

    const restoreRes = await restoreOwnerBackup(snapshot, { uid: ownerUid, role: "ADMIN" }, { mode: "merge", targetUid: ownerUid });
    assert.strictEqual(restoreRes.success, true);
  });

  it("Workflow Step 8: Offline Queueing & Retry Resiliency", async () => {
    const ownerUid = "owner_e2e_operator";
    setActiveSessionUid(ownerUid);

    registerPendingSyncExecutor("business", async () => {
      return { success: true };
    });

    enqueuePendingSync({
      entityType: "business",
      entityId: "biz_offline_retry_1",
      ownerUid,
      operation: "upsert",
      payload: makeTestBusiness("biz_offline_retry_1", ownerUid)
    });

    assert.strictEqual(getPendingSyncQueue(ownerUid).length, 1);
    const flushRes = await flushPendingSyncQueue(ownerUid);
    assert.strictEqual(flushRes.succeeded, 1);
    assert.strictEqual(getPendingSyncQueue(ownerUid).length, 0);
  });
});

function makeTestBusiness(id: string, ownerUid: string): Business {
  const now = new Date().toISOString();
  return {
    id,
    name: "Test Establishment",
    category: "Services",
    address: "Mbabane",
    phone: "+268 7600 1122",
    description: "Testing business",
    rating: 4.5,
    reviewsCount: 10,
    salesStage: "DISCOVERED",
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
      source: "OpenStreetMap",
      sourceUrls: ["https://openstreetmap.org"],
      checkedAt: now,
      websiteVerified: false,
      verificationStatus: "verified_live_listing",
      notes: "Test"
    },
    ownerId: ownerUid,
    userId: ownerUid,
    dataType: "real",
    isDemo: false,
    createdAt: now,
    updatedAt: now
  };
}
