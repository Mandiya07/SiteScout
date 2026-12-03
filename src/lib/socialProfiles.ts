import { SocialProfiles } from "../types";

export type SocialPlatformKey = keyof SocialProfiles;

const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "is_from_webapp",
  "sender_device",
  "s",
  "t",
  "lang",
  "locale",
  "ref_src",
  "ref_url",
  "mibextid"
]);

const GENERIC_NON_PROFILE_SEGMENTS = new Set([
  "",
  "home",
  "login",
  "signup",
  "register",
  "share",
  "sharer",
  "sharer.php",
  "intent",
  "plugins",
  "dialog",
  "privacy",
  "policies",
  "terms",
  "legal",
  "cookie",
  "cookies",
  "help",
  "support",
  "explore",
  "search",
  "hashtag",
  "hashtags",
  "tag",
  "tags",
  "music",
  "discover",
  "foryou",
  "upload",
  "watch",
  "shorts",
  "playlist",
  "results",
  "embed",
  "messages",
  "notifications",
  "settings",
  "accounts",
  "tr",
  "l.php",
  "compose",
  "i",
  "p",
  "reel",
  "reels",
  "stories",
  "feed",
  "jobs",
  "learning",
  "sharearticle"
]);

function stripTrackingParams(urlObj: URL, keepKeys: string[] = []): string {
  const retained = new URLSearchParams();
  for (const [k, v] of urlObj.searchParams.entries()) {
    const lower = k.toLowerCase();
    if (keepKeys.includes(lower)) {
      retained.set(k, v);
      continue;
    }
    if (!TRACKING_QUERY_PARAMS.has(lower) && !lower.startsWith("utm_")) {
      retained.set(k, v);
    }
  }
  const cleanPath = urlObj.pathname.replace(/\/+$/, "") || "";
  const qs = retained.toString();
  return `${urlObj.protocol}//${urlObj.hostname}${cleanPath}${qs ? `?${qs}` : ""}`;
}

/**
 * Classifies and sanitizes a candidate social URL into its canonical platform
 * (facebook, twitter/X, tiktok, instagram, linkedin, youtube) while rejecting
 * share buttons, tracking pixels, login links, and non-profile platform URLs.
 */
export function classifySocialUrl(
  rawUrl?: string | null
): { platform: SocialPlatformKey; url: string } | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  let trimmed = rawUrl.trim().replace(/[),.;'"<>\\]+$/g, "");
  if (!trimmed || /^(null|undefined|none|n\/a|unlisted)$/i.test(trimmed)) return null;
  if (trimmed.startsWith("//")) trimmed = `https:${trimmed}`;
  if (!/^https?:\/\//i.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^(?:www|m|mobile|web|l)\./, "");
  const pathLower = parsed.pathname.toLowerCase();
  const segments = pathLower.split("/").filter(Boolean);

  if (segments.length === 0) return null;
  const firstSeg = segments[0];
  if (GENERIC_NON_PROFILE_SEGMENTS.has(firstSeg)) return null;
  if (
    /\/(sharer\.php|sharer|intent\/|plugins\/|dialog\/|login|privacy|policies|terms|help)/i.test(
      pathLower
    )
  ) {
    return null;
  }

  if (host === "facebook.com" || host === "fb.com" || host === "fb.me") {
    if (firstSeg === "photo" || firstSeg === "photos" || firstSeg === "events" && segments.length < 2) {
      return null;
    }
    if (firstSeg === "profile.php" && !parsed.searchParams.get("id")) {
      return null;
    }
    const cleanUrl = stripTrackingParams(parsed, ["id"]);
    return { platform: "facebook", url: cleanUrl };
  }

  if (host === "x.com" || host === "twitter.com") {
    if (firstSeg === "status" || (segments.length >= 2 && segments[1] === "status" && !segments[0])) {
      return null;
    }
    if (segments.length >= 2 && segments[1].toLowerCase() === "status" && /^[a-z0-9_]{1,30}$/i.test(segments[0])) {
      return { platform: "twitter", url: `https://${parsed.hostname}/${segments[0]}` };
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "") || "";
    return { platform: "twitter", url: `${parsed.protocol}//${parsed.hostname}${cleanPath}` };
  }

  if (host === "tiktok.com" || host === "vm.tiktok.com") {
    // Reject short share redirects unless handle path exists, or normalize /@handle/video/123 -> /@handle
    if (host === "vm.tiktok.com") return null;
    if (firstSeg.startsWith("@")) {
      const handle = firstSeg.replace(/[^@a-zA-Z0-9._]/g, "");
      if (handle.length < 2) return null;
      return { platform: "tiktok", url: `https://www.tiktok.com/${handle}` };
    }
    if (firstSeg === "business" || firstSeg === "t" || firstSeg === "v") return null;
    const cleanUrl = stripTrackingParams(parsed);
    return { platform: "tiktok", url: cleanUrl };
  }

  if (host === "instagram.com" || host === "instagr.am") {
    const cleanUrl = stripTrackingParams(parsed);
    return { platform: "instagram", url: cleanUrl };
  }

  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    if (!["company", "in", "school", "showcase"].includes(firstSeg)) return null;
    if (segments.length < 2) return null;
    const cleanUrl = stripTrackingParams(parsed);
    return { platform: "linkedin", url: cleanUrl };
  }

  if (host === "youtube.com" || host === "youtu.be") {
    if (host === "youtu.be") return null;
    if (!firstSeg.startsWith("@") && !["channel", "c", "user"].includes(firstSeg)) {
      return null;
    }
    const cleanUrl = stripTrackingParams(parsed);
    return { platform: "youtube", url: cleanUrl };
  }

  return null;
}

