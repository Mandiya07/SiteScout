/**
 * MICRO-PHASE 20A-1 Verification Suite:
 * Genuine Business Discovery, Evidence Enforcement & Synthetic Data Separation
 */

import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";

import { getClientMockBusinesses, createDemoSandboxBusinesses } from "../lib/clientFallback";
import {
  buildBusinessTruthProfile,
  isGenericDirectorySearchUrl,
  isEvidenceStale,
  resolveEvidenceAssociation,
  findEvidenceForBusiness,
  isSimulatedBusinessRecord,
  isExplicitlyUnreviewedForPipeline,
  classifyBusinessRecord
} from "../lib/businessTruth";
import { filterAndRankSearchResults, handleSearchProviderFailure } from "../lib/searchNormalization";
import { shouldQueryCicEswatiniDirectory, formatCicRecordAsRawBusiness } from "../../server/services/contactLookupService";
import { determineWebsiteStatusFromAudit, normalizeCanonicalWebsiteStatus } from "../../server/services/auditService";
import {
  areEntityNamesCompatible,
  deduplicateAndIngestBusinesses,
  mergeBusinessRecords
} from "../lib/businessIdentity";
import { calculateStructuredOpportunityResult } from "../../server/services/prospectService";
import {
  evaluateProspectQualification,
  applyQualificationOverride
} from "../lib/prospectQualification";
import {
  executeProspectReviewAction,
  getProspectReviewReasons,
  isProspectInReviewQueue
} from "../lib/prospectReviewQueue";
import {
  createProspectFromVerifiedBusiness,
  calculateCrmDashboardAnalytics
} from "../lib/prospectCrm";
import {
  clearBusinessPersistenceStore,
  saveBusinessRecord,
  fetchUserBusinesses
} from "../lib/businessPersistence";
import { generatePersonalizedOutreachDraft } from "../lib/prospectOutreachDrafting";
import {
  validatePreflightDelivery,
  approveOutreachDraft,
  deliverOutreachMessage
} from "../lib/prospectOutreachDelivery";
import { dispatchDemoWebsite } from "../lib/demoOutreach";
import { createCommercialDocument, sendCommercialDocument } from "../lib/commercialDocuments";
import { initiateCustomerOnboarding } from "../lib/customerOnboarding";
import { convertProspectToCustomer } from "../lib/customerSubscription";
import { Business, GeneratedSite, TaskAssignee } from "../types";

const reviewerActor: TaskAssignee = {
  uid: "owner_reviewer_1",
  displayName: "Owner Operator",
  email: "owner@sitescout.local",
  role: "Admin"
};

function makeGenuineEvidenceBusiness(overrides: Partial<Business> = {}): Business {
  const now = new Date().toISOString();
  return {
    id: "biz_genuine_mbabane_solar",
    name: "Highveld Solar & Electrical",
    category: "Solar",
    address: "Plot 42 Sheffield Road, Mbabane, Eswatini",
    phone: "+268 7601 4455",
    email: "info@highveldsolar.sz",
    rating: 4.6,
    reviewsCount: 14,
    sourceId: "osm_node_998877",
    sourceUrl: "https://www.openstreetmap.org/node/998877",
    directorySource: "OpenStreetMap Overpass/Nominatim",
    createdAt: now,
    dataType: "real",
    verificationState: "VERIFIED",
    recordClassification: "REQUIRES_REVIEW",
    pipelineEligibility: "REQUIRES_REVIEW",
    reviewState: "PENDING",
    qualificationStatus: "NEEDS_REVIEW",
    websiteNeedStatus: "WEBSITE_CONFIRMED_ABSENT",
    presence: {
      hasWebsite: false,
      websiteStatus: "WEBSITE_NOT_DISCOVERED",
      websiteUrl: undefined,
      isAudited: true,
      hasEmail: true,
      facebookStatus: "none",
      instagramStatus: "none",
      googleProfileQuality: "good",
      reviewCountStatus: "moderate",
      photosStatus: "present",
      descriptionQuality: "good",
      openingHoursStatus: "present",
      contactCompleteness: "complete",
      lastCheckedAt: now
    },
    evidence: {
      source: "OpenStreetMap Overpass/Nominatim",
      sourceUrls: ["https://www.openstreetmap.org/node/998877"],
      sourceId: "osm_node_998877",
      checkedAt: now,
      verificationStatus: "verified_live_listing",
      notes: "Highveld Solar & Electrical (+268 7601 4455) at Plot 42 Sheffield Road, Mbabane"
    },
    evidenceList: [
      {
        id: "ev_highveld_01",
        sourceType: "BUSINESS_DIRECTORY",
        url: "https://www.openstreetmap.org/node/998877",
        sourceId: "osm_node_998877",
        title: "OpenStreetMap Node 998877",
        retrievedAt: now,
        lastCheckedAt: now,
        supports: ["businessName", "name", "phone", "address", "category"],
        associationMethod: "SOURCE_ID",
        confidence: 0.95,
        evidenceText: "Highveld Solar & Electrical, +268 7601 4455, Plot 42 Sheffield Road, Mbabane"
      }
    ],
    ...overrides
  } as Business;
}

