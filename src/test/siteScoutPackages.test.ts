import { describe, it } from "node:test";
import assert from "node:assert";
import { normalizeWebsiteSchema } from "../lib/websiteSchema";
import { generateSecurePreviewToken } from "../lib/security";
import {
  DEFAULT_CUSTOMER_LIFECYCLE_INPUT,
  DEFAULT_HOSTING_ECONOMICS_INPUT,
  LOCKED_LAYOUT_DESIGN_KEYS,
  SITESCOUT_RECOMMENDED_PRICING_TABLE,
  SITESCOUT_STANDARD_PRICING,
  SITESCOUT_THREE_SAFEGUARDS,
  SITESCOUT_WEBSITE_PACKAGES,
  applyClientControlledContentUpdate,
  buildDefaultHostingEntryFromSite,
  calculateCustomerLifecycleCosts,
  calculateHostingEconomics,
  rollbackClientSiteToVersion,
  verifyClientSiteOwnership
} from "../lib/siteScoutPackages";

function makeClientSite() {
  return normalizeWebsiteSchema({
    id: "site_mbabane_builders",
    userId: "agency_uid_1",
    ownerId: "agency_uid_1",
    businessName: "Mbabane Craft Builders",
    category: "Construction",
    address: "Plot 12, Mbabane Industrial Estate",
    phone: "+268 7600 1111",
    primaryColor: "#1d4ed8",
    secondaryColor: "#0f172a",
    fontStyle: "sans",
    sectionsOrder: ["hero", "services", "about", "gallery", "contact"],
    hero: {
      title: "Reliable Civil & Building Contractors",
      subtitle: "Serving Eswatini homes and businesses.",
      ctaPrimary: "Request Quote",
      ctaSecondary: "Our Work",
      imageUrl: "https://images.unsplash.com/photo-1503387762-592deb58ef4e"
    },
    services: [
      { title: "Commercial Renovations", description: "Office & retail remodeling.", price: "E12,500+" }
    ],
    gallery: [
      { url: "https://images.unsplash.com/photo-1503387762-592deb58ef4e", alt: "Site work" }
    ],
    contactPage: {
      title: "Contact Mbabane Craft Builders",
      description: "Reach out for site inspections.",
      email: "owner@mbabanebuilders.co.sz"
    },
    clientEmail: "owner@mbabanebuilders.co.sz",
    clientPortalConfig: {
      ownerEmail: "owner@mbabanebuilders.co.sz",
      allowedEditorEmails: ["manager@mbabanebuilders.co.sz"],
      controlledEditEnabled: true,
      ownershipLocked: true
    },
    previewToken: generateSecurePreviewToken()
  });
}

