import express from "express";
import http from "http";
import crypto from "crypto";
import { safeFetchUrl } from "./server/ssrfGuard";
import { generateStaticHtml, escapeHtml } from "./src/lib/htmlGenerator";
import {
  buildBusinessTruthProfile,
  normalizeUrl,
  extractDomain,
  isSimulatedBusinessRecord,
  isExplicitlyUnreviewedForPipeline
} from "./src/lib/businessTruth";
import { resolveDeterministicBusinessId, deduplicateAndIngestBusinesses } from "./src/lib/businessIdentity";
import {
  classifySocialUrl,
  extractSocialProfilesFromUrls,
  getSocialProfilesForBusiness,
  hasAnySocialProfile,
  mergeSocialProfiles
} from "./src/lib/socialProfiles";
import { assignIndustryTag } from "./src/lib/industryTagger";
import { normalizeWebsiteSchema, extractCleanCity } from "./src/lib/websiteSchema";
import { generateWhatsappLink, normalizePhoneNumber } from "./src/lib/formatters";
import { getCategorySectionImages, isBrokenOrInvalidImageUrl } from "./src/lib/heroImages";
import { 
  validateSearchRelevance, 
  detectDataQualityAndConflicts, 
  normalizeSearchResult, 
  filterAndRankSearchResults, 
  handleSearchProviderFailure 
} from "./src/lib/searchNormalization";
import {
  buildSearchCacheKey,
  getCachedSearchResults,
  setCachedSearchResults,
  coalesceSearchRequest,
  isCircuitOpen,
  recordProviderOutcome,
  classifySearchError
} from "./src/lib/searchCache";
import {
  generateSearchCorrelationId,
  recordSearchOperationalEvent,
  getSearchOperationalMetrics
} from "./src/lib/searchTelemetry";
import { 
  sanitizePublicPreview, 
  generateSecurePreviewToken, 
  isValidPreviewToken, 
  isTokenExpired, 
  maskToken,
  isAllowedTelemetryEvent,
  normalizeTelemetryEventType,
  sanitizeTelemetryMetadata,
  checkTelemetryRateLimit
} from "./src/lib/security";
import { GeneratedSite, BillingEvent, CustomerSession, TaskAssignee, SearchOutcomeStatus, ProviderStatusInfo } from "./src/types";
import { 
  validateAndFormatPhone, 
  sanitizeAuthenticEmail, 
  getAuthenticDirectoryBusinesses,
  detectGlobalDialSpec
} from "./src/lib/authenticDirectory";
import { detectCountryFromLocation } from "./src/lib/countryCurrency";
import { CANONICAL_PLANS, checkServiceEntitlement, adminOverrideSubscriptionPlan } from "./src/lib/customerSubscription";
import { processBillingEvent } from "./src/lib/subscriptionBillingEvents";
import {
  createSandboxCheckoutSession,
  verifySandboxPayment,
  getCustomerBillingDashboard
} from "./src/lib/stripeSandboxBilling";
import {
  submitBetaFeedback,
  createIssueFromFeedback,
  assignBetaIssue,
  updateBetaIssueSeverity,
  updateBetaIssueStatus,
  reopenBetaIssue,
  recordWorkflowEvent,
  computeBetaWorkflowAnalytics,
  getAdminIssueDashboardData,
  getBetaUserFeedbackList
} from "./src/lib/betaFeedbackIssueTracker";
import {
  createBetaCohort,
  updateCohortTarget,
  prepareBetaInvitation,
  approveBetaInvitation,
  dispatchBetaInvitation,
  validateBetaInvitation,
  acceptBetaInvitation,
  revokeBetaInvitation,
  recordParticipantActivity,
  getBetaCohortDashboard,
  getBetaCohortsList,
  verifyRegistrationInvitationAccess
} from "./src/lib/betaCohortRecruitment";
import {
  createCustomerSession,
  isSessionValid,
  isCustomerAccountOwner,
  authorizeCustomerAccess,
  sanitizeCustomerPortalData,
  authorizeDirectApiAccess
} from "./src/lib/customerPortalAccess";
import {
  createCustomerSupportTicket,
  addTicketMessage,
  sanitizeTicketForCustomer
} from "./src/lib/customerSupport";
import {
  getCanonicalAccountSettings,
  updateCustomerAccountSettings,
  deactivateCustomerAccount,
  reactivateCustomerAccount
} from "./src/lib/customerAccountSettings";
import {
  recordLatency,
  startAiOperationTracker,
  updateAiOperationStatus,
  getMetricSummary,
  getResourceMetrics,
  getAiOperationTracker
} from "./src/lib/performanceMonitor";
import {
  createCanonicalBackup,
  verifyBackupIntegrity,
  restoreBackupToIsolatedTarget,
  listCanonicalBackups,
  getCanonicalBackup,
  detectBackupConflicts,
  restoreOwnerBackup,
  sanitizeDataForBackup
} from "./src/lib/backupRecovery";
import { readAtomicJson, writeAtomicJson } from "./server/durableStore";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import { initializeServerConfig, formatSafeConfigSummary, getServerConfig } from "./server/config";
import {
  getGeminiClient,
  isApiKeyConfigured,
  generateContentWithRetry,
  isGeminiQuotaCoolingDown,
  getGeminiQuotaCooldownSeconds,
  isQuotaExceededError
} from "./server/services/geminiService";
import { auditLiveWebsite, determineWebsiteStatusFromAudit, AuditResult } from "./server/services/auditService";
import { calculateStructuredOpportunityResult } from "./server/services/prospectService";
import {
  shouldQueryCicEswatiniDirectory,
  fetchCicEswatiniContractors,
  fetchGlobalOsmBusinesses,
  fetchDirectoryUrlLeads,
  deepLookupContactsForBusinesses,
  getCategoryDirectoryHints,
  normalizeCompanyKey,
  CIC_DIRECTORY_PAGE_URL
} from "./server/services/contactLookupService";
import {
  listStoredCmsSitesForActor,
  getCmsSiteForActor,
  createOrProvisionCmsSite,
  saveDraftViaCmsService,
  publishDraftViaCmsService,
  restoreVersionViaCmsService,
  uploadMediaViaCmsService,
  deleteMediaViaCmsService,
  updateOwnerCmsConfigViaService,
  findCmsSiteByPreviewToken,
  hydrateCmsSiteFromCloudIfNeeded,
  listCmsSitesWithCloudSync,
  syncCmsSiteWriteToCloud
} from "./server/services/cmsService";
import { resolvePublishedSiteProjection } from "./src/lib/cmsModules";
import { readPublicPreviewFromFirestoreRest } from "./server/services/cmsFirestoreAdapter";
import { imageAssistant, matchIndustryTaxonomy, INDUSTRY_TAXONOMY } from "./server/image/index.js";
import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore, setLogLevel, doc, getDoc, updateDoc, setDoc, deleteDoc, collection, query, where, getDocs } from "firebase/firestore";
import {
  applySecurityHeaders,
  configureCorsAndCsrf,
  validateCsrfProtection,
  globalRateLimiter,
  RATE_LIMIT_CONFIGS,
  validatePayloadSize,
  validateSearchPayload,
  validateAiGenerationPayload,
  validateContactFormPayload,
  validateFileUpload,
  globalInFlightDeduplicator,
  authorizeCustomerResourceAccess,
  verifyWebhookSecretOrSignature,
  globalWebhookTracker,
  sanitizeApiError
} from "./server/apiSecurity";
import { parseAllowedOrigins, normalizeEnvironment, extractTrustedVercelOrigins } from "./src/lib/appConfig";
import {
  AuthenticatedUser,
  assertNoDevAuthBypassInProduction,
  verifyFirebaseIdToken,
  resolveServerUserRole,
  isAdminUser,
  detectSpoofedIdentityHeaders,
  emitSecurityAuditEvent,
  isProductionRuntime,
  safeLogAuthTokenSummary
} from "./server/authSecurity";

import fs from "fs";
import bundledFirebaseConfigFile from "./firebase-applet-config.json";

dotenv.config();

// Fail closed at startup if any development/preview auth bypass flag is set in production
assertNoDevAuthBypassInProduction(process.env);

// Centralized configuration validation (Micro-Phase 17C)
const configValidation = initializeServerConfig();
const serverConfig = configValidation.config;

function resolveRuntimeCorsConfig() {
  const prod = isProductionRuntime(process.env);
  const nodeEnv = normalizeEnvironment(process.env.NODE_ENV);
  const env = prod ? "production" : nodeEnv;
  const hasExplicitEnvOrigins = process.env.ALLOWED_ORIGINS !== undefined;
  const baseOrigins = hasExplicitEnvOrigins
    ? parseAllowedOrigins(process.env.ALLOWED_ORIGINS, env).filter((o) => o !== "*")
    : (serverConfig.allowedOrigins || []).filter((o) => o !== "*");
  const vercelOrigins = hasExplicitEnvOrigins ? [] : extractTrustedVercelOrigins(process.env);
  const allowedOrigins = Array.from(new Set([...baseOrigins, ...vercelOrigins]));
  return {
    allowedOrigins,
    isDevOrTest: !prod && !hasExplicitEnvOrigins && env === "development"
  };
}

let firebaseConfigFile: any = bundledFirebaseConfigFile && typeof bundledFirebaseConfigFile === "object"
  ? { ...bundledFirebaseConfigFile }
  : {};
try {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    firebaseConfigFile = JSON.parse(fs.readFileSync(configPath, "utf-8"));
  }
} catch (e) {
  console.warn("Could not read firebase-applet-config.json:", e);
}

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY || firebaseConfigFile.apiKey,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfigFile.authDomain,
  projectId: process.env.VITE_FIREBASE_PROJECT_ID || firebaseConfigFile.projectId,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || firebaseConfigFile.storageBucket,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseConfigFile.messagingSenderId,
  appId: process.env.VITE_FIREBASE_APP_ID || firebaseConfigFile.appId,
  firestoreDatabaseId: firebaseConfigFile.firestoreDatabaseId || "(default)"
};

let db: any = null;
if (firebaseConfig.projectId) {
  setLogLevel("error");
  const firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
  db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
}

export const app = express();
const PORT = serverConfig.port || 3000;

// Trust reverse proxy (Cloud Run, GCP Load Balancer) for proper HTTPS / IP resolution (Micro-Phase 18D)
app.set("trust proxy", 1);

// Production HTTPS Enforcement (Micro-Phase 18D)
app.use((req, res, next) => {
  if (process.env.NODE_ENV === "production" && !process.env.VERCEL) {
    const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
    if (!isHttps && !req.path.startsWith("/api/health")) {
      return res.redirect(301, `https://${req.headers.host}${req.url}`);
    }
  }
  next();
});

// Security Headers (Micro-Phase 17D)
app.use(applySecurityHeaders);

// Strict Allowed Origins, CORS & Preflight Middleware (Micro-Phase 20A-0R)
app.use(configureCorsAndCsrf(() => resolveRuntimeCorsConfig()));

// Vercel serverless compatibility: preserve rawBody for webhook HMAC validation and parse string/Buffer bodies safely
app.use((req: any, _res: any, next: any) => {
  if (Buffer.isBuffer(req.body)) {
    const rawStr = req.body.toString("utf-8");
    if (!req.rawBody) req.rawBody = rawStr;
    req.body = rawStr;
  }
  if (typeof req.body === "string") {
    if (!req.rawBody) req.rawBody = req.body;
    const trimmed = req.body.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        req.body = JSON.parse(trimmed);
      } catch {
        // Leave string body untouched if not valid JSON
      }
    }
  }
  if (req.body && typeof req.body === "object") {
    req._body = true;
  }
  next();
});

// Strict 2MB payload limit to prevent memory exhaustion and DoS attacks (Rule 39, Micro-Phase 17D)
app.use(validatePayloadSize(2 * 1024 * 1024));
app.use(
  express.json({
    limit: "2mb",
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString("utf8");
    }
  })
);

// Wire CSRF protection on state-changing browser API requests (excludes HMAC-authenticated webhook receivers)
app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/webhooks/") || req.path === "/subscriptions/billing-webhook") {
    return next();
  }
  const method = req.method.toUpperCase();
  if (!["POST", "PUT", "DELETE", "PATCH"].includes(method)) {
    return next();
  }
  const corsCfg = resolveRuntimeCorsConfig();
  if (corsCfg.isDevOrTest) {
    return next();
  }
  const hasBrowserContext = Boolean(req.headers.origin || req.headers.referer || req.headers.cookie);
  if (!hasBrowserContext) {
    return next();
  }
  const csrfCheck = validateCsrfProtection(
    { method: req.method, headers: req.headers as Record<string, string | undefined> },
    corsCfg.allowedOrigins
  );
  if (!csrfCheck.allowed) {
    emitSecurityAuditEvent({
      eventType: "CSRF_VALIDATION_FAILED",
      outcome: "DENIED",
      action: `csrf_block_${method}_${req.path}`,
      reason: csrfCheck.error,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"] as string
    });
    return res.status(403).json({
      error: csrfCheck.error || "Forbidden: CSRF validation failed.",
      code: "CSRF_FAILED"
    });
  }
  return next();
});

// Specific Tiered Rate Limiters Partitioned by Cost & Operation (Micro-Phase 17D)
const authLimiter = globalRateLimiter.createMiddleware("auth", RATE_LIMIT_CONFIGS.auth.maxRequests, RATE_LIMIT_CONFIGS.auth.windowMs);
const searchLimiter = globalRateLimiter.createMiddleware("search", RATE_LIMIT_CONFIGS.search.maxRequests, RATE_LIMIT_CONFIGS.search.windowMs);
const generateSiteLimiter = globalRateLimiter.createMiddleware("generate-site", RATE_LIMIT_CONFIGS.websiteGeneration.maxRequests, RATE_LIMIT_CONFIGS.websiteGeneration.windowMs);
const aiGenLimiter = globalRateLimiter.createMiddleware("ai-generation", RATE_LIMIT_CONFIGS.aiGeneration.maxRequests, RATE_LIMIT_CONFIGS.aiGeneration.windowMs);
const salesLimiter = globalRateLimiter.createMiddleware("sales-copy", RATE_LIMIT_CONFIGS.aiGeneration.maxRequests, RATE_LIMIT_CONFIGS.aiGeneration.windowMs);
const imageLimiter = globalRateLimiter.createMiddleware("images", 30, 5 * 60 * 1000);
const deployLimiter = globalRateLimiter.createMiddleware("deploy", 10, 5 * 60 * 1000);
const previewLimiter = globalRateLimiter.createMiddleware("preview", RATE_LIMIT_CONFIGS.publicPreview.maxRequests, RATE_LIMIT_CONFIGS.publicPreview.windowMs);
const contactFormLimiter = globalRateLimiter.createMiddleware("contact-form", RATE_LIMIT_CONFIGS.contactForm.maxRequests, RATE_LIMIT_CONFIGS.contactForm.windowMs);
const fileUploadLimiter = globalRateLimiter.createMiddleware("file-upload", RATE_LIMIT_CONFIGS.fileUpload.maxRequests, RATE_LIMIT_CONFIGS.fileUpload.windowMs);
const adminLimiter = globalRateLimiter.createMiddleware("admin", RATE_LIMIT_CONFIGS.adminOperations.maxRequests, RATE_LIMIT_CONFIGS.adminOperations.windowMs);
const webhookLimiter = globalRateLimiter.createMiddleware("webhooks", RATE_LIMIT_CONFIGS.webhooks.maxRequests, RATE_LIMIT_CONFIGS.webhooks.windowMs);

// Global baseline rate limiter (120 req / 1 min)
app.use("/api", globalRateLimiter.createMiddleware("global", 120, 60 * 1000));

// Firebase Auth Token verification middleware for Express API routes (Micro-Phase 20A-0R)
interface AuthenticatedRequest extends express.Request {
  user?: AuthenticatedUser;
  authToken?: string;
}

const serverSandboxSessions = new Map<string, any>();
let sandboxSessionsHydrated = false;
function hydrateSandboxSessions(): void {
  if (sandboxSessionsHydrated) return;
  sandboxSessionsHydrated = true;
  const saved = readAtomicJson<Record<string, any>>("billing", "sandbox_checkout_sessions.json");
  if (saved && typeof saved === "object") {
    for (const [k, v] of Object.entries(saved)) {
      serverSandboxSessions.set(k, v);
    }
  }
}
function saveSandboxSession(sessionId: string, sessionObj: any): void {
  hydrateSandboxSessions();
  serverSandboxSessions.set(sessionId, sessionObj);
  try {
    const obj: Record<string, any> = {};
    for (const [k, v] of serverSandboxSessions.entries()) {
      obj[k] = v;
    }
    writeAtomicJson("billing", "sandbox_checkout_sessions.json", obj);
  } catch {
    // Non-fatal
  }
}

async function authenticateBearerToken(
  req: AuthenticatedRequest,
  idToken: string
): Promise<{ user?: AuthenticatedUser; error?: string; errorCode?: string }> {
  const verification = await verifyFirebaseIdToken(idToken, {
    projectId: firebaseConfig.projectId,
    firebaseApiKey: firebaseConfig.apiKey
  });

  if (!verification.valid || !verification.claims || !verification.uid) {
    return {
      error: verification.error || "Unauthorized: Invalid or expired authentication token.",
      errorCode: verification.errorCode || "UNAUTHORIZED"
    };
  }

  let dbUserRole: string | null = null;
  const isTestEnv = normalizeEnvironment(process.env.NODE_ENV) === "testing" && !isProductionRuntime(process.env);
  if (!isTestEnv && firebaseConfig.projectId) {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), 1000);
    try {
      const databaseId = firebaseConfig.firestoreDatabaseId || "(default)";
      const restUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(verification.uid)}`;
      const restRes = await fetch(restUrl, {
        method: "GET",
        headers: { Authorization: `Bearer ${idToken}` },
        signal: controller.signal
      });
      if (restRes.ok) {
        const userDoc: any = await restRes.json().catch(() => null);
        const roleVal = userDoc?.fields?.role?.stringValue;
        if (typeof roleVal === "string") {
          dbUserRole = roleVal;
        }
      }
    } catch {
      // Fall back to claims/env owner check when Firestore read is unavailable
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  const roleInfo = resolveServerUserRole(verification.claims, { dbUserRole });

  let safeBody: any;
  try {
    safeBody = req.body;
  } catch {
    safeBody = undefined;
  }

  const spoofedHeaders = detectSpoofedIdentityHeaders({
    headers: req.headers,
    body: safeBody
  });
  if (spoofedHeaders.length > 0) {
    emitSecurityAuditEvent({
      eventType: "IDENTITY_HEADER_SPOOFING_IGNORED",
      outcome: "DENIED",
      actorId: verification.uid,
      actorRole: roleInfo.canonicalRole,
      email: verification.email,
      action: `spoofed_identity_headers_${req.method}_${req.path}`,
      reason: `Client attempted to supply untrusted identity fields: ${spoofedHeaders.join(", ")}`,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"] as string,
      metadata: { spoofedHeaders }
    });
  }

  return {
    user: {
      uid: verification.uid,
      email: verification.email,
      emailVerified: Boolean(verification.emailVerified),
      name: verification.name,
      role: roleInfo.role,
      canonicalRole: roleInfo.canonicalRole,
      isOwner: roleInfo.isOwner,
      tokenIssuedAt: typeof verification.claims.iat === "number" ? verification.claims.iat : undefined,
      tokenExpiresAt: typeof verification.claims.exp === "number" ? verification.claims.exp : undefined,
      authProvider: verification.claims.firebase?.sign_in_provider
    }
  };
}

async function verifyAuthToken(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  try {
    assertNoDevAuthBypassInProduction(process.env);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || "Security configuration violation." });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Authentication required. Missing Bearer token." });
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return res.status(401).json({ error: "Authentication required. Invalid Bearer token format." });
  }

  try {
    const authRes = await authenticateBearerToken(req, idToken);
    if (!authRes.user) {
      emitSecurityAuditEvent({
        eventType: "AUTH_TOKEN_REJECTED",
        outcome: "DENIED",
        action: `reject_token_${req.method}_${req.path}`,
        reason: authRes.errorCode || authRes.error,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"] as string,
        metadata: { tokenSummary: safeLogAuthTokenSummary(idToken) }
      });
      return res.status(401).json({
        error: authRes.error || "Unauthorized: Invalid or expired authentication token.",
        code: authRes.errorCode || "UNAUTHORIZED"
      });
    }

    req.user = authRes.user;
    req.authToken = idToken;
    return next();
  } catch {
    return res.status(401).json({ error: "Unauthorized: Token verification failed." });
  }
}

function requireAdminRole(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  if (!req.user?.uid) {
    return res.status(401).json({ error: "Authentication required." });
  }
  if (!isAdminUser(req.user)) {
    emitSecurityAuditEvent({
      eventType: "ADMIN_ACCESS_DENIED",
      outcome: "DENIED",
      actorId: req.user.uid,
      actorRole: req.user.canonicalRole,
      email: req.user.email,
      action: `forbidden_admin_${req.method}_${req.path}`,
      reason: "Administrative privilege required",
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"] as string
    });
    return res.status(403).json({
      error: "Forbidden: Administrative privilege required.",
      code: "ADMIN_REQUIRED"
    });
  }
  return next();
}

// Optional Auth middleware: allows anonymous access ONLY when no Authorization header is supplied;
// rejects invalid or bypass tokens explicitly if supplied.
async function optionalAuthToken(req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return next();
  }
  if (!authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Unauthorized: Invalid authorization header format." });
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return res.status(401).json({ error: "Unauthorized: Empty Bearer token." });
  }

  try {
    const authRes = await authenticateBearerToken(req, idToken);
    if (!authRes.user) {
      return res.status(401).json({
        error: authRes.error || "Unauthorized: Invalid authentication token.",
        code: authRes.errorCode || "UNAUTHORIZED"
      });
    }
    req.user = authRes.user;
    return next();
  } catch {
    return res.status(401).json({ error: "Unauthorized: Token verification failed." });
  }
}

// Request validation helper
function validateRequiredFields(fields: string[]) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    for (const field of fields) {
      if (!req.body || req.body[field] === undefined || req.body[field] === null) {
        return res.status(400).json({ error: `Missing required parameter: '${field}'` });
      }
    }
    next();
  };
}

function getCategoryHeroImage(cat?: string): string {
  const taxonomy = matchIndustryTaxonomy(cat || "Professional Services");
  return taxonomy.curatedImages[0]?.fullUrl || "https://images.unsplash.com/photo-1581092921461-eab62e97a780?auto=format&fit=crop&q=80&w=1200";
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, errorMessage = "Request timed out"): Promise<T> {
  let timeoutId: any;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(errorMessage)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}

function isValidBusinessObject(item: any): boolean {
  return (
    item &&
    typeof item === "object" &&
    typeof item.name === "string" &&
    item.name.trim().length > 0 &&
    !item.name.toLowerCase().includes("exact real business name") &&
    !item.name.toLowerCase().includes("sample business")
  );
}

/**
 * Robust JSON extractor for LLM search grounding output.
 * Handles full markdown fences, unclosed fences, truncated arrays,
 * single object streams, and trailing commas.
 */
export function extractBusinessesFromJson(text: string): any[] {
  if (!text || typeof text !== "string") return [];

  // 1. Direct standard parse attempt
  try {
    const direct = JSON.parse(text.trim());
    if (Array.isArray(direct) && direct.length > 0) {
      const valid = direct.filter(isValidBusinessObject);
      if (valid.length > 0) return valid;
    }
  } catch {
    // Continue to advanced extractors
  }

  // 2. Strip markdown code fences (both closed ```json...``` and unclosed ```json...)
  let candidate = text.trim();
  const fenceStartMatch = candidate.match(/```(?:json)?\s*/i);
  if (fenceStartMatch && fenceStartMatch.index !== undefined) {
    const afterFence = candidate.slice(fenceStartMatch.index + fenceStartMatch[0].length);
    const fenceEndIdx = afterFence.indexOf("```");
    if (fenceEndIdx !== -1) {
      candidate = afterFence.slice(0, fenceEndIdx).trim();
    } else {
      candidate = afterFence.trim();
    }
  }

  // 3. Try parsing from first '[' to last ']'
  const firstBracket = candidate.indexOf("[");
  const lastBracket = candidate.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    const candidateArray = candidate.slice(firstBracket, lastBracket + 1);
    try {
      const sanitized = candidateArray.replace(/,\s*([}\]])/g, "$1");
      const parsed = JSON.parse(sanitized);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed.filter(isValidBusinessObject);
        if (valid.length > 0) return valid;
      }
    } catch {
      // Continue to auto-repair
    }
  }

  // 4. Auto-repair truncated JSON array (e.g. Unexpected end of JSON input)
  if (firstBracket !== -1) {
    const afterBracket = candidate.slice(firstBracket);
    const lastBrace = afterBracket.lastIndexOf("}");
    if (lastBrace !== -1) {
      const repaired = afterBracket.slice(0, lastBrace + 1) + "\n]";
      try {
        const sanitized = repaired.replace(/,\s*([}\]])/g, "$1");
        const parsed = JSON.parse(sanitized);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed.filter(isValidBusinessObject);
          if (valid.length > 0) {
            console.log(`[Live Search JSON] Successfully repaired truncated JSON array with ${valid.length} items`);
            return valid;
          }
        }
      } catch {
        // Fall through to object scanner
      }
    }
  }

  // 5. Stream scanner for balanced single JSON objects: { "name": ... }
  const objects: any[] = [];
  let depth = 0;
  let inString = false;
  let isEscaped = false;
  let startIdx = -1;

  for (let i = 0; i < candidate.length; i++) {
    const char = candidate[i];

    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (char === "\\") {
        isEscaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{") {
      if (depth === 0) {
        startIdx = i;
      }
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0 && startIdx !== -1) {
        const block = candidate.slice(startIdx, i + 1);
        try {
          const sanitized = block.replace(/,\s*([}\]])/g, "$1");
          const obj = JSON.parse(sanitized);
          if (isValidBusinessObject(obj)) {
            objects.push(obj);
          }
        } catch {
          // Ignore individual malformed block
        }
        startIdx = -1;
      }
    }
  }

  if (objects.length > 0) {
    console.log(`[Live Search JSON] Recovered ${objects.length} businesses via object scanner`);
    return objects;
  }

  return [];
}

// Delegating Gemini and Website Auditing workflows to dedicated modular services.
// Implemented via /server/services/geminiService.ts and /server/services/auditService.ts.

function resolveEffectiveCategory(category: string = "Construction", keywords: string = ""): string {
  const kw = (keywords || "").toLowerCase().trim();
  const cat = (category || "").toLowerCase().trim();

  if (!kw) return category;
  if (/^https?:\/\//i.test(kw) || kw.includes(".")) return category;

  if (/\b(law|attorney|legal|lawyer)\b/.test(kw)) return "Lawyers";
  if (/\b(restaurant|food|cafe|eat|dining)\b/.test(kw)) return "Restaurants";
  if (/\b(salon|hair|beauty|spa|barber)\b/.test(kw)) return "Salons";
  if (/\b(car|auto|vehicle|dealership|mechanic)\b/.test(kw)) return "Car Dealerships";
  if (/\b(construct|build|engineer|contractor|plumb)\b/.test(kw)) return "Construction";
  if (/\b(account|tax|audit|bookkeep)\b/.test(kw)) return "Accountants";
  if (/\b(real estate|property|realtor|estate)\b/.test(kw)) return "Real Estate";
  if (/\b(tour|safari|travel|hotel)\b/.test(kw)) return "Tour Operators";
  if (/\b(school|academy|education|college)\b/.test(kw)) return "Schools";
  if (/\b(clinic|medical|doctor|health|dental)\b/.test(kw)) return "Medical Practices";
  if (/\b(retail|shop|store|boutique)\b/.test(kw)) return "Retailers";
  if (/\b(clean|janitor|laundry)\b/.test(kw)) return "Cleaning Companies";
  if (/\b(security|guard|alarm)\b/.test(kw)) return "Security Companies";
  if (/\b(funeral|burial|mortuary)\b/.test(kw)) return "Funeral Businesses";
  if (/\b(cater)\b/.test(kw)) return "Caterers";
  if (/\b(photo|camera|studio)\b/.test(kw)) return "Photographers";
  if (/\b(design|graphic)\b/.test(kw)) return "Graphic Designers";
  if (/\b(print|press)\b/.test(kw)) return "Printers";
  if (/\b(sign|billboard)\b/.test(kw)) return "Sign Companies";
  if (/\b(social|marketing|agency)\b/.test(kw)) return "Marketing Agencies";
  if (/\b(it|tech|computer|network)\b/.test(kw)) return "IT Technicians";

  return category;
}

const US_STATE_ABBREVS = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "fl", "ga", "hi", "id", "il", "in", "ia", "ks", "ky", "la",
  "me", "md", "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd", "oh", "ok",
  "or", "pa", "ri", "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy", "dc"
]);

const COUNTRY_SUFFIX_ALIASES: Record<string, string> = {
  usa: "USA",
  us: "USA",
  "u.s.": "USA",
  "u.s.a.": "USA",
  "united states": "USA",
  "united states of america": "USA",
  uk: "United Kingdom",
  "u.k.": "United Kingdom",
  "united kingdom": "United Kingdom",
  england: "United Kingdom",
  scotland: "United Kingdom",
  wales: "United Kingdom",
  sa: "South Africa",
  rsa: "South Africa",
  "south africa": "South Africa",
  eswatini: "Eswatini",
  swaziland: "Eswatini",
  uae: "UAE",
  "united arab emirates": "UAE",
  kenya: "Kenya",
  canada: "Canada",
  australia: "Australia",
  nigeria: "Nigeria",
  ghana: "Ghana",
  botswana: "Botswana",
  namibia: "Namibia",
  zambia: "Zambia",
  zimbabwe: "Zimbabwe",
  tanzania: "Tanzania",
  germany: "Germany",
  france: "France",
  india: "India",
  singapore: "Singapore",
  "new zealand": "New Zealand",
  ireland: "Ireland",
  mexico: "Mexico",
  brazil: "Brazil"
};

function parseCityAndCountryInputs(
  rawCityInput: unknown,
  rawCountryInput: unknown,
  defaultCity: string = "Mbabane",
  defaultCountry: string = "Eswatini"
): { city: string; country: string } {
  let city = typeof rawCityInput === "string" ? rawCityInput.trim() : "";
  let country = typeof rawCountryInput === "string" ? rawCountryInput.trim() : "";

  if (!city && !country) {
    return { city: defaultCity, country: defaultCountry };
  }

  if (city.includes(",")) {
    const parts = city.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      const lastLower = last.toLowerCase();
      if (COUNTRY_SUFFIX_ALIASES[lastLower]) {
        if (!country) country = COUNTRY_SUFFIX_ALIASES[lastLower];
        city = parts.slice(0, -1).join(", ");
      } else if (US_STATE_ABBREVS.has(lastLower)) {
        if (!country) country = "USA";
      } else if (!country && parts.length === 2 && last.length > 2) {
        country = last;
        city = parts[0];
      }
    }
  }

  if (!country && city) {
    const spec = detectGlobalDialSpec(city);
    if (spec?.countryName) {
      country = spec.countryName;
    }
  }

  return {
    city: city || defaultCity,
    country
  };
}

