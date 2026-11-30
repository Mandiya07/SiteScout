import { safeFetchUrl } from "../ssrfGuard";
import { generateContentWithRetry, isApiKeyConfigured } from "./geminiService";
import {
  sanitizeAuthenticEmail,
  validateAndFormatPhone,
  extractAllFormattedPhones
} from "../../src/lib/authenticDirectory";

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
      const fetchRes = await safeFetchUrl(CIC_DIRECTORY_API_URL, {
        maxRedirects: 2,
        timeoutMs: 12000,
        maxResponseBodyBytes: 5 * 1024 * 1024
      });

      if (!fetchRes.ok || !fetchRes.html) {
        console.warn(`[CIC Directory] Fetch failed with status ${fetchRes.status}: ${fetchRes.error || ""}`);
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
      console.warn("[CIC Directory] Unable to load live CIC directory JSON:", err?.message || err);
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
  websiteSet: Set<string>
): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdContacts(item, locationStr, addEmail, phonesSet, websiteSet);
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

  if (typeof node.url === "string" && /^https?:\/\//i.test(node.url)) {
    try {
      websiteSet.add(new URL(node.url).origin);
    } catch {
      // ignore
    }
  }

  for (const [key, val] of Object.entries(node)) {
    if (key === "faxNumber") continue;
    if (val && typeof val === "object") {
      collectJsonLdContacts(val, locationStr, addEmail, phonesSet, websiteSet);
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
  websiteUrls: string[];
} {
  if (!html || typeof html !== "string") {
    return { emails: [], phones: [], socialUrls: [], websiteUrls: [] };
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

  // 3. JSON-LD schema.org structured data (nested @graph / contactPoint / telephone / email)
  const jsonLdRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of scopedHtml.matchAll(jsonLdRegex)) {
    const rawJson = m[1].trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      collectJsonLdContacts(parsed, locationStr, addEmail, phonesSet, websiteSet);
    } catch {
      for (const ef of rawJson.matchAll(/"email"\s*:\s*"([^"]+)"/gi)) addEmail(ef[1]);
      for (const tf of rawJson.matchAll(/"telephone"\s*:\s*"([^"]+)"/gi)) addPhone(tf[1]);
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

  // 8. Social profile URLs
  const socialRegex = /https?:\/\/(?:www\.)?(?:facebook\.com|instagram\.com|linkedin\.com)\/[^\s"'<>]+/gi;
  for (const m of scopedHtml.matchAll(socialRegex)) {
    socialSet.add(m[0].replace(/[),.;]+$/, ""));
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
      const u = new URL(decodeHtmlEntities(m[1]));
      const h = u.hostname.toLowerCase();
      if (
        h !== baseHost &&
        !h.includes("facebook.com") &&
        !h.includes("instagram.com") &&
        !h.includes("linkedin.com") &&
        !h.includes("twitter.com") &&
        !h.includes("x.com") &&
        !h.includes("youtube.com") &&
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

  return {
    emails: Array.from(emailsSet),
    phones: Array.from(phonesSet),
    socialUrls: Array.from(socialSet),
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

  if (targetUrl.toLowerCase().includes("cic.co.sz/contractors")) {
    const res = await fetchCicEswatiniContractors({
      category,
      city: locationStr.split(",")[0]?.trim() || "Mbabane",
      country: "Eswatini",
      page: 1,
      pageSize: 20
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
      if (item.name && (item.email || item.telephone || item.contactPoint || item.url)) {
        const cp = Array.isArray(item.contactPoint) ? item.contactPoint[0] : item.contactPoint;
        const cleanEmail = sanitizeAuthenticEmail(item.email || cp?.email, item.name) || null;
        const phone = validateAndFormatPhone(item.telephone || cp?.telephone, locationStr).formattedPhone;
        if (cleanEmail || phone !== "Unlisted" || item.url) {
          pushCandidate({
            name: String(item.name).trim(),
            category,
            address: typeof item.address === "string"
              ? item.address
              : (item.address?.streetAddress || item.address?.addressLocality || locationStr),
            phone,
            email: cleanEmail,
            websiteUrl: typeof item.url === "string" ? item.url : null,
            sourceUrl: fetchRes.finalUrl,
            directorySource: hostName,
            rating: Number(item.aggregateRating?.ratingValue) || 0,
            reviewsCount: Number(item.aggregateRating?.reviewCount) || 0,
            hasWebsite: Boolean(item.url),
            hasSocial: false,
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
      if (blockContacts.emails.length === 0 && blockContacts.phones.length === 0 && blockContacts.websiteUrls.length === 0) {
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
        hasSocial: blockContacts.socialUrls.length > 0,
        description: `${candidateName} (${category}) listed in ${hostName}.`,
        verificationNotes: `Extracted directory card contacts from ${fetchRes.finalUrl}`
      });
    }

    return leads;
  } catch {
    return [];
  }
}

interface OsmBboxCacheEntry {
  bbox: [number, number, number, number]; // [south, west, north, east]
  displayName: string;
  expiresAt: number;
}
const osmGeocodeCache = new Map<string, OsmBboxCacheEntry>();
const osmResultsCache = new Map<string, { leads: any[]; expiresAt: number }>();
const OSM_GEOCODE_TTL_MS = 60 * 60 * 1000;
const OSM_RESULTS_TTL_MS = 15 * 60 * 1000;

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

/**
 * Queries OpenStreetMap Nominatim + Overpass API globally for real businesses across
 * ALL categories and ALL locations worldwide, capturing published contact:email, contact:phone, and websites.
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

  const cacheKey = `${category.toLowerCase()}|${city.toLowerCase()}|${country.toLowerCase()}`;
  const cachedRes = osmResultsCache.get(cacheKey);
  if (cachedRes && Date.now() < cachedRes.expiresAt) {
    const start = (page - 1) * pageSize;
    return { leads: cachedRes.leads.slice(start, start + pageSize), totalMatched: cachedRes.leads.length };
  }

  try {
    let geo = osmGeocodeCache.get(locationQuery.toLowerCase());
    if (!geo || Date.now() >= geo.expiresAt) {
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(locationQuery)}`;
      const nomRes = await safeFetchUrl(nomUrl, { maxRedirects: 2, timeoutMs: 5500, maxResponseBodyBytes: 256 * 1024 });
      if (!nomRes.ok || !nomRes.html) return { leads: [], totalMatched: 0 };
      const parsed = JSON.parse(nomRes.html);
      if (!Array.isArray(parsed) || parsed.length === 0 || !Array.isArray(parsed[0].boundingbox)) {
        return { leads: [], totalMatched: 0 };
      }
      const [sStr, nStr, wStr, eStr] = parsed[0].boundingbox;
      let south = parseFloat(sStr);
      let north = parseFloat(nStr);
      let west = parseFloat(wStr);
      let east = parseFloat(eStr);
      // Clamp oversized bounding boxes (e.g. giant metros/countries) to ~0.35 deg around center for fast Overpass response
      const cLat = (south + north) / 2;
      const cLon = (west + east) / 2;
      if (north - south > 0.35) { south = cLat - 0.175; north = cLat + 0.175; }
      if (east - west > 0.35) { west = cLon - 0.175; east = cLon + 0.175; }
      geo = {
        bbox: [south, west, north, east],
        displayName: parsed[0].display_name || locationQuery,
        expiresAt: Date.now() + OSM_GEOCODE_TTL_MS
      };
      osmGeocodeCache.set(locationQuery.toLowerCase(), geo);
    }

    const [south, west, north, east] = geo.bbox;
    const bboxStr = `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`;
    const tagSelectors = getOverpassTagQueriesForCategory(category);
    const unions = tagSelectors
      .map((sel) => `  node${sel}(${bboxStr});\n  way${sel}(${bboxStr});`)
      .join("\n");
    const overpassQl = `[out:json][timeout:6];(\n${unions}\n);out center 40;`;
    const overpassUrl = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(overpassQl)}`;

    const ovRes = await safeFetchUrl(overpassUrl, {
      maxRedirects: 2,
      timeoutMs: 6500,
      maxResponseBodyBytes: 2 * 1024 * 1024
    });
    if (!ovRes.ok || !ovRes.html) return { leads: [], totalMatched: 0 };

    const ovJson = JSON.parse(ovRes.html);
    const elements: any[] = Array.isArray(ovJson?.elements) ? ovJson.elements : [];
    const cleanKeywords = keywords && !/^https?:\/\//i.test(keywords) ? keywords.toLowerCase() : "";

    const formatted: Array<{ lead: any; score: number }> = [];
    const seenKeys = new Set<string>();

    for (const el of elements) {
      const tags = el?.tags || {};
      const name = (tags.name || "").trim();
      if (!name) continue;
      const key = normalizeCompanyKey(name) || name.toLowerCase();
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const addrParts = [
        [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" "),
        tags["addr:suburb"] || tags["addr:neighbourhood"],
        tags["addr:city"] || tags["addr:town"] || city,
        country
      ].filter(Boolean);
      const address = addrParts.length > 0 ? addrParts.join(", ") : locationQuery;

      const rawEmail = tags.email || tags["contact:email"] || "";
      const email = sanitizeAuthenticEmail(rawEmail, name) || null;

      const rawPhone = tags.phone || tags["contact:phone"] || tags["contact:mobile"] || tags.mobile || "";
      const allPhones = extractAllFormattedPhones(rawPhone, `${address} ${locationQuery}`);
      const primaryPhone =
        allPhones[0] ||
        validateAndFormatPhone(rawPhone, `${address} ${locationQuery}`).formattedPhone ||
        "Unlisted";

      const rawWebsite = tags.website || tags["contact:website"] || tags.url || "";
      const websiteUrl = /^https?:\/\//i.test(rawWebsite) ? rawWebsite.trim() : null;
      const hasSocial = Boolean(tags["contact:facebook"] || tags["contact:instagram"] || tags.facebook);

      if (cleanKeywords) {
        const hay = `${name} ${address} ${tags.cuisine || ""} ${tags.description || ""} ${tags.shop || ""} ${tags.office || ""} ${tags.amenity || ""}`.toLowerCase();
        if (!hay.includes(cleanKeywords)) continue;
      }

      const sourceUrl = `https://www.openstreetmap.org/${el.type || "node"}/${el.id}`;
      let contactScore = 0;
      if (email) contactScore += 40;
      if (primaryPhone !== "Unlisted") contactScore += 20;
      if (websiteUrl) contactScore += 10;

      formatted.push({
        score: contactScore,
        lead: {
          name,
          category,
          address,
          phone: primaryPhone,
          alternatePhones: allPhones.slice(1),
          email,
          websiteUrl,
          sourceUrl,
          directorySource: "OpenStreetMap Global Business Registry",
          sourceId: `osm_${el.type || "node"}_${el.id}`,
          rating: 0,
          reviewsCount: 0,
          hasWebsite: Boolean(websiteUrl),
          hasSocial,
          description: tags.description || `${name} (${category}) in ${address}.`,
          verificationNotes: `Verified OpenStreetMap geographic business record (${el.type}/${el.id}).`
        }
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
    console.warn("[OSM Global Registry] Non-fatal lookup notice:", err?.message || err);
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

/**
 * Conducts a deep, multi-stage contact lookup across ALL categories and global locations:
 * 1) Live registry cross-reference (CIC Eswatini where applicable)
 * 2) Direct homepage + dynamically discovered Contact/Impressum/About/Legal link scraping & JSON-LD extraction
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
}> {
  if (!Array.isArray(businesses) || businesses.length === 0) {
    return { businesses: [], emailsDiscovered: 0, phonesDiscovered: 0, websitesDiscovered: 0 };
  }

  const startTime = Date.now();
  const budgetMs = options.timeoutBudgetMs ?? (process.env.VERCEL ? 15000 : 32000);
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

  const applyDiscoveredContact = (
    biz: any,
    found: { email?: string | null; phone?: string | null; websiteUrl?: string | null; sourceUrl?: string | null; methodNote: string }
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
      biz.websiteUrl = found.websiteUrl.trim();
      if (biz.presence && !biz.presence.websiteUrl) {
        biz.presence = { ...biz.presence, websiteUrl: biz.websiteUrl };
      }
      websitesDiscovered++;
      changed = true;
    }

    const activeSource = found.sourceUrl || found.websiteUrl || biz.sourceUrl;
    if (changed && activeSource) {
      if (!biz.sourceUrl) biz.sourceUrl = activeSource;
      const alreadyCited = biz.evidenceList.some((e: any) => (e.url || e.sourceUrl) === activeSource && (e.supports || []).includes("email"));
      if (!alreadyCited) {
        biz.evidenceList.push({
          id: `ev_deep_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          sourceType: activeSource.includes("cic.co.sz") ? "BUSINESS_DIRECTORY" : "BUSINESS_WEBSITE",
          url: activeSource,
          sourceUrl: activeSource,
          title: `${biz.name} - ${found.methodNote}`,
          retrievedAt: new Date().toISOString(),
          supports: [
            ...(biz.email ? ["email"] : []),
            ...(biz.phone && biz.phone !== "Unlisted" ? ["phone"] : []),
            ...(biz.websiteUrl ? ["website"] : [])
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

  // STEP 2: Direct SSRF-safe scraping of homepage + dynamically discovered navigation contact links + sourceUrl + matching groundingUrls
  const scrapeTargets = working
    .filter((b) => (!b.email || !b.phone || b.phone === "Unlisted") && (b.websiteUrl || b.sourceUrl || (options.groundingUrls && options.groundingUrls.length > 0)))
    .slice(0, maxWebScrapes);

  if (scrapeTargets.length > 0 && Date.now() - startTime < budgetMs - 2000) {
    await runWithConcurrency(scrapeTargets, 4, async (biz) => {
      if (Date.now() - startTime > budgetMs - 1500) return;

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
      if (biz.sourceUrl && !biz.sourceUrl.toLowerCase().includes("cic.co.sz/contractors")) {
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
      while (queue.length > 0 && fetchedCount < 5) {
        if (biz.email && biz.phone && biz.phone !== "Unlisted") break;
        if (Date.now() - startTime > budgetMs - 1500) break;

        const targetUrl = queue.shift()!;
        visited.add(targetUrl.replace(/\/$/, ""));
        if (targetUrl.toLowerCase().includes("cic.co.sz/contractors")) continue;

        fetchedCount++;
        const pageRes = await safeFetchUrl(targetUrl, {
          maxRedirects: 2,
          timeoutMs: 4500,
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
        if (contacts.emails.length > 0 || contacts.phones.length > 0) {
          applyDiscoveredContact(biz, {
            email: contacts.emails[0],
            phone: contacts.phones[0],
            websiteUrl: rawWeb || contacts.websiteUrls[0] || null,
            sourceUrl: pageRes.finalUrl,
            methodNote: "Live Website / Directory Page Contact Extraction"
          });
        }
      }
    });
  }

  // STEP 3: Targeted Secondary Gemini Google Search Contact Lookup for leads still missing email or phone
  const needsAiContactLookup = working
    .filter((b) => !b.email || !String(b.email).includes("@") || !b.phone || b.phone === "Unlisted")
    .slice(0, maxAiLookups);

  if (
    needsAiContactLookup.length > 0 &&
    isApiKeyConfigured() &&
    Date.now() - startTime < budgetMs - 3000
  ) {
    const chunkSize = 6;
    const chunks: any[][] = [];
    for (let i = 0; i < needsAiContactLookup.length; i += chunkSize) {
      chunks.push(needsAiContactLookup.slice(i, i + chunkSize));
    }

    const aiGroundingPool: string[] = [];

    await runWithConcurrency(chunks, 2, async (batch) => {
      if (Date.now() - startTime > budgetMs - 2500) return;
      try {
        const remainingMs = Math.max(3000, budgetMs - (Date.now() - startTime));
        const batchLoc = [options.city, options.country].filter(Boolean).join(", ") || batch[0]?.address || "Global";
        const batchCat = options.category || batch[0]?.category || "Business";
        const hints = getCategoryDirectoryHints(batchCat, batchLoc);

        const lookupList = batch
          .map((b, idx) => `${idx + 1}. "${b.name}" (${b.address || batchLoc})${b.websiteUrl ? ` [Website: ${b.websiteUrl}]` : ""}`)
          .join("\n");

        const contactPrompt = `You are a thorough global B2B contact research specialist.
Conduct a deep Google Search investigation across ${hints} to find the REAL, VERIFIED public email address, direct phone/mobile number, and official website URL for each business below:

${contactPromptHeaderLocation(batchLoc, batchCat)}

Businesses to investigate:
${lookupList}

STRICT AUTHENTICITY RULES:
- Return ONLY genuinely published public email addresses and real phone numbers found in search citations.
- NEVER guess, synthesize, or fabricate an email address (e.g. never invent info@company.com if not explicitly published). Set "email": null if not found.
- Format phone numbers in full international E.164 format (+CountryCode ...) appropriate for ${batchLoc}, or null if no real number is found.

Return ONLY a JSON array enclosed in \`\`\`json and \`\`\`:
[
  {
    "name": "Exact business name from the list above",
    "email": "verified.public@email.com or null",
    "phone": "+country code phone or null",
    "websiteUrl": "https://... or null",
    "sourceUrl": "https://... exact page URL where the email or phone was found"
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
            setTimeout(() => reject(new Error("Deep contact lookup timed out")), Math.min(remainingMs, 14000))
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

          applyDiscoveredContact(target, {
            email: row.email,
            phone: row.phone,
            websiteUrl: row.websiteUrl,
            sourceUrl: row.sourceUrl || target.sourceUrl || chunkUrls[0],
            methodNote: "Deep Web Search Contact Lookup"
          });
        }
      } catch (aiErr: any) {
        console.warn("[Deep Contact Lookup] Secondary AI batch search notice:", aiErr?.message || aiErr);
      }
    });

    // Follow-up fast scrape on newly discovered websiteUrls / contact pages / grounding URLs
    const stillMissing = needsAiContactLookup.filter(
      (b) => (!b.email || !String(b.email).includes("@") || !b.phone || b.phone === "Unlisted") && (b.websiteUrl || aiGroundingPool.length > 0)
    );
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
          if (contacts.emails.length > 0 || contacts.phones.length > 0) {
            applyDiscoveredContact(biz, {
              email: contacts.emails[0],
              phone: contacts.phones[0],
              sourceUrl: pageRes.finalUrl,
              methodNote: "Grounded Website Contact Extraction"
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
                if (subContacts.emails.length > 0 || subContacts.phones.length > 0) {
                  applyDiscoveredContact(biz, {
                    email: subContacts.emails[0],
                    phone: subContacts.phones[0],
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
    websitesDiscovered
  };
}

function contactPromptHeaderLocation(locationStr: string, category?: string): string {
  return `Location Context: ${locationStr}${category ? ` | Industry: ${category}` : ""}`;
}