describe("SiteScout AI Formalized Website Packages, Safeguards & Hosting Economics", () => {
  it("defines formalized E2,700 setup, E300/month hosting, and included Client Admin Panel packages", () => {
    assert.strictEqual(SITESCOUT_WEBSITE_PACKAGES.length, 3);
    const devPkg = SITESCOUT_WEBSITE_PACKAGES.find((p) => p.id === "development");
    const hostingPkg = SITESCOUT_WEBSITE_PACKAGES.find((p) => p.id === "hosting");
    const adminPkg = SITESCOUT_WEBSITE_PACKAGES.find((p) => p.id === "administration");

    assert.ok(devPkg && hostingPkg && adminPkg);
    assert.strictEqual(devPkg.amount, 2700);
    assert.strictEqual(devPkg.priceLabel, "E2,700");
    assert.strictEqual(devPkg.cadenceLabel, "Once-off");
    assert.ok(devPkg.items.some((i) => i.toLowerCase().includes("up to 5 standard pages")));
    assert.ok(devPkg.items.some((i) => i.toLowerCase().includes("client admin panel")));

    assert.strictEqual(hostingPkg.amount, 300);
    assert.strictEqual(hostingPkg.priceLabel, "E300/month");
    assert.strictEqual(hostingPkg.cadenceLabel, "or E3,300/yr optional prepaid");
    assert.ok(hostingPkg.items.some((i) => i.toLowerCase().includes("ssl")));
    assert.ok(hostingPkg.items.some((i) => i.toLowerCase().includes("backup and recovery")));

    assert.strictEqual(adminPkg.priceLabel, "Included");
    assert.strictEqual(adminPkg.items.length, 5);

    assert.strictEqual(SITESCOUT_STANDARD_PRICING.packagePrice, 2700);
    assert.strictEqual(SITESCOUT_STANDARD_PRICING.hostingPrice, 300);
    assert.strictEqual(SITESCOUT_THREE_SAFEGUARDS.length, 3);
  });

  it("Safeguard 1 (Controlled Editing) allows 5 client content areas while locking layout & design tokens", () => {
    const baseSite = makeClientSite();
    const result = applyClientControlledContentUpdate(
      baseSite,
      {
        businessName: "Mbabane Craft Builders (Pty) Ltd",
        phone: "+268 7600 9999",
        about: {
          title: "Trusted Across Eswatini",
          mission: "Quality commercial and residential builds on schedule."
        },
        services: [
          ...baseSite.services,
          { title: "Structural Roofing", description: "Steel & timber trusses.", price: "E8,000+" }
        ],
        gallery: [
          ...baseSite.gallery,
          { url: "https://images.unsplash.com/photo-1541888946425-d81bb19240f5", alt: "Completed hall" }
        ],
        contactPage: {
          title: "Call Our Mbabane Office",
          email: "owner@mbabanebuilders.co.sz"
        },
        announcement: {
          title: "Winter Special",
          message: "Free site inspection across Mbabane & Ezulwini this month.",
          active: true
        },
        // Attempted layout/design tampering that must be stripped
        primaryColor: "#ff0000",
        fontStyle: "serif",
        sectionsOrder: ["contact", "hero"]
      },
      { email: "owner@mbabanebuilders.co.sz", role: "client" },
      "Updated services, gallery, announcement & attempted layout change"
    );

    assert.strictEqual(result.success, true);
    assert.ok(result.site);
    assert.strictEqual(result.site.businessName, "Mbabane Craft Builders (Pty) Ltd");
    assert.strictEqual(result.site.services.length, 2);
    assert.strictEqual(result.site.gallery.length, 2);
    assert.strictEqual(result.site.announcement?.active, true);
    assert.ok(result.site.announcement?.message.includes("Free site inspection"));

    // Protected design/layout fields must remain locked to original values
    assert.strictEqual(result.site.primaryColor, baseSite.primaryColor);
    assert.strictEqual(result.site.fontStyle, baseSite.fontStyle);
    assert.deepStrictEqual(result.site.sectionsOrder, baseSite.sectionsOrder);
    assert.ok(result.strippedProtectedFields.includes("primaryColor"));
    assert.ok(result.strippedProtectedFields.includes("fontStyle"));
    assert.ok(result.strippedProtectedFields.includes("sectionsOrder"));
    assert.ok(LOCKED_LAYOUT_DESIGN_KEYS.includes("sectionsOrder"));
  });

  it("Safeguard 2 (Version History) records material edits and reverses changes on rollback", () => {
    const v1Site = makeClientSite();
    const editRes = applyClientControlledContentUpdate(
      v1Site,
      {
        hero: {
          title: "Temporary Promotional Headline"
        },
        announcement: {
          title: "Holiday Notice",
          message: "Closed Dec 25-26.",
          active: true
        }
      },
      { email: "manager@mbabanebuilders.co.sz", role: "client" },
      "Promotional headline edit"
    );

    assert.strictEqual(editRes.success, true);
    assert.ok(editRes.site);
    assert.strictEqual(editRes.site.currentVersion, 2);
    assert.strictEqual(editRes.site.hero.title, "Temporary Promotional Headline");

    const rollbackRes = rollbackClientSiteToVersion(editRes.site, 1, {
      email: "owner@mbabanebuilders.co.sz",
      role: "client"
    });
    assert.strictEqual(rollbackRes.success, true);
    assert.ok(rollbackRes.site);
    assert.strictEqual(rollbackRes.site.hero.title, "Reliable Civil & Building Contractors");
    assert.strictEqual(rollbackRes.site.currentVersion, 3);
  });

  it("Safeguard 3 (Ownership Separation) blocks cross-client access and edits with 403", () => {
    const site = makeClientSite();

    const ownerCheck = verifyClientSiteOwnership(site, {
      email: "owner@mbabanebuilders.co.sz",
      role: "client"
    });
    assert.strictEqual(ownerCheck.authorized, true);

    const otherClientAttempt = applyClientControlledContentUpdate(
      site,
      { hero: { title: "Hijacked Site" } },
      { email: "competitor@otherbusiness.co.sz", role: "client" }
    );
    assert.strictEqual(otherClientAttempt.success, false);
    assert.strictEqual(otherClientAttempt.statusCode, 403);

    const otherRollbackAttempt = rollbackClientSiteToVersion(site, 1, {
      email: "competitor@otherbusiness.co.sz",
      role: "client"
    });
    assert.strictEqual(otherRollbackAttempt.success, false);
    assert.strictEqual(otherRollbackAttempt.statusCode, 403);
  });

  it("calculates E15,000 gross MRR for 50 hosting clients at E300/mo and deducts tracked expenses", () => {
    const breakdown = calculateHostingEconomics(DEFAULT_HOSTING_ECONOMICS_INPUT);
    assert.strictEqual(breakdown.grossMonthlyRecurringRevenue, 15000);
    assert.strictEqual(breakdown.grossAnnualRecurringRevenue, 180000);
    assert.ok(breakdown.monthlyDomainRenewalReserve > 0);
    assert.strictEqual(
      breakdown.monthlyHostingInfraTotal,
      DEFAULT_HOSTING_ECONOMICS_INPUT.monthlyHostingInfraTotal
    );
    assert.strictEqual(
      breakdown.monthlySupportTimeCost,
      DEFAULT_HOSTING_ECONOMICS_INPUT.supportHoursPerMonth * DEFAULT_HOSTING_ECONOMICS_INPUT.supportHourlyCost
    );
    assert.strictEqual(
      breakdown.netMonthlyProfit,
      breakdown.collectedMonthlyRevenue - breakdown.totalMonthlyExpenses
    );

    const ledgerEntry = buildDefaultHostingEntryFromSite(makeClientSite(), "agency_uid_1");
    assert.strictEqual(ledgerEntry.monthlyFee, 300);
    assert.strictEqual(ledgerEntry.annualFee, 3300);
    assert.strictEqual(ledgerEntry.billingCycle, "monthly");
    assert.strictEqual(ledgerEntry.domainAnnualCost, 450);
    assert.strictEqual(ledgerEntry.sslActive, true);
    assert.strictEqual(ledgerEntry.backupStatus, "VERIFIED");
  });

  it("calculates transparent Year 1 (E6,300) and Year 2+ (E4,050) costs with optional E3,300 annual hosting and adjustable E450 domain renewal", () => {
    assert.strictEqual(SITESCOUT_RECOMMENDED_PRICING_TABLE.length, 4);
    assert.deepStrictEqual(
      SITESCOUT_RECOMMENDED_PRICING_TABLE.map((r) => [r.id, r.amount]),
      [
        ["development", 2700],
        ["monthly_hosting", 300],
        ["annual_hosting", 3300],
        ["domain_renewal", 450]
      ]
    );

    const monthlyLifecycle = calculateCustomerLifecycleCosts({
      ...DEFAULT_CUSTOMER_LIFECYCLE_INPUT,
      hostingBillingCycle: "monthly"
    });
    assert.strictEqual(monthlyLifecycle.annualHostingOnMonthlyPlan, 3600);
    assert.strictEqual(monthlyLifecycle.annualHostingOnPrepaidPlan, 3300);
    assert.strictEqual(monthlyLifecycle.annualPrepaidSavings, 300);
    assert.strictEqual(monthlyLifecycle.year1DomainFee, 0);
    assert.strictEqual(monthlyLifecycle.year1TotalMonthlyPlan, 6300);
    assert.strictEqual(monthlyLifecycle.year2PlusTotalMonthlyPlan, 4050);
    assert.strictEqual(monthlyLifecycle.selectedYear1Total, 6300);
    assert.strictEqual(monthlyLifecycle.selectedYear2PlusAnnualTotal, 4050);

    const annualLifecycle = calculateCustomerLifecycleCosts({
      ...DEFAULT_CUSTOMER_LIFECYCLE_INPUT,
      hostingBillingCycle: "annual"
    });
    assert.strictEqual(annualLifecycle.year1TotalAnnualPlan, 6000);
    assert.strictEqual(annualLifecycle.year2PlusTotalAnnualPlan, 3750);
    assert.strictEqual(annualLifecycle.selectedYear1Total, 6000);
    assert.strictEqual(annualLifecycle.selectedYear2PlusAnnualTotal, 3750);

    // Custom domain extension / registrar price override (e.g. E650)
    const customDomainLifecycle = calculateCustomerLifecycleCosts({
      ...DEFAULT_CUSTOMER_LIFECYCLE_INPUT,
      domainRenewalFee: 650,
      hostingBillingCycle: "monthly"
    });
    assert.strictEqual(customDomainLifecycle.year1TotalMonthlyPlan, 6300);
    assert.strictEqual(customDomainLifecycle.year2PlusTotalMonthlyPlan, 4250);
  });
});
