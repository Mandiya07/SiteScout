import { doc, collection, getDocs, setDoc, deleteDoc } from "firebase/firestore";
import { auth, db } from "./firebase";
import {
  ClientPortalConfig,
  GeneratedSite,
  HostingOperationsRecord,
  PricingCalculator,
  SiteAnnouncement
} from "../types";
import {
  getActiveSessionUid,
  readScopedStorageJSON,
  writeScopedStorageJSON
} from "./persistenceSync";
import { applyWebsiteUpdate, restoreWebsiteVersion } from "./websiteVersioning";

export interface PackageDefinition {
  id: "development" | "hosting" | "administration";
  number: string;
  title: string;
  priceLabel: string;
  cadenceLabel: string;
  amount: number;
  currencySymbol: string;
  summary: string;
  items: string[];
}

export interface SafeguardDefinition {
  id: "controlled_editing" | "version_history" | "ownership_separation";
  number: string;
  title: string;
  description: string;
  enforcedMechanism: string;
}

export interface RecommendedPriceRow {
  id: "development" | "monthly_hosting" | "annual_hosting" | "domain_renewal";
  service: string;
  suggestedChargeLabel: string;
  amount: number;
  cadence: string;
  note: string;
}

export const SITESCOUT_RECOMMENDED_PRICING_TABLE: RecommendedPriceRow[] = [
  {
    id: "development",
    service: "Website development",
    suggestedChargeLabel: "E2,700 once-off",
    amount: 2700,
    cadence: "Once-off",
    note: "Includes up to 5 standard pages, Client Admin Panel, and first-year domain registration."
  },
  {
    id: "monthly_hosting",
    service: "Website hosting",
    suggestedChargeLabel: "E300/month",
    amount: 300,
    cadence: "Monthly (E3,600/year)",
    note: "Flexible monthly billing with hosting, SSL, uptime monitoring, support, and backups."
  },
  {
    id: "annual_hosting",
    service: "Annual hosting (prepaid)",
    suggestedChargeLabel: "E3,300/year",
    amount: 3300,
    cadence: "Annual (optional — saves E300)",
    note: "Optional prepaid discount compared with paying E300 monthly (E3,600/year)."
  },
  {
    id: "domain_renewal",
    service: "Domain renewal",
    suggestedChargeLabel: "E450/year",
    amount: 450,
    cadence: "Year 2+ (Year 1 included)",
    note: "Suggested starting price, kept separate from hosting and adjusted by actual domain extension & registrar renewal cost."
  }
];

export const SITESCOUT_STANDARD_PRICING: PricingCalculator = {
  packageName: "Website development (incl. Client Admin Panel)",
  packagePrice: 2700,
  hostingPrice: 300,
  hostingBillingCycle: "monthly",
  annualHostingPrice: 3300,
  domainRenewalPrice: 450,
  domainFirstYearIncluded: true,
  maintenancePrice: 0,
  domainPrice: 0,
  emailPrice: 0,
  seoPrice: 0,
  gbpOtpPrice: 0,
  logoPrice: 0,
  supportMonthlyPrice: 0,
  isRecurring: true
};

export const SITESCOUT_WEBSITE_PACKAGES: PackageDefinition[] = [
  {
    id: "development",
    number: "01",
    title: "Website development",
    priceLabel: "E2,700",
    cadenceLabel: "Once-off",
    amount: 2700,
    currencySymbol: "E",
    summary: "Complete launch build with first-year domain registration and self-service client administration included.",
    items: [
      "Professional website design.",
      "Up to 5 standard pages.",
      "Mobile-responsive layout.",
      "WhatsApp and contact form integration.",
      "Basic SEO setup.",
      "First-year domain registration (renewals separate from Year 2 at E450/yr starting rate).",
      "Client admin panel.",
      "Initial deployment and handover."
    ]
  },
  {
    id: "hosting",
    number: "02",
    title: "Hosting & technical support",
    priceLabel: "E300/month",
    cadenceLabel: "or E3,300/yr optional prepaid",
    amount: 300,
    currencySymbol: "E",
    summary: "Choose E300/month (E3,600/yr) or optional E3,300/year prepaid. Domain renewals stay separate for transparency.",
    items: [
      "Website hosting (E300/month or optional E3,300/year prepaid).",
      "SSL certificate.",
      "Website uptime monitoring.",
      "Technical troubleshooting.",
      "Hosting infrastructure maintenance.",
      "Technical assistance with website access.",
      "Basic backup and recovery arrangements."
    ]
  },
  {
    id: "administration",
    number: "03",
    title: "Client website administration",
    priceLabel: "Included",
    cadenceLabel: "Standard feature",
    amount: 0,
    currencySymbol: "E",
    summary: "Included on every website SiteScout AI creates so businesses can manage updates themselves.",
    items: [
      "Text and business information.",
      "Images and galleries.",
      "Services and products.",
      "Contact details.",
      "Announcements and selected website content."
    ]
  }
];

