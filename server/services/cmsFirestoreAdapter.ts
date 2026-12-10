import firebaseConfig from "../../firebase-applet-config.json";
import { GeneratedSite } from "../../src/types";
import { ensureSiteCmsState, resolvePublishedSiteProjection } from "../../src/lib/cmsModules";
import { sanitizePublicPreview } from "../../src/lib/security";
import { normalizeEnvironment } from "../../src/lib/appConfig";
import { isProductionRuntime } from "../authSecurity";

type FetchLike = typeof fetch;

let customFetchForTesting: FetchLike | null = null;
let enableFirestoreRestInTests = false;

export function setCmsFirestoreTestHooks(hooks: {
  fetchImpl?: FetchLike | null;
  enableInTests?: boolean;
} | null): void {
  customFetchForTesting = hooks?.fetchImpl ?? null;
  enableFirestoreRestInTests = Boolean(hooks?.enableInTests);
}

function getFetchImpl(): FetchLike {
  return customFetchForTesting || fetch;
}

function getFirestoreBaseUrl(): string | null {
  const projectId = (firebaseConfig?.projectId || process.env.VITE_FIREBASE_PROJECT_ID || "").trim();
  const databaseId = (firebaseConfig?.firestoreDatabaseId || "(default)").trim();
  if (!projectId) return null;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
}

export function shouldUseCmsFirestoreRest(idToken?: string | null): boolean {
  if (!idToken || !idToken.trim()) return false;
  if (!getFirestoreBaseUrl()) return false;
  const isTestEnv = normalizeEnvironment(process.env.NODE_ENV) === "testing" && !isProductionRuntime(process.env);
  if (isTestEnv && !enableFirestoreRestInTests) {
    return false;
  }
  return true;
}

export function toFirestoreValue(val: unknown): Record<string, any> {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === "boolean") {
    return { booleanValue: val };
  }
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { nullValue: null };
    if (Number.isInteger(val) && Math.abs(val) <= 9007199254740991) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === "string") {
    return { stringValue: val };
  }
  if (val instanceof Date) {
    return { stringValue: val.toISOString() };
  }
  if (Array.isArray(val)) {
    const values = val
      .filter((item) => item !== undefined)
      .map((item) => toFirestoreValue(item));
    return { arrayValue: { values } };
  }
  if (typeof val === "object") {
    return { mapValue: { fields: toFirestoreFields(val as Record<string, unknown>) } };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj: Record<string, unknown>): Record<string, any> {
  const fields: Record<string, any> = {};
  if (!obj || typeof obj !== "object") return fields;
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || typeof v === "function" || typeof v === "symbol") continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export function fromFirestoreValue(fv: any): any {
  if (!fv || typeof fv !== "object") return undefined;
  if ("nullValue" in fv) return null;
  if ("booleanValue" in fv) return Boolean(fv.booleanValue);
  if ("integerValue" in fv) {
    const n = Number(fv.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ("doubleValue" in fv) return Number(fv.doubleValue);
  if ("timestampValue" in fv) return String(fv.timestampValue);
  if ("stringValue" in fv) return String(fv.stringValue);
  if ("arrayValue" in fv) {
    const vals = Array.isArray(fv.arrayValue?.values) ? fv.arrayValue.values : [];
    return vals.map((item: any) => fromFirestoreValue(item));
  }
  if ("mapValue" in fv) {
    return fromFirestoreFields(fv.mapValue?.fields || {});
  }
  return undefined;
}

export function fromFirestoreFields(fields: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  if (!fields || typeof fields !== "object") return out;
  for (const [k, fv] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(fv);
  }
  return out;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const handle = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await getFetchImpl()(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(handle);
  }
}

export async function readCmsSiteFromFirestoreRest(
  siteId: string,
  idToken?: string | null
): Promise<{ found: boolean; site?: GeneratedSite; status?: number; error?: string }> {
  if (!shouldUseCmsFirestoreRest(idToken)) {
    return { found: false };
  }
  const baseUrl = getFirestoreBaseUrl()!;
  const docUrl = `${baseUrl}/sites/${encodeURIComponent(siteId)}`;
  try {
    const res = await fetchWithTimeout(docUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (res.status === 404) {
      return { found: false, status: 404 };
    }
    if (!res.ok) {
      return { found: false, status: res.status, error: `Firestore read returned ${res.status}` };
    }
    const json: any = await res.json().catch(() => null);
    if (!json?.fields) {
      return { found: false };
    }
    const parsed = fromFirestoreFields(json.fields) as GeneratedSite;
    if (!parsed.id) parsed.id = siteId;
    return { found: true, status: 200, site: ensureSiteCmsState(parsed) };
  } catch (err: any) {
    return { found: false, error: err?.message || "Firestore read error" };
  }
}

async function runSiteStructuredQuery(
  baseUrl: string,
  idToken: string,
  structuredQuery: Record<string, any>
): Promise<GeneratedSite[]> {
  const res = await fetchWithTimeout(`${baseUrl}:runQuery`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({ structuredQuery })
  });
  if (!res.ok) {
    return [];
  }
  const rows: any[] = (await res.json().catch(() => [])) || [];
  const results: GeneratedSite[] = [];
  for (const row of rows) {
    if (row?.document?.fields) {
      const parsed = fromFirestoreFields(row.document.fields) as GeneratedSite;
      if (parsed && parsed.id) {
        results.push(ensureSiteCmsState(parsed));
      }
    }
  }
  return results;
}

export async function listCmsSitesFromFirestoreRest(
  uid: string,
  idToken?: string | null,
  includeAllIfAdmin = false
): Promise<GeneratedSite[]> {
  if (!shouldUseCmsFirestoreRest(idToken) || !uid) {
    return [];
  }
  const baseUrl = getFirestoreBaseUrl()!;
  try {
    const queries: Promise<GeneratedSite[]>[] = [
      runSiteStructuredQuery(baseUrl, idToken!, {
        from: [{ collectionId: "sites" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "ownerId" },
            op: "EQUAL",
            value: { stringValue: uid }
          }
        },
        limit: 100
      }),
      runSiteStructuredQuery(baseUrl, idToken!, {
        from: [{ collectionId: "sites" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "clientPortalConfig.assignedClientUids" },
            op: "ARRAY_CONTAINS",
            value: { stringValue: uid }
          }
        },
        limit: 100
      })
    ];

    if (includeAllIfAdmin) {
      queries.push(
        runSiteStructuredQuery(baseUrl, idToken!, {
          from: [{ collectionId: "sites" }],
          limit: 150
        })
      );
    }

    const batches = await Promise.all(queries);
    const byId = new Map<string, GeneratedSite>();
    for (const batch of batches) {
      for (const s of batch) {
        if (s?.id && !byId.has(s.id)) {
          byId.set(s.id, s);
        }
      }
    }
    return Array.from(byId.values());
  } catch {
    return [];
  }
}

