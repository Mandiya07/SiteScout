import { Business, EvidenceItem, CanonicalSalesStage } from "../types";
import { normalizeUrl, extractDomain, normalizeEntityName, isSimulatedBusinessRecord } from "./businessTruth";
import { hasAnySocialProfile, mergeSocialProfiles } from "./socialProfiles";

/**
 * MICRO-PHASE 9A: DETERMINISTIC BUSINESS IDENTITY & DEDUPLICATION ENGINE
 * 
 * Establishes a reliable, collision-free identity strategy for all prospect records
 * in SiteScout AI. Eliminates random IDs, timestamp-based keys, and unsafe merges.
 */

// Generic / shared domains that should NOT be used as the single unique identifier for a business
export const GENERIC_PLATFORM_DOMAINS = new Set([
  "facebook.com",
  "fb.com",
  "fb.me",
  "instagram.com",
  "instagr.am",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "linkedin.com",
  "yellowpages.com",
  "yellowpages.co.sz",
  "yellowpages.co.za",
  "selldirect.co.sz",
  "selldirect.com",
  "infoisinfo.co.sz",
  "cybo.com",
  "sayellow.com",
  "swazibusiness.com",
  "eswatinimarketsquare.com",
  "market-square.co.sz",
  "google.com",
  "maps.google.com",
  "yelp.com",
  "tripadvisor.com",
  "wa.me",
  "api.whatsapp.com",
  "tiktok.com",
  "youtube.com",
  "pinterest.com",
  "openstreetmap.org",
  "cic.co.sz",
  "swaziyellow.com",
  "brabys.com",
  "cylex.co.za",
  "sa-venues.com",
  "bizpages.org",
  "kompass.com",
  "dnb.com",
  "zoominfo.com",
  "opencorporates.com",
  "companieshouse.gov.uk",
  "hotfrog.com",
  "tupalo.com",
  "foursquare.com"
]);

/**
 * Standardizes a phone number into an international numeric string without formatting artifacts.
 * Returns null if the number is unlisted, empty, or too short to be a valid phone number.
 */
export function normalizePhoneNumber(phone?: string | null): string | null {
  if (!phone || typeof phone !== "string") return null;
  const trimmed = phone.trim().toLowerCase();
  if (
    trimmed === "unlisted" ||
    trimmed === "none" ||
    trimmed === "null" ||
    trimmed === "undefined" ||
    trimmed === "n/a" ||
    trimmed === ""
  ) {
    return null;
  }

  // Remove all non-digits except leading +
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");

  if (digits.length < 7 || /^0+$/.test(digits)) {
    return null;
  }

  return (hasPlus ? "+" : "") + digits;
}

/**
 * Cleans and normalizes an address string for stable deterministic comparison.
 */