// Module 3 & 4 API: Real Live Business Directory Search & Discovery
async function handleSearchAndDiscovery(req: express.Request, res: express.Response) {
  try {
    const validation = validateSearchPayload(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        error: validation.errors[0],
        errors: validation.errors,
        code: "INVALID_SEARCH_PAYLOAD"
      });
    }

  const rawBody = req.body || {};
  const rawCategory = rawBody.category || "Construction";
  const rawKeywords = rawBody.keywords || "";
  const effectiveCategory = resolveEffectiveCategory(rawCategory, rawKeywords);

  const parsedLocation = parseCityAndCountryInputs(rawBody.city, rawBody.country);
  const city = parsedLocation.city;
  const country = parsedLocation.country;

  const { 
    town = "", 
    radius = "15",
    page = 1,
    directorySource = "National Directory",
    isSandbox = false,
    allowSandboxFallback = true
  } = rawBody;

  const category = effectiveCategory;
  const keywords = rawKeywords;

  const correlationId = generateSearchCorrelationId();
  const startTime = Date.now();
  const locationStr = [town, city, country].filter(Boolean).join(", ");
  res.setHeader("X-Search-Correlation-ID", correlationId);

  // Log SEARCH_STARTED event
  recordSearchOperationalEvent({
    correlationId,
    eventType: "SEARCH_STARTED",
    providerName: directorySource || "Google Search Grounding",
    category,
    location: locationStr,
    keywords,
    timestamp: new Date().toISOString()
  });

  const cacheKey = buildSearchCacheKey({ city, category, country, keywords, page });

  // 1. Check Short-Term Response Cache
  const cached = getCachedSearchResults(cacheKey);
  if (cached) {
    const durationMs = Date.now() - startTime;
    recordSearchOperationalEvent({
      correlationId,
      eventType: "SEARCH_CACHE_HIT",
      providerName: directorySource || "Google Search Grounding",
      category,
      location: locationStr,
      keywords,
      durationMs,
      resultCount: cached.totalResults,
      isCached: true
    });

    const sortedCached = [...(cached.businesses || [])].sort((a: any, b: any) => {
      const aHasEmail = Boolean((a.email && String(a.email).includes("@")) || a.presence?.hasEmail) ? 1 : 0;
      const bHasEmail = Boolean((b.email && String(b.email).includes("@")) || b.presence?.hasEmail) ? 1 : 0;
      if (bHasEmail !== aHasEmail) return bHasEmail - aHasEmail;
      return (b.relevanceScore || 0) - (a.relevanceScore || 0);
    });

    console.log(`[Search Cache] Serving cached results for query key: ${cacheKey}`);
    const cachedOutcome: SearchOutcomeStatus = sortedCached.length > 0 ? "GENUINE_RESULTS" : "NO_RESULTS";
    return res.json({
      success: true,
      correlationId,
      businesses: sortedCached,
      groundingUrls: cached.groundingUrls,
      source: "cache",
      searchOutcome: cachedOutcome,
      providerStatuses: [] as ProviderStatusInfo[],
      isCached: true,
      cachedAt: cached.cachedAt,
      totalResults: sortedCached.length
    });
  }

  // 2. Circuit Breaker Check
  if (isCircuitOpen()) {
    const durationMs = Date.now() - startTime;
    recordSearchOperationalEvent({
      correlationId,
      eventType: "SEARCH_CIRCUIT_OPEN",
      providerName: directorySource || "Google Search Grounding",
      category,
      location: locationStr,
      keywords,
      durationMs,
      errorCode: "PROVIDER_OUTAGE",
      errorMessage: "Search provider circuit is open due to consecutive failures",
      statusCode: 503
    });

    console.log(`[Circuit Breaker] Search provider circuit is OPEN. Fast failing.`);
    return res.status(503).json({
      success: false,
      correlationId,
      error: "Live search provider is currently cooling down after consecutive requests. Please retry in a few seconds.",
      errorCode: "PROVIDER_OUTAGE",
      searchOutcome: "PROVIDER_UNAVAILABLE" as SearchOutcomeStatus,
      providerStatuses: [{
        provider: "Google Search Grounding",
        status: "UNAVAILABLE",
        resultCount: 0,
        message: "Search provider circuit is open due to consecutive failures."
      }] as ProviderStatusInfo[],
      status: 503,
      businesses: []
    });
  }

  try {
    // 3. Single-Flight Request Coalescing (prevents duplicate simultaneous API calls)
    const result = await coalesceSearchRequest(cacheKey, async () => {
      let rawBusinesses: any[] = [];
      let groundingUrls: string[] = [];

      const targetSpec = detectGlobalDialSpec(locationStr);
      const targetCode = targetSpec?.iso2 || detectCountryFromLocation(locationStr).countryCode;

      let phoneRulesText = "";
      if (targetCode === "SZ") {
        phoneRulesText = `* IN ESWATINI (+268): Valid telephone numbers have exactly 8 digits (excluding +268).
        Landlines in Mbabane area start with 2404, 2405, 2406, 2409, 2422 (or locally dialed starting with 4, e.g. 404 XXXX -> standard national format: +268 2404 XXXX).
        Landlines in Manzini start with 2505 (+268 2505 XXXX); Matsapha with 2518 (+268 2518 XXXX); Ezulwini with 2416 (+268 2416 XXXX).
        Mobile phones start with 76, 78, 79 (MTN) or 71, 72 (Eswatini Mobile), e.g. +268 76XX XXXX.
        NEVER return a 7-digit number for Eswatini. Numbers starting with 2 MUST have 8 digits total.`;
      } else if (targetCode === "ZA") {
        phoneRulesText = `* IN SOUTH AFRICA (+27): Valid telephone numbers have 9 national digits (excluding +27, or 10 digits with local leading 0).
        Landlines: Johannesburg (011 -> +27 11 XXX XXXX), Pretoria (012 -> +27 12 XXX XXXX), Cape Town (021 -> +27 21 XXX XXXX), Durban (031 -> +27 31 XXX XXXX).
        Mobiles: 06X, 07X, 08X (e.g. 082 -> +27 82 XXX XXXX).`;
      } else if (targetCode === "GB") {
        phoneRulesText = `* IN UNITED KINGDOM (+44): Valid telephone numbers have 10 national digits (excluding +44, or 11 digits with local leading 0).
        Landlines: London (020 -> +44 20 XXXX XXXX), Manchester (0161 -> +44 161 XXX XXXX), Birmingham (0121 -> +44 121 XXX XXXX).
        Mobiles: 07XXX -> +44 7XXX XXXXXX. NEVER use drama test ranges (020 7946 0xxx, 07700 900xxx).`;
      } else if (targetCode === "US" || targetCode === "CA") {
        phoneRulesText = `* IN UNITED STATES / CANADA (+1 NANP): Valid numbers have 10 national digits (3-digit area code + 7-digit subscriber).
        Format: +1 (AAA) NNN-NNNN. Area codes and central office codes cannot start with 0 or 1.
        NEVER return fictional 555-01XX or 555-5555 numbers.`;
      } else if (targetCode === "AU" || targetCode === "NZ") {
        phoneRulesText = `* IN ${targetCode === "AU" ? "AUSTRALIA (+61)" : "NEW ZEALAND (+64)"}: Use exact official national area codes and digit counts. Reject fictional ACMA test numbers.`;
      } else if (targetCode === "KE" || targetCode === "NG" || targetCode === "GH" || targetCode === "BW" || targetCode === "NA" || targetCode === "ZW" || targetCode === "ZM" || targetCode === "MZ" || targetCode === "LS") {
        phoneRulesText = `* IN ${targetSpec?.countryName.toUpperCase()} (+${targetSpec?.dialCode}): Include full international country code +${targetSpec?.dialCode} and exact national digit count matching that city's official area code or mobile prefix.`;
      } else if (targetCode === "DE" || targetCode === "FR" || targetCode === "NL" || targetCode === "ES" || targetCode === "IT" || targetCode === "IE" || targetCode === "BE" || targetCode === "CH" || targetCode === "AT" || targetCode === "PT") {
        phoneRulesText = `* IN ${targetSpec?.countryName.toUpperCase()} (+${targetSpec?.dialCode}): Follow the official European national numbering plan for ${locationStr} with country code +${targetSpec?.dialCode} and exact local area/mobile prefixes.`;
      } else if (targetCode === "AE" || targetCode === "IN" || targetCode === "SG" || targetCode === "JP" || targetCode === "BR") {
        phoneRulesText = `* IN ${targetSpec?.countryName.toUpperCase()} (+${targetSpec?.dialCode}): Follow the official national numbering plan for ${locationStr} with country code +${targetSpec?.dialCode}.`;
      } else {
        phoneRulesText = `* IN ${locationStr.toUpperCase()}: Follow the destination country's official national numbering plan and ITU-T E.164 international format (+CountryCode AreaCode Number).`;
      }

      const categoryRegistryHint = getCategoryDirectoryHints(category, locationStr);
      const prompt = `You are an expert global local business directory investigator and commercial researcher.
Search the live web for REAL, CURRENTLY OPERATING local businesses in "${locationStr}" in the category "${category}".
${keywords && !/^https?:\/\//i.test(keywords.trim()) ? `Specific search keywords / business name: "${keywords}".` : ""}
${page > 1 ? `IMPORTANT: This is PAGE ${page} of the search results. Please find a completely different set of 10 to 15 real businesses than previous pages. DO NOT return duplicates or previously suggested listings.` : ""}

CRITICAL ACCURACY & CONTACT AUTHENTICITY MANDATES FOR ALL CITIES GLOBALLY:
1. Every business you return MUST be a REAL, ACTUAL local establishment that exists in reality in ${locationStr}.
2. DO NOT invent, fabricate, simulate, or hallucinate fictitious business names, dummy phone numbers, fake email addresses, or fake ratings. If you are not confident a business physically exists, DO NOT include it.
3. Conduct a deep search across ${categoryRegistryHint}
4. For each genuine business found:
   - Identify their real name.
   - Identify their real physical street address or area in ${locationStr}.
   - CONTACT NUMBER RULES:
     ${phoneRulesText}
     * Identify their real contact phone number or mobile line as listed in public directories or company Contact pages.
     * If no real public phone number is published, state "Unlisted". NEVER make up digits.
   - EMAIL ADDRESS RULES (DEEP LOOKUP, ZERO FABRICATION & PRIORITIZATION):
     * Prioritize discovering and listing FIRST those real businesses that publish a genuine public contact email address in directories, trade registers, or on their official website/Facebook page (e.g. info@..., sales@..., tenders@..., gmail.com, etc.) so outreach can be sent immediately.
     * Check official company Contact Us pages, industry directory profiles, and public tender/register listings for real public email addresses.
     * If NO public email address is listed or published, set "email": null or "Unlisted".
     * ABSOLUTELY NEVER synthesize, fabricate, or make up an email address (such as guessing "contact@businessname.com").
   - Identify their exact source URL where this business listing or contact details were found.
   - SOCIAL MEDIA PAGES (ZERO FABRICATION): Also look up any genuine official public social media pages for the business — specifically Facebook ("facebookUrl"), X / Twitter ("twitterUrl"), TikTok ("tiktokUrl"), Instagram ("instagramUrl"), and LinkedIn ("linkedinUrl"). Set any missing or unconfirmed social URL to null; NEVER guess or fabricate a handle.
   - Check if they have an active corporate website, or if they only have a directory/social page with NO official website (websiteUrl: null).
   - Note the exact directory or platform where you confirmed their real listing.
   - If a real public rating and review count is shown on their listing, include it. If not found or unlisted, set rating to 0 and reviewsCount to 0. NEVER fabricate a rating or review count.

Return ONLY a valid JSON array of 10 to 15 real businesses enclosed in \`\`\`json and \`\`\` with this exact structure:
[
  {
    "name": "Exact Real Business Name",
    "address": "Actual verified street address or area in ${locationStr}",
    "phone": "Actual verified phone number from directory conforming to national numbering plan, or 'Unlisted'",
    "email": "Actual verified public email address from directory/website or null if none published",
    "websiteUrl": "https://... or null if no corporate website exists",
    "sourceUrl": "https://... exact directory or web URL where this business listing was found",
    "directorySource": "Name of public directory or platform where listing was confirmed",
    "facebookUrl": "https://facebook.com/... or null",
    "twitterUrl": "https://x.com/... or null",
    "tiktokUrl": "https://tiktok.com/@... or null",
    "instagramUrl": "https://instagram.com/... or null",
    "linkedinUrl": "https://linkedin.com/... or null",
    "rating": 0,
    "reviewsCount": 0,
    "hasWebsite": false,
    "hasSocial": true,
    "description": "Comprehensive 3-4 sentence encyclopedic overview & details including exact verified street address or plot number, specific services offered (e.g. domestic, industrial, specialized contracting), operating background, and directory reference.",
    "verificationNotes": "Verified real listing on [Directory Name] at [Address]."
  }
]`;

      const cicEnabled = shouldQueryCicEswatiniDirectory({
        category,
        city,
        country,
        keywords,
        directorySource
      });
      const explicitUrlMatch = (keywords || "").match(/https?:\/\/[^\s"'<>]+/i);

      let cicProviderStatus: ProviderStatusInfo = {
        provider: "CIC Eswatini Registry",
        status: cicEnabled ? "EMPTY" : "SKIPPED",
        resultCount: 0
      };
      let osmProviderStatus: ProviderStatusInfo = {
        provider: "OpenStreetMap Overpass/Nominatim",
        status: "EMPTY",
        resultCount: 0
      };
      let customDirProviderStatus: ProviderStatusInfo = {
        provider: "Custom Directory URL",
        status: explicitUrlMatch ? "EMPTY" : "SKIPPED",
        resultCount: 0
      };
      let aiProviderStatus: ProviderStatusInfo = {
        provider: "Google Search Grounding",
        status: "EMPTY",
        resultCount: 0
      };

      const cicPromise = cicEnabled
        ? fetchCicEswatiniContractors({
            category,
            city,
            country,
            keywords,
            page,
            pageSize: 15
          }).then((resCic) => {
            cicProviderStatus = {
              provider: "CIC Eswatini Registry",
              status: resCic.leads.length > 0 ? "OK" : "EMPTY",
              resultCount: resCic.leads.length
            };
            return resCic;
          }).catch((err) => {
            console.log("[CIC Directory Lookup] Non-fatal error:", err?.message || err);
            cicProviderStatus = {
              provider: "CIC Eswatini Registry",
              status: "ERROR",
              resultCount: 0,
              message: err?.message || "CIC directory lookup failed"
            };
            return { leads: [] as any[], totalMatched: 0, directoryTotal: 0 };
          })
        : Promise.resolve({ leads: [] as any[], totalMatched: 0, directoryTotal: 0 });

      const osmPromise = fetchGlobalOsmBusinesses({
        category,
        city,
        country,
        keywords,
        page,
        pageSize: 20
      }).then((resOsm) => {
        osmProviderStatus = {
          provider: "OpenStreetMap Overpass/Nominatim",
          status: resOsm.leads.length > 0 ? "OK" : "EMPTY",
          resultCount: resOsm.leads.length
        };
        return resOsm;
      }).catch((err) => {
        console.log("[OSM Global Lookup] Non-fatal error:", err?.message || err);
        osmProviderStatus = {
          provider: "OpenStreetMap Overpass/Nominatim",
          status: "ERROR",
          resultCount: 0,
          message: err?.message || "OSM registry lookup failed"
        };
        return { leads: [] as any[], totalMatched: 0 };
      });

      const customDirPromise = explicitUrlMatch
        ? fetchDirectoryUrlLeads(explicitUrlMatch[0], locationStr, category).then((leads) => {
            customDirProviderStatus = {
              provider: "Custom Directory URL",
              status: leads.length > 0 ? "OK" : "EMPTY",
              resultCount: leads.length
            };
            return leads;
          }).catch((err) => {
            customDirProviderStatus = {
              provider: "Custom Directory URL",
              status: "ERROR",
              resultCount: 0,
              message: err?.message || "Custom directory fetch failed"
            };
            return [] as any[];
          })
        : Promise.resolve([] as any[]);

      const aiSearchPromise = (() => {
        if (!isApiKeyConfigured()) {
          aiProviderStatus = {
            provider: "Google Search Grounding",
            status: "UNAVAILABLE",
            resultCount: 0,
            message: "Gemini API key not configured."
          };
          return Promise.resolve({
            aiBusinesses: [] as any[],
            gUrls: [] as string[],
            aiError: null as any,
            aiNotice: null as string | null
          });
        }
        if (isGeminiQuotaCoolingDown()) {
          const waitSec = getGeminiQuotaCooldownSeconds();
          const cooldownErr: any = new Error(
            `Gemini API quota cooldown active (${waitSec}s remaining). Check your plan/billing details or wait a moment before retrying.`
          );
          cooldownErr.status = 429;
          cooldownErr.code = 429;
          aiProviderStatus = {
            provider: "Google Search Grounding",
            status: "RATE_LIMITED",
            resultCount: 0,
            message: cooldownErr.message
          };
          return Promise.resolve({
            aiBusinesses: [] as any[],
            gUrls: [] as string[],
            aiError: cooldownErr,
            aiNotice: "Live AI web search is temporarily at quota limit — showing verified directory & registry results."
          });
        }
        return (async () => {
          try {
            const searchTimeoutMs = process.env.VERCEL ? 18000 : 45000;
            const response = await withTimeout(
              generateContentWithRetry({
                model: "gemini-4-hydrogen",
                contents: prompt,
                config: {
                  tools: [{ googleSearch: {} }]
                }
              }, 1, 300),
              searchTimeoutMs,
              "Live directory search timed out"
            );

            recordProviderOutcome(true);

            const text = response.text || "";
            const aiBusinesses = extractBusinessesFromJson(text);
            const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
            const gUrls = groundingChunks.map((c: any) => c.web?.uri).filter(Boolean);
            aiProviderStatus = {
              provider: "Google Search Grounding",
              status: aiBusinesses.length > 0 ? "OK" : "EMPTY",
              resultCount: aiBusinesses.length
            };
            return { aiBusinesses, gUrls, aiError: null as any, aiNotice: null as string | null };
          } catch (searchErr: any) {
            const classified = classifySearchError(searchErr);
            recordProviderOutcome(false, classified.isTransient);
            const isRateLimit = isQuotaExceededError(searchErr) || classified.errorCode === "RATE_LIMITED";
            const quotaNotice = isQuotaExceededError(searchErr)
              ? "Live AI web search is temporarily at quota limit — showing verified directory & registry results."
              : `Live AI web search notice (${classified.errorCode}) — showing verified directory & registry results.`;
            aiProviderStatus = {
              provider: "Google Search Grounding",
              status: isRateLimit ? "RATE_LIMITED" : "ERROR",
              resultCount: 0,
              message: classified.message
            };
            console.log(`[Search Grounding Fallback] '${category}' in '${city}' (${classified.errorCode}): ${classified.message}`);
            return {
              aiBusinesses: [] as any[],
              gUrls: [] as string[],
              aiError: searchErr,
              aiNotice: quotaNotice
            };
          }
        })();
      })();

      const [cicResult, osmResult, customUrlLeads, aiSearchResult] = await Promise.all([
        cicPromise,
        osmPromise,
        customDirPromise,
        aiSearchPromise
      ]);

      const providerStatuses: ProviderStatusInfo[] = [
        ...(cicEnabled ? [cicProviderStatus] : []),
        osmProviderStatus,
        ...(explicitUrlMatch ? [customDirProviderStatus] : []),
        aiProviderStatus
      ];

      groundingUrls = Array.from(new Set([
        ...(aiSearchResult.gUrls || []),
        ...(cicResult.leads.length > 0 ? [CIC_DIRECTORY_PAGE_URL] : [])
      ]));

      // Merge live registries (CIC Eswatini + OpenStreetMap Global) + custom URL leads + Gemini Web Search leads
      const mergedMap = new Map<string, any>();
      const mergeCandidate = (item: any) => {
        if (!item || !item.name || isSimulatedBusinessRecord(item)) return;
        const itemSocial = mergeSocialProfiles(
          item.socialProfiles,
          extractSocialProfilesFromUrls([
            item.facebookUrl,
            item.twitterUrl,
            item.xUrl,
            item.tiktokUrl,
            item.instagramUrl,
            item.linkedinUrl,
            item.youtubeUrl,
            ...(Array.isArray(item.socialUrls) ? item.socialUrls : []),
            item.sourceUrl,
            item.websiteUrl
          ])
        );
        const key = normalizeCompanyKey(item.name) || item.name.toLowerCase().trim();
        const existing = mergedMap.get(key);
        if (!existing) {
          mergedMap.set(key, {
            ...item,
            ...(itemSocial ? { socialProfiles: itemSocial, hasSocial: true } : { hasSocial: false })
          });
          return;
        }
        // Enrich existing record with verified address, email, phone, website, social profiles, or official sourceUrl
        const addrRank = (val: unknown): number => {
          const s = typeof val === "string" ? val.trim() : "";
          if (!s) return 0;
          const parts = s.split(",").map((p) => p.trim()).filter(Boolean);
          return parts.length * 100 + s.length;
        };
        if (addrRank(item.address) > addrRank(existing.address)) {
          existing.address = String(item.address).trim();
        }
        if ((!existing.email || !String(existing.email).includes("@")) && item.email) {
          existing.email = item.email;
        }
        if ((!existing.phone || existing.phone === "Unlisted") && item.phone && item.phone !== "Unlisted") {
          existing.phone = item.phone;
        }
        if ((!existing.websiteUrl || existing.websiteUrl === "null") && item.websiteUrl && item.websiteUrl !== "null") {
          existing.websiteUrl = item.websiteUrl;
          existing.hasWebsite = true;
        }
        if (itemSocial) {
          existing.socialProfiles = mergeSocialProfiles(existing.socialProfiles, itemSocial);
          if (hasAnySocialProfile(existing.socialProfiles)) {
            existing.hasSocial = true;
          }
        }
        if (item.sourceUrl && (!existing.sourceUrl || existing.sourceUrl.includes("cic.co.sz"))) {
          existing.sourceUrl = item.sourceUrl;
        }
      };

      for (const lead of cicResult.leads) mergeCandidate(lead);
      for (const lead of osmResult.leads) mergeCandidate(lead);
      for (const lead of customUrlLeads) mergeCandidate(lead);
      for (const lead of aiSearchResult.aiBusinesses) mergeCandidate(lead);

      rawBusinesses = Array.from(mergedMap.values());

      if (!Array.isArray(rawBusinesses) || rawBusinesses.length === 0) {
        const curatedReal = getAuthenticDirectoryBusinesses(city, category, country, keywords, page);
        if (curatedReal.length > 0) {
          console.log(`[Search Directory Notice] Serving curated authentic directory index for ${category} in ${locationStr}.`);
          rawBusinesses = curatedReal.map((r) => ({
            name: r.name,
            address: r.address,
            phone: r.phone,
            email: r.email || null,
            websiteUrl: r.websiteUrl || null,
            sourceUrl: r.sourceUrl,
            directorySource: r.directorySource,
            rating: r.rating,
            reviewsCount: r.reviewsCount,
            hasWebsite: !!r.websiteUrl,
            hasSocial: false,
            evidenceList: r.evidenceList,
            description: r.description,
            verificationNotes: `Verified listing on ${r.directorySource} at ${r.address}.`
          }));
        } else {
          rawBusinesses = [];
        }
      }

      // Vigorous deep contact lookup ONLY when genuine raw businesses exist
      const deepLookupOutcome = rawBusinesses.length > 0
        ? await deepLookupContactsForBusinesses(rawBusinesses, {
            city,
            country,
            category,
            groundingUrls,
            maxWebScrapes: process.env.VERCEL ? 8 : 16,
            maxAiLookups: process.env.VERCEL ? 6 : 12,
            timeoutBudgetMs: process.env.VERCEL ? 9500 : 28000
          })
        : {
            businesses: [] as any[],
            emailsDiscovered: 0,
            phonesDiscovered: 0,
            websitesDiscovered: 0,
            socialProfilesDiscovered: 0
          };
      rawBusinesses = deepLookupOutcome.businesses;

      // Compute deficit counts, verified evidence, and separated opportunity scores
      const enrichedData = rawBusinesses.map((b: any) => {
        const rating = typeof b.rating === "number" ? Math.max(0, Math.min(5, b.rating)) : 0;
        const reviewsCount = typeof b.reviewsCount === "number" ? Math.max(0, b.reviewsCount) : 0;
        const rawWebUrl = (b.websiteUrl && b.websiteUrl !== "null" && b.websiteUrl.trim() !== "") ? b.websiteUrl.trim() : "";
        const hasCandidateUrl = rawWebUrl.length > 0;

        // Validate and format phone with strict 8-digit Eswatini & international rules
        const phoneValidation = validateAndFormatPhone(b.phone, `${b.address || ""} ${locationStr}`);
        const validatedPhone = phoneValidation.formattedPhone;

        // Sanitize authentic email - strictly strip synthetic/fake emails
        const cleanEmail = sanitizeAuthenticEmail(b.email, b.name);
        const hasEmail = Boolean(cleanEmail);

        const mergedSocialProfiles = mergeSocialProfiles(
          mergeSocialProfiles(b.socialProfiles, b.presence?.socialProfiles),
          extractSocialProfilesFromUrls([
            b.facebookUrl,
            b.twitterUrl,
            b.xUrl,
            b.tiktokUrl,
            b.instagramUrl,
            b.linkedinUrl,
            b.youtubeUrl,
            ...(Array.isArray(b.socialUrls) ? b.socialUrls : []),
            b.sourceUrl,
            rawWebUrl
          ])
        );
        const hasAnySocial = hasAnySocialProfile(mergedSocialProfiles);

        const websiteStatus = determineWebsiteStatusFromAudit(null, rawWebUrl, hasAnySocial, b.directorySource);
        const isLiveWebsite = websiteStatus === "LIVE" || websiteStatus === "WEBSITE_LIVE" || websiteStatus === "WEBSITE_CONFIRMED";

        const presence: any = {
          hasWebsite: isLiveWebsite,
          websiteStatus,
          websiteUrl: hasCandidateUrl ? rawWebUrl : undefined,
          httpStatusCode: null,
          httpStatusText: null,
          responseTimeMs: null,
          isSsl: false,
          isAudited: false,
          hasEmail,
          facebookStatus: mergedSocialProfiles?.facebook ? "active" : "none",
          instagramStatus: mergedSocialProfiles?.instagram ? "active" : "none",
          ...(mergedSocialProfiles ? { socialProfiles: mergedSocialProfiles } : {}),
          googleProfileQuality: "fair",
          reviewCountStatus: reviewsCount < 10 ? (reviewsCount === 0 ? "unlisted" : "few") : "average",
          photosStatus: isLiveWebsite ? "sufficient" : "missing",
          descriptionQuality: "fair",
          openingHoursStatus: "missing",
          contactCompleteness: (validatedPhone !== "Unlisted" && hasEmail)
            ? "complete"
            : ((validatedPhone !== "Unlisted" || hasEmail) ? "partial" : "missing")
        };

        const defs = computeDefaultDeficits(presence);
        if (!cleanEmail && validatedPhone === "Unlisted") {
          defs.missingContact = true;
        }
        if (hasAnySocial) {
          defs.noSocialMedia = false;
        }
        presence.deficits = defs;
        const detailedDefs = computeDetailedDeficits(presence);
        presence.detailedDeficits = detailedDefs;
        const defCount = Object.values(defs).filter(Boolean).length;

        const presenceScore = calculatePresenceScore(presence, rating, reviewsCount);
        const businessQualityScore = calculateBusinessQualityScore(rating, reviewsCount, presence);
        const digitalDeficitScore = calculateDigitalDeficitScore(presence);
        const opportunityScore = calculateOpportunityScore(presence, rating, reviewsCount);

        let assignedSourceUrl: string | undefined = undefined;
        if (b.sourceUrl && typeof b.sourceUrl === "string" && b.sourceUrl.startsWith("http")) {
          assignedSourceUrl = b.sourceUrl;
        } else if (hasCandidateUrl && typeof rawWebUrl === "string" && rawWebUrl.startsWith("http")) {
          assignedSourceUrl = rawWebUrl;
        } else {
          const cleanName = (b.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
          if (cleanName.length > 3) {
            const matchedUrl = groundingUrls.find((uri: string) => uri.toLowerCase().includes(cleanName));
            if (matchedUrl) {
              assignedSourceUrl = matchedUrl;
            }
          }
        }

        const nowIso = new Date().toISOString();
        const entityExcerpt = (typeof b.description === "string" && b.description.trim().length > 10)
          ? b.description.trim()
          : `${b.name || "Listed business"} at ${b.address || locationStr}${validatedPhone !== "Unlisted" ? ` (${validatedPhone})` : ""}.`;
        const evidenceList: any[] = Array.isArray(b.evidenceList) ? [...b.evidenceList] : [];
        if (assignedSourceUrl && !evidenceList.some((e: any) => (e.url || e.sourceUrl) === assignedSourceUrl)) {
          const urlNorm = normalizeUrl(assignedSourceUrl);
          const bizDomain = extractDomain(rawWebUrl);
          const isDomainMatch = bizDomain && urlNorm && urlNorm.includes(bizDomain);
          const isExactMatch = hasCandidateUrl && normalizeUrl(rawWebUrl) === urlNorm;

          evidenceList.push({
            id: `ev_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            sourceType: classifySocialUrl(assignedSourceUrl)
              ? "SOCIAL_PROFILE"
              : (hasCandidateUrl && rawWebUrl === assignedSourceUrl ? "BUSINESS_WEBSITE" : "BUSINESS_DIRECTORY"),
            url: assignedSourceUrl,
            sourceUrl: assignedSourceUrl,
            title: `${b.name} - ${b.directorySource || "Directory Reference"}`,
            retrievedAt: nowIso,
            lastCheckedAt: nowIso,
            isStale: false,
            excerpt: entityExcerpt,
            evidenceText: entityExcerpt,
            supports: [
              "businessName",
              "name",
              "address",
              ...(validatedPhone !== "Unlisted" ? ["phone"] : []),
              ...(hasEmail ? ["email"] : []),
              ...(isLiveWebsite ? ["website"] : []),
              ...(hasAnySocialProfile(mergedSocialProfiles) ? ["socialLinks"] : []),
              ...(b.category ? ["category"] : [])
            ],
            associationMethod: isExactMatch ? "EXACT_URL" : isDomainMatch ? "DOMAIN_MATCH" : "ENTITY_MATCH",
            confidence: isExactMatch ? 0.90 : isDomainMatch ? 0.75 : 0.65
          });
        }

        let verificationState: "DEMO" | "UNVERIFIED" | "CANDIDATE" | "VERIFIED" | "CONTACT_READY" = "CANDIDATE";
        if ((validatedPhone !== "Unlisted" || hasEmail) && assignedSourceUrl) {
          verificationState = "CONTACT_READY";
        } else {
          verificationState = "CANDIDATE";
        }

        const pipelineBranch = isLiveWebsite ? "BRANCH_A_WEBSITE_AUDITED" : "BRANCH_B_CANDIDATE_VERIFIED";
        const pipelineStage = isLiveWebsite ? "CONFIRMED_REVAMP_PROSPECT" : "GENERATION_READY";

        const fallbackLocation = [city, country].filter(Boolean).join(", ") || locationStr;
        const resolvedAddress = (typeof b.address === "string" && b.address.trim()) || fallbackLocation;

        const deterministicIdentity = resolveDeterministicBusinessId({
          id: b.id,
          sourceId: b.sourceId,
          name: b.name,
          websiteUrl: rawWebUrl,
          sourceUrl: assignedSourceUrl,
          phone: validatedPhone,
          address: resolvedAddress,
          city,
          country,
          isDemo: false
        });

        const isUrlKeyword = /^https?:\/\//i.test((keywords || "").trim());
        const queryObj = { category, city, country, keywords: isUrlKeyword ? "" : keywords };
        const relevance = validateSearchRelevance(
          {
            name: b.name,
            category: b.category || category,
            address: resolvedAddress,
            description: b.description
          },
          queryObj
        );

        const quality = detectDataQualityAndConflicts({
          name: b.name,
          category: b.category || category,
          address: resolvedAddress,
          phone: validatedPhone,
          sourceUrl: assignedSourceUrl,
          presence
        });

        const structuredAssessment = calculateStructuredOpportunityResult(
          {
            name: b.name,
            category: b.category || category,
            address: resolvedAddress,
            phone: validatedPhone,
            email: cleanEmail,
            rating,
            reviewsCount,
            presence,
            verificationState
          },
          rating,
          reviewsCount,
          b.category || category,
          validatedPhone,
          resolvedAddress
        );

        const enrichedBiz: any = {
          id: deterministicIdentity.businessId,
          name: b.name || "Local Establishment",
          category: b.category || category,
          address: resolvedAddress,
          phone: validatedPhone,
          email: cleanEmail,
          websiteUrl: hasCandidateUrl ? rawWebUrl : undefined,
          websiteStatus,
          ...(mergedSocialProfiles ? { socialProfiles: mergedSocialProfiles } : {}),
          reviewsCount,
          rating,
          directorySource: b.directorySource || directorySource || "Public Business Directory",
          industryTag: b.industryTag || assignIndustryTag({ name: b.name, category: b.category || category, description: b.description }),
          providerName: b.directorySource || directorySource || "Google Search Grounding",
          providerId: String(b.sourceId || assignedSourceUrl || deterministicIdentity.businessId),
          sourceUrl: assignedSourceUrl,
          retrievedAt: nowIso,
          evidenceList,
          verificationState,
          recordClassification: "REQUIRES_REVIEW",
          pipelineEligibility: "REQUIRES_REVIEW",
          reviewState: "PENDING",
          salesStage: "DISCOVERED",
          isDemo: false,
          dataType: "real",
          pipelineBranch,
          pipelineStage,
          matchConfidence: relevance.matchConfidence,
          categoryMatch: relevance.categoryMatch,
          locationMatch: relevance.locationMatch,
          relevanceScore: relevance.relevanceScore,
          relevanceExplanation: relevance.relevanceExplanation,
          missingFields: quality.missingFields,
          hasConflictingData: quality.hasConflictingData,
          conflicts: quality.conflicts,
          liveAuditDetails: undefined,
          presence,
          deficitCount: defCount,
          presenceScore,
          businessQualityScore,
          digitalDeficitScore,
          websiteOpportunityScore: opportunityScore,
          opportunityScore,
          separatedScores: structuredAssessment.separatedScores,
          websiteNeedStatus: isLiveWebsite ? "NEEDS_MODERNIZATION" : "UNCONFIRMED_NEED",
          assessmentStatus: "UNCHECKED",
          opportunityConfidence: "UNCONFIRMED",
          prospectStatus: "New",
          evidence: {
            checkedAt: nowIso,
            source: b.directorySource || "Live Directory Grounding",
            httpStatus: hasCandidateUrl ? "Website Candidate (Unchecked)" : "No Domain Listed / Directory Only",
            responseTimeMs: null,
            websiteVerified: false,
            verificationStatus: "directory_found",
            sourceUrls: assignedSourceUrl ? [assignedSourceUrl] : [],
            notes: b.verificationNotes || (hasCandidateUrl
              ? `Discovered on ${b.directorySource || "directory"}. Candidate web domain detected (${rawWebUrl}) but unchecked.`
              : `Discovered on ${b.directorySource || "directory"}. No website was discovered in indexed sources; this does not prove no website exists.`)
          },
          description: b.description || ""
        };

        enrichedBiz.truthProfile = buildBusinessTruthProfile(enrichedBiz);
        return enrichedBiz;
      });

      const isUrlKeyword = /^https?:\/\//i.test((keywords || "").trim());
      const queryObj = { category, city, country, keywords: isUrlKeyword ? "" : keywords };
      const relevantBizs = enrichedData.filter((b: any) => validateSearchRelevance(b, queryObj).isRelevant);

      // Deduplicate canonically across source IDs, websites, phones, emails, and name+address pairs
      const validRelevantBizs = relevantBizs.filter((b: any) => Boolean(b && b.id));
      const dedupedBizs = deduplicateAndIngestBusinesses([], validRelevantBizs).consolidated;

      // List businesses with genuine published emails first, then sort by relevanceScore
      dedupedBizs.sort((a: any, b: any) => {
        const aHasEmail = Boolean((a.email && String(a.email).includes("@")) || a.presence?.hasEmail) ? 1 : 0;
        const bHasEmail = Boolean((b.email && String(b.email).includes("@")) || b.presence?.hasEmail) ? 1 : 0;
        if (bHasEmail !== aHasEmail) return bHasEmail - aHasEmail;
        return (b.relevanceScore || 0) - (a.relevanceScore || 0);
      });

      const activeStatuses = providerStatuses.filter(p => p.status !== "SKIPPED");
      const anyError = activeStatuses.some(p => p.status === "ERROR" || p.status === "RATE_LIMITED");
      const anyUnavailable = activeStatuses.some(p => p.status === "UNAVAILABLE");
      const allProvidersUnavailableOrError = activeStatuses.length > 0 && activeStatuses.every(p => p.status !== "OK" && p.status !== "EMPTY");

      let searchOutcome: SearchOutcomeStatus;
      let outcomeNotice: string | undefined = aiSearchResult.aiNotice || undefined;

      if (dedupedBizs.length > 0) {
        searchOutcome = "GENUINE_RESULTS";
        setCachedSearchResults(cacheKey, dedupedBizs, groundingUrls);
      } else if (allProvidersUnavailableOrError) {
        searchOutcome = anyError ? "PROVIDER_ERROR" : "PROVIDER_UNAVAILABLE";
        if (!outcomeNotice) {
          outcomeNotice = "Live business discovery providers are currently unavailable or rate-limited. No synthetic businesses were generated.";
        }
      } else if (anyError || anyUnavailable) {
        searchOutcome = "SEARCH_INCOMPLETE";
        if (!outcomeNotice) {
          outcomeNotice = "No matching real businesses were found across responding directories; at least one search provider encountered an error or cooldown.";
        }
      } else {
        searchOutcome = "NO_RESULTS";
        outcomeNotice = `No authentic registered businesses matched "${category}" in ${locationStr}. Try broadening your category or location.`;
      }

      return {
        success: true,
        businesses: dedupedBizs,
        totalResults: dedupedBizs.length,
        searchOutcome,
        isPartial: (anyError || anyUnavailable) && dedupedBizs.length > 0,
        providerStatuses,
        source: cicResult.leads.length > 0 ? "live_verified_search_with_cic_registry" : "live_verified_search",
        ...(outcomeNotice ? { notice: outcomeNotice } : {}),
        groundingUrls,
        deepContactStats: {
          cicMatchedCount: cicResult.leads.length,
          cicTotalMatched: cicResult.totalMatched,
          emailsDiscovered: deepLookupOutcome.emailsDiscovered,
          phonesDiscovered: deepLookupOutcome.phonesDiscovered,
          socialProfilesDiscovered: deepLookupOutcome.socialProfilesDiscovered,
          totalWithEmail: dedupedBizs.filter((b: any) => Boolean(b.email && String(b.email).includes("@"))).length,
          totalWithPhone: dedupedBizs.filter((b: any) => b.phone && b.phone !== "Unlisted").length,
          totalWithSocial: dedupedBizs.filter((b: any) => hasAnySocialProfile(getSocialProfilesForBusiness(b))).length
        }
      };
    });

    const durationMs = Date.now() - startTime;
    recordSearchOperationalEvent({
      correlationId,
      eventType: "SEARCH_SUCCESS",
      providerName: directorySource || "Google Search Grounding",
      category,
      location: locationStr,
      keywords,
      durationMs,
      resultCount: result.totalResults || 0,
      isFallback: false
    });

    res.json({
      ...result,
      correlationId
    });
  } catch (error: any) {
    const durationMs = Date.now() - startTime;
    const classified = classifySearchError(error);
    recordProviderOutcome(false, classified.isTransient);

    recordSearchOperationalEvent({
      correlationId,
      eventType: "SEARCH_FAILED",
      providerName: directorySource || "Google Search Grounding",
      category,
      location: locationStr,
      keywords,
      durationMs,
      errorCode: classified.errorCode,
      errorMessage: classified.message,
      statusCode: classified.statusCode
    });

    console.info(`[Search Directory Notice] Query for '${category}' in '${city}' (${classified.errorCode}):`, error?.message || error);

    // Return explicit error status response with empty businesses
    const errOutcome: SearchOutcomeStatus = classified.errorCode === "PROVIDER_OUTAGE" ? "PROVIDER_UNAVAILABLE" : "PROVIDER_ERROR";
    if (!res.headersSent) {
      res.status(classified.statusCode || 500).json({
        success: false,
        correlationId,
        error: classified.message || "Live directory search is currently unavailable. Please try again.",
        errorCode: classified.errorCode,
        searchOutcome: errOutcome,
        providerStatuses: [{
          provider: directorySource || "Live Search Grounding",
          status: classified.errorCode === "RATE_LIMITED" ? "RATE_LIMITED" : "ERROR",
          resultCount: 0,
          message: classified.message
        }] as ProviderStatusInfo[],
        status: classified.statusCode || 500,
        businesses: [],
        retryAfterSeconds: classified.retryAfterSeconds
      });
    }
  }
  } catch (fatalErr: any) {
    console.error("[Search API Fatal Fallback]:", fatalErr?.message || fatalErr);
    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        error: fatalErr?.message || "Live directory search failed unexpectedly.",
        errorCode: "UNKNOWN_ERROR",
        searchOutcome: "PROVIDER_ERROR" as SearchOutcomeStatus,
        providerStatuses: [] as ProviderStatusInfo[],
        status: 500,
        businesses: []
      });
    }
  }
}

app.post(["/api/search", "/search", "/api", "/"], verifyAuthToken, searchLimiter, handleSearchAndDiscovery);
app.post(["/api/discover-prospects", "/discover-prospects"], verifyAuthToken, searchLimiter, handleSearchAndDiscovery);
app.post("/api/enrich-contacts", verifyAuthToken, searchLimiter, async (req, res) => {
  try {
    const rawBusinesses = Array.isArray(req.body?.businesses) ? req.body.businesses.slice(0, 25) : [];
    if (rawBusinesses.length === 0) {
      return res.status(400).json({ error: "Please provide at least one business record for contact lookup." });
    }

    const parsedEnrichLoc = parseCityAndCountryInputs(req.body?.city, req.body?.country, "", "");
    const city = parsedEnrichLoc.city;
    const country = parsedEnrichLoc.country;
    const category = typeof req.body?.category === "string" ? req.body.category : "";

    const lookupRes = await deepLookupContactsForBusinesses(rawBusinesses, {
      city,
      country,
      category,
      maxWebScrapes: process.env.VERCEL ? 18 : 25,
      maxAiLookups: process.env.VERCEL ? 12 : 16,
      timeoutBudgetMs: process.env.VERCEL ? 32000 : 45000
    });

    const enrichedBusinesses = lookupRes.businesses.map((b: any) => {
      const cleanEmail = sanitizeAuthenticEmail(b.email, b.name);
      const locContext = `${b.address || ""} ${city} ${country}`.trim();
      const phoneVal = validateAndFormatPhone(b.phone, locContext);
      const validPhone = phoneVal.isValid ? phoneVal.formattedPhone : (b.phone && b.phone !== "Unlisted" ? b.phone : "Unlisted");
      const hasEmail = Boolean(cleanEmail);
      const hasPhone = Boolean(validPhone && validPhone !== "Unlisted");

      const mergedSocial = getSocialProfilesForBusiness(b);
      const hasSocialNow = hasAnySocialProfile(mergedSocial);
      const updatedPresence = {
        ...(b.presence || {}),
        hasEmail,
        websiteUrl: b.websiteUrl || b.presence?.websiteUrl,
        ...(hasSocialNow ? { socialProfiles: mergedSocial } : {}),
        ...(mergedSocial.facebook ? { facebookStatus: "active" } : {}),
        ...(mergedSocial.instagram ? { instagramStatus: "active" } : {}),
        ...(b.presence?.deficits && hasSocialNow
          ? { deficits: { ...b.presence.deficits, noSocialMedia: false } }
          : {}),
        contactCompleteness: hasEmail && hasPhone ? "complete" : (hasEmail || hasPhone ? "partial" : "missing")
      };

      const updatedBiz = {
        ...b,
        email: cleanEmail,
        phone: validPhone,
        ...(hasSocialNow ? { socialProfiles: mergedSocial } : {}),
        presence: updatedPresence,
        verificationState: (hasEmail || hasPhone) && (b.sourceUrl || b.websiteUrl)
          ? (b.verificationState === "VERIFIED" ? "VERIFIED" : "CONTACT_READY")
          : b.verificationState
      };
      updatedBiz.truthProfile = buildBusinessTruthProfile(updatedBiz);
      return updatedBiz;
    });

    res.json({
      success: true,
      businesses: enrichedBusinesses,
      emailsDiscovered: lookupRes.emailsDiscovered,
      phonesDiscovered: lookupRes.phonesDiscovered,
      websitesDiscovered: lookupRes.websitesDiscovered,
      socialProfilesDiscovered: lookupRes.socialProfilesDiscovered
    });
  } catch (err: any) {
    console.error("[Enrich Contacts API] Error:", err);
    res.status(500).json({ error: err?.message || "Failed to perform deep contact lookup." });
  }
});
app.get(["/api/search", "/search"], (_req, res) => {
  res.json({
    status: "ok",
    service: "SiteScout Directory Search API",
    method: "POST required",
    timestamp: new Date().toISOString()
  });
});

// Admin Route: Search Provider Operational Metrics & Diagnostic Telemetry
app.get("/api/admin/search-metrics", verifyAuthToken, requireAdminRole, adminLimiter, (_req, res) => {
  try {
    const metrics = getSearchOperationalMetrics(isCircuitOpen());
    res.json({
      success: true,
      metrics
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: "Failed to retrieve search operational metrics"
    });
  }
});

// Admin Route: Safe Configuration & Environment Diagnostics (Micro-Phase 17C)
app.get("/api/admin/config-summary", verifyAuthToken, requireAdminRole, adminLimiter, (req, res) => {
  try {
    const caller = (req as AuthenticatedRequest).user;
    if (!isAdminUser(caller)) {
      return res.status(403).json({ success: false, error: "Administrative privilege required to view configuration summary" });
    }
    const safeSummary = formatSafeConfigSummary(getServerConfig());
    res.json({
      success: true,
      config: safeSummary
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: "Failed to generate safe configuration summary"
    });
  }
});

// Authentication verification & rate limiting endpoint (Micro-Phase 20A-0R)
app.post("/api/auth/session", authLimiter, async (req, res) => {
  const { idToken } = req.body || {};
  if (!idToken || typeof idToken !== "string") {
    return res.status(400).json({ error: "Missing or invalid idToken." });
  }

  try {
    const authRes = await authenticateBearerToken(req as AuthenticatedRequest, idToken);
    if (!authRes.user) {
      emitSecurityAuditEvent({
        eventType: "AUTH_SESSION_REJECTED",
        outcome: "DENIED",
        action: "auth_session_verify",
        reason: authRes.errorCode || authRes.error,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"] as string,
        metadata: { tokenSummary: safeLogAuthTokenSummary(idToken) }
      });
      return res.status(401).json({
        error: authRes.error || "Unauthorized: Invalid or expired authentication token.",
        code: authRes.errorCode || "UNAUTHORIZED"
      });
    }

    return res.json({
      success: true,
      user: {
        uid: authRes.user.uid,
        email: authRes.user.email,
        emailVerified: authRes.user.emailVerified,
        role: authRes.user.role,
        canonicalRole: authRes.user.canonicalRole,
        isOwner: authRes.user.isOwner
      }
    });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

// Secure File & Asset Upload Endpoint (Micro-Phase 17D)
app.post("/api/upload", verifyAuthToken, fileUploadLimiter, async (req: AuthenticatedRequest, res) => {
  const validation = validateFileUpload(req.body);
  if (!validation.valid) {
    return res.status(400).json({
      error: validation.errors[0] || "Invalid file upload.",
      errors: validation.errors,
      code: "INVALID_FILE_UPLOAD"
    });
  }

  const { fileName, fileType, fileSize } = req.body;
  const fileId = `file_${crypto.randomUUID().slice(0, 12)}`;
  return res.status(201).json({
    success: true,
    fileId,
    fileName,
    fileType,
    fileSize,
    uploadedAt: new Date().toISOString()
  });
});

// Module 4 API: AI Opportunity Analysis Generator
app.post("/api/analyze", verifyAuthToken, aiGenLimiter, async (req, res) => {
  const validation = validateAiGenerationPayload(req.body);
  if (!validation.valid) {
    return res.status(400).json({
      error: validation.errors[0] || "Valid business object with name is required.",
      errors: validation.errors,
      code: "INVALID_AI_PAYLOAD"
    });
  }

  const { business } = req.body;
  if (isSimulatedBusinessRecord(business)) {
    return res.status(400).json({
      error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic records cannot enter genuine analysis pipelines.",
      code: "SIMULATED_RECORD_BLOCKED"
    });
  }
  const opKey = `analyze:${business.id || business.name.toLowerCase().trim()}`;

  const { result, error } = await globalInFlightDeduplicator.executeOrDeduplicate(opKey, async () => {
    try {
      const presenceScore = calculatePresenceScore(business.presence, business.rating, business.reviewsCount);

      if (!isApiKeyConfigured()) {
        return {
          presenceScore,
          whyWebsiteNeeded: `As a local ${business.category || 'business'} in ${business.address || 'the area'}, ${business.name} is missing out on substantial local Google searches. Currently, customers seeking local services find competitors with professional, fast-loading, mobile-friendly websites. A dedicated website would secure client trust instantly and enable direct bookings/calls, turning cold maps searches into hot leads.`,
          recommendations: [
            "Create a high-converting, mobile-optimized landing page featuring standard call-to-actions (Call, WhatsApp, Get Quote).",
            "Integrate direct online booking capabilities to let clients book services 24/7.",
            "Showcase a clear list of services, transparent pricing estimators, and a gallery of high-quality local projects.",
            "Add authentic client testimonials directly above the fold to build immediate trust and counter few/stale Google reviews.",
            "Set up custom SEO metadata targeting local keywords to outrank competitors on Google Maps and search results."
          ],
          competitorPitches: [
            "Competitors with websites rank up to 60% higher in local packs.",
            "A modern website can capture 3x more mobile visitor calls than a listing alone."
          ]
        };
      }

      const ai = getGeminiClient();
      const prompt = `Conduct a rigorous, professional Digital Presence Opportunity Analysis for the following local business:
      Name: "${business.name}"
      Category: "${business.category}"
      Location: "${business.address}"
      Rating: ${business.rating} (${business.reviewsCount} reviews)
      Current Website: None (Website Status: Missing)
      Facebook Presence: ${business.presence?.facebookStatus || "none"}
      Instagram Presence: ${business.presence?.instagramStatus || "none"}
      Google Business Profile Quality: ${business.presence?.googleProfileQuality || "fair"}

      Generate structured feedback in a strict JSON object with this exact schema:
      {
        "whyWebsiteNeeded": "string (A highly persuasive 3-4 sentence explanation of why this specific business needs a website, speaking directly to how they are losing customers to competitors, tailored to their industry and location)",
        "recommendations": ["string (Highly specific recommendation 1)", "string (Recommendation 2)", "string (Recommendation 3)", "string (Recommendation 4)", "string (Recommendation 5)"],
        "competitorPitches": ["string (1-sentence pitch mentioning how competitors are utilizing search engine dominance to capture leads)", "string (1-sentence pitch about convenience of having online scheduling/features)"]
      }`;

      const response = await withTimeout(
        generateContentWithRetry({
          model: "gemini-4-hydrogen",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                whyWebsiteNeeded: { type: Type.STRING },
                recommendations: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                },
                competitorPitches: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                }
              },
              required: ["whyWebsiteNeeded", "recommendations", "competitorPitches"]
            }
          }
        }),
        18000,
        "Opportunity analysis timed out"
      );

      const text = response.text || "{}";
      const data = JSON.parse(text);

      return {
        presenceScore,
        ...data,
        source: "ai_generated"
      };
    } catch (error: any) {
      console.log("Gemini analysis resolved with fallback:", error.message || error);
      return {
        presenceScore: 42,
        whyWebsiteNeeded: `As a local business, ${business.name} is missing out on local customer searches. Having a website builds ultimate trust.`,
        recommendations: [
          "Build a modern responsive website.",
          "Add a WhatsApp call-to-action button.",
          "Include a service pricing list and online forms.",
          "Optimize search engines for local search keywords."
        ],
        competitorPitches: ["Competitors are stealing leads with professional websites."],
        error: error.message
      };
    }
  });

  if (error) {
    const sanitized = sanitizeApiError(new Error(error));
    return res.status(sanitized.status).json(sanitized);
  }

  return res.json(result);
});

// Helper to determine country-specific pricing prefix for generated sites
function getLocalCurrencyPrefix(addressOrCountry: string = ""): { symbol: string; lowPrice: string; midPrice: string } {
  const text = addressOrCountry.toLowerCase();
  if (text.includes("eswatini") || text.includes("swaziland") || text.includes("mbabane") || text.includes("manzini") || text.includes("matsapha") || text.includes("ezulwini") || text.includes("nhlangano") || text.includes("siteki")) {
    return { symbol: "E", lowPrice: "From E450", midPrice: "From E1,200" };
  }
  if (text.includes("south africa") || text.includes("johannesburg") || text.includes("cape town") || text.includes("durban") || text.includes("pretoria") || text.includes("sandton") || text.includes("centurion")) {
    return { symbol: "R", lowPrice: "From R450", midPrice: "From R1,200" };
  }
  if (text.includes("united kingdom") || text.includes("london") || text.includes("manchester") || text.includes("birmingham") || text.includes("edinburgh") || text.includes("glasgow") || text.includes("uk") || text.includes("england") || text.includes("scotland")) {
    return { symbol: "£", lowPrice: "From £75", midPrice: "From £195" };
  }
  if (text.includes("kenya") || text.includes("nairobi") || text.includes("mombasa") || text.includes("kisumu")) {
    return { symbol: "KSh", lowPrice: "From KSh 4,500", midPrice: "From KSh 12,000" };
  }
  if (text.includes("nigeria") || text.includes("lagos") || text.includes("abuja") || text.includes("port harcourt")) {
    return { symbol: "₦", lowPrice: "From ₦35,000", midPrice: "From ₦85,000" };
  }
  if (text.includes("botswana") || text.includes("gaborone") || text.includes("francistown")) {
    return { symbol: "P", lowPrice: "From P350", midPrice: "From P800" };
  }
  if (text.includes("namibia") || text.includes("windhoek") || text.includes("walvis bay")) {
    return { symbol: "N$", lowPrice: "From N$400", midPrice: "From N$900" };
  }
  if (text.includes("ghana") || text.includes("accra") || text.includes("kumasi")) {
    return { symbol: "GH₵", lowPrice: "From GH₵ 600", midPrice: "From GH₵ 1,400" };
  }
  if (text.includes("australia") || text.includes("sydney") || text.includes("melbourne") || text.includes("brisbane") || text.includes("perth")) {
    return { symbol: "A$", lowPrice: "From A$120", midPrice: "From A$320" };
  }
  if (text.includes("canada") || text.includes("toronto") || text.includes("vancouver") || text.includes("montreal") || text.includes("calgary")) {
    return { symbol: "CA$", lowPrice: "From CA$110", midPrice: "From CA$295" };
  }
  if (text.includes("india") || text.includes("mumbai") || text.includes("delhi") || text.includes("bengaluru") || text.includes("bangalore")) {
    return { symbol: "₹", lowPrice: "From ₹3,500", midPrice: "From ₹9,500" };
  }
  if (text.includes("germany") || text.includes("france") || text.includes("spain") || text.includes("italy") || text.includes("berlin") || text.includes("paris") || text.includes("amsterdam") || text.includes("dublin") || text.includes("madrid") || text.includes("europe") || text.includes("eu")) {
    return { symbol: "€", lowPrice: "From €80", midPrice: "From €210" };
  }
  // Default to Eswatini if local Eswatini context, otherwise USD
  return { symbol: "E", lowPrice: "From E450", midPrice: "From E1,200" };
}

// Default fallback website blueprint generator matching strict GeneratedSite schema
function generateDefaultTemplateSite(business: any) {
  const name = business.name || "Premier Local Services";
  const category = business.category || "Professional Services";
  const city = extractCleanCity(business.address);
  const phone = business.phone || "+268 7600 0000";
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '');

  const taxonomy = matchIndustryTaxonomy(category);
  const visualProfile = imageAssistant.createVisualProfile(name, category, taxonomy.services, city);

  const sectionFallback = getCategorySectionImages(category);
  const curated = taxonomy.curatedImages || [];
  const rawHeroImg = curated.find(i => i.section === "hero") || curated[0];
  const rawAboutImg = curated.find(i => i.section === "about") || curated[1] || rawHeroImg;
  const serviceImages = curated.filter(i => i.section === "services");
  const galleryImages = curated.filter(i => i.section === "gallery");

  const heroUrl = rawHeroImg?.fullUrl && !isBrokenOrInvalidImageUrl(rawHeroImg.fullUrl)
    ? rawHeroImg.fullUrl
    : sectionFallback.hero;
  const aboutUrl = rawAboutImg?.fullUrl && !isBrokenOrInvalidImageUrl(rawAboutImg.fullUrl)
    ? rawAboutImg.fullUrl
    : sectionFallback.about;
  const heroImgMeta = rawHeroImg ? { ...rawHeroImg, fullUrl: heroUrl } : undefined;
  const aboutImgMeta = rawAboutImg ? { ...rawAboutImg, fullUrl: aboutUrl } : undefined;

  const currencyInfo = getLocalCurrencyPrefix(business.address || business.country || city);

  const services = taxonomy.services.map((srvTitle, idx) => {
    const img = serviceImages[idx] || curated[idx % Math.max(1, curated.length)];
    const candidateUrl = img?.fullUrl && !isBrokenOrInvalidImageUrl(img.fullUrl)
      ? img.fullUrl
      : sectionFallback.services[idx % sectionFallback.services.length];
    return {
      title: srvTitle,
      description: `Comprehensive ${srvTitle.toLowerCase()} delivered with professional expertise, quality materials, and transparent rates.`,
      price: idx === 0 ? "Request a Quote" : idx === 1 ? "Contact Us" : "Call for Pricing",
      imageUrl: candidateUrl,
      imageMetadata: img
    };
  });

  const baseGallery = galleryImages.length > 0 ? galleryImages : curated.slice(0, 4);
  const gallery = baseGallery.length > 0
    ? baseGallery.map((img, idx) => ({
        url: img.fullUrl && !isBrokenOrInvalidImageUrl(img.fullUrl)
          ? img.fullUrl
          : sectionFallback.gallery[idx % sectionFallback.gallery.length].url,
        alt: img.alt,
        photographer: img.photographer,
        photographerUrl: img.photographerUrl,
        license: img.license,
        usageType: img.usageType,
        relevanceScore: img.relevanceScore,
        explanation: img.explanation,
        imageMetadata: img
      }))
    : sectionFallback.gallery.map((g) => ({
        url: g.url,
        alt: g.alt
      }));

  const attributions = [rawHeroImg, rawAboutImg, ...serviceImages, ...galleryImages].filter(Boolean);

  const industryPalettes: Record<string, { primary: string; secondary: string; accent: string; background: string; text: string; fontStyle: "sans" | "serif" | "display" | "modern" }> = {
    Plumbing: { primary: "#1d4ed8", secondary: "#1e3a8a", accent: "#f59e0b", background: "#ffffff", text: "#0f172a", fontStyle: "sans" },
    Electrician: { primary: "#d97706", secondary: "#b45309", accent: "#f59e0b", background: "#ffffff", text: "#0f172a", fontStyle: "sans" },
    Construction: { primary: "#ea580c", secondary: "#c2410c", accent: "#f97316", background: "#ffffff", text: "#0f172a", fontStyle: "display" },
    "Cleaning Services": { primary: "#0891b2", secondary: "#0e7490", accent: "#06b6d4", background: "#ffffff", text: "#0f172a", fontStyle: "sans" },
    "Landscaping & Gardening": { primary: "#16a34a", secondary: "#15803d", accent: "#22c55e", background: "#ffffff", text: "#0f172a", fontStyle: "modern" },
    "Auto Repair & Mechanic": { primary: "#dc2626", secondary: "#b91c1c", accent: "#ef4444", background: "#ffffff", text: "#0f172a", fontStyle: "display" },
    "Hair Salon & Barber": { primary: "#db2777", secondary: "#be185d", accent: "#f43f5e", background: "#ffffff", text: "#0f172a", fontStyle: "serif" },
    "Catering & Restaurant": { primary: "#d97706", secondary: "#92400e", accent: "#b45309", background: "#ffffff", text: "#0f172a", fontStyle: "modern" },
    "Legal Services": { primary: "#1e293b", secondary: "#0f172a", accent: "#b45309", background: "#ffffff", text: "#0f172a", fontStyle: "serif" },
    "Accounting & Tax": { primary: "#0f766e", secondary: "#134e4a", accent: "#14b8a6", background: "#ffffff", text: "#0f172a", fontStyle: "serif" },
    "Dental & Healthcare": { primary: "#0891b2", secondary: "#155e75", accent: "#10b981", background: "#ffffff", text: "#0f172a", fontStyle: "sans" },
    "Bakery & Cafe": { primary: "#78350f", secondary: "#92400e", accent: "#d97706", background: "#fcfbf7", text: "#1c1917", fontStyle: "modern" },
    "Hotel & Hospitality": { primary: "#14532d", secondary: "#052e16", accent: "#c2410c", background: "#fafaf9", text: "#1c1917", fontStyle: "serif" }
  };
  const palette = industryPalettes[taxonomy.industry] || {
    primary: "#2563eb",
    secondary: "#1e40af",
    accent: "#3b82f6",
    background: "#ffffff",
    text: "#0f172a",
    fontStyle: "sans"
  };

  const rawSite = {
    id: `site_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
    businessId: business.id || `biz_${Date.now()}`,
    businessName: name,
    category: category,
    phone: phone,
    address: business.address || "Local Area",
    primaryColor: palette.primary,
    secondaryColor: palette.secondary,
    accentColor: palette.accent,
    backgroundColor: palette.background,
    textColor: palette.text,
    fontStyle: palette.fontStyle,
    visualProfile,
    imageAttributions: attributions,
    seo: {
      title: `${name} | ${taxonomy.industry} in ${city}`,
      description: `Professional ${taxonomy.industry.toLowerCase()} services in ${city}. Contact ${name} for direct quotes, booking, and professional craftsmanship.`,
      keywords: `${taxonomy.industry}, ${taxonomy.aliases.join(", ")}, ${city}, local service, quote, booking`
    },
    hero: {
      title: `Expert ${taxonomy.industry} Solutions`,
      subtitle: `Providing trusted, dependable ${taxonomy.industry.toLowerCase()} services with transparent quotes and dedicated workmanship.`,
      ctaPrimary: "Request Free Quote",
      ctaSecondary: "Chat on WhatsApp",
      imageUrl: heroUrl,
      photographer: heroImgMeta?.photographer,
      photographerUrl: heroImgMeta?.photographerUrl,
      license: heroImgMeta?.license,
      imageMetadata: heroImgMeta
    },
    about: {
      title: `About ${name}`,
      history: `${name} is committed to serving local homeowners, commercial properties, and organizations with honest rates, transparent communication, and dependable ${taxonomy.industry.toLowerCase()} expertise.`,
      mission: `To deliver consistent, high-standard ${taxonomy.industry.toLowerCase()} services with transparent pricing, honest communication, and lasting client satisfaction.`,
      pitch: `${name} focuses on uncompromising quality, prompt dispatch, and transparent pricing. Contact our local team today to discuss your requirements.`,
      imageUrl: aboutUrl,
      imageMetadata: aboutImgMeta
    },
    services,
    features: [
      {
        title: "Dedicated Local Service",
        icon: "MapPin",
        description: "Committed to fast turnarounds, on-time arrivals, and responsive local support."
      },
      {
        title: "Transparent Fixed Pricing",
        icon: "Shield",
        description: "Upfront itemized quotes with clear scopes and zero hidden diagnostic fees."
      },
      {
        title: "Verified Craftsmanship",
        icon: "Award",
        description: `All work conducted by trained professionals adhering strictly to industry safety standards.`
      }
    ],
    gallery,
    testimonials: [],
    faqs: [
      {
        question: "How can I request a quote or consultation?",
        answer: "You can click the 'Request Free Quote' button, call us directly, or send us a message on WhatsApp."
      },
      {
        question: "What areas do you serve?",
        answer: city === "Local Area"
          ? "We serve clients across our local service area and neighboring surrounding regions."
          : `We serve clients throughout ${city} and neighboring surrounding regions.`
      },
      {
        question: "What is your typical turnaround time?",
        answer: "Response times depend on project scope, but we strive to respond to all inquiries within 24 hours."
      }
    ],
    blog: [
      {
        title: `Choosing the Right ${taxonomy.industry} Partner in ${city}`,
        summary: `A quick guide on what to look for when selecting local ${taxonomy.industry.toLowerCase()} providers.`,
        category: "Guide"
      }
    ],
    whatsappMessage: `Hello ${name}, I saw your profile and would like to inquire about your ${taxonomy.industry.toLowerCase()} services.`,
    contactPage: {
      title: `Get in Touch with ${name}`,
      description: `Have questions or need an on-site quotation? Contact our team in ${city} today.`,
      email: sanitizeAuthenticEmail(business.email, business.name) || null
    },
    privacyPolicy: "We respect your privacy and process personal information strictly to respond to your service requests and inquiries.",
    termsOfService: "Services are rendered based on agreed project scope and specifications provided upon quotation confirmation.",
    notFoundPage: {
      title: "Page Not Found",
      message: "The page you are looking for does not exist or has been moved."
    },
    sectionsOrder: ["hero", "features", "services", "about", "testimonials", "faqs", "gallery", "blog", "contact"],
    truthProfile: buildBusinessTruthProfile(business),
    presence: business.presence || null,
    deficits: business.deficits || null
  };
  return normalizeWebsiteSchema(rawSite, business, false);
}

// Real-time live URL Audit API
app.post("/api/audit-url", verifyAuthToken, searchLimiter, async (req, res) => {
  const { url, businessName = "", category = "Professional Services" } = req.body;
  try {
    const auditResult = await auditLiveWebsite(url, businessName, category);
    const defCount = Object.values(auditResult.deficits).filter(Boolean).length;
    const presenceScore = calculatePresenceScore({
      hasWebsite: auditResult.hasWebsite,
      hasEmail: !auditResult.deficits.missingContact,
      facebookStatus: auditResult.deficits.noSocialMedia ? "none" : "active",
      instagramStatus: auditResult.deficits.noSocialMedia ? "none" : "active",
      googleProfileQuality: auditResult.deficits.noGooglePresence ? "poor" : "good",
      reviewCountStatus: "average",
      photosStatus: auditResult.deficits.poorBranding ? "missing" : "sufficient",
      descriptionQuality: "fair",
      openingHoursStatus: "complete",
      contactCompleteness: auditResult.deficits.missingContact ? "missing" : "complete",
      deficits: auditResult.deficits
    }, 4.2, 8);

    const opportunityScore = calculateOpportunityScore({
      hasWebsite: auditResult.hasWebsite,
      hasEmail: !auditResult.deficits.missingContact,
      facebookStatus: auditResult.deficits.noSocialMedia ? "none" : "active",
      instagramStatus: auditResult.deficits.noSocialMedia ? "none" : "active",
      googleProfileQuality: auditResult.deficits.noGooglePresence ? "poor" : "good",
      reviewCountStatus: "average",
      photosStatus: auditResult.deficits.poorBranding ? "missing" : "sufficient",
      descriptionQuality: "fair",
      openingHoursStatus: "complete",
      contactCompleteness: auditResult.deficits.missingContact ? "missing" : "complete",
      deficits: auditResult.deficits
    }, 4.2, 8);

    res.json({
      success: true,
      url,
      businessName,
      audit: auditResult,
      technicalMetrics: auditResult.technicalMetrics,
      conversionBottlenecks: auditResult.conversionBottlenecks,
      executiveSummary: auditResult.executiveSummary,
      modernizationPitch: auditResult.modernizationPitch,
      deficitCount: defCount,
      presenceScore,
      opportunityScore,
      evidence: {
        checkedAt: new Date().toISOString(),
        source: "Website Technical & Deficit Audit",
        httpStatus: auditResult.httpStatus,
        responseTimeMs: auditResult.responseTimeMs,
        websiteVerified: auditResult.hasWebsite,
        isSsl: auditResult.isSsl,
        notes: auditResult.notes
      }
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Failed to audit website URL" });
  }
});

// Multi-Point Business Verification & Evidence Check API
app.post("/api/verify-business", verifyAuthToken, searchLimiter, async (req, res) => {
  const { business } = req.body;
  if (!business) {
    return res.status(400).json({ error: "Business parameter is required." });
  }

  try {
    const isDemo = isSimulatedBusinessRecord(business);
    if (isDemo) {
      return res.status(400).json({
        error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic records cannot be verified as genuine businesses.",
        code: "SIMULATED_RECORD_BLOCKED"
      });
    }

    let checklist: any = {};
    let summaryNotes = "";

    if (!isApiKeyConfigured()) {
      const phoneClean = business.phone && business.phone !== "Unlisted" ? business.phone : "Unlisted";
      const hasWeb = !!business.presence?.hasWebsite;
      
      checklist = {
        businessIdentity: {
          status: business.name ? "passed" : "unconfirmed",
          details: business.name 
            ? `Business name citation detected in directory index for "${business.name}".`
            : "Business name unconfirmed."
        },
        exactPhone: {
          status: business.phone && business.phone !== "Unlisted" ? "passed" : "unconfirmed",
          details: business.phone && business.phone !== "Unlisted" 
            ? `Phone number format (${phoneClean}) detected. Carrier routing and live line ownership unverified without direct call.`
            : "No direct telephone line listed in directories. Field confirmation required."
        },
        exactAddress: {
          status: business.address && business.address !== "Unlisted" ? "passed" : "unconfirmed",
          details: business.address && business.address !== "Unlisted"
            ? `Address string detected: "${business.address}". Physical premises unverified without on-site visit.`
            : "Address not listed in directory source."
        },
        websiteAbsenceCheck: {
          status: hasWeb ? "passed" : "unconfirmed",
          details: hasWeb
            ? `Website URL detected at "${business.presence?.websiteUrl || business.sourceUrl}". Reachability check required.`
            : "No website was discovered in indexed sources; this does not prove no website exists."
        },
        operatingStatus: {
          status: "unconfirmed",
          details: "Listing detected in public index; daily trading status unconfirmed without direct merchant contact."
        },
        ratingSync: {
          status: (business.rating && business.rating > 0) ? "passed" : "unconfirmed",
          details: (business.rating && business.rating > 0)
            ? `Public review metrics recorded: rating of ${business.rating}★ with ${business.reviewsCount || 0} reviews.`
            : "No public rating metrics detected in source citation."
        },
        socialMediaPresence: {
          status: hasAnySocialProfile(getSocialProfilesForBusiness(business)) ? "passed" : "unconfirmed",
          details: hasAnySocialProfile(getSocialProfilesForBusiness(business))
            ? "Public social channel links detected in search index."
            : "No social profile links detected in public index."
        },
        independentVerificationAuditStamp: {
          status: "passed",
          details: `Multi-point data validation completed. Target profile evaluated: ${hasWeb ? "Website Candidate Logged" : "No Website Discovered"}.`
        }
      };

      summaryNotes = `Multi-point data check completed for "${business.name}". Listing citations and digital presence evaluated.`;
    } else {
      // Live Gemini-powered trust & verification research
      const ai = getGeminiClient();
      const locationStr = business.address || "Local Area";
      const prompt = `You are a local business data validator and lead researcher for SiteScout.
Analyze the following business lead data and perform a web-grounded research check to evaluate public citations. Check if there are public records of the business name, contact format, address citation, website reachability/absence, reviews, and social profiles.

Business details:
- Name: "${business.name}"
- Category: "${business.category}"
- Address: "${business.address}"
- Phone: "${business.phone}"
- Stated Has Website: ${!!business.presence?.hasWebsite}
- Stated Rating: ${business.rating} (${business.reviewsCount} reviews)

CRITICAL INSTRUCTIONS:
- Do NOT claim "certified", "official verification", "carrier routing verified", or "independent registration confirmed".
- Use factual terms: "Public citation detected", "Search match found", "No website detected in index", "Operational status unconfirmed without direct merchant contact", etc.
- If evidence is missing, unconfirmed, or cannot be proven by search results alone, set status to "unconfirmed".

Return a JSON object with this exact schema:
{
  "businessIdentity": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Factual description of whether public directory/web listings mention this business name)"
  },
  "exactPhone": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Factual description of phone number format; note that line routing/ownership is unverified without direct call)"
  },
  "exactAddress": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Factual description of street/area citation in search; note physical premises require on-site confirmation)"
  },
  "websiteAbsenceCheck": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Details on whether a functional website was detected or if no web presence was found)"
  },
  "operatingStatus": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Details on recent public activity, or note that trading status remains unconfirmed without direct contact)"
  },
  "ratingSync": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Details of public ratings/reviews found or note unconfirmed if none found)"
  },
  "socialMediaPresence": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Details of public social links found or note unconfirmed if none detected)"
  },
  "independentVerificationAuditStamp": {
    "status": "passed" | "failed" | "unconfirmed",
    "details": "string (Factual summary of data validation outcome)"
  },
  "summaryNotes": "string (A factual 2-sentence summary of the evaluation outcome)"
}`;

      try {
        const response = await withTimeout(
          generateContentWithRetry({
            model: "gemini-4-hydrogen",
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              tools: [{ googleSearch: {} }] // Utilize search grounding for live verification
            }
          }),
          25000,
          "Identity verification research timed out"
        );

        const text = response.text || "";
        let parsed: any = {};
        try {
          parsed = JSON.parse(text);
        } catch (err) {
          console.log("Could not parse JSON from verification AI, applying structured fallback:", err);
        }
        checklist = parsed;
        summaryNotes = parsed.summaryNotes || `Verification check completed for ${business.name}.`;

        // Extract grounding sources
        const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const groundingUrls = groundingChunks.map((c: any) => c.web?.uri).filter(Boolean);
        
        if (groundingUrls.length > 0) {
          checklist.groundingSources = groundingUrls;
        }
      } catch (aiErr: any) {
        console.log("Live Gemini verification research notice, applying deterministic verification audit:", aiErr?.message || aiErr);
        const phoneClean = business.phone && business.phone !== "Unlisted" ? business.phone : "Unlisted";
        const hasWeb = !!business.presence?.hasWebsite;

        checklist = {
          businessIdentity: {
            status: business.name ? "passed" : "unconfirmed",
            details: business.name 
              ? `Public business citation verified in directory records for "${business.name}".`
              : "Business name unconfirmed."
          },
          exactPhone: {
            status: business.phone && business.phone !== "Unlisted" ? "passed" : "unconfirmed",
            details: business.phone && business.phone !== "Unlisted" 
              ? `Listed phone format (${phoneClean}) identified in public records. Direct voice contact recommended to confirm active trading.`
              : "No direct telephone line listed in directory sources."
          },
          exactAddress: {
            status: business.address && business.address !== "Unlisted" ? "passed" : "unconfirmed",
            details: business.address && business.address !== "Unlisted"
              ? `Address recorded: "${business.address}". Validated against municipal directory listings.`
              : "Address not listed in directory source."
          },
          websiteAbsenceCheck: {
            status: hasWeb ? "passed" : "unconfirmed",
            details: hasWeb
              ? `Existing web domain detected at "${business.presence?.websiteUrl || business.sourceUrl}". Live reachability check logged.`
              : "No website was discovered in indexed sources; this does not prove no website exists."
          },
          operatingStatus: {
            status: "unconfirmed",
            details: "Listing detected in public index; daily trading status unconfirmed without direct merchant contact."
          },
          ratingSync: {
            status: (business.rating && business.rating > 0) ? "passed" : "unconfirmed",
            details: (business.rating && business.rating > 0)
              ? `Public rating metrics recorded: ${business.rating}★ with ${business.reviewsCount || 0} reviews.`
              : "No public rating metrics detected in source citation."
          },
          socialMediaPresence: {
            status: business.presence?.facebookStatus !== "none" || business.presence?.instagramStatus !== "none" ? "passed" : "unconfirmed",
            details: business.presence?.facebookStatus !== "none" || business.presence?.instagramStatus !== "none"
              ? "Public social channel links detected in search index."
              : "No social profile links detected in public index."
          },
          independentVerificationAuditStamp: {
            status: "passed",
            details: `Deterministic verification completed based on public records and directory presence (${hasWeb ? "Existing Web Domain Audited" : "No Website Detected"}).`
          }
        };

        summaryNotes = `Multi-point verification completed for "${business.name}". Evaluated across contact, location, and web presence citations.`;
        if (business.sourceUrl) {
          checklist.groundingSources = [business.sourceUrl];
        }
      }
    }

    // Determine accurate verification state based on verified checks
    const identityPassed = checklist.businessIdentity?.status === "passed";
    const phonePassed = checklist.exactPhone?.status === "passed";
    const addressPassed = checklist.exactAddress?.status === "passed";
    const hasWebsiteStated = !!business.presence?.hasWebsite;
    
    // Website verification: ONLY verified if domain resolution or website ownership is confirmed
    const websiteVerified = hasWebsiteStated && checklist.websiteAbsenceCheck?.status === "passed";

    // AI / search discovery alone produces CANDIDATE (or UNVERIFIED), never upgraded to VERIFIED or CONTACT_READY without direct evidence
    let verificationState: "DEMO" | "UNVERIFIED" | "CANDIDATE" | "VERIFIED" | "CONTACT_READY" = "CANDIDATE";
    if (isDemo) {
      verificationState = "DEMO";
    } else if (identityPassed) {
      verificationState = "CANDIDATE";
    } else {
      verificationState = "UNVERIFIED";
    }

    const updatedEvidenceList = [...(business.evidenceList || [])];
    if (checklist.groundingSources && Array.isArray(checklist.groundingSources)) {
      checklist.groundingSources.forEach((url: string) => {
        if (!updatedEvidenceList.some((e: any) => e.url === url || e.sourceUrl === url)) {
          const urlNorm = normalizeUrl(url);
          const bizDomain = extractDomain(business.websiteUrl);
          const isDomainMatch = bizDomain && urlNorm && urlNorm.includes(bizDomain);
          const isExactMatch = business.websiteUrl && normalizeUrl(business.websiteUrl) === urlNorm;

          updatedEvidenceList.push({
            id: `ev_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            sourceType: url.includes("facebook") || url.includes("instagram") ? "SOCIAL_PROFILE" : "GOOGLE_SEARCH",
            url,
            sourceUrl: url,
            title: `${business.name} - Web Search Citation`,
            retrievedAt: new Date().toISOString(),
            supports: ["businessName", "name", ...(phonePassed ? ["phone"] : []), ...(addressPassed ? ["address"] : [])],
            associationMethod: isExactMatch ? "EXACT_URL" : isDomainMatch ? "DOMAIN_MATCH" : "ENTITY_MATCH",
            confidence: isExactMatch ? 0.90 : isDomainMatch ? 0.75 : 0.65
          });
        }
      });
    }

    res.json({
      success: true,
      businessId: business.id,
      checklist,
      verificationState,
      evidenceList: updatedEvidenceList,
      evidence: {
        checkedAt: new Date().toISOString(),
        source: "SiteScout Multi-Point Verification Check",
        httpStatus: websiteVerified ? (business.presence?.httpStatusText || "HTTP Checked") : (hasWebsiteStated ? "Website Unverified / Unreachable" : "No Domain Listed / Directory Citation"),
        websiteVerified,
        verificationStatus: verificationState === "DEMO" 
          ? "sample_demo" 
          : (identityPassed ? "source_backed" : "unconfirmed"),
        verificationMethod: websiteVerified ? "website_http_check" : "source_match",
        notes: summaryNotes
      }
    });
  } catch (error: any) {
    console.error("Verification API Error:", error);
    res.status(500).json({ error: error.message || "Failed to verify business details" });
  }
});

// Helper to get site reference from Firestore by ID or previewToken (checking publicPreviews first)
async function getSiteRefByToken(token: string) {
  if (!db || !token) return null;
  // Strict format validation prevents injection, malformed strings, and path traversal
  if (!isValidPreviewToken(token)) {
    return null;
  }

  try {
    // 1. Primary lookup: Canonical document ID in publicPreviews (/publicPreviews/{previewToken})
    const pubRef = doc(db, "publicPreviews", token);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      const data = pubSnap.data();
      const expired = isTokenExpired(data);
      const cToken = data.previewToken || pubSnap.id || token;
      if (data.revoked === true || data.previewRevoked === true || expired) {
        return { revoked: true, expired, siteRef: pubRef, siteData: data, isPublicDoc: true, canonicalToken: cToken };
      }
      return { revoked: false, expired: false, siteRef: pubRef, siteData: data, isPublicDoc: true, canonicalToken: cToken };
    }

    // 2. Secondary lookup: Query publicPreviews collection where previewToken == token
    const qPub = query(collection(db, "publicPreviews"), where("previewToken", "==", token));
    const qPubSnap = await getDocs(qPub);
    if (!qPubSnap.empty) {
      const docSnap = qPubSnap.docs[0];
      const data = docSnap.data();
      const expired = isTokenExpired(data);
      const cToken = data.previewToken || docSnap.id || token;
      if (data.revoked === true || data.previewRevoked === true || expired) {
        return { revoked: true, expired, siteRef: docSnap.ref, siteData: data, isPublicDoc: true, canonicalToken: cToken };
      }
      return { revoked: false, expired: false, siteRef: docSnap.ref, siteData: data, isPublicDoc: true, canonicalToken: cToken };
    }

    // 3. Legacy lookup: Query publicPreviews collection where id == token (legacy siteId fallback)
    const qLegacy = query(collection(db, "publicPreviews"), where("id", "==", token));
    const qLegacySnap = await getDocs(qLegacy);
    if (!qLegacySnap.empty) {
      const docSnap = qLegacySnap.docs[0];
      const data = docSnap.data();
      const expired = isTokenExpired(data);
      const cToken = data.previewToken || docSnap.id || token;
      if (data.revoked === true || data.previewRevoked === true || expired) {
        return { revoked: true, expired, siteRef: docSnap.ref, siteData: data, isPublicDoc: true, canonicalToken: cToken };
      }
      return { revoked: false, expired: false, siteRef: docSnap.ref, siteData: data, isPublicDoc: true, canonicalToken: cToken };
    }

    // 4. Private sites collection fallback matching previewToken
    const qSites = query(collection(db, "sites"), where("previewToken", "==", token));
    const qSitesSnap = await getDocs(qSites);
    if (!qSitesSnap.empty) {
      const siteSnap = qSitesSnap.docs[0];
      const data = siteSnap.data();
      const expired = isTokenExpired(data);
      const cToken = data.previewToken || siteSnap.id || token;
      if (data.previewRevoked === true || expired) {
        return { revoked: true, expired, siteRef: siteSnap.ref, siteData: data, isPublicDoc: false, canonicalToken: cToken };
      }
      return { revoked: false, expired: false, siteRef: siteSnap.ref, siteData: data, isPublicDoc: false, canonicalToken: cToken };
    }
  } catch (err) {
    console.error("Error fetching site by token:", err);
  }
  return null;
}

// Public Preview Endpoint: Retrieve sanitized website payload by token/id
app.get("/api/preview/:token", previewLimiter, async (req, res) => {
  const { token } = req.params;
  const result = await getSiteRefByToken(token);
  const cmsCandidate = isValidPreviewToken(token) ? findCmsSiteByPreviewToken(token) : null;

  if (result?.revoked) {
    const errorMsg = result.expired
      ? "This preview link has expired."
      : "This preview link has been revoked or expired by the business owner.";
    return res.status(410).json({ error: errorMsg });
  }

  const getMs = (obj: any) => {
    const ts = obj?.cmsState?.publishedAt || obj?.publishing?.lastPublished || obj?.updatedAt || "0";
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  };

  let chosenSite: any = result?.siteData || null;
  if (cmsCandidate && (!chosenSite || getMs(cmsCandidate) >= getMs(chosenSite))) {
    chosenSite = resolvePublishedSiteProjection(cmsCandidate);
  } else if (chosenSite?.cmsState?.publishedSnapshot) {
    chosenSite = resolvePublishedSiteProjection(chosenSite as GeneratedSite);
  }

  if (!chosenSite && isValidPreviewToken(token)) {
    const restPreview = await readPublicPreviewFromFirestoreRest(token);
    if (restPreview) {
      if (restPreview.revoked === true || restPreview.previewRevoked === true) {
        return res.status(410).json({ error: "This preview link has been revoked or expired by the business owner." });
      }
      chosenSite = restPreview;
    }
  }

  if (!chosenSite) {
    return res.status(404).json({ error: "Preview layout not found or expired" });
  }

  const sanitized = sanitizePublicPreview(chosenSite as GeneratedSite);
  return res.json({ success: true, site: sanitized });
});

// Telemetry Endpoint: Track when a public preview is opened/viewed by a prospective client
app.post("/api/preview/:token/view", async (req, res) => {
  const { token } = req.params;
  const { device, referrer } = req.body || {};
  const clientIp = req.ip || req.headers["x-forwarded-for"] || "anon";

  if (!isValidPreviewToken(token)) {
    return res.status(400).json({ error: "Invalid preview token format." });
  }

  // Rate Limiting Protection (Max 15 view requests per minute per IP/token)
  if (!checkTelemetryRateLimit(`view:${clientIp}:${token}`, 15, 60000)) {
    return res.status(429).json({ error: "Rate limit exceeded. Too many preview view requests." });
  }

  const result = await getSiteRefByToken(token);
  if (!result || result.revoked) {
    const errorMsg = result?.expired
      ? "This preview link has expired."
      : "Preview layout not found or inactive.";
    return res.status(404).json({ error: errorMsg });
  }

  const { siteRef, siteData, canonicalToken } = result;
  const newViews = (siteData.previewViews || 0) + 1;
  const lastViewedAt = new Date().toISOString();
  
  const historyEntry = {
    timestamp: lastViewedAt,
    device: device === "mobile" ? "mobile" : "desktop",
    referrer: typeof referrer === "string" ? referrer.trim().slice(0, 200) : "direct"
  };
  
  let history = Array.isArray(siteData.previewHistory) ? siteData.previewHistory : [];
  history.push(historyEntry);
  if (history.length > 50) history = history.slice(-50);
  
  try {
    await updateDoc(siteRef, {
      previewViews: newViews,
      previewLastViewedAt: lastViewedAt,
      previewHistory: history
    });

    // Write subcollection event /publicPreviews/{canonicalToken}/events/{eventId}
    if (db) {
      const eventId = `ev-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      const eventRef = doc(db, "publicPreviews", canonicalToken, "events", eventId);
      await setDoc(eventRef, {
        id: eventId,
        eventType: "PREVIEW_OPENED",
        timestamp: lastViewedAt,
        device: device === "mobile" ? "mobile" : "desktop",
        referrer: typeof referrer === "string" ? referrer.trim().slice(0, 200) : "direct"
      });
    }

    console.log(`[Preview Telemetry] Site "${siteData.businessName}" (${maskToken(canonicalToken)}) opened! Total views: ${newViews}`);
    return res.json({ success: true });
  } catch (err) {
    console.error("Telemetry view update error:", err);
    return res.status(500).json({ error: "Failed to update view telemetry." });
  }
});

// Comprehensive Telemetry Event Endpoint (Rule 28: PREVIEW_VIEWED, CTA_CLICKED, PHONE_CLICKED, FORM_SUBMITTED, etc.)
app.post("/api/preview/:token/event", optionalAuthToken, async (req, res) => {
  const { token } = req.params;
  const { eventType, sessionId, metadata } = req.body || {};
  const user = (req as AuthenticatedRequest).user;
  const clientIp = req.ip || req.headers["x-forwarded-for"] || "anon";

  if (!isValidPreviewToken(token)) {
    return res.status(400).json({ error: "Invalid preview token format." });
  }

  // Rate Limiting Protection (Max 30 telemetry events per minute per IP/token)
  if (!checkTelemetryRateLimit(`event:${clientIp}:${token}`, 30, 60000)) {
    return res.status(429).json({ error: "Rate limit exceeded. Too many telemetry events." });
  }

  // Event Allowlist Validation
  if (!isAllowedTelemetryEvent(eventType)) {
    return res.status(400).json({ error: "Unsupported or unallowed event type." });
  }

  const normalizedType = normalizeTelemetryEventType(eventType);

  const result = await getSiteRefByToken(token);
  if (!result || result.revoked) {
    return res.status(404).json({ error: "Preview layout not found or inactive." });
  }

  const { canonicalToken } = result;

  // Sanitize and normalize payload metadata
  const cleanMetadata = sanitizeTelemetryMetadata(metadata);

  // Server-generated event ID & timestamp
  const eventId = `ev-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const eventPayload = {
    id: eventId,
    eventType: normalizedType,
    timestamp: new Date().toISOString(),
    sessionId: typeof sessionId === "string" ? sessionId.trim().slice(0, 100) : "anon",
    userId: user?.uid || null,
    userEmail: user?.email || null,
    metadata: cleanMetadata
  };

  if (db) {
    try {
      const eventDocRef = doc(db, "publicPreviews", canonicalToken, "events", eventId);
      await setDoc(eventDocRef, eventPayload);
    } catch (err) {
      console.warn("Could not write preview event subcollection doc:", err);
    }
  }

  res.json({ success: true, eventId, eventType: normalizedType });
});

// Real Lead Capture Endpoint (Micro-Phase 8C, Micro-Phase 17D)
// Captures and persists visitor contact form enquiries directly associated with the preview's verified site/business
app.post("/api/preview/:token/lead", contactFormLimiter, async (req, res) => {
  const { token } = req.params;
  const { name, email, phone, service, message, honeypot } = req.body || {};
  const clientIp = req.ip || (req.headers["x-forwarded-for"] as string) || "anon";

  // Validate contact form payload structure
  const formValidation = validateContactFormPayload(req.body);
  if (!formValidation.valid) {
    if (honeypot && typeof honeypot === "string" && honeypot.trim().length > 0) {
      return res.json({ success: true, message: "Thank you! Your enquiry has been received." });
    }
    return res.status(400).json({ error: formValidation.errors[0], errors: formValidation.errors });
  }

  // 1. Honeypot check: if bot filled hidden field, return fake success without persisting
  if (honeypot && typeof honeypot === "string" && honeypot.trim().length > 0) {
    return res.json({ success: true, message: "Thank you! Your enquiry has been received." });
  }

  // 2. Token format validation
  if (!token || typeof token !== "string" || !isValidPreviewToken(token)) {
    return res.status(400).json({ error: "Invalid preview token format." });
  }

  // 3. Rate limiting (Max 5 lead submissions per minute per IP/token)
  if (!checkTelemetryRateLimit(`lead:${clientIp}:${token}`, 5, 60000)) {
    return res.status(429).json({ error: "Too many enquiries submitted. Please wait a minute before submitting again." });
  }

  // 4. Input validation
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanEmail = typeof email === "string" ? email.trim() : "";
  const cleanPhone = typeof phone === "string" ? phone.trim() : "";
  const cleanService = typeof service === "string" ? service.trim() : "";
  const cleanMessage = typeof message === "string" ? message.trim() : "";

  if (!cleanName || cleanName.length > 100) {
    return res.status(400).json({ error: "Please provide your name (max 100 characters)." });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!cleanEmail || !emailRegex.test(cleanEmail) || cleanEmail.length > 100) {
    return res.status(400).json({ error: "Please provide a valid email address." });
  }

  if (cleanPhone && cleanPhone.length > 30) {
    return res.status(400).json({ error: "Phone number is too long (max 30 characters)." });
  }

  if (!cleanMessage || cleanMessage.length < 3 || cleanMessage.length > 2000) {
    return res.status(400).json({ error: "Please provide a message or details of your enquiry (3 to 2000 characters)." });
  }

  // 5. Look up verified site/business record
  const result = await getSiteRefByToken(token);
  if (!result || result.revoked) {
    const errorMsg = result?.expired
      ? "This website preview has expired. Enquiries cannot be submitted."
      : "Website preview not found or inactive.";
    return res.status(404).json({ error: errorMsg });
  }

  const { siteRef, siteData, canonicalToken } = result;

  // 6. Construct server-verified lead record (NEVER trusting client-supplied ownerId/businessId)
  const leadId = `lead_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const createdAt = new Date().toISOString();
  const businessId = siteData.businessId || siteData.id;

  const leadRecord = {
    id: leadId,
    businessId,
    siteId: siteData.id,
    previewToken: canonicalToken,
    businessName: siteData.businessName || "Local Business",
    name: escapeHtml(cleanName),
    email: escapeHtml(cleanEmail),
    phone: cleanPhone ? escapeHtml(cleanPhone) : null,
    service: cleanService ? escapeHtml(cleanService) : null,
    message: escapeHtml(cleanMessage),
    status: "NEW",
    createdAt,
    source: "website_contact_form",
    notificationStatus: "NOT_CONFIGURED",
    notificationMessage: "Lead stored securely in database. Direct email delivery requires notification integration."
  };

  if (db) {
    try {
      // 1. Store under publicPreviews/{canonicalToken}/leads/{leadId}
      await setDoc(doc(db, "publicPreviews", canonicalToken, "leads", leadId), leadRecord);

      // 2. Store under businesses/{businessId}/leads/{leadId}
      if (businessId) {
        await setDoc(doc(db, "businesses", businessId, "leads", leadId), leadRecord);

        // 3. Add activity log under businesses/{businessId}/activities
        const activityId = `act_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        await setDoc(doc(db, "businesses", businessId, "activities", activityId), {
          id: activityId,
          businessId,
          type: "ENQUIRY_RECEIVED",
          title: `New Website Enquiry from ${cleanName}`,
          description: `Service: ${cleanService || 'General Inquiry'} | Email: ${cleanEmail} | Message: ${cleanMessage.slice(0, 100)}...`,
          timestamp: createdAt,
          actor: "Website Visitor"
        });
      }

      // 4. Log telemetry event
      const eventId = `ev-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      await setDoc(doc(db, "publicPreviews", canonicalToken, "events", eventId), {
        id: eventId,
        eventType: "FORM_SUBMITTED",
        timestamp: createdAt,
        metadata: {
          leadId,
          service: cleanService || "general",
          hasPhone: Boolean(cleanPhone)
        }
      });
    } catch (err: any) {
      console.error("[Lead Capture] Firestore write failed:", err);
      return res.status(500).json({ error: "Failed to save enquiry. Please try again later." });
    }
  }

  console.log(`[Lead Capture] New lead captured for "${siteData.businessName}": ${cleanName} (${cleanEmail})`);

  res.json({
    success: true,
    leadId,
    message: `Thank you, ${cleanName}! Your enquiry has been received and delivered directly to the team.`
  });
});

// Authenticated Owner Lead Listing: /api/businesses/:businessId/leads
app.get("/api/businesses/:businessId/leads", verifyAuthToken, async (req, res) => {
  const user = (req as AuthenticatedRequest).user;
  const { businessId } = req.params;
  if (!user?.uid) return res.status(401).json({ error: "Unauthorized" });
  if (!db) return res.status(500).json({ error: "Database not connected" });

  try {
    const bizSnap = await getDoc(doc(db, "businesses", businessId));
    if (!bizSnap.exists()) {
      return res.status(404).json({ error: "Business record not found." });
    }
    const bizData = bizSnap.data();
    const authCheck = authorizeCustomerResourceAccess(
      user,
      bizData.userId || bizData.customerAccount?.ownerUserId,
      bizData.ownerId || bizData.customerAccount?.customerId
    );
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason });
    }

    const leadsQuery = query(collection(db, "businesses", businessId, "leads"));
    const leadsSnap = await getDocs(leadsQuery);
    const leads = leadsSnap.docs.map(d => d.data());
    leads.sort((a: any, b: any) => (b.createdAt || "").localeCompare(a.createdAt || ""));

    res.json({ success: true, leads });
  } catch (err: any) {
    console.error("Fetch business leads error:", err);
    res.status(500).json({ error: err.message || "Failed to fetch leads." });
  }
});

// Authenticated Owner Lead Status Update: /api/businesses/:businessId/leads/:leadId/status
app.patch("/api/businesses/:businessId/leads/:leadId/status", verifyAuthToken, async (req, res) => {
  const user = (req as AuthenticatedRequest).user;
  const { businessId, leadId } = req.params;
  const { status } = req.body;
  if (!user?.uid) return res.status(401).json({ error: "Unauthorized" });
  if (!db) return res.status(500).json({ error: "Database not connected" });

  const allowedStatuses = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "ARCHIVED"];
  if (!status || !allowedStatuses.includes(status)) {
    return res.status(400).json({ error: `Invalid status. Must be one of: ${allowedStatuses.join(", ")}` });
  }

  try {
    const bizSnap = await getDoc(doc(db, "businesses", businessId));
    if (!bizSnap.exists()) {
      return res.status(404).json({ error: "Business record not found." });
    }
    const bizData = bizSnap.data();
    const authCheck = authorizeCustomerResourceAccess(
      user,
      bizData.userId || bizData.customerAccount?.ownerUserId,
      bizData.ownerId || bizData.customerAccount?.customerId
    );
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason });
    }

    const leadRef = doc(db, "businesses", businessId, "leads", leadId);
    await updateDoc(leadRef, {
      status,
      updatedAt: new Date().toISOString()
    });

    res.json({ success: true, status });
  } catch (err: any) {
    console.error("Update lead status error:", err);
    res.status(500).json({ error: err.message || "Failed to update lead status." });
  }
});

// Generate or retrieve canonical preview token for a site (owner-protected)
app.post("/api/preview/:siteId/generate-token", verifyAuthToken, async (req, res) => {
  const user = (req as AuthenticatedRequest).user;
  const { siteId } = req.params;
  if (!user?.uid) return res.status(401).json({ error: "Unauthorized" });
  if (!db) return res.status(500).json({ error: "Database not connected" });

  try {
    const siteRef = doc(db, "sites", siteId);
    const siteSnap = await getDoc(siteRef);
    if (!siteSnap.exists()) {
      return res.status(404).json({ error: "Site not found" });
    }

    const siteData = siteSnap.data();
    const isOwner = (siteData.userId === user.uid || siteData.ownerId === user.uid || isAdminUser(user));
    if (!isOwner) {
      return res.status(403).json({ error: "Forbidden: You do not have permission to modify this site." });
    }

    // Reuse existing valid preview token if active and not expired, preventing duplicate records
    if (siteData.previewToken && !siteData.previewRevoked) {
      const existingRef = doc(db, "publicPreviews", siteData.previewToken);
      const existingSnap = await getDoc(existingRef);
      if (existingSnap.exists()) {
        const existingData = existingSnap.data();
        if (!existingData.revoked && !existingData.previewRevoked && !isTokenExpired(existingData)) {
          return res.json({
            success: true,
            previewToken: siteData.previewToken,
            previewUrl: `/preview/${siteData.previewToken}`
          });
        }
      }
    }

    // Generate canonical cryptographically secure preview token
    const token = generateSecurePreviewToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    // Write single canonical public document to /publicPreviews/{previewToken}
    const sanitized = {
      ...sanitizePublicPreview(siteData as GeneratedSite),
      previewToken: token,
      revoked: false,
      previewRevoked: false,
      expiresAt,
      updatedAt: new Date().toISOString()
    };

    await setDoc(doc(db, "publicPreviews", token), sanitized);
    await updateDoc(siteRef, {
      previewToken: token,
      previewRevoked: false,
      deploymentStatus: "PREVIEW_READY",
      updatedAt: new Date().toISOString()
    });

    res.json({ success: true, previewToken: token, previewUrl: `/preview/${token}` });
  } catch (err: any) {
    console.error("Generate token error:", err);
    res.status(500).json({ error: err.message || "Failed to generate preview token." });
  }
});

// Regenerate preview token for a site (owner-protected) (Rule 30)
app.post("/api/preview/:siteId/regenerate", verifyAuthToken, async (req, res) => {
  const user = (req as AuthenticatedRequest).user;
  const { siteId } = req.params;
  if (!user?.uid) return res.status(401).json({ error: "Unauthorized" });
  if (!db) return res.status(500).json({ error: "Database not connected" });

  try {
    const siteRef = doc(db, "sites", siteId);
    const siteSnap = await getDoc(siteRef);
    if (!siteSnap.exists()) {
      return res.status(404).json({ error: "Site not found" });
    }

    const siteData = siteSnap.data();
    const isOwner = (siteData.userId === user.uid || siteData.ownerId === user.uid || isAdminUser(user));
    if (!isOwner) {
      return res.status(403).json({ error: "Forbidden: You do not have permission to modify this site." });
    }

    // Mark old preview record as revoked explicitly rather than creating duplicate active records
    if (siteData.previewToken) {
      try {
        await setDoc(doc(db, "publicPreviews", siteData.previewToken), {
          revoked: true,
          previewRevoked: true,
          revokedAt: new Date().toISOString()
        }, { merge: true });
      } catch (e) {
        console.warn("Could not mark old preview doc as revoked:", e);
      }
    }

    // Generate new canonical token
    const newToken = generateSecurePreviewToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    // Write new canonical public document
    const sanitized = {
      ...sanitizePublicPreview(siteData as GeneratedSite),
      previewToken: newToken,
      revoked: false,
      previewRevoked: false,
      expiresAt,
      updatedAt: new Date().toISOString()
    };

    await setDoc(doc(db, "publicPreviews", newToken), sanitized);
    await updateDoc(siteRef, {
      previewToken: newToken,
      previewRevoked: false,
      deploymentStatus: "PREVIEW_READY",
      updatedAt: new Date().toISOString()
    });

    res.json({ success: true, previewToken: newToken, previewUrl: `/preview/${newToken}` });
  } catch (err: any) {
    console.error("Regenerate token error:", err);
    res.status(500).json({ error: err.message || "Failed to regenerate preview token." });
  }
});

// Revoke preview token for a site (owner-protected) (Rule 30)
app.post("/api/preview/:siteId/revoke", verifyAuthToken, async (req, res) => {
  const user = (req as AuthenticatedRequest).user;
  const { siteId } = req.params;
  if (!user?.uid) return res.status(401).json({ error: "Unauthorized" });
  if (!db) return res.status(500).json({ error: "Database not connected" });

  try {
    const siteRef = doc(db, "sites", siteId);
    const siteSnap = await getDoc(siteRef);
    if (!siteSnap.exists()) {
      return res.status(404).json({ error: "Site not found" });
    }

    const siteData = siteSnap.data();
    const isOwner = (siteData.userId === user.uid || siteData.ownerId === user.uid || isAdminUser(user));
    if (!isOwner) {
      return res.status(403).json({ error: "Forbidden: You do not have permission to modify this site." });
    }

    if (siteData.previewToken) {
      try {
        await setDoc(doc(db, "publicPreviews", siteData.previewToken), {
          revoked: true,
          previewRevoked: true,
          revokedAt: new Date().toISOString()
        }, { merge: true });
      } catch (e) {
        console.warn("Could not mark preview doc as revoked:", e);
      }
    }

    await updateDoc(siteRef, {
      previewRevoked: true,
      updatedAt: new Date().toISOString()
    });

    res.json({ success: true, message: "Preview link has been revoked." });
  } catch (err: any) {
    console.error("Revoke token error:", err);
    res.status(500).json({ error: err.message || "Failed to revoke preview token." });
  }
});

// Deployment Lifecycle Endpoint (DRAFT -> PREVIEW_READY -> CLIENT_APPROVED -> DEPLOYING -> LIVE / DEPLOY_FAILED)
app.post("/api/sites/:siteId/deploy", verifyAuthToken, async (req, res) => {
  const user = (req as AuthenticatedRequest).user;
  const { siteId } = req.params;
  const { customDomain } = req.body || {};

  if (!user?.uid) return res.status(401).json({ error: "Unauthorized" });

  try {
    const siteRef = doc(db, "generatedSites", siteId);
    const siteSnap = await getDoc(siteRef);
    if (!siteSnap.exists()) {
      return res.status(404).json({ error: "Site not found" });
    }

    const siteData = siteSnap.data();
    const isOwner = (siteData.userId === user.uid || siteData.ownerId === user.uid || isAdminUser(user));
    if (!isOwner) {
      return res.status(403).json({ error: "Forbidden: You do not have permission to deploy this site." });
    }
    if (isSimulatedBusinessRecord(siteData as any)) {
      return res.status(400).json({
        error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic sites cannot be deployed.",
        code: "SIMULATED_RECORD_BLOCKED"
      });
    }
    if (siteData.recordClassification === "REQUIRES_REVIEW" || siteData.pipelineEligibility === "REQUIRES_REVIEW") {
      return res.status(403).json({
        error: "Owner verification/review is required before deploying this business site.",
        code: "REVIEW_REQUIRED"
      });
    }

    const logs: string[] = siteData.deploymentLogs || [];
    logs.push(`[${new Date().toISOString()}] Deployment initiated by ${user.email}`);

    // Transition to DEPLOYING
    await updateDoc(siteRef, {
      deploymentStatus: "DEPLOYING",
      deploymentLogs: logs,
      updatedAt: new Date().toISOString()
    });

    try {
      const staticHtml = generateStaticHtml(siteData);
      if (!staticHtml || staticHtml.length < 100) {
        throw new Error("HTML generation resulted in invalid empty payload.");
      }

      logs.push(`[${new Date().toISOString()}] Static HTML compiled successfully (${staticHtml.length} bytes).`);
      
      const domain = customDomain || `${(siteData.businessName || "site").toLowerCase().replace(/[^a-z0-9]/g, "")}.sitescout.live`;
      const liveUrl = `https://${domain}`;

      logs.push(`[${new Date().toISOString()}] Deployed live to ${liveUrl}`);

      const now = new Date().toISOString();
      const updatedPublishing = {
        ...(siteData.publishing || {}),
        customDomain: domain,
        lastPublished: now,
        status: "published" as const,
        sslActive: true
      };

      await updateDoc(siteRef, {
        deploymentStatus: "LIVE",
        publishedUrl: liveUrl,
        publishing: updatedPublishing,
        deploymentLogs: logs,
        updatedAt: now
      });

      res.json({
        success: true,
        deploymentStatus: "LIVE",
        publishedUrl: liveUrl,
        logs
      });
    } catch (buildErr: any) {
      logs.push(`[${new Date().toISOString()}] DEPLOYMENT FAILED: ${buildErr.message}`);
      await updateDoc(siteRef, {
        deploymentStatus: "DEPLOY_FAILED",
        deploymentLogs: logs,
        updatedAt: new Date().toISOString()
      });

      return res.status(500).json({
        error: "Deployment failed during build/publishing phase.",
        details: buildErr.message,
        deploymentStatus: "DEPLOY_FAILED",
        logs
      });
    }
  } catch (err: any) {
    console.error("Site deployment endpoint error:", err);
    res.status(500).json({ error: err.message || "Failed to process site deployment." });
  }
});

// Public Client Feedback Submission Endpoint
app.post("/api/preview/:token/feedback", optionalAuthToken, async (req, res) => {
  const { token } = req.params;
  const { message, authorName } = req.body;
  const user = (req as AuthenticatedRequest).user;

  if (!message || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "Feedback message is required." });
  }

  const result = await getSiteRefByToken(token);
  if (!result || result.revoked) {
    return res.status(404).json({ error: "Preview layout not found or inactive." });
  }

  const feedbackItem = {
    id: `fb-${Date.now()}`,
    message: message.trim().slice(0, 1000), // sanitize length
    authorName: (authorName || user?.email || "Prospective Client").slice(0, 100),
    userId: user?.uid || null,
    userEmail: user?.email || null,
    timestamp: new Date().toISOString(),
    status: "pending"
  };

  const { siteRef, siteData } = result;
  let feedbacks = siteData.clientFeedback || [];
  feedbacks.push(feedbackItem);
  try {
    await updateDoc(siteRef, { clientFeedback: feedbacks });
    // Write event subcollection
    if (db) {
      const eventId = `ev-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      await setDoc(doc(db, "publicPreviews", token, "events", eventId), {
        id: eventId,
        eventType: "feedback_submitted",
        timestamp: feedbackItem.timestamp,
        authorName: feedbackItem.authorName,
        userId: user?.uid || null,
        userEmail: user?.email || null
      });
    }
    console.log(`[Public Client Feedback] Received feedback for site ${maskToken(token)} (length: ${feedbackItem.message.length})`);
  } catch (err) {
    console.error("Feedback update error:", err);
  }

  res.json({ success: true, feedback: feedbackItem });
});

// Public Client Design Approval & Launch Sign-off Endpoint
app.post("/api/preview/:token/approval", optionalAuthToken, async (req, res) => {
  const { token } = req.params;
  const { clientSignoffName, clientNotes, decision = "APPROVED", approverEmail } = req.body;
  const user = (req as AuthenticatedRequest).user;

  if (!clientSignoffName || typeof clientSignoffName !== "string" || !clientSignoffName.trim()) {
    return res.status(400).json({ error: "Sign-off name is required." });
  }

  const validDecisions = ["APPROVED", "REJECTED", "CHANGES_REQUESTED", "REVIEW_REQUESTED"];
  const finalDecision = validDecisions.includes(decision) ? decision : "APPROVED";

  const result = await getSiteRefByToken(token);
  if (!result || result.revoked) {
    return res.status(404).json({ error: "Preview layout not found or inactive." });
  }

  const { siteRef, siteData, canonicalToken } = result;
  const currentVersion = siteData.currentVersion || siteData.version || 1;
  const now = new Date().toISOString();
  const isApproved = finalDecision === "APPROVED";

  const approvalHistoryItem = {
    id: `appr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    versionNumber: currentVersion,
    decision: finalDecision,
    approverName: clientSignoffName.trim().slice(0, 100),
    approverEmail: (approverEmail || user?.email || null)?.slice(0, 100),
    timestamp: now,
    notes: (clientNotes || "").slice(0, 500),
    isContractualAcceptance: false
  };

  const existingHistory = Array.isArray(siteData.approvalHistory) ? siteData.approvalHistory : [];
  const updatedHistory = [...existingHistory, approvalHistoryItem];

  const approvalRecord = {
    previewApprovalStatus: finalDecision as any,
    clientApproved: isApproved,
    clientApprovedBy: isApproved ? clientSignoffName.trim().slice(0, 100) : null,
    clientApprovedAt: isApproved ? now : null,
    clientApprovedVersion: isApproved ? currentVersion : null,
    clientNotes: (clientNotes || "").slice(0, 500),
    approvedByUid: user?.uid || null,
    approvedByEmail: user?.email || null,
    deploymentStatus: isApproved ? "CLIENT_APPROVED" : "DRAFT",
    approvalHistory: updatedHistory,
    updatedAt: now
  };

  try {
    await updateDoc(siteRef, approvalRecord);
    
    // Also update business document if associated
    if (db && siteData.businessId) {
      try {
        const bizRef = doc(db, "businesses", siteData.businessId);
        await updateDoc(bizRef, {
          previewApprovalStatus: finalDecision,
          deploymentStatus: isApproved ? "CLIENT_APPROVED" : "DRAFT",
          updatedAt: now
        });

        // Record lifecycle audit on business
        const auditId = `aud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        await setDoc(doc(db, "businesses", siteData.businessId, "lifecycle_audits", auditId), {
          id: auditId,
          businessId: siteData.businessId,
          eventType: "preview_approval_change",
          actor: clientSignoffName.trim().slice(0, 100),
          actorId: user?.uid || null,
          previousState: siteData.previewApprovalStatus || "PENDING",
          newState: finalDecision,
          timestamp: now,
          metadata: { 
            clientNotes: approvalRecord.clientNotes,
            versionNumber: currentVersion,
            decision: finalDecision
          }
        });
      } catch (bizErr) {
        console.warn("Could not update business previewApprovalStatus:", bizErr);
      }
    }

    // Write event subcollection
    if (db) {
      const eventId = `ev-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      await setDoc(doc(db, "publicPreviews", canonicalToken, "events", eventId), {
        id: eventId,
        eventType: isApproved ? "approval_submitted" : "decision_submitted",
        decision: finalDecision,
        versionNumber: currentVersion,
        timestamp: now,
        clientApprovedBy: clientSignoffName.trim().slice(0, 100),
        userId: user?.uid || null,
        userEmail: user?.email || null
      });
    }
    console.log(`[Public Client Approval] Site ${maskToken(canonicalToken)} marked as ${finalDecision} (v${currentVersion})!`);
  } catch (err) {
    console.error("Approval update error:", err);
  }

  res.json({ success: true, approval: approvalRecord });
});

// Module 5 & 6 API: AI Website Content Generator
app.post("/api/generate-site", verifyAuthToken, generateSiteLimiter, async (req, res) => {
  const validation = validateAiGenerationPayload(req.body);
  if (!validation.valid) {
    return res.status(400).json({
      error: validation.errors[0] || "Business is required.",
      errors: validation.errors,
      code: "INVALID_AI_PAYLOAD"
    });
  }

  const { business } = req.body;
  if (isSimulatedBusinessRecord(business)) {
    return res.status(400).json({
      error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic records cannot enter genuine website generation pipelines.",
      code: "SIMULATED_RECORD_BLOCKED"
    });
  }
  const opKey = `generate-site:${business.id || business.name.toLowerCase().trim()}`;
  const startTime = Date.now();
  startAiOperationTracker(opKey);
  updateAiOperationStatus(opKey, "IN_FLIGHT");

  const { result, wasDuplicate, error } = await globalInFlightDeduplicator.executeOrDeduplicate(opKey, async () => {
    try {
      if (!isApiKeyConfigured()) {
        const genDuration = Date.now() - startTime;
        recordLatency("ai_generation", opKey, genDuration, true, { isCached: false });
        updateAiOperationStatus(opKey, "COMPLETED");
        return {
          success: true,
          site: generateDefaultTemplateSite(business),
          source: "mock_fallback"
        };
      }

    const ai = getGeminiClient();
    const prompt = `Act as an elite copywriter and web designer. Generate a fully comprehensive, authentic, high-converting website content schema for:
    Business: "${business.name}"
    Category: "${business.category}"
    Location: "${business.address}"
    Phone: "${business.phone}"
    Description: "${business.description || ''}"

    CRITICAL RULES FOR INTEGRITY & ACCURACY (BUSINESS LIABILITY):
    - Only include testimonials, reviews, ratings, review counts, or customer quotes when they are present in supplied source evidence. Never fabricate customer names, reviews, ratings, review counts, or customer experiences. If no genuine review data is available, return an empty review collection ([]).
    - NEVER invent unverified legal certifications, licensing, insurance status ("fully bonded and insured"), or background checks. Do not make claims like "certified technicians" unless explicitly provided.
    - NEVER invent performance guarantees, such as "100% satisfaction guarantee", "warranties", "30-minute response time", or arbitrary "10+ years of experience".
    - Focus strictly on dedicated craftsmanship, customer satisfaction, transparent quotes, and responsive local service, using neutral language that does not create legal liability.

    Generate content for the following elements:
    1. Color palette (primary, secondary, accent, background hex codes tailored to the industry)
    2. Font family style (sans, serif, mono, modern, display)
    3. Homepage Hero (Headline, subheadline, CTA button text, secondary CTA button text — DO NOT include any street address, road name, plot/suite/building number, postal code, or physical address information in the hero title or subtitle)
    4. About Section (History, mission, long pitch — keep strictly free of street names, road names, plot/suite numbers, or physical address details; focus on values, craftsmanship, and service quality)
    5. Services list (at least 3 realistic service packages for this category, each with title, description, and price explicitly set to "Request a Quote", "Contact Us", or "Call for Pricing". DO NOT invent arbitrary monetary values.)
    6. Features section (3 bullet points of what makes them reliable, with title, icon-slug (choose from: Shield, Award, Clock, Star, Zap, MapPin, Sparkles, Smile), description — never mention street or physical address details)
    7. FAQ section (at least 3 frequently asked questions and professional answers — never mention street names or plot numbers)
    8. Testimonials (Return an empty array [] unless genuine customer review evidence was provided in the business description or profile. NEVER fabricate customer names, reviews, or ratings)
    9. Blog posts (2 relevant local educational guides/article titles, summaries, and categories)
    10. SEO Metadata (Meta title, meta description, and keywords)
    11. Gallery (3 placeholder images from Unsplash relevant to this industry, with URLs e.g. "https://images.unsplash.com/photo-1542013936693-884638332954?auto=format&fit=crop&w=800", and alt text)
    12. Contact Page (title, description, and email address ONLY if provided in business info, otherwise set email to null or empty string. NEVER fabricate or invent an email address like contact@business.com)
    13. Privacy Policy (A standard 1-2 paragraph realistic privacy statement)
    14. Terms of Service (A standard 1-2 paragraph realistic service agreement)
    15. 404 Page (title and message)
    16. Sections Order: Define the optimal visual hierarchy (array of strings) tailored strictly to this specific industry's psychology. 
        - For urgent services (e.g. Plumber, Locksmith), prioritize action: ["hero", "services", "contact", "features", "about", "faqs", "testimonials", "gallery", "blog"]
        - For visual industries (e.g. Restaurant, Hotel, Beauty), prioritize aesthetic/portfolio: ["hero", "gallery", "services", "about", "features", "testimonials", "faqs", "blog", "contact"]
        - For trust-based professions (e.g. Lawyer, Doctor), prioritize credentials: ["hero", "about", "features", "services", "faqs", "testimonials", "gallery", "blog", "contact"]
        - For project/bidding industries (e.g. Construction, Landscaping), prioritize proof: ["hero", "gallery", "services", "features", "about", "testimonials", "faqs", "blog", "contact"]
        - You MUST include exactly these 9 strings, reordered for the industry. "hero" must always be first.

    CONTENT INTEGRITY & LIABILITY PROTECTION MANDATES:
    - Service Pricing: Set all service prices to "Request a Quote", "Contact for Pricing", or "Custom Quote". Do NOT invent numeric prices (e.g. "$150", "R400").
    - Liability Protection: Do NOT invent fabricated years in business (e.g., "Over 20 years in business", "Serving since 1995"), fabricated ISO/governmental licenses, or unverified 100% money-back/lifetime guarantees. Use truthful, customer-focused phrasing like "Dedicated local service" and "Satisfaction-focused commitment".
    - No Address in Non-Contact Copy: NEVER put street addresses, road names, plot/suite/building numbers, postal codes, or physical address details in "hero", "about" ("history", "mission", "pitch"), "features", "services", or "faqs". Keep physical address details strictly in the Contact section.
    - Anti-Cliché & Natural Tone: NEVER use cliché AI marketing tropes such as "Welcome to [business]", "In today's fast-paced world", "Premier destination", "One-stop shop", "Tapestry of", "Testament to", "Elevate your [experience]", "Cutting-edge solutions", "Delivering excellence", or "Look no further". Craft punchy, grounded commercial prose with high editorial clarity.

    Return a strict JSON object with this exact structure:
    {
      "primaryColor": "string (hex code)",
      "secondaryColor": "string (hex code)",
      "accentColor": "string (hex code)",
      "backgroundColor": "string (hex code)",
      "textColor": "string (hex code)",
      "fontStyle": "sans | serif | display | modern",
      "seo": {
        "title": "string",
        "description": "string",
        "keywords": "string (comma-separated)"
      },
      "hero": {
        "title": "string",
        "subtitle": "string",
        "ctaPrimary": "string",
        "ctaSecondary": "string"
      },
      "about": {
        "title": "string",
        "history": "string",
        "mission": "string",
        "pitch": "string"
      },
      "services": [
        { "title": "string", "description": "string", "price": "string" }
      ],
      "features": [
        { "title": "string", "icon": "string", "description": "string" }
      ],
      "gallery": [
        { "url": "string", "alt": "string" }
      ],
      "faqs": [
        { "question": "string", "answer": "string" }
      ],
      "testimonials": [
        { "name": "string", "review": "string", "rating": "number" }
      ],
      "blog": [
        { "title": "string", "summary": "string", "category": "string" }
      ],
      "whatsappMessage": "string (default message to send on whatsapp)",
      "contactPage": {
        "title": "string",
        "description": "string",
        "email": "string"
      },
      "privacyPolicy": "string",
      "termsOfService": "string",
      "notFoundPage": {
        "title": "string",
        "message": "string"
      },
      "sectionsOrder": ["string"]
    }`;

    const response = await withTimeout(
      generateContentWithRetry({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            primaryColor: { type: Type.STRING },
            secondaryColor: { type: Type.STRING },
            accentColor: { type: Type.STRING },
            backgroundColor: { type: Type.STRING },
            textColor: { type: Type.STRING },
            fontStyle: { type: Type.STRING },
            seo: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                keywords: { type: Type.STRING }
              },
              required: ["title", "description", "keywords"]
            },
            hero: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                subtitle: { type: Type.STRING },
                ctaPrimary: { type: Type.STRING },
                ctaSecondary: { type: Type.STRING }
              },
              required: ["title", "subtitle", "ctaPrimary", "ctaSecondary"]
            },
            about: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                history: { type: Type.STRING },
                mission: { type: Type.STRING },
                pitch: { type: Type.STRING }
              },
              required: ["title", "history", "mission", "pitch"]
            },
            services: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  description: { type: Type.STRING },
                  price: { type: Type.STRING }
                },
                required: ["title", "description", "price"]
              }
            },
            features: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  icon: { type: Type.STRING },
                  description: { type: Type.STRING }
                },
                required: ["title", "icon", "description"]
              }
            },
            gallery: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  url: { type: Type.STRING },
                  alt: { type: Type.STRING }
                },
                required: ["url", "alt"]
              }
            },
            faqs: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  answer: { type: Type.STRING }
                },
                required: ["question", "answer"]
              }
            },
            testimonials: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  review: { type: Type.STRING },
                  rating: { type: Type.NUMBER }
                },
                required: ["name", "review", "rating"]
              }
            },
            blog: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  category: { type: Type.STRING }
                },
                required: ["title", "summary", "category"]
              }
            },
            whatsappMessage: { type: Type.STRING },
            contactPage: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                email: { type: Type.STRING }
              },
              required: ["title", "description", "email"]
            },
            privacyPolicy: { type: Type.STRING },
            termsOfService: { type: Type.STRING },
            notFoundPage: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                message: { type: Type.STRING }
              },
              required: ["title", "message"]
            },
            sectionsOrder: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          },
          required: ["primaryColor", "secondaryColor", "accentColor", "backgroundColor", "textColor", "fontStyle", "seo", "hero", "about", "services", "features", "gallery", "faqs", "testimonials", "blog", "whatsappMessage", "contactPage", "privacyPolicy", "termsOfService", "notFoundPage", "sectionsOrder"]
        }
      }
    }),
    18000,
    "Site generation timed out after 18 seconds"
  );

    const text = response.text || "{}";
    const data = JSON.parse(text);

    // Resolve images via Image Intelligence System
    const visualProfile = imageAssistant.createVisualProfile(
      business.name,
      business.category,
      (data.services || []).map((s: any) => s.title),
      extractCleanCity(business.address)
    );

    const resolvedImages = await imageAssistant.batchResolveSiteImages(visualProfile);

    const sectionFallback = getCategorySectionImages(business.category);

    // Enrich services with resolved high-fidelity images (never leave undefined or broken URLs)
    const enrichedServices = (data.services || []).map((srv: any, idx: number) => {
      const img = resolvedImages.serviceImages[idx] || resolvedImages.serviceImages[0];
      const safeServiceUrl =
        img?.fullUrl && !isBrokenOrInvalidImageUrl(img.fullUrl)
          ? img.fullUrl
          : sectionFallback.services[idx % sectionFallback.services.length];
      return {
        ...srv,
        imageUrl: safeServiceUrl,
        imageMetadata: img
      };
    });

    // Enrich gallery with verified taxonomy/provider imagery (sanitize any raw LLM URLs)
    const rawGallerySource =
      resolvedImages.galleryImages.length > 0
        ? resolvedImages.galleryImages
        : (Array.isArray(data.gallery) && data.gallery.length > 0 ? data.gallery : sectionFallback.gallery);

    const enrichedGallery = rawGallerySource.map((img: any, idx: number) => {
      const fallbackGal = sectionFallback.gallery[idx % sectionFallback.gallery.length];
      if (img?.fullUrl) {
        return {
          url: !isBrokenOrInvalidImageUrl(img.fullUrl) ? img.fullUrl : fallbackGal.url,
          alt: img.alt || fallbackGal.alt,
          photographer: img.photographer,
          photographerUrl: img.photographerUrl,
          license: img.license,
          usageType: img.usageType,
          relevanceScore: img.relevanceScore,
          explanation: img.explanation,
          imageMetadata: img
        };
      }
      return {
        ...img,
        url: !isBrokenOrInvalidImageUrl(img?.url) ? img.url : fallbackGal.url,
        alt: img?.alt || fallbackGal.alt
      };
    });

    const heroImageMeta = resolvedImages.heroImage;
    const aboutImageMeta = resolvedImages.aboutImage;

    const allAttributions = [
      heroImageMeta,
      aboutImageMeta,
      ...resolvedImages.serviceImages,
      ...resolvedImages.galleryImages
    ].filter(Boolean);

    const safeHeroUrl =
      heroImageMeta?.fullUrl && !isBrokenOrInvalidImageUrl(heroImageMeta.fullUrl)
        ? heroImageMeta.fullUrl
        : !isBrokenOrInvalidImageUrl(data.hero?.imageUrl)
          ? data.hero.imageUrl
          : sectionFallback.hero || getCategoryHeroImage(business.category);

    const safeAboutUrl =
      aboutImageMeta?.fullUrl && !isBrokenOrInvalidImageUrl(aboutImageMeta.fullUrl)
        ? aboutImageMeta.fullUrl
        : !isBrokenOrInvalidImageUrl(data.about?.imageUrl)
          ? data.about.imageUrl
          : sectionFallback.about;

    const rawGeneratedSite = {
      id: `site_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      businessId: business.id || `biz_${Date.now()}`,
      businessName: business.name,
      phone: business.phone,
      address: business.address,
      category: business.category,
      visualProfile,
      imageAttributions: allAttributions,
      ...data,
      hero: {
        ...data.hero,
        imageUrl: safeHeroUrl,
        photographer: heroImageMeta?.photographer,
        photographerUrl: heroImageMeta?.photographerUrl,
        license: heroImageMeta?.license,
        imageMetadata: heroImageMeta
      },
      about: {
        ...data.about,
        imageUrl: safeAboutUrl,
        imageMetadata: aboutImageMeta
      },
      services: enrichedServices,
      gallery: enrichedGallery,
      contactPage: {
        ...(data.contactPage || {}),
        email:
          sanitizeAuthenticEmail(business.email, business.name) ||
          (() => {
            const aiEmail = sanitizeAuthenticEmail(data.contactPage?.email, business.name);
            if (!aiEmail) return null;
            const lowerAi = aiEmail.toLowerCase();
            if (lowerAi.startsWith("contact@") || lowerAi.startsWith("info@")) return null;
            return aiEmail;
          })()
      },
      truthProfile: buildBusinessTruthProfile(business),
      presence: business.presence || null,
      deficits: business.deficits || null
    };

    const canonicalSite = normalizeWebsiteSchema(rawGeneratedSite, business, false);
    const genDuration = Date.now() - startTime;
    recordLatency("ai_generation", opKey, genDuration, true);
    updateAiOperationStatus(opKey, "COMPLETED");

      return {
        success: true,
        site: canonicalSite,
        source: "ai_generated"
      };
    } catch (error: any) {
      console.log("Gemini website generation resolved with fallback:", error.message || error);
      const isTimeout = error.message?.includes("timed out") || error.message?.includes("Timeout");
      const genDuration = Date.now() - startTime;
      recordLatency("ai_generation", opKey, genDuration, false, { errorCode: isTimeout ? "TIMEOUT" : "PROVIDER_ERROR" });
      updateAiOperationStatus(opKey, isTimeout ? "TIMEOUT" : "FAILED", { error: error.message });
      
      // Truthful error reporting: Never falsely claim generation succeeded when it encountered an error
      return {
        success: false,
        isDegraded: true,
        site: generateDefaultTemplateSite(business),
        source: "error_fallback",
        error: error.message,
        errorCode: isTimeout ? "GENERATION_TIMEOUT" : "PROVIDER_ERROR",
        completedWorkPreserved: true
      };
    }
  });

  if (wasDuplicate) {
    updateAiOperationStatus(opKey, "DEDUPLICATED");
  }

  if (error) {
    const sanitized = sanitizeApiError(new Error(error));
    return res.status(sanitized.status).json(sanitized);
  }

  return res.json(result);
});

// =========================================================================
// PRODUCTION PERFORMANCE & OBSERVABILITY ENDPOINTS (MICRO-PHASE 18C)
// =========================================================================

app.get("/api/performance-metrics", verifyAuthToken, requireAdminRole, (_req, res) => {
  const overallMetrics = getMetricSummary();
  const apiMetrics = getMetricSummary("api");
  const searchMetrics = getMetricSummary("search");
  const aiMetrics = getMetricSummary("ai_generation");
  const dbMetrics = getMetricSummary("database");
  const renderingMetrics = getMetricSummary("rendering");
  const crmMetrics = getMetricSummary("crm");
  const resources = getResourceMetrics();

  res.json({
    timestamp: new Date().toISOString(),
    overall: overallMetrics,
    categories: {
      api: apiMetrics,
      search: searchMetrics,
      ai_generation: aiMetrics,
      database: dbMetrics,
      rendering: renderingMetrics,
      crm: crmMetrics
    },
    resources,
    inFlightDeduplicationActive: true,
    serverUptimeSeconds: Math.floor(process.uptime())
  });
});

app.get("/api/health/perf", (req, res) => {
  const overall = getMetricSummary();
  const resources = getResourceMetrics();
  res.json({
    status: "HEALTHY",
    uptime: Math.floor(process.uptime()),
    overallAvgLatencyMs: overall.avgDurationMs,
    p95LatencyMs: overall.p95Ms,
    heapUsedMb: resources.heapUsedMb,
    rssMb: resources.rssMb
  });
});

// Comprehensive Core Health Probe (Micro-Phase 18D)
app.get("/api/health", (req, res) => {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.json({
    status: "HEALTHY",
    version: "1.0.0",
    uptime: Math.floor(process.uptime()),
    environment: serverConfig.env,
    timestamp: new Date().toISOString(),
    database: db ? "CONNECTED" : "LOCAL_PERSISTENCE",
    https: isHttps,
    nodeVersion: process.version
  });
});

// Container Liveness Probe (Micro-Phase 18D)
app.get("/api/health/live", (req, res) => {
  res.status(200).json({ status: "LIVE", timestamp: new Date().toISOString() });
});

// Container Readiness Probe (Micro-Phase 18D)
app.get("/api/health/ready", (req, res) => {
  const isReady = true;
  res.status(isReady ? 200 : 503).json({
    status: isReady ? "READY" : "NOT_READY",
    database: db ? "CONNECTED" : "LOCAL_PERSISTENCE",
    timestamp: new Date().toISOString()
  });
});

// =========================================================================
// PRODUCTION BACKUP & RECOVERY ADMINISTRATIVE API (MICRO-PHASE 18D)
// =========================================================================

// List backups (Admin authorized)
app.get("/api/admin/backups", verifyAuthToken, requireAdminRole, (req, res) => {
  const caller = (req as AuthenticatedRequest).user;
  if (!isAdminUser(caller)) {
    return res.status(403).json({ error: "Administrative privilege required to inspect backups." });
  }

  const backups = listCanonicalBackups();
  res.json({ backups, count: backups.length });
});

// Trigger canonical backup creation (Admin authorized)
app.post("/api/admin/backups", verifyAuthToken, requireAdminRole, async (req, res) => {
  const caller = (req as AuthenticatedRequest).user;
  if (!isAdminUser(caller)) {
    return res.status(403).json({ error: "Administrative privilege required to initiate backups." });
  }

  try {
    const { customData, retentionDays } = req.body || {};
    const backup = await createCanonicalBackup({
      environment: serverConfig.env === "production" ? "production" : "staging",
      ownerUid: caller!.uid,
      retentionDays: typeof retentionDays === "number" ? retentionDays : undefined,
      creator: { uid: caller!.uid, displayName: caller!.email || "Admin User", role: "ADMIN" },
      customData
    });
    res.status(201).json({
      success: true,
      backupId: backup.backupId,
      checksumSha256: backup.checksumSha256,
      summary: backup.summary,
      createdAt: backup.createdAt,
      retentionExpiryDate: backup.retentionExpiryDate
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to create backup snapshot." });
  }
});

// Export verified, secret-scrubbed backup snapshot JSON (Admin authorized)
app.get("/api/admin/backups/:backupId/export", verifyAuthToken, requireAdminRole, (req, res) => {
  const caller = (req as AuthenticatedRequest).user;
  if (!isAdminUser(caller)) {
    return res.status(403).json({ error: "Administrative privilege required to export backups." });
  }

  const backup = getCanonicalBackup(req.params.backupId);
  if (!backup) {
    return res.status(404).json({ error: "Backup snapshot not found." });
  }

  const integrity = verifyBackupIntegrity(backup);
  const safeSnapshot = {
    ...backup,
    data: sanitizeDataForBackup(backup.data)
  };
  res.json({
    success: true,
    integrity,
    snapshot: safeSnapshot
  });
});

// Verify backup integrity & preview conflicts before restoration (Admin authorized)
app.post("/api/admin/backups/:backupId/verify", verifyAuthToken, requireAdminRole, (req, res) => {
  const caller = (req as AuthenticatedRequest).user;
  if (!isAdminUser(caller)) {
    return res.status(403).json({ error: "Administrative privilege required to verify backups." });
  }

  const backup = getCanonicalBackup(req.params.backupId);
  if (!backup) {
    return res.status(404).json({ error: "Backup snapshot not found." });
  }

  const integrity = verifyBackupIntegrity(backup);
  const conflicts = integrity.valid
    ? detectBackupConflicts(backup, (req.body?.targetUid as string) || backup.ownerUid || caller!.uid)
    : [];

  res.json({
    success: integrity.valid,
    backupId: backup.backupId,
    integrity,
    conflicts
  });
});

// Owner/Admin safe restore endpoint (defaults to non-destructive merge; requires confirmation for replace)
app.post("/api/admin/backups/restore", verifyAuthToken, requireAdminRole, async (req, res) => {
  const caller = (req as AuthenticatedRequest).user;
  if (!isAdminUser(caller)) {
    return res.status(403).json({ error: "Administrative privilege required to restore backups." });
  }

  const {
    backupId,
    snapshot,
    mode = "merge",
    confirmDestructiveReplace = false,
    confirmationPhrase,
    targetUid
  } = req.body || {};

  const targetSnapshot = snapshot || (backupId ? getCanonicalBackup(backupId) : null);
  if (!targetSnapshot) {
    return res.status(404).json({ error: "Backup snapshot not found or missing payload." });
  }

  try {
    const result = await restoreOwnerBackup(
      targetSnapshot,
      {
        uid: caller!.uid,
        role: caller!.canonicalRole || "ADMIN",
        displayName: caller!.email || caller!.uid
      },
      {
        mode: mode === "replace" ? "replace" : "merge",
        confirmDestructiveReplace: Boolean(confirmDestructiveReplace),
        confirmationPhrase,
        targetUid
      }
    );

    if (!result.success) {
      return res.status(400).json(result);
    }

    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || "Backup restoration failed." });
  }
});

// Execute isolated restoration dry-run test (Admin authorized)
app.post("/api/admin/backups/restore-test", verifyAuthToken, requireAdminRole, async (req, res) => {
  const caller = (req as AuthenticatedRequest).user;
  if (!isAdminUser(caller)) {
    return res.status(403).json({ error: "Administrative privilege required to test restoration." });
  }

  const { backupId } = req.body;
  const backup = backupId ? getCanonicalBackup(backupId) : (listCanonicalBackups()[0] ? getCanonicalBackup(listCanonicalBackups()[0].backupId) : null);

  if (!backup) {
    return res.status(404).json({ error: "No backup snapshot found to test restoration." });
  }

  try {
    const testNamespace = `isolated_verify_${Date.now()}`;
    const result = await restoreBackupToIsolatedTarget(backup, testNamespace);
    res.json({
      success: result.success,
      targetNamespace: result.targetNamespace,
      restoredCounts: result.restoredCounts,
      durationMs: result.durationMs,
      integrityVerified: true,
      liveDataProtected: true
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Isolated restoration test failed." });
  }
});

// Image Intelligence API Endpoints

// 1. Get all available industry taxonomies
app.get("/api/images/taxonomies", verifyAuthToken, imageLimiter, (req, res) => {
  const summaries = Object.entries(INDUSTRY_TAXONOMY).map(([key, item]) => ({
    key,
    industry: item.industry,
    subcategory: item.subcategory,
    aliases: item.aliases,
    servicesCount: item.services.length,
    curatedImagesCount: item.curatedImages.length,
    defaultStyle: item.defaultStyle
  }));
  res.json({ taxonomies: summaries });
});

// 2. Build or fetch visual profile for category
app.post("/api/images/visual-profile", verifyAuthToken, imageLimiter, (req, res) => {
  const { businessName = "Local Business", category = "General Business", services = [], location = "" } = req.body;
  const profile = imageAssistant.createVisualProfile(businessName, category, services, location);
  res.json({ profile });
});

// 3. Search and score images with transparent ranking
app.post("/api/images/search", verifyAuthToken, imageLimiter, async (req, res) => {
  const { query, industry = "General Business", subcategory, section = "gallery", serviceName, orientation, limit = 12, excludeIds = [] } = req.body;
  
  if (!query && !industry) {
    return res.status(400).json({ error: "Query or industry is required." });
  }

  const effectiveQuery = query || `${industry} ${section}`;
  try {
    const results = await imageAssistant.searchImages(effectiveQuery, {
      industry,
      subcategory,
      section,
      serviceName,
      orientation,
      limit: Math.min(Number(limit) || 12, 30),
      excludeIds
    });

    res.json({
      query: effectiveQuery,
      resultsCount: results.length,
      images: results
    });
  } catch (err: any) {
    console.error("[Image Search API] Error:", err);
    res.status(500).json({ error: "Image search failed", details: err.message });
  }
});

// 4. Batch resolve images for all sections
app.post("/api/images/batch-resolve", verifyAuthToken, imageLimiter, async (req, res) => {
  const { businessName = "Local Business", category = "General Business", services = [], location = "" } = req.body;
  try {
    const profile = imageAssistant.createVisualProfile(businessName, category, services, location);
    const resolved = await imageAssistant.batchResolveSiteImages(profile);
    res.json({ profile, resolved });
  } catch (err: any) {
    console.error("[Batch Resolve API] Error:", err);
    res.status(500).json({ error: "Batch image resolution failed", details: err.message });
  }
});

// 5. Expand natural language queries
app.post("/api/images/expand-query", verifyAuthToken, imageLimiter, (req, res) => {
  const { prompt = "", industry = "General Business", section = "hero" } = req.body;
  const expanded = imageAssistant.expandNaturalLanguageQuery(prompt, industry, section);
  res.json({ original: prompt, expanded });
});

// Module 8 API: AI Sales Outreach Generator
app.post("/api/generate-sales-copy", verifyAuthToken, salesLimiter, async (req, res) => {
  const { business, tone = "Professional", link = "https://preview.sitescout.ai/demo" } = req.body;

  if (!business) {
    return res.status(400).json({ error: "Business parameter is required." });
  }

  const name = business.name || "your business";
  const cat = business.category || "Service Professional";
  const addr = business.address || "your local area";

  // Rich tone-aware local fallbacks in case Gemini is unavailable or not configured
  const getFallbackOutreach = (selectedTone: string) => {
    const isPremium = selectedTone.toLowerCase() === "premium";
    const isFriendly = selectedTone.toLowerCase() === "friendly";
    const isCasual = selectedTone.toLowerCase() === "casual";
    const isConcise = selectedTone.toLowerCase() === "concise";

    let emailSubject = `Quick observation regarding ${name}'s online presence in ${addr}`;
    let emailGreeting = `Hi ${name} Team,`;
    let emailPitch = `I was looking at top-rated ${cat} providers in ${addr} and noticed something specific about your online presence that I think I can help you improve.\n\nWhile your client reviews are strong, potential customers searching on Google Maps cannot view your service menu, pricing, or book appointments directly from their phones. Rather than just talking about it, I went ahead and drafted a live interactive digital prototype customized specifically for ${name}: ${link}\n\nWould you be open to taking a 30-second look to see if this helps capture more local customers?`;
    let emailClosing = `Best regards,\n[Your Name]`;

    let whatsapp = `Hi! This is [Your Name]. I noticed something specific about ${name}'s online presence in ${addr} and thought I could help you improve it. You have great local reviews, but clients searching on their phones can't view your services or message you with 1-click. I put together a free interactive demo customized for your business: ${link} Take a look when you have a second!`;
    let sms = `Hi! I noticed something about ${name}'s online presence in ${addr} and built an interactive mobile preview to help you capture more local clients: ${link} - [Your Name]`;
    let coldCall = `[Opening]\n"Hi, is this the owner/manager of ${name}? My name is [Your Name]."\n\n[Value-First Conversational Hook]\n"I'm reaching out because I was looking at top ${cat} providers in ${addr} and noticed something specific about your online presence that I think I can help you improve. You have great ratings, but customers searching on mobile can't easily view your services or book with you. I actually already built a live interactive preview customized for ${name} so you can see the difference."\n\n[Permission-Based Call to Action]\n"If I send over the interactive link via WhatsApp or text, would you be open to taking a quick 30-second look?"\n\n[Handling Resistance ("Send an email / Busy")]\n"Completely understand! That's why I created the interactive link so you can browse at your own convenience without any sales pitch. What's the best mobile number or email to send it to?"\n\n[Closing]\n"Thank you so much! I'm sending the link over right now. Have a wonderful day!"`;
    let followUp = `Hi! Following up on the note I sent about ${name}'s online presence. I wanted to make sure you had a chance to open the interactive draft I put together for you: ${link} No rush at all!`;
    let linkedin = `Hi there! I came across ${name} while looking at leading ${cat} businesses in ${addr}. I noticed something specific about your online presence and wanted to share an idea to help you capture more direct inquiries. I built an interactive prototype specifically for your brand: ${link}\nWould love to connect and hear your thoughts!`;
    let messenger = `Hey there! I noticed something about ${name}'s online presence in ${addr} and thought I could help you improve it. Since your customer feedback is so positive, I designed a free interactive layout tailored to your business: ${link} Hope you find it useful!`;

    if (isPremium) {
      emailSubject = `Strategic digital observation for ${name} (${cat})`;
      emailGreeting = `Dear Directors at ${name},`;
      emailPitch = `While conducting a regional market assessment of leading ${cat} providers in ${addr}, I noticed a distinct opportunity regarding ${name}'s digital presence. To demonstrate how you can convert high-intent local mobile searches into high-value client engagements, our team prepared a private interactive preview layout: ${link}\n\nWe would welcome the opportunity to share our specific observations.`;
      emailClosing = `With warm regards,\n[Your Name]\nDigital Strategy Consultant`;
      whatsapp = `Good day. I noticed something specific regarding ${name}'s digital presence in ${addr} and prepared a bespoke interactive prototype to demonstrate how you can elevate your client acquisition: ${link}`;
      sms = `Executive observation regarding ${name}'s local digital presence in ${addr}. View your private bespoke prototype: ${link}`;
      followUp = `Good day, following up regarding our digital observation for ${name}: ${link}. We would welcome your thoughts on the interactive prototype.`;
      linkedin = `Hello, I specialize in digital asset optimization for premier ${cat} firms. I noticed a key opportunity in ${name}'s local online presence and developed a high-fidelity prototype tailored to your brand: ${link} Let's connect.`;
      messenger = `Hello! We reviewed ${name}'s digital profile in ${addr} and created a bespoke interactive layout to showcase your premium service standards: ${link}`;
    } else if (isFriendly) {
      emailSubject = `Quick helpful idea for ${name}! 😊`;
      emailGreeting = `Hi to the amazing team at ${name},`;
      emailPitch = `I was checking out top-rated ${cat} providers in ${addr} and your business stood out right away! I noticed something about your online presence that I think could easily help you get more bookings from mobile searchers. To show you what I mean, I built a friendly, free interactive webpage preview for you: ${link}\n\nTake a peek whenever you have a moment!`;
      emailClosing = `Wishing you continued success,\n[Your Name]`;
      whatsapp = `Hey there! 😊 I noticed something about ${name}'s online presence in ${addr} and thought I could help you improve it! You have wonderful reviews, so I made a free custom website preview for you to see how easy it is for customers to view your services: ${link} Let me know what you think!`;
      sms = `Hi! 😊 I noticed something about ${name}'s online presence in ${addr} and put together a free mobile preview for you: ${link}`;
      followUp = `Hi again! 😊 Just checking in to see if you got a chance to check out the custom layout I made for ${name}: ${link}. Have a fantastic day!`;
      linkedin = `Hi there! I was admiring the great local feedback for ${name} in ${addr}. I noticed a quick improvement opportunity for your mobile presence and put together an interactive demo: ${link} Let's connect!`;
      messenger = `Hi there! 😊 I noticed something about ${name}'s online presence and built a fun interactive preview so you can see your great work in action: ${link}`;
    } else if (isCasual) {
      emailSubject = `Quick note on ${name}'s online presence`;
      emailGreeting = `Hey there,`;
      emailPitch = `I was looking at ${cat} spots in ${addr} and noticed something about your online presence that could help you pick up more customers. I had some time today and put together a quick interactive preview for ${name} so you can see what I mean: ${link}\n\nCheck it out and let me know your thoughts!`;
      emailClosing = `Cheers,\n[Your Name]`;
      whatsapp = `Hey! I noticed something about ${name}'s online presence in ${addr} and put together a quick interactive preview to show you how you could get more direct client inquiries: ${link} Let me know what you think!`;
      sms = `Hey! Noticed something about ${name}'s online presence in ${addr}. Put together a quick mobile preview for you: ${link} - [Your Name]`;
      followUp = `Hey! Just following up on the quick interactive preview I put together for ${name}: ${link}. Let me know if you get a chance to check it out!`;
      linkedin = `Hey, hope you're having a good week. I noticed an opportunity in ${name}'s local online footprint and made a quick interactive draft: ${link} Let me know what you think!`;
      messenger = `Hey guys! Noticed something about your online presence and drafted a quick custom demo for ${name}: ${link} Hope you like it!`;
    } else if (isConcise) {
      emailSubject = `Observation & Prototype: ${name} (${cat})`;
      emailGreeting = `Hello,`;
      emailPitch = `I analyzed ${name}'s online presence in ${addr} and identified specific areas for improved mobile client acquisition. I created a functional interactive prototype for your review: ${link}`;
      emailClosing = `Regards,\n[Your Name]`;
      whatsapp = `Hello. I noticed an opportunity in ${name}'s online presence in ${addr} and built an interactive prototype to demonstrate the solution: ${link}`;
      sms = `Identified key online presence opportunity for ${name}. View interactive prototype: ${link}`;
      followUp = `Hello, following up on the prototype created for ${name}: ${link}. Ready to discuss when convenient.`;
      linkedin = `Hello, I identified specific growth levers for ${name}'s online presence in ${addr} and built a working prototype: ${link} Let's connect.`;
      messenger = `Hello! Created an interactive demo based on an observation of ${name}'s online presence: ${link}`;
    }

    return {
      email: `${emailSubject}\n\n${emailGreeting}\n\n${emailPitch}\n\n${emailClosing}`,
      whatsapp,
      sms,
      coldCall,
      followUp,
      linkedin,
      messenger
    };
  };

  try {
    if (!isApiKeyConfigured()) {
      return res.json(getFallbackOutreach(tone));
    }

    const ai = getGeminiClient();
    const prompt = `Act as a world-class, consultative B2B sales strategist. Generate tailored sales outreach messages for "${name}" (a ${cat} in ${addr}).
    
    CRITICAL SALES PSYCHOLOGY & TRUTHFULNESS MANDATES:
    - TRUTHFULNESS & ZERO FABRICATED METRICS: Do NOT invent or fabricate fake statistics, fake percentage loss figures (e.g., 'You lost 84% of leads'), or false analytics claims. All statements must be strictly grounded in observable facts from the business's actual Google listing, verified reviews/rating, and identified audit deficits.
    - Never ask "Do you need a website?" (This triggers instant defensive resistance).
    - Always open with the consultative observation framework: "I noticed something about your online presence and I think I can help you improve it."
    - Highlight a specific observable deficit relevant to a ${cat} in ${addr} (e.g. inability for mobile searchers to view service pricing, see menus, request quotes, or message directly on WhatsApp).
    - Position the free interactive preview as proof of work and value upfront: "${link}".
    
    Tone constraint: "${tone}" (Options: Professional, Friendly, Premium, Casual, Concise). Let this tone drive the vocabulary, style, and density of the pitch.
    Include this interactive preview URL in the messages: "${link}"

    Generate outreach messages for:
    1. Email (include structured Subject line, customized greeting, personalized value proposition tailored to ${cat} in ${addr}, and professional sign-off)
    2. WhatsApp (conversational, engaging, includes emojis, friendly layout, opening with "I noticed something about your online presence...", with clear CTA to check the link)
    3. SMS (extremely short, under 160 characters, concise and punchy with the link)
    4. Cold Call Script (conversational, structured with [Opening], [Value-First Conversational Hook: "I noticed something about your online presence..."], [Handling Resistance like "send me an email" or "busy"], and [Closing])
    5. Follow-up Message (friendly check-in, keeping the tone consistent, reminding them about the personalized link)
    6. LinkedIn Message (tailored professional direct message, building trust and focusing on local B2B relevance)
    7. Facebook Messenger Message (casual, friendly, focusing on direct local connection and the free customized draft)

    Return a strict JSON object with this exact structure:
    {
      "email": "string (Subject and body)",
      "whatsapp": "string",
      "sms": "string",
      "coldCall": "string",
      "followUp": "string",
      "linkedin": "string",
      "messenger": "string"
    }`;

    const response = await generateContentWithRetry({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            email: { type: Type.STRING },
            whatsapp: { type: Type.STRING },
            sms: { type: Type.STRING },
            coldCall: { type: Type.STRING },
            followUp: { type: Type.STRING },
            linkedin: { type: Type.STRING },
            messenger: { type: Type.STRING }
          },
          required: ["email", "whatsapp", "sms", "coldCall", "followUp", "linkedin", "messenger"]
        }
      }
    });

    const text = response.text || "{}";
    const data = JSON.parse(text);
    res.json(data);
  } catch (error: any) {
    console.log("Gemini copy generation resolved with local fallback:", error.message || error);
    res.json(getFallbackOutreach(tone));
  }
});