/**
 * Normalizes an explicit OpenStreetMap social tag value (either full URL or handle slug)
 * without ever inventing handles for businesses that lack explicit OSM social tags.
 */
export function normalizeOsmSocialTagValue(
  platform: SocialPlatformKey,
  rawValue?: string | null
): string | undefined {
  if (!rawValue || typeof rawValue !== "string") return undefined;
  const trimmed = rawValue.trim();
  if (!trimmed || /^(yes|no|none|null|undefined|n\/a|true|false|unlisted|-)$/i.test(trimmed)) {
    return undefined;
  }

  if (/^(?:https?:)?\/\//i.test(trimmed) || /^[a-z0-9.-]+\.(?:com|me)\//i.test(trimmed)) {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/\//, "")}`;
    const classified = classifySocialUrl(candidate);
    return classified && classified.platform === platform ? classified.url : classified?.url;
  }

  // Handle / slug normalization from explicit OSM tags (e.g., contact:twitter = "@AcmeCo" or "AcmeCo")
  if (/\s/.test(trimmed)) return undefined;
  const slug = trimmed.replace(/^@+/, "").replace(/^\/+|\/+$/g, "");
  if (slug.length < 2 || !/^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(slug)) {
    return undefined;
  }

  switch (platform) {
    case "facebook":
      return `https://www.facebook.com/${slug}`;
    case "twitter":
      return `https://x.com/${slug}`;
    case "tiktok":
      return `https://www.tiktok.com/@${slug}`;
    case "instagram":
      return `https://www.instagram.com/${slug}`;
    case "linkedin":
      return /^(?:company|in|school)\//i.test(slug)
        ? `https://www.linkedin.com/${slug}`
        : `https://www.linkedin.com/company/${slug}`;
    case "youtube":
      return /^(?:channel|c|user)\//i.test(slug)
        ? `https://www.youtube.com/${slug}`
        : `https://www.youtube.com/@${slug}`;
    default:
      return undefined;
  }
}

export function extractSocialProfilesFromUrls(urls: Array<string | null | undefined>): SocialProfiles {
  const out: SocialProfiles = {};
  for (const raw of urls) {
    const classified = classifySocialUrl(raw);
    if (classified && !out[classified.platform]) {
      out[classified.platform] = classified.url;
    }
  }
  return out;
}

