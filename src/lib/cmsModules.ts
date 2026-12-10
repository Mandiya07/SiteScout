import {
  CmsAccessStatus,
  CmsActivityEntry,
  CmsCategoryModuleData,
  CmsContentSnapshot,
  CmsMediaAsset,
  CmsMediaFolder,
  CmsPageEntry,
  CmsPublishedSnapshot,
  CmsWebsiteState,
  GeneratedSite
} from "../types";
import {
  ClientActorIdentity,
  LOCKED_LAYOUT_DESIGN_KEYS,
  verifyClientSiteOwnership
} from "./siteScoutPackages";
import { applyWebsiteUpdate, restoreWebsiteVersion } from "./websiteVersioning";

/**
 * Canonical SiteScout AI Business Categories (preserved 1:1 from BusinessFinder taxonomy + hospitality/lodge).
 * Avoids inventing duplicate category taxonomies while supporting arbitrary custom categories cleanly.
 */
export const SITESCOUT_CANONICAL_CATEGORIES = [
  "Restaurants",
  "Caterers",
  "Hotels & Lodges",
  "Schools",
  "Retailers",
  "Car Dealerships",
  "Construction",
  "Lawyers",
  "Accountants",
  "Real Estate",
  "Tour Operators",
  "Medical Practices",
  "Salons",
  "Mechanics",
  "Security Companies",
  "Cleaning Companies",
  "Funeral Businesses",
  "Graphic Designers",
  "Photographers",
  "Printers",
  "Sign Companies",
  "Social Media Managers",
  "IT Technicians",
  "Marketing Agencies",
  "Event Planners",
  "Branding Companies",
  "Agriculture",
  "Transport"
] as const;

export type CmsModuleId =
  | "restaurant_menu"
  | "hospitality_rooms"
  | "school_academics"
  | "retail_catalog"
  | "construction_portfolio"
  | "team_profiles"
  | "tourism_tours"
  | "operating_hours"
  | string;

export interface CmsModuleDefinition {
  id: CmsModuleId;
  label: string;
  shortLabel: string;
  description: string;
  sectionAnchor: string;
  categories: string[];
  dataKey: keyof CmsCategoryModuleData | "customModules";
  defaultData: () => any;
}

export const UNIVERSAL_CMS_SECTIONS = [
  { id: "dashboard", label: "Dashboard", description: "Website status, completeness, and quick overview" },
  { id: "pages", label: "Website Pages", description: "Manage page headlines, summaries, and visibility" },
  { id: "content", label: "Text & Business Info", description: "Edit homepage hero copy, about story, and announcements" },
  { id: "modules", label: "Industry Modules", description: "Manage business-category tools and specialty content" },
  { id: "services", label: "Services & Products", description: "Add, update, or remove services and quoted offerings" },
  { id: "media", label: "Images & Media", description: "Upload, preview, organize, and replace images safely" },
  { id: "contact", label: "Contact Details", description: "Manage phone, email, WhatsApp links, and address" },
  { id: "seo", label: "SEO Settings", description: "Configure search titles, descriptions, and keywords" },
  { id: "preview", label: "Website Preview", description: "Compare saved draft against live published site" },
  { id: "publishing", label: "Publishing Controls", description: "Confirm and publish draft updates to your live site" },
  { id: "versions", label: "Version History", description: "Inspect change log and restore previous snapshots" },
  { id: "account", label: "Account & Access", description: "View authorised editors and design safeguards" }
] as const;

export type UniversalCmsSectionId = (typeof UNIVERSAL_CMS_SECTIONS)[number]["id"];

export const DEFAULT_WEEKLY_SCHEDULE = [
  { day: "Monday", openTime: "08:00", closeTime: "17:00", closed: false },
  { day: "Tuesday", openTime: "08:00", closeTime: "17:00", closed: false },
  { day: "Wednesday", openTime: "08:00", closeTime: "17:00", closed: false },
  { day: "Thursday", openTime: "08:00", closeTime: "17:00", closed: false },
  { day: "Friday", openTime: "08:00", closeTime: "17:00", closed: false },
  { day: "Saturday", openTime: "09:00", closeTime: "14:00", closed: false },
  { day: "Sunday", openTime: "Closed", closeTime: "Closed", closed: true }
];

const BUILTIN_CMS_MODULES: CmsModuleDefinition[] = [
  {
    id: "restaurant_menu",
    label: "Menus & Food Items",
    shortLabel: "Menu",
    description: "Manage menu categories, dish names, descriptions, prices, dietary tags, and food photography.",
    sectionAnchor: "module-menu",
    categories: ["restaurants", "caterers", "food", "bakery", "cafe", "dining"],
    dataKey: "restaurantMenu",
    defaultData: () => ({
      categories: ["Starters", "Mains", "Grills & Specials", "Beverages"],
      items: []
    })
  },
  {
    id: "hospitality_rooms",
    label: "Rooms, Suites & Facilities",
    shortLabel: "Rooms",
    description: "Manage room types, nightly rate notes, occupancy, guest facilities, and accommodation photos.",
    sectionAnchor: "module-rooms",
    categories: ["hotels", "lodges", "guesthouse", "hospitality", "bnb", "resort"],
    dataKey: "hospitalityRooms",
    defaultData: () => ({
      facilities: ["Complimentary Wi-Fi", "Secure Parking", "Daily Breakfast Option"],
      rooms: []
    })
  },
  {
    id: "school_academics",
    label: "Admissions, Programmes & Notices",
    shortLabel: "School Info",
    description: "Publish admissions criteria, academic programmes, term notices, and school announcements.",
    sectionAnchor: "module-school",
    categories: ["schools", "academy", "college", "education", "training", "preschool"],
    dataKey: "schoolAcademics",
    defaultData: () => ({
      admissionsInfo: "Admissions enquiries are welcome year-round. Contact our admissions office for registration forms and prospectus details.",
      admissionsOpen: true,
      applicationDeadline: "",
      programmes: [],
      notices: []
    })
  },
  {
    id: "retail_catalog",
    label: "Product Catalogue & Pricing",
    shortLabel: "Products",
    description: "Manage retail product listings, categories, prices, stock availability badges, and item photos.",
    sectionAnchor: "module-catalog",
    categories: ["retailers", "boutique", "store", "shop", "car dealerships", "auto sales", "pharmacy"],
    dataKey: "retailCatalog",
    defaultData: () => ({
      categories: ["Featured", "Popular Items", "New Arrivals"],
      products: []
    })
  },
  {
    id: "construction_portfolio",
    label: "Completed Projects & Portfolio",
    shortLabel: "Projects",
    description: "Showcase completed builds, locations, project scopes, client sectors, and site galleries.",
    sectionAnchor: "module-projects",
    categories: ["construction", "civil works", "engineering", "contractors", "printers", "sign companies", "architecture"],
    dataKey: "constructionPortfolio",
    defaultData: () => ({
      projects: []
    })
  },
  {
    id: "team_profiles",
    label: "Practitioner & Team Profiles",
    shortLabel: "Team",
    description: "Highlight qualified team members, practitioners, credentials, roles, and professional bios.",
    sectionAnchor: "module-team",
    categories: [
      "lawyers",
      "legal",
      "medical practices",
      "healthcare",
      "clinic",
      "dental",
      "accountants",
      "real estate",
      "graphic designers",
      "photographers",
      "social media managers",
      "it technicians",
      "marketing agencies",
      "event planners",
      "branding companies",
      "salons",
      "funeral businesses"
    ],
    dataKey: "teamProfiles",
    defaultData: () => ({
      members: []
    })
  },
  {
    id: "tourism_tours",
    label: "Destinations, Tours & Activities",
    shortLabel: "Tours",
    description: "Manage tour itineraries, destination highlights, trip durations, and travel information.",
    sectionAnchor: "module-tours",
    categories: ["tour operators", "tourism", "travel", "safari", "adventures"],
    dataKey: "tourismTours",
    defaultData: () => ({
      destinations: [],
      tours: []
    })
  },
  {
    id: "operating_hours",
    label: "Opening & Operating Hours",
    shortLabel: "Hours",
    description: "Keep weekly opening times, holiday hours, and direct service availability up to date.",
    sectionAnchor: "module-hours",
    categories: ["*"],
    dataKey: "operatingHours",
    defaultData: () => ({
      timezoneNote: "Local Business Time",
      emergencyContactNote: "",
      schedule: DEFAULT_WEEKLY_SCHEDULE.map((row) => ({ ...row }))
    })
  }
];