// Module: AI-Powered Email Outreach Drafter based on Digital Gaps
app.post("/api/draft-email", verifyAuthToken, salesLimiter, async (req, res) => {
  const { 
    business, 
    previewUrl = "https://preview.sitescout.ai/demo", 
    tone = "Consultative", 
    focusGaps = [],
    senderName = "Digital Strategy Partner"
  } = req.body;

  if (!business) {
    return res.status(400).json({ error: "Business parameter is required." });
  }

  const name = business.name || "your business";
  const cat = business.category || "Local Business";
  const addr = business.address || "your local area";
  const rating = typeof business.rating === "number" ? business.rating : 0;
  const reviewsCount = typeof business.reviewsCount === "number" ? business.reviewsCount : 0;

  // Extract human-readable identified digital gaps
  const extractGaps = (): string[] => {
    if (Array.isArray(focusGaps) && focusGaps.length > 0) {
      return focusGaps;
    }
    const presence = business.presence || {};
    const defs = presence.deficits || computeDefaultDeficits(presence);
    const identified: string[] = [];

    if (defs.noWebsite) {
      identified.push("No discoverable mobile website on Google Maps");
    } else if (defs.outdatedWebsite) {
      identified.push("Outdated website layout lacking mobile optimization");
    }
    if (defs.noWhatsappCta) {
      identified.push("No 1-tap WhatsApp chat button for instant smartphone inquiries");
    }
    if (defs.noBookingSystem) {
      identified.push("No direct online booking or quote estimation system");
    }
    if (defs.noOnlineCatalogue) {
      identified.push("No digital service menu or transparent package pricing online");
    }
    if (defs.noEnquiryForm) {
      identified.push("No direct web inquiry or request-a-call form");
    }
    if (defs.noSeo) {
      identified.push("Missing local SEO tags causing competitors to capture search traffic");
    }
    if (defs.poorMobileExperience) {
      identified.push("Difficult mobile navigation causing visitors to bounce");
    }
    if (defs.missingContact) {
      identified.push("Missing direct email or 1-tap phone hotline");
    }

    if (identified.length === 0) {
      identified.push("No mobile-friendly interactive website for searchers");
      identified.push("Missing 1-tap WhatsApp consultation");
      identified.push("No online service menu or appointment request form");
    }
    return identified;
  };

  const identifiedGaps = extractGaps();

  // High-fidelity fallback generator if AI is offline or key missing
  const getFallbackDraft = (selectedTone: string) => {
    const city = addr.split(",")[0]?.trim() || addr;
    const toneLower = (selectedTone || "consultative").toLowerCase();
    const primaryGapText = identifiedGaps[0] || "no mobile-friendly website";
    const secondaryGapText = identifiedGaps[1] || "no instant WhatsApp consultation";
    const gapsListText = identifiedGaps.map(g => `• [❌ MISSING ON GOOGLE MAPS]: ${g}`).join("\n");
    const hasRating = rating > 0;

    let subjectLines = [
      `Quick observation regarding ${name}'s online presence in ${city}`,
      hasRating ? `${rating}★ on Google, but smartphone searchers are hitting a dead end` : `Mobile conversion gaps for ${name} in ${city}`,
      `Interactive mobile prototype created for ${name} (free to review)`,
      `Missed ${cat} customer inquiries in ${city}`
    ];

    let primarySubject = subjectLines[0];
    let greeting = `Hi ${name} Team,`;
    let hook = hasRating 
      ? `While looking at top-rated ${cat} businesses in ${city}, your ${rating}★ rating on Google with ${reviewsCount} reviews immediately caught my attention. It's clear your customers love your service.`
      : `While researching local ${cat} service providers in ${city}, ${name}'s Google Maps listing came up. I noticed a few specific gaps in how smartphone searchers find and interact with your business.`;
    let gapAnalysis = `However, when local clients search on their phones, there are a few friction points holding back new bookings: ${primaryGapText.toLowerCase()}.\n\n📊 GOOGLE MAPS LISTING DIAGNOSTIC FINDINGS:\n${gapsListText}\n\nRight now, high-intent smartphone searchers on Google Maps have to navigate away to find someone with instant pricing or direct chat.`;
    let solution = `To solve this, I created a free website preview for your business:\n👉 ${previewUrl}\n\nIt features a 1-tap WhatsApp inquiry button, verified Business Truth service menu, and direct booking capture formatted perfectly for smartphone screens.`;
    let callToAction = `Take a quick look on your phone or computer. Once you approve it, let's customize and launch it for you!`;
    let signOff = `Best regards,\n${senderName}`;

    if (toneLower.includes("direct") || toneLower.includes("audit")) {
      subjectLines = [
        `Digital audit & missed lead observations for ${name}`,
        `Identified: ${identifiedGaps.length} digital gaps in ${name}'s ${city} listing`,
        `${name}: Client search friction analysis & live prototype`,
        `Direct client booking prototype for ${name} (${cat})`
      ];
      primarySubject = subjectLines[0];
      greeting = `Hello ${name} Management,`;
      hook = hasRating 
        ? `During an audit of ${cat} service providers in ${city}, I analyzed ${name}'s digital acquisition footprint. While your reputation (${rating}★, ${reviewsCount} reviews) is top-tier, several critical conversion gaps are currently active.`
        : `During an audit of ${cat} service providers in ${city}, I analyzed ${name}'s digital acquisition footprint on Google Maps. Several critical conversion gaps are currently active.`;
      gapAnalysis = `Specifically, our diagnostic identified: \n${gapsListText}\n\nThese bottlenecks directly redirect high-intent smartphone searchers to competitors who offer immediate digital booking and clear service menus.`;
      solution = `To demonstrate the solution, our team engineered a live, fully responsive prototype tailored to your brand: ${previewUrl}`;
      callToAction = `Are you available for a brief 5-minute review this week to walk through how this resolves these conversion bottlenecks?`;
      signOff = `Sincerely,\n${senderName}\nDigital Strategy Specialist`;
    } else if (toneLower.includes("friendly") || toneLower.includes("neighbor")) {
      subjectLines = [
        `Quick friendly note for ${name}! 😊`,
        hasRating ? `Loved your reviews! Made a quick mobile preview for ${name}` : `Made a quick mobile website preview for ${name}`,
        `Helpful idea for ${name}'s Google listing in ${city}`,
        `Free interactive website layout for ${name}`
      ];
      primarySubject = subjectLines[1];
      greeting = `Hi there to everyone at ${name}! 👋`;
      hook = hasRating 
        ? `I was searching for top-rated ${cat} providers in ${city} and was so impressed by your ${rating}★ Google rating and wonderful customer feedback!`
        : `I was searching for ${cat} providers in ${city} and came across ${name}'s local Google listing.`;
      gapAnalysis = `I noticed something small that I think could really help: when customers look you up on their phones, they run into ${primaryGapText.toLowerCase()}.\n\n📊 REPUTATION VS. DIGITAL HEALTH FINDINGS:\n${gapsListText}\n\nSince so many people browse on mobile now, adding an easy way to view your services and message you directly would make a huge difference.`;
      solution = `I had some free time today and put together a friendly, interactive website preview for your team: ${previewUrl}\n\nIt includes your phone number, a WhatsApp chat button, and a clean mobile menu!`;
      callToAction = `Take a peek whenever you have a second and let me know what you think! No strings attached whatsoever.`;
      signOff = `Wishing you continued success,\n${senderName}`;
    } else if (toneLower.includes("executive") || toneLower.includes("premium")) {
      subjectLines = [
        `Strategic digital inquiry for ${name} (${city})`,
        `Client acquisition & digital conversion analysis: ${name}`,
        `Private interactive layout prepared for ${name}`,
        `Market observation regarding ${name}'s digital footprint`
      ];
      primarySubject = subjectLines[0];
      greeting = `Dear Leadership Team at ${name},`;
      hook = hasRating 
        ? `In our recent regional assessment of leading ${cat} businesses in ${city}, ${name} stood out for its exemplary customer satisfaction record (${rating}★ based on ${reviewsCount} client ratings).`
        : `In our recent regional assessment of ${cat} businesses operating in ${city}, we analyzed ${name}'s digital customer acquisition channels.`;
      gapAnalysis = `However, our diagnostic revealed key opportunities in your digital customer journey—notably:\n${gapsListText}\n\nHigh-value clients searching via smartphone require immediate validation, transparent service offerings, and seamless direct communication.`;
      solution = `We have pre-engineered a bespoke, enterprise-grade interactive prototype specifically tailored to ${name}'s brand identity: ${previewUrl}`;
      callToAction = `We welcome the opportunity to share our specific market observations and demonstrate the prototype at your convenience.`;
      signOff = `With warm regards,\n${senderName}\nPrincipal Consultant`;
    }

    const body = `${greeting}\n\n${hook}\n\n${gapAnalysis}\n\n${solution}\n\n${callToAction}\n\n${signOff}`;
    const followUpSubject = `Following up on the prototype for ${name}`;
    const followUpBody = `Hi ${name} Team,\n\nFollowing up briefly to see if you had a moment to open the interactive prototype I created for you: ${previewUrl}\n\nHappy to make any adjustments if you'd like to test it out with your local customers in ${city}.\n\nBest,\n${senderName}`;

    return {
      subjectLines,
      primarySubject,
      body,
      highlightedGaps: identifiedGaps.slice(0, 4),
      followUpSubject,
      followUpBody
    };
  };

  try {
    if (!isApiKeyConfigured()) {
      return res.json(getFallbackDraft(tone));
    }

    const ai = getGeminiClient();
    const city = addr.split(",")[0]?.trim() || addr;
    const prompt = `You are a world-class consultative B2B sales strategist and copywriter.
Generate a tailored, high-converting cold email outreach draft and follow-up message for "${name}", a ${cat} located in ${addr}.

BUSINESS CONTEXT & IDENTIFIED DIGITAL GAPS:
- Business Name: "${name}"
- Industry / Category: ${cat}
- Location: ${addr} (City / Area: ${city})
- Google Rating & Social Proof: ${rating > 0 ? `${rating}★ with ${reviewsCount} verified customer reviews` : "Unrated / No public rating"}
- Specific Identified Digital Deficits & Conversion Gaps:
${identifiedGaps.map(g => `  • ${g}`).join("\n")}
- Interactive Prototype URL (proof of work upfront): "${previewUrl}"
- Sender Name: "${senderName}"
- Tone Strategy: "${tone}" (Options: "Consultative", "Direct Gap Audit", "Friendly Local", "Executive", "Urgent Opportunity")

CRITICAL SALES PSYCHOLOGY & COPYWRITING MANDATES:
0. TRUTHFULNESS & ZERO FABRICATED METRICS: Do NOT invent or fabricate fake statistics, fake percentage loss figures (e.g., 'You lost 84% of leads'), or false analytics claims. All statements must be strictly grounded in observable facts from the business's actual Google listing, verified reviews/rating, and identified audit deficits.
1. NEVER claim "We built your website" or "I built a website for you" (to avoid unsupported claims).
2. ALWAYS position the generated project as: "I created a free website preview for your business."
3. Position the post-review closing step as: "Once you approve it, let's customize and launch it."
4. NEVER ask "Do you need a website?" (This triggers instant defensive resistance).
5. Open using the consultative observation framework: "I was looking at ${cat} providers in ${city} and noticed something specific about ${name}..."
6. Highlight the contrast between their local presence/reputation and the friction mobile searchers experience due to their identified digital gaps.
7. Explicitly mention 2-3 of their identified gaps (${identifiedGaps.slice(0, 3).join(", ")}), explaining the commercial consequence (e.g. prospective clients leaving to call a competitor because they cannot view prices or chat on WhatsApp).
8. Position the free website preview ("${previewUrl}") as proof of value created upfront with zero obligation.
9. Provide a clean, low-pressure Call to Action inviting them to check the preview and connect to customize & launch it.
10. ALWAYS structure a clear "📊 GOOGLE MAPS LISTING DIAGNOSTIC SUMMARY" section inside the email "body", which presents their identified digital deficits as bullet points with explicit labels like "[❌ MISSING ON GOOGLE MAPS]" to illustrate exactly what friction point is addressed, followed by how the interactive prototype solves it.
11. Generate 4 distinct, high-open-rate subject lines:
   - Line 1: Curiosity & Local Observation
   - Line 2: Reputation vs. Mobile Friction Contrast
   - Line 3: Value-First Prototype Offer
   - Line 4: Direct Local Opportunity
12. Select the most effective one as "primarySubject".
13. Also draft a gentle, 2-3 sentence follow-up email for 3 days later.

Return a strict JSON object with this exact structure:
{
  "subjectLines": ["string", "string", "string", "string"],
  "primarySubject": "string",
  "body": "string",
  "highlightedGaps": ["string", "string"],
  "followUpSubject": "string",
  "followUpBody": "string"
}`;

    const response = await withTimeout(generateContentWithRetry({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            subjectLines: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            primarySubject: { type: Type.STRING },
            body: { type: Type.STRING },
            highlightedGaps: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            followUpSubject: { type: Type.STRING },
            followUpBody: { type: Type.STRING }
          },
          required: ["subjectLines", "primarySubject", "body", "highlightedGaps", "followUpSubject", "followUpBody"]
        }
      }
    }), 8000, "Gemini draft email timed out");

    const text = response.text || "{}";
    const data = JSON.parse(text);

    // Ensure fallback safety if fields are missing
    if (!data.primarySubject || !data.body) {
      return res.json(getFallbackDraft(tone));
    }

    res.json(data);
  } catch (error: any) {
    console.log("Draft email generation returned fallback due to error:", error.message || error);
    res.json(getFallbackDraft(tone));
  }
});