export function extractSocialProfilesFromOsmTags(tags: Record<string, any> | null | undefined): SocialProfiles {
  if (!tags || typeof tags !== "object") return {};
  const out: SocialProfiles = {};

  const tryTagList = (platform: SocialPlatformKey, candidates: any[]) => {
    for (const c of candidates) {
      if (typeof c !== "string") continue;
      const normalized = normalizeOsmSocialTagValue(platform, c);
      if (normalized) {
        out[platform] = normalized;
        return;
      }
    }
  };

  tryTagList("facebook", [tags["contact:facebook"], tags.facebook, tags["social:facebook"]]);
  tryTagList("twitter", [
    tags["contact:x"],
    tags["contact:twitter"],
    tags.twitter,
    tags.x,
    tags["social:twitter"],
    tags["social:x"]
  ]);
  tryTagList("tiktok", [tags["contact:tiktok"], tags.tiktok, tags["social:tiktok"]]);
  tryTagList("instagram", [tags["contact:instagram"], tags.instagram, tags["social:instagram"]]);
  tryTagList("linkedin", [tags["contact:linkedin"], tags.linkedin, tags["social:linkedin"]]);
  tryTagList("youtube", [tags["contact:youtube"], tags.youtube, tags["social:youtube"]]);

  return out;
}

export function mergeSocialProfiles(
  existing?: SocialProfiles | null,
  incoming?: SocialProfiles | null
): SocialProfiles | undefined {
  const result: SocialProfiles = {};
  const keys: SocialPlatformKey[] = ["facebook", "twitter", "tiktok", "instagram", "linkedin", "youtube"];

  for (const key of keys) {
    const existingVal = existing?.[key];
    const incomingVal = incoming?.[key];
    const cleanExisting = existingVal ? classifySocialUrl(existingVal)?.url : undefined;
    const cleanIncoming = incomingVal ? classifySocialUrl(incomingVal)?.url : undefined;
    const chosen = cleanExisting || cleanIncoming;
    if (chosen) {
      result[key] = chosen;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

export function hasAnySocialProfile(profiles?: SocialProfiles | null): boolean {
  if (!profiles || typeof profiles !== "object") return false;
  return Boolean(
    profiles.facebook ||
    profiles.twitter ||
    profiles.tiktok ||
    profiles.instagram ||
    profiles.linkedin ||
    profiles.youtube
  );
}

export function getSocialProfilesForBusiness(
  biz?: {
    socialProfiles?: SocialProfiles | null;
    presence?: { socialProfiles?: SocialProfiles | null } | null;
    sourceUrl?: string | null;
    websiteUrl?: string | null;
  } | null
): SocialProfiles {
  if (!biz) return {};
  const fromUrls = extractSocialProfilesFromUrls([biz.sourceUrl, biz.websiteUrl]);
  const merged = mergeSocialProfiles(
    mergeSocialProfiles(biz.socialProfiles, biz.presence?.socialProfiles),
    fromUrls
  );
  return merged || {};
}

export function formatSocialProfilesList(
  profiles?: SocialProfiles | null
): Array<{ key: SocialPlatformKey; label: string; shortLabel: string; url: string }> {
  if (!profiles) return [];
  const meta: Array<{ key: SocialPlatformKey; label: string; shortLabel: string }> = [
    { key: "facebook", label: "Facebook", shortLabel: "Facebook" },
    { key: "twitter", label: "X (Twitter)", shortLabel: "X / Twitter" },
    { key: "tiktok", label: "TikTok", shortLabel: "TikTok" },
    { key: "instagram", label: "Instagram", shortLabel: "Instagram" },
    { key: "linkedin", label: "LinkedIn", shortLabel: "LinkedIn" },
    { key: "youtube", label: "YouTube", shortLabel: "YouTube" }
  ];

  const items: Array<{ key: SocialPlatformKey; label: string; shortLabel: string; url: string }> = [];
  for (const item of meta) {
    const url = profiles[item.key];
    if (url && /^https?:\/\//i.test(url)) {
      items.push({ ...item, url });
    }
  }
  return items;
}