const customModuleRegistry = new Map<string, CmsModuleDefinition>();

/**
 * Extensibility API: Allows new categories or industry modules to register without rebuilding the CMS.
 */
export function registerCustomCmsModule(definition: CmsModuleDefinition): void {
  if (!definition || !definition.id) return;
  customModuleRegistry.set(definition.id, definition);
}

export function getAllRegisteredCmsModules(): CmsModuleDefinition[] {
  return [...BUILTIN_CMS_MODULES, ...Array.from(customModuleRegistry.values())];
}

export function getCmsModuleDefinition(moduleId: string): CmsModuleDefinition | undefined {
  return getAllRegisteredCmsModules().find((m) => m.id === moduleId);
}

/**
 * Maps any SiteScout business category (or custom category string) to matching category-specific CMS modules.
 */
export function resolveDefaultModulesForCategory(category?: string): CmsModuleId[] {
  const norm = String(category || "").trim().toLowerCase();
  const matched: CmsModuleId[] = [];
  const allModules = getAllRegisteredCmsModules();

  for (const mod of allModules) {
    if (mod.categories.includes("*")) continue;
    const isHit = mod.categories.some((keyword) => {
      const k = keyword.toLowerCase();
      return norm === k || norm.includes(k) || k.includes(norm);
    });
    if (isHit && norm.length > 0) {
      matched.push(mod.id);
    }
  }

  // Fallback for general trades, mechanics, agriculture, transport, cleaning, security when no primary niche matched
  if (matched.length === 0 && norm.length > 0) {
    if (/hotel|lodge|inn|villa|resort|guest\s*house|bnb/i.test(norm)) {
      matched.push("hospitality_rooms");
    } else if (/school|college|academy|university|training|pre-?school|kindergarten/i.test(norm)) {
      matched.push("school_academics");
    } else if (/restaurant|cafe|bistro|cater|bakery|diner|food|eatery|pizza|grill/i.test(norm)) {
      matched.push("restaurant_menu");
    } else if (/retail|shop|store|boutique|dealer|supermarket|pharmacy|hardware/i.test(norm)) {
      matched.push("retail_catalog");
    } else if (/construct|build|civil|plumb|electric|solar|roof|contract|print|sign/i.test(norm)) {
      matched.push("construction_portfolio");
    } else if (/tour|safari|travel|excursion|expedition|guide/i.test(norm)) {
      matched.push("tourism_tours");
    } else if (/clinic|medical|doctor|dental|health|physio|hospital|vet|optom/i.test(norm)) {
      matched.push("team_profiles");
    } else if (/law|legal|account|consult|agency|design|photo|marketing|event|salon|barber|spa/i.test(norm)) {
      matched.push("team_profiles");
    }
  }

  // Every business benefits from operating hours management
  if (!matched.includes("operating_hours")) {
    matched.push("operating_hours");
  }

  return matched;
}

/**
 * Resolves ONLY the active modules to show in the CMS for a given website.
 * Respects assigned category AND explicit owner enable/disable toggles.
 */
export function getEnabledModulesForSite(site: GeneratedSite): CmsModuleDefinition[] {
  const cms = site.cmsState;
  const assignedCat = cms?.assignedCategory || site.category || "";
  const baseDefaults = resolveDefaultModulesForCategory(assignedCat);
  const disabledSet = new Set((cms?.disabledModules || []).map((m) => String(m)));

  const configuredIds =
    Array.isArray(cms?.enabledModules) && cms.enabledModules.length > 0
      ? cms.enabledModules
      : baseDefaults;

  const activeIds = configuredIds.filter((id) => !disabledSet.has(id));
  const definitions: CmsModuleDefinition[] = [];

  for (const id of activeIds) {
    const built = getCmsModuleDefinition(id);
    if (built) {
      definitions.push(built);
    } else if (cms?.categoryData?.customModules?.[id]) {
      const customMod = cms.categoryData.customModules[id];
      definitions.push({
        id,
        label: customMod.moduleLabel || id,
        shortLabel: customMod.moduleLabel || id,
        description: `Custom module configured for ${assignedCat || site.category}.`,
        sectionAnchor: `module-custom-${id}`,
        categories: [assignedCat || "*"],
        dataKey: "customModules",
        defaultData: () => ({ moduleLabel: customMod.moduleLabel || id, entries: [] })
      });
    }
  }

  return definitions;
}

export function buildDefaultPagesForSite(site: Partial<GeneratedSite>): CmsPageEntry[] {
  const name = site.businessName || "Our Business";
  return [
    {
      id: "home",
      slug: "home",
      title: "Home",
      headline: site.hero?.title || `Welcome to ${name}`,
      summary: site.hero?.subtitle || "Primary landing page with headline, highlights, and direct call to action.",
      visible: true,
      isCore: true
    },
    {
      id: "about",
      slug: "about",
      title: "About",
      headline: site.about?.title || `About ${name}`,
      summary: site.about?.mission || "Business story, values, and commitment to clients.",
      visible: true,
      isCore: true
    },
    {
      id: "services",
      slug: "services",
      title: "Services & Offerings",
      headline: "Our Services",
      summary: "Structured list of core offerings, specialty modules, and quote options.",
      visible: true,
      isCore: true
    },
    {
      id: "gallery",
      slug: "gallery",
      title: "Gallery",
      headline: "Photo Gallery",
      summary: "Visual showcase of work, facilities, products, or dining highlights.",
      visible: true,
      isCore: false
    },
    {
      id: "contact",
      slug: "contact",
      title: "Contact",
      headline: site.contactPage?.title || "Contact Us",
      summary: site.contactPage?.description || "Enquiry form, WhatsApp contact, phone numbers, and street address.",
      visible: true,
      isCore: true
    }
  ];
}