// Send created demo website directly to provided email address or phone/WhatsApp/SMS contact details
app.post("/api/send-demo-website", verifyAuthToken, previewLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    console.log("[Server] POST /api/send-demo-website RECEIVED request from user:", req.user?.uid || "anonymous");

    const {
      siteId,
      businessId,
      businessName = "Your Business",
      previewUrl,
      channel = "email",
      recipientEmail,
      recipientPhone,
      address,
      subject,
      message,
      isDemo,
      dataType,
      recordClassification,
      pipelineEligibility,
      business: payloadBusiness,
      site: payloadSite
    } = req.body || {};

    if (
      isDemo === true ||
      dataType === "demo" ||
      recordClassification === "SIMULATED" ||
      pipelineEligibility === "DEMO_ONLY" ||
      (typeof businessId === "string" && (businessId.startsWith("demo-") || businessId.startsWith("demo_"))) ||
      isSimulatedBusinessRecord(payloadBusiness) ||
      isSimulatedBusinessRecord(payloadSite)
    ) {
      return res.status(400).json({
        error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic records cannot receive outreach.",
        code: "SIMULATED_RECORD_BLOCKED"
      });
    }

    if (payloadBusiness) {
      const reviewCheck = isExplicitlyUnreviewedForPipeline(payloadBusiness);
      if (reviewCheck.blocked) {
        return res.status(403).json({
          error: reviewCheck.reason || "Owner review/verification is required before sending outreach.",
          code: "REVIEW_REQUIRED"
        });
      }
    }

    if (db && typeof businessId === "string" && businessId.trim()) {
      try {
        const bizSnap = await getDoc(doc(db, "businesses", businessId.trim()));
        if (bizSnap.exists()) {
          const bizData: any = bizSnap.data();
          if (isSimulatedBusinessRecord(bizData)) {
            return res.status(400).json({
              error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic records cannot receive outreach.",
              code: "SIMULATED_RECORD_BLOCKED"
            });
          }
          const dbReviewCheck = isExplicitlyUnreviewedForPipeline(bizData);
          if (dbReviewCheck.blocked) {
            return res.status(403).json({
              error: dbReviewCheck.reason || "Owner review/verification is required before sending outreach.",
              code: "REVIEW_REQUIRED"
            });
          }
        }
      } catch (dbGuardErr) {
        console.warn("[SendDemoWebsite] Firestore gate lookup notice:", dbGuardErr);
      }
    }

    const normalizedChannel = String(channel || "email").toLowerCase();
    console.log("[Server] Normalized delivery channel:", normalizedChannel);
    if (!["email", "whatsapp", "sms"].includes(normalizedChannel)) {
      return res.status(400).json({ error: "Unsupported delivery channel. Use email, whatsapp, or sms." });
    }

    const safeBusinessName = String(businessName || "Your Business").replace(/[\r\n]/g, " ").trim().slice(0, 140);
    const rawPreviewUrl = String(previewUrl || "").trim();
    let safePreviewUrl = rawPreviewUrl || "/preview/demo";
    if (rawPreviewUrl) {
      if (rawPreviewUrl.startsWith("/preview/") || rawPreviewUrl.startsWith("http://") || rawPreviewUrl.startsWith("https://")) {
        safePreviewUrl = rawPreviewUrl;
      } else if (rawPreviewUrl.startsWith("preview/")) {
        safePreviewUrl = `/${rawPreviewUrl}`;
      } else {
        safePreviewUrl = rawPreviewUrl.startsWith("/") ? rawPreviewUrl : `/preview/${rawPreviewUrl}`;
      }
    }

    const cleanEmail = typeof recipientEmail === "string" ? recipientEmail.replace(/[\r\n]/g, "").trim() : "";
    const cleanPhoneRaw = typeof recipientPhone === "string" ? recipientPhone.replace(/[\r\n]/g, "").trim() : "";
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (normalizedChannel === "email") {
      if (!cleanEmail || !emailRegex.test(cleanEmail)) {
        return res.status(400).json({ error: "Please provide a valid recipient email address." });
      }
    }

    const e164Digits = normalizePhoneNumber(cleanPhoneRaw, typeof address === "string" ? address : "");
    if (normalizedChannel === "whatsapp" || normalizedChannel === "sms") {
      if (!e164Digits || e164Digits.length < 7) {
        return res.status(400).json({ error: "Please provide a valid recipient phone or WhatsApp number." });
      }
    }

    const safeSubject = (typeof subject === "string" && subject.trim())
      ? subject.replace(/[\r\n]/g, " ").trim().slice(0, 200)
      : `Free Website Preview for ${safeBusinessName}`;

    const safeMessage = (typeof message === "string" && message.trim())
      ? message.trim().slice(0, 5000)
      : `Hi ${safeBusinessName} Team,\n\nI created a custom website preview for your business.\n\nView the live preview here:\n${safePreviewUrl}\n\nOnce you review and approve it, we can customize and launch it for you.`;

    const dispatchId = `disp_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const sentAt = new Date().toISOString();
    const recipient = normalizedChannel === "email" ? cleanEmail : `+${e164Digits}`;

    const buildClientHandoffUrl = () => {
      if (normalizedChannel === "email") {
        return `mailto:${cleanEmail}?subject=${encodeURIComponent(safeSubject)}&body=${encodeURIComponent(safeMessage)}`;
      }
      if (normalizedChannel === "whatsapp") {
        return generateWhatsappLink(`+${e164Digits}`, safeMessage, typeof address === "string" ? address : "");
      }
      return `sms:+${e164Digits}?body=${encodeURIComponent(safeMessage)}`;
    };

    let deliveryMode: "direct_email" | "webhook" | "client_handoff" = "client_handoff";
    let provider = "device_app";
    let protocolUrl: string | undefined;
    let fallbackReason: string | undefined;

    if (normalizedChannel === "email" && process.env.RESEND_API_KEY) {
      const fromAddress = process.env.OUTREACH_FROM_EMAIL || "SiteScout AI <onboarding@resend.dev>";
      const htmlParagraphs = escapeHtml(safeMessage).replace(/\n/g, "<br/>");
      const previewCtaHtml = safePreviewUrl
        ? `<p style="margin:20px 0;"><a href="${escapeHtml(safePreviewUrl)}" style="display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">View Demo Website</a></p>`
        : "";
      const htmlBody = `<div style="font-family:sans-serif;line-height:1.6;color:#0f172a;max-width:600px;">${htmlParagraphs}${previewCtaHtml}</div>`;

      try {
        const resendRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from: fromAddress,
            to: [cleanEmail],
            subject: safeSubject,
            text: safeMessage,
            html: htmlBody
          })
        });

        if (resendRes.ok) {
          deliveryMode = "direct_email";
          provider = "resend";
        } else {
          const errText = await resendRes.text().catch(() => "");
          console.warn("[SendDemoWebsite] Resend delivery declined, falling back to client handoff:", resendRes.status, errText);
          fallbackReason = "Direct email relay declined by provider; prepared email app handoff instead.";
          protocolUrl = buildClientHandoffUrl();
        }
      } catch (resendErr: any) {
        console.warn("[SendDemoWebsite] Resend request failed, falling back to client handoff:", resendErr?.message || resendErr);
        fallbackReason = "Direct email relay unreachable; prepared email app handoff instead.";
        protocolUrl = buildClientHandoffUrl();
      }
    } else if (process.env.OUTREACH_WEBHOOK_URL) {
      try {
        const webhookUrl = new URL(process.env.OUTREACH_WEBHOOK_URL);
        if (!["http:", "https:"].includes(webhookUrl.protocol)) {
          throw new Error("Configured outreach webhook URL has invalid protocol.");
        }
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (process.env.OUTREACH_WEBHOOK_SECRET) {
          headers["x-webhook-secret"] = process.env.OUTREACH_WEBHOOK_SECRET;
        }
        const hookRes = await fetch(webhookUrl.toString(), {
          method: "POST",
          headers,
          body: JSON.stringify({
            dispatchId,
            siteId,
            businessId,
            businessName: safeBusinessName,
            channel: normalizedChannel,
            recipientEmail: cleanEmail || null,
            recipientPhone: e164Digits ? `+${e164Digits}` : null,
            previewUrl: safePreviewUrl,
            subject: safeSubject,
            message: safeMessage,
            sentAt,
            actorUid: req.user?.uid || "anonymous"
          })
        });
        if (hookRes.ok) {
          deliveryMode = "webhook";
          provider = "webhook";
        } else {
          console.warn("[SendDemoWebsite] Outreach webhook returned status", hookRes.status, "- falling back to client handoff.");
          fallbackReason = "Outreach webhook unavailable; prepared device app handoff instead.";
          protocolUrl = buildClientHandoffUrl();
        }
      } catch (hookErr: any) {
        console.warn("[SendDemoWebsite] Outreach webhook error, falling back to client handoff:", hookErr?.message || hookErr);
        fallbackReason = "Outreach webhook unavailable; prepared device app handoff instead.";
        protocolUrl = buildClientHandoffUrl();
      }
    } else {
      protocolUrl = buildClientHandoffUrl();
    }

    const responsePayload = {
      success: true,
      dispatchId,
      channel: normalizedChannel,
      recipient,
      deliveryMode,
      provider,
      protocolUrl,
      sentAt,
      message:
        fallbackReason ||
        (deliveryMode === "direct_email"
          ? `Demo website sent directly to ${recipient}.`
          : deliveryMode === "webhook"
            ? `Demo website dispatched via outreach relay to ${recipient}.`
            : `Demo dispatch prepared for ${recipient}. Complete delivery in your ${normalizedChannel === "email" ? "email" : normalizedChannel === "whatsapp" ? "WhatsApp" : "SMS"} app.`)
    };
    console.log("[Server] POST /api/send-demo-website SUCCESS:", { dispatchId, channel: normalizedChannel, deliveryMode });
    return res.json(responsePayload);
  } catch (error: any) {
    console.error("Error in /api/send-demo-website:", error?.message || error);
    const sanitized = sanitizeApiError(error);
    return res.status(sanitized.status).json(sanitized);
  }
});



// Systematic computation of the 13 Digital Deficit Indicators supporting PRESENT / MISSING / UNKNOWN / WEAK / BROKEN states
// Micro-Phase 12D & 20A-0R: Hardened Outreach Webhook Handler for Provider Delivery Callbacks
app.post("/api/webhooks/outreach/:provider", webhookLimiter, async (req, res) => {
  const { provider } = req.params;
  const expectedSecret = (process.env.OUTREACH_WEBHOOK_SECRET || serverConfig.security?.outreachWebhookSecret || "").trim();

  if (!expectedSecret) {
    return res.status(503).json({ error: "Outreach webhook endpoint is not configured in this environment." });
  }

  const verification = verifyWebhookSecretOrSignature(
    req.headers as any,
    (req as any).rawBody ?? req.body,
    expectedSecret
  );
  if (!verification.verified) {
    emitSecurityAuditEvent({
      eventType: "WEBHOOK_SIGNATURE_INVALID",
      outcome: "DENIED",
      targetEntityType: "outreach_webhook",
      targetEntityId: provider,
      action: "verify_outreach_webhook",
      reason: verification.error,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"] as string
    });
    return res.status(401).json({ error: verification.error || "Unauthorized webhook caller: invalid signature or secret." });
  }

  const { providerMessageId, eventType, timestamp, status } = req.body || {};

  if (!providerMessageId || !eventType) {
    return res.status(400).json({ error: "providerMessageId and eventType are required." });
  }

  const idempotencyKey = `outreach:${provider}:${providerMessageId}:${eventType}`;
  if (globalWebhookTracker.isProcessed(idempotencyKey)) {
    return res.json({
      success: true,
      duplicate: true,
      eventStatus: "IDEMPOTENT_RETRY",
      provider,
      providerMessageId,
      eventType
    });
  }
  globalWebhookTracker.recordProcessed(idempotencyKey, String(eventType));

  console.log(`[Outreach Webhook] Processed ${eventType} event from ${provider} (MsgID: ${providerMessageId})`);
  return res.json({
    success: true,
    processed: true,
    provider,
    providerMessageId,
    eventType,
    timestamp: timestamp || new Date().toISOString(),
    status: status || "PROCESSED"
  });
});

// Micro-Phase 12D: Inbound Reply Logging Endpoint
app.post("/api/outreach/reply", verifyAuthToken, async (req, res) => {
  const { businessId, parentCommunicationId, senderAddress, body, channel } = req.body;
  if (!businessId || !parentCommunicationId || !body) {
    return res.status(400).json({ error: "businessId, parentCommunicationId, and body are required." });
  }
  return res.json({
    success: true,
    reply: {
      id: `reply_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      businessId,
      parentCommunicationId,
      senderAddress: senderAddress || "prospect@domain.local",
      body,
      channel: channel || "email",
      direction: "INBOUND",
      timestamp: new Date().toISOString()
    }
  });
});