export function normalizeAddress(address?: string | null): string {
  if (!address || typeof address !== "string") return "";
  return address
    .toLowerCase()
    .replace(/\b(street|st|road|rd|avenue|ave|boulevard|blvd|drive|dr|lane|ln|highway|hwy|way|building|bldg|floor|fl|suite|ste|shop|unit|box|po box)\b/g, "")
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts a high-confidence, non-generic website domain.
 */
export function getCanonicalDomain(urlOrDomain?: string | null): string | null {
  if (!urlOrDomain) return null;
  const domain = extractDomain(urlOrDomain);
  if (!domain || domain.length < 4 || !domain.includes(".")) return null;
  if (GENERIC_PLATFORM_DOMAINS.has(domain)) return null;
  return domain;
}

/**
 * Deterministic string slugifier (safe for Firestore doc IDs and URL paths).
 */
export function slugify(str: string, maxLength = 60): string {
  const clean = str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return clean.slice(0, maxLength);
}

/**
 * Deterministic hash function (FNV-1a 32-bit hex) for stable compact identifiers.
 */
export function deterministicHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export type IdentitySignalStrategy = 
  | "SOURCE_ID"
  | "WEBSITE_DOMAIN"
  | "PHONE_NUMBER"
  | "NAME_AND_ADDRESS"
  | "NAME_AND_LOCATION_FALLBACK"
  | "DEMO_STABLE_SLUG";

export interface DeterministicIdentityResult {
  businessId: string;
  strategy: IdentitySignalStrategy;
  confidence: number;
  normalizedKey: string;
}

/**
 * Generates a deterministic, stable business ID adhering to strict priority rules:
 * 1. Stable source-provided business/entity ID (e.g. Google Place ID, Directory ID)
 * 2. Normalized website domain (excluding generic platforms)
 * 3. Normalized business phone number
 * 4. Normalized business name combined with location/address
 * 5. Normalized business name and location fallback
 * 
 * NEVER uses timestamps, array indexes, or random values.
 */
export function resolveDeterministicBusinessId(
  input: {
    id?: string;
    sourceId?: string;
    placeId?: string;
    googlePlaceId?: string;
    name?: string;
    businessName?: string;
    websiteUrl?: string;
    sourceUrl?: string;
    phone?: string;
    address?: string;
    city?: string;
    country?: string;
    isDemo?: boolean;
    dataType?: string;
    presence?: {
      websiteUrl?: string;
    };
  }
): DeterministicIdentityResult {
  const isDemo = input.isDemo === true || input.dataType === "demo" || (typeof input.id === "string" && input.id.startsWith("demo-"));
  const rawName = input.name || input.businessName || "";
  const normName = normalizeEntityName(rawName) || slugify(rawName, 30) || "establishment";

  // Priority 0: Explicit assigned canonical record ID
  if (input.id && typeof input.id === "string" && input.id.trim().length > 3) {
    return {
      businessId: input.id.trim(),
      strategy: "SOURCE_ID",
      confidence: 1.0,
      normalizedKey: `id:${input.id.trim()}`
    };
  }

  // Demo Record Deterministic Path
  if (isDemo) {
    const normAddr = normalizeAddress(input.address) || slugify(input.city || "", 20) || "local";
    const key = `demo:${normName}:${normAddr}`;
    const hash = deterministicHash(key);
    return {
      businessId: `demo-${slugify(normName, 24)}-${hash.slice(0, 6)}`,
      strategy: "DEMO_STABLE_SLUG",
      confidence: 0.99,
      normalizedKey: key
    };
  }

  // Priority 1: Stable source-provided business/entity ID
  const rawSourceId = input.sourceId || input.placeId || input.googlePlaceId;
  if (rawSourceId && typeof rawSourceId === "string" && rawSourceId.trim().length > 3) {
    const cleanSourceId = rawSourceId.trim();
    const isUrl = /^https?:\/\//i.test(cleanSourceId);
    const isDomain = !isUrl && cleanSourceId.includes(".") && !cleanSourceId.includes(" ");

    if (isUrl || isDomain) {
      // If a URL or domain was passed as sourceId (e.g. from an external directory page),
      // it must combine with the normalized entity name to prevent collisions among multiple businesses from the same page.
      const key = `source_entity:${normName || "unnamed"}:${cleanSourceId}`;
      const hash = deterministicHash(key);
      return {
        businessId: `biz_src_${slugify(normName || "ent", 20)}_${hash.slice(0, 6)}`,
        strategy: "SOURCE_ID",
        confidence: 0.95,
        normalizedKey: key
      };
    } else {
      const hash = deterministicHash(`source:${cleanSourceId}`);
      return {
        businessId: `biz_src_${slugify(cleanSourceId, 24)}_${hash.slice(0, 6)}`,
        strategy: "SOURCE_ID",
        confidence: 1.0,
        normalizedKey: `source:${cleanSourceId}`
      };
    }
  }

  // Priority 2: Normalized website domain (the business's own dedicated website, NOT external source/directory citation)
  const candidateUrl = input.websiteUrl || input.presence?.websiteUrl;
  const canonicalDomain = getCanonicalDomain(candidateUrl);
  if (canonicalDomain) {
    const cleanDomain = canonicalDomain.replace(/\./g, "_");
    const hash = deterministicHash(`domain:${canonicalDomain}`);
    return {
      businessId: `biz_dom_${slugify(cleanDomain, 30)}_${hash.slice(0, 6)}`,
      strategy: "WEBSITE_DOMAIN",
      confidence: 0.95,
      normalizedKey: `domain:${canonicalDomain}`
    };
  }

  // Priority 3: Normalized business phone number
  const normPhone = normalizePhoneNumber(input.phone);
  if (normPhone && normPhone.length >= 8) {
    const cleanPhone = normPhone.replace(/\+/g, "");
    const hash = deterministicHash(`phone:${normPhone}`);
    return {
      businessId: `biz_tel_${cleanPhone}_${hash.slice(0, 6)}`,
      strategy: "PHONE_NUMBER",
      confidence: 0.90,
      normalizedKey: `phone:${normPhone}`
    };
  }

  // Priority 4: Normalized business name combined with location/address
  const normAddress = normalizeAddress(input.address);
  if (normName && normAddress && normAddress.length >= 4) {
    const key = `name_addr:${normName}:${normAddress}`;
    const hash = deterministicHash(key);
    return {
      businessId: `biz_loc_${slugify(normName, 20)}_${slugify(normAddress, 16)}_${hash.slice(0, 6)}`,
      strategy: "NAME_AND_ADDRESS",
      confidence: 0.85,
      normalizedKey: key
    };
  }

  // Priority 5: Normalized business name and city/location fallback
  const normLoc = normalizeAddress(input.city) || normalizeAddress(input.country) || "general";
  const fallbackKey = `name_loc:${normName}:${normLoc}`;
  const fallbackHash = deterministicHash(fallbackKey);
  return {
    businessId: `biz_nam_${slugify(normName, 24)}_${fallbackHash.slice(0, 6)}`,
    strategy: "NAME_AND_LOCATION_FALLBACK",
    confidence: 0.70,
    normalizedKey: fallbackKey
  };
}

export type IdentityMatchConfidence = 
  | "EXACT_ID"
  | "SOURCE_MATCH"
  | "DOMAIN_MATCH"
  | "EMAIL_MATCH"
  | "PHONE_MATCH"
  | "NAME_AND_ADDRESS_MATCH"
  | "AMBIGUOUS_NAME_DIFFERENT_LOCATION"
  | "NO_MATCH";

export interface IdentityMatchResult {
  matched: boolean;
  matchType: IdentityMatchConfidence;
  confidence: number;
  matchedBusiness?: Business;
  flagForReview?: boolean;
  reviewReason?: string;
}

export function areEntityNamesCompatible(nameA?: string | null, nameB?: string | null): boolean {
  const normA = normalizeEntityName(nameA);
  const normB = normalizeEntityName(nameB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.length >= 4 && normB.length >= 4) {
    if (normA.includes(normB) || normB.includes(normA)) return true;
  }
  return false;
}

export function extractNormalizedEmail(email?: string | null): string | null {
  if (!email || typeof email !== "string") return null;
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || !trimmed.includes("@")) return null;
  if (["unlisted", "none", "n/a", "null", "undefined", "not listed"].includes(trimmed)) return null;
  return trimmed;
}