export const SITESCOUT_THREE_SAFEGUARDS: SafeguardDefinition[] = [
  {
    id: "controlled_editing",
    number: "01",
    title: "Controlled editing",
    description:
      "Clients can change approved content but cannot accidentally destroy the website layout or underlying design.",
    enforcedMechanism:
      "Schema allowlist permits business text, imagery, services, contacts, and announcements while locking layout section order, palette tokens, typography, and structural code."
  },
  {
    id: "version_history",
    number: "02",
    title: "Version history",
    description: "Every important change can be reversed.",
    enforcedMechanism:
      "Immutable snapshots record every material content update with author timestamp and 1-click rollback restoration."
  },
  {
    id: "ownership_separation",
    number: "03",
    title: "Ownership separation",
    description: "Each client can only access and edit their own website.",
    enforcedMechanism:
      "Explicit client identity binding verifies that only the assigned website owner or agency operator can read or edit that site."
  }
];

export interface ClientActorIdentity {
  email?: string | null;
  uid?: string | null;
  role?: "owner" | "client" | "admin";
}

export interface ClientOwnershipCheckResult {
  authorized: boolean;
  statusCode: number;
  reason?: string;
  assignedOwnerEmail?: string;
}

/**
 * Safeguard 3: Ownership Separation
 * Verifies whether the acting identity is permitted to access or edit a specific website.
 */
export function verifyClientSiteOwnership(
  site: GeneratedSite,
  actor?: ClientActorIdentity | null
): ClientOwnershipCheckResult {
  if (!site || !site.id) {
    return { authorized: false, statusCode: 404, reason: "Website record not found." };
  }
  if (!actor || (!actor.email && !actor.uid)) {
    return {
      authorized: false,
      statusCode: 401,
      reason: "Authentication required to access this client admin panel."
    };
  }

  const assignedOwnerEmail = (
    site.clientPortalConfig?.ownerEmail ||
    site.clientEmail ||
    site.contactPage?.email ||
    site.email ||
    ""
  )
    .trim()
    .toLowerCase();

  const allowedEmails = new Set<string>(
    [
      assignedOwnerEmail,
      ...(site.clientPortalConfig?.allowedEditorEmails || []).map((e) => e.trim().toLowerCase())
    ].filter(Boolean)
  );

  // Agency owner or system admin matching site owner UID can manage and preview
  const actorUid = (actor.uid || "").trim();
  const isAgencySiteOwner =
    Boolean(actorUid) &&
    ((site.userId && site.userId === actorUid) || (site.ownerId && site.ownerId === actorUid));

  if (actor.role === "admin" || (actor.role === "owner" && isAgencySiteOwner)) {
    return {
      authorized: true,
      statusCode: 200,
      assignedOwnerEmail: assignedOwnerEmail || undefined
    };
  }

  const assignedClientUids = new Set(
    (site.clientPortalConfig?.assignedClientUids || []).map((u) => u.trim()).filter(Boolean)
  );
  if (actorUid && assignedClientUids.has(actorUid)) {
    return {
      authorized: true,
      statusCode: 200,
      assignedOwnerEmail: assignedOwnerEmail || undefined
    };
  }

  const actorEmail = (actor.email || "").trim().toLowerCase();
  if (actorEmail && allowedEmails.size > 0 && allowedEmails.has(actorEmail)) {
    return {
      authorized: true,
      statusCode: 200,
      assignedOwnerEmail: assignedOwnerEmail || actorEmail
    };
  }

  // If no explicit client email has been bound yet and the authenticated workspace owner is configuring it:
  if (allowedEmails.size === 0 && isAgencySiteOwner) {
    return {
      authorized: true,
      statusCode: 200,
      assignedOwnerEmail: actorEmail || undefined
    };
  }

  return {
    authorized: false,
    statusCode: 403,
    assignedOwnerEmail: assignedOwnerEmail || undefined,
    reason: `Ownership separation blocked access: "${actorEmail || actorUid || "Unknown user"}" does not own "${site.businessName}".`
  };
}