function invokeMockRoute(
  invokeExpressApp: (req: any, res: any) => Promise<void>,
  method: string,
  url: string,
  body: any,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req: any = new EventEmitter();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    req.headers = {
      "content-type": "application/json",
      ...headers
    };
    req.body = body;
    req._body = true;
    req.ip = "127.0.0.1";
    req.socket = { remoteAddress: "127.0.0.1" };
    req.connection = req.socket;

    const res: any = new EventEmitter();
    const resHeaders: Record<string, any> = {};
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (k: string, v: any) => {
      resHeaders[k.toLowerCase()] = v;
    };
    res.getHeader = (k: string) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k: string) => {
      delete resHeaders[k.toLowerCase()];
    };
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    const finishWith = (payload: any) => {
      res.headersSent = true;
      res.emit("finish");
      resolve({ status: res.statusCode, body: payload });
    };
    res.json = (payload: any) => {
      finishWith(payload);
      return res;
    };
    res.send = (payload: any) => {
      let parsed = payload;
      if (typeof payload === "string") {
        try {
          parsed = JSON.parse(payload);
        } catch {
          // leave raw string
        }
      }
      finishWith(parsed);
      return res;
    };
    res.end = (payload?: any) => {
      finishWith(payload);
      return res;
    };

    invokeExpressApp(req, res).catch(reject);
  });
}

