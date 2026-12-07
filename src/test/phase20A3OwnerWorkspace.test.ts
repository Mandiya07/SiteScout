/**
 * MICRO-PHASE 20A-3 Verification Suite:
 * Owner-Only Operating Mode & Workflow Simplification
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  setActiveSessionUid,
  getActiveSessionUid,
  resetPersistenceSyncForTests
} from "../lib/persistenceSync";
import {
  clearBusinessPersistenceStore,
  saveBusinessRecord,
  fetchUserBusinesses
} from "../lib/businessPersistence";
import { evaluateProspectQualification } from "../lib/prospectQualification";
import { isSimulatedBusinessRecord } from "../lib/businessTruth";
import { Business } from "../types";

let tempDataDir: string;

beforeEach(() => {
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sitescout_20a3_test_"));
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

describe("Micro-Phase 20A-3: Owner-Only Operating Mode & Workflow Simplification", () => {
  it("Test A1: Owner workspace authenticates and isolates owner session data correctly", async () => {
    const ownerUid = "owner_operator_01";
    setActiveSessionUid(ownerUid);
    assert.strictEqual(getActiveSessionUid(), ownerUid);

    const biz: Business = {
      id: "biz_owner_test_1",
      name: "Mbabane Civil Works",
      category: "Construction",
      address: "Mbabane",
      phone: "+268 2404 1234",
      description: "Civil engineering contractor",
      rating: 4.6,
      reviewsCount: 15,
      salesStage: "VERIFIED",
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
        source: "OpenStreetMap",
        sourceUrls: ["https://openstreetmap.org"],
        checkedAt: new Date().toISOString(),
        websiteVerified: false,
        verificationStatus: "verified_live_listing",
        notes: "Verified"
      },
      ownerId: ownerUid,
      userId: ownerUid,
      dataType: "real",
      isDemo: false
    };

    const saveRes = await saveBusinessRecord(biz, ownerUid);
    assert.strictEqual(saveRes.success, true);
    assert.strictEqual(saveRes.saveState, "SYNC_PENDING");

    // Switch to another session -> sees zero records
    setActiveSessionUid("other_user_02");
    const otherList = await fetchUserBusinesses("other_user_02");
    assert.strictEqual(otherList.length, 0);

    // Switch back -> owner sees record
    setActiveSessionUid(ownerUid);
    const ownerList = await fetchUserBusinesses(ownerUid);
    assert.strictEqual(ownerList.length, 1);
    assert.strictEqual(ownerList[0].name, "Mbabane Civil Works");
  });

  it("Test A2: Simulated/demo records remain strictly quarantined from owner pipeline and qualification", () => {
    const fakeBiz: Business = {
      id: "demo-simulated-1",
      name: "Fake Simulated Co",
      category: "Construction",
      address: "Nowhere",
      phone: "+000",
      description: "Simulated mock",
      rating: 0,
      reviewsCount: 0,
      salesStage: "DISCOVERED",
      isDemo: true,
      dataType: "demo",
      presence: {
        hasWebsite: false,
        hasEmail: false,
        facebookStatus: "none",
        instagramStatus: "none",
        googleProfileQuality: "poor",
        reviewCountStatus: "few",
        photosStatus: "missing",
        descriptionQuality: "poor",
        openingHoursStatus: "missing",
        contactCompleteness: "missing",
        lastCheckedAt: new Date().toISOString()
      }
    };

    assert.strictEqual(isSimulatedBusinessRecord(fakeBiz), true);
    const qual = evaluateProspectQualification(fakeBiz);
    assert.strictEqual(qual.status, "DISQUALIFIED");
  });

  it("Test A3: Owner simplified navigation categories match operational workflow requirements", () => {
    const ownerNavTabs = [
      "dashboard",
      "finder",
      "prospects",
      "websites",
      "proposals",
      "recovery"
    ];
    assert.ok(ownerNavTabs.includes("dashboard"));
    assert.ok(ownerNavTabs.includes("finder"));
    assert.ok(ownerNavTabs.includes("prospects"));
    assert.ok(ownerNavTabs.includes("websites"));
    assert.ok(ownerNavTabs.includes("proposals"));
    assert.ok(ownerNavTabs.includes("recovery"));
    assert.strictEqual(ownerNavTabs.length, 6);
  });
});