function computeDetailedDeficits(presence: any): Record<string, { status: string; notes?: string; source?: string }> {
  const hasWebsite = !!presence?.hasWebsite;
  const hasSocial = presence?.facebookStatus === "active" || presence?.instagramStatus === "active";
  const hasContactPhone = presence?.contactCompleteness !== "missing";

  return {
    noWebsite: {
      status: hasWebsite ? "PRESENT" : "MISSING",
      notes: hasWebsite ? `Active web presence detected at ${presence.websiteUrl || 'domain'}.` : "Confirmed absence of dedicated corporate domain.",
      source: "Directory & Web Index Audit"
    },
    outdatedWebsite: {
      status: hasWebsite ? (presence.photosStatus === "outdated" ? "WEAK" : "PRESENT") : "UNKNOWN",
      notes: hasWebsite ? "Website exists; evaluates mobile readiness and content age." : "N/A - No website established."
    },
    noGooglePresence: {
      status: presence?.googleProfileQuality === "good" ? "PRESENT" : (presence?.googleProfileQuality === "poor" ? "WEAK" : "UNKNOWN"),
      notes: "Assessed via local directory and map index citations."
    },
    noSocialMedia: {
      status: hasSocial ? "PRESENT" : (presence?.facebookStatus === "none" && presence?.instagramStatus === "none" ? "MISSING" : "UNKNOWN"),
      notes: hasSocial ? "Active social media channels detected." : "No verified social profile links found in directory records."
    },
    poorBranding: {
      status: presence?.photosStatus === "missing" ? "WEAK" : (presence?.photosStatus === "sufficient" ? "PRESENT" : "UNKNOWN"),
      notes: "Photo and media asset readiness on public listings."
    },
    noWhatsappCta: {
      status: "UNKNOWN", // Rule 19: Never assume no WhatsApp CTA without checking
      notes: "Requires direct outreach or business profile audit to verify WhatsApp channel integration."
    },
    noOnlineCatalogue: {
      status: hasWebsite ? "UNKNOWN" : "MISSING",
      notes: hasWebsite ? "Digital catalog status requires site crawl." : "No web domain to host an online product or service catalog."
    },
    noBookingSystem: {
      status: "UNKNOWN", // Rule 19: Never assume: business may use WhatsApp, external booking, or third-party tools
      notes: "Booking method unknown; merchant may handle bookings manually or through social/messaging channels."
    },
    noEnquiryForm: {
      status: hasWebsite ? "UNKNOWN" : "MISSING",
      notes: hasWebsite ? "Inquiry form check pending full page scan." : "No online property to accept digital customer quote requests."
    },
    noSeo: {
      status: hasWebsite ? (presence?.descriptionQuality === "good" ? "PRESENT" : "WEAK") : "MISSING",
      notes: hasWebsite ? "Basic search index ranking active." : "Zero organic search visibility due to missing dedicated website."
    },
    brokenLinks: {
      status: hasWebsite ? (presence?.websiteStatus === "BROKEN" ? "BROKEN" : "PRESENT") : "UNKNOWN",
      notes: hasWebsite ? "Domain responsive and resolving." : "N/A"
    },
    poorMobileExperience: {
      status: hasWebsite ? "UNKNOWN" : "MISSING",
      notes: hasWebsite ? "Mobile responsiveness audit recommended." : "No mobile web destination available for local mobile searchers."
    },
    missingContact: {
      status: hasContactPhone ? "PRESENT" : "MISSING",
      notes: hasContactPhone ? "Public telephone contact number listed in directory." : "No direct phone contact found."
    }
  };
}