export interface ClientControlledContentPatch {
  businessName?: string;
  phone?: string;
  address?: string;
  whatsappMessage?: string;
  hero?: {
    title?: string;
    subtitle?: string;
    ctaPrimary?: string;
    imageUrl?: string;
  };
  about?: {
    title?: string;
    history?: string;
    mission?: string;
    pitch?: string;
    imageUrl?: string;
  };
  services?: GeneratedSite["services"];
  gallery?: GeneratedSite["gallery"];
  contactPage?: {
    title?: string;
    description?: string;
    email?: string;
  };
  announcement?: SiteAnnouncement;
  clientPortalConfig?: Partial<ClientPortalConfig>;
  // Any structural fields passed in raw payload will be explicitly rejected/stripped
  sectionsOrder?: unknown;
  primaryColor?: unknown;
  secondaryColor?: unknown;
  accentColor?: unknown;
  backgroundColor?: unknown;
  textColor?: unknown;
  fontStyle?: unknown;
  logoType?: unknown;
  logoIcon?: unknown;
  userId?: unknown;
  ownerId?: unknown;
}

export const LOCKED_LAYOUT_DESIGN_KEYS = [
  "sectionsOrder",
  "primaryColor",
  "secondaryColor",
  "accentColor",
  "backgroundColor",
  "textColor",
  "fontStyle",
  "logoType",
  "logoIcon",
  "userId",
  "ownerId"
] as const;

export interface ControlledEditResult {
  success: boolean;
  statusCode: number;
  site?: GeneratedSite;
  strippedProtectedFields: string[];
  error?: string;
}

/**
 * Enforces all Three Safeguards simultaneously:
 * 1. Controlled editing (only approved client content changes; layout & design tokens stay locked)
 * 2. Version history (every important change records a reversible snapshot)
 * 3. Ownership separation (rejects unauthorized actors with 403)
 */
