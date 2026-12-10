import { safeFetchUrl } from "../ssrfGuard";
import {
  generateContentWithRetry,
  isApiKeyConfigured,
  isGeminiQuotaCoolingDown,
  isQuotaExceededError
} from "./geminiService";
import {
  sanitizeAuthenticEmail,
  validateAndFormatPhone,
  extractAllFormattedPhones
} from "../../src/lib/authenticDirectory";
import { SocialProfiles } from "../../src/types";
import {
  classifySocialUrl,
  extractSocialProfilesFromOsmTags,
  extractSocialProfilesFromUrls,
  getSocialProfilesForBusiness,
  hasAnySocialProfile,
  mergeSocialProfiles
} from "../../src/lib/socialProfiles";

export const CIC_DIRECTORY_PAGE_URL = "https://www.cic.co.sz/contractors/contractors-directory/";
export const CIC_DIRECTORY_API_URL = "https://www.cic.co.sz/evalidator/api/getdata";

interface CicContractorRaw {
  register_id?: number;
  register_cert_no?: string;
  register_category?: string;
  register_specialisation?: string;
  register_grade?: string;
  register_company?: string;
  trading_name?: string;
  register_telephone?: string;
  register_mobile?: string;
  register_email?: string;
  register_physical_address?: string;
  registration_date?: string;
  expiry_date?: string;
}

let cicDirectoryCache: { records: CicContractorRaw[]; expiresAt: number } | null = null;
let cicFetchInFlight: Promise<CicContractorRaw[]> | null = null;
const CIC_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

const ESWATINI_REGIONS_AND_TOWNS = [
  "eswatini",
  "swaziland",
  "mbabane",
  "manzini",
  "matsapha",
  "ezulwini",
  "nhlangano",
  "siteki",
  "pigg's peak",
  "piggs peak",
  "hlathikhulu",
  "big bend",
  "simunye",
  "malkerns",
  "hhohho",
  "lubombo",
  "shiselweni",
  "lobamba",
  "lavumisa",
  "mankayane"
];

const REGION_FOR_CITY: Record<string, string> = {
  mbabane: "hhohho",
  ezulwini: "hhohho",
  "pigg's peak": "hhohho",
  "piggs peak": "hhohho",
  lobamba: "hhohho",
  manzini: "manzini",
  matsapha: "manzini",
  malkerns: "manzini",
  mankayane: "manzini",
  siteki: "lubombo",
  "big bend": "lubombo",
  simunye: "lubombo",
  nhlangano: "shiselweni",
  hlathikhulu: "shiselweni",
  lavumisa: "shiselweni"
};

export function normalizeCompanyKey(name: string = ""): string {
  return name
    .toLowerCase()
    .replace(/\(\s*pty\s*\)/gi, "")
    .replace(/\b(pty|ltd|limited|inc|llc|cc|co|company|corp|enterprises|investments|projects|services|contractors|construction)\b/gi, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

export function isEswatiniQuery(city: string = "", country: string = "", keywords: string = ""): boolean {
  const combined = `${city} ${country} ${keywords}`.toLowerCase();
  return ESWATINI_REGIONS_AND_TOWNS.some((k) => combined.includes(k));
}

export function shouldQueryCicEswatiniDirectory(params: {
  category?: string;
  city?: string;
  country?: string;
  keywords?: string;
  directorySource?: string;
}): boolean {
  const cat = (params.category || "").toLowerCase();
  const kw = (params.keywords || "").toLowerCase();
  const dirSrc = (params.directorySource || "").toLowerCase();
  const inEswatini = isEswatiniQuery(params.city, params.country, params.keywords);

  if (kw.includes("cic.co.sz") || /\bcic\b/.test(kw)) {
    return true;
  }

  if (!inEswatini) {
    return false;
  }

  const constructionTerms = [
    "construct",
    "build",
    "civil",
    "contract",
    "electric",
    "plumb",
    "mechan",
    "architect",
    "engineer",
    "survey",
    "paint",
    "roof",
    "solar",
    "masonry",
    "joinery",
    "welding",
    "artisan",
    "renovation",
    "paving",
    "hardware",
    "infrastructure"
  ];

  return (
    constructionTerms.some((term) => cat.includes(term) || kw.includes(term)) ||
    dirSrc.includes("trade association") ||
    dirSrc.includes("registry")
  );
}

function cleanCicAddress(rawAddress: string = "", fallbackLocation: string = "Eswatini"): string {
  let addr = (rawAddress || "").replace(/\s+/g, " ").trim();
  if (!addr || addr === "-" || addr === "—") {
    return fallbackLocation;
  }
  addr = addr
    .replace(/\s*\/\s*FOREIGN\b/gi, "")
    .replace(/\s*\/\s*(HHOHHO|MANZINI|LUBOMBO|SHISELWENI)\b/gi, (_, reg) => `, ${reg.charAt(0).toUpperCase()}${reg.slice(1).toLowerCase()}, Eswatini`)
    .replace(/\s*,\s*,+/g, ",")
    .trim();
  if (!addr.toLowerCase().includes("eswatini") && !addr.toLowerCase().includes("south africa")) {
    addr = `${addr}, Eswatini`;
  }
  return addr;
}

export async function getCicDirectoryRecords(): Promise<CicContractorRaw[]> {
  if (cicDirectoryCache && Date.now() < cicDirectoryCache.expiresAt) {
    return cicDirectoryCache.records;
  }

  if (cicFetchInFlight) {
    return cicFetchInFlight;
  }

  cicFetchInFlight = (async () => {
    try {
      let fetchRes = await safeFetchUrl(CIC_DIRECTORY_API_URL, {
        maxRedirects: 2,
        timeoutMs: 12000,
        maxResponseBodyBytes: 5 * 1024 * 1024
      });

      const isTransientFailure = (res: { ok: boolean; status: number; error?: string }) =>
        !res.ok &&
        (res.status === 408 ||
          res.status === 502 ||
          res.status === 503 ||
          res.status === 504 ||
          /DNS|ENOTFOUND|EAI_AGAIN|timed out|Network error/i.test(res.error || ""));

      if (isTransientFailure(fetchRes)) {
        await new Promise((r) => setTimeout(r, 350));
        fetchRes = await safeFetchUrl(CIC_DIRECTORY_API_URL, {
          maxRedirects: 2,
          timeoutMs: 12000,
          maxResponseBodyBytes: 5 * 1024 * 1024
        });
      }

      if (!fetchRes.ok || !fetchRes.html) {
        console.log(
          `[CIC Directory] Optional directory temporarily unavailable (status ${fetchRes.status}): ${fetchRes.error || "unavailable"}`
        );
        return cicDirectoryCache?.records || [];
      }

      const parsed = JSON.parse(fetchRes.html);
      if (!Array.isArray(parsed)) {
        return cicDirectoryCache?.records || [];
      }

      cicDirectoryCache = {
        records: parsed,
        expiresAt: Date.now() + CIC_CACHE_TTL_MS
      };
      console.log(`[CIC Directory] Loaded ${parsed.length} live contractor records from cic.co.sz`);
      return parsed;
    } catch (err: any) {
      console.log("[CIC Directory] Live directory JSON notice:", err?.message || err);
      return cicDirectoryCache?.records || [];
    } finally {
      cicFetchInFlight = null;
    }
  })();

  return cicFetchInFlight;
}

export function formatCicRecordAsRawBusiness(
  rec: CicContractorRaw,
  requestedCategory: string = "Construction",
  locationStr: string = "Mbabane, Eswatini"
) {
  const companyName = (rec.register_company || rec.trading_name || "").trim();
  const cleanAddr = cleanCicAddress(rec.register_physical_address, locationStr);
  const email = sanitizeAuthenticEmail(rec.register_email, companyName) || null;

  // Prefer mobile first, then landline; capture alternate numbers
  const mobileCandidates = extractAllFormattedPhones(rec.register_mobile, `${cleanAddr} Eswatini`);
  const telCandidates = extractAllFormattedPhones(rec.register_telephone, `${cleanAddr} Eswatini`);
  const allPhones = Array.from(new Set([...mobileCandidates, ...telCandidates]));
  const primaryPhone =
    allPhones[0] ||
    validateAndFormatPhone(rec.register_mobile, `${cleanAddr} Eswatini`).formattedPhone ||
    validateAndFormatPhone(rec.register_telephone, `${cleanAddr} Eswatini`).formattedPhone ||
    "Unlisted";

  const certLabel = rec.register_cert_no ? `Cert #${rec.register_cert_no}` : "";
  const gradeLabel = rec.register_grade ? `Grade ${rec.register_grade}` : "";
  const specLabel = rec.register_specialisation || rec.register_category || requestedCategory;
  const descParts = [
    specLabel,
    gradeLabel ? `CIC ${gradeLabel}` : "",
    certLabel ? `(${certLabel})` : ""
  ].filter(Boolean);

  return {
    name: companyName,
    category: requestedCategory || rec.register_category || "Construction",
    address: cleanAddr,
    phone: primaryPhone,
    alternatePhones: allPhones.slice(1),
    email,
    websiteUrl: null,
    sourceUrl: CIC_DIRECTORY_PAGE_URL,
    directorySource: "CIC Eswatini Contractors Directory (cic.co.sz)",
    sourceId: rec.register_cert_no || (rec.register_id ? `cic_${rec.register_id}` : undefined),
    rating: 0,
    reviewsCount: 0,
    hasWebsite: false,
    hasSocial: false,
    description: `${companyName} — Registered Eswatini contractor specializing in ${descParts.join(" • ")}.`,
    verificationNotes: `Official CIC Eswatini Register ${[certLabel, gradeLabel, rec.register_category].filter(Boolean).join(" • ")}`
  };
}

export async function fetchCicEswatiniContractors(params: {
  category?: string;
  city?: string;
  country?: string;
  keywords?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ leads: any[]; totalMatched: number; directoryTotal: number }> {
  const records = await getCicDirectoryRecords();
  if (!records || records.length === 0) {
    return { leads: [], totalMatched: 0, directoryTotal: 0 };
  }

  const cityLower = (params.city || "").trim().toLowerCase();
  const countryLower = (params.country || "").trim().toLowerCase();
  const categoryLower = (params.category || "Construction").trim().toLowerCase();
  const keywordsRaw = (params.keywords || "").trim().toLowerCase();
  const cleanKeywords = keywordsRaw.includes("http") || keywordsRaw === "cic" || keywordsRaw.includes("cic.co.sz")
    ? ""
    : keywordsRaw;
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(5, Math.min(40, params.pageSize || 15));
  const locationStr = [params.city, params.country].filter(Boolean).join(", ") || "Eswatini";

  const expectedRegion = REGION_FOR_CITY[cityLower] || "";

  const scored: Array<{ rec: CicContractorRaw; score: number }> = [];

  for (const rec of records) {
    const company = (rec.register_company || rec.trading_name || "").trim();
    if (!company) continue;

    const rawAddr = (rec.register_physical_address || "").toLowerCase();
    const isForeign = rawAddr.includes("/foreign") || rawAddr.includes("south africa");
    if (isForeign && !cleanKeywords) {
      continue;
    }

    const catText = `${rec.register_category || ""} ${rec.register_specialisation || ""}`.toLowerCase();
    const fullText = `${company} ${catText} ${rawAddr} ${rec.register_cert_no || ""} ${rec.register_grade || ""}`.toLowerCase();

    if (cleanKeywords) {
      const kwTokens = cleanKeywords.split(/\s+/).filter((t) => t.length > 1);
      const allTokensMatch = kwTokens.every((t) => fullText.includes(t));
      if (!allTokensMatch) continue;
    }

    // Category relevance filtering
    let categoryScore = 0;
    if (categoryLower.includes("electric")) {
      if (catText.includes("electrical")) categoryScore = 40;
      else continue;
    } else if (categoryLower.includes("plumb")) {
      if (catText.includes("plumb") || catText.includes("water") || catText.includes("sanit") || catText.includes("civil") || catText.includes("building")) {
        categoryScore = catText.includes("plumb") ? 45 : 20;
      } else continue;
    } else if (categoryLower.includes("architect")) {
      if (catText.includes("architect") || catText.includes("quantity")) categoryScore = 40;
      else continue;
    } else if (categoryLower.includes("mechan")) {
      if (catText.includes("mechanical")) categoryScore = 40;
      else continue;
    } else if (categoryLower.includes("construct") || categoryLower.includes("build") || categoryLower.includes("contract")) {
      if (catText.includes("building") || catText.includes("civil") || catText.includes("contractor")) {
        categoryScore = 35;
      } else {
        categoryScore = 15;
      }
    } else {
      categoryScore = 15;
    }

    // Location relevance scoring
    let locationScore = 0;
    if (cityLower && rawAddr.includes(cityLower)) {
      locationScore = 50;
    } else if (expectedRegion && rawAddr.includes(expectedRegion)) {
      locationScore = 25;
    } else if (!isForeign && (!countryLower || countryLower.includes("eswatini"))) {
      locationScore = 10;
    }

    // Require city/region match if user picked a specific city (fallback to broader country if few matches)
    const email = sanitizeAuthenticEmail(rec.register_email, company);
    const hasValidPhone =
      validateAndFormatPhone(rec.register_mobile, `${rawAddr} eswatini`).isValid ||
      validateAndFormatPhone(rec.register_telephone, `${rawAddr} eswatini`).isValid;

    let contactScore = 0;
    if (email) contactScore += 35;
    if (hasValidPhone) contactScore += 15;

    // Prioritize records that have email + city match
    const totalScore = categoryScore + locationScore + contactScore;
    scored.push({ rec, score: totalScore });
  }

  // If city-specific search yields plenty of city matches, keep city/region first, otherwise include countrywide
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.rec.register_company || "").localeCompare(b.rec.register_company || "");
  });

  const start = (page - 1) * pageSize;
  const pageSlice = scored.slice(start, start + pageSize);
  const leads = pageSlice.map(({ rec }) => formatCicRecordAsRawBusiness(rec, params.category || "Construction", locationStr));

  return {
    leads,
    totalMatched: scored.length,
    directoryTotal: records.length
  };
}

