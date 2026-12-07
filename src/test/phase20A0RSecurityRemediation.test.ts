/**
 * MICRO-PHASE 20A-0R Verification Suite:
 * Outstanding Authentication, API Authorization, Webhook Security,
 * CORS/CSRF, Owner Identity, and Log Redaction Remediation
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";

import {
  verifyFirebaseIdToken,
  registerTestPublicKeysForTesting,
  signTestFirebaseJwt,
  resolveServerUserRole,
  assertNoDevAuthBypassInProduction,
  detectSpoofedIdentityHeaders,
  safeLogAuthTokenSummary,
  isKnownBypassTokenFormat
} from "../../server/authSecurity";
import {
  isOriginAllowed,
  configureCorsAndCsrf,
  validateCsrfProtection,
  authorizeCustomerResourceAccess,
  verifyWebhookSecretOrSignature,
  sanitizeApiError,
  globalRateLimiter,
  globalWebhookTracker
} from "../../server/apiSecurity";
import {
  getStripeSandboxConfig,
  createSandboxCheckoutSession,
  verifySandboxPayment,
  verifyPaymentWebhookSignature
} from "../lib/stripeSandboxBilling";
import { validateServerConfig } from "../lib/appConfig";
import { getAuthHeader } from "../lib/firebase";
import { resetCanonicalAuditLogsForTesting, getCanonicalAuditLogs } from "../lib/canonicalAuditTrail";
import {
  submitBetaFeedback,
  resetBetaFeedbackRepository
} from "../lib/betaFeedbackIssueTracker";
import {
  ensureDefaultCohort,
  prepareBetaInvitation,
  approveBetaInvitation,
  dispatchBetaInvitation,
  resetBetaCohortRepository
} from "../lib/betaCohortRecruitment";
import { Business } from "../types";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});

const { privateKey: wrongPrivateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});

const KID = "test-kid-20a0r";
const PROJECT_ID = "sitescout-ai-ec355";

function makeJwt(overrides: Record<string, any> = {}, keyPem = privateKey, kid = KID): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return signTestFirebaseJwt(
    {
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: "user_regular_123",
      user_id: "user_regular_123",
      email: "customer@business.co.sz",
      email_verified: true,
      name: "Regular Customer",
      iat: nowSec - 30,
      auth_time: nowSec - 30,
      exp: nowSec + 3600,
      ...overrides
    },
    keyPem,
    kid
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
          // keep string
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

function b64url(input: any): string {
  const raw = typeof input === "string" ? input : JSON.stringify(input);
  return Buffer.from(raw).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

describe("MICRO-PHASE 20A-0R: Authentication, API Authorization & Webhook Security Remediation", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env.VERCEL = "1";
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL_ENV;
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.ALLOW_DEV_AUTH_BYPASS;
    delete process.env.ENABLE_PREVIEW_AUTH;
    delete process.env.VITE_ENABLE_DEV_PREVIEW_AUTH;
    delete process.env.OWNER_UID;
    delete process.env.OWNER_EMAIL;
    delete process.env.OUTREACH_WEBHOOK_SECRET;
    delete process.env.PAYMENT_WEBHOOK_SECRET;
    delete process.env.STRIPE_TEST_WEBHOOK_SECRET;
    delete process.env.ENABLE_SANDBOX_BILLING;
    registerTestPublicKeysForTesting({ [KID]: publicKey });
    globalRateLimiter.resetAll();
    globalWebhookTracker.clear();
    resetCanonicalAuditLogsForTesting();
    resetBetaFeedbackRepository();
    resetBetaCohortRepository();
  });

  afterEach(() => {
    registerTestPublicKeysForTesting(null);
    process.env = { ...savedEnv };
  });

  it("1-6 & 7: Cryptographically verifies Firebase RS256 ID tokens and rejects bypass/tampered/expired/wrong-claim tokens", async () => {
    // Valid token
    const validJwt = makeJwt();
    const validRes = await verifyFirebaseIdToken(validJwt, { projectId: PROJECT_ID });
    assert.strictEqual(validRes.valid, true);
    assert.strictEqual(validRes.uid, "user_regular_123");
    assert.strictEqual(validRes.email, "customer@business.co.sz");

    // Reject legacy bypass tokens
    const fakeTokens = [
      "test_portal_admin_user_admin",
      "sess_preview_super_admin_admin",
      "preview_super_admin",
      "preview_user_123",
      "demo_session_abc",
      "test_admin"
    ];
    for (const fake of fakeTokens) {
      assert.strictEqual(isKnownBypassTokenFormat(fake), true);
      const res = await verifyFirebaseIdToken(fake, { projectId: PROJECT_ID });
      assert.strictEqual(res.valid, false);
      assert.strictEqual(res.errorCode, "BYPASS_TOKEN_REJECTED");
    }

    // Unsigned alg: none JWT
    const algNone = `${b64url({ alg: "none", typ: "JWT", kid: KID })}.${b64url({ sub: "x", aud: PROJECT_ID, iss: `https://securetoken.google.com/${PROJECT_ID}`, exp: 9999999999, iat: 1 })}.sig`;
    assert.strictEqual((await verifyFirebaseIdToken(algNone, { projectId: PROJECT_ID })).valid, false);

    // HS256 confusion attack
    const hsToken = `${b64url({ alg: "HS256", typ: "JWT", kid: KID })}.${b64url({ sub: "x", aud: PROJECT_ID, iss: `https://securetoken.google.com/${PROJECT_ID}`, exp: 9999999999, iat: 1 })}.fakesig`;
    assert.strictEqual((await verifyFirebaseIdToken(hsToken, { projectId: PROJECT_ID })).errorCode, "UNSUPPORTED_ALG");

    // Wrong RSA signature
    const wrongSigJwt = makeJwt({}, wrongPrivateKey, KID);
    assert.strictEqual((await verifyFirebaseIdToken(wrongSigJwt, { projectId: PROJECT_ID })).errorCode, "INVALID_SIGNATURE");

    // Tampered payload with original signature
    const parts = validJwt.split(".");
    const tamperedPayload = b64url({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: "admin_attacker",
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000) - 10
    });
    assert.strictEqual(
      (await verifyFirebaseIdToken(`${parts[0]}.${tamperedPayload}.${parts[2]}`, { projectId: PROJECT_ID })).errorCode,
      "INVALID_SIGNATURE"
    );

    // Unknown kid
    assert.strictEqual((await verifyFirebaseIdToken(makeJwt({}, privateKey, "unknown-kid"), { projectId: PROJECT_ID })).errorCode, "UNKNOWN_KID");

    // Expired exp
    const nowSec = Math.floor(Date.now() / 1000);
    assert.strictEqual((await verifyFirebaseIdToken(makeJwt({ exp: nowSec - 60 }), { projectId: PROJECT_ID })).errorCode, "TOKEN_EXPIRED");

    // Future iat / auth_time
    assert.strictEqual((await verifyFirebaseIdToken(makeJwt({ iat: nowSec + 3600 }), { projectId: PROJECT_ID })).errorCode, "INVALID_CLAIMS");
    assert.strictEqual((await verifyFirebaseIdToken(makeJwt({ auth_time: nowSec + 3600 }), { projectId: PROJECT_ID })).errorCode, "INVALID_CLAIMS");

    // Wrong aud / iss
    assert.strictEqual((await verifyFirebaseIdToken(makeJwt({ aud: "other-project" }), { projectId: PROJECT_ID })).errorCode, "INVALID_CLAIMS");
    assert.strictEqual((await verifyFirebaseIdToken(makeJwt({ iss: "https://evil.example.com" }), { projectId: PROJECT_ID })).errorCode, "INVALID_CLAIMS");
  });

  it("1-5: Enforces mandatory 401 authentication across sensitive API routes and rejects dev/preview tokens in HTTP middleware & /api/auth/session", async () => {
    const { invokeExpressApp } = await import("../../server");

    const protectedPostRoutes = [
      "/api/search",
      "/api/discover-prospects",
      "/api/enrich-contacts",
      "/api/analyze",
      "/api/audit-url",
      "/api/verify-business",
      "/api/generate-site",
      "/api/subscriptions/entitlement-check",
      "/api/subscriptions/sandbox-checkout",
      "/api/subscriptions/verify-payment",
      "/api/beta/feedback",
      "/api/beta/issues",
      "/api/beta/workflow-events",
      "/api/beta/cohorts",
      "/api/beta/invitations",
      "/api/beta/invitations/accept",
      "/api/beta/participants/user_1/activity"
    ];

    for (const route of protectedPostRoutes) {
      const unauth = await invokeAppRoute(invokeExpressApp, "POST", route, {});
      assert.strictEqual(unauth.status, 401, `${route} must return 401 without Authorization header`);

      const bypass = await invokeAppRoute(
        invokeExpressApp,
        "POST",
        route,
        {},
        { authorization: "Bearer preview_super_admin" }
      );
      assert.strictEqual(bypass.status, 401, `${route} must reject preview_super_admin`);
    }

    const protectedGetRoutes = [
      "/api/customer/billing-dashboard/biz_123",
      "/api/beta/feedback",
      "/api/beta/issues",
      "/api/beta/analytics",
      "/api/beta/cohorts",
      "/api/beta/cohorts/cohort_1/dashboard",
      "/api/admin/search-metrics",
      "/api/admin/config-summary",
      "/api/performance-metrics",
      "/api/admin/backups"
    ];

    for (const route of protectedGetRoutes) {
      const unauth = await invokeAppRoute(invokeExpressApp, "GET", route);
      assert.strictEqual(unauth.status, 401, `GET ${route} must return 401 when unauthenticated`);

      const testPortal = await invokeAppRoute(
        invokeExpressApp,
        "GET",
        route,
        undefined,
        { authorization: "Bearer test_portal_admin_user_admin" }
      );
      assert.strictEqual(testPortal.status, 401, `GET ${route} must reject test_portal_ bypass`);
    }

    // /api/auth/session rejects bypass tokens and validates real signed JWT
    const badSession = await invokeAppRoute(invokeExpressApp, "POST", "/api/auth/session", {
      idToken: "sess_preview_super_admin_admin"
    });
    assert.strictEqual(badSession.status, 401);

    const token = makeJwt({ sub: "uid_valid_session", user_id: "uid_valid_session" });
    const goodSession = await invokeAppRoute(invokeExpressApp, "POST", "/api/auth/session", {
      idToken: token
    });
    assert.strictEqual(goodSession.status, 200);
    assert.strictEqual(goodSession.body.user.uid, "uid_valid_session");
    assert.strictEqual(goodSession.body.user.role, "customer");
  });

  it("8-10: Enforces RBAC (403), eliminates spoofable x-user-* headers, and blocks cross-user access", async () => {
    const { invokeExpressApp } = await import("../../server");

    const nonAdminToken = makeJwt({
      sub: "user_alpha",
      user_id: "user_alpha",
      email: "user.alpha@example.com"
    });

    // Even if client sends x-user-role: Admin and x-user-id: admin_super, server MUST ignore headers and return 403!
    const spoofHeaders = {
      authorization: `Bearer ${nonAdminToken}`,
      "x-user-role": "Admin",
      "x-user-id": "admin_super_404",
      "x-user-email": "siphom.yati@gmail.com",
      "x-customer-id": "cust_victim"
    };

    const adminOnlyGets = [
      "/api/admin/search-metrics",
      "/api/admin/config-summary",
      "/api/performance-metrics",
      "/api/admin/backups",
      "/api/beta/issues",
      "/api/beta/analytics",
      "/api/beta/cohorts",
      "/api/beta/cohorts/cohort_q4_2026_pilot/dashboard"
    ];

    for (const route of adminOnlyGets) {
      const res = await invokeAppRoute(invokeExpressApp, "GET", route, undefined, spoofHeaders);
      assert.strictEqual(res.status, 403, `GET ${route} must deny non-admin even with spoofed headers`);
    }

    const adminOnlyMutations: Array<[string, string, any]> = [
      ["POST", "/api/admin/backups", {}],
      ["POST", "/api/admin/backups/restore-test", {}],
      ["POST", "/api/subscriptions/admin-override", { businessId: "b1", targetPlanId: "pro", targetStatus: "ACTIVE", reason: "test" }],
      ["POST", "/api/beta/issues", { feedbackIds: ["FBK-1"], title: "x" }],
      ["PATCH", "/api/beta/issues/iss_1/assign", { assignee: { uid: "u", displayName: "U", role: "ADMIN" } }],
      ["PATCH", "/api/beta/issues/iss_1/severity", { severity: "HIGH" }],
      ["PATCH", "/api/beta/issues/iss_1/status", { status: "TRIAGED" }],
      ["POST", "/api/beta/issues/iss_1/reopen", { reason: "test" }],
      ["POST", "/api/beta/cohorts", { name: "x", description: "y", targetCount: 10 }],
      ["PATCH", "/api/beta/cohorts/c1/target", { targetCount: 15 }],
      ["POST", "/api/beta/invitations", { cohortId: "c1", participantType: "SMALL_BUSINESS", organizationName: "Org", contactName: "A", contactEmail: "a@b.com" }],
      ["PATCH", "/api/beta/invitations/inv_1/approve", {}],
      ["POST", "/api/beta/invitations/inv_1/dispatch", { confirmDelivery: true }],
      ["POST", "/api/beta/invitations/inv_1/revoke", { reason: "x" }]
    ];

    for (const [m, r, payload] of adminOnlyMutations) {
      const res = await invokeAppRoute(invokeExpressApp, m, r, payload, spoofHeaders);
      assert.strictEqual(res.status, 403, `${m} ${r} must deny non-admin even with spoofed headers`);
    }

    // Audit trail recorded spoofing attempt
    const auditLogs = getCanonicalAuditLogs({ eventType: "IDENTITY_HEADER_SPOOFING_IGNORED" });
    assert.ok(auditLogs.length > 0, "Spoofed x-user-* headers must emit security audit event");

    // Cross-user beta actions blocked (403)
    const crossFeedback = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/beta/feedback",
      {
        betaUserId: "victim_user_999",
        featureModule: "SEARCH",
        category: "BUG",
        description: "Attempting feedback spoofing"
      },
      { authorization: `Bearer ${nonAdminToken}` }
    );
    assert.strictEqual(crossFeedback.status, 403);

    const crossWorkflow = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/beta/workflow-events",
      { operation: "SEARCH", status: "ATTEMPTED", userId: "victim_user_999" },
      { authorization: `Bearer ${nonAdminToken}` }
    );
    assert.strictEqual(crossWorkflow.status, 403);

    const crossActivity = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/beta/participants/victim_user_999/activity",
      { activityType: "FEEDBACK_SUBMITTED" },
      { authorization: `Bearer ${nonAdminToken}` }
    );
    assert.strictEqual(crossActivity.status, 403);

    const crossInviteAccept = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/beta/invitations/accept",
      { invitationCodeOrToken: "SMB-123", userId: "victim_user_999", acceptTerms: true },
      { authorization: `Bearer ${nonAdminToken}` }
    );
    assert.strictEqual(crossInviteAccept.status, 403);

    // Cross-user entitlement spoofing blocked even without DB
    const crossEntitlement = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/subscriptions/entitlement-check",
      { businessId: "biz_victim", featureKey: "CUSTOM_DOMAIN", requestingUserId: "victim_user_999" },
      { authorization: `Bearer ${nonAdminToken}` }
    );
    assert.strictEqual(crossEntitlement.status, 403);

    // Cross-user billing verify fails closed (403 or 500, never 200)
    const victimSessionRes = createSandboxCheckoutSession(
      {
        id: "biz_victim",
        name: "Victim Biz",
        customerAccount: { ownerUserId: "victim_user_999", customerId: "cust_victim" }
      } as unknown as Business,
      "plan_pro",
      "MONTHLY"
    );
    assert.strictEqual(victimSessionRes.success, true);
    const crossVerifyPayment = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/subscriptions/verify-payment",
      {
        session: victimSessionRes.session,
        paymentSubmission: {
          transactionRef: "pi_test_1",
          submittedAmount: victimSessionRes.session!.amount,
          submittedCurrency: victimSessionRes.session!.currency,
          paymentStatus: "succeeded"
        }
      },
      { authorization: `Bearer ${nonAdminToken}` }
    );
    assert.ok([403, 500].includes(crossVerifyPayment.status));

    // Direct authorizeCustomerResourceAccess must NOT trust hardcoded email
    const unprivilegedCallerWithEmail = {
      uid: "attacker_uid",
      email: "siphom.yati@gmail.com",
      role: "customer",
      canonicalRole: "CUSTOMER"
    };
    const authRes = authorizeCustomerResourceAccess(unprivilegedCallerWithEmail, "victim_uid", "cust_victim");
    assert.strictEqual(authRes.authorized, false);
    assert.strictEqual(authRes.status, 403);

    // detectSpoofedIdentityHeaders detects all 6 vectors
    assert.deepStrictEqual(
      detectSpoofedIdentityHeaders({
        headers: {
          "x-user-id": "a",
          "x-user-role": "b",
          "x-user-email": "c",
          "x-customer-id": "d",
          "x-user-name": "e"
        },
        body: { requestingUserId: "f" }
      }).sort(),
      ["body.requestingUserId", "x-customer-id", "x-user-email", "x-user-id", "x-user-name", "x-user-role"].sort()
    );
  });

  it("11-12: Enforces Owner Bootstrap (OWNER_UID / verified OWNER_EMAIL), blocks unverified owner email & production dev bypass flags", async () => {
    // Without OWNER_UID/OWNER_EMAIL, even previously hardcoded email resolves strictly as CUSTOMER
    const baseRole = resolveServerUserRole({ sub: "some_uid", email: "siphom.yati@gmail.com", email_verified: true });
    assert.strictEqual(baseRole.isOwner, false);
    assert.strictEqual(baseRole.isAdmin, false);
    assert.strictEqual(baseRole.canonicalRole, "CUSTOMER");

    // Unverified OWNER_EMAIL must NOT grant owner privileges
    process.env.OWNER_EMAIL = "owner@sitescout.co.sz";
    const unverifiedOwner = resolveServerUserRole({ sub: "uid_1", email: "owner@sitescout.co.sz", email_verified: false });
    assert.strictEqual(unverifiedOwner.isOwner, false);
    assert.strictEqual(unverifiedOwner.isAdmin, false);

    // Verified OWNER_EMAIL grants SUPER_ADMIN + isOwner
    const verifiedOwner = resolveServerUserRole({ sub: "uid_1", email: "owner@sitescout.co.sz", email_verified: true });
    assert.strictEqual(verifiedOwner.isOwner, true);
    assert.strictEqual(verifiedOwner.isAdmin, true);
    assert.strictEqual(verifiedOwner.canonicalRole, "SUPER_ADMIN");

    // OWNER_UID grants SUPER_ADMIN + isOwner
    delete process.env.OWNER_EMAIL;
    process.env.OWNER_UID = "uid_owner_exact";
    const uidOwner = resolveServerUserRole({ sub: "uid_owner_exact", email: "any@domain.com", email_verified: false });
    assert.strictEqual(uidOwner.isOwner, true);
    assert.strictEqual(uidOwner.canonicalRole, "SUPER_ADMIN");

    // Server middleware recognizes OWNER_UID on /api/admin/config-summary
    const { invokeExpressApp } = await import("../../server");
    const ownerToken = makeJwt({ sub: "uid_owner_exact", user_id: "uid_owner_exact", email: "owner@local.test" });
    const ownerConfigRes = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      "/api/admin/config-summary",
      undefined,
      { authorization: `Bearer ${ownerToken}` }
    );
    assert.strictEqual(ownerConfigRes.status, 200);
    assert.strictEqual(ownerConfigRes.body.success, true);

    // Production bypass guard throws on ALLOW_DEV_AUTH_BYPASS, ENABLE_PREVIEW_AUTH, VITE_ENABLE_DEV_PREVIEW_AUTH
    assert.throws(() => assertNoDevAuthBypassInProduction({ NODE_ENV: "production", ALLOW_DEV_AUTH_BYPASS: "true" }));
    assert.throws(() => assertNoDevAuthBypassInProduction({ VERCEL_ENV: "production", ENABLE_PREVIEW_AUTH: "true" }));
    assert.throws(() => assertNoDevAuthBypassInProduction({ VERCEL_ENV: "production", VITE_ENABLE_DEV_PREVIEW_AUTH: "true" }));

    // validateServerConfig treats VERCEL_ENV=production strictly and rejects bypass flags
    const prodValidation = validateServerConfig({
      VERCEL_ENV: "production",
      NODE_ENV: "development",
      APP_URL: "https://sitescout.example.com",
      ALLOW_DEV_AUTH_BYPASS: "true"
    });
    assert.strictEqual(prodValidation.config.env, "production");
    assert.strictEqual(prodValidation.isValid, false);
    assert.ok(prodValidation.errors.some((e) => e.toLowerCase().includes("bypass")));
  });

  it("13-16: Hardens Outreach & Billing Webhooks (fail-closed 503, HMAC rawBody verification, 300s replay rejection, idempotency, sandbox tamper check)", async () => {
    const { invokeExpressApp } = await import("../../server");

    // Both webhooks fail closed with 503 when secrets are not configured
    const outreachUnconf = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/webhooks/outreach/resend",
      { providerMessageId: "msg_1", eventType: "delivered" }
    );
    assert.strictEqual(outreachUnconf.status, 503);

    const billingUnconf = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/subscriptions/billing-webhook",
      { eventId: "evt_1", eventType: "payment.succeeded", businessId: "biz_1" }
    );
    assert.strictEqual(billingUnconf.status, 503);

    // Configure outreach webhook secret and test HMAC + replay + idempotency
    const outreachSecret = "whsec_outreach_super_secret_key_20a0r";
    process.env.OUTREACH_WEBHOOK_SECRET = outreachSecret;

    const outreachPayloadStr = JSON.stringify({
      providerMessageId: "msg_hmac_01",
      eventType: "delivered",
      status: "DELIVERED"
    });
    const badOutreach = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/webhooks/outreach/resend",
      outreachPayloadStr,
      { "x-webhook-signature": "sha256=deadbeef" }
    );
    assert.strictEqual(badOutreach.status, 401);

    // Reject Bearer fallback (legacy naive secret header no longer accepted)
    const bearerOutreach = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/webhooks/outreach/resend",
      outreachPayloadStr,
      { authorization: `Bearer ${outreachSecret}` }
    );
    assert.strictEqual(bearerOutreach.status, 401);

    // Stale timestamp (>300s) rejected
    const staleTs = Math.floor(Date.now() / 1000) - 600;
    const staleSig = crypto.createHmac("sha256", outreachSecret).update(`${staleTs}.${outreachPayloadStr}`).digest("hex");
    const staleOutreach = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/webhooks/outreach/resend",
      outreachPayloadStr,
      { "x-webhook-signature": `t=${staleTs},v1=${staleSig}` }
    );
    assert.strictEqual(staleOutreach.status, 401);

    // Valid timestamped HMAC succeeds & second delivery hits idempotency cache
    const freshTs = Math.floor(Date.now() / 1000);
    const freshSig = crypto.createHmac("sha256", outreachSecret).update(`${freshTs}.${outreachPayloadStr}`).digest("hex");
    const okOutreach = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/webhooks/outreach/resend",
      outreachPayloadStr,
      { "x-webhook-signature": `t=${freshTs},v1=${freshSig}` }
    );
    assert.strictEqual(okOutreach.status, 200);
    assert.strictEqual(okOutreach.body.processed, true);

    const replayOutreach = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/webhooks/outreach/resend",
      outreachPayloadStr,
      { "x-webhook-signature": `t=${freshTs},v1=${freshSig}` }
    );
    assert.strictEqual(replayOutreach.status, 200);
    assert.strictEqual(replayOutreach.body.duplicate, true);
    assert.strictEqual(replayOutreach.body.eventStatus, "IDEMPOTENT_RETRY");

    // Billing webhook: rejects missing/wrong/tampered/stale signatures
    const billingSecret = "whsec_billing_secret_20a0r";
    process.env.PAYMENT_WEBHOOK_SECRET = billingSecret;
    const rawBillingBody = '{\n  "eventId": "evt_raw_1",\n  "eventType": "invoice.paid",\n  "businessId": "biz_missing"\n}';
    const billingSig = crypto.createHmac("sha256", billingSecret).update(`${freshTs}.${rawBillingBody}`).digest("hex");

    // Tampered body invalidates signature
    const tamperedBilling = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/subscriptions/billing-webhook",
      rawBillingBody.replace("evt_raw_1", "evt_hacked"),
      { "stripe-signature": `t=${freshTs},v1=${billingSig}` }
    );
    assert.strictEqual(tamperedBilling.status, 401);

    // Valid exact rawBody passes signature verification (reaches business lookup -> 404 or Firestore fail-closed 500, never 401/503)
    const validRawBilling = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/subscriptions/billing-webhook",
      rawBillingBody,
      { "stripe-signature": `t=${freshTs},v1=${billingSig}` }
    );
    assert.ok([404, 500].includes(validRawBilling.status), `Expected 404 or 500 after signature verified, got ${validRawBilling.status}`);

    // verifyWebhookSecretOrSignature unit check fails closed when secret is undefined
    assert.strictEqual(verifyWebhookSecretOrSignature({}, {}, undefined).verified, false);

    // stripeSandboxBilling checks: no hardcoded webhook secret fallback, tamperProofToken verified
    const sandboxCfg = getStripeSandboxConfig({});
    assert.strictEqual(sandboxCfg.testWebhookSecret, undefined);
    const stalePaymentSig = verifyPaymentWebhookSignature(
      { "stripe-signature": `t=${staleTs},v1=${staleSig}` },
      {},
      outreachSecret
    );
    assert.strictEqual(stalePaymentSig.verified, false);

    const bizObj = { id: "biz_sbox", name: "Sandbox Biz", currency: "SZL" } as unknown as Business;
    const sboxSession = createSandboxCheckoutSession(bizObj, "plan_pro", "MONTHLY").session!;
    const forgedSession = { ...sboxSession, tamperProofToken: "forged_token_abc" };
    const tamperVerify = verifySandboxPayment(forgedSession, {
      transactionRef: "pi_1",
      submittedAmount: sboxSession.amount,
      submittedCurrency: sboxSession.currency,
      paymentStatus: "succeeded"
    });
    assert.strictEqual(tamperVerify.verified, false);
    assert.strictEqual(tamperVerify.status, "tampered");

    // Production refuses test RSA keys (401 fail-closed) AND server.ts explicitly gates sandbox checkout in production
    process.env.VERCEL_ENV = "production";
    const ownerTok = makeJwt({ sub: "owner_1", user_id: "owner_1", superAdmin: true });
    const prodSboxBlocked = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/subscriptions/sandbox-checkout",
      { businessId: "biz_1", planId: "plan_pro" },
      { authorization: `Bearer ${ownerTok}` }
    );
    assert.strictEqual(prodSboxBlocked.status, 401);
    const serverSrcForSandbox = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf8");
    assert.ok(serverSrcForSandbox.includes('ENABLE_SANDBOX_BILLING !== "true"'));
  });

  it("17-18: Tightens CORS (no VERCEL bypass, no wildcard/x-forwarded-host/vercel.app blanket trust) and wires CSRF", async () => {
    const prodCors = { allowedOrigins: ["https://app.sitescout.co.sz"], isDevOrTest: false };

    assert.strictEqual(isOriginAllowed("https://app.sitescout.co.sz", prodCors), true);
    assert.strictEqual(isOriginAllowed("https://attacker-preview.vercel.app", prodCors), false);
    assert.strictEqual(isOriginAllowed("https://evil.com", prodCors), false);
    assert.strictEqual(isOriginAllowed("https://evil.com", { allowedOrigins: ["*"], isDevOrTest: false }), false);

    // Middleware blocks untrusted cross-origin POST and OPTIONS with 403
    const { invokeExpressApp } = await import("../../server");
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "production";
    process.env.ALLOWED_ORIGINS = "https://app.sitescout.co.sz";

    const untrustedOptions = await invokeAppRoute(
      invokeExpressApp,
      "OPTIONS",
      "/api/search",
      undefined,
      { origin: "https://rogue-app.vercel.app" }
    );
    assert.strictEqual(untrustedOptions.status, 403);

    const spoofedFwdHost = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/auth/session",
      { idToken: "abc" },
      { origin: "https://rogue-app.vercel.app", "x-forwarded-host": "rogue-app.vercel.app" }
    );
    assert.strictEqual(spoofedFwdHost.status, 403);

    // Cookie-authenticated mutation missing Origin & Referer without Bearer auth blocked by CSRF middleware (403)
    const cookieNoOrigin = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/auth/session",
      { idToken: "abc" },
      { cookie: "session=abc123" }
    );
    assert.strictEqual(cookieNoOrigin.status, 403);
    assert.strictEqual(cookieNoOrigin.body.code, "CSRF_FAILED");

    // In production mode, test public keys are refused (401), while trusted origin passes CORS & CSRF checks (never 403)
    const prodTrustedOriginPost = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/auth/session",
      { idToken: makeJwt() },
      { origin: "https://app.sitescout.co.sz", cookie: "session=abc123" }
    );
    assert.strictEqual(prodTrustedOriginPost.status, 401);
    assert.strictEqual(prodTrustedOriginPost.headers["access-control-allow-origin"], "https://app.sitescout.co.sz");
    assert.strictEqual(prodTrustedOriginPost.headers["access-control-allow-credentials"], "true");

    // In test mode with explicit ALLOWED_ORIGINS, trusted origin returns 200 with CORS headers
    delete process.env.VERCEL_ENV;
    const trustedOriginPost = await invokeAppRoute(
      invokeExpressApp,
      "POST",
      "/api/auth/session",
      { idToken: makeJwt() },
      { origin: "https://app.sitescout.co.sz", cookie: "session=abc123" }
    );
    assert.strictEqual(trustedOriginPost.status, 200);
    assert.strictEqual(trustedOriginPost.headers["access-control-allow-origin"], "https://app.sitescout.co.sz");
    assert.strictEqual(trustedOriginPost.headers["access-control-allow-credentials"], "true");

    // validateCsrfProtection unit checks
    assert.strictEqual(
      validateCsrfProtection({ method: "POST", headers: { cookie: "sid=1" } }, ["https://app.sitescout.co.sz"]).allowed,
      false
    );
    assert.strictEqual(
      validateCsrfProtection(
        { method: "POST", headers: { cookie: "sid=1", authorization: "Bearer valid.jwt.token" } },
        ["https://app.sitescout.co.sz"]
      ).allowed,
      true
    );
    // configureCorsAndCsrf backward compatibility with static config
    const staticMw = configureCorsAndCsrf(prodCors);
    assert.strictEqual(typeof staticMw, "function");
  });

  it("19: Keeps intentionally public health, plans, invitation validation, and public preview routes working", async () => {
    const { invokeExpressApp } = await import("../../server");

    for (const healthRoute of ["/api/health", "/api/health/live", "/api/health/ready", "/api/health/perf"]) {
      const res = await invokeAppRoute(invokeExpressApp, "GET", healthRoute);
      assert.strictEqual(res.status, 200, `${healthRoute} must remain publicly accessible`);
    }

    const plansRes = await invokeAppRoute(invokeExpressApp, "GET", "/api/subscriptions/plans");
    assert.strictEqual(plansRes.status, 200);
    assert.ok(plansRes.body?.plans);

    // Public beta invitation validation works without auth AND minimizes contact PII exposure
    const adminActor = { uid: "admin_1", displayName: "Owner", role: "SUPER_ADMIN" as const };
    const cohort = ensureDefaultCohort(adminActor);
    const prep = prepareBetaInvitation(
      {
        cohortId: cohort.id,
        participantType: "SMALL_BUSINESS",
        organizationName: "Mbabane Printers",
        contactName: "Private Contact Name",
        contactEmail: "private.person@mbabaneprinters.sz"
      },
      adminActor
    );
    assert.strictEqual(prep.success, true);
    approveBetaInvitation(prep.invitation!.id, adminActor);
    dispatchBetaInvitation(prep.invitation!.id, adminActor, { confirmDelivery: true, provider: "manual" });

    const validateRes = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      `/api/beta/invitations/validate/${prep.invitation!.invitationCode}`
    );
    assert.strictEqual(validateRes.status, 200);
    assert.strictEqual(validateRes.body.valid, true);
    assert.strictEqual(validateRes.body.invitation.organizationName, "Mbabane Printers");
    assert.strictEqual(validateRes.body.invitation.contactEmail, undefined);
    assert.strictEqual(validateRes.body.invitation.contactName, undefined);

    // Public preview endpoint (no Authorization header) runs without 401 auth barrier
    const pubPreview = await invokeAppRoute(invokeExpressApp, "GET", "/api/preview/nonexistent_token_xyz");
    assert.strictEqual(pubPreview.status, 404);

    // Guest beta feedback can be read only for self
    const token = makeJwt({ sub: "tester_77", user_id: "tester_77" });
    submitBetaFeedback({
      betaUserId: "tester_77",
      featureModule: "business_discovery",
      category: "USABILITY",
      description: "Clean search table layout"
    });
    const selfFeedback = await invokeAppRoute(
      invokeExpressApp,
      "GET",
      "/api/beta/feedback",
      undefined,
      { authorization: `Bearer ${token}` }
    );
    assert.strictEqual(selfFeedback.status, 200);
    assert.strictEqual(selfFeedback.body.feedback.length, 1);
  });

  it("20: Redacts tokens/secrets in errors & logs and confirms zero hardcoded admin/bypass checks in runtime code", async () => {
    const rawErr: any = new Error("Failed at /app/applet/server.ts with Bearer eyJhbGciOiJSUzI1NiJ9.payload.sig and whsec_secret12345");
    rawErr.status = 401;
    const sanitized = sanitizeApiError(rawErr);
    assert.ok(!sanitized.error.includes("/app/applet/server.ts"));
    assert.ok(!sanitized.error.includes("eyJhbGciOiJSUzI1NiJ9"));
    assert.ok(!sanitized.error.includes("whsec_secret12345"));

    assert.strictEqual(safeLogAuthTokenSummary("eyJhbGciOiJSUzI1NiJ9.abcdefgh.ijklmnop").includes("abcdefgh"), false);
    assert.deepStrictEqual(await getAuthHeader(), {});

    const filesToAudit = [
      "server.ts",
      "server/apiSecurity.ts",
      "server/authSecurity.ts",
      "src/lib/AuthContext.tsx",
      "src/lib/firebase.ts",
      "src/lib/appConfig.ts",
      "firestore.rules"
    ];

    for (const relPath of filesToAudit) {
      const content = fs.readFileSync(path.join(process.cwd(), relPath), "utf-8");
      assert.ok(
        !content.includes("siphom.yati@gmail.com"),
        `${relPath} must not contain hardcoded personal admin email for authorization`
      );
    }

    const serverSrc = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf-8");
    assert.ok(!serverSrc.includes("whsec_test_secret"), "server.ts must not fall back to hardcoded webhook secret");
    assert.ok(!serverSrc.includes("sitescout_webhook_secret_key"), "server.ts must not fall back to hardcoded outreach webhook secret");
    assert.ok(!serverSrc.includes('req.headers["x-user-id"]'), "server.ts must not read x-user-id for authorization");
    assert.ok(!serverSrc.includes('req.headers["x-user-role"]'), "server.ts must not read x-user-role for authorization");

    const apiSecSrc = fs.readFileSync(path.join(process.cwd(), "server/apiSecurity.ts"), "utf-8");
    assert.ok(!apiSecSrc.includes('endsWith(".vercel.app")'), "apiSecurity.ts must not trust arbitrary .vercel.app origins");
    assert.ok(!apiSecSrc.includes('includes("vercel")'), "apiSecurity.ts must not trust arbitrary vercel origins");
    assert.ok(!apiSecSrc.includes("x-forwarded-host"), "apiSecurity.ts must not trust x-forwarded-host");
  });
});
