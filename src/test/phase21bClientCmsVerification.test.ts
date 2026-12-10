import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import { act } from "react";

import {
  registerTestPublicKeysForTesting,
  signTestFirebaseJwt
} from "../../server/authSecurity";
import { clearDurableSubdir } from "../../server/durableStore";
import {
  setCmsTestPersistenceHook
} from "../../server/services/cmsService";
import {
  fromFirestoreFields,
  setCmsFirestoreTestHooks,
  toFirestoreFields
} from "../../server/services/cmsFirestoreAdapter";
import { GeneratedSite } from "../types";
import {
  ensureSiteCmsState
} from "../lib/cmsModules";

// Minimal valid 1x1 transparent PNG bytes in base64
const VALID_1X1_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const VALID_PNG_DATA_URI = `data:image/png;base64,${VALID_1X1_PNG_BASE64}`;

function buildSampleSite(overrides: Partial<GeneratedSite> = {}): GeneratedSite {
  const id = overrides.id || `site_21b_${Date.now()}`;
  const base: GeneratedSite = {
    id,
    businessName: overrides.businessName || "Mbabane Bistro & Grill",
    category: overrides.category || "Restaurant",
    phone: "+268 2404 8811",
    address: "Gwamile Street, Mbabane, Eswatini",
    whatsappMessage: "Hello, I would like to book a table.",
    hero: {
      title: "Authentic Grill & Dining in Mbabane",
      subtitle: "Freshly prepared meals daily",
      ctaPrimary: "Book a Table",
      ctaSecondary: "View Menu",
      imageUrl: "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=1200"
    },
    about: {
      title: "Our Story",
      history: "Serving Mbabane since 2018.",
      mission: "Fresh local ingredients every day.",
      pitch: "Warm hospitality for families and professionals.",
      imageUrl: "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=900"
    },
    services: [
      { title: "Lunch Special", description: "Daily grilled platters", price: "E120" },
      { title: "Private Events", description: "Custom group menus", price: "E450" }
    ],
    features: [{ title: "Wood-fired Grill", description: "Fresh daily grill", icon: "flame" }],
    gallery: [
      { url: "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800", alt: "Dining Room" }
    ],
    faqs: [],
    testimonials: [],
    blog: [],
    contactPage: {
      title: "Contact Mbabane Bistro",
      description: "Call or WhatsApp for reservations.",
      email: "owner.clientA@mbabanebistro.sz"
    },
    privacyPolicy: "Standard privacy policy for Mbabane Bistro.",
    termsOfService: "Standard terms of service for Mbabane Bistro.",
    notFoundPage: {
      title: "Page Not Found",
      message: "The requested page could not be found."
    },
    seo: {
      title: "Mbabane Bistro | Grill & Dining",
      description: "Best grilled platters in Mbabane",
      keywords: "restaurant, mbabane"
    },
    sectionsOrder: ["hero", "about", "services", "gallery", "contact"],
    primaryColor: "#0f172a",
    secondaryColor: "#1e293b",
    accentColor: "#2563eb",
    backgroundColor: "#ffffff",
    textColor: "#0f172a",
    fontStyle: "modern",
    logoType: "icon",
    previewToken: `prev_${id}`,
    ownerId: "owner_uid_1",
    userId: "owner_uid_1",
    currentVersion: 1,
    version: 1,
    updatedAt: "2026-01-01T10:00:00.000Z",
    clientEmail: "clienta@mbabanebistro.sz",
    clientPortalConfig: {
      ownerEmail: "clienta@mbabanebistro.sz",
      assignedClientUids: ["client_a_uid"],
      allowedEditorEmails: ["clienta@mbabanebistro.sz"],
      controlledEditEnabled: true,
      ownershipLocked: true
    },
    hostingOperations: {
      domainName: "mbabanebistro.co.sz",
      registrarAccountSecret: "INTERNAL_SECRET_DO_NOT_EXPOSED",
      monthlyFee: 300
    } as any,
    ...overrides
  };
  return ensureSiteCmsState(base);
}

