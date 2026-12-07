import crypto from "crypto";
import { InternalAdminRole } from "../src/types";
import { normalizeEnvironment } from "../src/lib/appConfig";
import { maskToken } from "../src/lib/security";
import { recordCanonicalAuditEvent } from "../src/lib/canonicalAuditTrail";

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  role: "admin" | "staff" | "customer";
  canonicalRole: InternalAdminRole;
  customerId?: string;
  businessId?: string;
  isOwner?: boolean;
  tokenIssuedAt?: number;
  tokenExpiresAt?: number;
  authProvider?: string;
}

export interface VerifyFirebaseTokenOptions {
  projectId?: string;
  firebaseApiKey?: string;
  nowMs?: number;
  /**
   * Programmatic public key/X.509 cert map for isolated test verification ONLY.
   * Ignored in production and never sourced from request headers or query strings.
   */
  testPublicKeysByKid?: Record<string, string>;
  skipIdentityToolkitCheck?: boolean;
}

export interface VerifyFirebaseTokenResult {
  valid: boolean;
  claims?: Record<string, any>;
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  error?: string;
  errorCode?:
    | "MISSING_TOKEN"
    | "BYPASS_TOKEN_REJECTED"
    | "MALFORMED_TOKEN"
    | "UNSUPPORTED_ALG"
    | "TOKEN_EXPIRED"
    | "INVALID_CLAIMS"
    | "UNKNOWN_KID"
    | "INVALID_SIGNATURE"
    | "USER_DISABLED"
    | "VERIFICATION_UNAVAILABLE";
}

const GOOGLE_SECURETOKEN_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

const FAKE_TOKEN_PREFIXES = ["test_portal_", "sess_", "preview_", "demo_"];
const FAKE_TOKEN_EXACT = new Set(["preview_super_admin", "test_admin", "dev_admin"]);

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let registeredTestPublicKeys: Record<string, string> | null = null;

export function registerTestPublicKeysForTesting(keysByKid: Record<string, string> | null): void {
  if (keysByKid && isProductionRuntime(process.env)) {
    throw new Error("SECURITY VIOLATION: Test signing keys cannot be registered in production.");
  }
  registeredTestPublicKeys = keysByKid ? { ...keysByKid } : null;
}

export function isProductionRuntime(envVars: Record<string, string | undefined> = process.env): boolean {
  const nodeEnv = normalizeEnvironment(envVars.NODE_ENV);
  const vercelEnv = (envVars.VERCEL_ENV || "").trim().toLowerCase();
  return nodeEnv === "production" || vercelEnv === "production";
}

export function isKnownBypassTokenFormat(token: string): boolean {
  if (!token || typeof token !== "string") return false;
  const trimmed = token.trim();
  const lower = trimmed.toLowerCase();
  if (FAKE_TOKEN_EXACT.has(lower)) return true;
  return FAKE_TOKEN_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Fails closed at startup or request verification if any dev/preview auth bypass
 * flag is turned on in a production runtime.
 */
export function assertNoDevAuthBypassInProduction(
  envVars: Record<string, string | undefined> = process.env
): void {
  if (!isProductionRuntime(envVars)) return;
  const bypassFlags = [
    envVars.ALLOW_DEV_AUTH_BYPASS,
    envVars.ENABLE_PREVIEW_AUTH,
    envVars.VITE_ENABLE_DEV_PREVIEW_AUTH
  ];
  if (bypassFlags.some((val) => (val || "").trim().toLowerCase() === "true")) {
    throw new Error(
      "SECURITY VIOLATION: Development or preview authentication bypass flags are strictly forbidden in production."
    );
  }
}

function decodeBase64UrlJson(segment: string): any {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  const raw = Buffer.from(padded, "base64").toString("utf8");
  return JSON.parse(raw);
}

function decodeBase64UrlBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  return Buffer.from(padded, "base64");
}