/**
 * Decodes CloudFlare obfuscated email hex strings (`data-cfemail="..."`).
 */
export function decodeCloudflareEmail(hex: string): string {
  if (!hex || hex.length < 4 || !/^[0-9a-fA-F]+$/.test(hex)) return "";
  try {
    const key = parseInt(hex.slice(0, 2), 16);
    let out = "";
    for (let i = 2; i + 1 < hex.length; i += 2) {
      const byte = parseInt(hex.slice(i, i + 2), 16) ^ key;
      out += String.fromCharCode(byte);
    }
    return out;
  } catch {
    return "";
  }
}

/**
 * Decodes numeric HTML entities (&#105;, &#x69;) and common named entities
 * so obfuscated emails or phone links written via character codes are recovered cleanly.
 */
export function decodeHtmlEntities(input: string = ""): string {
  if (!input) return "";
  return input
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCharCode(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCharCode(code) : "";
    })
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function collectJsonLdContacts(
  node: any,
  locationStr: string,
  addEmail: (raw: string) => void,
  phonesSet: Set<string>,
  websiteSet: Set<string>,
  socialSet?: Set<string>
): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdContacts(item, locationStr, addEmail, phonesSet, websiteSet, socialSet);
    }
    return;
  }

  if (typeof node.email === "string") addEmail(node.email);
  if (Array.isArray(node.email)) {
    for (const em of node.email) if (typeof em === "string") addEmail(em);
  }

  const addTel = (rawTel: any) => {
    if (typeof rawTel !== "string" || !rawTel.trim()) return;
    const allPh = extractAllFormattedPhones(rawTel, locationStr);
    for (const p of allPh) phonesSet.add(p);
    if (allPh.length === 0) {
      const ph = validateAndFormatPhone(rawTel, locationStr);
      if (ph.isValid) phonesSet.add(ph.formattedPhone);
    }
  };

  if (typeof node.telephone === "string") addTel(node.telephone);
  if (Array.isArray(node.telephone)) {
    for (const t of node.telephone) addTel(t);
  }

  const addSameAs = (rawUrl: any) => {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return;
    const classified = classifySocialUrl(rawUrl);
    if (classified && socialSet) {
      socialSet.add(classified.url);
    }
  };
  if (typeof node.sameAs === "string") addSameAs(node.sameAs);
  if (Array.isArray(node.sameAs)) {
    for (const sa of node.sameAs) addSameAs(sa);
  }

  if (typeof node.url === "string" && /^https?:\/\//i.test(node.url)) {
    const socialHit = classifySocialUrl(node.url);
    if (socialHit && socialSet) {
      socialSet.add(socialHit.url);
    } else {
      try {
        websiteSet.add(new URL(node.url).origin);
      } catch {
        // ignore
      }
    }
  }

  for (const [key, val] of Object.entries(node)) {
    if (key === "faxNumber") continue;
    if (val && typeof val === "object") {
      collectJsonLdContacts(val, locationStr, addEmail, phonesSet, websiteSet, socialSet);
    }
  }
}

/**
 * Discovers real internal contact, about, impressum, and booking navigation links from a homepage.
 */
export function discoverContactLinksFromHtml(html: string, baseUrl: string): string[] {
  if (!html || !baseUrl) return [];
  let baseOrigin = "";
  let baseApex = "";
  try {
    const parsedBase = new URL(baseUrl);
    baseOrigin = parsedBase.origin;
    baseApex = parsedBase.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return [];
  }

  const scored = new Map<string, number>();
  const linkRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(linkRegex)) {
    const rawHref = decodeHtmlEntities(m[1]).trim();
    if (
      !rawHref ||
      /^(mailto:|tel:|sms:|javascript:|data:)/i.test(rawHref) ||
      /\.(pdf|png|jpe?g|webp|gif|svg|ico|zip|docx?|xlsx?|mp4|mp3)(\?|$)/i.test(rawHref)
    ) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawHref, baseOrigin);
    } catch {
      continue;
    }

    const hostApex = resolved.hostname.toLowerCase().replace(/^www\./, "");
    if (hostApex !== baseApex) continue;

    const cleanHref = `${resolved.origin}${resolved.pathname}${resolved.search}`;
    if (cleanHref.replace(/\/$/, "") === baseUrl.replace(/\/$/, "")) continue;

    const pathLower = `${resolved.pathname}${resolved.search}`.toLowerCase();
    const anchorText = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().toLowerCase();

    let score = 0;
    if (/\b(contact|contact-us|contactus|reach-us|get-in-touch|enquir|inquir|impressum)\b/i.test(pathLower)) score += 10;
    else if (/\b(contact|reach us|get in touch|enquir|inquir|impressum)\b/i.test(anchorText)) score += 9;
    else if (/\b(about|about-us|team|legal|support|book|appointment|quote|location|find-us)\b/i.test(pathLower)) score += 5;
    else if (/\b(about|legal|support|book|appointment|quote|location|find us)\b/i.test(anchorText)) score += 4;

    if (score > 0) {
      const prev = scored.get(cleanHref) || 0;
      if (score > prev) scored.set(cleanHref, score);
    }
  }

  return Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([u]) => u);
}

/**
 * Extracts verified emails, phone numbers, social links, and website URLs from raw HTML.
 * Supports CloudFlare email protection, entity-encoded emails, nested JSON-LD contactPoint blocks,
 * obfuscated [at] emails, tel:/wa.me links, and location-aware phone formatting worldwide.
 */