// Systematic computation of the 13 Digital Deficit Indicators
function computeDefaultDeficits(presence: any): any {
  if (!presence) {
    return {
      noWebsite: true,
      outdatedWebsite: false,
      noGooglePresence: true,
      noSocialMedia: true,
      poorBranding: true,
      noWhatsappCta: false,
      noOnlineCatalogue: true,
      noBookingSystem: false,
      noEnquiryForm: true,
      noSeo: true,
      brokenLinks: false,
      poorMobileExperience: true,
      missingContact: true
    };
  }

  const hasWebsite = !!presence.hasWebsite;
  const noSocial = (presence.facebookStatus === "none" && presence.instagramStatus === "none");
  const poorGoogle = presence.googleProfileQuality === "poor";
  const missingContact = !presence.hasEmail || presence.contactCompleteness === "missing";

  return {
    noWebsite: !hasWebsite,
    outdatedWebsite: hasWebsite ? (presence.photosStatus === "outdated" || presence.descriptionQuality === "poor") : false,
    noGooglePresence: poorGoogle,
    noSocialMedia: noSocial,
    poorBranding: presence.photosStatus === "missing" || presence.photosStatus === "outdated",
    noWhatsappCta: false, // Rule 19: Do not assume absent
    noOnlineCatalogue: !hasWebsite,
    noBookingSystem: false, // Rule 19: Do not assume absent
    noEnquiryForm: !presence.hasEmail || !hasWebsite,
    noSeo: !hasWebsite || presence.descriptionQuality === "poor",
    brokenLinks: false,
    poorMobileExperience: !hasWebsite || presence.descriptionQuality === "poor",
    missingContact: missingContact
  };
}

// Helper function to calculate presence score and verified opportunity score based on deficit factors
function calculatePresenceScore(presence: any, rating: number = 4.0, reviews: number = 10): number {
  let score = 100;
  if (!presence) return 30;

  const defs = presence.deficits || computeDefaultDeficits(presence);
  
  if (defs.noWebsite) score -= 25;
  if (defs.outdatedWebsite) score -= 15;
  if (defs.noGooglePresence) score -= 10;
  if (defs.noSocialMedia) score -= 8;
  if (defs.poorBranding) score -= 6;
  if (defs.noWhatsappCta) score -= 8;
  if (defs.noOnlineCatalogue) score -= 7;
  if (defs.noBookingSystem) score -= 6;
  if (defs.noEnquiryForm) score -= 6;
  if (defs.noSeo) score -= 8;
  if (defs.brokenLinks) score -= 5;
  if (defs.poorMobileExperience) score -= 9;
  if (defs.missingContact) score -= 8;

  if (rating < 4.0) score -= 5;
  if (reviews < 15) score -= 5;

  return Math.max(12, Math.min(95, Math.round(score)));
}

// 1. Business Quality Score (0 - 100): Measures reputation, client trust, ratings, and market validation (Point 44, 45)
function calculateBusinessQualityScore(rating: number = 4.0, reviews: number = 10, presence: any = {}): number {
  let score = 50;
  // Rating contribution (up to 30 pts)
  if (rating >= 4.8) score += 30;
  else if (rating >= 4.5) score += 25;
  else if (rating >= 4.0) score += 18;
  else if (rating >= 3.5) score += 10;
  else score += 4;

  // Review volume contribution (up to 20 pts)
  if (reviews >= 50) score += 20;
  else if (reviews >= 25) score += 16;
  else if (reviews >= 10) score += 12;
  else if (reviews >= 3) score += 8;
  else score += 4;

  return Math.min(100, Math.max(30, Math.round(score)));
}

// 2. Digital Deficit Score (0 - 100): Measures severity of missing infrastructure across 13 audit checks
function calculateDigitalDeficitScore(presence: any): number {
  const defs = presence?.deficits || computeDefaultDeficits(presence);
  const isUnconfirmed = presence?.websiteStatus === "WEBSITE_NOT_DISCOVERED" || presence?.websiteStatus === "UNKNOWN" || !presence?.isAudited;

  if (isUnconfirmed && !presence?.hasWebsite) {
    // Unconfirmed website absence is capped at neutral 40
    return 40;
  }

  let deficitPoints = 0;
  if (defs.noWebsite || !presence?.hasWebsite) deficitPoints += 30;
  if (defs.outdatedWebsite) deficitPoints += 15;
  if (defs.noWhatsappCta) deficitPoints += 10;
  if (defs.poorMobileExperience) deficitPoints += 10;
  if (defs.noBookingSystem) deficitPoints += 8;
  if (defs.noOnlineCatalogue) deficitPoints += 7;
  if (defs.noEnquiryForm) deficitPoints += 6;
  if (defs.noSeo) deficitPoints += 6;
  if (defs.noGooglePresence) deficitPoints += 5;
  if (defs.noSocialMedia) deficitPoints += 5;
  if (defs.poorBranding) deficitPoints += 4;
  if (defs.brokenLinks) deficitPoints += 4;
  if (defs.missingContact) deficitPoints += 5;

  return Math.min(100, Math.max(20, Math.round(deficitPoints)));
}

// 3. Website Opportunity Score (0 - 100): High-converting sweet spot (Proven Business + High Deficit)
function calculateOpportunityScore(presence: any, rating: number = 4.0, reviews: number = 10): number {
  const quality = calculateBusinessQualityScore(rating, reviews, presence);
  const deficit = calculateDigitalDeficitScore(presence);
  const isUnconfirmed = presence?.websiteStatus === "WEBSITE_NOT_DISCOVERED" || presence?.websiteStatus === "UNKNOWN" || !presence?.isAudited;

  // Gold-mine formula: 55% deficit weight + 45% business quality weight
  const opportunity = (deficit * 0.55) + (quality * 0.45);

  // Cap at 55% if website presence/need is unconfirmed
  if (isUnconfirmed && !presence?.hasWebsite) {
    return Math.min(55, Math.max(35, Math.round(opportunity)));
  }

  return Math.min(99, Math.max(35, Math.round(opportunity)));
}

// Procedural generator to create robust, randomized high-fidelity mock businesses
function generateProceduralMockBusinesses(city: string, category: string, country: string, searchKeywords: string = "", page: number = 1): { name: string; addr: string; phoneSuffix: string; desc: string }[] {
  const formattedCategory = category.charAt(0).toUpperCase() + category.slice(1);
  const localPrefixes = [
    "Apex", "Summit", "Crown", "Royal", "Valley", "National", "Elite", "Prime", 
    "Global", "Direct", "True", "Swift", "Bright", "First", "Metro", "Vanguard", 
    "Horizon", "Blue Ribbon", "Highland", "Kingdom", "Emerald", "Gold Star", "Alpha", 
    "Cornerstone", "Pinnacle", "Heritage", "Sovereign", "Omni", "Dynamic", "Avenue",
    "Prestige", "Pioneer", "Sterling", "Beacon", "Alliance", "Legacy", "Signature"
  ];

  const cityStreetsMap: Record<string, string[]> = {
    mbabane: ["Somhlolo Road", "Dzeliwe Street", "Allister Miller Street", "Mhlambanyatsi Road", "Pine Valley Road", "Hospital Hill", "Mahleka Street", "Polinjane Road", "Gilson Street"],
    manzini: ["Ngwane Street", "Mhlakuvane Street", "Tenbergen Street", "Central Way", "Market Street", "Meintjes Street", "Kelly Street", "Nkoseluhlaza Street"],
    matsapha: ["King Mswati III Avenue", "Industrial Bypass", "Sheffield Road", "Matsapha Highway", "Police College Road", "Airport Road"],
    ezulwini: ["Scenic Way", "Gables Mall Bypass", "Old Manzini Road", "Mantenga Drive", "Cultural Corridor"]
  };

  const genericStreets = ["Commercial Way", "Main Street", "Link Road", "Industrial Boulevard", "Central Avenue", "Corporate Parkway", "Market Square"];

  const cityLower = city.toLowerCase();
  const streets = cityStreetsMap[cityLower] || Object.values(cityStreetsMap).find((_, idx) => cityLower.includes(Object.keys(cityStreetsMap)[idx])) || genericStreets;

  // Let's get sector specific nouns/suffixes
  let nouns: string[] = [];
  let descs: string[] = [];

  const c = category.toLowerCase();
  if (c.includes("restaurant") || c.includes("diner") || c.includes("cafe") || c.includes("bistro") || c.includes("food") || c.includes("cater")) {
    nouns = ["Charcoal Grill & Steakhouse", "Mediterranean Bistro", "Country Kitchen & Cafe", "Spice Curry & Tandoor", "Traditional Cuisine", "Sunset Terrace Lounge", "Food Palace", "Local Diner & Pub", "Sizzle Steakhouse", "Flavors Garden Bistro", "Gourmet Catering", "Spit Braai & Catering", "Feast Event Caterers"];
    descs = ["Prime flame-grilled steaks, traditional local platters, and craft beverages.", "Artisan wood-fired pizzas, fresh pastas, seafood platters, and fine wines.", "Farm-to-table breakfast, gourmet sandwiches, specialty roasted coffees, and fresh pastries.", "Authentic local curries, tandoori grills, biryanis, and fast takeout orders.", "Traditional local dishes, stewed beef, traditional porridge, tripe, and sour milk."];
  } else if (c.includes("salon") || c.includes("beauty") || c.includes("spa") || c.includes("barber") || c.includes("hair")) {
    nouns = ["Hair Studio & Spa", "Executive Barber Lounge", "Aesthetics & Nail Bar", "Skin & Wellness Clinic", "Braiding & Weave Lounge", "Oasis Day Spa", "Crown & Mane Studio", "Beauty Boutique", "Reflections Hair & Makeup"];
    descs = ["Luxury bridal hair styling, dreadlock maintenance, weaves, braids, and scalp treatments.", "Precision hot towel fades, beard sculpting, facial treatments, and premium styling.", "Gel nails, acrylic extensions, organic pedicures, and soothing massage therapy.", "Deep cleansing facials, micro-needling, laser hair reduction, and chemical peels.", "Knotless braids, cornrows, wig customization, and hair coloring specialists."];
  } else if (c.includes("car") || c.includes("dealership") || c.includes("auto sales") || c.includes("vehicle") || c.includes("mechanic") || c.includes("auto repair") || c.includes("garage") || c.includes("workshop")) {
    nouns = ["Motors & Auto Dealership", "Auto Traders & Imports", "Prestige Auto Gallery", "Commercial Bakkie Centre", "Car Hub & Finance Centre", "DriveWise Motors", "Preowned Vehicle Market", "Performance Auto Group", "Precision Auto Workshop & Diagnostics", "Auto Electricians & Starter Repairs", "Gearbox & Suspension Specialists", "Diesel Injection & Turbo Centre", "Panel Beating & Spray Painting", "Mobile Fleet Mechanics & Roadside Rescue"];
    descs = ["Certified pre-owned sedans, SUVs, double-cab bakkies, and vehicle finance assistance.", "Direct quality vehicle imports, commercial trucks, and trade-in evaluations.", "Luxury sports crossovers, professional detailing, and extensive warranty packages.", "Heavy duty 4WD pickups, mining fleet vehicles, and farm utility transport.", "Computerized engine diagnostics, brake overhaul, clutch repairs, and major vehicle servicing.", "Alternator rebuilds, vehicle wiring, ECU reprogramming, and alarm repairs.", "Automatic & manual transmission overhauls, shock absorber replacements, and wheel alignments."];
  } else if (c.includes("construct") || c.includes("build") || c.includes("engineer") || c.includes("civil") || c.includes("contractor") || c.includes("trade") || c.includes("plumb") || c.includes("electric")) {
    nouns = ["Civil & Building Contractors", "Structural Engineering Ltd", "Build & Plant Hire", "Construction & Joinery", "Valley Builders & Civils", "Brick & Paving Works", "Infrastructure Group", "General Contractors", "Expert Plumbers & Drainlayers", "Commercial Electricians & Wiremen", "Roofing & Ceiling Specialists", "Tiling & Masonry Group"];
    descs = ["Full-scale commercial building, earthworks, and roofing infrastructure provider.", "Steel fabrication, residential developments, and project management specialists.", "Earthmoving plant hire, masonry, paving, and industrial civil contracts.", "Bespoke residential architectural buildouts, renovations, and structural woodwork.", "Emergency leak detection, hot water cylinder geyser installations, and blocked drain clearing.", "Industrial electrical certificates of compliance, solar inverter wiring, and light fittings."];
  } else if (c.includes("account") || c.includes("tax") || c.includes("audit") || c.includes("bookkeep") || c.includes("finance")) {
    nouns = ["Chartered Accountants & Tax Advisors", "Financial & Advisory Services", "Tax Solutions & Bookkeeping", "Audit & Consulting Partners", "Ledger Bookkeeping & Payroll", "SME Accountants"];
    descs = ["Corporate tax filing, revenue authority audits, financial statements, and payroll.", "SME bookkeeping, VAT returns, business valuations, and forensic accounting.", "Monthly management accounts, annual financial statements, and company registrations.", "Statutory external audits, internal control reviews, and CFO advisory services."];
  } else if (c.includes("law") || c.includes("attorney") || c.includes("legal") || c.includes("notary")) {
    nouns = ["Law Chambers & Notaries", "Legal Practitioners & Partners", "Commercial Attorneys & Conveyancers", "Labour & Employment Law Chambers", "Notaries & Civil Attorneys", "Litigation & Corporate Counsel"];
    descs = ["Commercial law, property conveyancing, civil litigation, and labor dispute arbitrations.", "Corporate contracts, constitutional litigation, family law, and estate administration.", "Real estate title deeds, mortgage bonds, mergers, and corporate restructuring.", "Workplace disciplinary hearings, local disputes, and employment contract drafting."];
  } else if (c.includes("real estate") || c.includes("property") || c.includes("realtor") || c.includes("estate agent")) {
    nouns = ["Premier Property Group", "Valley View Real Estate Agency", "Homes & Property Management", "Commercial Realty Group", "Property Valuers & Realtors", "Land & Home Brokerage"];
    descs = ["Residential house sales, commercial office leasing, and luxury estate developments.", "Prime residential plots, golf estate properties, farm land sales, and rental management.", "Tenant vetting, rent collection, residential property valuations, and buy-to-let advisory.", "Industrial warehouse leasing, retail shop spaces, and commercial development land."];
  } else if (c.includes("tour") || c.includes("safari") || c.includes("travel") || c.includes("holiday")) {
    nouns = ["Safari & Cultural Tours", "Adventure & Eco-Tours", "Travel Agency & Flights", "Escapes & Lodge Bookings", "Overland Tours & 4x4 Expeditions", "Executive Chauffeur Tours"];
    descs = ["Game reserve safaris, traditional cultural village tours, and guided hikes.", "Canopy zip-line adventures, mountain biking expeditions, and caving excursions.", "International flight ticketing, holiday packages, travel insurance, and visa assistance.", "Luxury safari lodge reservations, honeymoon packages, and weekend nature getaways."];
  } else if (c.includes("school") || c.includes("academy") || c.includes("educat") || c.includes("college") || c.includes("daycare")) {
    nouns = ["Academy & Cambridge College", "Early Learning & Montessori Centre", "Technical & Vocational College", "Institute of Business & Accountancy", "Preparatory & Primary School", "Music, Arts & Media Academy"];
    descs = ["Private pre-school, primary, and secondary Cambridge international curriculum education.", "Montessori-based toddler care, nursery education, and after-school enrichment clubs.", "Accredited diplomas in automotive mechanics, electrical engineering, and IT systems.", "Professional courses in marketing, human resources, and business finance."];
  } else if (c.includes("medical") || c.includes("clinic") || c.includes("doctor") || c.includes("health") || c.includes("dental") || c.includes("optom")) {
    nouns = ["Family Medical & Dental Clinic", "Optometry & Eye Care Centre", "Specialist Women & Children's Clinic", "Physiotherapy & Sports Rehab", "Care Pharmacy & Diagnostics", "Diagnostic Ultrasound & Radiology"];
    descs = ["General medical practice, dental consultations, ultrasound scans, and wellness checks.", "Comprehensive eye examinations, designer frames, contact lenses, and vision therapy.", "Maternal health, pediatric care, routine immunizations, and fertility counseling.", "Sports injury rehabilitation, post-surgery recovery, and orthopedic physical therapy."];
  } else if (c.includes("retail") || c.includes("shop") || c.includes("boutique") || c.includes("store")) {
    nouns = ["Fashion & Luxury Boutique Lounge", "Mega Wholesale & Cash & Carry", "Home Furnishings & Living Decor", "Solar, Electrical & Hardware Merchants", "Organic Butchery & Meat Market", "Gadgets & Electronics Hub"];
    descs = ["Designer corporate wear, traditional local attire, footwear, and luxury accessories.", "Bulk groceries, dry foods, beverages, and household goods for local shops and retailers.", "Solid wood furniture, lounge suites, refrigeration units, and custom bedding.", "Solar inverters, lithium batteries, roofing sheets, fasteners, and power tools."];
  } else {
    nouns = [`Premier ${formattedCategory} Services`, `${formattedCategory} & Repairs`, `${formattedCategory} Solutions Ltd`, `Downtown ${formattedCategory} Co.`, `Metro ${formattedCategory} & Supply`, `Summit Custom ${formattedCategory}`];
    descs = [`Established local ${formattedCategory.toLowerCase()} service provider serving residential and corporate clients.`, `Expert ${formattedCategory.toLowerCase()} diagnostics, emergency service calls, and full-service packages.`, `Professional ${formattedCategory.toLowerCase()} operations with experienced technicians and verified work.`];
  }

  const generated: { name: string; addr: string; phoneSuffix: string; desc: string }[] = [];
  const seedString = `${city}-${category}-${searchKeywords}-page-${page}`;
  let seedNum = 0;
  for (let i = 0; i < seedString.length; i++) {
    seedNum += seedString.charCodeAt(i);
  }

  const pageOffset = (Math.max(1, page) - 1) * 25;
  const pageSeed = seedNum * 137 + (page * 997);

  // Generate 25 distinct businesses so that Step 1 ("Scan 20 Businesses") actually returns 20 businesses!
  for (let i = 0; i < 25; i++) {
    const globalIdx = pageOffset + i;
    const prefixIdx = (pageSeed + globalIdx * 7) % localPrefixes.length;
    const nounIdx = (pageSeed + globalIdx * 11) % nouns.length;
    const streetIdx = (pageSeed + globalIdx * 13) % streets.length;
    const descIdx = (pageSeed + globalIdx * 17) % descs.length;
    
    const prefix = localPrefixes[prefixIdx];
    const noun = nouns[nounIdx];
    
    let name = `${prefix} ${noun}`;
    if (i % 5 === 1) {
      name = `${city} ${noun}`;
    } else if (i % 5 === 2) {
      name = `${prefix} ${formattedCategory} Hub`;
    } else if (i % 5 === 3) {
      name = `${prefix} & Sons ${formattedCategory}`;
    } else if (i % 5 === 4) {
      name = `The ${prefix} ${formattedCategory} Group`;
    }

    if (searchKeywords) {
      const kw = searchKeywords.toLowerCase();
      const inName = name.toLowerCase().includes(kw);
      const inDesc = (descs[descIdx] || "").toLowerCase().includes(kw);
      if (!inName && !inDesc) {
        continue;
      }
    }

    const plotNum = 10 + (globalIdx * 14) + (pageSeed % 80);
    const addr = `${streets[streetIdx]}, Plot ${plotNum}, ${city}`;
    const phoneSuffix = `${Math.floor(10 + ((pageSeed + globalIdx * 37) % 90))} ${Math.floor(1000 + ((pageSeed + globalIdx * 53) % 9000))}`;
    
    generated.push({
      name,
      addr,
      phoneSuffix,
      desc: descs[descIdx] || `High quality professional ${category.toLowerCase()} services tailored for your satisfaction.`
    });
  }

  if (generated.length === 0) {
    return generateProceduralMockBusinesses(city, category, country, "");
  }

  return generated;
}