export function applyClientControlledContentUpdate(
  currentSite: GeneratedSite,
  rawPatch: ClientControlledContentPatch,
  actor: ClientActorIdentity,
  changeSummary?: string
): ControlledEditResult {
  const ownership = verifyClientSiteOwnership(currentSite, actor);
  if (!ownership.authorized) {
    return {
      success: false,
      statusCode: ownership.statusCode,
      strippedProtectedFields: [],
      error: ownership.reason
    };
  }

  const strippedProtectedFields: string[] = [];
  for (const lockedKey of LOCKED_LAYOUT_DESIGN_KEYS) {
    if ((rawPatch as Record<string, unknown>)[lockedKey] !== undefined) {
      strippedProtectedFields.push(lockedKey);
    }
  }

  const safeUpdates: Partial<GeneratedSite> = {};

  if (typeof rawPatch.businessName === "string" && rawPatch.businessName.trim()) {
    safeUpdates.businessName = rawPatch.businessName.trim();
  }
  if (typeof rawPatch.phone === "string") {
    safeUpdates.phone = rawPatch.phone.trim();
  }
  if (typeof rawPatch.address === "string") {
    safeUpdates.address = rawPatch.address.trim();
  }
  if (typeof rawPatch.whatsappMessage === "string") {
    safeUpdates.whatsappMessage = rawPatch.whatsappMessage.trim();
  }
  if (rawPatch.hero) {
    safeUpdates.hero = {
      ...currentSite.hero,
      ...(typeof rawPatch.hero.title === "string" ? { title: rawPatch.hero.title.trim() } : {}),
      ...(typeof rawPatch.hero.subtitle === "string" ? { subtitle: rawPatch.hero.subtitle.trim() } : {}),
      ...(typeof rawPatch.hero.ctaPrimary === "string" ? { ctaPrimary: rawPatch.hero.ctaPrimary.trim() } : {}),
      ...(typeof rawPatch.hero.imageUrl === "string" ? { imageUrl: rawPatch.hero.imageUrl.trim() } : {})
    };
  }
  if (rawPatch.about) {
    safeUpdates.about = {
      ...currentSite.about,
      ...(typeof rawPatch.about.title === "string" ? { title: rawPatch.about.title.trim() } : {}),
      ...(typeof rawPatch.about.history === "string" ? { history: rawPatch.about.history.trim() } : {}),
      ...(typeof rawPatch.about.mission === "string" ? { mission: rawPatch.about.mission.trim() } : {}),
      ...(typeof rawPatch.about.pitch === "string" ? { pitch: rawPatch.about.pitch.trim() } : {}),
      ...(typeof rawPatch.about.imageUrl === "string" ? { imageUrl: rawPatch.about.imageUrl.trim() } : {})
    };
  }
  if (Array.isArray(rawPatch.services)) {
    safeUpdates.services = rawPatch.services.map((s) => ({
      ...s,
      title: String(s.title || "").trim(),
      description: String(s.description || "").trim(),
      price: s.price ? String(s.price).trim() : undefined
    }));
  }
  if (Array.isArray(rawPatch.gallery)) {
    safeUpdates.gallery = rawPatch.gallery
      .filter((g) => g && typeof g.url === "string" && g.url.trim().length > 0)
      .map((g) => ({
        ...g,
        url: g.url.trim(),
        alt: String(g.alt || currentSite.businessName || "Business photo").trim()
      }));
  }
  if (rawPatch.contactPage) {
    safeUpdates.contactPage = {
      ...currentSite.contactPage,
      ...(typeof rawPatch.contactPage.title === "string" ? { title: rawPatch.contactPage.title.trim() } : {}),
      ...(typeof rawPatch.contactPage.description === "string"
        ? { description: rawPatch.contactPage.description.trim() }
        : {}),
      ...(typeof rawPatch.contactPage.email === "string" ? { email: rawPatch.contactPage.email.trim() } : {})
    };
  }
  if (rawPatch.announcement) {
    safeUpdates.announcement = {
      title: String(rawPatch.announcement.title || "").trim(),
      message: String(rawPatch.announcement.message || "").trim(),
      active: Boolean(rawPatch.announcement.active),
      updatedAt: new Date().toISOString(),
      updatedBy: actor.email || actor.uid || "Client"
    };
  }

  const editorLabel = actor.email || actor.uid || "Client Owner";
  safeUpdates.clientPortalConfig = {
    ...currentSite.clientPortalConfig,
    ...(rawPatch.clientPortalConfig || {}),
    controlledEditEnabled: true,
    ownershipLocked: true,
    lastClientEditAt: new Date().toISOString(),
    lastClientEditBy: editorLabel
  };

  const versioned = applyWebsiteUpdate(
    currentSite,
    safeUpdates,
    `CLIENT:${editorLabel}`,
    changeSummary || "Client Admin Panel update"
  );

  return {
    success: true,
    statusCode: 200,
    site: versioned,
    strippedProtectedFields
  };
}

/**
 * Reverses a website back to any recorded historical version after verifying ownership.
 */
export function rollbackClientSiteToVersion(
  currentSite: GeneratedSite,
  targetVersion: number,
  actor: ClientActorIdentity
): ControlledEditResult {
  const ownership = verifyClientSiteOwnership(currentSite, actor);
  if (!ownership.authorized) {
    return {
      success: false,
      statusCode: ownership.statusCode,
      strippedProtectedFields: [],
      error: ownership.reason
    };
  }

  try {
    const editorLabel = actor.email || actor.uid || "Client Owner";
    const rolledBack = restoreWebsiteVersion(currentSite, targetVersion, `CLIENT:${editorLabel}`);
    rolledBack.clientPortalConfig = {
      ...currentSite.clientPortalConfig,
      controlledEditEnabled: true,
      ownershipLocked: true,
      lastClientEditAt: new Date().toISOString(),
      lastClientEditBy: editorLabel
    };
    return {
      success: true,
      statusCode: 200,
      site: rolledBack,
      strippedProtectedFields: []
    };
  } catch (err: any) {
    return {
      success: false,
      statusCode: 404,
      strippedProtectedFields: [],
      error: err?.message || "Version rollback failed."
    };
  }
}

