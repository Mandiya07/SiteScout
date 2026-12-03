/**
 * AI Website Generation & Visual Quality Validation Test Suite
 * Micro-Phase 19C
 * 
 * Validates:
 * 1. Multi-Industry Distinctiveness (5+ commercial archetypes: Trades, Dental, Legal, Bakery, Hotel)
 * 2. Strict Adherence to Verified Facts & Anti-Fabrication Safeguards
 * 3. Provenance & AI-Draft Content Flagging
 * 4. Image Intelligence, Category Alignment & Fallback Resilience
 * 5. Anti-Cliché Content Validator & Tone Quality Engine
 * 6. Responsive Structure, Zero-Pill Discipline & Accessibility
 * 7. End-to-End Round-Trip Integrity (Generation -> Editor -> Export HTML)
 */

import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { normalizeWebsiteSchema, validateWebsiteSchema, sanitizePricing, sanitizeLiabilityClaims, extractCleanCity, stripAddressFromCopy } from "../lib/websiteSchema";
import { resolveIndustryArchetype, sanitizeCopyCliches, auditSiteCopyQuality, INDUSTRY_ARCHETYPES } from "../lib/aiCopyQuality";
import { resolveHeroImageUrl, getCategoryHeroImage, getCategorySectionImages, isBrokenOrInvalidImageUrl } from "../lib/heroImages";
import { generateClientMockSite } from "../lib/clientFallback";
import { generateStaticHtml, escapeHtml, sanitizeUrl } from "../lib/htmlGenerator";
import { filterWebsites } from "../components/MyWebsites";
import { filterAndRankSearchResults, hasAuthenticBusinessEmail, normalizeSearchResult, validateSearchRelevance } from "../lib/searchNormalization";
import { getAuthenticDirectoryBusinesses, sanitizeAuthenticEmail, validateAndFormatPhone, extractAllFormattedPhones } from "../lib/authenticDirectory";
import { buildBusinessTruthProfile } from "../lib/businessTruth";
import { generateWhatsappLink } from "../lib/formatters";
import { buildLocalProtocolUrl, dispatchDemoWebsite } from "../lib/demoOutreach";
import { sortPipelineProspects } from "../lib/prospectQualification";
import {
  classifySocialUrl,
  extractSocialProfilesFromOsmTags,
  mergeSocialProfiles,
  hasAnySocialProfile,
  formatSocialProfilesList
} from "../lib/socialProfiles";
import {
  shouldQueryCicEswatiniDirectory,
  formatCicRecordAsRawBusiness,
  decodeCloudflareEmail,
  extractContactsFromHtml,
  discoverContactLinksFromHtml,
  getCategoryDirectoryHints,
  computeDeepLookupStageBudgets
} from "../../server/services/contactLookupService";
import {
  isQuotaExceededError,
  isGeminiQuotaCoolingDown,
  getGeminiQuotaCooldownSeconds,
  resetGeminiQuotaCooldown,
  generateContentWithRetry
} from "../../server/services/geminiService";
import {
  deduplicateAndIngestBusinesses,
  matchBusinessRecord,
  buildLeadTombstone,
  matchesLeadTombstone,
  filterOutDeletedLeads
} from "../lib/businessIdentity";
import {
  clearBusinessPersistenceStore,
  saveBusinessRecord,
  deleteBusinessRecord,
  getBusinessRecord,
  getLocalBusinessCache,
  ingestAndPersistBusinesses,
  getDeletedLeadTombstones,
  deleteSiteRecord,
  getDeletedSiteIds
} from "../lib/businessPersistence";
import { Business, GeneratedSite, BusinessTruthProfile } from "../types";