export function createSnapshotFromSite(site: GeneratedSite, actorLabel?: string): CmsContentSnapshot {
  const cms = site.cmsState;
  const now = new Date().toISOString();
  return {
    businessName: site.businessName || "",
    phone: site.phone || "",
    address: site.address || "",
    whatsappMessage: site.whatsappMessage || "",
    hero: { ...(site.hero || { title: "", subtitle: "", ctaPrimary: "", ctaSecondary: "" }) },
    about: { ...(site.about || { title: "", history: "", mission: "", pitch: "" }) },
    services: Array.isArray(site.services) ? site.services.map((s) => ({ ...s })) : [],
    gallery: Array.isArray(site.gallery) ? site.gallery.map((g) => ({ ...g })) : [],
    contactPage: {
      title: site.contactPage?.title || "Contact Us",
      description: site.contactPage?.description || "",
      email: site.contactPage?.email || site.email || ""
    },
    seo: {
      title: site.seo?.title || site.businessName || "",
      description: site.seo?.description || "",
      keywords: site.seo?.keywords || "",
      ogTitle: site.seo?.ogTitle,
      ogDescription: site.seo?.ogDescription,
      ogImage: site.seo?.ogImage
    },
    announcement: site.announcement ? { ...site.announcement } : undefined,
    pages:
      Array.isArray(cms?.pages) && cms.pages.length > 0
        ? cms.pages.map((p) => ({ ...p }))
        : buildDefaultPagesForSite(site),
    categoryData: cms?.categoryData
      ? JSON.parse(JSON.stringify(cms.categoryData))
      : buildInitialCategoryData(cms?.assignedCategory || site.category),
    updatedAt: site.updatedAt || now,
    updatedBy: actorLabel || site.clientPortalConfig?.lastClientEditBy || "System"
  };
}

export function buildInitialCategoryData(category?: string): CmsCategoryModuleData {
  const moduleIds = resolveDefaultModulesForCategory(category);
  const categoryData: CmsCategoryModuleData = {};
  for (const modId of moduleIds) {
    const def = getCmsModuleDefinition(modId);
    if (def && def.dataKey !== "customModules") {
      (categoryData as Record<string, any>)[def.dataKey] = def.defaultData();
    }
  }
  return categoryData;
}

export function ensureSiteCmsState(site: GeneratedSite): GeneratedSite {
  const assignedCategory = site.cmsState?.assignedCategory || site.category || "Professional Services";
  const defaultModules = resolveDefaultModulesForCategory(assignedCategory);
  const existing = site.cmsState;

  const mergedCategoryData: CmsCategoryModuleData = {
    ...buildInitialCategoryData(assignedCategory),
    ...(existing?.categoryData || {})
  };

  const baselinePages =
    existing?.pages && existing.pages.length > 0 ? existing.pages : buildDefaultPagesForSite(site);

  const initialPublished: CmsPublishedSnapshot = existing?.publishedSnapshot || {
    ...createSnapshotFromSite({
      ...site,
      cmsState: {
        ...(existing || ({} as CmsWebsiteState)),
        assignedCategory,
        enabledModules: existing?.enabledModules || defaultModules,
        restrictedSections: existing?.restrictedSections || [],
        accessStatus: existing?.accessStatus || "ACTIVE",
        pages: baselinePages,
        categoryData: mergedCategoryData,
        mediaLibrary: existing?.mediaLibrary || [],
        activityLog: existing?.activityLog || []
      }
    }),
    publishedAt: site.publishing?.lastPublished || site.updatedAt || new Date().toISOString(),
    publishedBy: site.ownerId || site.userId || "Owner",
    publishedVersion: existing?.publishedVersion || site.currentVersion || site.version || 1
  };

  const draftSnapshot: CmsContentSnapshot = existing?.draftSnapshot || {
    ...createSnapshotFromSite({
      ...site,
      cmsState: {
        ...(existing || ({} as CmsWebsiteState)),
        assignedCategory,
        enabledModules: existing?.enabledModules || defaultModules,
        restrictedSections: existing?.restrictedSections || [],
        accessStatus: existing?.accessStatus || "ACTIVE",
        pages: baselinePages,
        categoryData: mergedCategoryData,
        mediaLibrary: existing?.mediaLibrary || [],
        activityLog: existing?.activityLog || []
      }
    })
  };

  // Populate initial media library from existing hero/about/gallery assets without duplicating URLs
  const existingMedia: CmsMediaAsset[] = Array.isArray(existing?.mediaLibrary)
    ? [...existing.mediaLibrary]
    : [];
  if (existingMedia.length === 0) {
    const seenUrls = new Set<string>();
    const addSeedMedia = (url: string | undefined, folder: CmsMediaFolder, label: string, idx: number) => {
      const clean = (url || "").trim();
      if (!clean || clean.startsWith("data:image/svg+xml") || seenUrls.has(clean)) return;
      seenUrls.add(clean);
      existingMedia.push({
        id: `media_seed_${folder}_${idx}`,
        url: clean,
        fileName: `${folder}-${idx + 1}.jpg`,
        fileType: "image/jpeg",
        fileSize: 0,
        hashSha256: computeDeterministicHash(clean),
        folder,
        alt: label,
        uploadedAt: site.createdAt || new Date().toISOString(),
        uploadedBy: "Initial Site Build"
      });
    };
    addSeedMedia(site.hero?.imageUrl, "hero", `${site.businessName} Hero`, 0);
    addSeedMedia(site.about?.imageUrl, "general", `${site.businessName} About`, 1);
    (site.gallery || []).forEach((g, idx) => addSeedMedia(g.url, "gallery", g.alt || `Gallery ${idx + 1}`, idx));
  }

  const nextCmsState: CmsWebsiteState = {
    assignedCategory,
    enabledModules:
      Array.isArray(existing?.enabledModules) && existing.enabledModules.length > 0
        ? existing.enabledModules
        : defaultModules,
    disabledModules: Array.isArray(existing?.disabledModules) ? existing.disabledModules : [],
    restrictedSections: Array.isArray(existing?.restrictedSections) ? existing.restrictedSections : [],
    accessStatus: existing?.accessStatus || "ACTIVE",
    suspendedReason: existing?.suspendedReason,
    suspendedAt: existing?.suspendedAt,
    suspendedBy: existing?.suspendedBy,
    pages: baselinePages,
    categoryData: mergedCategoryData,
    mediaLibrary: existingMedia,
    activityLog: Array.isArray(existing?.activityLog) ? existing.activityLog : [],
    draftSnapshot,
    publishedSnapshot: initialPublished,
    publishedVersion: existing?.publishedVersion || initialPublished.publishedVersion,
    publishedAt: existing?.publishedAt || initialPublished.publishedAt,
    publishedBy: existing?.publishedBy || initialPublished.publishedBy,
    lastDraftSavedAt: existing?.lastDraftSavedAt,
    lastDraftSavedBy: existing?.lastDraftSavedBy,
    hasUnpublishedChanges: Boolean(existing?.hasUnpublishedChanges)
  };

  return {
    ...site,
    cmsState: nextCmsState
  };
}

/**
 * Applies the currently live publishedSnapshot onto a GeneratedSite clone for public rendering
 * so unpublished draft edits NEVER leak to public visitors before explicit publish confirmation.
 */