export interface HostingEconomicsInput {
  activeHostingClients: number;
  monthlyFeePerClient: number;
  annualDomainRenewalCostPerClient: number;
  monthlyHostingInfraTotal: number;
  supportHoursPerMonth: number;
  supportHourlyCost: number;
  monthlyBackupInfraTotal: number;
  uncollectedPercent: number;
}

export interface HostingEconomicsBreakdown {
  grossMonthlyRecurringRevenue: number;
  grossAnnualRecurringRevenue: number;
  collectedMonthlyRevenue: number;
  monthlyDomainRenewalReserve: number;
  monthlyHostingInfraTotal: number;
  monthlySupportTimeCost: number;
  monthlyBackupInfraTotal: number;
  monthlyCollectionLoss: number;
  totalMonthlyExpenses: number;
  netMonthlyProfit: number;
  netAnnualProfit: number;
  netMarginPercent: number;
}

export const DEFAULT_HOSTING_ECONOMICS_INPUT: HostingEconomicsInput = {
  activeHostingClients: 50,
  monthlyFeePerClient: 300,
  annualDomainRenewalCostPerClient: 280,
  monthlyHostingInfraTotal: 1650,
  supportHoursPerMonth: 12,
  supportHourlyCost: 150,
  monthlyBackupInfraTotal: 450,
  uncollectedPercent: 3
};

export function calculateHostingEconomics(input: HostingEconomicsInput): HostingEconomicsBreakdown {
  const clients = Math.max(0, Math.round(Number(input.activeHostingClients) || 0));
  const fee = Math.max(0, Number(input.monthlyFeePerClient) || 0);
  const grossMrr = clients * fee;
  const uncollectedRate = Math.min(100, Math.max(0, Number(input.uncollectedPercent) || 0)) / 100;
  const monthlyCollectionLoss = Math.round(grossMrr * uncollectedRate);
  const collectedMonthlyRevenue = grossMrr - monthlyCollectionLoss;

  const monthlyDomainRenewalReserve = Math.round(
    (clients * Math.max(0, Number(input.annualDomainRenewalCostPerClient) || 0)) / 12
  );
  const monthlyHostingInfraTotal = Math.max(0, Number(input.monthlyHostingInfraTotal) || 0);
  const monthlySupportTimeCost =
    Math.max(0, Number(input.supportHoursPerMonth) || 0) * Math.max(0, Number(input.supportHourlyCost) || 0);
  const monthlyBackupInfraTotal = Math.max(0, Number(input.monthlyBackupInfraTotal) || 0);

  const totalMonthlyExpenses =
    monthlyDomainRenewalReserve +
    monthlyHostingInfraTotal +
    monthlySupportTimeCost +
    monthlyBackupInfraTotal;

  const netMonthlyProfit = collectedMonthlyRevenue - totalMonthlyExpenses;
  const netMarginPercent =
    grossMrr > 0 ? Math.round((netMonthlyProfit / grossMrr) * 1000) / 10 : 0;

  return {
    grossMonthlyRecurringRevenue: grossMrr,
    grossAnnualRecurringRevenue: grossMrr * 12,
    collectedMonthlyRevenue,
    monthlyDomainRenewalReserve,
    monthlyHostingInfraTotal,
    monthlySupportTimeCost,
    monthlyBackupInfraTotal,
    monthlyCollectionLoss,
    totalMonthlyExpenses,
    netMonthlyProfit,
    netAnnualProfit: netMonthlyProfit * 12,
    netMarginPercent
  };
}

export interface CustomerLifecycleCostInput {
  developmentFee: number;
  monthlyHostingFee: number;
  annualPrepaidHostingFee: number;
  domainRenewalFee: number;
  firstYearDomainIncluded: boolean;
  hostingBillingCycle: "monthly" | "annual";
  optionalMonthlyExtras?: number;
  optionalOneOffExtras?: number;
}

export interface CustomerLifecycleCostBreakdown {
  annualHostingOnMonthlyPlan: number;
  annualHostingOnPrepaidPlan: number;
  annualPrepaidSavings: number;
  year1DomainFee: number;
  year2DomainFee: number;
  year1TotalMonthlyPlan: number;
  year1TotalAnnualPlan: number;
  year2PlusTotalMonthlyPlan: number;
  year2PlusTotalAnnualPlan: number;
  selectedYear1Total: number;
  selectedYear2PlusAnnualTotal: number;
}

