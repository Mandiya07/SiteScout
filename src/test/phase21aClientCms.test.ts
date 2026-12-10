/**
 * MICRO-PHASE 21A Verification Suite:
 * Universal Client Website Admin Panel, Category-Specific Modules,
 * Draft/Preview/Publish Workflow, Ownership Isolation, Suspension,
 * Version Recovery, and Media Library Security
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";

import {
  registerTestPublicKeysForTesting,
  signTestFirebaseJwt
} from "../../server/authSecurity";
import { globalRateLimiter } from "../../server/apiSecurity";
import {
  deleteStoredCmsSite,
  setCmsTestPersistenceHook
} from "../../server/services/cmsService";
import {
  ensureSiteCmsState,
  resolveDefaultModulesForCategory,
  getEnabledModulesForSite,
  registerCustomCmsModule,
  resolvePublishedSiteProjection,
  sanitizeSiteForClientCms,
  saveClientCmsDraft,
  publishClientCmsDraft,
  restoreClientCmsVersion,
  validateAndRegisterCmsMedia,
  UNIVERSAL_CMS_SECTIONS
} from "../lib/cmsModules";
import { generateStaticHtml } from "../lib/htmlGenerator";
import { GeneratedSite } from "../types";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});

const KID = "test-kid-phase21a";
const PROJECT_ID = "sitescout-ai-ec355";
const OWNER_UID = "owner_sitescout_primary";
const OWNER_EMAIL = "owner@sitescout.co.sz";

function makeJwt(overrides: Record<string, any> = {}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return signTestFirebaseJwt(
    {
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: "client_default_uid",
      user_id: "client_default_uid",
      email: "client@business.co.sz",
      email_verified: true,
      name: "Client User",
      iat: nowSec - 30,
      auth_time: nowSec - 30,
      exp: nowSec + 3600,
      ...overrides
    },
    privateKey,
    KID
  );
}

function invokeAppRoute(
  invokeExpressApp: (req: any, res: any) => Promise<void>,
  method: string,
  url: string,
  body: any = undefined,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any; headers: Record<string, any> }> {
  return new Promise((resolve, reject) => {
    const req: any = new EventEmitter();
    req.method = method;
    req.url = url;
    req.originalUrl = url;
    req.headers = {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers
    };
    req.body = body;
    if (body !== undefined && typeof body === "object" && !Buffer.isBuffer(body)) {
      req._body = true;
    }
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
      resolve({ status: res.statusCode, body: payload, headers: resHeaders });
    };
    res.sendStatus = (code: number) => {
      res.statusCode = code;
      finishWith(undefined);
      return res;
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
          // keep raw string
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

function createSampleSite(overrides: Partial<GeneratedSite> = {}): GeneratedSite {
  const id = overrides.id || `site_p21a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    businessId: `biz_${id}`,
    businessName: "Swazi Grill Bistro",
    category: "Restaurants",
    phone: "+268 7612 3456",
    address: "Gwamile Street, Mbabane",
    whatsappMessage: "Hello Swazi Grill, I would like to book a table.",
    primaryColor: "#1e3a8a",
    secondaryColor: "#0284c7",
    accentColor: "#10b981",
    backgroundColor: "#ffffff",
    textColor: "#0f172a",
    fontStyle: "sans",
    sectionsOrder: ["hero", "features", "services", "about", "gallery", "contact"],
    hero: {
      title: "Authentic Grill & Local Dining in Mbabane",
      subtitle: "Freshly prepared dishes served daily for lunch and dinner.",
      ctaPrimary: "Book a Table",
      ctaSecondary: "View Menu",
      imageUrl: "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=1200"
    },
    about: {
      title: "Our Kitchen",
      pitch: "Where fresh flame meets warm Swazi hospitality.",
      history: "Serving Mbabane families since 2018.",
      mission: "Fresh local ingredients daily.",
      imageUrl: "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=800"
    },
    services: [
      {
        title: "Private Dining Package",
        description: "Group seating and curated set menu",
        price: "E240"
      }
    ],
    features: [{ title: "Fresh Ingredients", description: "Sourced daily from local growers.", icon: "utensils" }],
    testimonials: [],
    faqs: [],
    gallery: [{ url: "https://images.unsplash.com/photo-1544025162-d76694265947?w=800", alt: "Signature Grill" }],
    blog: [],
    contactPage: {
      title: "Visit or Contact Us",
      description: "Call or message us for reservations.",
      email: "bookings@swazigrill.sz"
    },
    seo: {
      title: "Swazi Grill Bistro | Mbabane Restaurant",
      description: "Best flame-grilled cuisine in Mbabane.",
      keywords: "restaurant, mbabane, grill"
    },
    privacyPolicy: "We respect visitor privacy and never share contact details.",
    termsOfService: "Standard reservation and hospitality terms apply.",
    notFoundPage: { title: "Page Not Found", message: "The requested page could not be found." },
    previewToken: `prev_${id}_tok_987654`,
    currentVersion: 1,
    versionHistory: [],
    updatedAt: new Date().toISOString(),
    isUserSupplied: true,
    ownerId: OWNER_UID,
    userId: OWNER_UID,
    clientEmail: "owner.clientA@swazigrill.sz",
    clientPortalConfig: {
      controlledEditEnabled: true,
      ownershipLocked: true,
      ownerEmail: "owner.clientA@swazigrill.sz",
      assignedClientUids: ["client_a_uid"],
      allowedEditorEmails: ["editor.clientA@swazigrill.sz"]
    },
    hostingOperations: {
      domainName: "swazigrill.co.sz",
      hostingMonthlyFee: 300,
      hostingAnnualFee: 3300,
      domainAnnualCost: 450,
      notes: "INTERNAL HOSTING CREDENTIAL VAULT REF: vault_secret_991"
    },
    ...overrides
  };
}

describe("MICRO-PHASE 21A: Universal Client Website Admin Panel (CMS)", () => {
  const savedEnv = { ...process.env };
  const createdSiteIds: string[] = [];

  beforeEach(() => {
    process.env.VERCEL = "1";
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL_ENV;
    process.env.OWNER_UID = OWNER_UID;
    process.env.OWNER_EMAIL = OWNER_EMAIL;
    registerTestPublicKeysForTesting({ [KID]: publicKey });
    globalRateLimiter.resetAll();
    setCmsTestPersistenceHook(null);
  });

  afterEach(() => {
    setCmsTestPersistenceHook(null);
    for (const sid of createdSiteIds.splice(0, createdSiteIds.length)) {
      deleteStoredCmsSite(sid);
    }
    registerTestPublicKeysForTesting(null);
    process.env = { ...savedEnv };
  });

  it("1. Provides all 12 Universal CMS Sections and maps canonical SiteScout categories to relevant configurable modules without duplication", () => {
    assert.strictEqual(UNIVERSAL_CMS_SECTIONS.length, 12);
    const sectionIds = UNIVERSAL_CMS_SECTIONS.map((s) => s.id);
    for (const required of [
      "dashboard",
      "pages",
      "content",
      "modules",
      "services",
      "media",
      "contact",
      "seo",
      "preview",
      "publishing",
      "versions",
      "account"
    ]) {
      assert.ok(sectionIds.includes(required as any), `Missing universal section: ${required}`);
    }

    // Category-specific mappings
    assert.ok(resolveDefaultModulesForCategory("Restaurants").includes("restaurant_menu"));
    assert.ok(!resolveDefaultModulesForCategory("Restaurants").includes("hospitality_rooms"));

    assert.ok(resolveDefaultModulesForCategory("Hotels & Lodges").includes("hospitality_rooms"));
    assert.ok(!resolveDefaultModulesForCategory("Hotels & Lodges").includes("school_academics"));

    assert.ok(resolveDefaultModulesForCategory("Schools").includes("school_academics"));
    assert.ok(resolveDefaultModulesForCategory("Retailers").includes("retail_catalog"));
    assert.ok(resolveDefaultModulesForCategory("Construction").includes("construction_portfolio"));
    assert.ok(resolveDefaultModulesForCategory("Lawyers").includes("team_profiles"));
    assert.ok(resolveDefaultModulesForCategory("Medical Practices").includes("team_profiles"));
    assert.ok(resolveDefaultModulesForCategory("Tour Operators").includes("tourism_tours"));

    // Extensibility: register custom module for an industry without modifying core CMS schema
    registerCustomCmsModule({
      id: "auto_showroom_inventory",
      label: "Vehicle Showroom Inventory",
      shortLabel: "Vehicles",
      description: "Manage vehicles, mileage, model year, and showroom pricing.",
      sectionAnchor: "module-vehicles",
      categories: ["car dealerships", "automotive"],
      dataKey: "customModules",
      defaultData: () => ({ moduleLabel: "Vehicle Showroom Inventory", entries: [] })
    });

    const carSite = ensureSiteCmsState(createSampleSite({ id: "site_car_ext", category: "Car Dealerships" }));
    const carMods = getEnabledModulesForSite(carSite).map((m) => m.id);
    assert.ok(carMods.includes("auto_showroom_inventory"));
    assert.ok(carMods.includes("retail_catalog"));
    assert.ok(carMods.includes("operating_hours"));
  });

  it("2. Enforces server-side authentication, multi-tenant ownership separation, owner-only controls, and hosting/billing isolation", async () => {
    const { invokeExpressApp } = await import("../../server");
    const siteA = createSampleSite({ id: "site_tenant_a" });
    const siteB = createSampleSite({
      id: "site_tenant_b",
      businessName: "Royal Lodge B",
      category: "Hotels & Lodges",
      clientEmail: "owner.clientB@lodge.sz",
      clientPortalConfig: {
        controlledEditEnabled: true,
        ownershipLocked: true,
        ownerEmail: "owner.clientB@lodge.sz",
        assignedClientUids: ["client_b_uid"],
        allowedEditorEmails: []
      }
    });
    createdSiteIds.push(siteA.id, siteB.id);

    const ownerToken = makeJwt({ sub: OWNER_UID, user_id: OWNER_UID, email: OWNER_EMAIL });
    const clientAToken = makeJwt({
      sub: "client_a_uid",
      user_id: "client_a_uid",
      email: "owner.clientA@swazigrill.sz"
    });
    const clientBToken = makeJwt({
      sub: "client_b_uid",
      user_id: "client_b_uid",
      email: "owner.clientB@lodge.sz"
    });
    const intruderToken = makeJwt({
      sub: "intruder_uid",
      user_id: "intruder_uid",
      email: "intruder@evil.com"
    });

    // Unauthenticated rejected 401
    const unauthGet = await invokeAppRoute(invokeExpressApp, "GET", `/api/cms/sites/${siteA.id}`);
    assert.strictEqual(unauthGet.status, 401);

    // Non-owner cannot provision CMS site (403)
    const nonOwnerCreate = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/cms/sites",
      { site: siteA },
      { authorization: `Bearer ${clientAToken}` }
    );
    assert.strictEqual(nonOwnerCreate.status, 403);

    // Owner provisions Site A and Site B (201)
    const createA = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/cms/sites",
      { site: siteA },
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(createA.status, 201);

    const createB = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/cms/sites",
      { site: siteB },
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(createB.status, 201);

    // Client A can read Site A (200) and sensitive hostingOperations MUST be stripped!
    const getA = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      `/api/cms/sites/${siteA.id}`,
      undefined,
      { authorization: `Bearer ${clientAToken}` }
    );
    assert.strictEqual(getA.status, 200);
    assert.strictEqual(getA.body.site.hostingOperations, undefined);
    assert.strictEqual(JSON.stringify(getA.body.site).includes("vault_secret_991"), false);

    // Client A CANNOT read or edit Client B's website (403)
    const clientAReadB = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      `/api/cms/sites/${siteB.id}`,
      undefined,
      { authorization: `Bearer ${clientAToken}` }
    );
    assert.strictEqual(clientAReadB.status, 403);

    const clientAEditB = await invokeAppRoute(
      invokeExpressApp,
      "PUT",
      `/api/cms/sites/${siteB.id}/draft`,
      { patch: { businessName: "Hijacked" } },
      { authorization: `Bearer ${clientAToken}` }
    );
    assert.strictEqual(clientAEditB.status, 403);

    // Intruder CANNOT access Site A even with spoofed headers
    const intruderReadA = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      `/api/cms/sites/${siteA.id}`,
      undefined,
      { authorization: `Bearer ${intruderToken}`, "x-user-id": OWNER_UID, "x-user-role": "Admin" }
    );
    assert.strictEqual(intruderReadA.status, 403);

    // Client B cannot call owner-config (403)
    const clientCfgAttempt = await invokeAppRoute(
      invokeExpressApp,
      "PATCH",
      `/api/cms/sites/${siteB.id}/owner-config`,
      { accessStatus: "SUSPENDED" },
      { authorization: `Bearer ${clientBToken}` }
    );
    assert.strictEqual(clientCfgAttempt.status, 403);

    // Client list endpoint only returns sites assigned to Client A
    const listA = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      "/api/cms/sites",
      undefined,
      { authorization: `Bearer ${clientAToken}` }
    );
    assert.strictEqual(listA.status, 200);
    assert.strictEqual(listA.body.sites.length, 1);
    assert.strictEqual(listA.body.sites[0].id, siteA.id);
  });

  it("3. Protects design/code/restricted sections from client mutation and enforces owner suspension/restoration", async () => {
    const { invokeExpressApp } = await import("../../server");
    const site = createSampleSite({ id: "site_guardrails_21a" });
    createdSiteIds.push(site.id);

    const ownerToken = makeJwt({ sub: OWNER_UID, user_id: OWNER_UID, email: OWNER_EMAIL });
    const clientToken = makeJwt({
      sub: "client_a_uid",
      user_id: "client_a_uid",
      email: "owner.clientA@swazigrill.sz"
    });

    await invokeAppRoute(invokeExpressApp, "POST", "/api/cms/sites", { site }, { authorization: `Bearer ${ownerToken}` });

    // Owner configures restrictedSections: ["seo"] and disables operating_hours
    const cfgRes = await invokeAppRoute(
      invokeExpressApp,
      "PATCH",
      `/api/cms/sites/${site.id}/owner-config`,
      {
        enabledModules: ["restaurant_menu"],
        restrictedSections: ["seo"]
      },
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(cfgRes.status, 200);
    assert.deepStrictEqual(cfgRes.body.site.cmsState.enabledModules, ["restaurant_menu"]);
    assert.deepStrictEqual(cfgRes.body.site.cmsState.restrictedSections, ["seo"]);

    // Client attempts to tamper with sectionsOrder, primaryColor, fontStyle, accessStatus AND locked "seo" section
    const tamperRes = await invokeAppRoute(
      invokeExpressApp,
      "PUT",
      `/api/cms/sites/${site.id}/draft`,
      {
        patch: {
          businessName: "Swazi Grill Updated",
          seo: { title: "Hacked SEO", description: "Hacked", keywords: "hack" },
          sectionsOrder: ["contact"],
          primaryColor: "#ff0000",
          fontStyle: "serif",
          accessStatus: "ACTIVE",
          ownerId: "client_a_uid",
          hostingOperations: { domainName: "hijack.com" }
        }
      },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(tamperRes.status, 200);
    assert.strictEqual(tamperRes.body.site.cmsState.draftSnapshot.businessName, "Swazi Grill Updated");
    assert.strictEqual(tamperRes.body.site.primaryColor, "#1e3a8a"); // Design protected!
    assert.strictEqual(tamperRes.body.site.fontStyle, "sans");
    assert.strictEqual(tamperRes.body.site.cmsState.draftSnapshot.seo.title, "Swazi Grill Bistro | Mbabane Restaurant"); // Locked section ignored!
    assert.ok(tamperRes.body.strippedProtectedFields.includes("primaryColor"));
    assert.ok(tamperRes.body.blockedSections.includes("seo"));

    // Owner suspends client CMS access
    const suspendRes = await invokeAppRoute(
      invokeExpressApp,
      "PATCH",
      `/api/cms/sites/${site.id}/owner-config`,
      {
        accessStatus: "SUSPENDED",
        suspendedReason: "Awaiting routine support handover"
      },
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(suspendRes.status, 200);

    // Client gets 403 on read/draft/publish/media while suspended
    const blockedGet = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      `/api/cms/sites/${site.id}`,
      undefined,
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(blockedGet.status, 403);

    const blockedDraft = await invokeAppRoute(
      invokeExpressApp,
      "PUT",
      `/api/cms/sites/${site.id}/draft`,
      { patch: { businessName: "Should fail" } },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(blockedDraft.status, 403);

    // Owner can STILL assist/edit while client access is suspended!
    const ownerAssist = await invokeAppRoute(
      invokeExpressApp,
      "PUT",
      `/api/cms/sites/${site.id}/draft`,
      { patch: { businessName: "Owner Assisted Update" } },
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(ownerAssist.status, 200);

    // Owner restores client access
    const restoreAccess = await invokeAppRoute(
      invokeExpressApp,
      "PATCH",
      `/api/cms/sites/${site.id}/owner-config`,
      { accessStatus: "ACTIVE" },
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(restoreAccess.status, 200);

    const allowedGet = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      `/api/cms/sites/${site.id}`,
      undefined,
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(allowedGet.status, 200);
  });

  it("4. Executes safe EDIT -> SAVE DRAFT -> PREVIEW -> CONFIRM -> PUBLISH workflow, atomic failure protection, live HTML output, and rollback", async () => {
    const { invokeExpressApp } = await import("../../server");
    const site = createSampleSite({ id: "site_publish_flow_21a" });
    createdSiteIds.push(site.id);

    const ownerToken = makeJwt({ sub: OWNER_UID, user_id: OWNER_UID, email: OWNER_EMAIL });
    const clientToken = makeJwt({
      sub: "client_a_uid",
      user_id: "client_a_uid",
      email: "owner.clientA@swazigrill.sz"
    });

    await invokeAppRoute(invokeExpressApp, "POST", "/api/cms/sites", { site }, { authorization: `Bearer ${ownerToken}` });

    // Initial live preview shows original name
    const initialPub = await invokeAppRoute(invokeExpressApp, "GET", `/api/preview/${site.previewToken}`);
    assert.strictEqual(initialPub.status, 200);
    assert.strictEqual(initialPub.body.site.businessName, "Swazi Grill Bistro");

    // Client saves draft edits + menu dish + announcement + hides blog page
    const draftSave = await invokeAppRoute(
      invokeExpressApp,
      "PUT",
      `/api/cms/sites/${site.id}/draft`,
      {
        changeSummary: "Added flame grill platter dish and holiday announcement",
        patch: {
          businessName: "Swazi Grill & Lounge",
          services: [
            { title: "Private Dining Package", description: "Group seating & menu", price: "E240" }
          ],
          announcement: {
            active: true,
            title: "Sunday Lunch Special",
            message: "Live jazz every Sunday 12:00 - 15:00"
          },
          categoryData: {
            restaurantMenu: {
              categories: ["Mains"],
              items: [
                {
                  id: "dish_1",
                  name: "Signature Flame Ribeye",
                  category: "Mains",
                  price: "E245",
                  description: "300g aged beef served with herbed butter.",
                  available: true
                }
              ]
            }
          }
        }
      },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(draftSave.status, 200);
    assert.strictEqual(draftSave.body.site.cmsState.hasUnpublishedChanges, true);

    // Live public preview MUST STILL serve original published site until explicit publish!
    const midPub = await invokeAppRoute(invokeExpressApp, "GET", `/api/preview/${site.previewToken}`);
    assert.strictEqual(midPub.status, 200);
    assert.strictEqual(midPub.body.site.businessName, "Swazi Grill Bistro");

    // Publish without confirmed: true must fail (400)
    const unconfirmedPub = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/publish`,
      { confirmed: false },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(unconfirmedPub.status, 400);

    // Atomic failure protection: inject write failure -> returns 500 AND live website stays untouched
    setCmsTestPersistenceHook({
      onBeforeWritePublish: () => {
        throw new Error("Simulated storage write interruption");
      }
    });
    const failedPub = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/publish`,
      { confirmed: true },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(failedPub.status, 500);
    setCmsTestPersistenceHook(null);

    const afterFailPub = await invokeAppRoute(invokeExpressApp, "GET", `/api/preview/${site.previewToken}`);
    assert.strictEqual(afterFailPub.body.site.businessName, "Swazi Grill Bistro");

    // Confirmed publish succeeds -> live preview & static HTML reflect updates and preserve client price E240!
    const okPub = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/publish`,
      { confirmed: true, publishNote: "Sunday Menu Launch" },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(okPub.status, 200);
    assert.strictEqual(okPub.body.publishedVersion, 2);
    assert.strictEqual(okPub.body.site.cmsState.hasUnpublishedChanges, false);

    const liveAfterPub = await invokeAppRoute(invokeExpressApp, "GET", `/api/preview/${site.previewToken}`);
    assert.strictEqual(liveAfterPub.status, 200);
    assert.strictEqual(liveAfterPub.body.site.businessName, "Swazi Grill & Lounge");
    assert.strictEqual(liveAfterPub.body.site.announcement?.message, "Live jazz every Sunday 12:00 - 15:00");
    assert.strictEqual(liveAfterPub.body.site.cmsState, undefined);
    assert.strictEqual(
      liveAfterPub.body.site.cmsPublicData.categoryData.restaurantMenu.items[0].name,
      "Signature Flame Ribeye"
    );

    const html = generateStaticHtml(okPub.body.site);
    assert.ok(html.includes("Swazi Grill &amp; Lounge"));
    assert.ok(html.includes("Signature Flame Ribeye"));
    assert.ok(html.includes("E245"));
    assert.ok(html.includes("E240"), "Client-entered service price E240 must be preserved");
    assert.ok(html.includes("Live jazz every Sunday 12:00 - 15:00"));

    // Version Recovery: Restore Version 1 into draft cleanly without overwriting live Version 2 until published
    const restoreRes = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/restore`,
      { targetVersion: 1 },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(restoreRes.status, 200);
    assert.strictEqual(restoreRes.body.site.cmsState.draftSnapshot.businessName, "Swazi Grill Bistro");
    assert.strictEqual(restoreRes.body.site.cmsState.publishedSnapshot.businessName, "Swazi Grill & Lounge");
  });

  it("5. Validates, deduplicates, and secures media uploads & deletions", async () => {
    const { invokeExpressApp } = await import("../../server");
    const site = createSampleSite({ id: "site_media_21a" });
    createdSiteIds.push(site.id);

    const ownerToken = makeJwt({ sub: OWNER_UID, user_id: OWNER_UID, email: OWNER_EMAIL });
    const clientToken = makeJwt({
      sub: "client_a_uid",
      user_id: "client_a_uid",
      email: "owner.clientA@swazigrill.sz"
    });

    const createdMediaSite = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/cms/sites",
      { site },
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(createdMediaSite.status, 201);
    const initialMediaCount = createdMediaSite.body.site.cmsState.mediaLibrary.length;
    assert.strictEqual(initialMediaCount, 3);

    // Reject disallowed MIME type
    const badMime = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/media`,
      {
        fileName: "malware.exe",
        fileType: "application/x-msdownload",
        fileSize: 1200,
        urlOrDataUri: "https://cdn.example.com/malware.exe",
        folder: "general"
      },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(badMime.status, 400);

    // Reject oversized file (>2MB)
    const oversized = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/media`,
      {
        fileName: "huge.jpg",
        fileType: "image/jpeg",
        fileSize: 5 * 1024 * 1024,
        urlOrDataUri: "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=1200",
        folder: "hero"
      },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(oversized.status, 400);

    // Reject script injection inside SVG data URI
    const badSvg = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/media`,
      {
        fileName: "evil.svg",
        fileType: "image/svg+xml",
        fileSize: 150,
        urlOrDataUri: "data:image/svg+xml,<svg onload=alert(1)><script>alert(1)</script></svg>",
        folder: "logos"
      },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(badSvg.status, 400);

    // Valid upload succeeds (201)
    const validUpload = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/media`,
      {
        fileName: "grill-platter.jpg",
        fileType: "image/jpeg",
        fileSize: 245000,
        urlOrDataUri: "https://images.unsplash.com/photo-1544025162-d76694265947?w=900",
        folder: "catalog",
        alt: "Grill Platter"
      },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(validUpload.status, 201);
    assert.strictEqual(validUpload.body.deduplicated, false);
    assert.strictEqual(validUpload.body.site.cmsState.mediaLibrary.length, initialMediaCount + 1);
    const assetId = validUpload.body.asset.id;

    // Duplicate upload deduplicates cleanly (200, reuses same asset id)
    const dupUpload = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      `/api/cms/sites/${site.id}/media`,
      {
        fileName: "grill-platter-copy.jpg",
        fileType: "image/jpeg",
        fileSize: 245000,
        urlOrDataUri: "https://images.unsplash.com/photo-1544025162-d76694265947?w=900",
        folder: "catalog"
      },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(dupUpload.status, 200);
    assert.strictEqual(dupUpload.body.deduplicated, true);
    assert.strictEqual(dupUpload.body.asset.id, assetId);

    // Delete without confirmation rejected (400)
    const unconfDelete = await invokeAppRoute(
      invokeExpressApp,
      "DELETE",
      `/api/cms/sites/${site.id}/media/${assetId}`,
      { confirmed: false },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(unconfDelete.status, 400);

    // Confirmed delete succeeds (200)
    const confDelete = await invokeAppRoute(
      invokeExpressApp,
      "DELETE",
      `/api/cms/sites/${site.id}/media/${assetId}`,
      { confirmed: true },
      { authorization: `Bearer ${clientToken}` }
    );
    assert.strictEqual(confDelete.status, 200);
    assert.strictEqual(confDelete.body.site.cmsState.mediaLibrary.length, initialMediaCount);
    assert.ok(!confDelete.body.site.cmsState.mediaLibrary.some((m: any) => m.id === assetId));
  });

  it("6. Keeps domain/hosting credentials, DNS internals, and billing/checkout UI absent from Client CMS UI components", () => {
    const clientPanelSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/ClientCmsAdminPanel.tsx"),
      "utf8"
    );
    assert.ok(!clientPanelSrc.includes("hostingOperations"), "Client CMS panel must not reference hostingOperations");
    assert.ok(!clientPanelSrc.includes("STRIPE_"), "Client CMS panel must not reference payment secrets");
    assert.ok(!clientPanelSrc.includes("checkout"), "Client CMS panel must not include billing checkout functionality");

    // Client account & access section exposes domain/hosting boundary messaging positively
    const sanitized = sanitizeSiteForClientCms(createSampleSite({ id: "site_ui_sanitize" }));
    assert.strictEqual(sanitized.hostingOperations, undefined);

    // Ensure non-empty static projection still preserves fallback behavior cleanly
    const projected = resolvePublishedSiteProjection(sanitized);
    assert.strictEqual(projected.businessName, "Swazi Grill Bistro");
    const mediaCheck = validateAndRegisterCmsMedia(
      [],
      {
        fileName: "logo.png",
        fileType: "image/png",
        fileSize: 1024,
        urlOrDataUri: "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=400",
        folder: "general"
      },
      "tester@swazigrill.sz"
    );
    assert.strictEqual(mediaCheck.success, true);

    // Ensure restore/save direct module helpers maintain immutability
    const draftRes = saveClientCmsDraft(
      sanitized,
      { businessName: "Updated Draft Name" },
      { uid: "client_a_uid", email: "owner.clientA@swazigrill.sz", role: "client" }
    );
    assert.strictEqual(draftRes.success, true);
    const pubRes = publishClientCmsDraft(draftRes.site!, { uid: "client_a_uid", role: "client" }, { confirmed: true });
    assert.strictEqual(pubRes.success, true);
    const rollbackRes = restoreClientCmsVersion(pubRes.site!, 1, { uid: "client_a_uid", role: "client" });
    assert.strictEqual(rollbackRes.success, true);
  });
});