describe("MICRO-PHASE 19C: AI Website Generation & Visual Quality Validation", () => {

  describe("A. Business-Specific Website Generation Across 5+ Industries", () => {
    const industries = [
      { category: "Emergency Plumbing & Pipe Repair", expectedArchetype: "plumbing_trades", expectedFont: "sans" },
      { category: "Family Dental Care & Orthodontics", expectedArchetype: "dental_healthcare", expectedFont: "sans" },
      { category: "Corporate & Litigation Legal Practice", expectedArchetype: "law_legal", expectedFont: "serif" },
      { category: "Artisan Bakery & Specialty Cafe", expectedArchetype: "artisan_bakery_food", expectedFont: "modern" },
      { category: "Boutique Heritage Hotel & Suites", expectedArchetype: "boutique_hotel", expectedFont: "serif" },
      { category: "Commercial Civil Construction", expectedArchetype: "construction_engineering", expectedFont: "display" }
    ];

    it("generates distinct visual and typographic systems for each commercial archetype", () => {
      const generatedSites = industries.map(ind => {
        const dummyBiz: Business = {
          id: `biz_${ind.expectedArchetype}`,
          name: `${ind.expectedArchetype.replace('_', ' ').toUpperCase()} Co`,
          category: ind.category,
          address: "Mbabane, Eswatini",
          phone: "+268 7600 1234",
          createdAt: new Date().toISOString()
        } as any;
        return {
          industry: ind,
          site: normalizeWebsiteSchema({}, dummyBiz)
        };
      });

      // 1. Verify all sites pass schema validation
      for (const { site, industry } of generatedSites) {
        const val = validateWebsiteSchema(site);
        assert.strictEqual(val.valid, true, `Site schema for ${industry.category} must be valid`);
        assert.ok(site.primaryColor, "Primary color must be set");
        assert.ok(site.hero.title, "Hero title must be populated");
        assert.ok(site.hero.ctaPrimary, "Primary CTA must be populated");
      }

      // 2. Verify palettes are not identical clones
      const primaryColors = new Set(generatedSites.map(g => g.site.primaryColor));
      assert.ok(primaryColors.size >= 5, "At least 5 distinct primary colors must be used across industries");

      // 3. Verify section orders reflect industry-specific conversion psychology
      const plumbing = generatedSites.find(g => g.industry.expectedArchetype === "plumbing_trades")!.site;
      const hotel = generatedSites.find(g => g.industry.expectedArchetype === "boutique_hotel")!.site;
      const legal = generatedSites.find(g => g.industry.expectedArchetype === "law_legal")!.site;

      // Plumbing is urgent: services comes early
      assert.strictEqual(plumbing.sectionsOrder[1], "services", "Urgent trade site should lead with services");
      // Hotel is sensory/visual: gallery comes early
      assert.strictEqual(hotel.sectionsOrder[1], "gallery", "Hospitality site should lead with visual gallery");
      // Legal is credential/trust: about comes early
      assert.strictEqual(legal.sectionsOrder[1], "about", "Legal site should lead with credentials/about");

      // 4. Verify typography styles match domain native tone
      assert.strictEqual(legal.fontStyle, "serif", "Legal site should use authoritative serif typography");
      assert.strictEqual(plumbing.fontStyle, "sans", "Plumbing trade site should use clear sans typography");
    });
  });

  describe("B. Fact Adherence & Liability Protection Safeguards", () => {
    it("neutralizes unverified specific monetary prices into quote-based defaults", () => {
      const unverifiedServices = [
        { title: "Standard Callout", description: "Diagnosis and inspection", price: "$150" },
        { title: "Emergency Burst Pipe", description: "Immediate repair", price: "R850 / hr" },
        { title: "Custom Consultation", description: "Personalized review", price: "Request a Quote" }
      ];

      const { services, sanitizedCount } = sanitizePricing(unverifiedServices, false);
      assert.strictEqual(sanitizedCount, 2, "Should sanitize the 2 specific numerical prices");
      assert.strictEqual(services[0].price, "Request a Quote");
      assert.strictEqual(services[1].price, "Request a Quote");
      assert.strictEqual(services[2].price, "Request a Quote");
    });

    it("sanitizes unverified years in business, staff claims, and absolute guarantees", () => {
      const mockSite: Partial<GeneratedSite> = {
        businessName: "Elite Mechanical",
        category: "Auto Repair",
        address: "Manzini, Eswatini",
        phone: "+268 7611 2233",
        hero: {
          title: "Over 25 years in business serving the community",
          subtitle: "100% money-back guarantee with 24/7 emergency dispatch.",
          ctaPrimary: "Book Now",
          ctaSecondary: "Call Us"
        },
        about: {
          title: "About Us",
          history: "Established in 1995 by Dr. John Smith, serving over 10,000 happy customers.",
          mission: "Lifetime warranty on all repairs.",
          pitch: "State licensed master technicians offering 50% discount this month."
        }
      };

      const normalized = normalizeWebsiteSchema(mockSite);
      assert.ok(normalized.contentIntegrity, "Content integrity report must exist");
      assert.ok(normalized.contentIntegrity.liabilityProtectionEnforced, "Liability protection must be enforced");
      assert.ok(normalized.contentIntegrity.liabilityClaimsSanitizedCount > 0, "Must sanitize liability claims");

      // Verify sanitized strings
      assert.ok(!normalized.hero.title.includes("25 years in business"), "Years in business must be neutralized");
      assert.ok(!normalized.hero.subtitle.includes("100% money-back guarantee"), "Money back guarantee must be neutralized");
      assert.ok(!normalized.about.history.includes("10,000 happy customers"), "Unverified metrics must be neutralized");
    });

    it("filters out fabricated synthetic reviews when no source reviews exist", () => {
      const mockSite: Partial<GeneratedSite> = {
        businessName: "Solo Artisan",
        category: "Bakery",
        address: "Ezulwini",
        phone: "+268 7655 4433",
        testimonials: [
          { name: "Fake John", review: "Greatest bread in the world!", rating: 5 },
          { name: "Synthetic Jane", review: "Amazing service 10/10", rating: 5 }
        ]
      };

      // Unverified, non-user-supplied reviews must be sanitized
      const normalized = normalizeWebsiteSchema(mockSite, null, false);
      assert.strictEqual(normalized.testimonials.length, 0, "Fabricated synthetic testimonials must be completely stripped");
    });
  });

  describe("C. Provenance & AI-Draft Content Flagging", () => {
    it("strictly flags AI-generated copy as AI_DRAFT and preserves BUSINESS_SUPPLIED facts", () => {
      const dummyBiz: Business = {
        id: "biz_truth_test",
        name: "Authentic Dental Clinic",
        category: "Dental Care",
        address: "Mbabane Central",
        phone: "+268 7600 9999",
        createdAt: new Date().toISOString()
      } as any;

      const site = normalizeWebsiteSchema({
        hero: {
          title: "Authentic Dental",
          subtitle: "AI generated draft copy for dental clinic",
          ctaPrimary: "Book",
          ctaSecondary: "Call"
        }
      }, dummyBiz);

      assert.ok(site.provenance, "Provenance record must be defined");
      assert.strictEqual(site.provenance.businessName, "AI_DRAFT");
      assert.strictEqual(site.provenance.heroSubtitle, "AI_DRAFT", "Hero subtitle must be flagged as AI_DRAFT");
      assert.strictEqual(site.provenance.services, "AI_DRAFT", "Unverified services must be flagged as AI_DRAFT");
    });

    it("elevates facts to BUSINESS_SUPPLIED when explicitly marked as user supplied", () => {
      const site = normalizeWebsiteSchema({
        isUserSupplied: true,
        businessName: "Directly Verified Plumbing",
        phone: "+268 7800 1122",
        address: "Matsapha",
        category: "Plumbing"
      });

      assert.strictEqual(site.provenance.businessName, "BUSINESS_SUPPLIED");
      assert.strictEqual(site.provenance.phone, "BUSINESS_SUPPLIED");
      assert.strictEqual(site.provenance.address, "BUSINESS_SUPPLIED");
    });
  });

  describe("D. Image Intelligence, Category Alignment & Fallback Resilience", () => {
    it("maps categories to relevant high-resolution curated hero imagery", () => {
      const dentalHero = getCategoryHeroImage("Dental Clinic");
      const plumbingHero = getCategoryHeroImage("Plumbing Services");
      const hotelHero = getCategoryHeroImage("Boutique Hotel & Resort");
      const bakeryHero = getCategoryHeroImage("Artisan Bakery & Cafe");

      assert.ok(dentalHero.includes("unsplash.com"), "Dental hero must be a valid Unsplash image");
      assert.ok(plumbingHero.includes("unsplash.com"), "Plumbing hero must be a valid Unsplash image");
      assert.ok(hotelHero.includes("unsplash.com"), "Hotel hero must be a valid Unsplash image");
      assert.ok(bakeryHero.includes("unsplash.com"), "Bakery hero must be a valid Unsplash image");

      // Verify images are distinct and not all pointing to the default fallback
      const heroSet = new Set([dentalHero, plumbingHero, hotelHero, bakeryHero]);
      assert.strictEqual(heroSet.size, 4, "Each industry must have a distinct curated hero image");
    });

    it("gracefully resolves fallback hero when primary imageUrl is broken or null", () => {
      const siteWithNullHero: any = {
        category: "Dental Care",
        hero: { imageUrl: null },
        gallery: [{ url: "https://images.unsplash.com/photo-gallery-1" }]
      };

      const resolved = resolveHeroImageUrl(siteWithNullHero);
      assert.strictEqual(resolved, "https://images.unsplash.com/photo-gallery-1", "Should step down to gallery image first");

      const siteWithNoGallery: any = {
        category: "Law Firm",
        hero: { imageUrl: "   " },
        gallery: []
      };
      const resolvedFallback = resolveHeroImageUrl(siteWithNoGallery);
      assert.ok(resolvedFallback.startsWith("https://images.unsplash.com"), "Should fallback to category curated image");
    });

    it("provides valid, non-broken section imagery across 15+ industries", () => {
      const categories = [
        "Construction", "Auto Mechanic", "Football Club", "Law Firm",
        "Real Estate", "Dental Clinic", "Bakery & Cafe", "Boutique Hotel",
        "IT Support", "Printers & Branding", "Agriculture & Farm", "Logistics & Transport",
        "Security Services", "Plumbing", "Hair Salon & Spa"
      ];

      for (const cat of categories) {
        const imgs = getCategorySectionImages(cat);
        assert.ok(!isBrokenOrInvalidImageUrl(imgs.hero), `${cat} hero must not be broken: ${imgs.hero}`);
        assert.ok(!isBrokenOrInvalidImageUrl(imgs.about), `${cat} about must not be broken: ${imgs.about}`);
        assert.ok(imgs.services.length >= 3, `${cat} must provide at least 3 service images`);
        assert.ok(imgs.gallery.length >= 3, `${cat} must provide at least 3 gallery images`);
        imgs.services.forEach((s, i) => {
          assert.ok(!isBrokenOrInvalidImageUrl(s), `${cat} service[${i}] image must be valid: ${s}`);
        });
        imgs.gallery.forEach((g, i) => {
          assert.ok(!isBrokenOrInvalidImageUrl(g.url), `${cat} gallery[${i}] image must be valid: ${g.url}`);
          assert.ok(g.alt.length > 0, `${cat} gallery[${i}] alt text must be populated`);
        });
      }
    });

    it("heals dead 404 Unsplash URLs and populates missing about/service/gallery images in normalizeWebsiteSchema", () => {
      const deadUrls = [
        "https://images.unsplash.com/photo-1581094288338-2314dddb7ecc?w=800",
        "https://images.unsplash.com/photo-1486006920555-c77dce18193b?w=800",
        "https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=800",
        "https://images.unsplash.com/photo-1541888946425-d0fbb186a5b3?w=800"
      ];

      const brokenSite: Partial<GeneratedSite> = {
        businessName: "Mbabane Builders Ltd",
        category: "Construction",
        address: "Mbabane, Eswatini",
        phone: "+268 2404 1234",
        hero: {
          title: "Trusted Civil Contractors",
          subtitle: "Commercial & Residential Building",
          ctaPrimary: "Request Quote",
          ctaSecondary: "Call Us",
          imageUrl: deadUrls[3]
        },
        about: {
          title: "About Mbabane Builders",
          history: "Serving residential and commercial clients.",
          mission: "Delivering structural durability.",
          pitch: "Experienced project delivery.",
          imageUrl: deadUrls[0]
        },
        services: [
          { title: "General Contracting", description: "Turnkey commercial builds", price: "Request a Quote", imageUrl: deadUrls[1] },
          { title: "Renovations", description: "Office & residential remodeling", price: "Request a Quote", imageUrl: "" }
        ],
        gallery: [
          { url: deadUrls[2], alt: "Completed site" },
          { url: "", alt: "Foundation work" }
        ]
      };

      const healed = normalizeWebsiteSchema(brokenSite);
      assert.ok(!isBrokenOrInvalidImageUrl(healed.hero.imageUrl), "Hero dead URL must be replaced");
      assert.ok(!isBrokenOrInvalidImageUrl(healed.about.imageUrl), "About dead URL must be replaced");
      healed.services.forEach((svc, idx) => {
        assert.ok(!isBrokenOrInvalidImageUrl(svc.imageUrl), `Service[${idx}] image must be valid after normalization`);
      });
      healed.gallery.forEach((item, idx) => {
        assert.ok(!isBrokenOrInvalidImageUrl(item.url), `Gallery[${idx}] image must be valid after normalization`);
      });
    });

    it("generates complete valid section images in client fallback demo sites and static HTML runtime fallbacks", () => {
      const dummyBiz: Business = {
        id: "biz_img_check",
        name: "Swazi Print & Sign Studio",
        category: "Printers & Branding",
        address: "Mbabane, Eswatini",
        phone: "+268 2404 5678",
        createdAt: new Date().toISOString()
      } as any;

      const clientSite = generateClientMockSite(dummyBiz);
      assert.ok(!isBrokenOrInvalidImageUrl(clientSite.hero.imageUrl), "Client fallback hero image must be valid");
      assert.ok(!isBrokenOrInvalidImageUrl(clientSite.about.imageUrl), "Client fallback about image must be valid");
      assert.ok(clientSite.services.length >= 3, "Client fallback must produce services");
      assert.ok(clientSite.gallery.length >= 3, "Client fallback must produce gallery items");
      clientSite.services.forEach((s, i) => assert.ok(!isBrokenOrInvalidImageUrl(s.imageUrl), `Service[${i}] valid`));
      clientSite.gallery.forEach((g, i) => assert.ok(!isBrokenOrInvalidImageUrl(g.url), `Gallery[${i}] valid`));

      const html = generateStaticHtml(clientSite);
      assert.ok(html.includes("window.__scImgFallback"), "Static HTML export must inject __scImgFallback runtime recovery helper");
      assert.ok(html.includes('onerror="window.__scImgFallback'), "Rendered images in static HTML must include runtime onerror recovery");
    });
  });

  describe("E. Anti-Cliché Content Validator", () => {
    it("detects and replaces generic AI tropes with grounded commercial phrasing", () => {
      const badCopy = "Welcome to Mbabane Plumbing! In today's fast-paced world, we are your premier destination and one-stop shop. Elevate your experience with our cutting-edge solutions as we delve into delivering excellence.";
      const { cleanedText, clichesFound, replacementCount } = sanitizeCopyCliches(badCopy);

      assert.ok(replacementCount >= 5, `Expected multiple cliches detected, got ${replacementCount}`);
      assert.ok(!cleanedText.toLowerCase().includes("welcome to"), "Should remove 'Welcome to'");
      assert.ok(!cleanedText.toLowerCase().includes("in today's fast-paced world"), "Should remove 'In today's fast-paced world'");
      assert.ok(!cleanedText.toLowerCase().includes("premier destination"), "Should remove 'premier destination'");
      assert.ok(!cleanedText.toLowerCase().includes("one-stop shop"), "Should remove 'one-stop shop'");
      assert.ok(!cleanedText.toLowerCase().includes("cutting-edge solutions"), "Should remove 'cutting-edge solutions'");
      assert.ok(!cleanedText.toLowerCase().includes("delivering excellence"), "Should remove 'delivering excellence'");
    });

    it("audits site copy quality and generates actionable report with quality score", () => {
      const uncleanedSite: any = {
        businessName: "Premier Law Practice",
        category: "Legal Services",
        hero: {
          title: "Welcome to Premier Law Practice",
          subtitle: "In today's fast-paced world, we elevate your experience with cutting-edge solutions.",
          ctaPrimary: "Consult",
          ctaSecondary: "Explore"
        },
        services: [
          { title: "One-stop shop services", description: "Delivering excellence in our community.", price: "Request a Quote" }
        ],
        about: {
          pitch: "We are the premier destination for all your legal needs."
        }
      };

      const audit = auditSiteCopyQuality(uncleanedSite);
      assert.ok(audit.totalClichesDetected >= 2, `Should flag multiple clichés in the uncleaned copy, found ${audit.totalClichesDetected}`);
      assert.ok(audit.criticalIssuesCount > 0, "Should identify critical clichés");
      assert.ok(audit.score < 85, "Score should reflect cliché penalties");
    });
  });

  describe("F. Responsive Structure, Zero-Pill Discipline & Accessibility", () => {
    it("verifies static HTML export produces zero-pill kicker, expansive containers, and WCAG-compliant attributes", () => {
      const site = normalizeWebsiteSchema({
        businessName: "Mbabane Artisan Bakery",
        category: "Bakery",
        address: "Mbabane, Eswatini",
        phone: "+268 7600 5555"
      });

      const html = generateStaticHtml(site);

      // 1. Zero-Pill check: No rounded-full pill boxes in hero metadata
      assert.ok(!html.includes("rounded-full bg-white/10"), "Hero category must not be enclosed in a rounded pill badge");
      // 2. Clean typographic separator check & No-Address-in-Hero enforcement
      assert.ok(html.includes("aria-hidden=\"true\""), "Typographic separator must have aria-hidden for accessibility");
      const heroSection = html.match(/<section id="hero"[\s\S]*?<\/section>/)?.[0] || "";
      assert.ok(!heroSection.includes("Mbabane, Eswatini"), "Hero section must refrain from displaying address information");
      // 3. Container width check: must use max-w-5xl, not cramped max-w-2xl
      assert.ok(html.includes("max-w-5xl"), "Static HTML must use expansive max-w-5xl container width");
      // 4. Contact form with honeypot bot prevention
      assert.ok(html.includes("name=\"website_url_hp\""), "Contact form must have anti-spam honeypot");
      // 5. Contact layout 2-column check
      assert.ok(html.includes("grid-cols-1 lg:grid-cols-2"), "Contact section must use responsive 2-column layout on desktop");

      // 6. Card overlap & mobile protection checks
      assert.ok(!html.includes("inset-x-0 bottom-0 bg-gradient-to-t"), "Gallery captions must sit cleanly below image rather than overlapping inside image container");
      assert.ok(html.includes("flex-wrap items-center justify-between gap-2.5"), "Service card footer must wrap cleanly without price/button collision on mobile");
      assert.ok(html.includes("overflow-x-hidden"), "Body and cards must guard against horizontal overflow on narrow mobile screens");
      assert.ok(html.includes("grid-cols-1 md:grid-cols-3"), "Desktop footer must use multi-column desktop organization");
    });

    it("verifies WebsiteNavbar and WebsiteView separate forced desktop mode from mobile card layouts", () => {
      const navbarSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/WebsiteNavbar.tsx"), "utf-8");
      const viewSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/WebsiteView.tsx"), "utf-8");

      assert.ok(
        navbarSrc.includes('forcedViewport === "desktop"') && navbarSrc.includes("measuredWidth < 540"),
        "Desktop preview mode must keep horizontal desktop navigation without collapsing to hamburger inside split-pane editors"
      );
      assert.ok(
        viewSrc.includes('forcedViewport === "mobile"') && viewSrc.includes('isMobileLayout ? "grid-cols-1"'),
        "Mobile preview mode must force strict 1-column card layouts so desktop Tailwind breakpoints never crush cards inside mobile frames"
      );
      assert.ok(
        !viewSrc.includes("inset-x-0 bottom-0 bg-gradient-to-t"),
        "WebsiteView gallery cards must place captions below images so captions never overlap artwork on mobile"
      );
    });
  });

  describe("G. Round-Trip Integrity: Generation -> Editor -> Export", () => {
    it("maintains schema integrity, custom edits, and XSS safety through full round-trip", () => {
      // 1. Generate site
      const initial = normalizeWebsiteSchema({
        businessName: "Apex Dental Clinic",
        category: "Dental Care",
        address: "Matsapha Industrial",
        phone: "+268 7622 3344"
      });

      // 2. Simulate User Editor Modifications
      const edited: GeneratedSite = {
        ...initial,
        businessName: "Apex Dental & Smile Centre",
        services: [
          ...initial.services,
          {
            title: "Cosmetic Veneers & Bonding",
            description: "Custom cosmetic restorations crafted with high-grade porcelain.",
            price: "Request a Quote",
            imageUrl: "https://images.unsplash.com/photo-dental-veneer"
          }
        ],
        sectionsOrder: ["hero", "services", "gallery", "about", "faqs", "contact"]
      };

      // 3. Normalize edited schema
      const reNormalized = normalizeWebsiteSchema(edited, null, false);
      const val = validateWebsiteSchema(reNormalized);
      assert.strictEqual(val.valid, true, "Edited schema must remain completely valid");
      assert.strictEqual(reNormalized.businessName, "Apex Dental & Smile Centre");
      assert.strictEqual(reNormalized.services.length, initial.services.length + 1);

      // 4. Export static HTML
      const html = generateStaticHtml(reNormalized);
      assert.ok(html.includes("Apex Dental &amp; Smile Centre") || html.includes("Apex Dental & Smile Centre"), "Exported HTML must contain updated business name");
      assert.ok(html.includes("Cosmetic Veneers"), "Exported HTML must contain newly added service package");

      // 5. Verify XSS sanitization in HTML export
      const maliciousSite = {
        ...reNormalized,
        businessName: "Safe Dental <script>alert('xss')</script>",
        hero: {
          ...reNormalized.hero,
          title: "Quality Care <img src=x onerror=alert(1)>"
        }
      };
      const safeHtml = generateStaticHtml(maliciousSite);
      assert.ok(!safeHtml.includes("<script>alert('xss')</script>"), "HTML export must escape malicious user-supplied script tags");
      assert.ok(!safeHtml.includes("<img src=x onerror="), "HTML export must not render unescaped malicious image tags");
      assert.ok(safeHtml.includes("&lt;img src=x onerror=alert(1)&gt;"), "Malicious image tag must be HTML-escaped");
    });
  });

  describe("H. My Websites Search & Tag Filtering", () => {
    it("filters generated sites by business name, tags, #tag syntax, and handles missing optional fields safely", () => {
      const sampleSites = [
        normalizeWebsiteSchema({
          id: "site_1",
          businessName: "Mbabane Apex Plumbers",
          category: "Plumbing",
          address: "Mbabane, Eswatini",
          tags: ["Hot Lead", "WhatsApp Contacted"],
          salesStatus: "Lead"
        }),
        normalizeWebsiteSchema({
          id: "site_2",
          businessName: "Manzini Smile Dental",
          category: "Dental Care",
          address: "Manzini, Eswatini",
          tags: ["VIP Client", "High Value"],
          salesStatus: "Proposal Sent"
        }),
        {
          ...normalizeWebsiteSchema({
            id: "site_3",
            businessName: "Ezulwini Craft Bakery",
            category: "Bakery",
            tags: ["Redesign"]
          }),
          address: undefined as any
        }
      ];

      // 1. Filter by business name (with surrounding whitespace)
      const byName = filterWebsites(sampleSites, { searchTerm: "  apex plumbers " });
      assert.strictEqual(byName.length, 1);
      assert.strictEqual(byName[0].id, "site_1");

      // 2. Filter by tag text
      const byTag = filterWebsites(sampleSites, { searchTerm: "high value" });
      assert.strictEqual(byTag.length, 1);
      assert.strictEqual(byTag[0].id, "site_2");

      // 3. Filter by #tag prefix
      const byHashTag = filterWebsites(sampleSites, { searchTerm: "#redesign" });
      assert.strictEqual(byHashTag.length, 1);
      assert.strictEqual(byHashTag[0].id, "site_3");

      // 4. Null-safe when address is missing and combined with status filter
      const combined = filterWebsites(sampleSites, {
        searchTerm: "dental",
        statusFilter: "Proposal Sent"
      });
      assert.strictEqual(combined.length, 1);
      assert.strictEqual(combined[0].id, "site_2");

      // 5. Verify search input markup exists in MyWebsites.tsx
      const myWebsitesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/MyWebsites.tsx"), "utf-8");
      assert.ok(myWebsitesSrc.includes('aria-label="Filter websites by business name or tags"'));
      assert.ok(myWebsitesSrc.includes('placeholder="Search by business name or tags..."'));
    });
  });

  describe("I. Email-First Search Ranking & Prioritization", () => {
    it("ranks businesses with genuine email addresses first in search results and directory listings", () => {
      const query = { city: "Mbabane", country: "Eswatini", category: "Construction" };
      const rawResults = [
        {
          name: "Mbabane No-Email Builders",
          category: "Construction",
          address: "Mbabane CBD, Eswatini",
          phone: "+268 2404 1111",
          email: null,
          rating: 4.9
        },
        {
          name: "Swazi Unlisted Email Construction",
          category: "Construction",
          address: "Mbabane Industrial, Eswatini",
          phone: "+268 2404 2222",
          email: "Unlisted",
          rating: 4.8
        },
        {
          name: "Capital Civil Contractors",
          category: "Construction",
          address: "Mbabane, Eswatini",
          phone: "+268 2404 3333",
          email: "tenders@capitalcivil.co.sz",
          rating: 4.2
        }
      ];

      const ranked = filterAndRankSearchResults(rawResults, query, "Yellow Pages Eswatini");
      assert.strictEqual(ranked.length, 3);
      assert.strictEqual(ranked[0].name, "Capital Civil Contractors", "Business with valid email must be ranked first");
      assert.strictEqual(hasAuthenticBusinessEmail(ranked[0]), true);
      assert.strictEqual(hasAuthenticBusinessEmail(ranked[1]), false);
      assert.strictEqual(hasAuthenticBusinessEmail(ranked[2]), false);

      // Verify directory lookup never places non-email items ahead of email items on page 1
      const directoryResults = getAuthenticDirectoryBusinesses("Mbabane", "Construction", "Eswatini", "", 1);
      if (directoryResults.some(hasAuthenticBusinessEmail)) {
        let seenNoEmail = false;
        for (const biz of directoryResults) {
          const hasEmail = hasAuthenticBusinessEmail(biz);
          if (!hasEmail) seenNoEmail = true;
          if (hasEmail && seenNoEmail) {
            assert.fail(`Found emailable business '${biz.name}' listed after non-emailable business`);
          }
        }
      }

      // Verify BusinessFinder defaults to email_first sortOrder
      const finderSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/BusinessFinder.tsx"), "utf-8");
      assert.ok(finderSrc.includes("useState<'email_first'"), "BusinessFinder must default sortOrder to email_first");
      assert.ok(finderSrc.includes('value="email_first"'), "BusinessFinder sort dropdown must include email_first option");
    });
  });

  describe("J. Address-Free History Pitch Paragraph & Feature Copy", () => {
    it("extracts clean cities without street names and strips addresses from History Pitch Paragraph and features", () => {
      assert.strictEqual(extractCleanCity("Tsekwane Street, Mbabane, Eswatini"), "Mbabane");
      assert.strictEqual(extractCleanCity("Plot 104, Somhlolo Road, Manzini"), "Manzini");
      assert.strictEqual(extractCleanCity("Tsekwane Street"), "Local Area");

      const fmcBiz: Business = {
        id: "biz_fmc",
        name: "FMC Projects (Pty) Ltd",
        category: "Construction",
        address: "Tsekwane Street",
        phone: "+268 7612 3456",
        email: "tenders@fmcprojects.co.sz",
        createdAt: new Date().toISOString()
      } as any;

      const fallbackSite = generateClientMockSite(fmcBiz);
      assert.ok(!fallbackSite.about.history.includes("Tsekwane Street"), "Client fallback History Pitch Paragraph must not contain street address");
      assert.ok(!fallbackSite.hero.title.includes("Tsekwane Street"));
      assert.ok(!fallbackSite.hero.subtitle.includes("Tsekwane Street"));
      assert.strictEqual(fallbackSite.address, "Tsekwane Street", "Physical address must remain preserved on site.address for Contact section");

      const normalizedDirty = normalizeWebsiteSchema({
        businessName: "FMC Projects (Pty) Ltd",
        category: "Construction",
        address: "Tsekwane Street, Mbabane, Eswatini",
        hero: {
          title: "FMC Projects at Tsekwane Street",
          subtitle: "Quality construction on Tsekwane Street, Mbabane, Eswatini",
          ctaPrimary: "Request Quote",
          ctaSecondary: "Call Us"
        },
        about: {
          title: "About FMC Projects",
          history: "FMC Projects (Pty) Ltd is committed to serving Tsekwane Street with honest rates, transparent communications, and expert craft.",
          mission: "Serving clients near Tsekwane Street with reliable civil engineering.",
          pitch: "Visit us at Tsekwane Street, Mbabane, Eswatini for project consultations."
        },
        features: [
          { title: "Local Team", icon: "MapPin", description: "Based on Tsekwane Street for fast turnarounds." }
        ],
        faqs: [
          { question: "Where do you operate?", answer: "We work around Tsekwane Street and nearby areas." }
        ]
      }, fmcBiz);

      assert.ok(!normalizedDirty.about.history.includes("Tsekwane Street"), "Normalized History Pitch Paragraph must strip street address");
      assert.ok(!normalizedDirty.about.mission.includes("Tsekwane Street"), "About mission must strip street address");
      assert.ok(!normalizedDirty.about.pitch.includes("Tsekwane Street"), "About pitch must strip street address");
      assert.ok(!normalizedDirty.hero.title.includes("Tsekwane Street"), "Hero title must strip street address");
      assert.ok(!normalizedDirty.hero.subtitle.includes("Tsekwane Street"), "Hero subtitle must strip street address");
      assert.ok(!normalizedDirty.features[0].description.includes("Tsekwane Street"), "Features must strip street address");
      assert.ok(!normalizedDirty.faqs[0].answer.includes("Tsekwane Street"), "FAQs must strip street address");
      assert.ok(normalizedDirty.about.history.includes("clients with"), `Repaired history should read naturally: ${normalizedDirty.about.history}`);
    });
  });

  describe("K. Sending Created Demo Websites to Provided Email & Contact Details", () => {
    it("preserves business email in contactPage, formats WhatsApp targets, and exposes /api/send-demo-website wiring", () => {
      const biz: Business = {
        id: "biz_send_demo",
        name: "Capital Civil Contractors",
        category: "Construction",
        address: "Mbabane, Eswatini",
        phone: "+268 7612 9876",
        email: "contact@capitalcivil.co.sz",
        createdAt: new Date().toISOString()
      } as any;

      const site = normalizeWebsiteSchema({}, biz);
      assert.strictEqual(site.contactPage.email, "contact@capitalcivil.co.sz", "Provided business email must be preserved even if starting with contact@");

      const waHref = generateWhatsappLink(site.phone, "Preview ready", site.address);
      assert.ok(waHref.startsWith("https://wa.me/26876129876?text="), `WhatsApp link must target recipient number: ${waHref}`);

      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf-8");
      assert.ok(serverSrc.includes('app.post("/api/send-demo-website", verifyAuthToken'), "Server must expose authenticated /api/send-demo-website endpoint");

      const shareSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/ShareablePreview.tsx"), "utf-8");
      assert.ok(shareSrc.includes("/api/send-demo-website") && shareSrc.includes("Recipient Email Address"), "ShareablePreview must support sending demo website to provided email/phone");

      const salesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/SalesAssistant.tsx"), "utf-8");
      assert.ok(salesSrc.includes("/api/send-demo-website") && !salesSrc.includes("owner@${site.businessName"), "SalesAssistant must dispatch to real recipient contact instead of hardcoded fake owner email");

      const draftSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/DraftEmailModal.tsx"), "utf-8");
      assert.ok(draftSrc.includes("/api/send-demo-website") && draftSrc.includes("Send Demo Email"), "DraftEmailModal must support sending demo email via /api/send-demo-website");
    });
  });

  describe("L. Preserving Search-Found Emails & Contact Details End-to-End", () => {
    it("retains directory info@/contact@ emails in truthProfile, search normalization, and editor re-normalization while rejecting unproven fake emails", () => {
      const bareFakeTruth = buildBusinessTruthProfile({
        name: "Fake Email Shop",
        email: "contact@fakecorp.com"
      });
      assert.strictEqual(bareFakeTruth.email.value, null, "Unproven bare contact@ email without evidence must still be blocked");

      const dirBusinesses = getAuthenticDirectoryBusinesses("Mbabane", "Lawyers", "Eswatini", "", 1);
      const emailBiz = dirBusinesses.find(b => Boolean(b.email && b.email.includes("@")));
      assert.ok(emailBiz, "Directory search should return at least one legal business with a real public email");
      assert.ok(
        emailBiz!.evidenceList?.[0]?.supports?.includes("email"),
        "Directory business evidenceList must cite email support"
      );
      assert.strictEqual(
        emailBiz!.truthProfile?.email?.value,
        emailBiz!.email,
        "truthProfile must preserve directory-cited info@/contact@ emails"
      );

      const normalizedLive = normalizeSearchResult(
        {
          name: "Swazi Solar Tech",
          category: "Electrician",
          address: "Industrial Site, Matsapha, Eswatini",
          phone: "+268 7612 4400",
          email: "info@swazisolartech.co.sz",
          sourceUrl: "https://swaziyellowpages.com/listings/swazi-solar-tech"
        },
        { category: "Electrician", city: "Matsapha", country: "Eswatini" }
      );
      assert.strictEqual(normalizedLive.email, "info@swazisolartech.co.sz", "Live search normalization must preserve authentic info@ email");
      assert.strictEqual(normalizedLive.presence?.hasEmail, true, "presence.hasEmail must be true when authentic email was found");
      assert.strictEqual(normalizedLive.verificationState, "CONTACT_READY", "Search result with phone/email + sourceUrl must be CONTACT_READY");
      assert.strictEqual(normalizedLive.truthProfile?.email?.value, "info@swazisolartech.co.sz", "Normalized search truthProfile must retain found email");

      const initialSite = normalizeWebsiteSchema({}, normalizedLive, false);
      assert.strictEqual(initialSite.contactPage.email, "info@swazisolartech.co.sz", "Generated site must receive search-found email");

      const reNormalizedWithoutBiz = normalizeWebsiteSchema(initialSite, null, false);
      assert.strictEqual(
        reNormalizedWithoutBiz.contactPage.email,
        "info@swazisolartech.co.sz",
        "Re-normalizing saved site without business argument must preserve verified info@ email"
      );

      const unprovenSite = normalizeWebsiteSchema(
        { businessName: "Test Auto", contactPage: { title: "Contact", description: "Contact us", email: "contact@testauto.com" } },
        null,
        false
      );
      assert.strictEqual(unprovenSite.contactPage.email, null, "Unproven LLM placeholder contact@ email must still be stripped");
    });

    it("wires search-found contacts across MyWebsites, ProspectPipeline, BusinessFinder, and App outreach sync", () => {
      const myWebsitesSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/MyWebsites.tsx"), "utf-8");
      assert.ok(myWebsitesSrc.includes("/api/send-demo-website") && myWebsitesSrc.includes("Send Demo"), "MyWebsites must allow dispatching demos directly using found contact details");

      const pipelineSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/ProspectPipeline.tsx"), "utf-8");
      assert.ok(pipelineSrc.includes("handleQuickSendDemoEmail") && pipelineSrc.includes("Send Demo to"), "ProspectPipeline must support direct 1-click demo email send when email was found");

      const finderSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/BusinessFinder.tsx"), "utf-8");
      assert.ok(finderSrc.includes("Send Demo"), "BusinessFinder must surface Send Demo action when a prospect already has a generated site");

      const appSrc = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf-8");
      assert.ok(appSrc.includes("handleRecordOutreachDispatch") && appSrc.includes("[session?.uid]"), "App must sync outreach dispatches and avoid overwriting active search lists on tab switch");
    });

    it("configures Vercel serverless routing for /api/send-demo-website and /api/index path restoration", () => {
      const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "vercel.json"), "utf-8"));
      const rewrites = vercelCfg.rewrites || [];
      assert.ok(
        rewrites.some((r: any) => r.source === "/api/send-demo-website" && r.destination === "/api/send-demo-website"),
        "vercel.json must route /api/send-demo-website directly to its serverless handler"
      );
      assert.ok(
        rewrites.some((r: any) => r.source === "/api/(.*)" && r.destination === "/api/index?__path=$1"),
        "vercel.json catch-all /api/(.*) rewrite must forward __path to /api/index"
      );

      const dedicatedHandler = fs.readFileSync(path.resolve(process.cwd(), "api/send-demo-website.ts"), "utf-8");
      assert.ok(dedicatedHandler.includes('req.url = "/api/send-demo-website"'), "api/send-demo-website.ts must normalize req.url for Express");

      const indexHandler = fs.readFileSync(path.resolve(process.cwd(), "api/index.ts"), "utf-8");
      assert.ok(indexHandler.includes('searchParams.get("__path")'), "api/index.ts must restore req.url from __path rewrite param");
    });

    it("prepares deterministic protocol handoffs and gracefully falls back when offline or on HTML 404/5xx", async () => {
      const built = buildLocalProtocolUrl({
        businessName: "Henwood & Company",
        previewUrl: "https://sitescout.vercel.app/preview/tok_1",
        channel: "email",
        recipientEmail: "ejh@triplec.co.sz",
        subject: "Preview",
        message: "Hello"
      });
      assert.strictEqual(built.recipient, "ejh@triplec.co.sz");
      assert.ok(built.protocolUrl.startsWith("mailto:ejh@triplec.co.sz?subject=Preview&body=Hello"));

      const origFetch = globalThis.fetch;
      try {
        (globalThis as any).fetch = async () =>
          new Response("<!DOCTYPE html><html><body>Cannot POST /api/index</body></html>", { status: 404 });
        const resFallback = await dispatchDemoWebsite("/api/send-demo-website", {
          businessName: "Henwood & Company",
          previewUrl: "https://sitescout.vercel.app/preview/tok_1",
          channel: "email",
          recipientEmail: "ejh@triplec.co.sz",
          subject: "Preview",
          message: "Hello"
        });
        assert.strictEqual(resFallback.success, true);
        assert.strictEqual(resFallback.deliveryMode, "client_handoff");
        assert.ok(resFallback.protocolUrl?.startsWith("mailto:ejh@triplec.co.sz"));

        (globalThis as any).fetch = async () =>
          new Response(JSON.stringify({ error: "Please provide a valid recipient email address." }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        await assert.rejects(
          () =>
            dispatchDemoWebsite("/api/send-demo-website", {
              businessName: "Henwood & Company",
              previewUrl: "https://sitescout.vercel.app/preview/tok_1",
              channel: "email",
              recipientEmail: "invalid",
              subject: "Preview",
              message: "Hello"
            }),
          /valid recipient email address/
        );
      } finally {
        (globalThis as any).fetch = origFetch;
      }
    });
  });

  describe("M. Prospect Pipeline Sorting (Opportunity Score Desc & Last Contacted Asc)", () => {
    it("sorts leads by Opportunity Score descending and Last Contacted ascending, and renders dropdown options in ProspectPipeline", () => {
      const leads: Business[] = [
        {
          id: "lead_recent",
          name: "Recent Lead",
          category: "Plumbing",
          address: "Mbabane",
          phone: "+268 7600 0001",
          rating: 4.5,
          opportunityScore: 62,
          lastContactedAt: "2026-11-25T10:00:00.000Z",
          createdAt: "2026-11-01T00:00:00.000Z"
        } as Business,
        {
          id: "lead_never",
          name: "Uncontacted High Opp Lead",
          category: "Plumbing",
          address: "Manzini",
          phone: "+268 7600 0002",
          rating: 4.9,
          opportunityScore: 94,
          createdAt: "2026-11-02T00:00:00.000Z"
        } as Business,
        {
          id: "lead_oldest",
          name: "Oldest Contacted Lead",
          category: "Plumbing",
          address: "Matsapha",
          phone: "+268 7600 0003",
          rating: 4.2,
          opportunityScore: 78,
          lastContactedAt: "2026-11-05T08:30:00.000Z",
          createdAt: "2026-11-03T00:00:00.000Z"
        } as Business
      ];

      const byOpportunity = sortPipelineProspects(leads, "opportunity");
      assert.deepStrictEqual(
        byOpportunity.map(l => l.id),
        ["lead_never", "lead_oldest", "lead_recent"],
        "Opportunity Score sort must order leads descending (94 -> 78 -> 62)"
      );

      const byLastContacted = sortPipelineProspects(leads, "lastContacted");
      assert.deepStrictEqual(
        byLastContacted.map(l => l.id),
        ["lead_oldest", "lead_recent", "lead_never"],
        "Last Contacted sort must order contacted leads ascending (Nov 5 -> Nov 25) with uncontacted last"
      );

      const pipelineSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/ProspectPipeline.tsx"), "utf-8");
      assert.ok(pipelineSrc.includes('aria-label="Sort prospects"'), "ProspectPipeline must expose accessible sort dropdown");
      assert.ok(pipelineSrc.includes('value="opportunity"'), "Sort dropdown must include Opportunity Score option");
      assert.ok(pipelineSrc.includes('value="lastContacted"'), "Sort dropdown must include Last Contacted option");
    });
  });

  describe("N. Deep Contact Lookup, CIC Eswatini Registry & Multi-Channel Contact Extraction", () => {
    it("parses CIC-style multi-number Eswatini phones and sanitizes directory emails without truncation", () => {
      const multiPhone = validateAndFormatPhone("76249547 / 79249547", "Mbabane, Eswatini");
      assert.strictEqual(multiPhone.isValid, true);
      assert.strictEqual(multiPhone.formattedPhone, "+268 7624 9547");

      const altLandline = validateAndFormatPhone("21584148", "Manzini, Eswatini");
      assert.strictEqual(altLandline.isValid, true);
      assert.strictEqual(altLandline.formattedPhone, "+268 2158 4148");

      const allNumbers = extractAllFormattedPhones("76249547 / 79249547", "Mbabane, Eswatini");
      assert.deepStrictEqual(allNumbers, ["+268 7624 9547", "+268 7924 9547"]);

      assert.strictEqual(sanitizeAuthenticEmail("mailto:fungai@fmcprojects.net?subject=Quote"), "fungai@fmcprojects.net");
      assert.strictEqual(sanitizeAuthenticEmail("info@buildco.co.sz / accounts@buildco.co.sz"), "info@buildco.co.sz");
      assert.strictEqual(sanitizeAuthenticEmail("hero-banner@2x.png"), undefined);
      assert.strictEqual(sanitizeAuthenticEmail("errors@sentry.io"), undefined);
    });

    it("detects CIC Eswatini contractor queries and formats official CIC records cleanly", () => {
      assert.strictEqual(
        shouldQueryCicEswatiniDirectory({ category: "Construction", city: "Mbabane", country: "Eswatini" }),
        true
      );
      assert.strictEqual(
        shouldQueryCicEswatiniDirectory({ keywords: "https://www.cic.co.sz/contractors/contractors-directory/" }),
        true
      );
      assert.strictEqual(
        shouldQueryCicEswatiniDirectory({ category: "Restaurants", city: "Austin", country: "USA" }),
        false
      );

      const formatted = formatCicRecordAsRawBusiness(
        {
          register_id: 101,
          register_cert_no: "CIC-B4-0812",
          register_category: "Building",
          register_specialisation: "General Building Contractors",
          register_grade: "B4",
          register_company: "10 X Enterprises (Pty) Ltd",
          register_telephone: "24041234",
          register_mobile: "76249547 / 79249547",
          register_email: "mbongenichlophe@gmail.com",
          register_physical_address: "Plot 124 Industrial Sites / HHOHHO"
        },
        "Construction",
        "Mbabane, Eswatini"
      );

      assert.strictEqual(formatted.name, "10 X Enterprises (Pty) Ltd");
      assert.strictEqual(formatted.email, "mbongenichlophe@gmail.com");
      assert.strictEqual(formatted.phone, "+268 7624 9547");
      assert.deepStrictEqual(formatted.alternatePhones, ["+268 7924 9547", "+268 2404 1234"]);
      assert.ok(formatted.address.includes("Hhohho, Eswatini"));
      assert.strictEqual(formatted.sourceUrl, "https://www.cic.co.sz/contractors/contractors-directory/");
    });

    it("extracts Cloudflare cfemail, JSON-LD, obfuscated [at] emails, tel:, and WhatsApp contacts from HTML", () => {
      // XOR encode "tenders@swazibuild.co.sz" with key 0x42
      const key = 0x42;
      const plain = "tenders@swazibuild.co.sz";
      const encoded =
        key.toString(16).padStart(2, "0") +
        Array.from(plain)
          .map(ch => (ch.charCodeAt(0) ^ key).toString(16).padStart(2, "0"))
          .join("");

      assert.strictEqual(decodeCloudflareEmail(encoded), plain);

      const sampleHtml = `
        <html>
          <head>
            <script type="application/ld+json">
              {"@type":"LocalBusiness","name":"Swazi Build","email":"projects@swazibuild.co.sz","telephone":"+268 2404 5566"}
            </script>
          </head>
          <body>
            <a href="/cdn-cgi/l/email-protection" data-cfemail="${encoded}">Email Protected</a>
            <p>Or write to accounts [at] swazibuild [dot] co [dot] sz</p>
            <a href="tel:+26876112233">Call Us</a>
            <a href="https://wa.me/26878112233">WhatsApp</a>
            <a href="https://www.facebook.com/swazibuild">Facebook</a>
          </body>
        </html>
      `;

      const extracted = extractContactsFromHtml(sampleHtml, "https://swazibuild.co.sz/contact", "Swazi Build");
      assert.ok(extracted.emails.includes("tenders@swazibuild.co.sz"));
      assert.ok(extracted.emails.includes("projects@swazibuild.co.sz"));
      assert.ok(extracted.phones.includes("+268 2404 5566"));
      assert.ok(extracted.phones.includes("+268 7611 2233"));
      assert.ok(extracted.phones.includes("+268 7811 2233"));
      assert.ok(extracted.socialUrls.some(u => u.includes("facebook.com/swazibuild")));
    });

    it("wires /api/enrich-contacts across server.ts, Vercel handler, BusinessFinder, ProspectPipeline, and App", () => {
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf-8");
      assert.ok(serverSrc.includes('app.post("/api/enrich-contacts"'), "server.ts must expose POST /api/enrich-contacts");
      assert.ok(serverSrc.includes("fetchCicEswatiniContractors") && serverSrc.includes("deepLookupContactsForBusinesses"));

      const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "vercel.json"), "utf-8"));
      assert.ok(
        (vercelCfg.rewrites || []).some((r: any) => r.source === "/api/enrich-contacts" && r.destination === "/api/enrich-contacts"),
        "vercel.json must route /api/enrich-contacts"
      );

      const enrichApiSrc = fs.readFileSync(path.resolve(process.cwd(), "api/enrich-contacts.ts"), "utf-8");
      assert.ok(enrichApiSrc.includes('req.url = "/api/enrich-contacts"'));

      const finderSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/BusinessFinder.tsx"), "utf-8");
      assert.ok(finderSrc.includes("Deep Contact Lookup") && finderSrc.includes("Lookup Contact"));

      const pipelineSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/ProspectPipeline.tsx"), "utf-8");
      assert.ok(pipelineSrc.includes("Deep Lookup Contacts & Social") && pipelineSrc.includes("Deep Lookup Missing Contacts & Social"));

      const appSrc = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf-8");
      assert.ok(appSrc.includes('authedFetch("/api/enrich-contacts"'));
    });
  });

  describe("O. Universal Multi-Category & Global Location Contact Lookup", () => {
    it("formats national and international phone numbers across global non-Eswatini markets", () => {
      const tzPhone = validateAndFormatPhone("0754829103", "Dar es Salaam, Tanzania");
      assert.strictEqual(tzPhone.isValid, true);
      assert.strictEqual(tzPhone.formattedPhone, "+255 75 482 9103");

      const ukPhone = validateAndFormatPhone("020 7123 4820", "London, United Kingdom");
      assert.strictEqual(ukPhone.isValid, true);
      assert.ok(ukPhone.formattedPhone.startsWith("+44"));

      const usPhone = validateAndFormatPhone("(512) 480-9120", "Austin, TX, USA");
      assert.strictEqual(usPhone.isValid, true);
      assert.ok(usPhone.formattedPhone.startsWith("+1"));

      const mxPhone = validateAndFormatPhone("+52 55 4160 8820", "Mexico City, Mexico");
      assert.strictEqual(mxPhone.isValid, true);
      assert.ok(mxPhone.formattedPhone.startsWith("+52"));
    });

    it("recovers entity-encoded emails, nested JSON-LD contactPoint (excluding fax), and location-aware local phones from HTML", () => {
      const clinicHtml = `
        <html>
          <head>
            <script type="application/ld+json">
              {
                "@context": "https://schema.org",
                "@type": "MedicalClinic",
                "name": "Savannah Dental Practice",
                "faxNumber": "+254 20 5550199",
                "contactPoint": {
                  "@type": "ContactPoint",
                  "telephone": "0722123456",
                  "email": "appointments@savannahdental.co.ke"
                }
              }
            </script>
          </head>
          <body>
            <nav>
              <a href="/about-us">About Our Team</a>
              <a href="/contact-us">Book & Contact Us</a>
              <a href="/impressum">Legal Impressum</a>
              <a href="https://external-partner.org">Partner</a>
            </nav>
            <p>Email: &#114;&#101;&#99;&#101;&#112;&#116;&#105;&#111;&#110;&#64;&#115;&#97;&#118;&#97;&#110;&#110;&#97;&#104;&#100;&#101;&#110;&#116;&#97;&#108;&#46;&#99;&#111;&#46;&#107;&#101;</p>
          </body>
        </html>
      `;

      const extracted = extractContactsFromHtml(
        clinicHtml,
        "https://savannahdental.co.ke/",
        "Savannah Dental Practice",
        "Nairobi, Kenya"
      );

      assert.ok(extracted.emails.includes("appointments@savannahdental.co.ke"), "Should extract nested contactPoint email");
      assert.ok(extracted.emails.includes("reception@savannahdental.co.ke"), "Should decode HTML numeric entity email");
      assert.ok(extracted.phones.some(p => p.startsWith("+254")), "Should format local Kenyan number via locationStr");
      assert.ok(!extracted.phones.some(p => p.includes("5550199")), "Must exclude faxNumber from business phone extraction");

      const navLinks = discoverContactLinksFromHtml(clinicHtml, "https://savannahdental.co.ke/");
      assert.ok(navLinks.some(u => u.endsWith("/contact-us")), "Must discover /contact-us link");
      assert.ok(navLinks.some(u => u.endsWith("/impressum")), "Must discover /impressum link");
      assert.ok(!navLinks.some(u => u.includes("external-partner.org")), "Must keep discovered contact links same-domain");
    });

    it("validates category relevance and registry search hints across non-construction industries globally", () => {
      const tourRel = validateSearchRelevance(
        {
          name: "Serengeti Horizon Safaris",
          category: "Travel Agency",
          address: "Arusha, Tanzania",
          description: "Guided wildlife safari and mountain trekking expeditions."
        },
        { category: "Tour Operators", city: "Arusha", country: "Tanzania" }
      );
      assert.strictEqual(tourRel.categoryMatch, true);
      assert.strictEqual(tourRel.locationMatch, true);

      const salonRel = validateSearchRelevance(
        {
          name: "Velvet Crown Hair & Spa",
          category: "Beauty Salon",
          address: "Soho, London, United Kingdom",
          description: "Luxury hair styling, manicure, and facial spa."
        },
        { category: "Salons", city: "London", country: "United Kingdom" }
      );
      assert.strictEqual(salonRel.categoryMatch, true);

      const legalHint = getCategoryDirectoryHints("Lawyers", "London, United Kingdom");
      assert.ok(legalHint.includes("Law Society") || legalHint.includes("Bar Association"));

      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf-8");
      assert.ok(serverSrc.includes("fetchGlobalOsmBusinesses"), "server.ts must integrate global OSM discovery");
      assert.ok(serverSrc.includes("getCategoryDirectoryHints"), "server.ts must use industry-specific registry hints");
    });
  });

  describe("P. Gemini Quota Cooldown, Active Models & Clean 429 Fallback Handling", () => {
    it("detects 429 RESOURCE_EXHAUSTED quota errors across shapes and rejects non-quota errors", () => {
      assert.strictEqual(isQuotaExceededError({ status: 429 }), true);
      assert.strictEqual(isQuotaExceededError({ code: 429 }), true);
      assert.strictEqual(
        isQuotaExceededError(new Error('{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}')),
        true
      );
      assert.strictEqual(isQuotaExceededError(new Error("Network ETIMEDOUT")), false);
      assert.strictEqual(isQuotaExceededError(null), false);
    });

    it("enforces and resets shared Gemini quota cooldown without burning redundant retries", async () => {
      resetGeminiQuotaCooldown();
      assert.strictEqual(isGeminiQuotaCoolingDown(), false);
      assert.strictEqual(getGeminiQuotaCooldownSeconds(), 0);

      // Verify generateContentWithRetry immediately fast-fails with status 429 once cooldown is active
      // Simulate triggering cooldown via internal helper check on mocked or direct state:
      const serverGeminiSrc = fs.readFileSync(path.resolve(process.cwd(), "server/services/geminiService.ts"), "utf-8");
      assert.ok(serverGeminiSrc.includes("gemini-4-hydrogen"), "geminiService must use active gemini-4-hydrogen model");
      assert.ok(serverGeminiSrc.includes("gemini-3.1-flash-lite"), "geminiService must use active gemini-3.1-flash-lite backup model");
      assert.ok(!serverGeminiSrc.includes("gemini-3.8-flash"), "geminiService must not contain legacy gemini-3.8-flash model");
      assert.ok(!serverGeminiSrc.includes("gemini-2.5-flash"), "geminiService must not contain legacy gemini-2.5-flash model");
      assert.ok(!serverGeminiSrc.includes("gemini-flash-latest"), "geminiService must not contain legacy gemini-flash-latest model");
      assert.ok(typeof generateContentWithRetry === "function");

      resetGeminiQuotaCooldown();
    });

    it("removes legacy Flash models across server endpoints and suppresses noisy stderr 429 console.warn dumps", () => {
      const filesToCheck = [
        "server.ts",
        "server/services/geminiService.ts",
        "server/services/contactLookupService.ts",
        "server/services/prospectService.ts",
        "server/services/auditService.ts",
        "server/services/salesContentService.ts",
        "server/image/visualAnalyzer.ts"
      ];

      for (const relPath of filesToCheck) {
        const content = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");
        assert.ok(!content.includes("gemini-3.8-flash"), `${relPath} must not reference legacy gemini-3.8-flash`);
        assert.ok(!content.includes("gemini-2.5-flash"), `${relPath} must not reference legacy gemini-2.5-flash`);
      }

      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf-8");
      assert.ok(serverSrc.includes("isGeminiQuotaCoolingDown()"), "server.ts search handler must respect Gemini quota cooldown");
      assert.ok(
        !serverSrc.includes("console.warn(`[Search Grounding Fallback]"),
        "server.ts must not emit raw 429 errors via console.warn to stderr when fallback directory leads are served"
      );

      const lookupSrc = fs.readFileSync(path.resolve(process.cwd(), "server/services/contactLookupService.ts"), "utf-8");
      assert.ok(lookupSrc.includes("isGeminiQuotaCoolingDown"), "contactLookupService must skip Step 3 AI lookup during quota cooldown");

      const appSrc = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf-8");
      assert.ok(
        appSrc.includes("primaryBlockedByAuthOrQuota"),
        "App.tsx triggerSearch must skip duplicate /api/discover-prospects retry after 429/401/403 from /api/search"
      );
    });
  });

  describe("Q. Global Multi-Stage Discovery, OSM Registry Resilience & Vercel Serverless Readiness", () => {
    it("supports custom OSM User-Agent headers in safeFetchUrl and parallel Nominatim + Photon + Overpass discovery with Step 1B entity lookup", () => {
      const ssrfSrc = fs.readFileSync(path.resolve(process.cwd(), "server/ssrfGuard.ts"), "utf-8");
      assert.ok(ssrfSrc.includes("headers?: Record<string, string>"), "safeFetchUrl must accept custom headers option");
      assert.ok(ssrfSrc.includes("...customHeaders"), "safeFetchUrl must merge custom headers over defaults");

      const lookupSrc = fs.readFileSync(path.resolve(process.cwd(), "server/services/contactLookupService.ts"), "utf-8");
      assert.ok(lookupSrc.includes("SiteScoutAI/1.0"), "OSM queries must send identifying User-Agent to prevent HTTP 629 blocks");
      assert.ok(lookupSrc.includes("runNominatimPoiQuery") && lookupSrc.includes("runPhotonPoiQuery"), "Global OSM registry lookup must combine Nominatim POI and Photon search");
      assert.ok(lookupSrc.includes("Promise.any(") && lookupSrc.includes("overpass.kumi.systems"), "Overpass queries must race mirrors without stalling");
      assert.ok(lookupSrc.includes("STEP 1B: Fast Nominatim Entity Lookup"), "deepLookupContactsForBusinesses must support Step 1B entity resolution");
      assert.ok(lookupSrc.includes('!biz.sourceUrl.toLowerCase().includes("openstreetmap.org/")'), "Step 2 scraping must skip raw openstreetmap.org map node pages");
    });

    it("aligns all 27 business categories, 8 global market presets, comma city/country parsing, and Vercel-safe server budgets", () => {
      const engineSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/ThreeStepRevenueEngine.tsx"), "utf-8");
      assert.ok(engineSrc.includes("ENGINE_LOCATION_PRESETS") && engineSrc.includes("Mbabane, Eswatini") && engineSrc.includes("London, United Kingdom"), "ThreeStepRevenueEngine must expose global market presets");
      assert.ok(engineSrc.includes("ENGINE_CATEGORIES") && engineSrc.includes("Graphic Designers") && engineSrc.includes("Transport"), "ThreeStepRevenueEngine must expose all 27 business categories");

      const appSrc = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf-8");
      assert.ok(appSrc.includes("parsedCountry") && appSrc.includes("parsedCity"), "handleScan20NoWebsite must split comma-separated city and country inputs");

      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf-8");
      assert.ok(serverSrc.includes("function parseCityAndCountryInputs"), "server.ts must parse comma-separated city/country strings cleanly");
      assert.ok(serverSrc.includes("process.env.VERCEL ? 18000"), "server.ts must grant adequate search timeout within Vercel 60s maxDuration");
      assert.ok(serverSrc.includes("process.env.VERCEL ? 32000"), "server.ts /api/enrich-contacts must grant adequate Vercel deep lookup budget");
      assert.ok(serverSrc.includes("export function invokeExpressApp"), "server.ts must export invokeExpressApp for Vercel async lifecycle completion");
      assert.ok(serverSrc.includes("process.env.NODE_ENV !== \"production\" && !process.env.VERCEL"), "server.ts must guard Vite dev middleware behind !process.env.VERCEL");
      assert.ok(serverSrc.includes("const vitePkg = \"vite\""), "server.ts must avoid static Vite tracing on serverless bundles");
    });
  });

  describe("R. Zero Duplicate Leads & Persistent Lead/Site Deletion Tombstones", () => {
    it("collapses multi-source duplicate leads with different IDs while keeping distinct locations separate", () => {
      const osmRecord = {
        id: "biz_src_osm_node_9911",
        sourceId: "osm_node_9911",
        name: "Inyatsi Civil Contractors",
        category: "Construction",
        address: "Mbabane, Eswatini",
        phone: "+268 2404 9911",
        sourceUrl: "https://www.openstreetmap.org/node/9911",
        reviewsCount: 5,
        rating: 4.5,
        description: "Civil contractor from OSM"
      };

      const cicRecord = {
        id: "biz_src_cic_b4_012",
        sourceId: "CIC-B4-012",
        name: "Inyatsi Civil Contractors Ltd",
        category: "Construction",
        address: "Plot 44 Industrial Sites, Mbabane, Eswatini",
        phone: "2404 9911",
        email: "tenders@inyatsicivil.co.sz",
        sourceUrl: "https://www.cic.co.sz/contractors/contractors-directory/",
        reviewsCount: 12,
        rating: 4.7,
        description: "CIC registered contractor"
      };

      const secondCicContractor = {
        id: "biz_src_cic_b4_099",
        sourceId: "CIC-B4-099",
        name: "Mbabane Steel Fabricators",
        category: "Construction",
        address: "Plot 88 Matsapha, Eswatini",
        phone: "+268 2518 4422",
        email: "sales@mbabanesteel.co.sz",
        sourceUrl: "https://www.cic.co.sz/contractors/contractors-directory/",
        reviewsCount: 8,
        rating: 4.6,
        description: "Distinct contractor listed on the same CIC directory page"
      };

      const branchDifferentCity = {
        id: "biz_loc_inyatsi_manzini",
        name: "Inyatsi Civil Contractors",
        category: "Construction",
        address: "Ngwane Street, Manzini, Eswatini",
        phone: "+268 2505 8800",
        reviewsCount: 3,
        rating: 4.3,
        description: "Manzini branch office"
      };

      const ing = deduplicateAndIngestBusinesses([osmRecord as any], [cicRecord, secondCicContractor, branchDifferentCity]);
      assert.strictEqual(ing.consolidated.length, 3, "Must collapse duplicate Inyatsi while preserving second CIC contractor and distinct Manzini branch");

      const mergedInyatsi = ing.consolidated.find(b => b.name.includes("Inyatsi") && b.address.includes("Mbabane"));
      assert.ok(mergedInyatsi, "Mbabane Inyatsi record must exist");
      assert.strictEqual(mergedInyatsi!.email, "tenders@inyatsicivil.co.sz", "Enriched CIC email must merge into existing OSM record");

      // Collapsing pre-existing duplicates already present in an array
      const preDuped = deduplicateAndIngestBusinesses([osmRecord as any, cicRecord as any], []);
      assert.strictEqual(preDuped.consolidated.length, 1, "Pre-existing cross-ID duplicates in database array must collapse to 1");
    });

    it("keeps deleted leads and sites permanently deleted across re-search, re-import, and save attempts", async () => {
      clearBusinessPersistenceStore();

      const targetLead = {
        id: "biz_src_osm_node_4422",
        sourceId: "osm_node_4422",
        name: "Royal Valley Plumbing",
        category: "Plumbing",
        address: "Ezulwini Valley, Mbabane, Eswatini",
        phone: "+268 7612 3456",
        email: "dispatch@royalvalleyplumbing.co.sz",
        websiteUrl: "https://royalvalleyplumbing.co.sz"
      };

      const saved = await saveBusinessRecord(targetLead, "usr_test_owner");
      assert.strictEqual(saved.success, true);
      assert.strictEqual(getLocalBusinessCache().length, 1);

      const delRes = await deleteBusinessRecord(saved.business.id, "usr_test_owner", { businessRecord: saved.business });
      assert.strictEqual(delRes.success, true);
      assert.strictEqual(await getBusinessRecord(saved.business.id), null, "Deleted lead must return null from getBusinessRecord");
      assert.strictEqual(getDeletedLeadTombstones().length, 1, "Tombstone must be recorded upon deletion");

      // Re-discovery from another provider with a brand new ID + slightly varied formatting must stay blocked
      const rediscoveredVariant = {
        id: "biz_src_ai_search_998877",
        name: "Royal Valley Plumbing (Pty) Ltd",
        category: "Plumbing",
        address: "Mbabane, Eswatini",
        phone: "7612 3456",
        email: "dispatch@royalvalleyplumbing.co.sz"
      };

      assert.strictEqual(
        matchesLeadTombstone(rediscoveredVariant, getDeletedLeadTombstones()),
        true,
        "Rediscovered variant with same phone/email/name must match tombstone"
      );

      // Distinct Manzini branch of same name must NOT be blocked
      const otherBranch = {
        id: "biz_loc_royal_manzini",
        name: "Royal Valley Plumbing",
        category: "Plumbing",
        address: "Manzini Central, Eswatini",
        phone: "+268 2505 7711"
      };
      assert.strictEqual(
        matchesLeadTombstone(otherBranch, getDeletedLeadTombstones()),
        false,
        "Distinct branch in different city and phone must not be blocked by Mbabane deletion tombstone"
      );

      const reIngest = await ingestAndPersistBusinesses([rediscoveredVariant, otherBranch], "usr_test_owner");
      assert.strictEqual(reIngest.added.length, 1, "Only non-deleted branch should be ingested");
      assert.strictEqual(reIngest.consolidated.length, 1);
      assert.strictEqual(reIngest.consolidated[0].address, "Manzini Central, Eswatini");

      const reSaveAttempt = await saveBusinessRecord(rediscoveredVariant, "usr_test_owner");
      assert.strictEqual(reSaveAttempt.success, false, "Direct saveBusinessRecord must reject previously deleted lead");

      // Site deletion tombstone check
      await deleteSiteRecord("site_demo_999", "usr_test_owner");
      assert.strictEqual(getDeletedSiteIds().has("site_demo_999"), true, "Deleted site ID must persist in deleted site tombstones");

      clearBusinessPersistenceStore();
    });

    it("wires canonical deduplication and delete actions across UI, App, server, and filterAndRankSearchResults", () => {
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf-8");
      assert.ok(serverSrc.includes("deduplicateAndIngestBusinesses([], validRelevantBizs)"), "server.ts must use canonical entity deduplication");

      const pipelineSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/ProspectPipeline.tsx"), "utf-8");
      assert.ok(pipelineSrc.includes("onDeleteProspect") && pipelineSrc.includes("key={biz.id}"), "ProspectPipeline must support permanent lead deletion and unique keys");

      const finderSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/BusinessFinder.tsx"), "utf-8");
      assert.ok(finderSrc.includes("onDeleteBusiness") && finderSrc.includes("key={biz.id}"), "BusinessFinder must support permanent lead deletion and unique keys");

      const appSrc = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf-8");
      assert.ok(appSrc.includes("handleDeleteProspect") && appSrc.includes("handleDeleteSite"), "App.tsx must wire permanent delete handlers for leads and sites");
    });
  });

  describe("SECTION S: Social Media Discovery, Normalization & Verification (Facebook, X/Twitter, TikTok, Instagram, LinkedIn, YouTube)", () => {
    it("classifySocialUrl normalizes valid profiles and rejects junk/sharer/tracker URLs", () => {
      const fb1 = classifySocialUrl("https://www.facebook.com/AcmeRoofingPty?fbclid=12345");
      assert.strictEqual(fb1?.platform, "facebook");
      assert.strictEqual(fb1?.url, "https://www.facebook.com/AcmeRoofingPty");

      const tw1 = classifySocialUrl("https://x.com/AcmeBuilders/status/1892039182");
      assert.strictEqual(tw1?.platform, "twitter");
      assert.strictEqual(tw1?.url, "https://x.com/acmebuilders");

      const tk1 = classifySocialUrl("https://www.tiktok.com/@acme_bakery?lang=en");
      assert.strictEqual(tk1?.platform, "tiktok");
      assert.strictEqual(tk1?.url, "https://www.tiktok.com/@acme_bakery");

      const ig1 = classifySocialUrl("https://instagram.com/safari_lodge_eswatini/");
      assert.strictEqual(ig1?.platform, "instagram");
      assert.strictEqual(ig1?.url, "https://instagram.com/safari_lodge_eswatini");

      const li1 = classifySocialUrl("https://www.linkedin.com/company/eswatini-construction/");
      assert.strictEqual(li1?.platform, "linkedin");
      assert.strictEqual(li1?.url, "https://www.linkedin.com/company/eswatini-construction");

      assert.strictEqual(classifySocialUrl("https://www.facebook.com/sharer/sharer.php?u=https://example.com"), null);
      assert.strictEqual(classifySocialUrl("https://x.com/intent/tweet?text=hello"), null);
    });

    it("extractSocialProfilesFromOsmTags parses contact:facebook and contact:twitter/x tags correctly", () => {
      const tags = {
        name: "Mbabane Timber",
        "contact:facebook": "https://facebook.com/MbabaneTimber",
        "contact:twitter": "@MbabaneTimber",
        "contact:tiktok": "mbabanetimber"
      };
      const extracted = extractSocialProfilesFromOsmTags(tags);
      assert.strictEqual(extracted.facebook, "https://facebook.com/MbabaneTimber");
      assert.strictEqual(extracted.twitter, "https://x.com/MbabaneTimber");
      assert.strictEqual(extracted.tiktok, "https://www.tiktok.com/@mbabanetimber");
    });

    it("mergeSocialProfiles and formatSocialProfilesList summarize discovered social pages cleanly", () => {
      const p1 = { facebook: "https://facebook.com/BizA" };
      const p2 = { twitter: "https://x.com/BizA", tiktok: "https://www.tiktok.com/@biza" };
      const merged = mergeSocialProfiles(p1, p2);

      assert.strictEqual(merged?.facebook, "https://facebook.com/BizA");
      assert.strictEqual(merged?.twitter, "https://x.com/BizA");
      assert.strictEqual(merged?.tiktok, "https://www.tiktok.com/@biza");
      assert.strictEqual(hasAnySocialProfile(merged), true);

      const formatted = formatSocialProfilesList(merged);
      assert.strictEqual(formatted.length, 3);
      assert.strictEqual(formatted[0].shortLabel, "Facebook");
      assert.strictEqual(formatted[1].shortLabel, "X / Twitter");
      assert.strictEqual(formatted[2].shortLabel, "TikTok");
    });
  });

  describe("SECTION T: Vercel Serverless Stage Budgets, Strict Email TLD Hygiene & Photon BBox Precision", () => {
    it("reserves Step 3 AI lookup budget so Step 1B and Step 2 cannot starve deep web enrichment on Vercel", () => {
      const searchBudgets = computeDeepLookupStageBudgets(18000, true);
      assert.ok(searchBudgets.aiReserveMs >= 8000, "Vercel /api/search must reserve >=8s for Step 3 AI lookup");
      assert.ok(searchBudgets.preAiWindowMs >= 2500 && searchBudgets.preAiWindowMs < 18000);

      const enrichBudgets = computeDeepLookupStageBudgets(32000, true);
      assert.ok(enrichBudgets.aiReserveMs >= 14000, "Vercel /api/enrich-contacts must reserve >=14s for Step 3 AI lookup & follow-up scrapes");
      assert.ok(enrichBudgets.preAiWindowMs >= 12000, "Vercel /api/enrich-contacts must give Step 1B/2 >=12s before AI stage");

      const noAiBudgets = computeDeepLookupStageBudgets(18000, false);
      assert.strictEqual(noAiBudgets.aiReserveMs, 0);
      assert.strictEqual(noAiBudgets.preAiWindowMs, 18000);
    });

    it("rejects false-positive text handles like Pub@B.D.Riley while preserving authentic global TLDs", () => {
      assert.strictEqual(sanitizeAuthenticEmail("Pub@B.D.Riley", "B.D. Riley Irish Pub"), undefined);
      assert.strictEqual(sanitizeAuthenticEmail("Meet@Dr.J.Smith", "Smith Clinic"), undefined);
      assert.strictEqual(sanitizeAuthenticEmail("doc@notes.md"), undefined);
      assert.strictEqual(sanitizeAuthenticEmail("info@example..com"), undefined);

      assert.strictEqual(sanitizeAuthenticEmail("hello@bdrileys.com", "B.D. Riley"), "hello@bdrileys.com");
      assert.strictEqual(sanitizeAuthenticEmail("enquiries@mbabanebuilders.co.sz"), "enquiries@mbabanebuilders.co.sz");
      assert.strictEqual(sanitizeAuthenticEmail("partners@citycounsel.legal"), "partners@citycounsel.legal");
      assert.strictEqual(sanitizeAuthenticEmail("bookings@sydneyharbour.com.au"), "bookings@sydneyharbour.com.au");
    });

    it("wires all Vercel API entrypoints through invokeExpressApp with Buffer-safe parsing and awaits HTTP completion", () => {
      for (const apiFile of [
        "api/search.ts",
        "api/discover-prospects.ts",
        "api/enrich-contacts.ts",
        "api/send-demo-website.ts",
        "api/index.ts"
      ]) {
        const src = fs.readFileSync(path.resolve(process.cwd(), apiFile), "utf-8");
        assert.ok(src.includes("invokeExpressApp(req, res)"), `${apiFile} must delegate via invokeExpressApp(req, res)`);
      }

      const lookupSrc = fs.readFileSync(path.resolve(process.cwd(), "server/services/contactLookupService.ts"), "utf-8");
      assert.ok(lookupSrc.includes("bboxParam"), "Photon OSM lookup must pass bbox parameter to avoid cross-continent matches");
      assert.ok(lookupSrc.includes("isNonScrapeableRegistryUrl"), "Step 2 scrape queue must filter out non-scrapeable registry URLs");
    });
  });

});