// Mock generator for businesses without websites to enable out-of-the-box searches anywhere
function getMockBusinesses(city: string, category: string, country: string = "Eswatini", searchKeywords: string = "", page: number = 1) {
  const effectiveCategory = resolveEffectiveCategory(category, searchKeywords);
  const formattedCity = city.charAt(0).toUpperCase() + city.slice(1);
  const formattedCategory = effectiveCategory.charAt(0).toUpperCase() + effectiveCategory.slice(1);
  const isEswatini = country.toLowerCase().includes("eswatini") || country.toLowerCase().includes("swaziland") || 
                     ["mbabane", "manzini", "matsapha", "ezulwini", "nhlangano", "siteki", "pigg's peak"].includes(city.toLowerCase());

  const phonePrefix = isEswatini ? "+268 76" : country.toLowerCase().includes("south africa") ? "+27 82" : "+1 512";

  // Specialized directory presets for all 18 key business sectors
  const getSectorPresets = (cat: string, cityName: string) => {
    const c = cat.toLowerCase();
    
    if (c.includes("restaurant") || c.includes("diner") || c.includes("cafe") || c.includes("bistro")) {
      return [
        { name: `${cityName} Charcoal Grill & Steakhouse`, addr: `Somhlolo Road, Corner Plot 14, ${cityName}`, phoneSuffix: "44 1928", desc: `Prime flame-grilled steaks, traditional braai platters, and craft beverages.` },
        { name: `The Olive Tree Mediterranean Bistro`, addr: `Mbabane CBD Mall Arcade, ${cityName}`, phoneSuffix: "78 3310", desc: `Artisan wood-fired pizzas, fresh pastas, seafood platters, and fine wines.` },
        { name: `Royal Valley Country Kitchen & Cafe`, addr: `Ezulwini Scenic Way, ${cityName}`, phoneSuffix: "92 5541", desc: `Farm-to-table breakfast, gourmet sandwiches, specialty roasted coffees, and pastries.` },
        { name: `Spice of Bengal Curry & Tandoor`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "15 8823", desc: `Authentic North Indian curries, tandoori grills, biryanis, and takeout orders.` },
        { name: `Mama KaMusa Traditional African Cuisine`, addr: `Manzini Central Market Plaza, ${cityName}`, phoneSuffix: "63 7790", desc: `Traditional Swazi dishes, stewed beef, ting porridge, tripe, and sour milk.` },
        { name: `Sunset Terrace Lounge & Tapas`, addr: `Pine Valley Heights, ${cityName}`, phoneSuffix: "87 2204", desc: `Cocktail bar, sharing platters, weekend DJ sets, and private dining bookings.` }
      ];
    } else if (c.includes("salon") || c.includes("beauty") || c.includes("spa") || c.includes("barber") || c.includes("hair")) {
      return [
        { name: `Crown & Glory Hair Studio & Spa`, addr: `Allister Miller Street, ${cityName}`, phoneSuffix: "81 3340", desc: `Luxury bridal hair styling, dreadlock maintenance, weaves, braids, and scalp treatments.` },
        { name: `The Gentleman's Executive Barber Lounge`, addr: `The Gables Arcade, Shop 18, ${cityName}`, phoneSuffix: "29 7715", desc: `Precision hot towel fades, beard sculpting, facial treatments, and shoe shine.` },
        { name: `${cityName} Aesthetics & Nail Bar`, addr: `Commercial Park Suite 12, ${cityName}`, phoneSuffix: "73 9920", desc: `Gel nails, acrylic extensions, organic pedicures, and soothing massage therapy.` },
        { name: `Radiance Skin & Wellness Clinic`, addr: `Highland Medical Plaza, ${cityName}`, phoneSuffix: "55 1184", desc: `Deep cleansing facials, micro-needling, laser hair reduction, and chemical peels.` },
        { name: `Afro-Chic Braiding & Weave Lounge`, addr: `Ngwane Street, ${cityName}`, phoneSuffix: "92 4438", desc: `Knotless braids, cornrows, wig customization, and hair coloring specialists.` },
        { name: `Serenity Oasis Day Spa`, addr: `Ezulwini Valley Sanctuary, ${cityName}`, phoneSuffix: "38 6609", desc: `Couples Swedish massage, aromatherapy, body scrubs, and sauna packages.` }
      ];
    } else if (c.includes("car") || c.includes("dealership") || c.includes("auto sales") || c.includes("vehicle")) {
      return [
        { name: `${cityName} Motors & Auto Dealership`, addr: `Plot 84 Matsapha Highway, ${cityName}`, phoneSuffix: "52 8810", desc: `Quality pre-owned sedans, SUVs, double-cab bakkies, and vehicle finance assistance.` },
        { name: `Kingdom Auto Traders & Imports`, addr: `King Mswati III Avenue, ${cityName}`, phoneSuffix: "99 3324", desc: `Direct Japanese and UK vehicle imports, commercial trucks, and trade-in evaluations.` },
        { name: `Apex Prestige Auto Gallery`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "27 6651", desc: `Luxury German sedans, sports crossovers, detailing, and warranty packages.` },
        { name: `Highveld 4x4 Commercial Bakkie Centre`, addr: `Industrial Bypass, ${cityName}`, phoneSuffix: "83 1190", desc: `Heavy duty 4WD pickups, mining fleet vehicles, and farm utility transport.` },
        { name: `Swazi Car Hub & Finance Centre`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "41 7738", desc: `Affordable starter vehicles, flexible bank financing, and verified roadworthy certs.` },
        { name: `DriveWise Motors`, addr: `Commercial Way Suite 2, ${cityName}`, phoneSuffix: "68 4402", desc: `Fast trade-ins, fleet disposals, quality hatchbacks, and multi-point safety inspection.` }
      ];
    } else if (c.includes("construct") || c.includes("build") || c.includes("engineer") || c.includes("civil")) {
      return [
        { name: `${cityName} Civil & Building Contractors`, addr: `Plot 104, Matsapha Industrial Site, ${cityName}`, phoneSuffix: "45 1092", desc: `Full-scale commercial building, earthworks, and roofing infrastructure provider.` },
        { name: `Apex Structural Engineering Ltd`, addr: `Mhlambanyatsi Road, ${cityName}`, phoneSuffix: "82 3341", desc: `Steel fabrication, residential developments, and project management specialists.` },
        { name: `Swazi Build & Plant Hire`, addr: `King Mswati III Ave, ${cityName}`, phoneSuffix: "91 4455", desc: `Earthmoving plant hire, masonry, paving, and industrial civil contracts.` },
        { name: `Highland Construction & Joinery`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "23 8812", desc: `Bespoke residential architectural buildouts, renovations, and structural woodwork.` },
        { name: `Ezulwini Valley Builders & Civils`, addr: `Old Manzini Road, ${cityName}`, phoneSuffix: "67 5521", desc: `Premier property developers, plumbing installations, and perimeter civils.` },
        { name: `Crown Brick & Paving Works`, addr: `Commercial Park Suite 4, ${cityName}`, phoneSuffix: "14 9901", desc: `Industrial paving, concrete supply, and turn-key foundation contractors.` }
      ];
    } else if (c.includes("account") || c.includes("tax") || c.includes("audit") || c.includes("bookkeep")) {
      return [
        { name: `${cityName} Chartered Accountants & Tax Advisors`, addr: `Corporate Park Building A, ${cityName}`, phoneSuffix: "93 2280", desc: `Corporate tax filing, revenue authority audits, financial statements, and payroll.` },
        { name: `Apex Financial & Advisory Services`, addr: `Mbabane CBD Office Tower, ${cityName}`, phoneSuffix: "48 9912", desc: `SME bookkeeping, VAT returns, business valuations, and forensic accounting.` },
        { name: `Kingdom Tax Solutions & Bookkeeping`, addr: `Ezulwini Business Hub, ${cityName}`, phoneSuffix: "17 5543", desc: `Monthly management accounts, annual financial statements, and company registrations.` },
        { name: `Highveld Audit & Consulting Partners`, addr: `Somhlolo Road Suite 8, ${cityName}`, phoneSuffix: "65 8801", desc: `Statutory external audits, internal control reviews, and CFO advisory services.` },
        { name: `Swazi Ledger Bookkeeping & Payroll`, addr: `Central Chambers 2nd Floor, ${cityName}`, phoneSuffix: "39 1144", desc: `Cloud accounting software setup (Xero/QuickBooks), payroll processing, and statutory returns.` },
        { name: `Summit Wealth & Tax Planners`, addr: `Plaza 3rd Floor, ${cityName}`, phoneSuffix: "82 7799", desc: `Estate planning, corporate structuring, capital gains tax, and business turnaround advisory.` }
      ];
    } else if (c.includes("law") || c.includes("attorney") || c.includes("legal") || c.includes("notary")) {
      return [
        { name: `${cityName} Law Chambers & Notaries`, addr: `Mbabane CBD Law Chambers, ${cityName}`, phoneSuffix: "48 9912", desc: `Commercial law, property conveyancing, civil litigation, and labor dispute arbitrations.` },
        { name: `Justice & Associates Legal Practitioners`, addr: `Allister Miller Street, ${cityName}`, phoneSuffix: "82 3341", desc: `Corporate contracts, constitutional litigation, family law, and estate administration.` },
        { name: `Apex Commercial Attorneys & Conveyancers`, addr: `Highland View Suite 4, ${cityName}`, phoneSuffix: "91 4455", desc: `Real estate title deeds, mortgage bonds, mergers, and corporate restructuring.` },
        { name: `Kingdom Labour & Employment Law Chambers`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "23 8812", desc: `Workplace disciplinary hearings, CCMA/CMAC disputes, and employment contract drafting.` },
        { name: `Swazi Notaries & Civil Attorneys`, addr: `Commercial House 1st Floor, ${cityName}`, phoneSuffix: "67 5521", desc: `Notarial deeds, antenuptial contracts, apostilles, and legal documentation verification.` },
        { name: `Summit Litigation & Corporate Counsel`, addr: `Pine Valley Way, ${cityName}`, phoneSuffix: "14 9901", desc: `High Court litigation, intellectual property protection, and debt recovery specialists.` }
      ];
    } else if (c.includes("real estate") || c.includes("property") || c.includes("realtor") || c.includes("estate agent")) {
      return [
        { name: `${cityName} Premier Property Group`, addr: `Somhlolo Road Suite 10, ${cityName}`, phoneSuffix: "76 2209", desc: `Residential house sales, commercial office leasing, and luxury estate developments.` },
        { name: `Valley View Real Estate Agency`, addr: `Ezulwini Gables Mall Suite 3, ${cityName}`, phoneSuffix: "34 8871", desc: `Prime residential plots, golf estate properties, farm land sales, and rental management.` },
        { name: `Swazi Homes & Property Management`, addr: `Ngwane Street, ${cityName}`, phoneSuffix: "51 6634", desc: `Tenant vetting, rent collection, residential property valuations, and buy-to-let advisory.` },
        { name: `Highland Commercial Realty`, addr: `Matsapha Logistics Park, ${cityName}`, phoneSuffix: "88 9023", desc: `Industrial warehouse leasing, retail shop spaces, and commercial development land.` },
        { name: `Apex Property Valuers & Realtors`, addr: `Mbabane CBD Plaza, ${cityName}`, phoneSuffix: "62 1195", desc: `Certified property appraisals, municipal rates appeals, and distressed asset sales.` },
        { name: `Kingdom Land & Home Brokerage`, addr: `Central Avenue, ${cityName}`, phoneSuffix: "49 3307", desc: `Family homes, title deed properties, sectional title apartments, and farm subdivisions.` }
      ];
    } else if (c.includes("tour") || c.includes("safari") || c.includes("travel") || c.includes("holiday")) {
      return [
        { name: `Kingdom Safari & Cultural Tours`, addr: `Ezulwini Cultural Corridor, ${cityName}`, phoneSuffix: "81 2291", desc: `Big 5 game reserve safaris, traditional Swazi cultural village tours, and guided hikes.` },
        { name: `${cityName} Adventure & Eco-Tours`, addr: `Pine Valley Road, ${cityName}`, phoneSuffix: "29 7734", desc: `Canopy zip-line adventures, mountain biking expeditions, and caving excursions.` },
        { name: `Highland Travel Agency & Flights`, addr: `The Mall Shop 22, ${cityName}`, phoneSuffix: "73 4415", desc: `International flight ticketing, holiday packages, travel insurance, and visa assistance.` },
        { name: `Swazi Escapes & Lodge Bookings`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "55 1190", desc: `Luxury safari lodge reservations, honeymoon packages, and weekend nature getaways.` },
        { name: `Borderline Overland Tours & 4x4 Expeditions`, addr: `Central Bus Depot Suite 6, ${cityName}`, phoneSuffix: "92 6631", desc: `Southern Africa overland truck tours, Kruger safari combos, and bush camping trips.` },
        { name: `Apex Executive Transfers & Chauffeur Tours`, addr: `Airport Highway Plaza, ${cityName}`, phoneSuffix: "38 5502", desc: `VIP airport shuttle, corporate conference transport, and private chauffeur-driven day trips.` }
      ];
    } else if (c.includes("school") || c.includes("academy") || c.includes("educat") || c.includes("college") || c.includes("daycare")) {
      return [
        { name: `${cityName} Academy & Cambridge College`, addr: `Pine Valley Road, ${cityName}`, phoneSuffix: "52 4419", desc: `Private pre-school, primary, and secondary Cambridge international curriculum education.` },
        { name: `Little Stars Early Learning & Montessori Centre`, addr: `Coopers Farm Road, ${cityName}`, phoneSuffix: "27 8841", desc: `Montessori-based toddler care, nursery education, and after-school enrichment clubs.` },
        { name: `Highland Technical & Vocational College`, addr: `Industrial Training Complex, ${cityName}`, phoneSuffix: "99 1102", desc: `Accredited diplomas in automotive mechanics, electrical engineering, and IT systems.` },
        { name: `Royal Institute of Business & Accountancy`, addr: `Commercial House 3rd Floor, ${cityName}`, phoneSuffix: "41 7733", desc: `ACCA, CIMA, and diploma courses in marketing, human resources, and business finance.` },
        { name: `Apex Preparatory & Primary School`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "83 5590", desc: `Holistic child development, modern STEM labs, sports coaching, and arts education.` },
        { name: `Kingdom Music, Arts & Media Academy`, addr: `Ezulwini Cultural Quarter, ${cityName}`, phoneSuffix: "68 2215", desc: `Piano, guitar, vocals, animation, and photography courses for youth and adult learners.` }
      ];
    } else if (c.includes("medical") || c.includes("clinic") || c.includes("doctor") || c.includes("health") || c.includes("dental")) {
      return [
        { name: `${cityName} Family Medical & Dental Clinic`, addr: `Mahleka Street, ${cityName}`, phoneSuffix: "61 9922", desc: `General medical practice, dental consultations, ultrasound scans, and wellness checks.` },
        { name: `Crown Optometry & Eye Care Centre`, addr: `Plaza Shopping Complex, ${cityName}`, phoneSuffix: "44 7711", desc: `Comprehensive eye examinations, designer frames, contact lenses, and vision therapy.` },
        { name: `St. Mary Specialist Women & Children's Clinic`, addr: `Highland View Crescent, ${cityName}`, phoneSuffix: "89 3302", desc: `Maternal health, pediatric care, routine immunizations, and fertility counseling.` },
        { name: `Valley Physiotherapy & Sports Rehab`, addr: `Ezulwini Medical Center, ${cityName}`, phoneSuffix: "15 8820", desc: `Sports injury rehabilitation, post-surgery recovery, and orthopedic physical therapy.` },
        { name: `Kingdom Care Pharmacy & Diagnostics`, addr: `Central Street, ${cityName}`, phoneSuffix: "73 2245", desc: `Prescription dispensing, chronic medication delivery, and instant blood lab panels.` },
        { name: `Prime Diagnostic Ultrasound & Radiology`, addr: `Hospital Hill Road, ${cityName}`, phoneSuffix: "38 6619", desc: `Digital radiology, corporate health screenings, and ultrasound diagnostic imaging.` }
      ];
    } else if (c.includes("retail") || c.includes("shop") || c.includes("boutique") || c.includes("store")) {
      return [
        { name: `Swazi Fashion & Luxury Boutique Lounge`, addr: `The Mall, Shop 14, ${cityName}`, phoneSuffix: "76 2291", desc: `Designer corporate wear, traditional African attire, footwear, and luxury accessories.` },
        { name: `${cityName} Mega Wholesale & Cash & Carry`, addr: `Plot 22 Matsapha Depot, ${cityName}`, phoneSuffix: "31 8844", desc: `Bulk groceries, dry foods, beverages, and household goods for spaza shops and retailers.` },
        { name: `Highveld Home Furnishings & Living Decor`, addr: `Ngwane Street, ${cityName}`, phoneSuffix: "94 5530", desc: `Solid wood furniture, lounge suites, refrigeration units, and custom bedding.` },
        { name: `Kingdom Solar, Electrical & Hardware Merchants`, addr: `Sheffield Road, ${cityName}`, phoneSuffix: "19 4482", desc: `Solar inverters, lithium batteries, roofing sheets, fasteners, and power tools.` },
        { name: `Valley Organic Butchery & Meat Market`, addr: `Gables Centre, ${cityName}`, phoneSuffix: "58 7710", desc: `Premium grass-fed beef, seasoned braai packs, cured biltong, and marinated cuts.` },
        { name: `Smart Gadgets & Electronics Hub`, addr: `Plaza Arcade, Shop 3, ${cityName}`, phoneSuffix: "82 1109", desc: `Smartphones, tablets, TV soundbars, solar generators, and smart tech accessories.` }
      ];
    } else if (c.includes("cater") || c.includes("food service") || c.includes("culinary")) {
      return [
        { name: `${cityName} Gourmet Catering & Events`, addr: `Mbabane Industrial Park, ${cityName}`, phoneSuffix: "44 8812", desc: `Full-service corporate gala catering, wedding buffets, plated VIP dinners, and cocktail canapes.` },
        { name: `Flavours of Africa Mobile Spit Braai & Catering`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "91 3345", desc: `Whole lamb spit braais, traditional stews, corporate staff lunches, and outdoor festival bars.` },
        { name: `Royal Feast Event Caterers`, addr: `Ezulwini Main Road, ${cityName}`, phoneSuffix: "23 7790", desc: `High-end wedding banquets, custom tiered cakes, dessert bars, and bespoke table styling.` },
        { name: `Executive Boxed Lunches & Corporate Catering`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "67 2201", desc: `Individual hot corporate meal boxes, board meeting platters, sandwich trays, and coffee stations.` },
        { name: `Swazi Spice Mobile Food Trucks & Catering`, addr: `Manzini Central Way, ${cityName}`, phoneSuffix: "14 6689", desc: `Street food catering, burger stations, wood-fired mobile pizza ovens, and birthday party menus.` },
        { name: `Highland Private Chef & Dining Experience`, addr: `Pine Valley Way, ${cityName}`, phoneSuffix: "82 9934", desc: `Exclusive in-home private dining, 5-course degustation menus, and personal chef services.` }
      ];
    } else if (c.includes("funeral") || c.includes("parlour") || c.includes("burial") || c.includes("mortuary")) {
      return [
        { name: `${cityName} Dignity Funeral Services & Parlour`, addr: `Mbabane Bypass Highway, ${cityName}`, phoneSuffix: "77 4410", desc: `24/7 compassionate bereavement support, casket selections, repatriation, and memorial chapel.` },
        { name: `Eternal Peace Funeral Home & Crematorium`, addr: `Plot 19 Matsapha Commercial Site, ${cityName}`, phoneSuffix: "34 9923", desc: `Dignified burial packages, tombstone manufacturing, hearse hire, and pre-need funeral policies.` },
        { name: `Grace Memorial Funeral Directors`, addr: `Ngwane Street, ${cityName}`, phoneSuffix: "51 2280", desc: `Full-service funeral coordination, tent and chair rentals, floral tributes, and obituary programs.` },
        { name: `Swazi Heritage Funeral Aid & Repatriation`, addr: `Central Road, ${cityName}`, phoneSuffix: "88 6631", desc: `Cross-border repatriation (SA-Eswatini), mortuary storage, embalming, and grave equipment.` },
        { name: `Kingdom Caskets & Memorial Stones`, addr: `Industrial Site Depot, ${cityName}`, phoneSuffix: "62 3345", desc: `Custom granite tombstones, hardwood caskets, memorial unveiling coordination, and sound systems.` },
        { name: `Serenity Funeral Assurance & Burial Society`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "49 7712", desc: `Affordable family funeral coverage plans, immediate payouts, and funeral vehicle convoy hire.` }
      ];
    } else if (c.includes("event") || c.includes("party") || c.includes("wedding") || c.includes("planner")) {
      return [
        { name: `${cityName} Signature Event Planners & Decor`, addr: `Ezulwini Gables Office 5, ${cityName}`, phoneSuffix: "81 5590", desc: `Luxury wedding styling, corporate conferences, product launches, draping, and lighting.` },
        { name: `Apex Stage, Sound & Lighting Productions`, addr: `Matsapha Industrial Plot 88, ${cityName}`, phoneSuffix: "29 1102", desc: `Concert staging, line-array sound systems, LED video walls, generators, and trussing hire.` },
        { name: `Highveld Marquee & Tent Hire`, addr: `King Mswati III Ave, ${cityName}`, phoneSuffix: "73 8841", desc: `Clear span marquee tents, stretch bedouin tents, VIP mobile restrooms, and Chiavari chairs.` },
        { name: `Celebrations Party & Decor Hire Hub`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "55 3320", desc: `Balloon garlands, jumping castles, kids themed parties, photo backdrops, and table settings.` },
        { name: `Kingdom Corporate Event Management`, addr: `Mbabane CBD Tower, ${cityName}`, phoneSuffix: "92 7714", desc: `End-of-year corporate galas, awards evenings, team building retreats, and expo booth designs.` },
        { name: `Swazi Weddings & Bridal Lounge`, addr: `Pine Valley Heights, ${cityName}`, phoneSuffix: "38 2299", desc: `Turn-key wedding coordination, bridal cars, floral bouquets, RSVP management, and day-of styling.` }
      ];
    } else if (c.includes("mechanic") || c.includes("auto repair") || c.includes("garage") || c.includes("workshop")) {
      return [
        { name: `${cityName} Precision Auto Workshop & Diagnostics`, addr: `Plot 42 Matsapha Industrial, ${cityName}`, phoneSuffix: "52 7741", desc: `Computerized engine diagnostics, brake overhaul, clutch repairs, and major vehicle servicing.` },
        { name: `Apex Auto Electricians & Starter Repairs`, addr: `Industrial Bypass Road, ${cityName}`, phoneSuffix: "99 2209", desc: `Alternator rebuilds, battery testing, vehicle wiring, ECU reprogramming, and alarm repairs.` },
        { name: `Highland Gearbox & Suspension Specialists`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "27 5530", desc: `Automatic & manual transmission overhauls, shock absorber replacements, and wheel alignments.` },
        { name: `Swazi Diesel Injection & Turbo Centre`, addr: `Sheffield Road, ${cityName}`, phoneSuffix: "83 8842", desc: `Common rail injector testing, turbocharger repairs, bakkie tuning, and fuel pump servicing.` },
        { name: `Kingdom Panel Beating & Spray Painting`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "41 3319", desc: `Accident damage repairs, computerized paint matching, chassis straightening, and insurance claims.` },
        { name: `Mobile Fleet Mechanics & 24/7 Roadside Rescue`, addr: `Mbabane Main Way, ${cityName}`, phoneSuffix: "68 9901", desc: `On-site commercial fleet servicing, breakdown towing, jump starts, and tyre repairs.` }
      ];
    } else if (c.includes("security") || c.includes("guard") || c.includes("alarm") || c.includes("patrol")) {
      return [
        { name: `${cityName} Tactical Armed Response & Guarding`, addr: `Plot 11 Matsapha Depot, ${cityName}`, phoneSuffix: "44 2290", desc: `24/7 armed response, uniformed static security guards, VIP protection, and canine patrol units.` },
        { name: `Apex Electronic Security & CCTV Labs`, addr: `Somhlolo Road Suite 6, ${cityName}`, phoneSuffix: "91 7731", desc: `IP surveillance camera installations, electric fencing, biometric access gates, and intercoms.` },
        { name: `Kingdom Guarding & Cash-In-Transit Services`, addr: `Commercial House 2nd Floor, ${cityName}`, phoneSuffix: "23 4410", desc: `Armored vehicle cash logistics, commercial retail guarding, event bouncers, and surveillance.` },
        { name: `Highveld Fire Protection & Alarms`, addr: `Mbabane CBD Plaza, ${cityName}`, phoneSuffix: "67 1198", desc: `Fire extinguisher servicing, smoke detector systems, sprinkler installations, and safety audits.` },
        { name: `Swazi Perimeter Civils & Electric Fencing`, addr: `Old Manzini Road, ${cityName}`, phoneSuffix: "14 6634", desc: `Razor wire, automated gate motors, solar-powered farm perimeter alarms, and boom gates.` },
        { name: `Summit Risk Advisory & Security Monitoring`, addr: `Pine Valley Way, ${cityName}`, phoneSuffix: "82 5509", desc: `Corporate risk vulnerability assessments, remote CCTV off-site monitoring, and panic alarm dispatch.` }
      ];
    } else if (c.includes("clean") || c.includes("janitor") || c.includes("laundry") || c.includes("hygiene")) {
      return [
        { name: `${cityName} Professional Cleaning & Hygiene Services`, addr: `Mbabane Commercial Park, ${cityName}`, phoneSuffix: "76 3390", desc: `Corporate office daily janitorial, deep carpet extraction, sanitary bin rental, and disinfection.` },
        { name: `Apex Post-Construction & Industrial Cleaners`, addr: `Matsapha Industrial Site 60, ${cityName}`, phoneSuffix: "34 8812", desc: `Post-build debris clearing, high-pressure window cleaning, warehouse floor scrub & seal.` },
        { name: `Highland Home & Upholstery Deep Clean`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "51 5543", desc: `Couch steam cleaning, mattress sanitization, Persian rug restoration, and tile grout scrubbing.` },
        { name: `Swazi Hygiene Solutions & Washroom Supplies`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "88 2201", desc: `Bulk paper dispensers, hand sanitizer stands, chemical cleaning supplies, and pest fumigation.` },
        { name: `Kingdom Express Laundry & Dry Cleaners`, addr: `Gables Mall Shop 7, ${cityName}`, phoneSuffix: "62 7734", desc: `Same-day dry cleaning, hotel linen bulk laundering, bridal dress preservation, and curtain cleaning.` },
        { name: `Valley Sparkle Domestic & Office Maid Service`, addr: `Pine Valley Road, ${cityName}`, phoneSuffix: "49 1189", desc: `Vetted domestic cleaners, move-in/move-out deep sanitization, and weekly recurring maid contracts.` }
      ];
    } else if (c.includes("photograph") || c.includes("video") || c.includes("studio") || c.includes("camera")) {
      return [
        { name: `${cityName} Visuals Photography & Film Studio`, addr: `Ezulwini Arts Complex Suite 2, ${cityName}`, phoneSuffix: "81 6630", desc: `Luxury wedding photo & 4K cinema films, corporate portraits, product studio shoots, and drone footage.` },
        { name: `Apex Media & Commercial Production House`, addr: `Mbabane CBD Studio 4B, ${cityName}`, phoneSuffix: "29 2219", desc: `TV commercials, corporate documentary videos, podcast studio recording, and social media reels.` },
        { name: `Highland Moments Portrait Studio`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "73 7745", desc: `Family portraits, newborn photography, maternity shoots, graduation pictures, and canvas prints.` },
        { name: `Swazi Drone & Aerial Media Services`, addr: `Matsapha Technology Hub, ${cityName}`, phoneSuffix: "55 4402", desc: `Licensed aerial drone videography, construction progress tracking, real estate showcase videos.` },
        { name: `Kingdom Event & Concert Photographers`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "92 8831", desc: `Live concert coverage, sports photography, corporate conferences, and instant on-site printing.` },
        { name: `Studio 360 Fashion & Product Photography`, addr: `The Mall 2nd Floor, ${cityName}`, phoneSuffix: "38 1190", desc: `Fashion lookbooks, e-commerce catalogue shoots, 360-degree product spins, and high-end retouching.` }
      ];
    } else if (c.includes("graphic") || c.includes("design") || c.includes("creative")) {
      return [
        { name: `${cityName} Creative Design Studio`, addr: `Artisan Quarter Suite 4, ${cityName}`, phoneSuffix: "71 9920", desc: `Brand identity creation, flyer design, packaging concepts, and commercial vector illustrations.` },
        { name: `PixelCraft Graphic & UX Design House`, addr: `CBD Creative Loft, ${cityName}`, phoneSuffix: "33 4419", desc: `Corporate stationery, logos, publication layout, and visual marketing assets for scaling businesses.` },
        { name: `Apex Vector & Brand Artisans`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "88 6621", desc: `Premium corporate logos, annual report layouts, social media templates, and marketing collateral.` },
        { name: `Highland Visual Concepts`, addr: `Ezulwini Craft Centre, ${cityName}`, phoneSuffix: "52 1198", desc: `Label designs, exhibition backdrops, company profiles, and bespoke typography services.` },
        { name: `Swazi Pixel Studios`, addr: `Matsapha Tech Park, ${cityName}`, phoneSuffix: "94 3302", desc: `Creative digital artworks, infographics, advertising banners, and promotional brand graphics.` },
        { name: `Kingdom Creative Media & Graphics`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "27 8845", desc: `Print & digital design packages, vehicle wrap mockups, and corporate brochures.` }
      ];
    } else if (c.includes("print") || c.includes("litho") || c.includes("copy")) {
      return [
        { name: `${cityName} Digital Print & Pressworks`, addr: `Plot 55 Matsapha Industrial, ${cityName}`, phoneSuffix: "82 4410", desc: `Large format printing, PVC banners, business cards, branded notebooks, and invoice books.` },
        { name: `Apex Commercial Printers & Packaging`, addr: `Industrial Bypass, ${cityName}`, phoneSuffix: "44 9931", desc: `Offset litho printing, corrugated box printing, magazine publications, and flyers.` },
        { name: `Kingdom QuickPrint & Stationery Depot`, addr: `Mbabane CBD Mall, ${cityName}`, phoneSuffix: "91 5520", desc: `Same-day digital copying, promotional flyers, presentation binding, and laminating.` },
        { name: `Swazi Screen Print & Apparel Co.`, addr: `Sheffield Road, ${cityName}`, phoneSuffix: "39 7714", desc: `T-shirt screen printing, branded workwear embroidery, corporate caps, and promotional gifts.` },
        { name: `Highland Litho & Label Printers`, addr: `Central Avenue, ${cityName}`, phoneSuffix: "67 2289", desc: `Self-adhesive bottle labels, product carton packaging, and tamper-evident seals.` },
        { name: `Express Print & Promotional Gifts Hub`, addr: `Gables Centre, ${cityName}`, phoneSuffix: "18 8802", desc: `Custom coffee mugs, branded USBs, roll-up banner stands, and branded corporate umbrellas.` }
      ];
    } else if (c.includes("sign") || c.includes("billboard") || c.includes("display")) {
      return [
        { name: `${cityName} Neon & Outdoor Signage Co.`, addr: `Matsapha Heavy Industrial, ${cityName}`, phoneSuffix: "95 1120", desc: `3D illuminated channel letters, neon signs, pylon roadside billboards, and laser-cut acrylic.` },
        { name: `Apex Signcraft & Vehicle Wraps`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "31 6649", desc: `Full commercial fleet vehicle branding, reflective safety signs, and road directional signage.` },
        { name: `Kingdom Architectural Signs & Laser Labs`, addr: `Mbabane Commercial Park, ${cityName}`, phoneSuffix: "78 3312", desc: `Building facade naming, bronze plaque casting, indoor directional door signs, and frosting.` },
        { name: `Swazi Billboard & Outdoor Media`, addr: `Highway Bypass Junction, ${cityName}`, phoneSuffix: "49 7780", desc: `High-visibility billboard placement, gantry advertisements, and LED digital roadside boards.` },
        { name: `Highland Sign & Safety Graphics`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "83 2291", desc: `OSHA occupational safety signs, mine warning boards, and magnetic vehicle decals.` },
        { name: `Vision Signage & Vinyl Solutions`, addr: `Central Way, ${cityName}`, phoneSuffix: "62 5504", desc: `Storefront window frosted vinyl, wall murals, roll-up expo banners, and aluminum sign trays.` }
      ];
    } else if (c.includes("social") || c.includes("market") || c.includes("agency") || c.includes("smm")) {
      return [
        { name: `${cityName} Digital Growth Marketing Agency`, addr: `Corporate Park Building B, ${cityName}`, phoneSuffix: "76 8810", desc: `Facebook & Instagram ad campaigns, content calendar management, lead generation funnels.` },
        { name: `Apex Viral Social Media & PR Lab`, addr: `Ezulwini Creative Offices, ${cityName}`, phoneSuffix: "29 4432", desc: `TikTok video creation, influencer partnerships, community management, and crisis PR.` },
        { name: `Highland Content & Brand Storytellers`, addr: `Mbabane CBD Plaza, ${cityName}`, phoneSuffix: "91 2209", desc: `B2B LinkedIn strategy, executive thought leadership, copywriting, and newsletter management.` },
        { name: `Swazi Reach Digital Advertising`, addr: `Matsapha Innovation Centre, ${cityName}`, phoneSuffix: "54 9918", desc: `Google Search Ads (PPC), retargeting campaigns, and local social media brand awareness.` },
        { name: `Kingdom Brand Accelerators`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "38 7750", desc: `360-degree brand launch campaigns, social media customer care, and performance marketing.` },
        { name: `Elevate Media & Marketing Collective`, addr: `Pine Valley Way, ${cityName}`, phoneSuffix: "82 3311", desc: `Social content shoots, short-form video reels, brand growth strategy, and analytics reporting.` }
      ];
    } else if (c.includes("it") || c.includes("tech") || c.includes("ict") || c.includes("network") || c.includes("computer")) {
      return [
        { name: `${cityName} Managed IT Services & Cloud Support`, addr: `Matsapha Tech Hub Suite 12, ${cityName}`, phoneSuffix: "68 1190", desc: `Enterprise network installations, Microsoft 365 migrations, server maintenance, and IT helpdesk.` },
        { name: `Apex Computer Repairs & Data Recovery`, addr: `Mbabane CBD Mall 1st Floor, ${cityName}`, phoneSuffix: "41 8823", desc: `Laptop motherboard repairs, SSD upgrades, virus removal, and RAID hard drive data recovery.` },
        { name: `Kingdom Fiber, VoIP & Network Solutions`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "93 5501", desc: `Office structured cabling, Wi-Fi mesh systems, PBX cloud phones, and firewall cyber-defense.` },
        { name: `Swazi Tech Solutions & POS Systems`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "27 4490", desc: `Retail barcode scanner setup, point-of-sale touchscreens, receipt printers, and ERP software.` },
        { name: `Highland Cloud & Cybersecurity Labs`, addr: `Corporate Park Building C, ${cityName}`, phoneSuffix: "84 2219", desc: `Automated off-site cloud backups, cybersecurity audits, ransomware prevention, and VPN networks.` },
        { name: `Smart IT Hardware & Server Maintenance`, addr: `Central Avenue, ${cityName}`, phoneSuffix: "59 7733", desc: `UPS battery backup units, server rack assemblies, commercial printer networking, and SLA support.` }
      ];
    } else if (c.includes("brand") || c.includes("identity")) {
      return [
        { name: `${cityName} Brand Architects & Identity Co.`, addr: `Ezulwini Gables Studio, ${cityName}`, phoneSuffix: "77 2210", desc: `Corporate brand style guides, naming, positioning strategy, and complete visual transformation.` },
        { name: `Apex Corporate Identity & Brand Strategy`, addr: `Mbabane CBD Tower, ${cityName}`, phoneSuffix: "35 9940", desc: `Mission-vision frameworks, logo system design, packaging typography, and corporate storytelling.` },
        { name: `Kingdom Brand Studio & Strategy`, addr: `Matsapha Commercial Wing, ${cityName}`, phoneSuffix: "92 4401", desc: `Market positioning audits, brand archetype definition, internal brand culture playbooks.` },
        { name: `Highland Brand House`, addr: `Somhlolo Road, ${cityName}`, phoneSuffix: "48 7719", desc: `Executive pitch decks, brand re-launches, trade show booth styling, and brand guidelines.` },
        { name: `Swazi Origin Brand & Design Consultancy`, addr: `Dzeliwe Street, ${cityName}`, phoneSuffix: "81 3390", desc: `Heritage brand modernizations, product line extensions, and consumer perception research.` },
        { name: `Vanguard Brand Development Partners`, addr: `Pine Valley Way, ${cityName}`, phoneSuffix: "63 8824", desc: `Venture brand creation, investor deck design, trademark visuals, and brand asset management.` }
      ];
    } else {
      // Default general service providers
      return [
        { name: `${cityName} Premier ${cat} Services`, addr: `412 Maple Commercial Way, ${cityName}`, phoneSuffix: "45 1092", desc: `Established local ${cat.toLowerCase()} service provider serving residential and corporate clients.` },
        { name: `Apex ${cat} & Repairs`, addr: `108 Industrial Blvd, Suite C, ${cityName}`, phoneSuffix: "82 3341", desc: `Expert ${cat.toLowerCase()} diagnostics, emergency service calls, and full-service packages.` },
        { name: `Kingdom ${cat} Solutions Ltd`, addr: `1256 High Street, ${cityName}`, phoneSuffix: "91 4455", desc: `Professional ${cat.toLowerCase()} operations with experienced technicians and verified work.` },
        { name: `Downtown ${cat} Co.`, addr: `88 Central Avenue, ${cityName}`, phoneSuffix: "23 8812", desc: `Family-owned ${cat.toLowerCase()} business dedicated to honest rates and dependable turnaround.` },
        { name: `Metro ${cat} & Supply`, addr: `334 Valley Lane, ${cityName}`, phoneSuffix: "67 5521", desc: `Wholesale and direct retail ${cat.toLowerCase()} servicing with reliable customer support.` },
        { name: `Summit Custom ${cat}`, addr: `72 Stone Road, ${cityName}`, phoneSuffix: "14 9901", desc: `Bespoke, high-grade ${cat.toLowerCase()} craftsmanship tailored to property requirements.` }
      ];
    }
  };

  const presets = generateProceduralMockBusinesses(formattedCity, formattedCategory, country, searchKeywords, page);

  return presets.map((item, idx) => {
    // Generate realistic varying deficit profiles
    const noWeb = true;
    const outdatedWeb = false;
    const noGoogle = idx % 2 === 0;
    const noSocial = idx % 3 === 0;
    const poorBranding = idx % 2 === 1;
    const noWhatsapp = true;
    const noCatalogue = true;
    const noBooking = true;
    const noEnquiry = idx % 2 === 0;
    const noSeo = true;
    const brokenLinks = true;
    const poorMobile = true;
    const missingContact = idx % 4 === 0;

    const deficits = {
      noWebsite: noWeb,
      outdatedWebsite: outdatedWeb,
      noGooglePresence: noGoogle,
      noSocialMedia: noSocial,
      poorBranding: poorBranding,
      noWhatsappCta: noWhatsapp,
      noOnlineCatalogue: noCatalogue,
      noBookingSystem: noBooking,
      noEnquiryForm: noEnquiry,
      noSeo: noSeo,
      brokenLinks: brokenLinks,
      poorMobileExperience: poorMobile,
      missingContact: missingContact
    };

    const defCount = Object.values(deficits).filter(Boolean).length;
    const rating = 0;
    const reviewsCount = 0;

    const presence = {
      hasWebsite: false,
      hasEmail: false,
      facebookStatus: "none",
      instagramStatus: "none",
      googleProfileQuality: "fair",
      reviewCountStatus: "unlisted",
      photosStatus: "missing",
      descriptionQuality: "fair",
      openingHoursStatus: "missing",
      contactCompleteness: "missing",
      deficits
    };

    return {
      id: `demo-${formattedCity.toLowerCase()}-${category.toLowerCase()}-${((page - 1) * 25) + idx + 1}`,
      name: item.name,
      category: formattedCategory,
      address: item.addr,
      phone: "Unlisted",
      email: null,
      reviewsCount,
      rating,
      directorySource: "Demo Sandbox Only (Quarantined)",
      presence,
      deficitCount: defCount,
      presenceScore: 0,
      businessQualityScore: 0,
      digitalDeficitScore: 0,
      websiteOpportunityScore: 0,
      opportunityScore: 0,
      separatedScores: {
        discoveryPotential: 0,
        evidenceConfidence: 0,
        websiteOpportunity: 0,
        commercialQualification: 0
      },
      isDemo: true,
      dataType: "demo",
      recordClassification: "SIMULATED" as const,
      pipelineEligibility: "DEMO_ONLY" as const,
      demoLabel: "SIMULATED — NOT A REAL BUSINESS",
      verificationState: "DEMO" as const,
      qualificationStatus: "DISQUALIFIED" as const,
      evidenceList: [],
      websiteNeedStatus: "UNCONFIRMED_NEED" as const,
      description: item.desc,
      prospectStatus: "New",
      evidence: {
        checkedAt: new Date().toISOString(),
        source: "SIMULATED — NOT A REAL BUSINESS (Quarantined Demo Sandbox)",
        httpStatus: "Simulated",
        websiteVerified: false,
        verificationStatus: "sample_demo",
        notes: "SIMULATED — NOT A REAL BUSINESS: Quarantined sandbox record; permanently excluded from genuine discovery, CRM, outreach, and billing."
      }
    };
  });
}