export function extractContactsFromHtml(
  html: string,
  baseUrl: string,
  targetBusinessName?: string,
  locationStr: string = ""
): {
  emails: string[];
  phones: string[];
  socialUrls: string[];
  socialProfiles: SocialProfiles;
  websiteUrls: string[];
} {
  if (!html || typeof html !== "string") {
    return { emails: [], phones: [], socialUrls: [], socialProfiles: {}, websiteUrls: [] };
  }

  let scopedHtml = html;
  if (targetBusinessName && targetBusinessName.trim().length >= 4) {
    const cleanTarget = targetBusinessName.trim().toLowerCase();
    const shortTarget = normalizeCompanyKey(targetBusinessName);
    const lowerHtml = html.toLowerCase();
    let idx = lowerHtml.indexOf(cleanTarget);
    if (idx === -1 && shortTarget.length >= 5) {
      idx = lowerHtml.indexOf(shortTarget.slice(0, Math.min(12, shortTarget.length)));
    }
    const mailtoMatches = html.match(/mailto:/gi);
    if (idx !== -1 && mailtoMatches && mailtoMatches.length > 3) {
      scopedHtml = html.slice(Math.max(0, idx - 500), Math.min(html.length, idx + 1500));
    }
  }

  const emailsSet = new Set<string>();
  const phonesSet = new Set<string>();
  const socialSet = new Set<string>();
  const websiteSet = new Set<string>();

  const addEmail = (raw: string) => {
    const decoded = decodeHtmlEntities(raw || "").replace(/[\u200B-\u200D\uFEFF]/g, "");
    const clean = sanitizeAuthenticEmail(decoded, targetBusinessName);
    if (clean) emailsSet.add(clean);
  };

  const addPhone = (raw: string) => {
    const decoded = decodeHtmlEntities(raw || "");
    const allPh = extractAllFormattedPhones(decoded, locationStr);
    for (const p of allPh) phonesSet.add(p);
    if (allPh.length === 0) {
      const ph = validateAndFormatPhone(decoded, locationStr);
      if (ph.isValid) phonesSet.add(ph.formattedPhone);
    }
  };

  const addSocial = (raw: string) => {
    const decoded = decodeHtmlEntities(raw || "");
    const classified = classifySocialUrl(decoded);
    if (classified) {
      socialSet.add(classified.url);
    }
  };

  // 1. Cloudflare data-cfemail attributes
  for (const m of scopedHtml.matchAll(/data-cfemail=["']([0-9a-fA-F]+)["']/gi)) {
    addEmail(decodeCloudflareEmail(m[1]));
  }

  // 2. mailto: links (supports HTML-entity obfuscated addresses inside href)
  for (const m of scopedHtml.matchAll(/href=["']mailto:([^"'>]+)["']/gi)) {
    try {
      addEmail(decodeURIComponent(decodeHtmlEntities(m[1])));
    } catch {
      addEmail(decodeHtmlEntities(m[1]));
    }
  }

  // 3. JSON-LD schema.org structured data (nested @graph / contactPoint / telephone / email / sameAs)
  const jsonLdRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of scopedHtml.matchAll(jsonLdRegex)) {
    const rawJson = m[1].trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      collectJsonLdContacts(parsed, locationStr, addEmail, phonesSet, websiteSet, socialSet);
    } catch {
      for (const ef of rawJson.matchAll(/"email"\s*:\s*"([^"]+)"/gi)) addEmail(ef[1]);
      for (const tf of rawJson.matchAll(/"telephone"\s*:\s*"([^"]+)"/gi)) addPhone(tf[1]);
      for (const sf of rawJson.matchAll(/https?:\/\/(?:www\.|m\.|mobile\.|web\.)?(?:facebook\.com|fb\.com|fb\.me|x\.com|twitter\.com|tiktok\.com|instagram\.com|instagr\.am|linkedin\.com|youtube\.com)\/[^\s"'<>\\]+/gi)) {
        addSocial(sf[0]);
      }
    }
  }

  // 4. Clean visible text (decoding character entities & stripping HTML comments/invisible separators)
  const textOnly = decodeHtmlEntities(
    scopedHtml
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ");

  // 5. Obfuscated emails ("name [at] domain.com", "name(at)domain[dot]com")
  const obfRegex = /([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\{at\}|\s+at\s+)\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\{dot\}|\.)\s*([a-zA-Z0-9.-]{2,})/gi;
  for (const m of textOnly.matchAll(obfRegex)) {
    const cleanDomainEnd = m[3].replace(/\s*(?:\[dot\]|\(dot\)|\{dot\})\s*/gi, ".");
    addEmail(`${m[1]}@${m[2]}.${cleanDomainEnd}`);
  }

  // 6. Visible email addresses in text (and entity-decoded HTML)
  const plainEmailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  for (const m of textOnly.matchAll(plainEmailRegex)) {
    addEmail(m[0]);
  }

  // 7. tel: links, WhatsApp links, and explicitly labeled telephone text
  for (const m of scopedHtml.matchAll(/href=["']tel:([^"'>]+)["']/gi)) {
    addPhone(decodeURIComponent(m[1]));
  }

  for (const m of scopedHtml.matchAll(/(?:wa\.me\/|whatsapp\.com\/send\?phone=)(\+?\d{7,15})/gi)) {
    addPhone(`+${m[1].replace(/\D/g, "")}`);
  }

  const labeledPhoneRegex = /(?:Tel|Telephone|Phone|Ph|Mobile|Mob|Cell|Call|WhatsApp)\s*[:#-]?\s*(\+?[\d()\s.-]{8,22})/gi;
  for (const m of textOnly.matchAll(labeledPhoneRegex)) {
    addPhone(m[1]);
  }

  // 8. Social profile URLs (Facebook, X/Twitter, TikTok, Instagram, LinkedIn, YouTube)
  const socialRegex = /(?:https?:)?\/\/(?:www\.|m\.|mobile\.|web\.)?(?:facebook\.com|fb\.com|fb\.me|x\.com|twitter\.com|tiktok\.com|instagram\.com|instagr\.am|linkedin\.com|youtube\.com|youtu\.be)\/[^\s"'<>\\]+/gi;
  for (const m of scopedHtml.matchAll(socialRegex)) {
    addSocial(m[0]);
  }
  for (const m of scopedHtml.matchAll(/href=["']([^"']+)["']/gi)) {
    addSocial(m[1]);
  }

  // 9. Candidate external website links on directory pages
  const baseHost = (() => {
    try {
      return new URL(baseUrl).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();
  for (const m of scopedHtml.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) {
    try {
      const decodedUrl = decodeHtmlEntities(m[1]);
      if (classifySocialUrl(decodedUrl)) continue;
      const u = new URL(decodedUrl);
      const h = u.hostname.toLowerCase();
      if (
        h !== baseHost &&
        !h.includes("facebook.com") &&
        !h.includes("fb.com") &&
        !h.includes("instagram.com") &&
        !h.includes("linkedin.com") &&
        !h.includes("twitter.com") &&
        !h.includes("x.com") &&
        !h.includes("tiktok.com") &&
        !h.includes("youtube.com") &&
        !h.includes("youtu.be") &&
        !h.includes("google.com") &&
        !h.includes("openstreetmap.org") &&
        !h.includes("w3.org") &&
        !h.includes("schema.org")
      ) {
        websiteSet.add(u.origin);
      }
    } catch {
      // ignore invalid URL
    }
  }

  const socialUrls = Array.from(socialSet);
  const socialProfiles = extractSocialProfilesFromUrls(socialUrls);

  return {
    emails: Array.from(emailsSet),
    phones: Array.from(phonesSet),
    socialUrls,
    socialProfiles,
    websiteUrls: Array.from(websiteSet)
  };
}

/**
 * Fetches an arbitrary public directory URL safely (via SSRF guard) and extracts
 * listed businesses & contacts globally from JSON-LD schemas and structured HTML listing blocks.
 */
export async function fetchDirectoryUrlLeads(
  targetUrl: string,
  locationStr: string = "Global",
  category: string = "Business"
): Promise<any[]> {
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return [];

  if (targetUrl.toLowerCase().includes("cic.co.sz")) {
    const res = await fetchCicEswatiniContractors({
      category,
      city: locationStr.split(",")[0]?.trim() || "Mbabane",
      country: "Eswatini",
      page: 1,
      pageSize: 30
    });
    return res.leads;
  }

  try {
    const fetchRes = await safeFetchUrl(targetUrl, {
      maxRedirects: 3,
      timeoutMs: 8000,
      maxResponseBodyBytes: 2 * 1024 * 1024
    });
    if (!fetchRes.ok || !fetchRes.html) return [];

    const hostName = new URL(fetchRes.finalUrl).hostname;
    const leads: any[] = [];
    const seenNames = new Set<string>();

    const pushCandidate = (candidate: any) => {
      const cleanName = String(candidate.name || "").replace(/\s+/g, " ").trim();
      if (!cleanName || cleanName.length < 3 || cleanName.length > 100) return;
      const key = normalizeCompanyKey(cleanName) || cleanName.toLowerCase();
      if (seenNames.has(key)) return;
      seenNames.add(key);
      leads.push({ ...candidate, name: cleanName });
    };

    // Pass 1: JSON-LD LocalBusiness / Organization / @graph blocks
    const ldBlocks = fetchRes.html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    const processLdNode = (item: any) => {
      if (!item || typeof item !== "object") return;
      if (Array.isArray(item)) {
        item.forEach(processLdNode);
        return;
      }
      if (Array.isArray(item["@graph"])) {
        item["@graph"].forEach(processLdNode);
      }
      if (item.name && (item.email || item.telephone || item.contactPoint || item.url || item.sameAs)) {
        const cp = Array.isArray(item.contactPoint) ? item.contactPoint[0] : item.contactPoint;
        const cleanEmail = sanitizeAuthenticEmail(item.email || cp?.email, item.name) || null;
        const phone = validateAndFormatPhone(item.telephone || cp?.telephone, locationStr).formattedPhone;
        const rawSocialCandidates = [
          ...(Array.isArray(item.sameAs) ? item.sameAs : typeof item.sameAs === "string" ? [item.sameAs] : []),
          ...(typeof item.url === "string" ? [item.url] : [])
        ];
        const socialProfiles = extractSocialProfilesFromUrls(rawSocialCandidates);
        const hasSoc = hasAnySocialProfile(socialProfiles);
        if (cleanEmail || phone !== "Unlisted" || item.url || hasSoc) {
          pushCandidate({
            name: String(item.name).trim(),
            category,
            address: typeof item.address === "string"
              ? item.address
              : (item.address?.streetAddress || item.address?.addressLocality || locationStr),
            phone,
            email: cleanEmail,
            websiteUrl: typeof item.url === "string" && !classifySocialUrl(item.url) ? item.url : null,
            sourceUrl: fetchRes.finalUrl,
            directorySource: hostName,
            rating: Number(item.aggregateRating?.ratingValue) || 0,
            reviewsCount: Number(item.aggregateRating?.reviewCount) || 0,
            hasWebsite: Boolean(item.url && !classifySocialUrl(item.url)),
            hasSocial: hasSoc,
            socialProfiles: hasSoc ? socialProfiles : undefined,
            description: item.description || `${item.name} listed on ${hostName}.`,
            verificationNotes: `Extracted structured listing from ${fetchRes.finalUrl}`
          });
        }
      }
    };

    for (const block of ldBlocks) {
      try {
        processLdNode(JSON.parse(block[1]));
      } catch {
        // Ignore malformed JSON-LD
      }
    }

    // Pass 2: Generic HTML Directory Cards / Table Rows / List Entries globally
    const blockRegex = /<(?:article|tr|li)\b[^>]*>[\s\S]{30,3500}?<\/(?:article|tr|li)>|<div\b[^>]*class=["'][^"']*(?:listing|card|member|company|directory|result|entry|business|item)[^"']*["'][^>]*>[\s\S]{30,3500}?<\/div>/gi;
    for (const blockMatch of fetchRes.html.matchAll(blockRegex)) {
      if (leads.length >= 25) break;
      const blockHtml = blockMatch[0];
      const titleMatch =
        blockHtml.match(/<(?:h[1-5]|strong)\b[^>]*>([\s\S]{3,160}?)<\/(?:h[1-5]|strong)>/i) ||
        blockHtml.match(/<a\b[^>]*href=["']https?:\/\/[^"']+["'][^>]*>([\s\S]{3,120}?)<\/a>/i);
      if (!titleMatch) continue;

      const candidateName = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
      if (!candidateName || candidateName.length < 3 || candidateName.length > 85) continue;
      if (/^(home|about|contact|menu|search|login|register|next|prev|read more|view|website)$/i.test(candidateName)) continue;

      const blockContacts = extractContactsFromHtml(blockHtml, fetchRes.finalUrl, candidateName, locationStr);
      const hasSoc = hasAnySocialProfile(blockContacts.socialProfiles);
      if (
        blockContacts.emails.length === 0 &&
        blockContacts.phones.length === 0 &&
        blockContacts.websiteUrls.length === 0 &&
        !hasSoc
      ) {
        continue;
      }

      pushCandidate({
        name: candidateName,
        category,
        address: locationStr,
        phone: blockContacts.phones[0] || "Unlisted",
        alternatePhones: blockContacts.phones.slice(1),
        email: blockContacts.emails[0] || null,
        websiteUrl: blockContacts.websiteUrls[0] || null,
        sourceUrl: fetchRes.finalUrl,
        directorySource: hostName,
        rating: 0,
        reviewsCount: 0,
        hasWebsite: blockContacts.websiteUrls.length > 0,
        hasSocial: hasSoc || blockContacts.socialUrls.length > 0,
        socialProfiles: hasSoc ? blockContacts.socialProfiles : undefined,
        description: `${candidateName} (${category}) listed in ${hostName}.`,
        verificationNotes: `Extracted directory card contacts from ${fetchRes.finalUrl}`
      });
    }

    return leads;
  } catch {
    return [];
  }
}

const OSM_REQUEST_HEADERS = {
  "User-Agent": "SiteScoutAI/1.0 (+https://sitescout.ai)",
  Accept: "application/json,text/html;q=0.9"
};

interface OsmBboxCacheEntry {
  lat: number;
  lon: number;
  bbox: [number, number, number, number]; // [south, west, north, east]
  countryCode?: string;
  displayName: string;
  expiresAt: number;
}
const osmGeocodeCache = new Map<string, OsmBboxCacheEntry>();
const osmResultsCache = new Map<string, { leads: any[]; expiresAt: number }>();
const OSM_GEOCODE_TTL_MS = 60 * 60 * 1000;
const OSM_RESULTS_TTL_MS = 15 * 60 * 1000;

function getOsmSearchTermsForCategory(category: string = ""): string[] {
  const cat = category.toLowerCase();
  if (cat.includes("restaurant") || cat.includes("diner") || cat.includes("bakery") || cat.includes("cafe")) {
    return ["restaurant", "cafe"];
  }
  if (cat.includes("cater")) return ["catering", "restaurant"];
  if (cat.includes("salon") || cat.includes("spa") || cat.includes("barber")) return ["hair salon", "beauty salon"];
  if (cat.includes("car dealer") || cat.includes("auto sales")) return ["car dealership", "car dealer"];
  if (cat.includes("mechanic") || cat.includes("auto repair")) return ["auto repair", "car repair"];
  if (cat.includes("lawyer") || cat.includes("legal") || cat.includes("attorney")) return ["law firm", "solicitor"];
  if (cat.includes("accountant") || cat.includes("tax") || cat.includes("audit")) return ["accountant", "accounting"];
  if (cat.includes("real estate") || cat.includes("property")) return ["real estate", "estate agent"];
  if (cat.includes("medical") || cat.includes("clinic") || cat.includes("dental") || cat.includes("doctor")) {
    return ["medical clinic", "dental clinic"];
  }
  if (cat.includes("school") || cat.includes("academ") || cat.includes("education")) return ["school", "academy"];
  if (cat.includes("tour") || cat.includes("travel") || cat.includes("hotel") || cat.includes("safari")) {
    return ["travel agency", "tour operator"];
  }
  if (cat.includes("retail") || cat.includes("boutique")) return ["boutique", "shop"];
  if (cat.includes("funeral")) return ["funeral", "funeral parlour"];
  if (cat.includes("security")) return ["security", "security services"];
  if (cat.includes("clean") || cat.includes("janitor")) return ["cleaning service", "laundry"];
  if (cat.includes("graphic") || cat.includes("brand")) return ["graphic design", "design studio"];
  if (cat.includes("photo")) return ["photographer", "photo studio"];
  if (cat.includes("print")) return ["print shop", "printing"];
  if (cat.includes("sign")) return ["signage", "sign shop"];
  if (cat.includes("social media") || cat.includes("market")) return ["marketing agency", "advertising agency"];
  if (cat.includes("it ") || cat.includes("tech") || cat.includes("computer") || cat.includes("msp")) {
    return ["IT services", "computer"];
  }
  if (cat.includes("event") || cat.includes("wedding")) return ["event planner", "events venue"];
  if (cat.includes("agricult") || cat.includes("farm")) return ["agriculture", "farm supply"];
  if (cat.includes("transport") || cat.includes("logistic") || cat.includes("courier")) return ["logistics", "transport"];
  if (cat.includes("construct") || cat.includes("plumb") || cat.includes("electric") || cat.includes("build") || cat.includes("civil")) {
    return ["construction", "contractor"];
  }
  return [category.split("&")[0]?.trim() || "business"];
}

function getOverpassTagQueriesForCategory(category: string = ""): string[] {
  const cat = category.toLowerCase();
  if (cat.includes("restaurant") || cat.includes("cafe") || cat.includes("diner") || cat.includes("food") || cat.includes("bakery")) {
    return ['["amenity"~"^(restaurant|cafe|fast_food|bakery|pub|bar|bistro)$"]["name"]'];
  }
  if (cat.includes("cater")) {
    return ['["craft"="caterer"]["name"]', '["amenity"~"^(restaurant|cafe)$"]["name"]'];
  }
  if (cat.includes("salon") || cat.includes("spa") || cat.includes("barber") || cat.includes("beauty")) {
    return ['["shop"~"^(hairdresser|beauty|massage|cosmetics)$"]["name"]', '["amenity"="spa"]["name"]'];
  }
  if (cat.includes("car dealer") || cat.includes("auto sales")) {
    return ['["shop"="car"]["name"]'];
  }
  if (cat.includes("mechanic") || cat.includes("auto repair") || cat.includes("garage") || cat.includes("tyre")) {
    return ['["shop"~"^(car_repair|tyres|motorcycle_repair)$"]["name"]', '["craft"="car_repair"]["name"]'];
  }
  if (cat.includes("lawyer") || cat.includes("legal") || cat.includes("attorney") || cat.includes("law")) {
    return ['["office"~"^(lawyer|notary)$"]["name"]'];
  }
  if (cat.includes("accountant") || cat.includes("tax") || cat.includes("audit") || cat.includes("bookkeep")) {
    return ['["office"~"^(accountant|tax_advisor|financial)$"]["name"]'];
  }
  if (cat.includes("real estate") || cat.includes("property")) {
    return ['["office"="estate_agent"]["name"]'];
  }
  if (cat.includes("medical") || cat.includes("clinic") || cat.includes("dental") || cat.includes("dentist") || cat.includes("doctor") || cat.includes("health")) {
    return ['["amenity"~"^(clinic|doctors|dentist|hospital|pharmacy)$"]["name"]', '["healthcare"]["name"]'];
  }
  if (cat.includes("school") || cat.includes("academ") || cat.includes("college") || cat.includes("education") || cat.includes("training")) {
    return ['["amenity"~"^(school|college|university|kindergarten|training)$"]["name"]'];
  }
  if (cat.includes("tour") || cat.includes("travel") || cat.includes("hotel") || cat.includes("lodge") || cat.includes("safari")) {
    return ['["office"="travel_agent"]["name"]', '["tourism"~"^(hotel|guest_house|lodge|resort|hostel|information)$"]["name"]'];
  }
  if (cat.includes("retail") || cat.includes("boutique") || cat.includes("shop") || cat.includes("store")) {
    return ['["shop"~"^(clothes|boutique|electronics|furniture|hardware|supermarket|department_store|jewelry|shoes)$"]["name"]'];
  }
  if (cat.includes("funeral")) {
    return ['["shop"="funeral_directors"]["name"]', '["amenity"="crematorium"]["name"]'];
  }
  if (cat.includes("security")) {
    return ['["office"~"^(security|company)$"]["name"]'];
  }
  if (cat.includes("clean") || cat.includes("janitor") || cat.includes("laundry")) {
    return ['["shop"~"^(laundry|dry_cleaning)$"]["name"]', '["craft"="cleaning"]["name"]'];
  }
  if (cat.includes("graphic") || cat.includes("design") || cat.includes("brand")) {
    return ['["office"~"^(graphic_design|advertising_agency|design|architect)$"]["name"]'];
  }
  if (cat.includes("photo")) {
    return ['["craft"="photographer"]["name"]', '["shop"="photo"]["name"]'];
  }
  if (cat.includes("print") || cat.includes("sign")) {
    return ['["shop"="copyshop"]["name"]', '["craft"~"^(signmaker|printer)$"]["name"]'];
  }
  if (cat.includes("market") || cat.includes("social media")) {
    return ['["office"~"^(advertising_agency|consulting|company)$"]["name"]'];
  }
  if (cat.includes("it ") || cat.includes("tech") || cat.includes("software") || cat.includes("computer") || cat.includes("msp")) {
    return ['["office"~"^(it|telecommunication)$"]["name"]', '["shop"="computer"]["name"]'];
  }
  if (cat.includes("event") || cat.includes("wedding") || cat.includes("planner")) {
    return ['["office"="event_management"]["name"]', '["amenity"="events_venue"]["name"]'];
  }
  if (cat.includes("agricult") || cat.includes("farm")) {
    return ['["shop"~"^(agrarian|farm|garden_centre)$"]["name"]', '["office"="agricultural"]["name"]'];
  }
  if (cat.includes("transport") || cat.includes("logistic") || cat.includes("courier") || cat.includes("freight")) {
    return ['["office"~"^(logistics|transport|courier|moving_company)$"]["name"]'];
  }
  if (cat.includes("construct") || cat.includes("plumb") || cat.includes("electric") || cat.includes("build") || cat.includes("civil")) {
    return [
      '["office"~"^(construction_company|architect|engineer)$"]["name"]',
      '["craft"~"^(builder|plumber|electrician|carpenter|painter|roofer|hvac|welder)$"]["name"]'
    ];
  }
  return ['["office"]["name"]', '["shop"]["name"]'];
}

async function resolveLocationCoordinates(city: string, country: string): Promise<OsmBboxCacheEntry | null> {
  const locationQuery = [city, country].filter(Boolean).join(", ");
  if (!locationQuery) return null;

  const cached = osmGeocodeCache.get(locationQuery.toLowerCase());
  if (cached && Date.now() < cached.expiresAt) return cached;

  const cityOnly = (city || country || "").split(",")[0]?.trim() || locationQuery;

  const nomPromise = safeFetchUrl(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&q=${encodeURIComponent(locationQuery)}`,
    { maxRedirects: 2, timeoutMs: 2800, maxResponseBodyBytes: 128 * 1024, headers: OSM_REQUEST_HEADERS }
  ).then((res) => {
    if (!res.ok || !res.html) return null;
    const parsed = JSON.parse(res.html);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const item = parsed[0];
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const bb = Array.isArray(item.boundingbox) ? item.boundingbox.map(Number) : [lat - 0.08, lat + 0.08, lon - 0.08, lon + 0.08];
    let [south, north, west, east] = bb;
    if (north - south > 0.24) { south = lat - 0.12; north = lat + 0.12; }
    if (east - west > 0.24) { west = lon - 0.12; east = lon + 0.12; }
    return {
      lat,
      lon,
      bbox: [south, west, north, east] as [number, number, number, number],
      countryCode: item.address?.country_code ? String(item.address.country_code).toUpperCase() : undefined,
      displayName: item.display_name || locationQuery,
      expiresAt: Date.now() + OSM_GEOCODE_TTL_MS
    };
  }).catch(() => null);

  const openMeteoPromise = safeFetchUrl(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityOnly)}&count=5&format=json`,
    { maxRedirects: 2, timeoutMs: 2200, maxResponseBodyBytes: 64 * 1024, headers: OSM_REQUEST_HEADERS }
  ).then((res) => {
    if (!res.ok || !res.html) return null;
    const parsed = JSON.parse(res.html);
    const results: any[] = Array.isArray(parsed?.results) ? parsed.results : [];
    if (results.length === 0) return null;
    const countryLower = country.toLowerCase();
    const match = countryLower
      ? results.find((r) => String(r.country || "").toLowerCase().includes(countryLower) || String(r.country_code || "").toLowerCase() === countryLower) || results[0]
      : results[0];
    const lat = Number(match.latitude);
    const lon = Number(match.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return {
      lat,
      lon,
      bbox: [lat - 0.1, lon - 0.1, lat + 0.1, lon + 0.1] as [number, number, number, number],
      countryCode: match.country_code ? String(match.country_code).toUpperCase() : undefined,
      displayName: [match.name, match.admin1, match.country].filter(Boolean).join(", "),
      expiresAt: Date.now() + OSM_GEOCODE_TTL_MS
    };
  }).catch(() => null);

  const [nomGeo, omGeo] = await Promise.all([nomPromise, openMeteoPromise]);
  const resolved = nomGeo || omGeo;
  if (resolved) {
    osmGeocodeCache.set(locationQuery.toLowerCase(), resolved);
  }
  return resolved;
}

/**
 * Queries OpenStreetMap Nominatim POI search (with extratags), Photon Komoot POI search,
 * and Overpass API mirrors in parallel globally across ALL 27 categories and ALL locations,
 * capturing published emails, phones, addresses, and official websites.
 */
export async function fetchGlobalOsmBusinesses(params: {
  category?: string;
  city?: string;
  country?: string;
  keywords?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ leads: any[]; totalMatched: number }> {
  const category = (params.category || "Business").trim();
  const city = (params.city || "").trim();
  const country = (params.country || "").trim();
  const keywords = (params.keywords || "").trim();
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.max(5, Math.min(25, params.pageSize || 12));
  const locationQuery = [city, country].filter(Boolean).join(", ");

  if (!locationQuery) return { leads: [], totalMatched: 0 };

  const cleanKeywords = keywords && !/^https?:\/\//i.test(keywords) ? keywords.trim() : "";
  const cacheKey = `${category.toLowerCase()}|${city.toLowerCase()}|${country.toLowerCase()}|${cleanKeywords.toLowerCase()}`;
  const cachedRes = osmResultsCache.get(cacheKey);
  if (cachedRes && Date.now() < cachedRes.expiresAt) {
    const start = (page - 1) * pageSize;
    return { leads: cachedRes.leads.slice(start, start + pageSize), totalMatched: cachedRes.leads.length };
  }

  try {
    const geo = await resolveLocationCoordinates(city, country);
    const searchTerms = getOsmSearchTermsForCategory(category);
    const primaryTerm = cleanKeywords || searchTerms[0];
    const secondaryTerm = searchTerms[1] || "";

    const formatted: Array<{ lead: any; score: number }> = [];
    const seenByKey = new Map<string, { lead: any; score: number }>();
    const cityLower = city.split(",")[0]?.trim().toLowerCase() || "";
    const countryLower = country.toLowerCase();

    const joinAddressParts = (parts: Array<string | undefined | null>): string => {
      const cleaned: string[] = [];
      const seenPart = new Set<string>();
      for (const raw of parts) {
        const p = (raw || "").trim();
        if (!p) continue;
        const low = p.toLowerCase();
        if (seenPart.has(low)) continue;
        seenPart.add(low);
        cleaned.push(p);
      }
      return cleaned.length > 0 ? cleaned.join(", ") : locationQuery;
    };

    const addressSpecificity = (addr: string): number => {
      const norm = (addr || "").trim();
      if (!norm || norm.toLowerCase() === locationQuery.toLowerCase()) return 0;
      const parts = norm.split(",").map((s) => s.trim()).filter(Boolean);
      return parts.length * 100 + norm.length;
    };

    const pushOsmLead = (candidate: {
      name: string;
      address: string;
      rawEmail?: string;
      rawPhone?: string;
      rawWebsite?: string;
      sourceUrl: string;
      osmRef: string;
      hasSocial?: boolean;
      socialProfiles?: SocialProfiles;
      description?: string;
    }) => {
      const name = (candidate.name || "").trim();
      if (!name || name.length < 3) return;
      // Ignore pure city/neighborhood hits or generic single-word labels
      if (cityLower && name.toLowerCase() === cityLower) return;
      if (/^(clinic|hospital|school|restaurant|cafe|shop|store|office|bank|pharmacy)$/i.test(name)) return;

      const key = normalizeCompanyKey(name) || name.toLowerCase();
      const address = (candidate.address || locationQuery).trim();
      const email = sanitizeAuthenticEmail(candidate.rawEmail || "", name) || null;
      const rawPhone = candidate.rawPhone || "";
      const allPhones = extractAllFormattedPhones(rawPhone, `${address} ${locationQuery}`);
      const primaryPhone =
        allPhones[0] ||
        validateAndFormatPhone(rawPhone, `${address} ${locationQuery}`).formattedPhone ||
        "Unlisted";

      const rawWeb = (candidate.rawWebsite || "").trim();
      const websiteCandidate = /^https?:\/\//i.test(rawWeb)
        ? rawWeb
        : (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(rawWeb) ? `https://${rawWeb}` : null);
      const socialFromWebsite = extractSocialProfilesFromUrls([websiteCandidate]);
      const mergedSocial = mergeSocialProfiles(candidate.socialProfiles, socialFromWebsite);
      const websiteUrl = websiteCandidate && !classifySocialUrl(websiteCandidate) ? websiteCandidate : null;

      const existingEntry = seenByKey.get(key);
      if (existingEntry) {
        const existingLead = existingEntry.lead;
        if (addressSpecificity(address) > addressSpecificity(existingLead.address)) {
          existingLead.address = address;
        }
        if (!existingLead.email && email) existingLead.email = email;
        if ((!existingLead.phone || existingLead.phone === "Unlisted") && primaryPhone !== "Unlisted") {
          existingLead.phone = primaryPhone;
        }
        if (!existingLead.websiteUrl && websiteUrl) {
          existingLead.websiteUrl = websiteUrl;
          existingLead.hasWebsite = true;
        }
        if (hasAnySocialProfile(mergedSocial)) {
          existingLead.socialProfiles = mergeSocialProfiles(existingLead.socialProfiles, mergedSocial);
          existingLead.hasSocial = true;
        }
        let updatedScore = 0;
        if (existingLead.email) updatedScore += 45;
        if (existingLead.phone && existingLead.phone !== "Unlisted") updatedScore += 25;
        if (existingLead.websiteUrl) updatedScore += 15;
        if (existingLead.hasSocial) updatedScore += 5;
        if (addressSpecificity(existingLead.address) > 0) updatedScore += 2;
        existingEntry.score = updatedScore;
        return;
      }

      let contactScore = 0;
      if (email) contactScore += 45;
      if (primaryPhone !== "Unlisted") contactScore += 25;
      if (websiteUrl) contactScore += 15;
      if (hasAnySocialProfile(mergedSocial)) contactScore += 5;
      if (addressSpecificity(address) > 0) contactScore += 2;

      const entry = {
        score: contactScore,
        lead: {
          name,
          category,
          address,
          phone: primaryPhone,
          alternatePhones: allPhones.slice(1),
          email,
          websiteUrl,
          sourceUrl: candidate.sourceUrl,
          directorySource: "OpenStreetMap Global Business Registry",
          sourceId: candidate.osmRef,
          rating: 0,
          reviewsCount: 0,
          hasWebsite: Boolean(websiteUrl),
          hasSocial: Boolean(candidate.hasSocial || hasAnySocialProfile(mergedSocial)),
          socialProfiles: mergedSocial,
          description: candidate.description || `${name} (${category}) in ${address}.`,
          verificationNotes: `Verified OpenStreetMap geographic business record (${candidate.osmRef}).`
        }
      };
      seenByKey.set(key, entry);
      formatted.push(entry);
    };

    // Query A: Nominatim Direct POI Search with extratags=1 (fast, reliable globally with compliant UA)
    const runNominatimPoiQuery = async (term: string) => {
      const viewboxParam = geo
        ? `&viewbox=${geo.bbox[1].toFixed(4)},${geo.bbox[2].toFixed(4)},${geo.bbox[3].toFixed(4)},${geo.bbox[0].toFixed(4)}`
        : "";
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&addressdetails=1&limit=25${viewboxParam}&q=${encodeURIComponent(`${term} ${locationQuery}`)}`;
      const res = await safeFetchUrl(url, {
        maxRedirects: 2,
        timeoutMs: 4500,
        maxResponseBodyBytes: 512 * 1024,
        headers: OSM_REQUEST_HEADERS
      });
      if (!res.ok || !res.html) return [];
      const rows = JSON.parse(res.html);
      return Array.isArray(rows) ? rows : [];
    };

    // Query B: Photon Komoot OSM Search strictly bounded to the resolved city bbox
    const runPhotonPoiQuery = async (term: string) => {
      const bias = geo ? `&lat=${geo.lat.toFixed(4)}&lon=${geo.lon.toFixed(4)}` : "";
      const bboxParam = geo
        ? `&bbox=${(geo.lon - 0.22).toFixed(4)},${(geo.lat - 0.16).toFixed(4)},${(geo.lon + 0.22).toFixed(4)},${(geo.lat + 0.16).toFixed(4)}`
        : "";
      const qStr = geo ? term : `${term} ${locationQuery}`;
      const url = `https://photon.komoot.io/api/?limit=25${bboxParam}${bias}&q=${encodeURIComponent(qStr)}`;
      const res = await safeFetchUrl(url, {
        maxRedirects: 2,
        timeoutMs: 4500,
        maxResponseBodyBytes: 512 * 1024,
        headers: OSM_REQUEST_HEADERS
      });
      if (!res.ok || !res.html) return [];
      const json = JSON.parse(res.html);
      return Array.isArray(json?.features) ? json.features : [];
    };

    // Query C: Overpass Mirror Race with 9s per-mirror timeout (runs in parallel with Gemini/CIC within Vercel 60s window)
    const runOverpassMirrorRace = async () => {
      if (!geo) return [];
      const ovSouth = Math.max(geo.bbox[0], geo.lat - 0.08);
      const ovWest = Math.max(geo.bbox[1], geo.lon - 0.08);
      const ovNorth = Math.min(geo.bbox[2], geo.lat + 0.08);
      const ovEast = Math.min(geo.bbox[3], geo.lon + 0.08);
      const bboxStr = `${ovSouth.toFixed(4)},${ovWest.toFixed(4)},${ovNorth.toFixed(4)},${ovEast.toFixed(4)}`;
      const tagSelectors = getOverpassTagQueriesForCategory(category);
      const unions = tagSelectors
        .slice(0, 2)
        .map((sel) => `  node${sel}(${bboxStr});\n  way${sel}(${bboxStr});`)
        .join("\n");
      const overpassQl = `[out:json][timeout:8];(\n${unions}\n);out center 50;`;
      const mirrors = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
        "https://overpass.private.coffee/api/interpreter",
        "https://lz4.overpass-api.de/api/interpreter",
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
      ];

      const queryMirror = async (base: string, remainingBudgetMs: number): Promise<any[]> => {
        const url = `${base}?data=${encodeURIComponent(overpassQl)}`;
        const startedAt = Date.now();
        const ovRes = await safeFetchUrl(url, {
          maxRedirects: 2,
          timeoutMs: remainingBudgetMs,
          maxResponseBodyBytes: 1024 * 1024,
          headers: OSM_REQUEST_HEADERS
        });
        if (!ovRes.ok || !ovRes.html) throw new Error(`Overpass ${ovRes.status}`);
        try {
          const parsed = JSON.parse(ovRes.html);
          if (!Array.isArray(parsed?.elements)) throw new Error("Overpass invalid payload");
          return parsed.elements as any[];
        } catch (err) {
          // Retry once quickly if a load-balanced mirror returned a fast XML/HTML worker error
          const elapsed = Date.now() - startedAt;
          if (elapsed < 2000 && remainingBudgetMs - elapsed > 2500) {
            await new Promise((r) => setTimeout(r, 150));
            const retryRes = await safeFetchUrl(url, {
              maxRedirects: 2,
              timeoutMs: Math.max(2000, remainingBudgetMs - elapsed - 200),
              maxResponseBodyBytes: 1024 * 1024,
              headers: OSM_REQUEST_HEADERS
            });
            if (retryRes.ok && retryRes.html) {
              const retryParsed = JSON.parse(retryRes.html);
              if (Array.isArray(retryParsed?.elements)) return retryParsed.elements as any[];
            }
          }
          throw err;
        }
      };

      try {
        return await Promise.any(mirrors.map((base) => queryMirror(base, 9000)));
      } catch {
        return [];
      }
    };

    const [nomPrimary, nomSecondary, photonPrimaryHits, photonSecondaryHits, overpassElements] = await Promise.all([
      runNominatimPoiQuery(primaryTerm).catch(() => []),
      secondaryTerm && !cleanKeywords ? runNominatimPoiQuery(secondaryTerm).catch(() => []) : Promise.resolve([]),
      runPhotonPoiQuery(primaryTerm).catch(() => []),
      secondaryTerm && !cleanKeywords ? runPhotonPoiQuery(secondaryTerm).catch(() => []) : Promise.resolve([]),
      runOverpassMirrorRace().catch(() => [])
    ]);
    const photonHits = [...photonPrimaryHits, ...photonSecondaryHits];

    // Batch-resolve street/suburb/town addresses & extratags via Nominatim /lookup for Overpass/Photon elements lacking addr tags
    const nominatimLookupMap = new Map<string, any>();
    const lookupIdsToFetch: string[] = [];
    const seenLookupIds = new Set<string>();
    const enqueueLookupId = (osmTypeRaw: string, osmIdRaw: unknown) => {
      if (!osmIdRaw) return;
      const prefix = osmTypeRaw === "way" || osmTypeRaw === "W" ? "W" : osmTypeRaw === "relation" || osmTypeRaw === "R" ? "R" : "N";
      const token = `${prefix}${String(osmIdRaw).trim()}`;
      if (/^[NWR]\d+$/.test(token) && !seenLookupIds.has(token)) {
        seenLookupIds.add(token);
        lookupIdsToFetch.push(token);
      }
    };

    for (const el of overpassElements) {
      const tags = el?.tags || {};
      if (!(tags.name || "").trim()) continue;
      const hasStreet = Boolean(tags["addr:full"] || tags["addr:street"] || tags["contact:street"] || tags["addr:place"] || tags["addr:suburb"] || tags["addr:neighbourhood"]);
      if (!hasStreet) {
        enqueueLookupId(el.type || "node", el.id);
      }
    }
    for (const feat of photonHits) {
      const props = feat?.properties || {};
      if (!(props.name || "").trim()) continue;
      if (!props.street && !props.district && !props.locality) {
        enqueueLookupId(props.osm_type || "N", props.osm_id);
      }
    }

    if (lookupIdsToFetch.length > 0) {
      try {
        const batchIds = lookupIdsToFetch.slice(0, 50).join(",");
        const lookupRes = await safeFetchUrl(
          `https://nominatim.openstreetmap.org/lookup?format=jsonv2&addressdetails=1&extratags=1&osm_ids=${batchIds}`,
          { maxRedirects: 2, timeoutMs: 3200, maxResponseBodyBytes: 512 * 1024, headers: OSM_REQUEST_HEADERS }
        );
        if (lookupRes.ok && lookupRes.html) {
          const rows = JSON.parse(lookupRes.html);
          if (Array.isArray(rows)) {
            for (const row of rows) {
              if (row?.osm_type && row?.osm_id) {
                nominatimLookupMap.set(`${row.osm_type}_${row.osm_id}`, row);
              }
            }
          }
        }
      } catch {
        // Non-fatal: falls back to element tags and city/country
      }
    }

    // 1. Ingest Overpass elements (richest contact tags + batch-resolved street addresses)
    for (const el of overpassElements) {
      const elType = el?.type || "node";
      const tags = el?.tags || {};
      const name = (tags.name || "").trim();
      if (!name) continue;

      const lookupRow = nominatimLookupMap.get(`${elType}_${el.id}`);
      const addrObj = lookupRow?.address || {};
      const extraTags = lookupRow?.extratags || {};
      const mergedTags = { ...extraTags, ...tags };

      const streetLine = [
        mergedTags["addr:housenumber"] || addrObj.house_number,
        mergedTags["addr:street"] || mergedTags["contact:street"] || addrObj.road || addrObj.pedestrian || addrObj.footway
      ].filter(Boolean).join(" ");

      const address = mergedTags["addr:full"]
        ? String(mergedTags["addr:full"]).trim()
        : joinAddressParts([
            streetLine,
            mergedTags["addr:suburb"] || mergedTags["addr:neighbourhood"] || mergedTags["addr:place"] || addrObj.suburb || addrObj.neighbourhood || addrObj.quarter || addrObj.hamlet || addrObj.retail || addrObj.commercial,
            mergedTags["addr:city"] || mergedTags["addr:town"] || mergedTags["addr:village"] || mergedTags["contact:city"] || addrObj.city || addrObj.town || addrObj.village || city,
            mergedTags["addr:country"] || addrObj.country || country
          ]);

      if (cleanKeywords) {
        const hay = `${name} ${address} ${mergedTags.cuisine || ""} ${mergedTags.description || ""} ${mergedTags.shop || ""} ${mergedTags.office || ""} ${mergedTags.amenity || ""}`.toLowerCase();
        if (!hay.includes(cleanKeywords.toLowerCase())) continue;
      }
      const osmSocial = extractSocialProfilesFromOsmTags(mergedTags);
      pushOsmLead({
        name,
        address,
        rawEmail: mergedTags.email || mergedTags["contact:email"] || "",
        rawPhone: mergedTags.phone || mergedTags["contact:phone"] || mergedTags["contact:mobile"] || mergedTags.mobile || "",
        rawWebsite: mergedTags.website || mergedTags["contact:website"] || mergedTags.url || "",
        sourceUrl: `https://www.openstreetmap.org/${elType}/${el.id}`,
        osmRef: `osm_${elType}_${el.id}`,
        hasSocial: hasAnySocialProfile(osmSocial),
        socialProfiles: osmSocial,
        description: mergedTags.description
      });
    }

    // 2. Ingest Nominatim POI search results (with extratags)
    for (const item of [...nomPrimary, ...nomSecondary]) {
      const name = (item?.name || "").trim();
      if (!name) continue;
      const addrObj = item?.address || {};
      const itemLat = parseFloat(item?.lat);
      const itemLon = parseFloat(item?.lon);
      if (geo && Number.isFinite(itemLat) && Number.isFinite(itemLon)) {
        if (Math.abs(itemLat - geo.lat) > 0.55 || Math.abs(itemLon - geo.lon) > 0.55) continue;
      }
      const tags = item?.extratags || {};
      const osmSocial = extractSocialProfilesFromOsmTags(tags);
      const address = joinAddressParts([
        [addrObj.house_number, addrObj.road || addrObj.pedestrian].filter(Boolean).join(" "),
        addrObj.suburb || addrObj.neighbourhood || addrObj.quarter,
        addrObj.city || addrObj.town || addrObj.village || city,
        addrObj.country || country
      ]);
      pushOsmLead({
        name,
        address,
        rawEmail: tags.email || tags["contact:email"] || "",
        rawPhone: tags.phone || tags["contact:phone"] || tags["contact:mobile"] || tags.mobile || "",
        rawWebsite: tags.website || tags["contact:website"] || tags.url || "",
        sourceUrl: `https://www.openstreetmap.org/${item.osm_type || "node"}/${item.osm_id || item.place_id}`,
        osmRef: `osm_${item.osm_type || "node"}_${item.osm_id || item.place_id}`,
        hasSocial: hasAnySocialProfile(osmSocial),
        socialProfiles: osmSocial,
        description: `${name} (${item.type || category}) located at ${address}.`
      });
    }

    // 3. Ingest Photon Komoot POI results (fast worldwide commercial POIs)
    const ALLOWED_COMMERCIAL_KEYS = new Set(["amenity", "shop", "office", "craft", "tourism", "healthcare", "leisure"]);
    for (const feat of photonHits) {
      const props = feat?.properties || {};
      const name = (props.name || "").trim();
      if (!name) continue;
      if (props.osm_key && !ALLOWED_COMMERCIAL_KEYS.has(String(props.osm_key).toLowerCase())) continue;

      const coords = feat?.geometry?.coordinates; // [lon, lat]
      if (geo && Array.isArray(coords) && coords.length === 2) {
        const [pLon, pLat] = coords;
        if (Math.abs(pLat - geo.lat) > 0.45 || Math.abs(pLon - geo.lon) > 0.45) continue;
      } else if (countryLower && props.country && !String(props.country).toLowerCase().includes(countryLower)) {
        continue;
      }

      const osmTypeWord = props.osm_type === "W" ? "way" : props.osm_type === "R" ? "relation" : "node";
      const lookupRow = props.osm_id ? nominatimLookupMap.get(`${osmTypeWord}_${props.osm_id}`) : null;
      const addrObj = lookupRow?.address || {};
      const extraTags = lookupRow?.extratags || {};
      const osmSocial = extractSocialProfilesFromOsmTags(extraTags);

      const address = joinAddressParts([
        [props.housenumber || addrObj.house_number, props.street || addrObj.road || addrObj.pedestrian].filter(Boolean).join(" "),
        props.district || props.locality || addrObj.suburb || addrObj.neighbourhood,
        props.city || props.county || addrObj.city || addrObj.town || addrObj.village || city,
        props.country || addrObj.country || country
      ]);

      pushOsmLead({
        name,
        address,
        rawEmail: extraTags.email || extraTags["contact:email"] || "",
        rawPhone: extraTags.phone || extraTags["contact:phone"] || extraTags["contact:mobile"] || extraTags.mobile || "",
        rawWebsite: extraTags.website || extraTags["contact:website"] || extraTags.url || "",
        sourceUrl: `https://www.openstreetmap.org/${osmTypeWord}/${props.osm_id || ""}`,
        osmRef: `osm_${osmTypeWord}_${props.osm_id || normalizeCompanyKey(name)}`,
        hasSocial: hasAnySocialProfile(osmSocial),
        socialProfiles: osmSocial,
        description: `${name} (${props.osm_value || category}) located in ${address}.`
      });
    }

    formatted.sort((a, b) => b.score - a.score || a.lead.name.localeCompare(b.lead.name));
    const orderedLeads = formatted.map((x) => x.lead);

    osmResultsCache.set(cacheKey, {
      leads: orderedLeads,
      expiresAt: Date.now() + OSM_RESULTS_TTL_MS
    });

    const start = (page - 1) * pageSize;
    return {
      leads: orderedLeads.slice(start, start + pageSize),
      totalMatched: orderedLeads.length
    };
  } catch (err: any) {
    console.log("[OSM Global Registry] Non-fatal lookup notice:", err?.message || err);
    return { leads: [], totalMatched: 0 };
  }
}

/**
 * Generates tailored industry + location research guidance for secondary Gemini contact lookup
 * across ALL categories and ALL global locations.
 */
export function getCategoryDirectoryHints(category: string = "", locationStr: string = ""): string {
  const cat = category.toLowerCase();
  const loc = locationStr.toLowerCase();
  const isEswatini = isEswatiniQuery(loc, loc, cat);

  if (cat.includes("construct") || cat.includes("plumb") || cat.includes("electric") || cat.includes("build") || cat.includes("civil")) {
    return isEswatini
      ? "Official trade registries (CIC Eswatini cic.co.sz), tender notices, Yellow Pages Eswatini, company Contact Us pages, and Facebook business profiles."
      : `Official contractor/trade licensing boards in ${locationStr || "the region"}, CIDB/NHBRC/state licensing directories, Yellow Pages, Checkatrade/Houzz, and company Contact Us pages.`;
  }
  if (cat.includes("lawyer") || cat.includes("legal") || cat.includes("attorney")) {
    return `Law Society / national or state Bar Association member directories in ${locationStr}, firm 'People' and 'Contact Us' pages, Martindale/Chambers, and LinkedIn company pages.`;
  }
  if (cat.includes("medical") || cat.includes("clinic") || cat.includes("dental") || cat.includes("doctor")) {
    return `Medical/dental practitioner registers, clinic 'Appointments & Contact' pages, Healthgrades/Doctolib/Practo/WhatClinic listings, and reception contact pages in ${locationStr}.`;
  }
  if (cat.includes("restaurant") || cat.includes("cafe") || cat.includes("cater") || cat.includes("bakery")) {
    return `Official restaurant/catering websites, reservation/order pages, Facebook/Instagram business profiles, TripAdvisor, OpenTable, and local dining guides in ${locationStr}.`;
  }
  if (cat.includes("salon") || cat.includes("spa") || cat.includes("barber")) {
    return `Salon booking platforms (Fresha, Booksy, Vagaro), Instagram business bios, Facebook pages, and official booking/contact pages in ${locationStr}.`;
  }
  if (cat.includes("real estate") || cat.includes("property")) {
    return `Real estate agency branch pages, Property24/Rightmove/Zillow/Realtor agent profiles, and property board directories in ${locationStr}.`;
  }
  if (cat.includes("tour") || cat.includes("travel") || cat.includes("hotel")) {
    return `National tourism board directories, TripAdvisor, SafariBookings/TourRadar, and direct reservation/booking email pages in ${locationStr}.`;
  }
  if (cat.includes("school") || cat.includes("academ") || cat.includes("education")) {
    return `Ministry/Department of Education school directories, admissions/contact pages, and official institution websites in ${locationStr}.`;
  }
  if (cat.includes("car") || cat.includes("mechanic") || cat.includes("auto")) {
    return `Auto dealer/workshop websites, AutoTrader/Cars directories, Yellow Pages, and customer service contact pages in ${locationStr}.`;
  }
  if (cat.includes("accountant") || cat.includes("it ") || cat.includes("market") || cat.includes("graphic") || cat.includes("photo") || cat.includes("print") || cat.includes("sign") || cat.includes("event") || cat.includes("brand") || cat.includes("social")) {
    return `Official agency/studio 'Contact' or 'Impressum' pages, LinkedIn company pages, Clutch/Sortlist/Behance profiles, and Chamber of Commerce listings in ${locationStr}.`;
  }
  return `Official company 'Contact Us' / 'Impressum' pages, local Chambers of Commerce, national business registries, Yellow Pages, and verified Facebook/LinkedIn business pages in ${locationStr || "their country"}.`;
}

function getSignificantNameTokens(name: string = ""): string[] {
  const stop = new Set([
    "pty", "ltd", "limited", "inc", "llc", "corp", "company", "group", "services",
    "service", "solutions", "enterprises", "projects", "and", "the", "for"
  ]);
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
}

function urlMatchesBusiness(url: string, bizName: string): boolean {
  const lowerUrl = url.toLowerCase();
  const cleanKey = normalizeCompanyKey(bizName);
  if (cleanKey.length >= 4 && lowerUrl.includes(cleanKey.slice(0, 8))) return true;
  const tokens = getSignificantNameTokens(bizName);
  if (tokens.length >= 2) {
    const matched = tokens.filter((t) => lowerUrl.includes(t));
    return matched.length >= 2;
  }
  return tokens.length === 1 && tokens[0].length >= 6 && lowerUrl.includes(tokens[0]);
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      await worker(item);
    }
  });
  await Promise.allSettled(workers);
}

function parseJsonObjectArray(text: string): any[] {
  if (!text) return [];
  const cleaned = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const first = cleaned.indexOf("[");
  const last = cleaned.lastIndexOf("]");
  if (first !== -1 && last > first) {
    try {
      const parsed = JSON.parse(cleaned.slice(first, last + 1).replace(/,\s*([}\]])/g, "$1"));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fall through
    }
  }
  return [];
}

export function computeDeepLookupStageBudgets(
  totalBudgetMs: number,
  aiAvailable: boolean
): { preAiWindowMs: number; aiReserveMs: number } {
  const safeTotal = Math.max(3000, totalBudgetMs);
  if (!aiAvailable) {
    return { preAiWindowMs: safeTotal, aiReserveMs: 0 };
  }
  const aiReserveMs = Math.min(18000, Math.max(8000, Math.floor(safeTotal * 0.52)));
  const preAiWindowMs = Math.max(2500, safeTotal - aiReserveMs);
  return { preAiWindowMs, aiReserveMs };
}

/**
 * Conducts a deep, multi-stage contact lookup across ALL categories and global locations:
 * 1) Live registry cross-reference (CIC Eswatini where applicable) + OSM entity extratag lookup
 * 2) Direct SSRF-safe scraping of homepage + dynamically discovered Contact/Impressum/About/Legal links & JSON-LD extraction
 * 3) Parallel industry- and location-aware Gemini Google Search contact investigation + grounded URL scrape follow-up
 */
export async function deepLookupContactsForBusinesses(
  businesses: any[],
  options: {
    city?: string;
    country?: string;
    category?: string;
    groundingUrls?: string[];
    maxWebScrapes?: number;
    maxAiLookups?: number;
    timeoutBudgetMs?: number;
  } = {}
): Promise<{
  businesses: any[];
  emailsDiscovered: number;
  phonesDiscovered: number;
  websitesDiscovered: number;
  socialProfilesDiscovered: number;
}> {
  if (!Array.isArray(businesses) || businesses.length === 0) {
    return {
      businesses: [],
      emailsDiscovered: 0,
      phonesDiscovered: 0,
      websitesDiscovered: 0,
      socialProfilesDiscovered: 0
    };
  }

  const startTime = Date.now();
  const budgetMs = options.timeoutBudgetMs ?? (process.env.VERCEL ? 20000 : 32000);
  const aiAvailable = isApiKeyConfigured() && !isGeminiQuotaCoolingDown();
  const stageBudgets = computeDeepLookupStageBudgets(budgetMs, aiAvailable);
  const preAiDeadline = startTime + stageBudgets.preAiWindowMs;
  const locationStr = [options.city, options.country].filter(Boolean).join(", ") || "Local Area";
  const maxWebScrapes = options.maxWebScrapes ?? 16;
  const maxAiLookups = options.maxAiLookups ?? 12;

  const working = businesses.map((b) => ({
    ...b,
    evidenceList: Array.isArray(b.evidenceList) ? [...b.evidenceList] : []
  }));

  let emailsDiscovered = 0;
  let phonesDiscovered = 0;
  let websitesDiscovered = 0;
  let socialProfilesDiscovered = 0;

  const applyDiscoveredContact = (
    biz: any,
    found: {
      email?: string | null;
      phone?: string | null;
      websiteUrl?: string | null;
      socialProfiles?: SocialProfiles | null;
      socialUrls?: string[];
      sourceUrl?: string | null;
      methodNote: string;
    }
  ) => {
    const bizLocation = `${biz.address || ""} ${locationStr}`.trim();
    let changed = false;

    if ((!biz.email || !String(biz.email).includes("@")) && found.email) {
      const clean = sanitizeAuthenticEmail(found.email, biz.name);
      if (clean) {
        biz.email = clean;
        if (biz.presence) {
          biz.presence = { ...biz.presence, hasEmail: true };
        }
        emailsDiscovered++;
        changed = true;
      }
    }

    if ((!biz.phone || biz.phone === "Unlisted") && found.phone) {
      const phoneVal = validateAndFormatPhone(found.phone, bizLocation);
      if (phoneVal.isValid && phoneVal.formattedPhone !== "Unlisted") {
        biz.phone = phoneVal.formattedPhone;
        phonesDiscovered++;
        changed = true;
      }
    }

    if ((!biz.websiteUrl || biz.websiteUrl === "null") && found.websiteUrl && /^https?:\/\//i.test(found.websiteUrl)) {
      if (!classifySocialUrl(found.websiteUrl)) {
        biz.websiteUrl = found.websiteUrl.trim();
        if (biz.presence && !biz.presence.websiteUrl) {
          biz.presence = { ...biz.presence, websiteUrl: biz.websiteUrl };
        }
        websitesDiscovered++;
        changed = true;
      }
    }

    const fromUrls = found.socialUrls ? extractSocialProfilesFromUrls(found.socialUrls) : undefined;
    const fromSource = extractSocialProfilesFromUrls([found.websiteUrl, found.sourceUrl]);
    const incomingSocial = mergeSocialProfiles(mergeSocialProfiles(found.socialProfiles, fromUrls), fromSource);
    if (incomingSocial && hasAnySocialProfile(incomingSocial)) {
      const prevSocial = getSocialProfilesForBusiness(biz);
      const nextSocial = mergeSocialProfiles(prevSocial, incomingSocial) || {};
      let addedSocial = 0;
      for (const k of ["facebook", "twitter", "tiktok", "instagram", "linkedin", "youtube"] as const) {
        if (!prevSocial[k] && nextSocial[k]) {
          addedSocial++;
        }
      }
      if (addedSocial > 0) {
        socialProfilesDiscovered += addedSocial;
        changed = true;
      }
      biz.socialProfiles = nextSocial;
      biz.hasSocial = true;
      biz.presence = {
        ...(biz.presence || {}),
        socialProfiles: nextSocial,
        ...(nextSocial.facebook ? { facebookStatus: "active" } : {}),
        ...(nextSocial.instagram ? { instagramStatus: "active" } : {}),
        ...(biz.presence?.deficits ? { deficits: { ...biz.presence.deficits, noSocialMedia: false } } : {})
      };
    }

    const currentSocial = getSocialProfilesForBusiness(biz);
    const activeSource = found.sourceUrl || found.websiteUrl || biz.sourceUrl;
    if (changed && activeSource) {
      if (!biz.sourceUrl) biz.sourceUrl = activeSource;
      const alreadyCited = biz.evidenceList.some(
        (e: any) => (e.url || e.sourceUrl) === activeSource && (e.supports || []).includes("email")
      );
      if (!alreadyCited) {
        biz.evidenceList.push({
          id: `ev_deep_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          sourceType: activeSource.includes("cic.co.sz")
            ? "BUSINESS_DIRECTORY"
            : classifySocialUrl(activeSource)
            ? "SOCIAL_PROFILE"
            : "BUSINESS_WEBSITE",
          url: activeSource,
          sourceUrl: activeSource,
          title: `${biz.name} - ${found.methodNote}`,
          retrievedAt: new Date().toISOString(),
          supports: [
            ...(biz.email ? ["email"] : []),
            ...(biz.phone && biz.phone !== "Unlisted" ? ["phone"] : []),
            ...(biz.websiteUrl ? ["website"] : []),
            ...(hasAnySocialProfile(currentSocial) ? ["socialLinks"] : [])
          ],
          associationMethod: "ENTITY_MATCH",
          confidence: 0.85
        });
      }
    }
  };

  // STEP 1: Cross-reference live CIC Eswatini register when applicable
  const shouldCrossRefCic =
    isEswatiniQuery(options.city, options.country, options.category) ||
    working.some((b) => isEswatiniQuery(b.address, options.country, b.category));

  if (shouldCrossRefCic) {
    try {
      const cicRecords = await getCicDirectoryRecords();
      if (cicRecords.length > 0) {
        const cicByKey = new Map<string, CicContractorRaw>();
        for (const rec of cicRecords) {
          const key = normalizeCompanyKey(rec.register_company || rec.trading_name || "");
          if (key.length >= 4 && !cicByKey.has(key)) {
            cicByKey.set(key, rec);
          }
        }
        for (const biz of working) {
          if (biz.email && biz.phone && biz.phone !== "Unlisted") continue;
          const key = normalizeCompanyKey(biz.name || "");
          if (key.length < 4) continue;
          let matched = cicByKey.get(key);
          if (!matched) {
            for (const [cicKey, rec] of cicByKey.entries()) {
              if (cicKey.length >= 6 && (cicKey.includes(key) || key.includes(cicKey))) {
                matched = rec;
                break;
              }
            }
          }
          if (matched) {
            const formatted = formatCicRecordAsRawBusiness(matched, biz.category || options.category, locationStr);
            applyDiscoveredContact(biz, {
              email: formatted.email,
              phone: formatted.phone,
              sourceUrl: CIC_DIRECTORY_PAGE_URL,
              methodNote: "CIC Eswatini Contractors Directory"
            });
          }
        }
      }
    } catch {
      // Non-fatal CIC cross-reference failure
    }
  }

  // STEP 1B: Fast Nominatim Entity Lookup for leads missing websiteUrl, email/phone, or social pages
  const osmEntityTargets = working
    .filter((b) => {
      const missingContact = !b.email || !b.phone || b.phone === "Unlisted";
      const missingWeb = !b.websiteUrl || b.websiteUrl === "null";
      const missingSocial = !hasAnySocialProfile(getSocialProfilesForBusiness(b));
      return (missingWeb && missingContact) || (missingWeb && missingSocial);
    })
    .sort((a, b) => {
      const aMissing = (!a.email || !a.phone || a.phone === "Unlisted") ? 0 : 1;
      const bMissing = (!b.email || !b.phone || b.phone === "Unlisted") ? 0 : 1;
      return aMissing - bMissing;
    })
    .slice(0, process.env.VERCEL ? 5 : 8);

  if (osmEntityTargets.length > 0 && Date.now() < preAiDeadline - 1200) {
    await runWithConcurrency(osmEntityTargets, 2, async (biz) => {
      if (Date.now() > preAiDeadline - 800) return;
      const locHint = (biz.address || locationStr || "").split(",").slice(-2).join(",").trim();
      const q = `${biz.name} ${locHint}`.trim();
      try {
        const nomRes = await safeFetchUrl(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&limit=2&q=${encodeURIComponent(q)}`,
          { maxRedirects: 2, timeoutMs: 2200, maxResponseBodyBytes: 128 * 1024, headers: OSM_REQUEST_HEADERS }
        );
        if (!nomRes.ok || !nomRes.html) return;
        const hits = JSON.parse(nomRes.html);
        if (!Array.isArray(hits) || hits.length === 0) return;
        const bizKey = normalizeCompanyKey(biz.name || "");
        const bestHit = hits.find((h: any) => {
          const hKey = normalizeCompanyKey(h?.name || "");
          return bizKey.length >= 4 && hKey && (hKey.includes(bizKey) || bizKey.includes(hKey));
        }) || hits[0];
        const tags = bestHit?.extratags || {};
        const hitWeb = tags.website || tags["contact:website"] || tags.url;
        const hitEmail = tags.email || tags["contact:email"];
        const hitPhone = tags.phone || tags["contact:phone"] || tags["contact:mobile"] || tags.mobile;
        const hitSocial = extractSocialProfilesFromOsmTags(tags);
        if (hitWeb || hitEmail || hitPhone || hasAnySocialProfile(hitSocial)) {
          applyDiscoveredContact(biz, {
            email: hitEmail || null,
            phone: hitPhone || null,
            websiteUrl: hitWeb && /^https?:\/\//i.test(hitWeb) ? hitWeb : null,
            socialProfiles: hitSocial,
            sourceUrl: `https://www.openstreetmap.org/${bestHit.osm_type || "node"}/${bestHit.osm_id || bestHit.place_id}`,
            methodNote: "OpenStreetMap Entity Contact & Social Lookup"
          });
        }
      } catch {
        // Non-fatal entity lookup
      }
    });
  }

  const isNonScrapeableRegistryUrl = (url?: string | null) => {
    if (!url || typeof url !== "string") return true;
    const lower = url.toLowerCase();
    return lower.includes("cic.co.sz/contractors") || lower.includes("openstreetmap.org/");
  };

  // STEP 2: Direct SSRF-safe scraping of homepage + dynamically discovered navigation contact links + sourceUrl + matching groundingUrls
  const scrapeTargets = working
    .filter((b) => {
      const needsContact = !b.email || !String(b.email).includes("@") || !b.phone || b.phone === "Unlisted";
      const needsSocial = !hasAnySocialProfile(getSocialProfilesForBusiness(b));
      const hasScrapeableSource = Boolean(
        (b.websiteUrl && b.websiteUrl !== "null") ||
        (b.sourceUrl && !isNonScrapeableRegistryUrl(b.sourceUrl)) ||
        (options.groundingUrls && options.groundingUrls.some((g) => urlMatchesBusiness(g, b.name || "")))
      );
      return (needsContact || needsSocial) && hasScrapeableSource;
    })
    .sort((a, b) => {
      const aNeedsContact = (!a.email || !String(a.email).includes("@") || !a.phone || a.phone === "Unlisted") ? 0 : 1;
      const bNeedsContact = (!b.email || !String(b.email).includes("@") || !b.phone || b.phone === "Unlisted") ? 0 : 1;
      return aNeedsContact - bNeedsContact;
    })
    .slice(0, maxWebScrapes);

  const scrapeConcurrency = process.env.VERCEL ? 6 : 4;
  const scrapeTimeoutMs = process.env.VERCEL ? 2500 : 4500;
  const maxPagesPerTarget = process.env.VERCEL ? 3 : 5;

  if (scrapeTargets.length > 0 && Date.now() < preAiDeadline - 500) {
    await runWithConcurrency(scrapeTargets, scrapeConcurrency, async (biz) => {
      if (Date.now() > preAiDeadline - 350) return;

      const bizLocation = `${biz.address || ""} ${locationStr}`.trim();
      const rawWeb = biz.websiteUrl && biz.websiteUrl !== "null" ? biz.websiteUrl.trim() : "";
      const visited = new Set<string>();
      const queue: string[] = [];

      const enqueue = (u?: string | null) => {
        if (!u || !/^https?:\/\//i.test(u)) return;
        const norm = u.replace(/\/$/, "");
        if (!visited.has(norm) && !queue.some((q) => q.replace(/\/$/, "") === norm)) {
          queue.push(u);
        }
      };

      if (rawWeb) enqueue(rawWeb);
      if (
        biz.sourceUrl &&
        !biz.sourceUrl.toLowerCase().includes("cic.co.sz/contractors") &&
        !biz.sourceUrl.toLowerCase().includes("openstreetmap.org/")
      ) {
        enqueue(biz.sourceUrl);
      }
      if (options.groundingUrls && options.groundingUrls.length > 0) {
        for (const gUrl of options.groundingUrls) {
          if (urlMatchesBusiness(gUrl, biz.name || "")) enqueue(gUrl);
        }
      }

      if (rawWeb) {
        try {
          const origin = new URL(rawWeb).origin;
          enqueue(`${origin}/contact`);
          enqueue(`${origin}/contact-us`);
          enqueue(`${origin}/impressum`);
          enqueue(`${origin}/about`);
        } catch {
          // ignore
        }
      }

      let fetchedCount = 0;
      while (queue.length > 0 && fetchedCount < maxPagesPerTarget) {
        const hasEmailNow = Boolean(biz.email && String(biz.email).includes("@"));
        const hasPhoneNow = Boolean(biz.phone && biz.phone !== "Unlisted");
        const hasSocialNow = hasAnySocialProfile(getSocialProfilesForBusiness(biz));
        if (hasEmailNow && hasPhoneNow && (hasSocialNow || fetchedCount >= 1)) break;
        if (Date.now() > preAiDeadline - 350) break;

        const targetUrl = queue.shift()!;
        visited.add(targetUrl.replace(/\/$/, ""));
        if (targetUrl.toLowerCase().includes("cic.co.sz/contractors")) continue;

        fetchedCount++;
        const pageRes = await safeFetchUrl(targetUrl, {
          maxRedirects: 2,
          timeoutMs: scrapeTimeoutMs,
          maxResponseBodyBytes: 1500000
        });
        if (!pageRes.ok || !pageRes.html) continue;

        // Discover real contact/impressum/legal/about links directly from homepage HTML
        if (fetchedCount === 1 || targetUrl.replace(/\/$/, "") === rawWeb.replace(/\/$/, "")) {
          const navContactLinks = discoverContactLinksFromHtml(pageRes.html, pageRes.finalUrl);
          // Prioritize newly discovered real nav links ahead of static fallbacks
          for (let i = navContactLinks.length - 1; i >= 0; i--) {
            const navUrl = navContactLinks[i];
            const normNav = navUrl.replace(/\/$/, "");
            if (!visited.has(normNav) && !queue.some((q) => q.replace(/\/$/, "") === normNav)) {
              queue.unshift(navUrl);
            }
          }
        }

        const contacts = extractContactsFromHtml(pageRes.html, pageRes.finalUrl, biz.name, bizLocation);
        if (contacts.emails.length > 0 || contacts.phones.length > 0 || hasAnySocialProfile(contacts.socialProfiles)) {
          applyDiscoveredContact(biz, {
            email: contacts.emails[0],
            phone: contacts.phones[0],
            websiteUrl: rawWeb || contacts.websiteUrls[0] || null,
            socialProfiles: contacts.socialProfiles,
            socialUrls: contacts.socialUrls,
            sourceUrl: pageRes.finalUrl,
            methodNote: "Live Website / Directory Page Contact & Social Extraction"
          });
        }
      }
    });
  }

  // STEP 3: Targeted Secondary Gemini Google Search Contact & Social Lookup for leads missing email, phone, or social pages
  const needsAiContactLookup = working
    .filter((b) => {
      const missingContact = !b.email || !String(b.email).includes("@") || !b.phone || b.phone === "Unlisted";
      const s = getSocialProfilesForBusiness(b);
      const missingPrimarySocial = !s.facebook || !s.twitter || !s.tiktok;
      return missingContact || missingPrimarySocial;
    })
    .sort((a, b) => {
      const aMissingContact = (!a.email || !String(a.email).includes("@") || !a.phone || a.phone === "Unlisted") ? 0 : 1;
      const bMissingContact = (!b.email || !String(b.email).includes("@") || !b.phone || b.phone === "Unlisted") ? 0 : 1;
      return aMissingContact - bMissingContact;
    })
    .slice(0, maxAiLookups);

  if (
    needsAiContactLookup.length > 0 &&
    isApiKeyConfigured() &&
    !isGeminiQuotaCoolingDown() &&
    Date.now() - startTime < budgetMs - 3000
  ) {
    const chunkSize = 6;
    const chunks: any[][] = [];
    for (let i = 0; i < needsAiContactLookup.length; i += chunkSize) {
      chunks.push(needsAiContactLookup.slice(i, i + chunkSize));
    }

    const aiGroundingPool: string[] = [];

    await runWithConcurrency(chunks, 2, async (batch) => {
      if (Date.now() - startTime > budgetMs - 2500 || isGeminiQuotaCoolingDown()) return;
      try {
        const remainingMs = Math.max(3000, budgetMs - (Date.now() - startTime));
        const batchLoc = [options.city, options.country].filter(Boolean).join(", ") || batch[0]?.address || "Global";
        const batchCat = options.category || batch[0]?.category || "Business";
        const hints = getCategoryDirectoryHints(batchCat, batchLoc);

        const lookupList = batch
          .map((b, idx) => `${idx + 1}. "${b.name}" (${b.address || batchLoc})${b.websiteUrl ? ` [Website: ${b.websiteUrl}]` : ""}`)
          .join("\n");

        const contactPrompt = `You are a thorough global B2B contact & social presence research specialist.
Conduct a deep Google Search investigation across ${hints} as well as Facebook, X (Twitter), TikTok, Instagram, and LinkedIn to find the REAL, VERIFIED public email address, direct phone/mobile number, official website URL, and official social media profile URLs for each business below:

${contactPromptHeaderLocation(batchLoc, batchCat)}

Businesses to investigate:
${lookupList}

STRICT AUTHENTICITY RULES:
- Return ONLY genuinely published public email addresses, real phone numbers, and real official social profile URLs found in search results/citations.
- NEVER guess, synthesize, or fabricate an email address or social media handle (e.g. never invent x.com/companyname or tiktok.com/@companyname if not genuinely found). Set missing fields to null.
- Format phone numbers in full international E.164 format (+CountryCode ...) appropriate for ${batchLoc}, or null if no real number is found.

Return ONLY a JSON array enclosed in \`\`\`json and \`\`\`:
[
  {
    "name": "Exact business name from the list above",
    "email": "verified.public@email.com or null",
    "phone": "+country code phone or null",
    "websiteUrl": "https://... or null",
    "facebookUrl": "https://www.facebook.com/... or null",
    "twitterUrl": "https://x.com/... or https://twitter.com/... or null",
    "tiktokUrl": "https://www.tiktok.com/@... or null",
    "instagramUrl": "https://www.instagram.com/... or null",
    "linkedinUrl": "https://www.linkedin.com/... or null",
    "sourceUrl": "https://... exact page URL where contact or social details were found"
  }
]`;

        const aiRes = await Promise.race([
          generateContentWithRetry(
            {
              model: "gemini-4-hydrogen",
              contents: contactPrompt,
              config: {
                tools: [{ googleSearch: {} }]
              }
            },
            1,
            300
          ),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Deep contact lookup timed out")), Math.min(Math.max(4000, remainingMs - 1500), 15000))
          )
        ]);

        const parsedRows = parseJsonObjectArray(aiRes?.text || "");
        const chunkUrls: string[] = (aiRes?.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
          .map((c: any) => c.web?.uri)
          .filter(Boolean);
        aiGroundingPool.push(...chunkUrls);

        for (const row of parsedRows) {
          if (!row || !row.name) continue;
          const rowKey = normalizeCompanyKey(row.name);
          const target = batch.find((b) => {
            const bKey = normalizeCompanyKey(b.name || "");
            return (
              b.name.toLowerCase().trim() === String(row.name).toLowerCase().trim() ||
              (rowKey.length >= 4 && (bKey === rowKey || bKey.includes(rowKey) || rowKey.includes(bKey)))
            );
          });
          if (!target) continue;

          const matchingChunkSocialUrls = chunkUrls.filter(
            (u) => classifySocialUrl(u) && urlMatchesBusiness(u, target.name || "")
          );

          const rowSocial = extractSocialProfilesFromUrls([
            row.facebookUrl,
            row.twitterUrl,
            row.xUrl,
            row.tiktokUrl,
            row.instagramUrl,
            row.linkedinUrl,
            row.youtubeUrl,
            ...(Array.isArray(row.socialUrls) ? row.socialUrls : []),
            ...matchingChunkSocialUrls
          ]);

          applyDiscoveredContact(target, {
            email: row.email,
            phone: row.phone,
            websiteUrl: row.websiteUrl,
            socialProfiles: rowSocial,
            sourceUrl: row.sourceUrl || target.sourceUrl || chunkUrls[0],
            methodNote: "Deep Web Search Contact & Social Lookup"
          });
        }

        // Also match any grounded social URLs from search citations directly to batch targets
        for (const target of batch) {
          const matchingSocialChunks = chunkUrls.filter(
            (u) => classifySocialUrl(u) && urlMatchesBusiness(u, target.name || "")
          );
          if (matchingSocialChunks.length > 0) {
            applyDiscoveredContact(target, {
              socialUrls: matchingSocialChunks,
              sourceUrl: matchingSocialChunks[0],
              methodNote: "Grounded Search Social Profile Citation"
            });
          }
        }
      } catch (aiErr: any) {
        if (isQuotaExceededError(aiErr)) {
          console.log("[Deep Contact Lookup] Secondary AI contact search skipped due to Gemini API quota cooldown.");
          return;
        }
        console.log("[Deep Contact Lookup] Secondary AI batch search notice:", aiErr?.message || aiErr);
      }
    });

    // Follow-up fast scrape on newly discovered websiteUrls / contact pages / grounding URLs
    const stillMissing = needsAiContactLookup.filter((b) => {
      const missingContact = !b.email || !String(b.email).includes("@") || !b.phone || b.phone === "Unlisted";
      const missingSocial = !hasAnySocialProfile(getSocialProfilesForBusiness(b));
      return (missingContact || missingSocial) && (b.websiteUrl || aiGroundingPool.length > 0);
    });
    if (stillMissing.length > 0 && Date.now() - startTime < budgetMs - 2000) {
      await runWithConcurrency(stillMissing.slice(0, 6), 4, async (biz) => {
        if (Date.now() - startTime > budgetMs - 1000) return;
        const bizLocation = `${biz.address || ""} ${locationStr}`.trim();
        const urlsToTry: string[] = [];
        if (biz.websiteUrl && /^https?:\/\//i.test(biz.websiteUrl)) {
          urlsToTry.push(biz.websiteUrl);
        }
        for (const gu of aiGroundingPool) {
          if (urlMatchesBusiness(gu, biz.name || "") && !urlsToTry.includes(gu)) {
            urlsToTry.push(gu);
          }
        }
        for (const u of urlsToTry.slice(0, 2)) {
          const pageRes = await safeFetchUrl(u, { maxRedirects: 2, timeoutMs: 3500, maxResponseBodyBytes: 1200000 });
          if (!pageRes.ok || !pageRes.html) continue;
          const contacts = extractContactsFromHtml(pageRes.html, pageRes.finalUrl, biz.name, bizLocation);
          if (contacts.emails.length > 0 || contacts.phones.length > 0 || hasAnySocialProfile(contacts.socialProfiles)) {
            applyDiscoveredContact(biz, {
              email: contacts.emails[0],
              phone: contacts.phones[0],
              socialProfiles: contacts.socialProfiles,
              socialUrls: contacts.socialUrls,
              sourceUrl: pageRes.finalUrl,
              methodNote: "Grounded Website Contact & Social Extraction"
            });
            break;
          }
          // Try first discovered contact link on that site if still missing email
          if (!biz.email) {
            const subLinks = discoverContactLinksFromHtml(pageRes.html, pageRes.finalUrl);
            if (subLinks[0]) {
              const subRes = await safeFetchUrl(subLinks[0], { maxRedirects: 2, timeoutMs: 3500, maxResponseBodyBytes: 1200000 });
              if (subRes.ok && subRes.html) {
                const subContacts = extractContactsFromHtml(subRes.html, subRes.finalUrl, biz.name, bizLocation);
                if (subContacts.emails.length > 0 || subContacts.phones.length > 0 || hasAnySocialProfile(subContacts.socialProfiles)) {
                  applyDiscoveredContact(biz, {
                    email: subContacts.emails[0],
                    phone: subContacts.phones[0],
                    socialProfiles: subContacts.socialProfiles,
                    socialUrls: subContacts.socialUrls,
                    sourceUrl: subRes.finalUrl,
                    methodNote: "Grounded Contact Subpage Extraction"
                  });
                  break;
                }
              }
            }
          }
        }
      });
    }
  }

  return {
    businesses: working,
    emailsDiscovered,
    phonesDiscovered,
    websitesDiscovered,
    socialProfilesDiscovered
  };
}

function contactPromptHeaderLocation(locationStr: string, category?: string): string {
  return `Location Context: ${locationStr}${category ? ` | Industry: ${category}` : ""}`;
}