describe("MICRO-PHASE 20A-1: Genuine Business Discovery, Evidence Enforcement & Synthetic Separation", () => {

  it("1. Quarantines demo/mock businesses with zero fake telemetry and strict SIMULATED markers", () => {
    const demos = getClientMockBusinesses("Mbabane", "Plumbing");
    const sandboxDemos = createDemoSandboxBusinesses("Matsapha", "Electrical");
    assert.ok(demos.length > 0 && sandboxDemos.length > 0);

    for (const demo of [...demos, ...sandboxDemos]) {
      assert.strictEqual(demo.isDemo, true);
      assert.strictEqual(demo.dataType, "demo");
      assert.strictEqual(demo.recordClassification, "SIMULATED");
      assert.strictEqual(demo.pipelineEligibility, "DEMO_ONLY");
      assert.strictEqual(demo.demoLabel, "SIMULATED — NOT A REAL BUSINESS");
      assert.strictEqual(demo.verificationState, "DEMO");
      assert.strictEqual(demo.qualificationStatus, "DISQUALIFIED");
      assert.strictEqual(demo.rating, 0, "Demo records must not carry invented ratings");
      assert.strictEqual(demo.reviewsCount, 0, "Demo records must not carry invented review counts");
      assert.deepStrictEqual(demo.evidenceList, []);
      assert.strictEqual(isSimulatedBusinessRecord(demo), true);

      const truth = buildBusinessTruthProfile(demo);
      assert.strictEqual(truth.dataOrigin, "DEMO");
      assert.strictEqual(truth.recordClassification, "SIMULATED");
      assert.strictEqual(truth.pipelineEligibility, "DEMO_ONLY");
      assert.notStrictEqual(truth.phone.level, "VERIFIED");
      assert.notStrictEqual(truth.address.level, "VERIFIED");
    }
  });

  it("2. Enforces generic search URL rejection, 90-day staleness, uncited socials, and description provenance", () => {
    assert.strictEqual(isGenericDirectorySearchUrl("https://www.yellowpages.co.za/search?keywords=plumbing"), true);
    assert.strictEqual(isGenericDirectorySearchUrl("https://www.google.com/search?q=mbabane+solar"), true);
    assert.strictEqual(isGenericDirectorySearchUrl("https://www.cic.co.sz/contractors/contractors-directory/"), false);

    // Generic directory search URL without entity excerpt cannot associate or verify
    const genericAssoc = resolveEvidenceAssociation(
      { name: "Acme Builders", phone: "+268 7600 1122" },
      { url: "https://www.google.com/search?q=Acme+Builders", title: "Google Search", excerpt: "" }
    );
    assert.strictEqual(genericAssoc.strength, "UNKNOWN");

    // Evidence > 90 days old triggers staleness and blocks VERIFIED status
    const staleIso = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
    assert.strictEqual(isEvidenceStale({ retrievedAt: staleIso }, 90), true);

    const staleBiz = makeGenuineEvidenceBusiness({
      evidence: {
        source: "OpenStreetMap",
        sourceUrls: ["https://www.openstreetmap.org/node/998877"],
        checkedAt: staleIso,
        websiteVerified: false,
        verificationStatus: "verified_live_listing",
        notes: "OSM node citation for Highveld Solar"
      },
      evidenceList: [
        {
          id: "ev_stale_01",
          sourceType: "BUSINESS_DIRECTORY",
          url: "https://www.openstreetmap.org/node/998877",
          sourceId: "osm_node_998877",
          title: "OpenStreetMap Node 998877",
          retrievedAt: staleIso,
          lastCheckedAt: staleIso,
          supports: ["name", "phone", "address"],
          associationMethod: "SOURCE_ID",
          confidence: 0.95
        }
      ],
      presence: {
        ...makeGenuineEvidenceBusiness().presence!,
        lastCheckedAt: staleIso
      }
    });

    const staleTruth = buildBusinessTruthProfile(staleBiz);
    assert.notStrictEqual(staleTruth.phone.level, "VERIFIED", "Stale evidence must not promote phone to VERIFIED");
    const reviewReasons = getProspectReviewReasons(staleBiz);
    assert.ok(reviewReasons.some(r => /stale/i.test(r)), "Stale evidence must surface in review triggers");

    // Missing website without confirmation does NOT assume absence/need
    const unknownWebBiz = makeGenuineEvidenceBusiness({
      websiteNeedStatus: "UNCONFIRMED_NEED",
      presence: {
        ...makeGenuineEvidenceBusiness().presence!,
        hasWebsite: false,
        websiteStatus: "NONE",
        isAudited: false
      }
    });
    const unknownWebTruth = buildBusinessTruthProfile(unknownWebBiz);
    assert.strictEqual(unknownWebTruth.website.status, "MISSING");
    assert.strictEqual(unknownWebTruth.website.level, "UNKNOWN");

    // Uncited social link defaults to AI_DRAFT; description requires excerpt for VERIFIED
    const uncitedSocialBiz = makeGenuineEvidenceBusiness({
      socialProfiles: { facebook: "https://facebook.com/highveldsolar" },
      description: "Commercial solar installer operating in Mbabane.",
      evidenceList: [
        {
          id: "ev_no_excerpt",
          sourceType: "BUSINESS_DIRECTORY",
          url: "https://www.openstreetmap.org/node/998877",
          sourceId: "osm_node_998877",
          title: "OSM Node",
          retrievedAt: new Date().toISOString(),
          supports: ["name", "phone"],
          associationMethod: "SOURCE_ID",
          confidence: 0.9
        }
      ]
    });
    const uncitedTruth = buildBusinessTruthProfile(uncitedSocialBiz);
    assert.strictEqual(uncitedTruth.socialLinks.level, "AI_DRAFT");
    assert.strictEqual(uncitedTruth.description!.level, "AI_DRAFT");

    const citedDescBiz = makeGenuineEvidenceBusiness({
      description: "Highveld Solar supplies residential solar systems in Mbabane.",
      evidenceList: [
        {
          id: "ev_with_desc_excerpt",
          sourceType: "BUSINESS_DIRECTORY",
          url: "https://www.openstreetmap.org/node/998877",
          sourceId: "osm_node_998877",
          title: "OSM Node",
          retrievedAt: new Date().toISOString(),
          supports: ["name", "phone", "description"],
          associationMethod: "SOURCE_ID",
          confidence: 0.95,
          excerpt: "Highveld Solar supplies residential solar systems in Mbabane."
        }
      ]
    });
    const citedTruth = buildBusinessTruthProfile(citedDescBiz);
    assert.strictEqual(citedTruth.description.level, "VERIFIED");
  });

  it("3. Prevents identity collisions on empty strings, excludes simulated records from merge, and flags conflicts", () => {
    assert.strictEqual(areEntityNamesCompatible("", "Acme Trading"), false);
    assert.strictEqual(areEntityNamesCompatible("   ", ""), false);

    const genuine = makeGenuineEvidenceBusiness();
    const simulated = getClientMockBusinesses("Mbabane", "Solar")[0];

    const deduped = deduplicateAndIngestBusinesses([], [simulated, genuine]);
    assert.strictEqual(deduped.consolidated.length, 1, "Simulated record must be quarantined out of consolidated genuine records");
    assert.strictEqual(deduped.consolidated[0].id, genuine.id);

    // Same name, conflicting phone numbers must be preserved for manual review rather than silently overwriting
    const conflicting = makeGenuineEvidenceBusiness({
      id: "biz_genuine_mbabane_solar_dup",
      providerId: "cic_998877",
      sourceUrl: "https://www.cic.co.sz/contractors/contractors-directory/",
      directorySource: "CIC Eswatini",
      phone: "+268 2404 9999"
    });
    const merged = mergeBusinessRecords(genuine, conflicting);
    assert.strictEqual(merged.hasConflictingData, true);
    assert.strictEqual(merged.reviewState, "NEEDS_REVERIFICATION");
    assert.strictEqual(merged.recordClassification, "REQUIRES_REVIEW");
    assert.ok(merged.conflicts && merged.conflicts.length > 0);
  });

  it("4. Separates discovery, evidence confidence, website opportunity, and commercial qualification scores", () => {
    const unconfirmedBiz = makeGenuineEvidenceBusiness({
      websiteNeedStatus: "UNCONFIRMED_NEED",
      presence: {
        hasWebsite: false,
        websiteStatus: "NONE",
        isAudited: false,
        hasEmail: false,
        facebookStatus: "none",
        instagramStatus: "none",
        googleProfileQuality: "fair",
        reviewCountStatus: "few",
        photosStatus: "missing",
        descriptionQuality: "fair",
        openingHoursStatus: "missing",
        contactCompleteness: "partial"
      }
    });

    const scored = calculateStructuredOpportunityResult(
      unconfirmedBiz.presence!,
      unconfirmedBiz.rating,
      unconfirmedBiz.reviewsCount,
      unconfirmedBiz.name,
      unconfirmedBiz.category,
      unconfirmedBiz.phone,
      unconfirmedBiz.evidence,
      undefined,
      unconfirmedBiz.websiteNeedStatus
    );

    assert.ok(scored.separatedScores, "calculateStructuredOpportunityResult must emit 4 separated scores");
    assert.ok(scored.separatedScores.websiteOpportunity <= 30, "Unconfirmed website need must cap websiteOpportunity <= 30");
    assert.strictEqual(scored.websiteNeedStatus, "UNCONFIRMED_NEED");

    // Simulated business scores zero across all dimensions
    const demoBiz = getClientMockBusinesses("Mbabane", "Plumbing")[0];
    const demoQual = evaluateProspectQualification(demoBiz);
    assert.strictEqual(demoQual.status, "DISQUALIFIED");
    assert.strictEqual(demoQual.qualificationScore, 0);
    assert.strictEqual(demoQual.prioritizationRank, 0);
  });

  it("5. Enforces hard review and quarantine gates across qualification, CRM, persistence, outreach, documents, onboarding, and customer conversion", async () => {
    clearBusinessPersistenceStore();
    const demoBiz = getClientMockBusinesses("Mbabane", "Plumbing")[0];
    const unreviewedBiz = makeGenuineEvidenceBusiness({
      recordClassification: "REQUIRES_REVIEW",
      pipelineEligibility: "REQUIRES_REVIEW",
      reviewState: "PENDING",
      qualificationStatus: "NEEDS_REVIEW"
    });
    assert.strictEqual(isProspectInReviewQueue(demoBiz), false);
    assert.strictEqual(isProspectInReviewQueue(unreviewedBiz), true);
    assert.strictEqual(isExplicitlyUnreviewedForPipeline(unreviewedBiz).blocked, true);

    // 5A. Demo & unreviewed records blocked from review/override/CRM ingestion/persistence
    const demoReview = executeProspectReviewAction(demoBiz, {
      action: "qualify_prospect",
      reason: "Attempting invalid demo approval",
      user: reviewerActor
    });
    assert.strictEqual(demoReview.success, false);

    const demoOverride = applyQualificationOverride(demoBiz, "QUALIFIED", "Force qualify demo", reviewerActor);
    assert.strictEqual(demoOverride.qualificationStatus, "DISQUALIFIED");

    assert.throws(() => createProspectFromVerifiedBusiness(demoBiz), /SIMULATED/i);
    assert.throws(() => createProspectFromVerifiedBusiness(unreviewedBiz), /review|verification/i);

    const saveDemoRes = await saveBusinessRecord(demoBiz, "owner_1");
    assert.strictEqual(saveDemoRes.success, false);
    assert.strictEqual(saveDemoRes.persistedToFirestore, false);

    // Real reviewed business persists, while demo businesses are filtered out of analytics & fetch
    const reviewedStep = executeProspectReviewAction(unreviewedBiz, {
      action: "qualify_prospect",
      reason: "Confirmed active contractor via OpenStreetMap node citation and verified phone contact.",
      evidenceCitation: "https://www.openstreetmap.org/node/998877",
      user: reviewerActor
    });
    assert.strictEqual(reviewedStep.success, true);
    const reviewedBiz: Business = {
      ...reviewedStep.business,
      recordClassification: "GENUINE",
      pipelineEligibility: "ELIGIBLE",
      reviewState: "REVIEWED",
      qualificationStatus: "QUALIFIED",
      verificationState: "CONTACT_READY"
    };

    const saveRealRes = await saveBusinessRecord(reviewedBiz, "owner_1");
    assert.strictEqual(saveRealRes.success, true);

    const fetched = await fetchUserBusinesses("owner_1");
    assert.ok(fetched.some(b => b.id === reviewedBiz.id));
    assert.ok(fetched.every(b => !isSimulatedBusinessRecord(b)));

    const crmStats = calculateCrmDashboardAnalytics([demoBiz, reviewedBiz]);
    assert.strictEqual(crmStats.totalProspects, 1, "CRM analytics must exclude simulated records");

    // 5B. Outreach drafting, preflight, approval, delivery, and demo dispatch gates
    assert.throws(() => generatePersonalizedOutreachDraft(demoBiz), /SIMULATED/i);
    assert.throws(() => generatePersonalizedOutreachDraft(unreviewedBiz), /review|verification/i);

    const genuineDraft = generatePersonalizedOutreachDraft(reviewedBiz, { channel: "email" });
    assert.strictEqual(validatePreflightDelivery(demoBiz, genuineDraft, reviewerActor).eligible, false);
    assert.strictEqual(validatePreflightDelivery(unreviewedBiz, genuineDraft, reviewerActor).eligible, false);
    assert.strictEqual(approveOutreachDraft(demoBiz, genuineDraft.id, reviewerActor).success, false);
    assert.strictEqual(approveOutreachDraft(unreviewedBiz, genuineDraft.id, reviewerActor).success, false);

    const reviewedWithDraft: Business = {
      ...reviewedBiz,
      outreachDrafts: [genuineDraft]
    };
    const approvedRes = approveOutreachDraft(reviewedWithDraft, genuineDraft.id, reviewerActor, "Grounded review passed");
    assert.strictEqual(approvedRes.success, true);
    const demoDeliver = deliverOutreachMessage(demoBiz, genuineDraft.id, { mode: "SIMULATED" }, reviewerActor);
    assert.strictEqual(demoDeliver.success, false);

    await assert.rejects(
      () =>
        dispatchDemoWebsite("/api/send-demo-website", {
          businessId: demoBiz.id,
          businessName: demoBiz.name,
          previewUrl: "https://preview.sitescout.ai/preview/demo",
          channel: "email",
          recipientEmail: "test@example.com",
          subject: "Preview",
          message: "Test",
          isDemo: true
        }),
      /SIMULATED/i
    );

    // 5C. Commercial documents, onboarding & customer conversion gates
    const docData = {
      title: "Business Website Proposal",
      type: "PROPOSAL" as const,
      items: [{ description: "Custom Website Build", quantity: 1, unitPrice: 1200 }],
      termsAndConditions: "Standard delivery terms."
    };
    assert.strictEqual((await createCommercialDocument(demoBiz, docData, reviewerActor)).success, false);
    assert.strictEqual((await createCommercialDocument(unreviewedBiz, docData, reviewerActor)).success, false);

    const createdDoc = await createCommercialDocument(reviewedBiz, docData, reviewerActor);
    assert.strictEqual(createdDoc.success, true);

    assert.strictEqual((await sendCommercialDocument(demoBiz, createdDoc.document!.id, "info@example.com", reviewerActor)).success, false);
    assert.strictEqual((await sendCommercialDocument(unreviewedBiz, createdDoc.document!.id, "info@highveldsolar.sz", reviewerActor)).success, false);

    const wonDemo = { ...demoBiz, salesStage: "WON" as const, dealOutcome: "WON" as const };
    const wonUnreviewed = { ...unreviewedBiz, salesStage: "WON" as const, dealOutcome: "WON" as const };
    assert.strictEqual((await initiateCustomerOnboarding(wonDemo, reviewerActor)).success, false);
    assert.strictEqual((await initiateCustomerOnboarding(wonUnreviewed, reviewerActor)).success, false);
    assert.strictEqual((await convertProspectToCustomer(wonDemo, "owner_1", reviewerActor)).success, false);
    assert.strictEqual((await convertProspectToCustomer(wonUnreviewed, "owner_1", reviewerActor, { force: true })).success, false);
  });

  it("6. Enforces server endpoint guards & zero synthetic fallback in search architecture", async () => {
    process.env.VERCEL = "1";
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "test";
    const cryptoMod = await import("node:crypto");
    const { registerTestPublicKeysForTesting, signTestFirebaseJwt } = await import("../../server/authSecurity");
    const { publicKey, privateKey } = cryptoMod.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" }
    });
    registerTestPublicKeysForTesting({ "test-kid-20a1": publicKey });
    const nowSec = Math.floor(Date.now() / 1000);
    const validToken = signTestFirebaseJwt(
      {
        iss: "https://securetoken.google.com/sitescout-ai-ec355",
        aud: "sitescout-ai-ec355",
        sub: "owner_20a1_test",
        user_id: "owner_20a1_test",
        email: "owner@sitescout.local",
        email_verified: true,
        superAdmin: true,
        iat: nowSec - 10,
        auth_time: nowSec - 10,
        exp: nowSec + 3600
      },
      privateKey,
      "test-kid-20a1"
    );

    try {
      const { invokeExpressApp } = await import("../../server");

      const demoBiz = getClientMockBusinesses("Mbabane", "Plumbing")[0];
      const unreviewedBiz = makeGenuineEvidenceBusiness({
        recordClassification: "REQUIRES_REVIEW",
        pipelineEligibility: "REQUIRES_REVIEW",
        reviewState: "PENDING"
      });
      const fakeSite: Partial<GeneratedSite> = {
        id: "site_test_20a1",
        businessId: demoBiz.id,
        businessName: demoBiz.name,
        isDemo: true,
        recordClassification: "SIMULATED"
      };

      // Unauthenticated & legacy bypass tokens must fail with 401
      const unauthAnalyze = await invokeMockRoute(invokeExpressApp, "POST", "/api/analyze", { business: demoBiz });
      assert.strictEqual(unauthAnalyze.status, 401);
      const fakeTokenRes = await invokeMockRoute(
        invokeExpressApp,
        "POST",
        "/api/analyze",
        { business: demoBiz },
        { authorization: "Bearer test_portal_owner_admin" }
      );
      assert.strictEqual(fakeTokenRes.status, 401);

      const authHeaders = { authorization: `Bearer ${validToken}` };

      const analyzeDemo = await invokeMockRoute(invokeExpressApp, "POST", "/api/analyze", { business: demoBiz }, authHeaders);
      assert.strictEqual(analyzeDemo.status, 400);
      assert.strictEqual(analyzeDemo.body?.code, "SIMULATED_RECORD_BLOCKED");

      const verifyDemo = await invokeMockRoute(invokeExpressApp, "POST", "/api/verify-business", { business: demoBiz }, authHeaders);
      assert.strictEqual(verifyDemo.status, 400);
      assert.strictEqual(verifyDemo.body?.code, "SIMULATED_RECORD_BLOCKED");

      const genDemo = await invokeMockRoute(invokeExpressApp, "POST", "/api/generate-site", { business: demoBiz }, authHeaders);
      assert.strictEqual(genDemo.status, 400);
      assert.strictEqual(genDemo.body?.code, "SIMULATED_RECORD_BLOCKED");

      const sendDemoRes = await invokeMockRoute(
        invokeExpressApp,
        "POST",
        "/api/send-demo-website",
        {
          siteId: "site_test_demo",
          businessId: demoBiz.id,
          businessName: demoBiz.name,
          previewUrl: "https://preview.sitescout.ai/preview/demo",
          channel: "email",
          recipientEmail: "owner@example.com",
          subject: "Preview",
          message: "Test",
          business: demoBiz
        },
        authHeaders
      );
      assert.strictEqual(sendDemoRes.status, 400);
      assert.strictEqual(sendDemoRes.body?.code, "SIMULATED_RECORD_BLOCKED");

      const sendUnreviewedRes = await invokeMockRoute(
        invokeExpressApp,
        "POST",
        "/api/send-demo-website",
        {
          siteId: "site_test_unreviewed",
          businessId: unreviewedBiz.id,
          businessName: unreviewedBiz.name,
          previewUrl: "https://preview.sitescout.ai/preview/unreviewed",
          channel: "email",
          recipientEmail: "info@highveldsolar.sz",
          subject: "Preview",
          message: "Test",
          business: unreviewedBiz
        },
        authHeaders
      );
      assert.strictEqual(sendUnreviewedRes.status, 403);
      assert.strictEqual(sendUnreviewedRes.body?.code, "REVIEW_REQUIRED");

      const deployDemo = await invokeMockRoute(
        invokeExpressApp,
        "POST",
        "/api/deploy",
        { site: fakeSite, business: demoBiz },
        authHeaders
      );
      assert.strictEqual(deployDemo.status, 400);
      assert.strictEqual(deployDemo.body?.code, "SIMULATED_RECORD_BLOCKED");

      const deployUnreviewed = await invokeMockRoute(
        invokeExpressApp,
        "POST",
        "/api/deploy",
        {
          site: {
            id: "site_unreviewed_20a1",
            businessId: unreviewedBiz.id,
            businessName: unreviewedBiz.name
          },
          business: unreviewedBiz
        },
        authHeaders
      );
      assert.strictEqual(deployUnreviewed.status, 403);
      assert.strictEqual(deployUnreviewed.body?.code, "REVIEW_REQUIRED");

      // Static check confirming handleSearchAndDiscovery and triggerSearch contain no mock fallback generation
      const serverSrc = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf-8");
      const appSrc = fs.readFileSync(path.join(process.cwd(), "src", "App.tsx"), "utf-8");
      assert.ok(!serverSrc.includes("generateMockBusinesses"), "server.ts must not call generateMockBusinesses");
      assert.ok(!appSrc.includes("getClientMockBusinesses"), "src/App.tsx must not inject getClientMockBusinesses into search");
    } finally {
      registerTestPublicKeysForTesting(null);
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("7. Preserves CIC registry formatting, honest empty/error states, unreachable site distinction, and legacy record compatibility", async () => {
    // CIC Eswatini directory integration remains active & traceable
    assert.strictEqual(shouldQueryCicEswatiniDirectory({ category: "Construction", country: "Eswatini" }), true);
    const cicRaw = formatCicRecordAsRawBusiness(
      {
        register_company: "Mbabane Civil & Builders",
        register_grade: "B2",
        register_category: "Building",
        register_email: "info@mbabanecivil.co.sz",
        register_telephone: "+268 2404 3322",
        register_physical_address: "Plot 12 Mbabane"
      },
      "Construction",
      "Mbabane, Eswatini"
    );
    assert.ok(cicRaw !== null);
    assert.ok(cicRaw.directorySource.includes("CIC Eswatini"));
    assert.strictEqual(cicRaw.sourceUrl, "https://www.cic.co.sz/contractors/contractors-directory/");

    // Empty results & provider failures produce honest empty outputs without mock substitution
    const emptyRanked = filterAndRankSearchResults([], { city: "Mbabane", country: "Eswatini", category: "Solar" }, "OSM");
    assert.deepStrictEqual(emptyRanked, []);
    const outage = handleSearchProviderFailure("OpenStreetMap Overpass/Nominatim", "504 Gateway Timeout", false);
    assert.strictEqual(outage.success, false);
    assert.strictEqual(outage.isFallback, false);
    assert.deepStrictEqual(outage.businesses, []);

    // Unreachable candidate site is classified WEBSITE_UNREACHABLE rather than WEBSITE_CONFIRMED_ABSENT
    const rawUnreachableStatus = determineWebsiteStatusFromAudit(
      { hasWebsite: false, websiteUrl: "https://down-contractor.example.sz", httpStatus: "Timed out / Unreachable", isAudited: true } as any,
      "https://down-contractor.example.sz"
    );
    assert.strictEqual(normalizeCanonicalWebsiteStatus(rawUnreachableStatus), "WEBSITE_UNREACHABLE");

    // Legacy saved genuine business without Phase 20A-1 metadata survives safely and classifies REQUIRES_REVIEW
    clearBusinessPersistenceStore();
    const legacyRecord: Business = {
      id: "biz_legacy_2025_01",
      name: "Legacy Carpentry Works",
      category: "Carpentry",
      address: "Manzini, Eswatini",
      phone: "+268 2505 4411",
      rating: 4.2,
      reviewsCount: 5,
      description: "Custom doors and cabinetry.",
      createdAt: "2025-11-01T10:00:00.000Z",
      presence: {
        hasWebsite: false,
        hasEmail: false,
        facebookStatus: "none",
        instagramStatus: "none",
        googleProfileQuality: "fair",
        reviewCountStatus: "few",
        photosStatus: "missing",
        descriptionQuality: "fair",
        openingHoursStatus: "missing",
        contactCompleteness: "partial"
      }
    };
    const legacySave = await saveBusinessRecord(legacyRecord, "owner_legacy");
    assert.strictEqual(legacySave.success, true);
    const legacyClass = classifyBusinessRecord(legacyRecord);
    assert.strictEqual(legacyClass.isSimulated, false);
    assert.strictEqual(legacyClass.classification, "REQUIRES_REVIEW");
  });
});