export const DEFAULT_CUSTOMER_LIFECYCLE_INPUT: CustomerLifecycleCostInput = {
  developmentFee: 2700,
  monthlyHostingFee: 300,
  annualPrepaidHostingFee: 3300,
  domainRenewalFee: 450,
  firstYearDomainIncluded: true,
  hostingBillingCycle: "monthly",
  optionalMonthlyExtras: 0,
  optionalOneOffExtras: 0
};

export function calculateCustomerLifecycleCosts(
  input: CustomerLifecycleCostInput
): CustomerLifecycleCostBreakdown {
  const dev = Math.max(0, Number(input.developmentFee) || 0) + Math.max(0, Number(input.optionalOneOffExtras) || 0);
  const monthlyHost = Math.max(0, Number(input.monthlyHostingFee) || 0) + Math.max(0, Number(input.optionalMonthlyExtras) || 0);
  const annualPrepaid = Math.max(0, Number(input.annualPrepaidHostingFee) || 0) + Math.max(0, Number(input.optionalMonthlyExtras) || 0) * 12;
  const domainFee = Math.max(0, Number(input.domainRenewalFee) || 0);

  const annualHostingOnMonthlyPlan = monthlyHost * 12;
  const annualHostingOnPrepaidPlan = annualPrepaid;
  const annualPrepaidSavings = Math.max(0, annualHostingOnMonthlyPlan - annualHostingOnPrepaidPlan);

  const year1DomainFee = input.firstYearDomainIncluded ? 0 : domainFee;
  const year2DomainFee = domainFee;

  const year1TotalMonthlyPlan = dev + annualHostingOnMonthlyPlan + year1DomainFee;
  const year1TotalAnnualPlan = dev + annualHostingOnPrepaidPlan + year1DomainFee;

  const year2PlusTotalMonthlyPlan = annualHostingOnMonthlyPlan + year2DomainFee;
  const year2PlusTotalAnnualPlan = annualHostingOnPrepaidPlan + year2DomainFee;

  const isAnnual = input.hostingBillingCycle === "annual";
  return {
    annualHostingOnMonthlyPlan,
    annualHostingOnPrepaidPlan,
    annualPrepaidSavings,
    year1DomainFee,
    year2DomainFee,
    year1TotalMonthlyPlan,
    year1TotalAnnualPlan,
    year2PlusTotalMonthlyPlan,
    year2PlusTotalAnnualPlan,
    selectedYear1Total: isAnnual ? year1TotalAnnualPlan : year1TotalMonthlyPlan,
    selectedYear2PlusAnnualTotal: isAnnual ? year2PlusTotalAnnualPlan : year2PlusTotalMonthlyPlan
  };
}

export interface HostingClientLedgerEntry {
  id: string;
  userId?: string;
  ownerId?: string;
  siteId?: string;
  businessName: string;
  clientEmail?: string;
  domainName: string;
  domainRenewalDate: string;
  domainAnnualCost: number;
  billingCycle?: "monthly" | "annual";
  monthlyFee: number;
  annualFee?: number;
  hostingInfraCost: number;
  supportMinutesThisMonth: number;
  backupStatus: "VERIFIED" | "PENDING" | "OVERDUE";
  lastBackupAt: string;
  sslActive: boolean;
  uptimePercent: number;
  collectionStatus: "PAID" | "DUE" | "OVERDUE";
  updatedAt: string;
}

const HOSTING_LEDGER_STORAGE_KEY = "sitescout_hosting_ledger_v1";

export function buildDefaultHostingEntryFromSite(site: GeneratedSite, uid?: string | null): HostingClientLedgerEntry {
  const ops: HostingOperationsRecord = site.hostingOperations || {};
  const slug = (site.businessName || "client")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 24) || "client";
  const defaultRenewal = new Date(Date.now() + 335 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  return {
    id: `host_${site.id}`,
    userId: uid || site.userId,
    ownerId: uid || site.ownerId,
    siteId: site.id,
    businessName: site.businessName,
    clientEmail: site.clientPortalConfig?.ownerEmail || site.clientEmail || site.contactPage?.email || "",
    domainName: ops.domainName || site.publishing?.customDomain || `${slug}.co.sz`,
    domainRenewalDate: ops.domainRenewalDate || defaultRenewal,
    domainAnnualCost: ops.domainAnnualCost ?? 450,
    billingCycle: ops.billingCycle || site.proposal?.pricing?.hostingBillingCycle || "monthly",
    monthlyFee: ops.hostingMonthlyFee ?? 300,
    annualFee: ops.hostingAnnualFee ?? 3300,
    hostingInfraCost: ops.hostingInfrastructureCost ?? 35,
    supportMinutesThisMonth: ops.supportMinutesThisMonth ?? 15,
    backupStatus: ops.backupStatus || "VERIFIED",
    lastBackupAt: ops.lastBackupAt || new Date().toISOString().slice(0, 10),
    sslActive: ops.sslActive ?? site.publishing?.sslActive ?? true,
    uptimePercent: ops.uptimePercent ?? 99.9,
    collectionStatus: ops.collectionStatus || (site.paymentStatus === "PAID" ? "PAID" : "DUE"),
    updatedAt: site.updatedAt || new Date().toISOString()
  };
}