export function resolvePublishedSiteProjection(site: GeneratedSite): GeneratedSite {
  const pub = site.cmsState?.publishedSnapshot;
  if (!pub) return site;
  return {
    ...site,
    businessName: pub.businessName || site.businessName,
    phone: pub.phone ?? site.phone,
    address: pub.address ?? site.address,
    whatsappMessage: pub.whatsappMessage ?? site.whatsappMessage,
    hero: pub.hero ? { ...site.hero, ...pub.hero } : site.hero,
    about: pub.about ? { ...site.about, ...pub.about } : site.about,
    services: Array.isArray(pub.services) ? pub.services : site.services,
    gallery: Array.isArray(pub.gallery) ? pub.gallery : site.gallery,
    contactPage: pub.contactPage ? { ...site.contactPage, ...pub.contactPage } : site.contactPage,
    seo: pub.seo ? { ...site.seo, ...pub.seo } : site.seo,
    announcement: pub.announcement,
    cmsState: site.cmsState
      ? {
          ...site.cmsState,
          pages: pub.pages || site.cmsState.pages,
          categoryData: pub.categoryData || site.cmsState.categoryData
        }
      : undefined
  };
}

/**
 * Domain & Hosting Separation Guardrail:
 * Removes sensitive hosting infrastructure costs, domain registrar records, internal CRM metrics,
 * and authentication internals before sending a site payload to the Client CMS UI.
 */
export function sanitizeSiteForClientCms(site: GeneratedSite): GeneratedSite {
  const initialized = ensureSiteCmsState(site);
  const clone: Record<string, any> = JSON.parse(JSON.stringify(initialized));
  delete clone.hostingOperations;
  delete clone.financialLedger;
  delete clone.commercialDocuments;
  delete clone.presence;
  delete clone.deficits;
  delete clone.opportunityScore;
  delete clone.salesStage;
  delete clone.salesStatus;
  if (clone.publishing) {
    clone.publishing = {
      status: clone.publishing.status,
      sslActive: clone.publishing.sslActive,
      lastPublished: clone.publishing.lastPublished,
      customDomain: clone.publishing.customDomain
    };
  }
  return clone as GeneratedSite;
}

export interface ClientCmsDraftPatch {
  businessName?: string;
  phone?: string;
  address?: string;
  whatsappMessage?: string;
  hero?: Partial<GeneratedSite["hero"]>;
  about?: Partial<GeneratedSite["about"]>;
  services?: GeneratedSite["services"];
  gallery?: GeneratedSite["gallery"];
  contactPage?: Partial<GeneratedSite["contactPage"]>;
  seo?: Partial<GeneratedSite["seo"]>;
  announcement?: GeneratedSite["announcement"];
  pages?: CmsPageEntry[];
  categoryData?: Partial<CmsCategoryModuleData>;
  mediaLibrary?: CmsMediaAsset[];
  // Protected keys that might be maliciously sent in payload:
  [key: string]: any;
}

const CMS_RESTRICTED_INFRA_KEYS = [
  ...LOCKED_LAYOUT_DESIGN_KEYS,
  "hostingOperations",
  "publishing",
  "clientPortalConfig",
  "salesStatus",
  "salesStage",
  "financialLedger",
  "commercialDocuments",
  "accessStatus",
  "restrictedSections",
  "enabledModules",
  "disabledModules",
  "assignedCategory"
];

export interface CmsDraftSaveResult {
  success: boolean;
  statusCode: number;
  site?: GeneratedSite;
  strippedProtectedFields: string[];
  blockedSections: string[];
  error?: string;
}