export function arePhoneDigitsEquivalent(phoneA?: string | null, phoneB?: string | null): boolean {
  const normA = normalizePhoneNumber(phoneA);
  const normB = normalizePhoneNumber(phoneB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const digitsA = normA.replace(/\D/g, "");
  const digitsB = normB.replace(/\D/g, "");
  if (digitsA.length >= 7 && digitsB.length >= 7) {
    return digitsA.endsWith(digitsB) || digitsB.endsWith(digitsA);
  }
  return false;
}

function areAddressesCompatibleWithoutConflict(addrA?: string | null, addrB?: string | null): boolean {
  const a = normalizeAddress(addrA);
  const b = normalizeAddress(addrB);
  if (!a || !b || a === "unspecified location" || b === "unspecified location" || a === "local area" || b === "local area") {
    return false;
  }
  if (a === b) return true;
  const tokensA = a.split(" ").filter(t => t.length >= 3);
  const tokensB = b.split(" ").filter(t => t.length >= 3);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  // Subset containment handles cases like "Mbabane, Eswatini" vs "Sheffield Road, Mbabane, Eswatini"
  // while keeping distinct addresses ("Plot 44 Industrial Mbabane" vs "Corner Tenbergen Manzini") separate.
  const aSubsetOfB = tokensA.every(t => tokensB.includes(t));
  const bSubsetOfA = tokensB.every(t => tokensA.includes(t));
  return aSubsetOfB || bSubsetOfA;
}

/**
 * Evaluates whether a candidate business record matches an existing business in the database.
 * Enforces rule: Identical names at different locations MUST NOT be merged.
 */
export function matchBusinessRecord(
  candidate: Partial<Business>,
  existingBusinesses: Business[]
): IdentityMatchResult {
  if (!candidate || existingBusinesses.length === 0) {
    return { matched: false, matchType: "NO_MATCH", confidence: 0 };
  }

  const isRecordSimulated = (r: Partial<Business>): boolean =>
    r.isDemo === true ||
    r.dataType === "demo" ||
    r.recordClassification === "SIMULATED" ||
    r.verificationState === "DEMO" ||
    (typeof r.id === "string" && r.id.startsWith("demo-"));

  // Partition SIMULATED vs genuine records so a simulated record NEVER merges with a genuine business
  const candSim = isRecordSimulated(candidate);
  const pool = existingBusinesses.filter(b => isRecordSimulated(b) === candSim);
  if (pool.length === 0) {
    return { matched: false, matchType: "NO_MATCH", confidence: 0 };
  }

  const candidateDet = resolveDeterministicBusinessId(candidate);

  // 1. Direct ID / Key Match
  const directIdMatch = pool.find(b => b.id === candidate.id || b.id === candidateDet.businessId);
  if (directIdMatch) {
    return {
      matched: true,
      matchType: "EXACT_ID",
      confidence: 1.0,
      matchedBusiness: directIdMatch
    };
  }

  // 2. Source ID / Source URL Match (guarded by entity name compatibility so shared directory pages never falsely merge distinct businesses)
  if ((candidate as any).sourceId) {
    const candSourceId = String((candidate as any).sourceId).trim();
    if (candSourceId.length > 3) {
      const sourceIdMatch = pool.find(b => {
        const bSourceId = (b as any).sourceId ? String((b as any).sourceId).trim() : "";
        return bSourceId === candSourceId && areEntityNamesCompatible(candidate.name, b.name);
      });
      if (sourceIdMatch) {
        return {
          matched: true,
          matchType: "SOURCE_MATCH",
          confidence: 0.96,
          matchedBusiness: sourceIdMatch
        };
      }
    }
  }

  if (candidate.sourceUrl || candidate.evidence?.sourceUrls?.[0]) {
    const candidateSrc = normalizeUrl(candidate.sourceUrl || candidate.evidence?.sourceUrls?.[0]);
    if (candidateSrc) {
      const sourceMatch = pool.find(b => {
        const bSrc = normalizeUrl(b.sourceUrl || b.evidence?.sourceUrls?.[0]);
        return bSrc && bSrc === candidateSrc && areEntityNamesCompatible(candidate.name, b.name);
      });
      if (sourceMatch) {
        return {
          matched: true,
          matchType: "SOURCE_MATCH",
          confidence: 0.95,
          matchedBusiness: sourceMatch
        };
      }
    }
  }

  // 3. Domain Match (dedicated non-generic website domains only)
  const candidateOwnDomain = getCanonicalDomain((candidate as any).websiteUrl || candidate.presence?.websiteUrl);
  const candidateSrcDomain = candidateOwnDomain || getCanonicalDomain(candidate.sourceUrl);
  if (candidateSrcDomain) {
    const domainMatch = pool.find(b => {
      const bOwnDomain = getCanonicalDomain((b as any).websiteUrl || b.presence?.websiteUrl);
      const bDomain = bOwnDomain || getCanonicalDomain(b.sourceUrl);
      if (!bDomain || bDomain !== candidateSrcDomain) return false;
      // If both came from own websites, domain match is strong; if relying on sourceUrl domain, enforce compatible names
      if (candidateOwnDomain && bOwnDomain) return true;
      return areEntityNamesCompatible(candidate.name, b.name);
    });
    if (domainMatch) {
      return {
        matched: true,
        matchType: "DOMAIN_MATCH",
        confidence: 0.95,
        matchedBusiness: domainMatch
      };
    }
  }

  // 4. Phone Number Match
  const candidatePhone = normalizePhoneNumber(candidate.phone);
  if (candidatePhone) {
    const phoneMatch = pool.find(b =>
      arePhoneDigitsEquivalent(b.phone, candidatePhone) && areEntityNamesCompatible(candidate.name, b.name)
    );
    if (phoneMatch) {
      return {
        matched: true,
        matchType: "PHONE_MATCH",
        confidence: 0.90,
        matchedBusiness: phoneMatch
      };
    }
  }

  // 4B. Email Match (same non-generic email + compatible name)
  const candidateEmail = extractNormalizedEmail(candidate.email);
  if (candidateEmail) {
    const emailMatch = pool.find(b => {
      const bEmail = extractNormalizedEmail(b.email);
      return bEmail === candidateEmail && areEntityNamesCompatible(candidate.name, b.name);
    });
    if (emailMatch) {
      return {
        matched: true,
        matchType: "EMAIL_MATCH",
        confidence: 0.92,
        matchedBusiness: emailMatch
      };
    }
  }

  // 5. Name + Address Match (exact or non-conflicting city/location subset when phones do not conflict)
  const candName = normalizeEntityName(candidate.name);
  const candAddr = normalizeAddress(candidate.address);
  if (candName.length >= 3 && candAddr.length >= 4) {
    const nameAddrMatch = pool.find(b => {
      const bName = normalizeEntityName(b.name);
      if (bName !== candName) return false;
      const bPhone = normalizePhoneNumber(b.phone);
      const conflictingPhone = candidatePhone && bPhone && !arePhoneDigitsEquivalent(candidatePhone, bPhone);
      if (conflictingPhone) return false;
      return areAddressesCompatibleWithoutConflict(candidate.address, b.address);
    });
    if (nameAddrMatch) {
      return {
        matched: true,
        matchType: "NAME_AND_ADDRESS_MATCH",
        confidence: 0.85,
        matchedBusiness: nameAddrMatch
      };
    }
  }

  // 6. Name collision check: Same name but different location or phone!
  // MUST NOT AUTO-MERGE: Flag as ambiguous
  if (candName.length >= 3) {
    const sameNameDiffLocation = pool.find(b => {
      const bName = normalizeEntityName(b.name);
      if (bName !== candName) return false;
      const bAddr = normalizeAddress(b.address);
      const bPhone = normalizePhoneNumber(b.phone);
      
      // If address or phone differs significantly, they are separate branches/entities
      const differentAddress = candAddr.length >= 4 && bAddr.length >= 4 && !areAddressesCompatibleWithoutConflict(candidate.address, b.address);
      const differentPhone = candidatePhone && bPhone && !arePhoneDigitsEquivalent(candidatePhone, bPhone);
      return differentAddress || differentPhone;
    });

    if (sameNameDiffLocation) {
      return {
        matched: false,
        matchType: "AMBIGUOUS_NAME_DIFFERENT_LOCATION",
        confidence: 0.3,
        matchedBusiness: sameNameDiffLocation,
        flagForReview: true,
        reviewReason: `Business name '${candidate.name}' matches '${sameNameDiffLocation.name}' but location/phone differs. Kept as distinct records.`
      };
    }
  }

  return { matched: false, matchType: "NO_MATCH", confidence: 0 };
}

/**
 * Merges an incoming partial business record into an existing canonical business record safely.
 * - Preserves evidence list without duplicates.
 * - Preserves user ownership and audit fields.
 * - Respects verification hierarchy: Never overwrites verified truth with unverified data.
 * - Preserves advanced pipeline stages.
 */
export function mergeBusinessRecords(
  existing: Business,
  incoming: Partial<Business>
): Business {
  const merged: Business = { ...existing };

  // 1. Evidence List Fusion (Deduplicate by URL / sourceId)
  const existingEvidence = existing.evidenceList || [];
  const incomingEvidence = incoming.evidenceList || [];
  const seenEvidenceUrls = new Set<string>();

  const consolidatedEvidence: EvidenceItem[] = [];
  for (const item of [...existingEvidence, ...incomingEvidence]) {
    const key = item.url || item.sourceUrl || item.id;
    if (!key || !seenEvidenceUrls.has(key)) {
      if (key) seenEvidenceUrls.add(key);
      consolidatedEvidence.push(item);
    }
  }
  merged.evidenceList = consolidatedEvidence;

  // 2. Truth Profile & Verification Preservation
  const isExistingVerified = existing.verificationState === "VERIFIED" || existing.verificationState === "CONTACT_READY";
  const isIncomingVerified = incoming.verificationState === "VERIFIED" || incoming.verificationState === "CONTACT_READY";

  if (isExistingVerified && !isIncomingVerified) {
    // Retain verified state against weaker incoming data
    merged.verificationState = existing.verificationState;
  } else if (isIncomingVerified) {
    merged.verificationState = incoming.verificationState;
  } else {
    merged.verificationState = existing.verificationState || incoming.verificationState || "CANDIDATE";
  }

  const conflictNotes: string[] = Array.isArray(existing.conflicts) ? [...existing.conflicts] : [];
  if (Array.isArray(incoming.conflicts)) {
    for (const c of incoming.conflicts) {
      if (c && !conflictNotes.includes(c)) conflictNotes.push(c);
    }
  }

  // 3. Contact Information Protection & Enrichment
  if (incoming.phone && incoming.phone !== "Unlisted") {
    const existingPhoneNorm = normalizePhoneNumber(existing.phone);
    const incomingPhoneNorm = normalizePhoneNumber(incoming.phone);
    if (existingPhoneNorm && incomingPhoneNorm && !arePhoneDigitsEquivalent(existingPhoneNorm, incomingPhoneNorm)) {
      conflictNotes.push(`Conflicting phone numbers across sources (${existing.phone} vs ${incoming.phone})`);
      merged.hasConflictingData = true;
      merged.reviewState = "NEEDS_REVERIFICATION";
      merged.recordClassification = "REQUIRES_REVIEW";
      merged.pipelineEligibility = "REQUIRES_REVIEW";
    } else if (!isExistingVerified || isIncomingVerified || !existing.phone || existing.phone === "Unlisted") {
      merged.phone = incoming.phone;
    }
  } else if (existing.phone && existing.phone !== "Unlisted") {
    merged.phone = existing.phone;
  }

  const existingDomain = getCanonicalDomain((existing as any).websiteUrl || existing.presence?.websiteUrl);
  const incomingDomain = getCanonicalDomain((incoming as any).websiteUrl || incoming.presence?.websiteUrl);
  if (existingDomain && incomingDomain && existingDomain !== incomingDomain) {
    conflictNotes.push(`Conflicting website domains across sources (${existingDomain} vs ${incomingDomain})`);
    merged.hasConflictingData = true;
    merged.reviewState = "NEEDS_REVERIFICATION";
    merged.recordClassification = "REQUIRES_REVIEW";
    merged.pipelineEligibility = "REQUIRES_REVIEW";
  }

  if (conflictNotes.length > 0) {
    merged.conflicts = Array.from(new Set(conflictNotes));
  }

  if (incoming.email && incoming.email.includes("@")) {
    if (!isExistingVerified || isIncomingVerified || !existing.email) {
      merged.email = incoming.email;
    }
  } else if (existing.email) {
    merged.email = existing.email;
  }

  if (incoming.address && incoming.address.trim().length >= 5) {
    if (!isExistingVerified || isIncomingVerified || !existing.address || existing.address.length < 5) {
      merged.address = incoming.address;
    }
  } else if (existing.address) {
    merged.address = existing.address;
  }

  // 4. Ratings and Reviews (take higher review count/more recent data)
  if (incoming.reviewsCount !== undefined && incoming.reviewsCount > (existing.reviewsCount || 0)) {
    merged.reviewsCount = incoming.reviewsCount;
    if (incoming.rating !== undefined && incoming.rating > 0) {
      merged.rating = incoming.rating;
    }
  }

  // 5. Source Reference Preservation
  if (!existing.sourceUrl && incoming.sourceUrl) {
    merged.sourceUrl = incoming.sourceUrl;
  }
  if (!existing.directorySource && incoming.directorySource) {
    merged.directorySource = incoming.directorySource;
  }

  // 6. Pipeline & Lifecycle Protection (Preserve advanced salesStage)
  const STAGE_RANKS: Record<string, number> = {
    DISCOVERED: 1,
    NEW_PROSPECT: 1,
    VERIFICATION_REQUIRED: 2,
    VERIFIED: 3,
    AUDIT_COMPLETE: 4,
    OPPORTUNITY_IDENTIFIED: 5,
    QUALIFIED: 5,
    WEBSITE_GENERATED: 6,
    PREVIEW_READY: 7,
    PREVIEW_SENT: 8,
    CONTACTED: 8,
    ENGAGED: 9,
    DISCOVERY: 10,
    FOLLOW_UP: 10,
    PROPOSAL_SENT: 11,
    NEGOTIATION: 12,
    WON: 13,
    LOST: 14
  };

  const existingRank = existing.salesStage ? STAGE_RANKS[existing.salesStage] || 0 : 0;
  const incomingRank = incoming.salesStage ? STAGE_RANKS[incoming.salesStage] || 0 : 0;
  if (incomingRank > existingRank && incoming.salesStage) {
    merged.salesStage = incoming.salesStage;
    merged.prospectStatus = incoming.prospectStatus || existing.prospectStatus;
  } else if (existing.salesStage) {
    merged.salesStage = existing.salesStage;
    merged.prospectStatus = existing.prospectStatus;
  } else if (incoming.salesStage) {
    merged.salesStage = incoming.salesStage;
    merged.prospectStatus = incoming.prospectStatus;
  }

  // 7. General Fields & Content Enrichment
  if (incoming.description !== undefined && incoming.description !== "") {
    merged.description = incoming.description;
  }
  if (incoming.prospectNotes !== undefined) {
    merged.prospectNotes = incoming.prospectNotes;
  }
  if (incoming.dealClosureNotes !== undefined) {
    merged.dealClosureNotes = incoming.dealClosureNotes;
  }
  if (incoming.analysis !== undefined) {
    merged.analysis = incoming.analysis;
  }
  if (incoming.presenceScore !== undefined) {
    merged.presenceScore = incoming.presenceScore;
  }
  if (incoming.pipelineBranch !== undefined) {
    merged.pipelineBranch = incoming.pipelineBranch;
  }
  if (incoming.isDemo !== undefined) {
    if (existing.isDemo === false && existing.dataType === "real" && incoming.isDemo === true) {
      // Never allow simulated flag to overwrite an existing real record
    } else {
      merged.isDemo = incoming.isDemo;
    }
  }
  if (incoming.dataType !== undefined) {
    if (existing.dataType === "real" && incoming.dataType === "demo") {
      // Preserve real dataType
    } else {
      merged.dataType = incoming.dataType;
    }
  }
  if (incoming.evidence !== undefined || existing.evidence !== undefined) {
    const unionUrls = Array.from(
      new Set([
        ...(existing.evidence?.sourceUrls || []),
        ...(incoming.evidence?.sourceUrls || []),
        ...(existing.sourceUrl ? [existing.sourceUrl] : []),
        ...(incoming.sourceUrl ? [incoming.sourceUrl] : [])
      ].filter(Boolean))
    );
    merged.evidence = {
      ...(existing.evidence || {}),
      ...(incoming.evidence || {}),
      ...(unionUrls.length > 0 ? { sourceUrls: unionUrls } : {})
    } as any;
  }
  if (incoming.directorySource !== undefined) {
    merged.directorySource = incoming.directorySource;
  }

  if (merged.email && merged.email.includes("@")) {
    merged.presence = {
      ...(existing.presence || incoming.presence),
      hasEmail: true
    } as any;
  }

  const mergedSocial = mergeSocialProfiles(
    existing.socialProfiles || existing.presence?.socialProfiles,
    incoming.socialProfiles || incoming.presence?.socialProfiles
  );
  if (mergedSocial && hasAnySocialProfile(mergedSocial)) {
    merged.socialProfiles = mergedSocial;
    merged.presence = {
      ...(merged.presence || existing.presence || incoming.presence || {}),
      socialProfiles: mergedSocial,
      ...(mergedSocial.facebook ? { facebookStatus: "active" } : {}),
      ...(mergedSocial.instagram ? { instagramStatus: "active" } : {})
    } as any;
  }
  if (incoming.lastContactedAt) {
    merged.lastContactedAt = incoming.lastContactedAt;
  }
  if (incoming.nextFollowUpDate !== undefined) {
    merged.nextFollowUpDate = incoming.nextFollowUpDate;
  }

  // 8. Ownership & System Stamps
  merged.userId = existing.userId || incoming.userId;
  merged.ownerId = existing.ownerId || incoming.ownerId;
  merged.createdAt = existing.createdAt || incoming.createdAt || new Date().toISOString();
  merged.updatedAt = new Date().toISOString();
  merged.version = (existing.version || 0) + 1;

  // 9. Lifecycle Dimension Updates (Incoming non-default or explicit values take precedence)
  if (incoming.previewApprovalStatus && (existing.previewApprovalStatus === "PENDING" || incoming.previewApprovalStatus !== "PENDING")) {
    merged.previewApprovalStatus = incoming.previewApprovalStatus;
  } else {
    merged.previewApprovalStatus = existing.previewApprovalStatus || incoming.previewApprovalStatus || "PENDING";
  }

  if (incoming.contractStatus && (existing.contractStatus === "NOT_SENT" || incoming.contractStatus !== "NOT_SENT")) {
    merged.contractStatus = incoming.contractStatus;
  } else {
    merged.contractStatus = existing.contractStatus || incoming.contractStatus || "NOT_SENT";
  }

  if (incoming.paymentStatus && (existing.paymentStatus === "UNPAID" || incoming.paymentStatus !== "UNPAID")) {
    merged.paymentStatus = incoming.paymentStatus;
  } else {
    merged.paymentStatus = existing.paymentStatus || incoming.paymentStatus || "UNPAID";
  }

  if (incoming.dealOutcome && (existing.dealOutcome === "OPEN" || incoming.dealOutcome !== "OPEN")) {
    merged.dealOutcome = incoming.dealOutcome;
  } else {
    merged.dealOutcome = existing.dealOutcome || incoming.dealOutcome || "OPEN";
  }
  if (incoming.contractSignedAt) merged.contractSignedAt = incoming.contractSignedAt;
  if (incoming.contractSignedBy) merged.contractSignedBy = incoming.contractSignedBy;
  if (incoming.paymentReceivedAt) merged.paymentReceivedAt = incoming.paymentReceivedAt;
  if (incoming.paidAmount !== undefined) merged.paidAmount = incoming.paidAmount;
  if (incoming.totalContractValue !== undefined) merged.totalContractValue = incoming.totalContractValue;
  if (incoming.dealClosedAt) merged.dealClosedAt = incoming.dealClosedAt;
  if (incoming.dealClosedBy) merged.dealClosedBy = incoming.dealClosedBy;

  // 10. Qualification & Prioritization Preservation
  // Preserve manual overrides from existing if incoming does not have newer overrides
  if (existing.qualificationOverrides && existing.qualificationOverrides.length > 0) {
    merged.qualificationOverrides = existing.qualificationOverrides;
    merged.qualificationStatus = existing.qualificationStatus || incoming.qualificationStatus;
    merged.qualificationScore = existing.qualificationScore || incoming.qualificationScore;
    merged.prioritizationRank = existing.prioritizationRank || incoming.prioritizationRank;
    merged.qualificationResult = existing.qualificationResult || incoming.qualificationResult;
  } else {
    merged.qualificationOverrides = incoming.qualificationOverrides || existing.qualificationOverrides;
    merged.qualificationStatus = incoming.qualificationStatus || existing.qualificationStatus;
    merged.qualificationScore = incoming.qualificationScore !== undefined ? incoming.qualificationScore : existing.qualificationScore;
    merged.prioritizationRank = incoming.prioritizationRank !== undefined ? incoming.prioritizationRank : existing.prioritizationRank;
    merged.qualificationResult = incoming.qualificationResult || existing.qualificationResult;
  }

  // 11. Review Queue & Decision Preservation (Micro-Phase 11C)
  const combinedDecisions = [
    ...(existing.reviewDecisions || []),
    ...(incoming.reviewDecisions || []).filter(inc => !(existing.reviewDecisions || []).some(ex => ex.id === inc.id))
  ];
  if (combinedDecisions.length > 0) {
    merged.reviewDecisions = combinedDecisions;
  }
  if (merged.hasConflictingData) {
    merged.reviewState = "NEEDS_REVERIFICATION";
    merged.recordClassification = "REQUIRES_REVIEW";
    merged.pipelineEligibility = "REQUIRES_REVIEW";
  } else if (incoming.reviewState) {
    merged.reviewState = incoming.reviewState;
  } else if (existing.reviewState) {
    merged.reviewState = existing.reviewState;
  }
  if (incoming.pendingReviewReasons && incoming.pendingReviewReasons.length > 0) {
    merged.pendingReviewReasons = incoming.pendingReviewReasons;
  } else if (existing.pendingReviewReasons && existing.pendingReviewReasons.length > 0) {
    merged.pendingReviewReasons = existing.pendingReviewReasons;
  }

  // 12. Qualification Audit Trail & Decision History Preservation (Micro-Phase 11D)
  const combinedAuditTrail = [
    ...(existing.qualificationAuditTrail || []),
    ...(incoming.qualificationAuditTrail || []).filter(inc => !(existing.qualificationAuditTrail || []).some(ex => ex.id === inc.id))
  ];
  if (combinedAuditTrail.length > 0) {
    combinedAuditTrail.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    merged.qualificationAuditTrail = combinedAuditTrail;
  }

  // 13. Contact Profile & Outreach Approval Status Preservation (Micro-Phase 12A)
  if (incoming.contactProfile) {
    merged.contactProfile = incoming.contactProfile;
  } else if (existing.contactProfile) {
    merged.contactProfile = existing.contactProfile;
  }
  if (incoming.outreachApprovalStatus) {
    merged.outreachApprovalStatus = incoming.outreachApprovalStatus;
  } else if (existing.outreachApprovalStatus) {
    merged.outreachApprovalStatus = existing.outreachApprovalStatus;
  }
  if (incoming.outreachApprovedBy) {
    merged.outreachApprovedBy = incoming.outreachApprovedBy;
    merged.outreachApprovedAt = incoming.outreachApprovedAt;
    merged.outreachApprovalNotes = incoming.outreachApprovalNotes;
  } else if (existing.outreachApprovedBy) {
    merged.outreachApprovedBy = existing.outreachApprovedBy;
    merged.outreachApprovedAt = existing.outreachApprovedAt;
    merged.outreachApprovalNotes = existing.outreachApprovalNotes;
  }

  // 14. Outreach Drafts & Active Draft ID Preservation (Micro-Phase 12B)
  const combinedDrafts = [
    ...(incoming.outreachDrafts || []),
    ...(existing.outreachDrafts || []).filter(ex => !(incoming.outreachDrafts || []).some(inc => inc.id === ex.id))
  ];
  if (combinedDrafts.length > 0) {
    merged.outreachDrafts = combinedDrafts;
  }
  if (incoming.activeOutreachDraftId) {
    merged.activeOutreachDraftId = incoming.activeOutreachDraftId;
  } else if (existing.activeOutreachDraftId) {
    merged.activeOutreachDraftId = existing.activeOutreachDraftId;
  }

  return merged;
}

export interface IngestionResult {
  consolidated: Business[];
  added: Business[];
  updated: Business[];
  unchanged: Business[];
  flaggedForReview: Array<{
    candidate: Partial<Business>;
    existingRecord?: Business;
    reason: string;
  }>;
}

/**
 * Idempotent Ingestion & Deduplication Pipeline
 * Ingests candidate businesses against an existing database, guaranteeing:
 * - Deterministic identity assigned to all records
 * - Confident matches are merged safely without duplicate creation
 * - Distinct branches/locations with same name remain separate
 * - Ambiguous matches are kept separate and flagged for review
 */
export function deduplicateAndIngestBusinesses(
  existingDatabase: Business[],
  incomingCandidates: Partial<Business>[],
  options?: {
    defaultUserId?: string;
  }
): IngestionResult {
  // Collapse any pre-existing duplicate records inside existingDatabase first (strictly excluding simulated records)
  const resultDatabase: Business[] = [];
  for (const existingItem of existingDatabase) {
    if (!existingItem || isSimulatedBusinessRecord(existingItem)) continue;
    const preMatch = matchBusinessRecord(existingItem, resultDatabase);
    if (preMatch.matched && preMatch.matchedBusiness) {
      const idx = resultDatabase.findIndex(b => b.id === preMatch.matchedBusiness!.id);
      if (idx !== -1) {
        resultDatabase[idx] = mergeBusinessRecords(resultDatabase[idx], existingItem);
        continue;
      }
    }
    resultDatabase.push(existingItem);
  }

  const added: Business[] = [];
  const updated: Business[] = [];
  const unchanged: Business[] = [];
  const flaggedForReview: IngestionResult["flaggedForReview"] = [];

  for (const candidate of incomingCandidates) {
    if (!candidate || isSimulatedBusinessRecord(candidate)) continue;
    // 1. Assign deterministic ID
    const identity = resolveDeterministicBusinessId(candidate);
    const deterministicCandidate: Business = {
      name: candidate.name || "Local Establishment",
      category: candidate.category || "General Trade",
      address: candidate.address || "Unspecified Location",
      phone: candidate.phone || "Unlisted",
      reviewsCount: candidate.reviewsCount || 0,
      rating: candidate.rating || 0,
      presence: candidate.presence || {
        hasWebsite: false,
        hasEmail: false,
        facebookStatus: "none",
        instagramStatus: "none",
        googleProfileQuality: "fair",
        reviewCountStatus: "few",
        photosStatus: "missing",
        descriptionQuality: "fair",
        openingHoursStatus: "missing",
        contactCompleteness: "missing"
      },
      description: candidate.description || "",
      verificationState: candidate.verificationState || "CANDIDATE",
      salesStage: candidate.salesStage || "DISCOVERED",
      previewApprovalStatus: candidate.previewApprovalStatus || "PENDING",
      contractStatus: candidate.contractStatus || "NOT_SENT",
      paymentStatus: candidate.paymentStatus || "UNPAID",
      dealOutcome: candidate.dealOutcome || "OPEN",
      userId: candidate.userId || options?.defaultUserId,
      ownerId: candidate.ownerId || options?.defaultUserId,
      createdAt: candidate.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...candidate,
      id: identity.businessId // strictly enforce deterministic ID
    };

    // 2. Perform Match
    const match = matchBusinessRecord(deterministicCandidate, resultDatabase);

    if (match.flagForReview) {
      const reviewNote = match.reviewReason || "Ambiguous match flagged for review";
      deterministicCandidate.recordClassification = "REQUIRES_REVIEW";
      deterministicCandidate.pipelineEligibility = "REQUIRES_REVIEW";
      deterministicCandidate.reviewState = "NEEDS_REVERIFICATION";
      deterministicCandidate.hasConflictingData = true;
      deterministicCandidate.conflicts = Array.from(new Set([...(deterministicCandidate.conflicts || []), reviewNote]));
      deterministicCandidate.pendingReviewReasons = Array.from(new Set([...(deterministicCandidate.pendingReviewReasons || []), reviewNote]));
      flaggedForReview.push({
        candidate: deterministicCandidate,
        existingRecord: match.matchedBusiness,
        reason: reviewNote
      });
    }

    if (match.matched && match.matchedBusiness) {
      // Confident match: merge into existing record
      const existingIdx = resultDatabase.findIndex(b => b.id === match.matchedBusiness!.id);
      if (existingIdx !== -1) {
        const merged = mergeBusinessRecords(resultDatabase[existingIdx], candidate);
        resultDatabase[existingIdx] = merged;
        updated.push(merged);
      }
    } else {
      // Check if already in resultDatabase by deterministic ID
      const directIdx = resultDatabase.findIndex(b => b.id === deterministicCandidate.id);
      if (directIdx !== -1) {
        const merged = mergeBusinessRecords(resultDatabase[directIdx], candidate);
        resultDatabase[directIdx] = merged;
        unchanged.push(merged);
      } else {
        // Safe new addition
        resultDatabase.push(deterministicCandidate);
        added.push(deterministicCandidate);
      }
    }
  }

  return {
    consolidated: resultDatabase,
    added,
    updated,
    unchanged,
    flaggedForReview
  };
}

/**
 * Persistent Tombstone Fingerprinting for Deleted Leads
 * Guarantees deleted leads stay deleted even if rediscovered under a different directory ID.
 */
export interface LeadTombstone {
  tombstoneId: string;
  businessId?: string;
  sourceId?: string;
  normalizedName?: string;
  normalizedAddress?: string;
  normalizedCity?: string;
  normalizedPhone?: string;
  canonicalDomain?: string;
  normalizedEmail?: string;
  normalizedSourceUrl?: string;
  deletedAt: string;
}

export function buildLeadTombstone(biz: Partial<Business> & { id?: string }): LeadTombstone {
  const detId = biz.id || resolveDeterministicBusinessId(biz).businessId;
  const normalizedName = normalizeEntityName(biz.name) || undefined;
  const normalizedAddress = normalizeAddress(biz.address) || undefined;
  const normalizedCity = normalizeAddress((biz as any).city) || undefined;
  const normalizedPhone = normalizePhoneNumber(biz.phone) || undefined;
  const canonicalDomain = getCanonicalDomain((biz as any).websiteUrl || biz.presence?.websiteUrl) || undefined;
  const normalizedEmail = extractNormalizedEmail(biz.email) || undefined;
  const normalizedSourceUrl = normalizeUrl(biz.sourceUrl || biz.evidence?.sourceUrls?.[0]) || undefined;
  const sourceId = (biz as any).sourceId ? String((biz as any).sourceId).trim() : undefined;

  const tombstoneKey = detId || `${normalizedName || "lead"}:${normalizedAddress || normalizedPhone || "any"}`;
  const tombstoneId = detId
    ? `del_${slugify(detId, 48)}_${deterministicHash(tombstoneKey).slice(0, 6)}`
    : `del_${deterministicHash(tombstoneKey)}`;

  return {
    tombstoneId,
    ...(detId ? { businessId: detId } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(normalizedName ? { normalizedName } : {}),
    ...(normalizedAddress ? { normalizedAddress } : {}),
    ...(normalizedCity ? { normalizedCity } : {}),
    ...(normalizedPhone ? { normalizedPhone } : {}),
    ...(canonicalDomain ? { canonicalDomain } : {}),
    ...(normalizedEmail ? { normalizedEmail } : {}),
    ...(normalizedSourceUrl ? { normalizedSourceUrl } : {}),
    deletedAt: new Date().toISOString()
  };
}

export function matchesLeadTombstone(
  candidate: Partial<Business>,
  tombstones: LeadTombstone[]
): boolean {
  if (!candidate || !Array.isArray(tombstones) || tombstones.length === 0) return false;

  const candDetId = resolveDeterministicBusinessId(candidate).businessId;
  const candSourceId = (candidate as any).sourceId ? String((candidate as any).sourceId).trim() : "";
  const candName = normalizeEntityName(candidate.name);
  const candAddr = normalizeAddress(candidate.address);
  const candCity = normalizeAddress((candidate as any).city);
  const candPhone = normalizePhoneNumber(candidate.phone);
  const candDomain = getCanonicalDomain((candidate as any).websiteUrl || candidate.presence?.websiteUrl);
  const candEmail = extractNormalizedEmail(candidate.email);
  const candSrcUrl = normalizeUrl(candidate.sourceUrl || candidate.evidence?.sourceUrls?.[0]);

  for (const t of tombstones) {
    if (!t) continue;

    // 1. Direct ID match
    if (t.businessId && ((candidate.id && candidate.id === t.businessId) || candDetId === t.businessId)) {
      return true;
    }

    // 2. Source ID match with compatible name
    if (candSourceId && t.sourceId && candSourceId === t.sourceId && areEntityNamesCompatible(candName, t.normalizedName)) {
      return true;
    }

    // 3. Dedicated business domain match
    if (candDomain && t.canonicalDomain && candDomain === t.canonicalDomain) {
      return true;
    }

    // 4. Verified email match with compatible name
    if (candEmail && t.normalizedEmail && candEmail === t.normalizedEmail && areEntityNamesCompatible(candName, t.normalizedName)) {
      return true;
    }

    // 5. Phone match with compatible name
    if (candPhone && t.normalizedPhone && arePhoneDigitsEquivalent(candPhone, t.normalizedPhone) && areEntityNamesCompatible(candName, t.normalizedName)) {
      return true;
    }

    // 6. Specific source URL match with compatible name
    if (candSrcUrl && t.normalizedSourceUrl && candSrcUrl === t.normalizedSourceUrl && areEntityNamesCompatible(candName, t.normalizedName)) {
      return true;
    }

    // 7. Same entity name + compatible location (never blocks distinct branch in another location or phone)
    if (candName && candName.length >= 3 && t.normalizedName && candName === t.normalizedName) {
      const conflictingPhone = candPhone && t.normalizedPhone && !arePhoneDigitsEquivalent(candPhone, t.normalizedPhone);
      if (conflictingPhone) continue;

      if (candAddr && t.normalizedAddress) {
        if (areAddressesCompatibleWithoutConflict(candAddr, t.normalizedAddress)) {
          return true;
        }
        continue;
      }

      if (!t.normalizedAddress && !candAddr) {
        if (!t.normalizedCity || !candCity || t.normalizedCity === candCity) {
          return true;
        }
      }
    }
  }

  return false;
}

export function filterOutDeletedLeads<T extends Partial<Business>>(
  list: T[],
  tombstones: LeadTombstone[]
): T[] {
  if (!Array.isArray(list) || list.length === 0) return [];
  if (!Array.isArray(tombstones) || tombstones.length === 0) return list;
  return list.filter(item => !matchesLeadTombstone(item, tombstones));
}