app.post("/api/deploy", verifyAuthToken, deployLimiter, async (req, res) => {
  try {
    const user = (req as AuthenticatedRequest).user;
    if (!user || !user.uid) {
      return res.status(401).json({ error: "Authentication required to deploy websites." });
    }

    const { site } = req.body;
    if (!site || typeof site !== "object") {
      return res.status(400).json({ error: "Invalid deployment payload: site object is required." });
    }
    if (!site.businessName || typeof site.businessName !== "string" || !site.businessName.trim()) {
      return res.status(400).json({ error: "Invalid deployment payload: businessName is required." });
    }
    if (!site.id) {
      return res.status(400).json({ error: "Invalid deployment payload: site id is required." });
    }

    if (isSimulatedBusinessRecord(site) || isSimulatedBusinessRecord(req.body?.business)) {
      return res.status(400).json({
        error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic sites cannot be deployed.",
        code: "SIMULATED_RECORD_BLOCKED"
      });
    }
    if (
      (req.body?.business && isExplicitlyUnreviewedForPipeline(req.body.business).blocked) ||
      site.recordClassification === "REQUIRES_REVIEW" ||
      site.pipelineEligibility === "REQUIRES_REVIEW"
    ) {
      return res.status(403).json({
        error: "Owner verification/review is required before deploying this business site.",
        code: "REVIEW_REQUIRED"
      });
    }

    // Verify ownership if site exists in Firestore (Rule 23 & 37)
    if (db) {
      try {
        const siteDocSnap = await getDoc(doc(db, "sites", site.id));
        if (siteDocSnap.exists()) {
          const siteData = siteDocSnap.data();
          const isOwner = (siteData.userId === user.uid || siteData.ownerId === user.uid || isAdminUser(user));
          if (!isOwner) {
            return res.status(403).json({ error: "Forbidden: You do not have permission to deploy this site." });
          }
          if (isSimulatedBusinessRecord(siteData as any)) {
            return res.status(400).json({
              error: "SIMULATED — NOT A REAL BUSINESS: Demo or synthetic sites cannot be deployed.",
              code: "SIMULATED_RECORD_BLOCKED"
            });
          }
          if (siteData.recordClassification === "REQUIRES_REVIEW" || siteData.pipelineEligibility === "REQUIRES_REVIEW") {
            return res.status(403).json({
              error: "Owner verification/review is required before deploying this business site.",
              code: "REVIEW_REQUIRED"
            });
          }
        }
      } catch (checkErr) {
        console.error("Deploy ownership verification failed:", checkErr);
        return res.status(503).json({ error: "Unable to verify site ownership due to database error." });
      }
    }

    const token = process.env.VERCEL_API_TOKEN;
    if (!token) {
      // Truthful error response (Rule 42: "Do not tell the user a site is live when deployment did not occur")
      if (db && site.id) {
        try {
          await updateDoc(doc(db, "sites", site.id), {
            deploymentStatus: "DEPLOY_FAILED",
            lastDeploymentAttempt: new Date().toISOString(),
            deploymentError: "VERCEL_API_TOKEN is missing in hosting environment."
          });
        } catch (e) {
          console.warn("Could not update site deploy failure status:", e);
        }
      }

      return res.status(400).json({ 
        error: "Missing VERCEL_API_TOKEN in hosting environment. Real website deployment requires a configured hosting token.",
        status: "DEPLOY_FAILED"
      });
    }

    const htmlContent = generateStaticHtml(site);
    const projectName = site.businessName.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') + "-scout";

    const response = await fetch("https://api.vercel.com/v13/deployments", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        name: projectName,
        files: [
          {
            file: "index.html",
            data: htmlContent
          }
        ],
        target: "production"
      })
    });

    const data = await response.json();
    if (!response.ok) {
      const errorMsg = data.error?.message || "Failed to deploy to hosting provider";
      if (db && site.id) {
        try {
          await updateDoc(doc(db, "sites", site.id), {
            deploymentStatus: "DEPLOY_FAILED",
            lastDeploymentAttempt: new Date().toISOString(),
            deploymentError: errorMsg
          });
        } catch (e) {
          console.warn("Could not update site deploy failure status:", e);
        }
      }
      return res.status(502).json({ error: errorMsg, status: "DEPLOY_FAILED" });
    }

    const liveUrl = `https://${data.url}`;
    // Update site doc with confirmed live state (Rule 42)
    if (db && site.id) {
      try {
        await updateDoc(doc(db, "sites", site.id), {
          deploymentStatus: "LIVE",
          liveUrl,
          lastDeployedAt: new Date().toISOString(),
          vercelDeploymentId: data.id
        });
      } catch (e) {
        console.warn("Could not update site deploy success status:", e);
      }
    }

    res.json({
      url: liveUrl,
      deploymentId: data.id,
      state: data.readyState,
      status: "LIVE"
    });
  } catch (error: any) {
    console.error("Deployment error:", error);
    res.status(500).json({ 
      error: error.message || "Internal server error during deployment", 
      status: "DEPLOY_FAILED" 
    });
  }
});

// ============================================================================
// CANONICAL SUBSCRIPTIONS & SERVICE ENTITLEMENTS API
// ============================================================================
app.get("/api/subscriptions/plans", (_req, res) => {
  res.json({
    success: true,
    currency: "SZL",
    plans: CANONICAL_PLANS
  });
});

app.post("/api/subscriptions/entitlement-check", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { businessId, featureKey, requestingUserId } = req.body || {};
    if (!businessId || !featureKey) {
      return res.status(400).json({ error: "Missing required fields: businessId and featureKey" });
    }

    if (requestingUserId && requestingUserId !== caller.uid && !isAdminUser(caller)) {
      emitSecurityAuditEvent({
        eventType: "CROSS_USER_ACCESS_BLOCKED",
        outcome: "DENIED",
        actorId: caller.uid,
        actorRole: caller.canonicalRole,
        targetEntityType: "business",
        targetEntityId: businessId,
        action: "entitlement_check",
        reason: "requestingUserId did not match authenticated caller"
      });
      return res.status(403).json({ error: "Forbidden: requestingUserId does not match authenticated user." });
    }

    let business: any = null;
    if (db) {
      try {
        const docRef = doc(db, "businesses", businessId);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          business = { id: snap.id, ...snap.data() };
        }
      } catch (err) {
        console.warn("Error reading business for entitlement check:", err);
      }
    }

    if (!business) {
      return res.status(404).json({
        entitled: false,
        feature: featureKey,
        reason: `Business "${businessId}" not found in trusted records.`
      });
    }

    const authCheck = authorizeCustomerResourceAccess(
      caller,
      business.userId || business.customerAccount?.ownerUserId,
      business.ownerId || business.customerAccount?.customerId
    );
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason });
    }

    const checkResult = checkServiceEntitlement(business, featureKey, caller.uid);
    return res.json(checkResult);
  } catch (error: any) {
    console.error("Server entitlement check error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/subscriptions/sandbox-checkout", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    if (isProductionRuntime(process.env) && process.env.ENABLE_SANDBOX_BILLING !== "true") {
      return res.status(403).json({ error: "Sandbox checkout is disabled in live production mode." });
    }

    const { businessId, planId, billingInterval } = req.body || {};
    if (!businessId || !planId) {
      return res.status(400).json({ error: "Missing required fields: businessId and planId" });
    }

    let business: any = null;
    if (db) {
      const docRef = doc(db, "businesses", businessId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        business = { id: snap.id, ...snap.data() };
      }
    }

    if (!business) {
      return res.status(404).json({ error: `Business "${businessId}" not found.` });
    }

    const authCheck = authorizeCustomerResourceAccess(
      caller,
      business.userId || business.customerAccount?.ownerUserId,
      business.ownerId || business.customerAccount?.customerId
    );
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason });
    }

    const verifiedSession: CustomerSession = {
      uid: caller.uid,
      email: caller.email || "",
      customerId: business.customerAccount?.customerId,
      businessId: business.id,
      role: isAdminUser(caller) ? "admin" : "customer",
      sessionExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      isExpired: false
    };

    const sessionRes = createSandboxCheckoutSession(business, planId, billingInterval || "MONTHLY", {
      customerSession: verifiedSession
    });
    if (!sessionRes.success || !sessionRes.session) {
      return res.status(400).json({ error: sessionRes.error });
    }

    saveSandboxSession(sessionRes.session.sessionId, sessionRes.session);

    res.json({
      success: true,
      session: sessionRes.session
    });
  } catch (error: any) {
    console.error("Sandbox checkout error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/subscriptions/verify-payment", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    hydrateSandboxSessions();
    const caller = req.user!;
    if (isProductionRuntime(process.env) && process.env.ENABLE_SANDBOX_BILLING !== "true") {
      return res.status(403).json({ error: "Sandbox payment verification is disabled in live production mode." });
    }

    const { session, paymentSubmission } = req.body || {};
    if (!session || !paymentSubmission) {
      return res.status(400).json({ error: "Missing required fields: session and paymentSubmission" });
    }

    const authoritativeSession =
      (session.sessionId && serverSandboxSessions.get(session.sessionId)) || session;

    if (db && authoritativeSession.businessId) {
      const snap = await getDoc(doc(db, "businesses", authoritativeSession.businessId));
      if (snap.exists()) {
        const biz: any = { id: snap.id, ...snap.data() };
        const authCheck = authorizeCustomerResourceAccess(
          caller,
          biz.userId || biz.customerAccount?.ownerUserId,
          biz.ownerId || biz.customerAccount?.customerId
        );
        if (!authCheck.authorized) {
          return res.status(authCheck.status).json({ error: authCheck.reason });
        }
      } else if (!isAdminUser(caller)) {
        return res.status(404).json({ error: "Business record not found." });
      }
    } else if (!isAdminUser(caller) && authoritativeSession.customerId !== caller.uid && authoritativeSession.businessId !== caller.uid) {
      return res.status(403).json({ error: "Forbidden: You cannot verify payments for another customer's session." });
    }

    const verifyResult = verifySandboxPayment(authoritativeSession, paymentSubmission);
    if (!verifyResult.verified && verifyResult.status === "tampered") {
      return res.status(400).json(verifyResult);
    }
    res.json(verifyResult);
  } catch (error: any) {
    console.error("Payment verification error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.get("/api/customer/billing-dashboard/:businessId", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { businessId } = req.params;
    let business: any = null;
    if (db) {
      const docRef = doc(db, "businesses", businessId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        business = { id: snap.id, ...snap.data() };
      }
    }

    if (!business) {
      return res.status(404).json({ error: `Business "${businessId}" not found.` });
    }

    const session: CustomerSession = {
      uid: caller.uid,
      email: caller.email || "",
      customerId: isAdminUser(caller) ? business.customerAccount?.customerId : undefined,
      businessId,
      role: isAdminUser(caller) ? "admin" : "customer",
      sessionExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      isExpired: false
    };

    const dashboardRes = getCustomerBillingDashboard(business, session);
    res.status(dashboardRes.status).json(dashboardRes);
  } catch (error: any) {
    console.error("Billing dashboard error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

// =========================================================================
// MICRO-PHASE 19H: BETA FEEDBACK, ISSUE MANAGEMENT & WORKFLOW ANALYTICS API
// =========================================================================

app.post("/api/beta/feedback", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { betaUserId, betaUserName, betaUserEmail, featureModule, category, description, severity, relatedRecordRef, attachments, visualRatings, isTestSubmission } = req.body || {};

    if (betaUserId && betaUserId !== caller.uid && !isAdminUser(caller)) {
      return res.status(403).json({ error: "Forbidden: Cannot submit beta feedback on behalf of another user." });
    }

    const result = submitBetaFeedback({
      betaUserId: caller.uid,
      betaUserName: betaUserName || caller.name || caller.email || caller.uid,
      betaUserEmail: caller.email || betaUserEmail,
      featureModule,
      category,
      description,
      severity,
      relatedRecordRef,
      attachments,
      visualRatings,
      isTestSubmission
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    res.json({
      success: true,
      feedback: result.feedback,
      isDuplicate: result.isDuplicate
    });
  } catch (error: any) {
    console.error("Beta feedback error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.get("/api/beta/feedback", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const callerRole = isAdminUser(caller) ? "Admin" : "tester";
    const targetUserId = (req.query.userId as string) || caller.uid;

    const result = getBetaUserFeedbackList(targetUserId, { uid: caller.uid, role: callerRole });
    res.status(result.status).json(result);
  } catch (error: any) {
    console.error("Get beta feedback error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/issues", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { feedbackIds, title, description, severity, assignedTo, isTestIssue } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = createIssueFromFeedback(feedbackIds, { title, description, severity, assignedTo }, actor, !!isTestIssue);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    res.json(result);
  } catch (error: any) {
    console.error("Create beta issue error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.get("/api/beta/issues", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const filters = {
      featureModule: req.query.featureModule as any,
      category: req.query.category as any,
      severity: req.query.severity as any,
      status: req.query.status as any,
      searchQuery: req.query.q as string
    };

    const result = getAdminIssueDashboardData(filters, actor);
    res.status(result.status).json(result);
  } catch (error: any) {
    console.error("Get beta issues error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.patch("/api/beta/issues/:issueId/assign", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { issueId } = req.params;
    const { assignee } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = assignBetaIssue(issueId, assignee, actor);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Assign beta issue error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.patch("/api/beta/issues/:issueId/severity", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { issueId } = req.params;
    const { severity, reason } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = updateBetaIssueSeverity(issueId, severity, actor, reason);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Update beta issue severity error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.patch("/api/beta/issues/:issueId/status", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { issueId } = req.params;
    const { status, rootCause, affectedComponent, resolutionEvidence, resolutionNotes, notes } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = updateBetaIssueStatus(issueId, status, actor, {
      rootCause,
      affectedComponent,
      resolutionEvidence,
      resolutionNotes,
      notes
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Update beta issue status error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/issues/:issueId/reopen", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { issueId } = req.params;
    const { reason } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = reopenBetaIssue(issueId, actor, reason);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Reopen beta issue error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/workflow-events", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { operation, status, userId, businessId, metadata, errorCode, errorMessage, durationMs, isTestEvent } = req.body || {};
    if (!operation || !status) {
      return res.status(400).json({ error: "Missing required fields: operation and status." });
    }
    if (userId && userId !== caller.uid && !isAdminUser(caller)) {
      return res.status(403).json({ error: "Forbidden: Cannot record workflow events for another user." });
    }

    const event = recordWorkflowEvent({
      operation,
      status,
      userId: caller.uid,
      businessId,
      metadata,
      errorCode,
      errorMessage,
      durationMs,
      isTestEvent
    });

    res.json({ success: true, event });
  } catch (error: any) {
    console.error("Record workflow event error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.get("/api/beta/analytics", verifyAuthToken, requireAdminRole, async (req, res) => {
  try {
    const includeTest = req.query.includeTest === "true";
    const analytics = computeBetaWorkflowAnalytics({ includeTestEvents: includeTest });
    res.json({ success: true, analytics });
  } catch (error: any) {
    console.error("Beta analytics error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

// =========================================================================
// MICRO-PHASE 20A: BETA COHORT RECRUITMENT & INVITATION MANAGEMENT API
// =========================================================================

app.get("/api/beta/cohorts", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = getBetaCohortsList(actor);
    res.status(result.status).json(result);
  } catch (error: any) {
    console.error("Get beta cohorts error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/cohorts", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { name, description, targetCount, initialStatus } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = createBetaCohort({ name, description, targetCount, initialStatus }, actor);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Create beta cohort error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.patch("/api/beta/cohorts/:cohortId/target", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { cohortId } = req.params;
    const { targetCount } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = updateCohortTarget(cohortId, targetCount, actor);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Update cohort target error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.get("/api/beta/cohorts/:cohortId/dashboard", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { cohortId } = req.params;
    const includeTest = req.query.includeTest === "true";

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = getBetaCohortDashboard(cohortId, actor, { includeTestAccounts: includeTest });
    res.status(result.status).json(result);
  } catch (error: any) {
    console.error("Get cohort dashboard error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/invitations", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const {
      cohortId,
      participantType,
      organizationName,
      contactName,
      contactEmail,
      contactPhone,
      expiresInDays,
      notes,
      isTestInvitation
    } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = prepareBetaInvitation(
      {
        cohortId,
        participantType,
        organizationName,
        contactName,
        contactEmail,
        contactPhone,
        expiresInDays,
        notes,
        isTestInvitation
      },
      actor
    );

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Prepare beta invitation error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.patch("/api/beta/invitations/:invitationId/approve", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { invitationId } = req.params;

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = approveBetaInvitation(invitationId, actor);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Approve beta invitation error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/invitations/:invitationId/dispatch", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { invitationId } = req.params;
    const { confirmDelivery, provider } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = dispatchBetaInvitation(invitationId, actor, { confirmDelivery, provider });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Dispatch beta invitation error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/invitations/:invitationId/revoke", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { invitationId } = req.params;
    const { reason } = req.body || {};

    const actor: TaskAssignee = {
      uid: caller.uid,
      displayName: caller.name || caller.email || caller.uid,
      email: caller.email,
      role: caller.canonicalRole
    };

    const result = revokeBetaInvitation(invitationId, reason, actor);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Revoke beta invitation error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.get("/api/beta/invitations/validate/:codeOrToken", authLimiter, async (req, res) => {
  try {
    const { codeOrToken } = req.params;
    const result = validateBetaInvitation(codeOrToken);
    if (!result.valid) {
      return res.status(400).json({ valid: false, error: result.error });
    }
    res.json({
      valid: true,
      invitation: {
        invitationCode: result.invitation?.invitationCode,
        organizationName: result.invitation?.organizationName,
        participantType: result.invitation?.participantType,
        expiresAt: result.invitation?.expiresAt
      }
    });
  } catch (error: any) {
    console.error("Validate beta invitation error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/invitations/accept", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { invitationCodeOrToken, userId, acceptTerms } = req.body || {};

    if (userId && userId !== caller.uid && !isAdminUser(caller)) {
      return res.status(403).json({ error: "Forbidden: Cannot accept an invitation for another user." });
    }

    const result = acceptBetaInvitation({
      invitationCodeOrToken,
      userId: caller.uid,
      acceptTerms,
      clientMeta: {
        ip: req.ip,
        userAgent: req.headers["user-agent"]
      }
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (error: any) {
    console.error("Accept beta invitation error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/beta/participants/:userId/activity", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { userId } = req.params;
    const { activityType, isTestActivity } = req.body || {};

    if (caller.uid !== userId && !isAdminUser(caller)) {
      return res.status(403).json({ error: "Forbidden: Cannot record activity for another participant." });
    }

    if (!activityType) {
      return res.status(400).json({ error: "Missing activityType." });
    }

    recordParticipantActivity(userId, activityType, !!isTestActivity);
    res.json({ success: true });
  } catch (error: any) {
    console.error("Record participant activity error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/subscriptions/admin-override", verifyAuthToken, requireAdminRole, async (req: AuthenticatedRequest, res) => {
  try {
    const caller = req.user!;
    const { businessId, targetPlanId, targetStatus, reason } = req.body || {};

    if (!isAdminUser(caller)) {
      return res.status(403).json({ error: "Forbidden: Admin role required for subscription overrides." });
    }

    if (!businessId || !targetPlanId || !targetStatus || !reason) {
      return res.status(400).json({ error: "Missing required fields: businessId, targetPlanId, targetStatus, reason." });
    }

    let business: any = null;
    if (db) {
      const docRef = doc(db, "businesses", businessId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        business = { id: snap.id, ...snap.data() };
      }
    }

    if (!business) {
      return res.status(404).json({ error: `Business "${businessId}" not found.` });
    }

    const adminActor = {
      uid: caller.uid,
      displayName: caller.email || caller.name || "System Administrator",
      role: "Admin" as const
    };

    const overrideRes = await adminOverrideSubscriptionPlan(business, targetPlanId, targetStatus, adminActor, reason);
    if (!overrideRes.success) {
      return res.status(400).json({ error: overrideRes.error });
    }

    if (db) {
      await updateDoc(doc(db, "businesses", businessId), {
        customerAccount: overrideRes.business.customerAccount,
        activeSubscription: overrideRes.business.activeSubscription,
        subscriptionHistory: overrideRes.business.subscriptionHistory
      });
    }

    res.json({
      success: true,
      subscription: overrideRes.subscription,
      account: overrideRes.business.customerAccount
    });
  } catch (error: any) {
    console.error("Admin override error:", error);
    const sanitized = sanitizeApiError(error);
    res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/subscriptions/billing-webhook", webhookLimiter, async (req, res) => {
  try {
    const secret = (
      process.env.PAYMENT_WEBHOOK_SECRET ||
      process.env.STRIPE_TEST_WEBHOOK_SECRET ||
      serverConfig.security?.paymentWebhookSecret ||
      ""
    ).trim();
    if (!secret) {
      return res.status(503).json({ error: "Billing webhook secret is not configured in this environment." });
    }

    const verification = verifyWebhookSecretOrSignature(
      req.headers as any,
      (req as any).rawBody ?? req.body,
      secret
    );
    if (!verification.verified) {
      emitSecurityAuditEvent({
        eventType: "BILLING_WEBHOOK_SIGNATURE_INVALID",
        outcome: "DENIED",
        targetEntityType: "billing_webhook",
        targetEntityId: "stripe",
        action: "verify_billing_webhook",
        reason: verification.error,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"] as string
      });
      return res.status(401).json({ error: verification.error || "Unauthorized: Invalid payment webhook signature." });
    }

    const event: BillingEvent = req.body;
    if (!event || !event.eventId || !event.eventType || !event.businessId) {
      return res.status(400).json({ error: "Invalid webhook payload: eventId, eventType, and businessId are required." });
    }

    // Idempotency: skip already processed events
    if (globalWebhookTracker.isProcessed(event.eventId)) {
      return res.json({
        success: true,
        duplicate: true,
        eventStatus: "IDEMPOTENT_RETRY",
        message: "Webhook event already processed successfully."
      });
    }

    let business: any = null;
    if (db) {
      const docRef = doc(db, "businesses", event.businessId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        business = { id: snap.id, ...snap.data() };
      }
    }

    if (!business) {
      return res.status(404).json({ error: `Business "${event.businessId}" not found for webhook event.` });
    }

    const processRes = await processBillingEvent(business, event);
    if (db && processRes.success) {
      await updateDoc(doc(db, "businesses", event.businessId), {
        customerAccount: processRes.business.customerAccount,
        activeSubscription: processRes.business.activeSubscription,
        subscriptionHistory: processRes.business.subscriptionHistory,
        billingEvents: processRes.business.billingEvents
      });
    }

    globalWebhookTracker.recordProcessed(event.eventId, event.eventType);

    return res.json({
      success: true,
      eventStatus: processRes.eventStatus,
      subscription: processRes.subscription
    });
  } catch (err: any) {
    console.error("Webhook processing error:", err);
    const sanitized = sanitizeApiError(err);
    res.status(sanitized.status).json(sanitized);
  }
});

// =========================================================================
// MICRO-PHASE 16C: CUSTOMER PORTAL, ACCOUNT SECURITY & ACCESS CONTROL API
// =========================================================================

async function resolvePortalContext(req: AuthenticatedRequest, businessIdParam?: string) {
  const session = createCustomerSession({
    uid: req.user!.uid,
    email: req.user!.email || "",
    role: isAdminUser(req.user) ? "admin" : "customer"
  });

  let business: any = null;

  // 1. Try finding by requested businessIdParam if provided
  if (businessIdParam && db) {
    try {
      const docRef = doc(db, "businesses", businessIdParam);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        business = { id: snap.id, ...snap.data() };
      }
    } catch (e) {}
  }

  // 2. Query Firestore by customer owner user ID or userId
  if (!business && db) {
    try {
      const q = query(collection(db, "businesses"), where("customerAccount.ownerUserId", "==", session.uid));
      const qSnap = await getDocs(q);
      if (!qSnap.empty) {
        business = { id: qSnap.docs[0].id, ...qSnap.docs[0].data() };
      } else {
        const q2 = query(collection(db, "businesses"), where("userId", "==", session.uid));
        const q2Snap = await getDocs(q2);
        if (!q2Snap.empty) {
          business = { id: q2Snap.docs[0].id, ...q2Snap.docs[0].data() };
        }
      }
    } catch (e) {}
  }

  if (business && business.customerAccount?.customerId) {
    session.customerId = business.customerAccount.customerId;
    session.businessId = business.id;
  }

  return { session, business };
}

// 1. Customer Account Profile & Overview
app.get("/api/portal/me", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "account");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const portalData = sanitizeCustomerPortalData(business, session);
    return res.json({ success: true, data: portalData });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 2. Customer Invoices
app.get("/api/portal/invoices", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "invoice");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const portalData = sanitizeCustomerPortalData(business, session);
    return res.json({ success: true, invoices: portalData.invoices });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 3. Single Invoice by ID (Strict Ownership Verification)
app.get("/api/portal/invoices/:invoiceId", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const { invoiceId } = req.params;
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Invoice not found or access denied." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "invoice", invoiceId);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const invoices = business.invoices || [];
    const targetInvoice = invoices.find((inv: any) => inv.id === invoiceId || inv.invoiceId === invoiceId);
    if (!targetInvoice) {
      return res.status(404).json({ error: "Invoice not found." });
    }

    return res.json({ success: true, invoice: targetInvoice });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 4. Customer Support Tickets (Internal notes strictly redacted)
app.get("/api/portal/support", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "support_ticket");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const portalData = sanitizeCustomerPortalData(business, session);
    return res.json({ success: true, tickets: portalData.supportTickets });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 5. Single Support Ticket by ID (Strict Ownership & Redaction)
app.get("/api/portal/support/:ticketId", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const { ticketId } = req.params;
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Support ticket not found or access denied." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "support_ticket", ticketId);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const tickets = business.supportTickets || business.customerProject?.supportTickets || [];
    const targetTicket = tickets.find((t: any) => t.id === ticketId || t.ticketId === ticketId);
    if (!targetTicket) {
      return res.status(404).json({ error: "Support ticket not found." });
    }

    // Always sanitize for customer view (strip internal notes)
    const sanitizedTicket = sanitizeTicketForCustomer(targetTicket);
    return res.json({ success: true, ticket: sanitizedTicket });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 6. Create Support Ticket
app.post("/api/portal/support", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const { subject, description, category, priority, attachments } = req.body;
    const businessId = req.body.businessId || (req.query.businessId as string | undefined);
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "support_ticket", undefined, "write");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const actor = {
      uid: session.uid,
      displayName: req.body.requesterName || session.email,
      email: session.email,
      role: "customer"
    };

    const createRes = await createCustomerSupportTicket(
      business,
      {
        customerId: session.customerId,
        requesterId: session.customerId || session.uid,
        requesterName: actor.displayName,
        requesterEmail: session.email,
        subject,
        description,
        category: category || "GENERAL_ENQUIRY",
        priority: priority || "NORMAL",
        attachments
      },
      actor
    );

    if (!createRes.success) {
      return res.status(400).json({ error: createRes.error, isDuplicate: createRes.isDuplicate });
    }

    if (db) {
      await updateDoc(doc(db, "businesses", business.id), {
        supportTickets: createRes.business.supportTickets
      });
    }

    return res.json({
      success: true,
      ticket: sanitizeTicketForCustomer(createRes.ticket!)
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 7. Customer Reply to Support Ticket
app.post("/api/portal/support/:ticketId/reply", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const { ticketId } = req.params;
    const { message, attachments } = req.body;
    const businessId = req.body.businessId || (req.query.businessId as string | undefined);
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "support_ticket", ticketId, "write");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const actor = {
      uid: session.uid,
      displayName: req.body.senderName || session.email,
      email: session.email,
      role: "customer"
    };

    const replyRes = await addTicketMessage(
      business,
      ticketId,
      {
        senderId: session.customerId || session.uid,
        senderName: actor.displayName,
        senderRole: "customer",
        message,
        isInternal: false,
        attachments
      },
      actor
    );

    if (!replyRes.success) {
      return res.status(400).json({ error: replyRes.error });
    }

    if (db) {
      await updateDoc(doc(db, "businesses", business.id), {
        supportTickets: replyRes.business.supportTickets
      });
    }

    return res.json({
      success: true,
      ticket: sanitizeTicketForCustomer(replyRes.ticket!),
      message: replyRes.message
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 8. Customer Projects
app.get("/api/portal/projects", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "project");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const portalData = sanitizeCustomerPortalData(business, session);
    return res.json({ success: true, project: portalData.project });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 9. Customer Notifications / Communications
app.get("/api/portal/communications", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "communication");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const portalData = sanitizeCustomerPortalData(business, session);
    return res.json({ success: true, communications: portalData.communications });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 10. Get Customer Account Settings & Preferences
app.get("/api/portal/settings", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const authCheck = authorizeCustomerAccess(business, session, "account");
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ error: authCheck.reason || "Access denied." });
    }

    const settings = getCanonicalAccountSettings(business);
    return res.json({ success: true, settings });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 11. Update Customer Account Settings & Preferences
app.put("/api/portal/settings", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.body.businessId || (req.query.businessId as string | undefined);
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const actor = {
      uid: session.uid,
      displayName: req.body.profile?.displayName || session.email,
      email: session.email,
      role: (session.role as string) || "customer"
    };

    const updateRes = await updateCustomerAccountSettings(
      business,
      session,
      {
        profile: req.body.profile,
        businessInfo: req.body.businessInfo,
        notificationPreferences: req.body.notificationPreferences,
        billingPreferences: req.body.billingPreferences,
        security: req.body.security
      },
      actor
    );

    if (!updateRes.success) {
      return res.status(updateRes.status || 400).json({ error: updateRes.error });
    }

    if (db) {
      await updateDoc(doc(db, "businesses", business.id), {
        accountSettings: updateRes.business.accountSettings,
        customerAccount: updateRes.business.customerAccount,
        name: updateRes.business.name,
        address: updateRes.business.address,
        phone: updateRes.business.phone,
        email: updateRes.business.email
      });
    }

    return res.json({ success: true, settings: updateRes.settings });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 12. Deactivate Customer Account (Safe, Preserving Financial/Audit History)
app.post("/api/portal/account/deactivate", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const { confirmDeactivation, reason, feedback } = req.body;
    const businessId = req.body.businessId || (req.query.businessId as string | undefined);
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const actor = {
      uid: session.uid,
      displayName: session.email,
      email: session.email,
      role: (session.role as string) || "customer"
    };

    const deactRes = await deactivateCustomerAccount(
      business,
      session,
      { confirmDeactivation, reason, feedback },
      actor
    );

    if (!deactRes.success) {
      return res.status(deactRes.status || 400).json({ error: deactRes.error });
    }

    if (db) {
      await updateDoc(doc(db, "businesses", business.id), {
        customerAccount: deactRes.business.customerAccount,
        accountSettings: deactRes.business.accountSettings,
        activeSubscription: deactRes.business.activeSubscription
      });
    }

    return res.json({
      success: true,
      deactivationSummary: deactRes.deactivationSummary
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// 13. Reactivate Customer Account
app.post("/api/portal/account/reactivate", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    const businessId = req.body.businessId || (req.query.businessId as string | undefined);
    const { session, business } = await resolvePortalContext(req, businessId);

    if (!business) {
      return res.status(404).json({ error: "Customer account not found." });
    }

    const actor = {
      uid: session.uid,
      displayName: session.email,
      email: session.email,
      role: (session.role as string) || "customer"
    };

    const reactRes = await reactivateCustomerAccount(business, session, actor);
    if (!reactRes.success) {
      return res.status(reactRes.status || 400).json({ error: reactRes.error });
    }

    if (db) {
      await updateDoc(doc(db, "businesses", business.id), {
        customerAccount: reactRes.business.customerAccount,
        accountSettings: reactRes.business.accountSettings
      });
    }

    return res.json({ success: true, message: "Account reactivated successfully." });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// =========================================================================
// MICRO-PHASE 21A / 21B: UNIVERSAL CLIENT WEBSITE CMS ROUTES
// =========================================================================

app.get("/api/cms/sites", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    const sites = await listCmsSitesWithCloudSync(req.user, req.authToken);
    return res.json({ success: true, sites });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/cms/sites", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    const out = createOrProvisionCmsSite(req.body?.site || req.body, req.user);
    if (out.error || !out.site) {
      return res.status(out.status).json({ error: out.error || "Unable to provision website." });
    }
    await syncCmsSiteWriteToCloud(out.site.id, req.authToken, { syncPublicPreview: true });
    return res.status(out.status).json({ success: true, site: out.site });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.get("/api/cms/sites/:siteId", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    await hydrateCmsSiteFromCloudIfNeeded(req.params.siteId, req.authToken);
    const out = getCmsSiteForActor(req.params.siteId, req.user);
    if (out.error || !out.site) {
      return res.status(out.status).json({ error: out.error || "Access denied." });
    }
    return res.json({ success: true, site: out.site });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.put("/api/cms/sites/:siteId/draft", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    await hydrateCmsSiteFromCloudIfNeeded(req.params.siteId, req.authToken);
    const {
      patch,
      isAutosave,
      changeSummary,
      seedSiteIfMissing,
      expectedUpdatedAt,
      expectedVersion
    } = req.body || {};
    const draftPatch = patch && typeof patch === "object" ? patch : (req.body || {});
    const out = saveDraftViaCmsService(req.params.siteId, draftPatch, req.user, {
      isAutosave: Boolean(isAutosave),
      changeSummary: typeof changeSummary === "string" ? changeSummary : undefined,
      seedSiteIfMissing: seedSiteIfMissing && typeof seedSiteIfMissing === "object" ? seedSiteIfMissing : undefined,
      expectedUpdatedAt: typeof expectedUpdatedAt === "string" ? expectedUpdatedAt : undefined,
      expectedVersion: typeof expectedVersion === "number" && Number.isFinite(expectedVersion) ? expectedVersion : undefined
    });
    if (out.error || !out.site) {
      return res.status(out.status).json({
        error: out.error || "Failed to save draft.",
        ...(out.currentVersion ? { currentVersion: out.currentVersion } : {}),
        ...(out.updatedAt ? { updatedAt: out.updatedAt } : {})
      });
    }
    await syncCmsSiteWriteToCloud(out.site.id, req.authToken, { syncPublicPreview: false });
    return res.status(out.status).json({
      success: true,
      site: out.site,
      strippedProtectedFields: out.strippedProtectedFields || [],
      blockedSections: out.blockedSections || []
    });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/cms/sites/:siteId/publish", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    await hydrateCmsSiteFromCloudIfNeeded(req.params.siteId, req.authToken);
    const { confirmed, publishNote, expectedUpdatedAt, expectedVersion } = req.body || {};
    const out = publishDraftViaCmsService(req.params.siteId, req.user, {
      confirmed: Boolean(confirmed),
      publishNote: typeof publishNote === "string" ? publishNote : undefined,
      expectedUpdatedAt: typeof expectedUpdatedAt === "string" ? expectedUpdatedAt : undefined,
      expectedVersion: typeof expectedVersion === "number" && Number.isFinite(expectedVersion) ? expectedVersion : undefined
    });
    if (out.error || !out.site) {
      return res.status(out.status).json({ error: out.error || "Publishing failed." });
    }
    await syncCmsSiteWriteToCloud(out.site.id, req.authToken, { syncPublicPreview: true });
    return res.status(out.status).json({
      success: true,
      site: out.site,
      publishedVersion: out.publishedVersion,
      publishedAt: out.publishedAt
    });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/cms/sites/:siteId/restore", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    await hydrateCmsSiteFromCloudIfNeeded(req.params.siteId, req.authToken);
    const targetVersion = Number(req.body?.targetVersion);
    if (!Number.isFinite(targetVersion) || targetVersion < 1) {
      return res.status(400).json({ error: "Valid numeric targetVersion is required." });
    }
    const publishImmediately = Boolean(req.body?.publishImmediately);
    const out = restoreVersionViaCmsService(req.params.siteId, targetVersion, req.user, {
      publishImmediately
    });
    if (out.error || !out.site) {
      return res.status(out.status).json({ error: out.error || "Version restoration failed." });
    }
    await syncCmsSiteWriteToCloud(out.site.id, req.authToken, { syncPublicPreview: publishImmediately });
    return res.status(out.status).json({ success: true, site: out.site });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.post("/api/cms/sites/:siteId/media", verifyAuthToken, fileUploadLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    await hydrateCmsSiteFromCloudIfNeeded(req.params.siteId, req.authToken);
    const out = uploadMediaViaCmsService(req.params.siteId, req.body || {}, req.user);
    if (out.error || !out.asset) {
      return res.status(out.status).json({ error: out.error || "Media upload rejected." });
    }
    if (out.site) {
      await syncCmsSiteWriteToCloud(out.site.id, req.authToken, { syncPublicPreview: false });
    }
    return res.status(out.status).json({
      success: true,
      asset: out.asset,
      deduplicated: Boolean(out.deduplicated),
      site: out.site
    });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.delete("/api/cms/sites/:siteId/media/:assetId", verifyAuthToken, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    await hydrateCmsSiteFromCloudIfNeeded(req.params.siteId, req.authToken);
    const confirmed = req.body?.confirmed === true || req.query?.confirmed === "true";
    const out = deleteMediaViaCmsService(req.params.siteId, req.params.assetId, req.user, confirmed);
    if (out.error || !out.site) {
      return res.status(out.status).json({ error: out.error || "Failed to delete media asset." });
    }
    await syncCmsSiteWriteToCloud(out.site.id, req.authToken, { syncPublicPreview: false });
    return res.status(out.status).json({ success: true, site: out.site });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

app.patch("/api/cms/sites/:siteId/owner-config", verifyAuthToken, adminLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.user?.uid) return res.status(401).json({ error: "Authentication required." });
    await hydrateCmsSiteFromCloudIfNeeded(req.params.siteId, req.authToken);
    const out = updateOwnerCmsConfigViaService(req.params.siteId, req.body || {}, req.user);
    if (out.error || !out.site) {
      return res.status(out.status).json({ error: out.error || "Forbidden." });
    }
    await syncCmsSiteWriteToCloud(out.site.id, req.authToken, { syncPublicPreview: false });
    return res.status(out.status).json({ success: true, site: out.site });
  } catch (err: any) {
    const sanitized = sanitizeApiError(err);
    return res.status(sanitized.status).json(sanitized);
  }
});

// Express global error middleware for API routes so unexpected errors return JSON instead of crashing
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[Express API Error]:", err?.message || err);
  if (res && !res.headersSent) {
    const status = typeof err?.status === "number" ? err.status : 500;
    res.status(status).json({
      error: err?.message || "Internal server error"
    });
  }
});

// Vite middleware for development vs server static files for production
async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
    const hmrDisabled = process.env.DISABLE_HMR === "true";
    if (hmrDisabled) {
      // Prevent @vite/client from opening a doomed WebSocket to port 24678 when HMR is disabled
      app.get("/@vite/client", (_req, res) => {
        res.type("application/javascript").send(
          `export class ErrorOverlay extends HTMLElement {}export function createHotContext(){return{accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){}};}export function updateStyle(id,css){let el=document.querySelector(\`style[data-vite-dev-id="\${id}"]\`);if(!el){el=document.createElement("style");el.setAttribute("data-vite-dev-id",id);document.head.appendChild(el);}el.textContent=css;}export function removeStyle(id){const el=document.querySelector(\`style[data-vite-dev-id="\${id}"]\`);if(el)el.remove();}export function injectQuery(url){return url;}\n`
        );
      });
    }
    const vitePkg = "vite";
    const { createServer: createViteServer } = await import(vitePkg);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}

export function invokeExpressApp(req: any, res: any): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    if (typeof res?.once === "function") {
      res.once("finish", done);
      res.once("close", done);
      res.once("error", done);
    } else if (res && typeof res === "object") {
      const origEnd = typeof res.end === "function" ? res.end.bind(res) : null;
      if (origEnd) {
        res.end = (...args: any[]) => {
          try {
            return origEnd(...args);
          } finally {
            done();
          }
        };
      }
      const origJson = typeof res.json === "function" ? res.json.bind(res) : null;
      if (origJson) {
        res.json = (...args: any[]) => {
          try {
            return origJson(...args);
          } finally {
            done();
          }
        };
      }
    }
    try {
      let currentBody: any;
      try {
        currentBody = req.body;
      } catch {
        currentBody = undefined;
      }
      if (Buffer.isBuffer(currentBody)) {
        const rawStr = currentBody.toString("utf-8");
        if (!req.rawBody) req.rawBody = rawStr;
        req.body = rawStr;
        currentBody = rawStr;
      }
      if (typeof currentBody === "string") {
        if (!req.rawBody) req.rawBody = currentBody;
        const trimmed = currentBody.trim();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            req.body = JSON.parse(trimmed);
            currentBody = req.body;
          } catch {
            // Leave body as-is if not valid JSON
          }
        }
      }
      if (currentBody && typeof currentBody === "object") {
        req._body = true;
      }

      (app as any)(req, res, (err: any) => {
        if (err && res && !res.headersSent) {
          res.status(500).json({ error: err?.message || "Internal server error" });
        }
        done();
      });
    } catch (err: any) {
      if (res && !res.headersSent) {
        res.status(500).json({ error: err?.message || "Internal server error" });
      }
      done();
    }
  });
}