function appendActivityLog(
  existing: CmsActivityEntry[] | undefined,
  entry: Omit<CmsActivityEntry, "id" | "timestamp">
): CmsActivityEntry[] {
  const list = Array.isArray(existing) ? existing : [];
  const next: CmsActivityEntry = {
    ...entry,
    id: `cms_act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString()
  };
  return [next, ...list].slice(0, 120);
}

/**
 * Step 1–2 of EDIT → SAVE DRAFT → PREVIEW → CONFIRM → PUBLISH:
 * Validates client ownership & active access status, enforces structural/design & owner section boundaries,
 * and saves exclusively into `cmsState.draftSnapshot` without mutating the live `publishedSnapshot`.
 */
export function saveClientCmsDraft(
  currentSite: GeneratedSite,
  rawPatch: ClientCmsDraftPatch,
  actor: ClientActorIdentity,
  options?: { isAutosave?: boolean; changeSummary?: string }
): CmsDraftSaveResult {
  const preparedSite = ensureSiteCmsState(currentSite);
  const cms = preparedSite.cmsState!;
  const isOwnerOrAdmin = actor.role === "admin" || actor.role === "owner";

  // 1. Check suspension boundary (owner/admin can assist even if suspended, clients are blocked with 403)
  if (!isOwnerOrAdmin && cms.accessStatus === "SUSPENDED") {
    return {
      success: false,
      statusCode: 403,
      strippedProtectedFields: [],
      blockedSections: [],
      error: cms.suspendedReason
        ? `Website access suspended: ${cms.suspendedReason}. Please contact your SiteScout administrator.`
        : "Website CMS access is temporarily suspended. Please contact your SiteScout administrator."
    };
  }

  // 2. Ownership verification
  const ownership = verifyClientSiteOwnership(preparedSite, actor);
  if (!ownership.authorized) {
    return {
      success: false,
      statusCode: ownership.statusCode,
      strippedProtectedFields: [],
      blockedSections: [],
      error: ownership.reason || "Ownership verification failed."
    };
  }

  // 3. Detect & strip locked structural, design, auth, and hosting keys
  const strippedProtectedFields: string[] = [];
  for (const key of CMS_RESTRICTED_INFRA_KEYS) {
    if (rawPatch && rawPatch[key] !== undefined) {
      strippedProtectedFields.push(key);
    }
  }
  if (rawPatch?.cmsState !== undefined) {
    strippedProtectedFields.push("cmsState");
  }

  // 4. Enforce owner-configured restrictedSections for client editors
  const restricted = new Set(cms.restrictedSections || []);
  const blockedSections: string[] = [];
  const checkSectionAllowed = (sec: string, present: boolean): boolean => {
    if (!present) return false;
    if (!isOwnerOrAdmin && restricted.has(sec)) {
      blockedSections.push(sec);
      return false;
    }
    return true;
  };

  const baseDraft = cms.draftSnapshot || createSnapshotFromSite(preparedSite);
  const nextDraft: CmsContentSnapshot = JSON.parse(JSON.stringify(baseDraft));

  if (checkSectionAllowed("content", typeof rawPatch.businessName === "string" && rawPatch.businessName.trim().length > 0)) {
    nextDraft.businessName = rawPatch.businessName!.trim();
  }
  if (checkSectionAllowed("content", rawPatch.hero !== undefined && typeof rawPatch.hero === "object")) {
    nextDraft.hero = {
      ...nextDraft.hero,
      ...(typeof rawPatch.hero?.title === "string" ? { title: rawPatch.hero.title.trim() } : {}),
      ...(typeof rawPatch.hero?.subtitle === "string" ? { subtitle: rawPatch.hero.subtitle.trim() } : {}),
      ...(typeof rawPatch.hero?.ctaPrimary === "string" ? { ctaPrimary: rawPatch.hero.ctaPrimary.trim() } : {}),
      ...(typeof rawPatch.hero?.ctaSecondary === "string" ? { ctaSecondary: rawPatch.hero.ctaSecondary.trim() } : {}),
      ...(typeof rawPatch.hero?.imageUrl === "string" ? { imageUrl: rawPatch.hero.imageUrl.trim() } : {})
    };
  }
  if (checkSectionAllowed("content", rawPatch.about !== undefined && typeof rawPatch.about === "object")) {
    nextDraft.about = {
      ...nextDraft.about,
      ...(typeof rawPatch.about?.title === "string" ? { title: rawPatch.about.title.trim() } : {}),
      ...(typeof rawPatch.about?.history === "string" ? { history: rawPatch.about.history.trim() } : {}),
      ...(typeof rawPatch.about?.mission === "string" ? { mission: rawPatch.about.mission.trim() } : {}),
      ...(typeof rawPatch.about?.pitch === "string" ? { pitch: rawPatch.about.pitch.trim() } : {}),
      ...(typeof rawPatch.about?.imageUrl === "string" ? { imageUrl: rawPatch.about.imageUrl.trim() } : {})
    };
  }
  if (checkSectionAllowed("announcement", rawPatch.announcement !== undefined && typeof rawPatch.announcement === "object")) {
    nextDraft.announcement = {
      title: String(rawPatch.announcement?.title || "").trim(),
      message: String(rawPatch.announcement?.message || "").trim(),
      active: Boolean(rawPatch.announcement?.active),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.email || actor.uid || "Client"
    };
  }
  if (checkSectionAllowed("contact", typeof rawPatch.phone === "string")) {
    nextDraft.phone = rawPatch.phone!.trim();
  }
  if (checkSectionAllowed("contact", typeof rawPatch.address === "string")) {
    nextDraft.address = rawPatch.address!.trim();
  }
  if (checkSectionAllowed("contact", typeof rawPatch.whatsappMessage === "string")) {
    nextDraft.whatsappMessage = rawPatch.whatsappMessage!.trim();
  }
  if (checkSectionAllowed("contact", rawPatch.contactPage !== undefined && typeof rawPatch.contactPage === "object")) {
    nextDraft.contactPage = {
      ...nextDraft.contactPage,
      ...(typeof rawPatch.contactPage?.title === "string" ? { title: rawPatch.contactPage.title.trim() } : {}),
      ...(typeof rawPatch.contactPage?.description === "string" ? { description: rawPatch.contactPage.description.trim() } : {}),
      ...(typeof rawPatch.contactPage?.email === "string" ? { email: rawPatch.contactPage.email.trim() } : {})
    };
  }
  if (checkSectionAllowed("services", Array.isArray(rawPatch.services))) {
    nextDraft.services = rawPatch.services!.map((s) => ({
      ...s,
      title: String(s?.title || "").trim(),
      description: String(s?.description || "").trim(),
      price: s?.price !== undefined ? String(s.price).trim() : "",
      imageUrl: typeof s?.imageUrl === "string" ? s.imageUrl.trim() : undefined
    }));
  }
  if (checkSectionAllowed("media", Array.isArray(rawPatch.gallery))) {
    nextDraft.gallery = rawPatch.gallery!
      .filter((g) => g && typeof g.url === "string" && g.url.trim().length > 0)
      .map((g) => ({
        ...g,
        url: g.url.trim(),
        alt: String(g.alt || nextDraft.businessName || "Gallery Photo").trim()
      }));
  }
  if (checkSectionAllowed("seo", rawPatch.seo !== undefined && typeof rawPatch.seo === "object")) {
    nextDraft.seo = {
      ...nextDraft.seo,
      ...(typeof rawPatch.seo?.title === "string" ? { title: rawPatch.seo.title.trim() } : {}),
      ...(typeof rawPatch.seo?.description === "string" ? { description: rawPatch.seo.description.trim() } : {}),
      ...(typeof rawPatch.seo?.keywords === "string" ? { keywords: rawPatch.seo.keywords.trim() } : {}),
      ...(typeof rawPatch.seo?.ogTitle === "string" ? { ogTitle: rawPatch.seo.ogTitle.trim() } : {}),
      ...(typeof rawPatch.seo?.ogDescription === "string" ? { ogDescription: rawPatch.seo.ogDescription.trim() } : {}),
      ...(typeof rawPatch.seo?.ogImage === "string" ? { ogImage: rawPatch.seo.ogImage.trim() } : {})
    };
  }
  if (checkSectionAllowed("pages", Array.isArray(rawPatch.pages))) {
    nextDraft.pages = rawPatch.pages!.map((p) => ({
      id: String(p.id || "").trim(),
      slug: String(p.slug || p.id || "").trim(),
      title: String(p.title || "").trim() || "Page",
      headline: typeof p.headline === "string" ? p.headline.trim() : undefined,
      summary: typeof p.summary === "string" ? p.summary.trim() : undefined,
      visible: Boolean(p.visible),
      isCore: Boolean(p.isCore),
      updatedAt: new Date().toISOString()
    }));
  }
  if (checkSectionAllowed("modules", rawPatch.categoryData !== undefined && typeof rawPatch.categoryData === "object")) {
    const enabledModSet = new Set(getEnabledModulesForSite(preparedSite).map((m) => m.dataKey));
    const currentCatData: Record<string, any> = { ...(nextDraft.categoryData || {}) };
    for (const [key, val] of Object.entries(rawPatch.categoryData || {})) {
      if (isOwnerOrAdmin || enabledModSet.has(key as any) || key === "customModules") {
        currentCatData[key] = val;
      } else {
        blockedSections.push(`module:${key}`);
      }
    }
    nextDraft.categoryData = currentCatData as CmsCategoryModuleData;
  }

  const now = new Date().toISOString();
  const actorLabel = actor.email || actor.uid || "Client User";
  nextDraft.updatedAt = now;
  nextDraft.updatedBy = actorLabel;

  let nextMediaLibrary = cms.mediaLibrary;
  if (checkSectionAllowed("media", Array.isArray(rawPatch.mediaLibrary))) {
    nextMediaLibrary = rawPatch.mediaLibrary!;
  }

  const nextActivity = appendActivityLog(cms.activityLog, {
    actor: actorLabel,
    actorRole: isOwnerOrAdmin ? (actor.role === "admin" ? "admin" : "owner") : "client",
    action: options?.isAutosave ? "AUTOSAVED" : "DRAFT_SAVED",
    summary:
      options?.changeSummary ||
      (options?.isAutosave
        ? "Autosaved draft edits (live site unchanged)."
        : "Saved draft updates (ready for preview & publishing)."),
    version: cms.publishedVersion || preparedSite.currentVersion || preparedSite.version || 1
  });

  const finalActivity =
    strippedProtectedFields.length > 0
      ? appendActivityLog(nextActivity, {
          actor: actorLabel,
          actorRole: isOwnerOrAdmin ? (actor.role === "admin" ? "admin" : "owner") : "client",
          action: "GUARDRAIL_STRIPPED",
          summary: `Protected design/architecture/hosting keys ignored: ${strippedProtectedFields.join(", ")}`
        })
      : nextActivity;

  const updatedSite: GeneratedSite = {
    ...preparedSite,
    clientPortalConfig: {
      ...preparedSite.clientPortalConfig,
      controlledEditEnabled: true,
      ownershipLocked: true,
      lastClientEditAt: now,
      lastClientEditBy: actorLabel
    },
    cmsState: {
      ...cms,
      pages: nextDraft.pages,
      categoryData: nextDraft.categoryData,
      mediaLibrary: nextMediaLibrary,
      draftSnapshot: nextDraft,
      // Explicitly keep live publishedSnapshot completely unchanged!
      publishedSnapshot: cms.publishedSnapshot,
      lastDraftSavedAt: now,
      lastDraftSavedBy: actorLabel,
      hasUnpublishedChanges: true,
      activityLog: finalActivity
    }
  };

  return {
    success: true,
    statusCode: 200,
    site: updatedSite,
    strippedProtectedFields,
    blockedSections
  };
}

export interface CmsPublishResult {
  success: boolean;
  statusCode: number;
  site?: GeneratedSite;
  publishedVersion?: number;
  publishedAt?: string;
  error?: string;
}

/**
 * Steps 4–5 of EDIT → SAVE DRAFT → PREVIEW → CONFIRM → PUBLISH:
 * Requires explicit confirmation, validates draft integrity BEFORE mutating live state,
 * promotes `draftSnapshot` into `publishedSnapshot` + live `GeneratedSite`, and preserves version history.
 * If validation fails, leaves the current live site completely intact.
 */
export function publishClientCmsDraft(
  currentSite: GeneratedSite,
  actor: ClientActorIdentity,
  options: { confirmed?: boolean; publishNote?: string } = {}
): CmsPublishResult {
  if (!options.confirmed) {
    return {
      success: false,
      statusCode: 400,
      error: "Explicit publishing confirmation is required before changes can go live."
    };
  }

  const preparedSite = ensureSiteCmsState(currentSite);
  const cms = preparedSite.cmsState!;
  const isOwnerOrAdmin = actor.role === "admin" || actor.role === "owner";

  if (!isOwnerOrAdmin && cms.accessStatus === "SUSPENDED") {
    return {
      success: false,
      statusCode: 403,
      error: "Website CMS access is suspended. Publishing is disabled until restored by your administrator."
    };
  }

  const ownership = verifyClientSiteOwnership(preparedSite, actor);
  if (!ownership.authorized) {
    return {
      success: false,
      statusCode: ownership.statusCode,
      error: ownership.reason || "Ownership verification failed."
    };
  }

  const draft = cms.draftSnapshot || createSnapshotFromSite(preparedSite);
  if (!draft.businessName || !draft.businessName.trim()) {
    return {
      success: false,
      statusCode: 400,
      error: "Cannot publish: Business name cannot be empty. Existing live website remains unchanged."
    };
  }

  const now = new Date().toISOString();
  const actorLabel = actor.email || actor.uid || "Client Owner";
  const nextPublishedVersion = (cms.publishedVersion || preparedSite.currentVersion || preparedSite.version || 1) + 1;

  // Apply content updates through existing version engine so versionHistory & snapshots stay unified
  const updatedViaVersioning = applyWebsiteUpdate(
    preparedSite,
    {
      isUserSupplied: true,
      businessName: draft.businessName,
      phone: draft.phone,
      address: draft.address,
      whatsappMessage: draft.whatsappMessage,
      hero: draft.hero,
      about: draft.about,
      services: draft.services,
      gallery: draft.gallery,
      contactPage: draft.contactPage,
      seo: draft.seo,
      announcement: draft.announcement
    },
    `CMS_PUBLISH:${actorLabel}`,
    options.publishNote || `Published CMS update (v${nextPublishedVersion})`
  );

  const publishedSnapshot: CmsPublishedSnapshot = {
    ...JSON.parse(JSON.stringify(draft)),
    updatedAt: now,
    updatedBy: actorLabel,
    publishedAt: now,
    publishedBy: actorLabel,
    publishedVersion: nextPublishedVersion
  };

  const finalSite: GeneratedSite = {
    ...updatedViaVersioning,
    isUserSupplied: true,
    deploymentStatus: "LIVE",
    publishing: {
      ...(updatedViaVersioning.publishing || {}),
      status: "published",
      lastPublished: now
    },
    cmsState: {
      ...cms,
      pages: draft.pages,
      categoryData: draft.categoryData,
      draftSnapshot: { ...draft, updatedAt: now, updatedBy: actorLabel },
      publishedSnapshot,
      publishedVersion: nextPublishedVersion,
      publishedAt: now,
      publishedBy: actorLabel,
      hasUnpublishedChanges: false,
      activityLog: appendActivityLog(cms.activityLog, {
        actor: actorLabel,
        actorRole: isOwnerOrAdmin ? (actor.role === "admin" ? "admin" : "owner") : "client",
        action: "PUBLISHED",
        summary: options.publishNote || `Published live website version v${nextPublishedVersion}.`,
        version: nextPublishedVersion
      })
    }
  };

  return {
    success: true,
    statusCode: 200,
    site: finalSite,
    publishedVersion: nextPublishedVersion,
    publishedAt: now
  };
}

/**
 * Restores a previous snapshot from versionHistory safely into Draft (or immediately Live if confirmed).
 */
export function restoreClientCmsVersion(
  currentSite: GeneratedSite,
  targetVersion: number,
  actor: ClientActorIdentity,
  options: { publishImmediately?: boolean } = {}
): CmsDraftSaveResult {
  const preparedSite = ensureSiteCmsState(currentSite);
  const cms = preparedSite.cmsState!;
  const isOwnerOrAdmin = actor.role === "admin" || actor.role === "owner";

  if (!isOwnerOrAdmin && cms.accessStatus === "SUSPENDED") {
    return {
      success: false,
      statusCode: 403,
      strippedProtectedFields: [],
      blockedSections: [],
      error: "Access suspended: version restoration is disabled."
    };
  }

  const ownership = verifyClientSiteOwnership(preparedSite, actor);
  if (!ownership.authorized) {
    return {
      success: false,
      statusCode: ownership.statusCode,
      strippedProtectedFields: [],
      blockedSections: [],
      error: ownership.reason
    };
  }

  try {
    const actorLabel = actor.email || actor.uid || "Client Owner";
    const rolledBack = restoreWebsiteVersion(preparedSite, targetVersion, `CMS_RESTORE:${actorLabel}`);
    const restoredSnapshot = createSnapshotFromSite(rolledBack, actorLabel);
    const now = new Date().toISOString();

    const restoredActivity = appendActivityLog(cms.activityLog, {
      actor: actorLabel,
      actorRole: isOwnerOrAdmin ? (actor.role === "admin" ? "admin" : "owner") : "client",
      action: "VERSION_RESTORED",
      summary: options.publishImmediately
        ? `Restored v${targetVersion} and published live.`
        : `Restored v${targetVersion} into draft for preview.`,
      version: targetVersion
    });

    if (options.publishImmediately) {
      const nextPubVer = (cms.publishedVersion || preparedSite.currentVersion || 1) + 1;
      const pubSnap: CmsPublishedSnapshot = {
        ...restoredSnapshot,
        publishedAt: now,
        publishedBy: actorLabel,
        publishedVersion: nextPubVer
      };
      return {
        success: true,
        statusCode: 200,
        strippedProtectedFields: [],
        blockedSections: [],
        site: {
          ...rolledBack,
          cmsState: {
            ...cms,
            draftSnapshot: restoredSnapshot,
            publishedSnapshot: pubSnap,
            publishedVersion: nextPubVer,
            publishedAt: now,
            publishedBy: actorLabel,
            hasUnpublishedChanges: false,
            activityLog: restoredActivity
          }
        }
      };
    }

    // Restore safely into draft without disrupting current live published website
    const liveBaseline = resolvePublishedSiteProjection(preparedSite);
    return {
      success: true,
      statusCode: 200,
      strippedProtectedFields: [],
      blockedSections: [],
      site: {
        ...liveBaseline,
        versionHistory: rolledBack.versionHistory,
        cmsState: {
          ...cms,
          draftSnapshot: restoredSnapshot,
          publishedSnapshot: cms.publishedSnapshot,
          lastDraftSavedAt: now,
          lastDraftSavedBy: actorLabel,
          hasUnpublishedChanges: true,
          activityLog: restoredActivity
        }
      }
    };
  } catch (err: any) {
    return {
      success: false,
      statusCode: 404,
      strippedProtectedFields: [],
      blockedSections: [],
      error: err?.message || "Target version snapshot not found."
    };
  }
}

export interface OwnerCmsConfigPatch {
  assignedCategory?: string;
  enabledModules?: string[];
  disabledModules?: string[];
  restrictedSections?: string[];
  accessStatus?: CmsAccessStatus;
  suspendedReason?: string;
  ownerEmail?: string;
  allowedEditorEmails?: string[];
  assignedClientUids?: string[];
  customModule?: {
    id: string;
    moduleLabel: string;
  };
}

/**
 * Owner-Only Administrative Configuration:
 * Enforces strict separation: only `admin` or verified agency `owner` roles may modify
 * assigned category, module availability, restricted sections, client ownership bindings, or access suspension.
 */
export function applyOwnerCmsConfiguration(
  currentSite: GeneratedSite,
  configPatch: OwnerCmsConfigPatch,
  actor: ClientActorIdentity
): { success: boolean; statusCode: number; site?: GeneratedSite; error?: string } {
  if (!actor || (!actor.uid && !actor.email)) {
    return { success: false, statusCode: 401, error: "Authentication required." };
  }
  if (actor.role !== "admin" && actor.role !== "owner") {
    return {
      success: false,
      statusCode: 403,
      error: "Forbidden: Only SiteScout AI owners or administrators can modify CMS configuration and client access."
    };
  }

  const preparedSite = ensureSiteCmsState(currentSite);
  const cms = preparedSite.cmsState!;
  const now = new Date().toISOString();
  const actorLabel = actor.email || actor.uid || "Owner";

  let nextCategory = cms.assignedCategory;
  let nextEnabledModules = [...cms.enabledModules];
  if (typeof configPatch.assignedCategory === "string" && configPatch.assignedCategory.trim()) {
    nextCategory = configPatch.assignedCategory.trim();
    if (!Array.isArray(configPatch.enabledModules)) {
      nextEnabledModules = resolveDefaultModulesForCategory(nextCategory);
    }
  }
  if (Array.isArray(configPatch.enabledModules)) {
    nextEnabledModules = Array.from(new Set(configPatch.enabledModules.map((m) => String(m).trim()).filter(Boolean)));
  }

  const nextDisabledModules = Array.isArray(configPatch.disabledModules)
    ? Array.from(new Set(configPatch.disabledModules.map((m) => String(m).trim()).filter(Boolean)))
    : cms.disabledModules || [];

  const nextRestricted = Array.isArray(configPatch.restrictedSections)
    ? Array.from(new Set(configPatch.restrictedSections.map((s) => String(s).trim()).filter(Boolean)))
    : cms.restrictedSections;

  const nextAccessStatus: CmsAccessStatus =
    configPatch.accessStatus === "SUSPENDED" || configPatch.accessStatus === "ACTIVE"
      ? configPatch.accessStatus
      : cms.accessStatus;

  const nextCategoryData: CmsCategoryModuleData = JSON.parse(JSON.stringify(cms.categoryData || {}));
  if (configPatch.customModule?.id && configPatch.customModule?.moduleLabel) {
    nextCategoryData.customModules = nextCategoryData.customModules || {};
    if (!nextCategoryData.customModules[configPatch.customModule.id]) {
      nextCategoryData.customModules[configPatch.customModule.id] = {
        moduleLabel: configPatch.customModule.moduleLabel.trim(),
        entries: []
      };
    } else {
      nextCategoryData.customModules[configPatch.customModule.id].moduleLabel = configPatch.customModule.moduleLabel.trim();
    }
    if (!nextEnabledModules.includes(configPatch.customModule.id)) {
      nextEnabledModules.push(configPatch.customModule.id);
    }
  }

  const nextPortalConfig = {
    ...(preparedSite.clientPortalConfig || {}),
    ...(configPatch.ownerEmail !== undefined ? { ownerEmail: configPatch.ownerEmail.trim().toLowerCase() } : {}),
    ...(Array.isArray(configPatch.allowedEditorEmails)
      ? {
          allowedEditorEmails: configPatch.allowedEditorEmails
            .map((e) => e.trim().toLowerCase())
            .filter(Boolean)
        }
      : {}),
    ...(Array.isArray(configPatch.assignedClientUids)
      ? {
          assignedClientUids: configPatch.assignedClientUids
            .map((u) => u.trim())
            .filter(Boolean)
        }
      : {}),
    controlledEditEnabled: true,
    ownershipLocked: true
  };

  let nextActivity = cms.activityLog;
  if (nextAccessStatus !== cms.accessStatus) {
    nextActivity = appendActivityLog(nextActivity, {
      actor: actorLabel,
      actorRole: actor.role === "admin" ? "admin" : "owner",
      action: nextAccessStatus === "SUSPENDED" ? "ACCESS_SUSPENDED" : "ACCESS_RESTORED",
      summary:
        nextAccessStatus === "SUSPENDED"
          ? `Client CMS access suspended.${configPatch.suspendedReason ? ` Reason: ${configPatch.suspendedReason}` : ""}`
          : "Client CMS access restored to ACTIVE."
    });
  } else {
    nextActivity = appendActivityLog(nextActivity, {
      actor: actorLabel,
      actorRole: actor.role === "admin" ? "admin" : "owner",
      action: "OWNER_CONFIG_UPDATED",
      summary: `Owner updated CMS settings (Category: ${nextCategory}, Modules: ${nextEnabledModules.join(", ")}).`
    });
  }

  const nextSite: GeneratedSite = {
    ...preparedSite,
    category: nextCategory,
    clientEmail: nextPortalConfig.ownerEmail || preparedSite.clientEmail,
    clientPortalConfig: nextPortalConfig,
    cmsState: {
      ...cms,
      assignedCategory: nextCategory,
      enabledModules: nextEnabledModules,
      disabledModules: nextDisabledModules,
      restrictedSections: nextRestricted,
      accessStatus: nextAccessStatus,
      suspendedReason: nextAccessStatus === "SUSPENDED" ? (configPatch.suspendedReason || cms.suspendedReason || "Administrative hold") : undefined,
      suspendedAt: nextAccessStatus === "SUSPENDED" ? (cms.suspendedAt || now) : undefined,
      suspendedBy: nextAccessStatus === "SUSPENDED" ? actorLabel : undefined,
      categoryData: nextCategoryData,
      activityLog: nextActivity
    }
  };

  return {
    success: true,
    statusCode: 200,
    site: nextSite
  };
}

// ============================================================================
// MEDIA LIBRARY VALIDATION & CONTENT-HASH DEDUPLICATION (SECTION 7)
// ============================================================================

export const ALLOWED_CMS_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp"
] as const;

export const MAX_CMS_MEDIA_SIZE_BYTES = 2 * 1024 * 1024; // 2MB max for HTTPS CDN references
export const MAX_CMS_DATA_URI_BYTES = 512 * 1024; // 512KB max for inline Data URIs so Firestore docs stay under 1MB

function decodeBase64Bytes(base64Payload: string): Uint8Array | null {
  try {
    const cleaned = base64Payload.replace(/\s+/g, "");
    if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
      return null;
    }
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(cleaned, "base64"));
    }
    if (typeof atob === "function") {
      const binary = atob(cleaned);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

function matchesRasterMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (!bytes || bytes.length < 12) return false;
  if (mimeType === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return (
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46 && // F
      bytes[8] === 0x57 && // W
      bytes[9] === 0x45 && // E
      bytes[10] === 0x42 && // B
      bytes[11] === 0x50 // P
    );
  }
  return false;
}

function isMatchingFileExtension(fileName: string, mimeType: string): boolean {
  const lower = fileName.toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx === -1) return true;
  const ext = lower.slice(dotIdx);
  if (ext === ".svg" || ext === ".svgz" || ext === ".html" || ext === ".htm") return false;
  if (mimeType === "image/jpeg") return ext === ".jpg" || ext === ".jpeg";
  if (mimeType === "image/png") return ext === ".png";
  if (mimeType === "image/webp") return ext === ".webp";
  return false;
}

/**
 * Deterministic portable FNV-1a / SHA-like fingerprint for browser + Node runtime parity
 * so uploaded media is deduplicated reliably by content bytes/URL before storing.
 */
export function computeDeterministicHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code + i);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `cms_${part1}${part2}_${input.length}`;
}

export interface MediaRegistrationInput {
  fileName: string;
  fileType: string;
  fileSize: number;
  urlOrDataUri: string;
  folder?: CmsMediaFolder;
  alt?: string;
  caption?: string;
}

export interface MediaRegistrationResult {
  success: boolean;
  statusCode: number;
  deduplicated?: boolean;
  asset?: CmsMediaAsset;
  mediaLibrary?: CmsMediaAsset[];
  error?: string;
}

export function validateAndRegisterCmsMedia(
  currentLibrary: CmsMediaAsset[],
  input: MediaRegistrationInput,
  uploadedBy: string
): MediaRegistrationResult {
  const fileName = String(input.fileName || "").trim();
  const rawType = String(input.fileType || "").trim().toLowerCase();
  const fileType = rawType === "image/jpg" ? "image/jpeg" : rawType;
  const fileSize = Number(input.fileSize || 0);
  const url = String(input.urlOrDataUri || "").trim();

  if (!fileName || fileName.includes("..") || fileName.includes("/") || fileName.includes("\\")) {
    return { success: false, statusCode: 400, error: "Invalid file name." };
  }
  if (/\.svgz?$/i.test(fileName) || fileType === "image/svg+xml" || /^data:image\/svg\+xml/i.test(url)) {
    return {
      success: false,
      statusCode: 400,
      error: "SVG files are disabled for security. Please upload a PNG, JPEG, or WebP raster image."
    };
  }
  if (!(ALLOWED_CMS_IMAGE_TYPES as readonly string[]).includes(fileType)) {
    return {
      success: false,
      statusCode: 400,
      error: `Unsupported image type '${fileType || "unknown"}'. Allowed formats: JPEG, PNG, WebP.`
    };
  }
  if (!isMatchingFileExtension(fileName, fileType)) {
    return {
      success: false,
      statusCode: 400,
      error: `File extension for '${fileName}' does not match declared MIME type '${fileType}'.`
    };
  }
  if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_CMS_MEDIA_SIZE_BYTES) {
    return {
      success: false,
      statusCode: 400,
      error: "Image file size must be greater than 0 bytes and at most 2MB."
    };
  }
  if (!url) {
    return {
      success: false,
      statusCode: 400,
      error: "Image URL or verified raster Data URI is required."
    };
  }

  if (/^data:/i.test(url)) {
    const match = url.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
      return {
        success: false,
        statusCode: 400,
        error: "Inline uploads must be base64-encoded JPEG, PNG, or WebP images."
      };
    }
    const dataMime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    if (dataMime !== fileType) {
      return {
        success: false,
        statusCode: 400,
        error: `Data URI type '${dataMime}' does not match declared MIME type '${fileType}'.`
      };
    }
    const decoded = decodeBase64Bytes(match[2]);
    if (!decoded || decoded.length === 0) {
      return {
        success: false,
        statusCode: 400,
        error: "Corrupted or unreadable base64 image payload."
      };
    }
    if (decoded.length > MAX_CMS_DATA_URI_BYTES || fileSize > MAX_CMS_DATA_URI_BYTES) {
      return {
        success: false,
        statusCode: 400,
        error: "Inline uploaded images must be 512KB or smaller. For larger photos up to 2MB, link a hosted HTTPS image URL."
      };
    }
    if (!matchesRasterMagicBytes(decoded, fileType)) {
      return {
        success: false,
        statusCode: 400,
        error: `Uploaded file bytes do not match a valid ${fileType} image header.`
      };
    }
  } else {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return {
        success: false,
        statusCode: 400,
        error: "Image URL must be a valid HTTPS URL or verified image Data URI."
      };
    }
    const isLocalHttp =
      parsedUrl.protocol === "http:" &&
      (parsedUrl.hostname === "localhost" || parsedUrl.hostname === "127.0.0.1");
    if (parsedUrl.protocol !== "https:" && !isLocalHttp) {
      return {
        success: false,
        statusCode: 400,
        error: "External image URLs must use HTTPS."
      };
    }
    if (/\.svgz?$/i.test(parsedUrl.pathname)) {
      return {
        success: false,
        statusCode: 400,
        error: "External SVG URLs are disabled for security. Please use JPEG, PNG, or WebP images."
      };
    }
  }

  const contentHash = computeDeterministicHash(url);
  const existingMatch = (currentLibrary || []).find((item) => item.hashSha256 === contentHash);
  if (existingMatch) {
    return {
      success: true,
      statusCode: 200,
      deduplicated: true,
      asset: existingMatch,
      mediaLibrary: currentLibrary
    };
  }

  const asset: CmsMediaAsset = {
    id: `media_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    url,
    fileName,
    fileType,
    fileSize,
    hashSha256: contentHash,
    folder: input.folder || "general",
    alt: input.alt?.trim() || fileName.replace(/\.[a-z0-9]+$/i, ""),
    caption: input.caption?.trim() || undefined,
    uploadedAt: new Date().toISOString(),
    uploadedBy
  };

  return {
    success: true,
    statusCode: 201,
    deduplicated: false,
    asset,
    mediaLibrary: [asset, ...(currentLibrary || [])]
  };
}