function parseCacheControlMaxAge(headerVal: string | null): number {
  if (!headerVal) return 3600;
  const match = headerVal.match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const parsed = parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3600;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleCerts && now < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }

  const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    method: "GET",
    headers: { Accept: "application/json" }
  });
  if (!res.ok) {
    throw new Error(`Failed to load Firebase signing certificates (${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  if (!certs || typeof certs !== "object" || Object.keys(certs).length === 0) {
    throw new Error("Empty Firebase signing certificate response.");
  }
  const maxAgeSec = parseCacheControlMaxAge(res.headers.get("cache-control"));
  cachedGoogleCerts = {
    certs,
    expiresAt: now + maxAgeSec * 1000
  };
  return certs;
}

export function clearGoogleCertCacheForTesting(): void {
  cachedGoogleCerts = null;
}

/**
 * Cryptographically verifies a Firebase ID token (RS256 JWT + claims + issuer + audience).
 * Rejects unsigned tokens, algorithm confusion, expired/future tokens, wrong project tokens,
 * and legacy development/preview/test token prefixes.
 */
export async function verifyFirebaseIdToken(
  idToken: string,
  options: VerifyFirebaseTokenOptions = {}
): Promise<VerifyFirebaseTokenResult> {
  assertNoDevAuthBypassInProduction(process.env);

  if (!idToken || typeof idToken !== "string" || !idToken.trim()) {
    return { valid: false, error: "Authentication required. Missing token.", errorCode: "MISSING_TOKEN" };
  }

  const token = idToken.trim();

  if (isKnownBypassTokenFormat(token)) {
    return {
      valid: false,
      error: "Unauthorized: Development, preview, and test session tokens are not accepted.",
      errorCode: "BYPASS_TOKEN_REJECTED"
    };
  }

  const segments = token.split(".");
  if (segments.length !== 3 || segments.some((s) => !s || !/^[A-Za-z0-9_-]+$/.test(s))) {
    return {
      valid: false,
      error: "Unauthorized: Malformed authentication token.",
      errorCode: "MALFORMED_TOKEN"
    };
  }

  const [headerB64, payloadB64, signatureB64] = segments;

  let header: any;
  let claims: any;
  try {
    header = decodeBase64UrlJson(headerB64);
    claims = decodeBase64UrlJson(payloadB64);
  } catch {
    return {
      valid: false,
      error: "Unauthorized: Unreadable authentication token payload.",
      errorCode: "MALFORMED_TOKEN"
    };
  }

  if (!header || typeof header !== "object" || header.alg !== "RS256") {
    return {
      valid: false,
      error: "Unauthorized: Unsupported token signing algorithm.",
      errorCode: "UNSUPPORTED_ALG"
    };
  }

  const kid = typeof header.kid === "string" ? header.kid.trim() : "";
  if (!kid) {
    return {
      valid: false,
      error: "Unauthorized: Missing key identifier in token header.",
      errorCode: "MALFORMED_TOKEN"
    };
  }

  if (!claims || typeof claims !== "object") {
    return {
      valid: false,
      error: "Unauthorized: Missing token claims.",
      errorCode: "MALFORMED_TOKEN"
    };
  }

  const projectId = (options.projectId || process.env.VITE_FIREBASE_PROJECT_ID || "sitescout-ai-ec355").trim();
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const maxClockSkewSec = 300;

  // Validate numeric temporal claims
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= nowSec) {
    return {
      valid: false,
      error: "Unauthorized: Authentication token has expired.",
      errorCode: "TOKEN_EXPIRED"
    };
  }

  if (typeof claims.iat !== "number" || !Number.isFinite(claims.iat) || claims.iat > nowSec + maxClockSkewSec) {
    return {
      valid: false,
      error: "Unauthorized: Invalid token issued-at timestamp.",
      errorCode: "INVALID_CLAIMS"
    };
  }

  if (
    claims.auth_time !== undefined &&
    (typeof claims.auth_time !== "number" || !Number.isFinite(claims.auth_time) || claims.auth_time > nowSec + maxClockSkewSec)
  ) {
    return {
      valid: false,
      error: "Unauthorized: Invalid authentication time claim.",
      errorCode: "INVALID_CLAIMS"
    };
  }

  // Validate audience, issuer, subject
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (claims.aud !== projectId || claims.iss !== expectedIssuer) {
    return {
      valid: false,
      error: "Unauthorized: Token audience or issuer mismatch.",
      errorCode: "INVALID_CLAIMS"
    };
  }

  const sub = typeof claims.sub === "string" ? claims.sub.trim() : "";
  if (!sub || sub.length > 128) {
    return {
      valid: false,
      error: "Unauthorized: Invalid token subject.",
      errorCode: "INVALID_CLAIMS"
    };
  }

  if (claims.user_id !== undefined && claims.user_id !== sub) {
    return {
      valid: false,
      error: "Unauthorized: Token user_id mismatch.",
      errorCode: "INVALID_CLAIMS"
    };
  }

  // Resolve public key (only allow injected test keys outside production during tests)
  const testKeyMap = options.testPublicKeysByKid || registeredTestPublicKeys;
  const allowInjectedTestKeys =
    !isProductionRuntime(process.env) &&
    normalizeEnvironment(process.env.NODE_ENV) === "testing" &&
    !!testKeyMap;

  let certOrKey: string | undefined;
  if (allowInjectedTestKeys) {
    certOrKey = testKeyMap?.[kid];
    if (!certOrKey) {
      return {
        valid: false,
        error: "Unauthorized: Unknown signing key identifier.",
        errorCode: "UNKNOWN_KID"
      };
    }
  } else {
    try {
      let certs = await fetchGooglePublicCerts(false);
      certOrKey = certs[kid];
      if (!certOrKey) {
        certs = await fetchGooglePublicCerts(true);
        certOrKey = certs[kid];
      }
      if (!certOrKey) {
        return {
          valid: false,
          error: "Unauthorized: Unknown signing key identifier.",
          errorCode: "UNKNOWN_KID"
        };
      }
    } catch {
      return {
        valid: false,
        error: "Authentication verification service unavailable.",
        errorCode: "VERIFICATION_UNAVAILABLE"
      };
    }
  }

  // Verify RS256 cryptographic signature
  try {
    const signingInput = `${headerB64}.${payloadB64}`;
    const signatureBuf = decodeBase64UrlBuffer(signatureB64);
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(signingInput);
    verifier.end();
    const isSigValid = verifier.verify(certOrKey, signatureBuf);
    if (!isSigValid) {
      return {
        valid: false,
        error: "Unauthorized: Invalid token signature.",
        errorCode: "INVALID_SIGNATURE"
      };
    }
  } catch {
    return {
      valid: false,
      error: "Unauthorized: Signature verification failed.",
      errorCode: "INVALID_SIGNATURE"
    };
  }

  // Optional Identity Toolkit active-account check (never trusts unverified tokens, only used post-crypto verify)
  if (!allowInjectedTestKeys && !options.skipIdentityToolkitCheck && options.firebaseApiKey) {
    try {
      const lookupRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(options.firebaseApiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken: token })
        }
      );
      if (!lookupRes.ok) {
        const errBody: any = await lookupRes.json().catch(() => ({}));
        const msg = errBody?.error?.message || "";
        if (
          lookupRes.status === 400 &&
          (msg.includes("INVALID_ID_TOKEN") ||
            msg.includes("USER_DISABLED") ||
            msg.includes("TOKEN_EXPIRED") ||
            msg.includes("USER_NOT_FOUND"))
        ) {
          return {
            valid: false,
            error: "Unauthorized: Account is disabled or token was revoked.",
            errorCode: "USER_DISABLED"
          };
        }
      } else {
        const data: any = await lookupRes.json().catch(() => ({}));
        const account = data?.users?.[0];
        if (account?.disabled) {
          return {
            valid: false,
            error: "Unauthorized: User account is disabled.",
            errorCode: "USER_DISABLED"
          };
        }
      }
    } catch {
      // Cryptographic signature and claims already passed; transient network failure to Identity Toolkit does not forge identity
    }
  }

  return {
    valid: true,
    claims,
    uid: sub,
    email: typeof claims.email === "string" ? claims.email.trim().toLowerCase() : undefined,
    emailVerified: claims.email_verified === true,
    name: typeof claims.name === "string" ? claims.name.trim() : undefined
  };
}

/**
 * Resolves verified server-side role and owner flags without trusting client headers or hardcoded email literals.
 */
export function resolveServerUserRole(
  claims: Record<string, any>,
  options: {
    ownerUid?: string;
    ownerEmail?: string;
    dbUserRole?: string | null;
  } = {}
): {
  role: "admin" | "staff" | "customer";
  canonicalRole: InternalAdminRole;
  isAdmin: boolean;
  isOwner: boolean;
} {
  const uid = typeof claims.sub === "string" ? claims.sub.trim() : "";
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  const emailVerified = claims.email_verified === true;

  const configuredOwnerUid = (options.ownerUid ?? process.env.OWNER_UID ?? "").trim();
  const configuredOwnerEmail = (options.ownerEmail ?? process.env.OWNER_EMAIL ?? "").trim().toLowerCase();

  const matchesOwnerUid = !!(configuredOwnerUid && uid && uid === configuredOwnerUid);
  const matchesOwnerEmail = !!(configuredOwnerEmail && email && emailVerified && email === configuredOwnerEmail);
  const isOwner = matchesOwnerUid || matchesOwnerEmail;

  if (isOwner || claims.superAdmin === true || claims.admin === true) {
    return {
      role: "admin",
      canonicalRole: claims.superAdmin === true || isOwner ? "SUPER_ADMIN" : "ADMIN",
      isAdmin: true,
      isOwner
    };
  }

  const rawClaimRole = typeof claims.role === "string" ? claims.role.trim().toUpperCase() : "";
  const rawDbRole = typeof options.dbUserRole === "string" ? options.dbUserRole.trim().toUpperCase() : "";
  const effectiveRaw = rawClaimRole || rawDbRole;

  switch (effectiveRaw) {
    case "SUPER_ADMIN":
      return { role: "admin", canonicalRole: "SUPER_ADMIN", isAdmin: true, isOwner: false };
    case "ADMIN":
      return { role: "admin", canonicalRole: "ADMIN", isAdmin: true, isOwner: false };
    case "MANAGER":
      return { role: "staff", canonicalRole: "MANAGER", isAdmin: true, isOwner: false };
    case "STAFF":
      return { role: "staff", canonicalRole: "STAFF", isAdmin: false, isOwner: false };
    case "SALES":
      return { role: "staff", canonicalRole: "SALES", isAdmin: false, isOwner: false };
    case "SUPPORT":
      return { role: "staff", canonicalRole: "SUPPORT", isAdmin: false, isOwner: false };
    default:
      return { role: "customer", canonicalRole: "CUSTOMER", isAdmin: false, isOwner: false };
  }
}

export function isAdminUser(user?: AuthenticatedUser | { role?: string; canonicalRole?: string; isOwner?: boolean } | null): boolean {
  if (!user) return false;
  if ((user as AuthenticatedUser).isOwner === true) return true;
  const r = (user.role || "").toLowerCase();
  const c = (user.canonicalRole || "").toUpperCase();
  return r === "admin" || r === "super_admin" || c === "SUPER_ADMIN" || c === "ADMIN" || c === "MANAGER";
}

export function detectSpoofedIdentityHeaders(req: {
  headers?: Record<string, any>;
  body?: any;
}): string[] {
  const suspicious: string[] = [];
  const headers = req.headers || {};
  const spoofHeaders = ["x-user-id", "x-user-role", "x-user-email", "x-customer-id", "x-user-name"];
  for (const h of spoofHeaders) {
    if (headers[h] !== undefined && headers[h] !== "") {
      suspicious.push(h);
    }
  }
  if (req.body && typeof req.body === "object" && req.body.requestingUserId !== undefined) {
    suspicious.push("body.requestingUserId");
  }
  return suspicious;
}

export async function emitSecurityAuditEvent(params: {
  eventType: string;
  outcome: "SUCCESS" | "DENIED" | "FAILED";
  actorId?: string;
  actorRole?: string;
  email?: string;
  targetEntityType?: string;
  targetEntityId?: string;
  action: string;
  reason?: string;
  ipAddress?: string;
  userAgent?: string;
  metadata?: Record<string, any>;
}): Promise<void> {
  try {
    await recordCanonicalAuditEvent({
      eventType: params.eventType,
      category: "SECURITY_EVENT",
      outcome: params.outcome,
      actor: {
        actorId: params.actorId || "anonymous",
        actorType: params.actorId ? "HUMAN" : "SYSTEM",
        role: params.actorRole || "ANONYMOUS",
        email: params.email,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent
      },
      targetEntity: {
        entityType: params.targetEntityType || "api_endpoint",
        entityId: params.targetEntityId || "server"
      },
      action: params.action,
      reason: params.reason,
      metadata: params.metadata
    });
  } catch {
    // Non-fatal audit emission
  }
}

export function safeLogAuthTokenSummary(token?: string): string {
  return maskToken(token);
}

/**
 * Isolated test helper to sign RS256 Firebase-format ID tokens for integration tests
 * WITHOUT introducing any token prefix bypasses into authentication middleware.
 */
export function signTestFirebaseJwt(
  payload: Record<string, any>,
  privateKeyPem: string,
  kid = "test-kid-1"
): string {
  const encode = (obj: any) =>
    Buffer.from(JSON.stringify(obj))
      .toString("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  const headerB64 = encode({ alg: "RS256", typ: "JWT", kid });
  const payloadB64 = encode(payload);
  const signingInput = `${headerB64}.${payloadB64}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const sigB64 = signer
    .sign(privateKeyPem)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${signingInput}.${sigB64}`;
}