export async function loadHostingLedgerEntries(uid?: string | null): Promise<HostingClientLedgerEntry[]> {
  const activeUid = uid || getActiveSessionUid();
  if (!activeUid) return [];

  const localEntries = readScopedStorageJSON<HostingClientLedgerEntry[]>(HOSTING_LEDGER_STORAGE_KEY, activeUid);
  const list = Array.isArray(localEntries) ? localEntries : [];

  if (db && auth?.currentUser && auth.currentUser.uid === activeUid && !activeUid.startsWith("preview_")) {
    try {
      const snap = await getDocs(collection(db, "users", activeUid, "hostingLedger"));
      const remoteEntries: HostingClientLedgerEntry[] = [];
      snap.forEach((d) => {
        const data = d.data() as HostingClientLedgerEntry;
        if (data && data.id) remoteEntries.push(data);
      });
      if (remoteEntries.length > 0) {
        const mergedMap = new Map<string, HostingClientLedgerEntry>();
        for (const item of list) mergedMap.set(item.id, item);
        for (const item of remoteEntries) mergedMap.set(item.id, item);
        const merged = Array.from(mergedMap.values());
        writeScopedStorageJSON(HOSTING_LEDGER_STORAGE_KEY, merged, activeUid);
        return merged;
      }
    } catch {
      // Fall back to user-scoped local persistence cleanly
    }
  }

  return list;
}

export async function saveHostingLedgerEntry(
  entry: HostingClientLedgerEntry,
  uid?: string | null
): Promise<HostingClientLedgerEntry[]> {
  const activeUid = uid || getActiveSessionUid();
  if (!activeUid) return [];

  const scopedEntry: HostingClientLedgerEntry = {
    ...entry,
    userId: activeUid,
    ownerId: activeUid,
    updatedAt: new Date().toISOString()
  };

  const current = readScopedStorageJSON<HostingClientLedgerEntry[]>(HOSTING_LEDGER_STORAGE_KEY, activeUid);
  const existingList = Array.isArray(current) ? current : [];
  const next = [scopedEntry, ...existingList.filter((item) => item.id !== scopedEntry.id)];
  writeScopedStorageJSON(HOSTING_LEDGER_STORAGE_KEY, next, activeUid);

  if (db && auth?.currentUser && auth.currentUser.uid === activeUid && !activeUid.startsWith("preview_")) {
    try {
      await setDoc(doc(db, "users", activeUid, "hostingLedger", scopedEntry.id), scopedEntry, { merge: true });
    } catch {
      // Non-fatal offline fallback
    }
  }

  return next;
}

export async function deleteHostingLedgerEntry(
  entryId: string,
  uid?: string | null
): Promise<HostingClientLedgerEntry[]> {
  const activeUid = uid || getActiveSessionUid();
  if (!activeUid) return [];

  const current = readScopedStorageJSON<HostingClientLedgerEntry[]>(HOSTING_LEDGER_STORAGE_KEY, activeUid);
  const next = Array.isArray(current) ? current.filter((item) => item.id !== entryId) : [];
  writeScopedStorageJSON(HOSTING_LEDGER_STORAGE_KEY, next, activeUid);

  if (db && auth?.currentUser && auth.currentUser.uid === activeUid && !activeUid.startsWith("preview_")) {
    try {
      await deleteDoc(doc(db, "users", activeUid, "hostingLedger", entryId));
    } catch {
      // Non-fatal
    }
  }

  return next;
}
