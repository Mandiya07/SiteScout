import { Prospect } from "../types";
import { getAuthHeader } from "../lib/firebase";

/**
 * Client Service for Prospect Discovery, Audit Analysis, and CRM Sync
 */

export interface DiscoverProspectsParams {
  city: string;
  category: string;
  country?: string;
  keywords?: string;
  page?: number;
  idToken?: string;
  allowSandboxFallback?: boolean;
}

export interface DiscoverProspectsResponse {
  success?: boolean;
  businesses: Prospect[];
  source: string;
  groundingUrls?: string[];
  error?: string;
  errorCode?: string;
  isEmpty?: boolean;
  isCached?: boolean;
  cachedAt?: string;
  totalResults?: number;
  retryAfterSeconds?: number;
}

async function buildServiceHeaders(idToken?: string): Promise<Record<string, string>> {
  const authHeaders = idToken ? { Authorization: `Bearer ${idToken}` } : await getAuthHeader();
  return {
    "Content-Type": "application/json",
    ...authHeaders
  };
}

export async function discoverProspectsApi(params: DiscoverProspectsParams): Promise<DiscoverProspectsResponse> {
  const headers = await buildServiceHeaders(params.idToken);

  const res = await fetch("/api/discover-prospects", {
    method: "POST",
    headers,
    body: JSON.stringify({
      city: params.city,
      category: params.category,
      country: params.country || "Eswatini",
      keywords: params.keywords || "",
      page: params.page || 1,
      allowSandboxFallback: params.allowSandboxFallback ?? true
    })
  });

  if (!res.ok) {
    let errData: any = {};
    try {
      errData = await res.json();
    } catch {
      // Non-JSON error
    }
    const err = new Error(errData.error || `Prospect discovery failed (${res.status}). Please ensure GEMINI_API_KEY is configured on Vercel.`) as any;
    err.errorCode = errData.errorCode;
    err.status = res.status;
    err.retryAfterSeconds = errData.retryAfterSeconds;
    throw err;
  }

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    const text = await res.text().catch(() => "");
    if (text.includes("<!DOCTYPE") || text.includes("<html")) {
      throw new Error("Search API endpoint returned HTML. Verify Vercel serverless rewrite rules in vercel.json.");
    }
    throw new Error(`Search service returned invalid response format (${res.status}).`);
  }

  return res.json();
}

export async function auditWebsiteApi(url: string, businessName = "", category = "", idToken?: string) {
  const headers = await buildServiceHeaders(idToken);

  const res = await fetch("/api/audit-url", {
    method: "POST",
    headers,
    body: JSON.stringify({ url, businessName, category })
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || `Audit failed (${res.status})`);
  }

  return res.json();
}

export async function analyzeOpportunityApi(business: Prospect, idToken?: string) {
  const headers = await buildServiceHeaders(idToken);

  const res = await fetch("/api/analyze", {
    method: "POST",
    headers,
    body: JSON.stringify({ business })
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || `Opportunity analysis failed (${res.status})`);
  }

  return res.json();
}