export async function upsertCmsSiteToFirestoreRest(
  site: GeneratedSite,
  idToken?: string | null,
  options: { syncPublicPreview?: boolean } = {}
): Promise<{ synced: boolean; error?: string }> {
  if (!shouldUseCmsFirestoreRest(idToken) || !site?.id) {
    return { synced: false };
  }
  const baseUrl = getFirestoreBaseUrl()!;
  try {
    const initialized = ensureSiteCmsState(site);
    const siteDocUrl = `${baseUrl}/sites/${encodeURIComponent(initialized.id)}`;
    const res = await fetchWithTimeout(siteDocUrl, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        fields: toFirestoreFields(initialized as unknown as Record<string, unknown>)
      })
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      return { synced: false, error: `Firestore site sync failed (${res.status}): ${errBody.slice(0, 180)}` };
    }

    if (options.syncPublicPreview) {
      const liveProjection = resolvePublishedSiteProjection(initialized);
      const previewPayload = sanitizePublicPreview(liveProjection);
      const previewToken = initialized.previewToken || initialized.id;
      const previewKeys = Array.from(new Set([previewToken, initialized.id].filter(Boolean)));
      await Promise.all(
        previewKeys.map(async (key) => {
          const prevUrl = `${baseUrl}/publicPreviews/${encodeURIComponent(key)}`;
          await fetchWithTimeout(prevUrl, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({
              fields: toFirestoreFields(previewPayload as unknown as Record<string, unknown>)
            })
          }).catch(() => null);
        })
      );
    }

    return { synced: true };
  } catch (err: any) {
    return { synced: false, error: err?.message || "Firestore write error" };
  }
}

export async function readPublicPreviewFromFirestoreRest(
  token: string
): Promise<Record<string, any> | null> {
  const baseUrl = getFirestoreBaseUrl();
  if (!baseUrl || !token) return null;
  const isTestEnv = normalizeEnvironment(process.env.NODE_ENV) === "testing" && !isProductionRuntime(process.env);
  if (isTestEnv && !enableFirestoreRestInTests) {
    return null;
  }
  try {
    const res = await fetchWithTimeout(`${baseUrl}/publicPreviews/${encodeURIComponent(token)}`, {
      method: "GET"
    });
    if (!res.ok) return null;
    const json: any = await res.json().catch(() => null);
    if (!json?.fields) return null;
    return fromFirestoreFields(json.fields);
  } catch {
    return null;
  }
}