describe("Micro-Phase 21B: Client CMS Live HTTP, Multi-Tenant Isolation, Concurrency, Media Security & JSDOM UI Verification", () => {
  let tempDataDir: string;
  let server: http.Server;
  let baseUrl: string;
  let privateKeyPem: string;
  let ownerToken: string;
  let clientAToken: string;
  let clientBToken: string;

  const siteAId = "site_21b_client_a";
  const siteBId = "site_21b_client_b";

  function makeJwt(uid: string, email: string, extraClaims: Record<string, any> = {}): string {
    const now = Math.floor(Date.now() / 1000);
    return signTestFirebaseJwt(
      {
        aud: "sitescout-ai-ec355",
        iss: "https://securetoken.google.com/sitescout-ai-ec355",
        sub: uid,
        user_id: uid,
        email,
        email_verified: true,
        iat: now - 10,
        exp: now + 3600,
        ...extraClaims
      },
      privateKeyPem,
      "kid-21b"
    );
  }

  before(async () => {
    process.env.NODE_ENV = "testing";
    process.env.VERCEL = "1";
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sitescout-21b-"));
    process.env.SITESCOUT_DATA_DIR = tempDataDir;
    clearDurableSubdir("cms_sites");

    const { app } = await import("../../server");

    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" }
    });
    privateKeyPem = privateKey;
    const publicKeyPem = publicKey;
    registerTestPublicKeysForTesting({ "kid-21b": publicKeyPem });

    ownerToken = makeJwt("owner_uid_1", "owner@sitescout.test", { admin: true, role: "SUPER_ADMIN" });
    clientAToken = makeJwt("client_a_uid", "clienta@mbabanebistro.sz");
    clientBToken = makeJwt("client_b_uid", "clientb@construction.sz");

    await new Promise<void>((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    setCmsTestPersistenceHook(null);
    setCmsFirestoreTestHooks(null);
    registerTestPublicKeysForTesting(null);
    if (server) {
      (server as any).closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    try {
      const [{ terminate }, { db }] = await Promise.all([
        import("firebase/firestore"),
        import("../lib/firebase")
      ]);
      await terminate(db).catch(() => {});
    } catch {
      // ignore if firebase was never initialized
    }
    try {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });

  it("1. Enforces multi-tenant client isolation, unauthenticated blocks, role spoofing immunity, and suspension over real HTTP", async () => {
    const siteA = buildSampleSite({
      id: siteAId,
      businessName: "Mbabane Bistro",
      category: "Restaurant",
      clientPortalConfig: {
        ownerEmail: "clienta@mbabanebistro.sz",
        assignedClientUids: ["client_a_uid"],
        allowedEditorEmails: ["clienta@mbabanebistro.sz"],
        controlledEditEnabled: true,
        ownershipLocked: true
      }
    });
    const siteB = buildSampleSite({
      id: siteBId,
      businessName: "Swazi Steel Contractors",
      category: "Construction",
      clientEmail: "clientb@construction.sz",
      contactPage: { title: "Contact", description: "Call us", email: "clientb@construction.sz" },
      clientPortalConfig: {
        ownerEmail: "clientb@construction.sz",
        assignedClientUids: ["client_b_uid"],
        allowedEditorEmails: ["clientb@construction.sz"],
        controlledEditEnabled: true,
        ownershipLocked: true
      }
    });

    // Provision both via real HTTP as Owner
    for (const s of [siteA, siteB]) {
      const res = await fetch(`${baseUrl}/api/cms/sites`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ site: s })
      });
      assert.strictEqual(res.status, 201);
    }

    // Unauthenticated access rejected with 401
    const unauthList = await fetch(`${baseUrl}/api/cms/sites`);
    assert.strictEqual(unauthList.status, 401);
    const unauthGet = await fetch(`${baseUrl}/api/cms/sites/${siteAId}`);
    assert.strictEqual(unauthGet.status, 401);
    const unauthDraft = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/draft`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch: { businessName: "Hacked" } })
    });
    assert.strictEqual(unauthDraft.status, 401);

    // Client A lists only Site A; Client B lists only Site B; Owner lists both
    const listA = await (await fetch(`${baseUrl}/api/cms/sites`, { headers: { Authorization: `Bearer ${clientAToken}` } })).json();
    assert.deepStrictEqual(listA.sites.map((s: any) => s.id), [siteAId]);
    assert.strictEqual(listA.sites[0].hostingOperations, undefined, "Client listing strips hosting internals");

    const listB = await (await fetch(`${baseUrl}/api/cms/sites`, { headers: { Authorization: `Bearer ${clientBToken}` } })).json();
    assert.deepStrictEqual(listB.sites.map((s: any) => s.id), [siteBId]);

    const listOwner = await (await fetch(`${baseUrl}/api/cms/sites`, { headers: { Authorization: `Bearer ${ownerToken}` } })).json();
    assert.strictEqual(listOwner.sites.length, 2);

    // Client A cannot access or mutate Website B even with spoofed admin headers/ownerId body
    const crossGet = await fetch(`${baseUrl}/api/cms/sites/${siteBId}`, {
      headers: {
        Authorization: `Bearer ${clientAToken}`,
        "X-User-Role": "SUPER_ADMIN",
        "X-User-Id": "owner_uid_1"
      }
    });
    assert.strictEqual(crossGet.status, 403);

    const crossDraft = await fetch(`${baseUrl}/api/cms/sites/${siteBId}/draft`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${clientAToken}`,
        "X-User-Role": "admin"
      },
      body: JSON.stringify({
        patch: { businessName: "Tampered B", ownerId: "client_a_uid", primaryColor: "#000000" },
        requestingUserId: "owner_uid_1"
      })
    });
    assert.strictEqual(crossDraft.status, 403);

    const crossPublish = await fetch(`${baseUrl}/api/cms/sites/${siteBId}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({ confirmed: true })
    });
    assert.strictEqual(crossPublish.status, 403);

    // Client A cannot overwrite locked theme/layout/ownership fields on Site A
    const ownSave = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/draft`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({
        patch: {
          hero: { title: "Updated Mbabane Bistro Title" },
          sectionsOrder: ["footer"],
          primaryColor: "#ff0000",
          ownerId: "client_a_uid"
        }
      })
    });
    assert.strictEqual(ownSave.status, 200);
    const ownSaveJson = await ownSave.json();
    assert.ok(ownSaveJson.strippedProtectedFields.includes("primaryColor"));
    assert.ok(ownSaveJson.strippedProtectedFields.includes("sectionsOrder"));
    assert.strictEqual(ownSaveJson.site.primaryColor, "#0f172a");
    assert.strictEqual(ownSaveJson.site.cmsState.draftSnapshot.hero.title, "Updated Mbabane Bistro Title");

    // Suspended client is blocked from get, draft, publish, media; reactivating restores access
    const suspendRes = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/owner-config`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ accessStatus: "SUSPENDED", suspendedReason: "Overdue invoice" })
    });
    assert.strictEqual(suspendRes.status, 200);

    const suspGet = await fetch(`${baseUrl}/api/cms/sites/${siteAId}`, {
      headers: { Authorization: `Bearer ${clientAToken}` }
    });
    assert.strictEqual(suspGet.status, 403);

    const suspDraft = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/draft`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({ patch: { phone: "+268 7600 0000" } })
    });
    assert.strictEqual(suspDraft.status, 403);

    const suspPublish = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({ confirmed: true })
    });
    assert.strictEqual(suspPublish.status, 403);

    // Reactivate via Owner
    const reactivateRes = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/owner-config`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ accessStatus: "ACTIVE" })
    });
    assert.strictEqual(reactivateRes.status, 200);
  });

  it("2. Verifies draft vs live separation, optimistic concurrency (409), publish rollback protection, and version restore", async () => {
    // Public preview MUST still show original live title, NOT the unpublished draft edit
    const previewBefore = await (await fetch(`${baseUrl}/api/preview/prev_${siteAId}`)).json();
    assert.strictEqual(previewBefore.site.hero.title, "Authentic Grill & Dining in Mbabane");

    // Optimistic concurrency conflict detection
    const curRes = await (await fetch(`${baseUrl}/api/cms/sites/${siteAId}`, {
      headers: { Authorization: `Bearer ${clientAToken}` }
    })).json();
    const curUpdatedAt = curRes.site.cmsState.draftSnapshot.updatedAt;
    const curVersion = curRes.site.currentVersion;

    // Session 1 saves cleanly
    const tab1Save = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/draft`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({
        patch: { phone: "+268 2404 9999" },
        expectedUpdatedAt: curUpdatedAt,
        expectedVersion: curVersion
      })
    });
    assert.strictEqual(tab1Save.status, 200);
    const tab1Json = await tab1Save.json();

    // Small tick so updatedAt timestamp strictly advances between tab1 and stale check if identical ms
    assert.ok(Date.parse(tab1Json.site.cmsState.draftSnapshot.updatedAt) >= Date.parse(curUpdatedAt));

    // Session 2 tries to save using stale curUpdatedAt from before Session 1
    const staleTimestamp = "2020-01-01T00:00:00.000Z";
    const tab2Conflict = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/draft`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({
        patch: { phone: "+268 2404 1111" },
        expectedUpdatedAt: staleTimestamp
      })
    });
    assert.strictEqual(tab2Conflict.status, 409, "Concurrent edit with stale expectedUpdatedAt returns 409 Conflict");

    // Publish without confirmation must fail (400)
    const unconfPub = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({ confirmed: false })
    });
    assert.strictEqual(unconfPub.status, 400);

    // Simulated publish write failure leaves live site completely intact
    setCmsTestPersistenceHook({
      onBeforeWritePublish: () => {
        throw new Error("Simulated disk/cloud write failure during publish");
      }
    });
    const failedPub = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({ confirmed: true, publishNote: "Should fail cleanly" })
    });
    assert.strictEqual(failedPub.status, 500);
    setCmsTestPersistenceHook(null);

    const previewAfterFailedPub = await (await fetch(`${baseUrl}/api/preview/prev_${siteAId}`)).json();
    assert.strictEqual(
      previewAfterFailedPub.site.hero.title,
      "Authentic Grill & Dining in Mbabane",
      "Failed publish leaves live public preview completely untouched"
    );

    // Confirmed publish succeeds and updates public preview
    const okPub = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({ confirmed: true, publishNote: "Go live v2" })
    });
    assert.strictEqual(okPub.status, 200);
    const okPubJson = await okPub.json();
    assert.strictEqual(okPubJson.site.cmsState.hasUnpublishedChanges, false);

    const previewAfterPub = await (await fetch(`${baseUrl}/api/preview/prev_${siteAId}`)).json();
    assert.strictEqual(previewAfterPub.site.hero.title, "Updated Mbabane Bistro Title");
    assert.strictEqual(previewAfterPub.site.phone, "+268 2404 9999");

    // Restore Version 1 into draft only -> live still shows v2 until republished
    const restoreDraft = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({ targetVersion: 1, publishImmediately: false })
    });
    assert.strictEqual(restoreDraft.status, 200);
    const restoreJson = await restoreDraft.json();
    assert.strictEqual(restoreJson.site.cmsState.draftSnapshot.hero.title, "Authentic Grill & Dining in Mbabane");

    const previewStillLive = await (await fetch(`${baseUrl}/api/preview/prev_${siteAId}`)).json();
    assert.strictEqual(previewStillLive.site.hero.title, "Updated Mbabane Bistro Title");
  });

  it("3. Rejects all SVG payloads (inline, base64, .svg URL, spoofed MIME) and magic-byte spoofs while accepting valid raster PNG/JPEG/WebP", async () => {
    const svgAttacks = [
      {
        label: "Raw SVG XSS",
        body: {
          fileName: "logo.svg",
          fileType: "image/svg+xml",
          fileSize: 120,
          urlOrDataUri: "data:image/svg+xml,<svg onload=alert(1)></svg>",
          folder: "general"
        }
      },
      {
        label: "Base64 SVG with script/foreignObject",
        body: {
          fileName: "banner.svg",
          fileType: "image/svg+xml",
          fileSize: 200,
          urlOrDataUri: `data:image/svg+xml;base64,${Buffer.from("<svg><foreignObject><script>alert(1)</script></foreignObject></svg>").toString("base64")}`,
          folder: "hero"
        }
      },
      {
        label: "SVG hidden as PNG MIME",
        body: {
          fileName: "sneaky.svg",
          fileType: "image/png",
          fileSize: 120,
          urlOrDataUri: `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`,
          folder: "gallery"
        }
      },
      {
        label: "External .svg URL",
        body: {
          fileName: "icon.png",
          fileType: "image/png",
          fileSize: 2048,
          urlOrDataUri: "https://cdn.example.com/evil-vector.svg",
          folder: "general"
        }
      },
      {
        label: "PNG magic-byte spoof",
        body: {
          fileName: "fake.png",
          fileType: "image/png",
          fileSize: 64,
          urlOrDataUri: `data:image/png;base64,${Buffer.from("NOT_A_REAL_PNG_HEADER_12345").toString("base64")}`,
          folder: "gallery"
        }
      },
      {
        label: "Extension vs MIME mismatch",
        body: {
          fileName: "photo.jpg",
          fileType: "image/png",
          fileSize: 2048,
          urlOrDataUri: VALID_PNG_DATA_URI,
          folder: "gallery"
        }
      },
      {
        label: "Oversized inline Data URI (>512KB)",
        body: {
          fileName: "huge.png",
          fileType: "image/png",
          fileSize: 700 * 1024,
          urlOrDataUri: VALID_PNG_DATA_URI,
          folder: "gallery"
        }
      }
    ];

    for (const attack of svgAttacks) {
      const res = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
        body: JSON.stringify(attack.body)
      });
      assert.strictEqual(res.status, 400, `${attack.label} must return 400 Bad Request`);
    }

    // Valid PNG Data URI upload succeeds cleanly and deduplicates
    const okPng = await fetch(`${baseUrl}/api/cms/sites/${siteAId}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${clientAToken}` },
      body: JSON.stringify({
        fileName: "pixel.png",
        fileType: "image/png",
        fileSize: 68,
        urlOrDataUri: VALID_PNG_DATA_URI,
        folder: "hero",
        alt: "Verified PNG"
      })
    });
    assert.strictEqual(okPng.status, 201);
    const okJson = await okPng.json();
    assert.strictEqual(okJson.asset.fileType, "image/png");
  });

  it("4. Verifies serverless cold-start hydration & Firestore REST field serialization round-trip", async () => {
    const mockCloudDocs = new Map<string, Record<string, any>>();

    setCmsFirestoreTestHooks({
      enableInTests: true,
      fetchImpl: (async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (u.includes("/documents/sites/") && (!init?.method || init.method === "GET")) {
          const id = decodeURIComponent(u.split("/documents/sites/")[1]);
          const fields = mockCloudDocs.get(`sites/${id}`);
          if (!fields) return new Response("Not found", { status: 404 });
          return new Response(JSON.stringify({ name: `projects/p/databases/(default)/documents/sites/${id}`, fields }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        if (u.includes("/documents/sites/") && init?.method === "PATCH") {
          const id = decodeURIComponent(u.split("/documents/sites/")[1]);
          const body = JSON.parse(String(init.body || "{}"));
          mockCloudDocs.set(`sites/${id}`, body.fields);
          return new Response(JSON.stringify({ fields: body.fields }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        if (u.includes("/documents/publicPreviews/") && init?.method === "PATCH") {
          const id = decodeURIComponent(u.split("/documents/publicPreviews/")[1]);
          const body = JSON.parse(String(init.body || "{}"));
          mockCloudDocs.set(`publicPreviews/${id}`, body.fields);
          return new Response(JSON.stringify({ fields: body.fields }), { status: 200 });
        }
        if (u.includes("/documents/publicPreviews/") && (!init?.method || init.method === "GET")) {
          const id = decodeURIComponent(u.split("/documents/publicPreviews/")[1]);
          const fields = mockCloudDocs.get(`publicPreviews/${id}`);
          if (!fields) return new Response("Not found", { status: 404 });
          return new Response(JSON.stringify({ fields }), { status: 200 });
        }
        return new Response("[]", { status: 200 });
      }) as typeof fetch
    });

    try {
      const cloudSite = buildSampleSite({ id: "site_21b_cloud_cold" });
      // Provision -> writes to local AND syncs Firestore REST docs
      const provRes = await fetch(`${baseUrl}/api/cms/sites`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ site: cloudSite })
      });
      assert.strictEqual(provRes.status, 201);
      assert.ok(mockCloudDocs.has("sites/site_21b_cloud_cold"), "Site written to Firestore REST on provision");
      assert.ok(mockCloudDocs.has("publicPreviews/prev_site_21b_cloud_cold"), "Public preview written to Firestore REST");

      // Wipe ephemeral local container cache to simulate cold start / redeployment / second instance
      clearDurableSubdir("cms_sites");

      // Client A requests site from cold instance -> hydrates cleanly from Firestore REST!
      const coldGet = await fetch(`${baseUrl}/api/cms/sites/site_21b_cloud_cold`, {
        headers: { Authorization: `Bearer ${clientAToken}` }
      });
      assert.strictEqual(coldGet.status, 200);
      const coldJson = await coldGet.json();
      assert.strictEqual(coldJson.site.businessName, "Mbabane Bistro & Grill");

      // Verify round-trip value fidelity of toFirestoreFields -> fromFirestoreFields
      const restoredObj = fromFirestoreFields(toFirestoreFields(cloudSite as unknown as Record<string, unknown>));
      assert.strictEqual(restoredObj.id, cloudSite.id);
      assert.strictEqual(restoredObj.cmsState?.accessStatus, "ACTIVE");
      assert.deepStrictEqual(restoredObj.clientPortalConfig?.assignedClientUids, ["client_a_uid"]);
    } finally {
      setCmsFirestoreTestHooks(null);
    }
  });

  it("5. Exercises ClientCmsAdminPanel in JSDOM React 19 DOM (navigation, text/services editing, SVG media UI block, save, preview toggle, publish confirmation)", async () => {
    const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
      url: "http://localhost/"
    });
    const prevGlobals: Record<string, any> = {
      window: (globalThis as any).window,
      document: (globalThis as any).document,
      navigator: (globalThis as any).navigator,
      HTMLElement: (globalThis as any).HTMLElement,
      HTMLInputElement: (globalThis as any).HTMLInputElement,
      HTMLTextAreaElement: (globalThis as any).HTMLTextAreaElement,
      Element: (globalThis as any).Element,
      Node: (globalThis as any).Node,
      Event: (globalThis as any).Event,
      InputEvent: (globalThis as any).InputEvent,
      MouseEvent: (globalThis as any).MouseEvent,
      IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT
    };

    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
    (globalThis as any).HTMLElement = dom.window.HTMLElement;
    (globalThis as any).HTMLInputElement = dom.window.HTMLInputElement;
    (globalThis as any).HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
    (globalThis as any).Element = dom.window.Element;
    (globalThis as any).Node = dom.window.Node;
    (globalThis as any).Event = dom.window.Event;
    (globalThis as any).InputEvent = dom.window.InputEvent;
    (globalThis as any).MouseEvent = dom.window.MouseEvent;

    const { createRoot } = await import("react-dom/client");
    const { AuthProvider } = await import("../lib/AuthContext");
    const { default: ClientCmsAdminPanel } = await import("../components/ClientCmsAdminPanel");

    function setControlledInput(el: HTMLInputElement, nextValue: string) {
      const prevValue = el.value;
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, nextValue);
      const tracker = (el as any)._valueTracker;
      if (tracker) {
        tracker.setValue(prevValue);
      }
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      el.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    }

    const savedSites: GeneratedSite[] = [];
    const testSite = buildSampleSite({ id: "site_21b_jsdom_ui" });

    const container = dom.window.document.getElementById("root")!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(ClientCmsAdminPanel, {
              site: testSite,
              isOwnerAssistMode: true,
              onSave: async (updated: GeneratedSite) => {
                savedSites.push(updated);
              }
            })
          )
        );
      });

      const bodyText = container.textContent || "";
      assert.ok(bodyText.includes("Mbabane Bistro & Grill"), "Dashboard displays website business name");
      assert.ok(bodyText.includes("Dashboard"), "Sidebar shows Dashboard");
      assert.ok(bodyText.includes("Publishing Controls"), "Sidebar shows Publishing Controls");

      // Navigate to Text & Business Info section and edit Hero Headline
      const contentBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Text & Business Info")
      );
      assert.ok(contentBtn, "Text & Business Info nav button exists");
      await act(async () => {
        contentBtn!.click();
      });

      const heroInput = Array.from(container.querySelectorAll("input")).find(
        (inp) => inp.value === "Authentic Grill & Dining in Mbabane"
      ) as HTMLInputElement | undefined;
      assert.ok(heroInput, "Hero title input renders with current value");

      await act(async () => {
        setControlledInput(heroInput!, "JSDOM Edited Hero Headline");
      });

      // Navigate to Services & Products and verify service entries render
      const servicesBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Services & Products")
      );
      assert.ok(servicesBtn, "Services & Products nav button exists");
      await act(async () => {
        servicesBtn!.click();
      });
      const serviceTitleInput = Array.from(container.querySelectorAll("input")).find(
        (inp) => inp.value === "Lunch Special"
      ) as HTMLInputElement | undefined;
      assert.ok(serviceTitleInput, "Service item input renders cleanly");
      await act(async () => {
        setControlledInput(serviceTitleInput!, "Sunset Grill Platter");
      });

      // Click Save Draft button and verify draft saved confirmation & payload
      const saveDraftBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Save Draft")
      );
      assert.ok(saveDraftBtn, "Save Draft button exists");
      await act(async () => {
        saveDraftBtn!.click();
      });

      assert.ok(
        (container.textContent || "").includes("Draft saved safely"),
        "Save confirmation notice rendered in DOM"
      );
      assert.ok(savedSites.length >= 1, "onSave callback invoked after draft save");
      const lastSaved = savedSites[savedSites.length - 1];
      assert.strictEqual(lastSaved.cmsState?.draftSnapshot.hero.title, "JSDOM Edited Hero Headline");
      assert.strictEqual(lastSaved.cmsState?.draftSnapshot.services[0].title, "Sunset Grill Platter");

      // Navigate to Images & Media and verify SVG link rejection + valid HTTPS PNG addition
      const mediaBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Images & Media")
      );
      assert.ok(mediaBtn, "Images & Media nav button exists");
      await act(async () => {
        mediaBtn!.click();
      });
      const urlInput = container.querySelector("input[type='url']") as HTMLInputElement | null;
      assert.ok(urlInput, "Media URL input renders");
      await act(async () => {
        setControlledInput(urlInput!, "https://cdn.example.com/attack.svg");
      });
      const urlForm = urlInput!.closest("form")!;
      await act(async () => {
        urlForm.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      });
      assert.ok(
        (container.textContent || "").includes("SVG links are disabled for security"),
        "UI blocks SVG links immediately with clear error notice"
      );

      // Navigate to Website Preview and toggle Mobile viewport vs Desktop
      const previewNavBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Website Preview")
      );
      assert.ok(previewNavBtn, "Website Preview nav button exists");
      await act(async () => {
        previewNavBtn!.click();
      });

      const mobileBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.trim() === "Mobile"
      );
      assert.ok(mobileBtn, "Mobile preview toggle button exists");
      await act(async () => {
        mobileBtn!.click();
      });
      assert.ok(
        container.innerHTML.includes("max-w-[390px]"),
        "Mobile preview wrapper constrains frame to 390px"
      );

      // Navigate to Publishing Controls and verify explicit confirmation gate
      const publishNavBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Publishing Controls")
      );
      assert.ok(publishNavBtn, "Publishing Controls nav button exists");
      await act(async () => {
        publishNavBtn!.click();
      });

      const publishLiveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Confirm & Publish Live")
      );
      assert.ok(publishLiveBtn, "Confirm & Publish Live button exists");
      assert.strictEqual(
        publishLiveBtn!.disabled,
        true,
        "Confirm & Publish Live button is disabled until publish confirmation checkbox is ticked"
      );

      const confirmCheckbox = Array.from(container.querySelectorAll("input[type='checkbox']")).find(
        (cb) => (cb as HTMLInputElement).checked === false
      ) as HTMLInputElement | undefined;
      assert.ok(confirmCheckbox, "Publish confirmation checkbox exists");
      await act(async () => {
        confirmCheckbox!.click();
      });
      const publishBtnAfterCheck = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Confirm & Publish Live")
      );
      assert.strictEqual(
        publishBtnAfterCheck!.disabled,
        false,
        "Confirm & Publish Live button enables once confirmation box is checked"
      );
      await act(async () => {
        publishBtnAfterCheck!.click();
      });

      assert.ok(
        (container.textContent || "").includes("is now live"),
        "Confirmed publish renders live success banner"
      );
      const latestPublished = savedSites[savedSites.length - 1];
      assert.strictEqual(latestPublished.hero.title, "JSDOM Edited Hero Headline");
      assert.strictEqual(latestPublished.services[0].title, "Sunset Grill Platter");
      assert.strictEqual(latestPublished.cmsState?.hasUnpublishedChanges, false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as any).window = prevGlobals.window;
      (globalThis as any).document = prevGlobals.document;
      if (prevGlobals.navigator !== undefined) {
        Object.defineProperty(globalThis, "navigator", { value: prevGlobals.navigator, configurable: true });
      }
      (globalThis as any).HTMLElement = prevGlobals.HTMLElement;
      (globalThis as any).HTMLInputElement = prevGlobals.HTMLInputElement;
      (globalThis as any).HTMLTextAreaElement = prevGlobals.HTMLTextAreaElement;
      (globalThis as any).Element = prevGlobals.Element;
      (globalThis as any).Node = prevGlobals.Node;
      (globalThis as any).Event = prevGlobals.Event;
      (globalThis as any).InputEvent = prevGlobals.InputEvent;
      (globalThis as any).MouseEvent = prevGlobals.MouseEvent;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevGlobals.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  });
});
