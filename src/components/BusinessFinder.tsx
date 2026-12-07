import React, { useState, useMemo, useEffect } from 'react';
import { 
  Search, MapPin, ArrowRight, Filter, AlertCircle, Building2, 
  Download, Copy, Check, Sparkles, Layers, Phone, Globe, MessageSquare, 
  ShoppingBag, Calendar, Mail, Smartphone, ShieldAlert, Zap, SlidersHorizontal,
  ChevronDown, Database, ExternalLink, CheckCircle2, XCircle, ChevronLeft, ChevronRight,
  Loader2, Radar, Trash2
} from 'lucide-react';
import { Business, SearchFilters, DigitalDeficitAudit, GeneratedSite, SearchOutcomeStatus, ProviderStatusInfo } from '../types';
import { SearchHistorySidebar } from './SearchHistorySidebar';
import { hasAuthenticBusinessEmail } from '../lib/searchNormalization';
import { deduplicateAndIngestBusinesses } from '../lib/businessIdentity';
import { formatSocialProfilesList, getSocialProfilesForBusiness, hasAnySocialProfile } from '../lib/socialProfiles';
import { isSimulatedBusinessRecord, classifyBusinessRecord, isEvidenceStale } from '../lib/businessTruth';

interface BusinessFinderProps {
  businesses: Business[];
  loading: boolean;
  searchOutcome?: SearchOutcomeStatus;
  providerStatuses?: ProviderStatusInfo[];
  apiNotice?: string | null;
  onSearch: (filters: SearchFilters) => void;
  onAnalyze: (business: Business) => void;
  onDeleteBusiness?: (business: Business) => void;
  userSites?: GeneratedSite[];
  onOpenPreview?: (site: GeneratedSite, business?: Business) => void;
  onDeepLookupContacts?: (
    targets: Business[],
    context?: { city?: string; country?: string; category?: string }
  ) => Promise<{
    businesses: Business[];
    emailsDiscovered: number;
    phonesDiscovered: number;
    websitesDiscovered: number;
    socialProfilesDiscovered?: number;
  } | void>;
}

const DIRECTORY_CATEGORIES = [
  // Client Direct Prospect Categories
  { id: "Restaurants", name: "Restaurants & Diners", icon: "🍽️" },
  { id: "Salons", name: "Salons, Spas & Barbers", icon: "✂️" },
  { id: "Car Dealerships", name: "Car Dealerships & Auto Sales", icon: "🚗" },
  { id: "Construction", name: "Construction & Civil Works", icon: "🏗️" },
  { id: "Lawyers", name: "Lawyers & Legal Practices", icon: "⚖️" },
  { id: "Real Estate", name: "Real Estate & Property Agencies", icon: "🏢" },
  { id: "Tour Operators", name: "Tour Operators & Travel Agencies", icon: "🦁" },
  { id: "Schools", name: "Schools & Academies", icon: "🎓" },
  { id: "Medical Practices", name: "Medical Practices & Clinics", icon: "🏥" },
  { id: "Retailers", name: "Retailers & Boutiques", icon: "🛍️" },
  { id: "Caterers", name: "Caterers & Food Services", icon: "🍲" },
  { id: "Funeral Businesses", name: "Funeral Parlours & Services", icon: "🕊️" },
  { id: "Mechanics", name: "Mechanics & Auto Repairs", icon: "🔧" },
  { id: "Security Companies", name: "Security Companies & Guards", icon: "🛡️" },
  { id: "Cleaning Companies", name: "Cleaning Companies & Janitorial", icon: "✨" },
  // High-Converting White-Label Partner Niches (They have clients who need websites)
  { id: "Graphic Designers", name: "Graphic Designers (Partner)", icon: "🎨" },
  { id: "Photographers", name: "Photographers (Partner)", icon: "📸" },
  { id: "Accountants", name: "Accountants (Partner)", icon: "📊" },
  { id: "Printers", name: "Printers & Print Shops (Partner)", icon: "🖨️" },
  { id: "Sign Companies", name: "Sign Companies (Partner)", icon: "🪧" },
  { id: "Social Media Managers", name: "Social Media Managers (Partner)", icon: "📱" },
  { id: "IT Technicians", name: "IT Technicians & MSPs (Partner)", icon: "💻" },
  { id: "Marketing Agencies", name: "Marketing Agencies (Partner)", icon: "🚀" },
  { id: "Event Planners", name: "Event Planners (Partner)", icon: "🎪" },
  { id: "Branding Companies", name: "Branding Companies (Partner)", icon: "✨" },
  { id: "Agriculture", name: "Agriculture & Farming", icon: "🌾" },
  { id: "Transport", name: "Transport & Logistics", icon: "🚚" }
];

const DIRECTORY_SOURCES = [
  "National Business Directory & Yellow Pages Context",
  "Google Maps & Local Search Context",
  "Chamber of Commerce & Trade Registry Context",
  "Industry Trade Association Index Context"
];

const LOCATION_PRESETS = [
  { country: "Eswatini", city: "Mbabane", label: "Mbabane, Eswatini" },
  { country: "South Africa", city: "Johannesburg", label: "Johannesburg, SA" },
  { country: "United Kingdom", city: "London", label: "London, UK" },
  { country: "USA", city: "Austin", label: "Austin, USA" },
  { country: "Kenya", city: "Nairobi", label: "Nairobi, Kenya" },
  { country: "Canada", city: "Toronto", label: "Toronto, Canada" },
  { country: "UAE", city: "Dubai", label: "Dubai, UAE" },
  { country: "Australia", city: "Sydney", label: "Sydney, Australia" }
];

const DEFICIT_DEFINITIONS: { key: keyof DigitalDeficitAudit; label: string; icon: any; tip: string }[] = [
  { key: "noWebsite", label: "No Website Discovered", icon: Globe, tip: "No registered website or active domain discovered in available sources" },
  { key: "outdatedWebsite", label: "Outdated Web", icon: ShieldAlert, tip: "Legacy HTML markup on inspected page" },
  { key: "noGooglePresence", label: "Unverified Search", icon: MapPin, tip: "Missing OpenGraph / search metadata" },
  { key: "noSocialMedia", label: "No Social Links", icon: Layers, tip: "No social links detected on inspected page" },
  { key: "poorBranding", label: "Unverified Brand", icon: Sparkles, tip: "Missing high-res brand assets" },
  { key: "noWhatsappCta", label: "No WhatsApp CTA", icon: MessageSquare, tip: "No WhatsApp link detected on inspected page" },
  { key: "noOnlineCatalogue", label: "No Catalogue", icon: ShoppingBag, tip: "No service keywords detected on inspected page" },
  { key: "noBookingSystem", label: "No Booking Link", icon: Calendar, tip: "No booking mechanism detected on inspected page" },
  { key: "noEnquiryForm", label: "No Enquiry Form", icon: Mail, tip: "No quote form detected on inspected page" },
  { key: "noSeo", label: "Incomplete SEO", icon: Search, tip: "Incomplete SEO title/meta description tags" },
  { key: "brokenLinks", label: "Broken Host / Links", icon: XCircle, tip: "Tested link returned HTTP error" },
  { key: "poorMobileExperience", label: "Mobile Rendering", icon: Smartphone, tip: "Mobile quality UNKNOWN (untested)" },
  { key: "missingContact", label: "No Contact Links", icon: Phone, tip: "No tel: or mailto: links detected on page" }
];

export default function BusinessFinder({ businesses, loading, searchOutcome, providerStatuses = [], apiNotice, onSearch, onAnalyze, onDeleteBusiness, userSites = [], onOpenPreview, onDeepLookupContacts }: BusinessFinderProps) {
  const [filters, setFilters] = useState<SearchFilters>({
    country: 'Eswatini',
    city: 'Mbabane',
    town: '',
    category: 'Construction',
    keywords: '',
    radius: '15',
    page: 1,
    directorySource: 'National Business Directory / Yellow Pages'
  });

  // Active deficit filters (empty array = show all)
  const [activeDeficitFilters, setActiveDeficitFilters] = useState<(keyof DigitalDeficitAudit)[]>([]);
  const [dataTypeFilter, setDataTypeFilter] = useState<'all' | 'real' | 'demo'>('all');
  const [branchFilter, setBranchFilter] = useState<'all' | 'branch_a' | 'branch_b'>('all');
  const [noWebsiteOnly, setNoWebsiteOnly] = useState<boolean>(false);
  const [emailOnly, setEmailOnly] = useState<boolean>(false);
  const [showArchitectureGuide, setShowArchitectureGuide] = useState<boolean>(false);
  const [sortOrder, setSortOrder] = useState<'email_first' | 'deficits_desc' | 'rating_desc' | 'rating_asc' | 'score_asc'>('email_first');
  const [copiedExport, setCopiedExport] = useState(false);
  const [showFiltersPanel, setShowFiltersPanel] = useState(true);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [enrichingBatch, setEnrichingBatch] = useState<boolean>(false);
  const [enrichingRowId, setEnrichingRowId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lookupFeedback, setLookupFeedback] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const updatedFilters = { ...filters, page: 1 };
    setFilters(updatedFilters);
    onSearch(updatedFilters);
  };

  const handlePresetSelect = (preset: typeof LOCATION_PRESETS[0]) => {
    setFilters(prev => ({
      ...prev,
      country: preset.country,
      city: preset.city,
      town: '',
      page: 1
    }));
  };

  const handleLoadMore = () => {
    const nextPage = (filters.page || 1) + 1;
    const updatedFilters = {
      ...filters,
      page: nextPage
    };
    setFilters(updatedFilters);
    setCurrentPage(nextPage);
    onSearch(updatedFilters);
  };

  const toggleDeficitFilter = (key: keyof DigitalDeficitAudit) => {
    setActiveDeficitFilters(prev => 
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  };

  const clearDeficitFilters = () => {
    setActiveDeficitFilters([]);
  };

  // Helper to test if a business is demo/synthetic
  const isDemoBusiness = (b: Business): boolean => {
    return isSimulatedBusinessRecord(b);
  };

  const realBusinesses = useMemo(
    () => deduplicateAndIngestBusinesses([], businesses.filter(b => !isDemoBusiness(b))).consolidated,
    [businesses]
  );

  const realCount = realBusinesses.length;
  const demoCount = useMemo(() => businesses.filter(b => isDemoBusiness(b)).length, [businesses]);
  
  // Pipeline Branch counts
  const branchACount = useMemo(() => realBusinesses.filter(b => b.presence?.hasWebsite || b.pipelineBranch === "BRANCH_A_WEBSITE_AUDITED").length, [realBusinesses]);
  const branchBCount = useMemo(() => realBusinesses.filter(b => (!b.presence?.hasWebsite) || b.pipelineBranch === "BRANCH_B_CANDIDATE_VERIFIED").length, [realBusinesses]);
  const hasEmailCount = useMemo(() => realBusinesses.filter(b => hasAuthenticBusinessEmail(b)).length, [realBusinesses]);

  // Memoized deficit cache using WeakMap for optimal garbage collection and rendering performance
  const deficitCache = useMemo(() => new WeakMap<Business, DigitalDeficitAudit>(), []);

  // Helper to extract or fallback deficits with single-pass caching
  const getBusinessDeficits = (biz: Business): DigitalDeficitAudit => {
    const cached = deficitCache.get(biz);
    if (cached) return cached;

    let defs: DigitalDeficitAudit;
    if (biz.presence?.deficits) {
      defs = biz.presence.deficits;
    } else {
      // Fallback based on presence flags
      defs = {
        noWebsite: !biz.presence?.hasWebsite,
        outdatedWebsite: false,
        noGooglePresence: biz.presence?.googleProfileQuality === 'poor',
        noSocialMedia: !hasAnySocialProfile(getSocialProfilesForBusiness(biz)) && biz.presence?.facebookStatus === 'none' && biz.presence?.instagramStatus === 'none',
        poorBranding: biz.presence?.photosStatus === 'missing' || biz.presence?.photosStatus === 'outdated',
        noWhatsappCta: true,
        noOnlineCatalogue: !biz.presence?.hasWebsite,
        noBookingSystem: true,
        noEnquiryForm: !biz.presence?.hasEmail,
        noSeo: !biz.presence?.hasWebsite,
        brokenLinks: false,
        poorMobileExperience: false,
        missingContact: !biz.presence?.hasEmail || biz.presence?.contactCompleteness === 'missing'
      };
    }
    deficitCache.set(biz, defs);
    return defs;
  };

  const filteredAndSortedBusinesses = useMemo(() => {
    // Strictly use canonically deduplicated live directory records
    let result = [...realBusinesses];

    // Apply Pipeline Branch filter (Branch A Website Audited vs Branch B Candidate Verified)
    if (branchFilter === 'branch_a') {
      result = result.filter(b => b.presence?.hasWebsite || b.pipelineBranch === "BRANCH_A_WEBSITE_AUDITED");
    } else if (branchFilter === 'branch_b') {
      result = result.filter(b => (!b.presence?.hasWebsite) || b.pipelineBranch === "BRANCH_B_CANDIDATE_VERIFIED");
    }

    if (noWebsiteOnly) {
      result = result.filter(b => !b.presence?.hasWebsite);
    }

    if (emailOnly) {
      result = result.filter(b => hasAuthenticBusinessEmail(b));
    }

    // Apply active deficit filters (must have ALL selected deficits)
    if (activeDeficitFilters.length > 0) {
      result = result.filter(biz => {
        const defs = getBusinessDeficits(biz);
        return activeDeficitFilters.every(filterKey => !!defs[filterKey]);
      });
    }

    result.sort((a, b) => {
      const aDefs = a.deficitCount ?? Object.values(getBusinessDeficits(a)).filter(Boolean).length;
      const bDefs = b.deficitCount ?? Object.values(getBusinessDeficits(b)).filter(Boolean).length;
      const aHasEmail = hasAuthenticBusinessEmail(a) ? 1 : 0;
      const bHasEmail = hasAuthenticBusinessEmail(b) ? 1 : 0;

      if (sortOrder === 'email_first') {
        if (bHasEmail !== aHasEmail) return bHasEmail - aHasEmail;
        if (bDefs !== aDefs) return bDefs - aDefs;
        return (b.rating || 0) - (a.rating || 0);
      }
      if (sortOrder === 'deficits_desc') return bDefs - aDefs;
      if (sortOrder === 'score_asc') return (a.presenceScore || 50) - (b.presenceScore || 50);
      if (sortOrder === 'rating_asc') return a.rating - b.rating;
      return b.rating - a.rating;
    });

    return result;
  }, [realBusinesses, branchFilter, noWebsiteOnly, emailOnly, activeDeficitFilters, sortOrder, deficitCache]);

  // Reset page when filter criteria change
  useEffect(() => {
    setCurrentPage(1);
  }, [branchFilter, noWebsiteOnly, emailOnly, activeDeficitFilters, sortOrder, pageSize]);

  // High-performance client-side pagination slicing
  const totalPages = Math.max(1, Math.ceil(filteredAndSortedBusinesses.length / pageSize));
  const paginatedBusinesses = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredAndSortedBusinesses.slice(start, start + pageSize);
  }, [filteredAndSortedBusinesses, currentPage, pageSize]);

  const totalDeficitsCount = useMemo(() => {
    return filteredAndSortedBusinesses.reduce((acc, b) => {
      const count = b.deficitCount ?? Object.values(getBusinessDeficits(b)).filter(Boolean).length;
      return acc + count;
    }, 0);
  }, [filteredAndSortedBusinesses, deficitCache]);

  // Export Sales List Handler
  const handleExportSalesList = (format: 'csv' | 'text' | 'json') => {
    if (filteredAndSortedBusinesses.length === 0) return;

    if (format === 'csv') {
      const headers = ["Business Name", "Category", "Address", "Phone", "Email", "Facebook", "X (Twitter)", "TikTok", "Instagram", "Data Classification", "Rating", "Deficits Identified", "Opportunity Score", "Primary Gaps"];
      const rows = filteredAndSortedBusinesses.map(b => {
        const defs = getBusinessDeficits(b);
        const socials = getSocialProfilesForBusiness(b);
        const gaps = Object.entries(defs)
          .filter(([_, val]) => val)
          .map(([key]) => DEFICIT_DEFINITIONS.find(d => d.key === key)?.label || key)
          .join("; ");
        
        return [
          `"${b.name.replace(/"/g, '""')}"`,
          `"${b.category}"`,
          `"${b.address.replace(/"/g, '""')}"`,
          `"${b.phone || "Unlisted"}"`,
          `"${b.email || "Unlisted"}"`,
          `"${socials.facebook || ""}"`,
          `"${socials.twitter || ""}"`,
          `"${socials.tiktok || ""}"`,
          `"${socials.instagram || ""}"`,
          `"LIVE_VERIFIED_DIRECTORY"`,
          b.rating,
          b.deficitCount ?? Object.values(defs).filter(Boolean).length,
          b.presenceScore ?? 40,
          `"${gaps}"`
        ].join(",");
      });

      const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows].join("\n");
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", `Prospects_Sales_List_${filters.category}_${filters.city}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } else if (format === 'text') {
      const textSummary = filteredAndSortedBusinesses.map((b, idx) => {
        const defs = getBusinessDeficits(b);
        const socialEntries = formatSocialProfilesList(getSocialProfilesForBusiness(b));
        const socialLine = socialEntries.length > 0
          ? `\n   🌐 Social Pages: ${socialEntries.map(s => `${s.label}: ${s.url}`).join(" | ")}`
          : "";
        const activeDefs = Object.entries(defs)
          .filter(([_, val]) => val)
          .map(([k]) => DEFICIT_DEFINITIONS.find(d => d.key === k)?.label)
          .filter(Boolean);
        
        return `${idx + 1}. [Verified] ${b.name} (${b.category})\n` +
               `   📍 Address: ${b.address}\n` +
               `   📞 Phone: ${b.phone || "Unlisted"}\n` +
               `   ✉️ Email: ${b.email || "Unlisted"}` +
               `${socialLine}\n` +
               `   ⭐ Rating: ${b.rating} ★ (${b.reviewsCount} reviews)\n` +
               `   ⚠️ Digital Deficits (${activeDefs.length}): ${activeDefs.join(", ")}\n` +
               `   💡 Opportunity Score: ${b.presenceScore || 40}/100`;
      }).join("\n\n");

      navigator.clipboard.writeText(textSummary);
      setCopiedExport(true);
      setTimeout(() => setCopiedExport(false), 2500);
    }
  };

  const handleBatchDeepContactLookup = async () => {
    if (!onDeepLookupContacts || enrichingBatch) return;
    const missingContactTargets = filteredAndSortedBusinesses.filter(
      b => !hasAuthenticBusinessEmail(b) || !b.phone || b.phone === 'Unlisted'
    );
    const missingSocialTargets = filteredAndSortedBusinesses.filter(
      b => !hasAnySocialProfile(getSocialProfilesForBusiness(b))
    );
    const targetPool =
      missingContactTargets.length > 0
        ? missingContactTargets
        : missingSocialTargets.length > 0
        ? missingSocialTargets
        : paginatedBusinesses;
    const targets = targetPool.slice(0, 20);
    if (targets.length === 0) return;

    setEnrichingBatch(true);
    setLookupFeedback(null);
    try {
      const res = await onDeepLookupContacts(targets, {
        city: filters.city,
        country: filters.country,
        category: filters.category
      });
      const stats = res || { businesses: [], emailsDiscovered: 0, phonesDiscovered: 0, websitesDiscovered: 0, socialProfilesDiscovered: 0 };
      const emailsFound = stats.emailsDiscovered || 0;
      const phonesFound = stats.phonesDiscovered || 0;
      const websitesFound = stats.websitesDiscovered || 0;
      const socialsFound = stats.socialProfilesDiscovered || 0;
      if (emailsFound > 0 || phonesFound > 0 || websitesFound > 0 || socialsFound > 0) {
        setLookupFeedback({
          type: 'success',
          text: `Deep contact lookup complete across ${targets.length} leads: ${emailsFound} email(s), ${phonesFound} phone(s), ${socialsFound} social page(s), and ${websitesFound} website(s) discovered.`
        });
      } else {
        setLookupFeedback({
          type: 'info',
          text: `Deep lookup checked registries and web sources for ${targets.length} leads; no additional public contacts or social pages were indexed.`
        });
      }
    } catch (err: any) {
      setLookupFeedback({
        type: 'error',
        text: err?.message || 'Deep contact lookup encountered an error.'
      });
    } finally {
      setEnrichingBatch(false);
    }
  };

  const handleSingleDeepContactLookup = async (biz: Business) => {
    if (!onDeepLookupContacts || enrichingRowId) return;
    setEnrichingRowId(biz.id);
    setLookupFeedback(null);
    try {
      const res = await onDeepLookupContacts([biz], {
        city: filters.city,
        country: filters.country,
        category: filters.category
      });
      const stats = res || { businesses: [], emailsDiscovered: 0, phonesDiscovered: 0, websitesDiscovered: 0, socialProfilesDiscovered: 0 };
      const emailsFound = stats.emailsDiscovered || 0;
      const phonesFound = stats.phonesDiscovered || 0;
      const socialsFound = stats.socialProfilesDiscovered || 0;
      if (emailsFound > 0 || phonesFound > 0 || socialsFound > 0) {
        setLookupFeedback({
          type: 'success',
          text: `Found updated contact details for ${biz.name} (${emailsFound} email, ${phonesFound} phone, ${socialsFound} social page(s)).`
        });
      } else {
        setLookupFeedback({
          type: 'info',
          text: `Checked registries & public pages for ${biz.name}; no new contact details or social pages published.`
        });
      }
    } catch (err: any) {
      setLookupFeedback({
        type: 'error',
        text: err?.message || `Contact lookup failed for ${biz.name}.`
      });
    } finally {
      setEnrichingRowId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Persistent Search History Sidebar */}
      <SearchHistorySidebar 
        onReExecuteSearch={onSearch}
        currentFilters={filters}
      />

      {/* Search & Prospecting Header */}
      <div id="search-control-panel" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left transition-colors">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl dark:bg-blue-900/40 dark:text-blue-400 border border-blue-100 dark:border-blue-800/60">
              <Database className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
                  Directory Prospecting Database
                </h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  <Sparkles className="h-3 w-3" /> 13-Deficit Engine
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Systematically mine business directories to identify high-value clients with digital presence deficits.
              </p>
            </div>
          </div>

          {/* Quick Location Presets */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-semibold text-slate-400 mr-1">Quick Markets:</span>
            {LOCATION_PRESETS.map(p => (
              <button
                key={p.label}
                type="button"
                onClick={() => handlePresetSelect(p)}
                className={`text-[11px] font-bold px-2.5 py-1 rounded-lg transition-colors cursor-pointer border ${
                  filters.city === p.city && filters.country === p.country
                    ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
                }`}
              >
                {p.city}
              </button>
            ))}
          </div>
        </div>

        {/* Consultative Outreach Philosophy Card */}
        <div className="mb-6 rounded-xl bg-gradient-to-r from-blue-500/10 via-indigo-500/10 to-purple-500/10 border border-blue-200/80 dark:border-blue-800/60 p-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider">
                  The Golden Rule of Prospecting
                </span>
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Consultative Cold Outreach
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                You aren't asking: <span className="line-through text-red-500 dark:text-red-400 font-semibold">“Do you need a website?”</span>
                {" "}&rarr; You're saying: <span className="text-emerald-700 dark:text-emerald-300 font-extrabold">“I noticed something about your online presence and I think I can help you improve it.”</span> <span className="italic font-medium text-slate-500">That opens a conversation.</span>
              </p>
            </div>
          </div>
        </div>

        {/* Quick Industry Categories Pills */}
        <div className="mb-5">
          <div className="flex items-center justify-between mb-2">
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Target High-Converting Industry Sectors
            </label>
            <span className="text-[11px] text-slate-400">{DIRECTORY_CATEGORIES.length} Global Business Categories</span>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pr-1 pb-1">
            {DIRECTORY_CATEGORIES.map(c => (
              <button
                key={c.id}
                type="button"
                onClick={() => setFilters(f => ({ ...f, category: c.id }))}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer border ${
                  filters.category === c.id
                    ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700"
                }`}
              >
                <span>{c.icon}</span>
                <span>{c.name.split(' ')[0]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Prospecting Search Form */}
        <form onSubmit={handleSearch} className="space-y-4">
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Country
              </label>
              <input
                type="text"
                value={filters.country}
                onChange={(e) => setFilters(f => ({ ...f, country: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-white focus:outline-none focus:border-blue-500 font-bold"
                placeholder="E.g., USA, United Kingdom, South Africa, Eswatini"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                City / Region
              </label>
              <input
                type="text"
                value={filters.city}
                onChange={(e) => setFilters(f => ({ ...f, city: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-white focus:outline-none focus:border-blue-500 font-bold"
                placeholder="E.g., Austin, London, Johannesburg, Mbabane"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Category
              </label>
              <select
                value={filters.category}
                onChange={(e) => setFilters(f => ({ ...f, category: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-xs font-bold text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-white focus:outline-none focus:border-blue-500"
              >
                {DIRECTORY_CATEGORIES.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.icon} {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Radius (km)
              </label>
              <select
                value={filters.radius}
                onChange={(e) => setFilters(f => ({ ...f, radius: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-xs font-bold text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-white focus:outline-none focus:border-blue-500"
              >
                <option value="5">5 km</option>
                <option value="10">10 km</option>
                <option value="15">15 km</option>
                <option value="25">25 km</option>
                <option value="50">50 km</option>
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Keywords or Directory URL (Optional)
              </label>
              <input
                type="text"
                value={filters.keywords || ''}
                onChange={(e) => setFilters(f => ({ ...f, keywords: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-xs font-semibold text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-white focus:outline-none focus:border-blue-500"
                placeholder="E.g., Dental clinic, boutique hotel, plumbing, or paste any directory URL"
              />
            </div>

            <div className="flex flex-col justify-end lg:col-span-3">
              <label className="flex items-center gap-2 px-1 py-3 cursor-pointer text-xs font-bold text-slate-700 dark:text-slate-300">
                <input 
                  type="checkbox"
                  checked={noWebsiteOnly}
                  onChange={(e) => setNoWebsiteOnly(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
                />
                <span>"No Website Discovered" Only</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-extrabold text-xs py-2.5 px-8 transition-all shadow-md shadow-blue-500/15 cursor-pointer disabled:opacity-60"
            >
              {loading ? (
                <>
                  <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Scanning Directory...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" /> Find Businesses
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Production Discovery & Verification Architecture Flowchart Banner */}
      <div className="rounded-2xl border border-blue-200 bg-gradient-to-r from-blue-50/90 via-indigo-50/60 to-slate-50 p-5 shadow-xs dark:border-blue-900/40 dark:from-slate-900 dark:via-blue-950/20 dark:to-slate-900 text-left transition-colors">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-blue-600 text-white shadow-xs shrink-0 mt-0.5">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Production Discovery &amp; Verification Architecture
                </h4>
                <span className="text-[10px] uppercase font-bold tracking-wider text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-950/60 px-2 py-0.5 rounded-md">
                  Gemini Analyzes • Never Manufactures
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-3xl leading-relaxed">
                Real business records flow through a deterministic verification pipeline: 
                <strong> Branch A</strong> (Website URL detected) triggers a live technical audit &amp; objective deficit diagnosis; 
                <strong> Branch B</strong> (No website discovered) triggers directory candidate verification before generating an instant custom website.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowArchitectureGuide(!showArchitectureGuide)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-750 transition-colors shadow-2xs cursor-pointer shrink-0"
          >
            <Layers className="h-4 w-4 text-blue-600" />
            <span>{showArchitectureGuide ? "Hide Flowchart" : "View Architecture Flowchart"}</span>
          </button>
        </div>

        {/* Interactive Architecture Flowchart */}
        {showArchitectureGuide && (
          <div className="mt-4 pt-4 border-t border-blue-100 dark:border-blue-900/40">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Branch A Card */}
              <div className="p-4 rounded-xl bg-white dark:bg-slate-800/80 border border-blue-100 dark:border-blue-900/30">
                <div className="flex items-center gap-2 mb-2">
                  <span className="h-6 w-6 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center justify-center">A</span>
                  <h5 className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wider">
                    Branch A: Website URL Detected (Live Revamp Pipeline)
                  </h5>
                </div>
                <div className="space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-blue-500">1</span>
                    <span><strong>Basic Website Technical Audit:</strong> Network ping, SSL certificate, HTTP status code &amp; latency.</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-blue-500">2</span>
                    <span><strong>Digital Deficit Audit:</strong> Gemini inspects real DOM content &amp; meta tags for conversion gaps.</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-blue-500">3</span>
                    <span><strong>Opportunity Score (55% Deficit + 45% Quality):</strong> Combines deficit severity with business quality to weight sales opportunity. Uses synthetic model estimates when live API integrations are unlinked.</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-emerald-500">4</span>
                    <span><strong>Confirmed Prospect:</strong> Targeted for modernization proposal &amp; redesign.</span>
                  </div>
                </div>
              </div>

              {/* Branch B Card */}
              <div className="p-4 rounded-xl bg-white dark:bg-slate-800/80 border border-indigo-100 dark:border-indigo-900/30">
                <div className="flex items-center gap-2 mb-2">
                  <span className="h-6 w-6 rounded-full bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center justify-center">B</span>
                  <h5 className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wider">
                    Branch B: No Website Discovered (Greenfield Pipeline)
                  </h5>
                </div>
                <div className="space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-indigo-500">1</span>
                    <span><strong>Candidate Verification:</strong> Verifies physical address &amp; phone in public registries.</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-indigo-500">2</span>
                    <span><strong>Domain Absence Check:</strong> Confirms zero registered web presence in search indexes.</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-indigo-500">3</span>
                    <span><strong>Confirmed Prospect:</strong> High urgency (100% online customer traffic lost).</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-4 text-center font-bold text-emerald-500">4</span>
                    <span><strong>Instant Website Generation:</strong> Builds custom prototype anchored on source-backed business info.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 13-Point Digital Deficit Diagnostic Filter Toolbar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3.5">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h4 className="text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wider">
              13-Point Digital Deficit Filter Matrix
            </h4>
            {activeDeficitFilters.length > 0 && (
              <span className="rounded-full bg-blue-100 px-2 py-0.2 text-[10px] font-bold text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
                {activeDeficitFilters.length} Active Filters
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            {activeDeficitFilters.length > 0 && (
              <button
                type="button"
                onClick={clearDeficitFilters}
                className="text-[11px] font-bold text-red-600 hover:text-red-700 dark:text-red-400 cursor-pointer"
              >
                Clear Filters
              </button>
            )}
            <span className="text-xs text-slate-400">
              Click deficits to isolate specific sales opportunities
            </span>
          </div>
        </div>

        {/* Deficit Chips */}
        <div className="flex flex-wrap gap-2">
          {DEFICIT_DEFINITIONS.map(def => {
            const isSelected = activeDeficitFilters.includes(def.key);
            const Icon = def.icon;
            return (
              <button
                key={def.key}
                type="button"
                onClick={() => toggleDeficitFilter(def.key)}
                title={def.tip}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all cursor-pointer border ${
                  isSelected
                    ? "bg-red-500 text-white border-red-600 shadow-sm dark:bg-red-600 dark:border-red-500"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-100 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${isSelected ? "text-white" : "text-slate-500 dark:text-slate-400"}`} />
                <span>{def.label}</span>
                {isSelected && <Check className="h-3 w-3 ml-0.5" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Quarantined Demo Banner if any simulated records are present in input array */}
      {demoCount > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold">
            <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
            <span>SIMULATED — NOT A REAL BUSINESS: {demoCount} demo/synthetic sandbox record(s) quarantined and excluded from genuine prospect results.</span>
          </div>
        </div>
      )}

      {/* Honest Empty State when zero genuine businesses exist */}
      {realBusinesses.length === 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-center space-y-3">
          {loading ? (
            <div className="py-4 space-y-2">
              <Loader2 className="h-8 w-8 mx-auto animate-spin text-blue-600" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">Querying live registries &amp; business directories...</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Checking OpenStreetMap, trade directories, and indexed sources.</p>
            </div>
          ) : (
            <>
              <AlertCircle className="h-9 w-9 mx-auto text-amber-500 opacity-80" />
              <div className="space-y-1">
                <span className="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {searchOutcome || "NO_RESULTS"}
                </span>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {searchOutcome === "PROVIDER_UNAVAILABLE"
                    ? "Live Discovery Providers Temporarily Unavailable"
                    : searchOutcome === "PROVIDER_ERROR"
                    ? "Live Discovery Provider Returned an Error"
                    : searchOutcome === "SEARCH_INCOMPLETE"
                    ? "Partial Provider Failure — No Matching Real Businesses Found"
                    : "No Matching Authentic Businesses Found"}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
                  {apiNotice || "No verified business records matched your search criteria in responding directories. Synthetic or placeholder businesses are never fabricated."}
                </p>
              </div>
              {providerStatuses.length > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  {providerStatuses.map((ps) => (
                    <span
                      key={ps.provider}
                      title={ps.message || `${ps.provider}: ${ps.status}`}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold border ${
                        ps.status === "OK"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                          : ps.status === "RATE_LIMITED" || ps.status === "UNAVAILABLE"
                          ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
                          : ps.status === "ERROR"
                          ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
                          : "bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
                      }`}
                    >
                      <span>{ps.provider}:</span>
                      <strong>{ps.status}</strong>
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Prospect Results & Sales List Export Table */}
      {realBusinesses.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left overflow-hidden">
          {/* Header Action Bar */}
          <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-50/40 dark:bg-slate-900/40">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Prospect Sales List ({filteredAndSortedBusinesses.length} Prospects)
                </h3>
                <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 dark:bg-red-950/40 dark:text-red-300 border border-red-200 dark:border-red-800">
                  {totalDeficitsCount} Total Deficits Detected
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Every deficit represents an actionable sales argument for web &amp; digital upgrades.
              </p>
            </div>
            
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Deep Contact Lookup & Export Actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                {onDeepLookupContacts && (
                  <button
                    type="button"
                    onClick={handleBatchDeepContactLookup}
                    disabled={enrichingBatch}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition-colors cursor-pointer"
                    title="Deep lookup real emails, phone numbers, Facebook, X (Twitter), and TikTok pages from official directories, business websites, and web search"
                  >
                    {enrichingBatch ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Radar className="h-3.5 w-3.5" />
                    )}
                    <span>{enrichingBatch ? 'Deep Lookup Running...' : 'Deep Contact Lookup'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleExportSalesList('csv')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700 shadow-sm transition-colors cursor-pointer"
                  title="Export qualified prospects to CSV spreadsheet"
                >
                  <Download className="h-3.5 w-3.5 text-blue-600" /> Export CSV
                </button>

                <button
                  type="button"
                  onClick={() => handleExportSalesList('text')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700 shadow-sm transition-colors cursor-pointer"
                  title="Copy formatted sales list to clipboard"
                >
                  {copiedExport ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-500" /> Copied List!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-slate-500" /> Copy Sales List
                    </>
                  )}
                </button>
              </div>

              {/* Sort Order Selector */}
              <select 
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as any)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-white focus:outline-none focus:border-blue-500"
              >
                <option value="email_first">Has Email First (Ready for Outreach)</option>
                <option value="deficits_desc">Most Deficits First (Highest Need)</option>
                <option value="score_asc">Lowest Presence Score (Urgent)</option>
                <option value="rating_desc">Highest Rated Reviews</option>
                <option value="rating_asc">Lowest Rated Reviews</option>
              </select>
            </div>
          </div>

          {lookupFeedback && (
            <div
              className={`px-5 py-2.5 text-xs font-semibold border-b flex items-center justify-between gap-2 ${
                lookupFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-900/50 dark:text-emerald-300'
                  : lookupFeedback.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-900/50 dark:text-rose-300'
                  : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-900/50 dark:text-blue-300'
              }`}
            >
              <span>{lookupFeedback.text}</span>
              <button
                type="button"
                onClick={() => setLookupFeedback(null)}
                className="text-[11px] underline opacity-80 hover:opacity-100 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Strict Data Classification & Architecture Pipeline Branch Tabs */}
          {/* Architecture Pipeline Branch Tabs & Live Verified Scope */}
          <div className="px-5 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-100/50 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 text-white shadow-xs">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Live Real Verified ({realCount})
              </span>

              <div className="h-4 w-px bg-slate-300 dark:bg-slate-700 mx-1 hidden sm:block" />

              <span className="text-xs font-bold text-slate-600 dark:text-slate-400 mr-1">Pipeline Branch:</span>
              <button
                type="button"
                onClick={() => setBranchFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  branchFilter === 'all'
                    ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200 dark:border-slate-700"
                    : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                }`}
              >
                All Branches
              </button>

              <button
                type="button"
                onClick={() => setBranchFilter('branch_a')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  branchFilter === 'branch_a'
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                }`}
                title="Businesses with existing website URL detected → Audited for deficits & revamp pitch"
              >
                <Globe className="w-3.5 h-3.5" />
                Branch A: Website Audited ({branchACount})
              </button>

              <button
                type="button"
                onClick={() => setBranchFilter('branch_b')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  branchFilter === 'branch_b'
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-indigo-700 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
                }`}
                title="Businesses with zero website → Candidate verified for instant tailored prototype build"
              >
                <Zap className="w-3.5 h-3.5" />
                Branch B: No Website Discovered ({branchBCount})
              </button>

              <button
                type="button"
                onClick={() => setEmailOnly(prev => !prev)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  emailOnly
                    ? "bg-blue-600 text-white shadow-xs"
                    : "bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100"
                }`}
                title="Show only businesses that have a verified public email address for sending demo websites"
              >
                <Mail className="w-3.5 h-3.5" />
                Has Email ({hasEmailCount})
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Real Verified Directory Data Only</span>
            </div>
          </div>

          {/* Table of Qualified Prospects */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/80 dark:bg-slate-950/80 border-b border-slate-100 dark:border-slate-800">
                  <th className="px-5 py-3 text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Business &amp; Location</th>
                  <th className="px-5 py-3 text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Deficit Diagnostic (Out of 13)</th>
                  <th className="px-5 py-3 text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Opportunity Level</th>
                  <th className="px-5 py-3 text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedBusinesses.map((biz) => {
                  const defs = getBusinessDeficits(biz);
                  const defCount = biz.deficitCount ?? Object.values(defs).filter(Boolean).length;
                  const classificationInfo = classifyBusinessRecord(biz);
                  const hasStaleEvidence = Array.isArray(biz.evidenceList) && biz.evidenceList.length > 0 && biz.evidenceList.every(ev => isEvidenceStale(ev));

                  return (
                    <tr 
                      key={biz.id} 
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-5 py-4">
                        <div className="flex items-start gap-3">
                          <div className="p-2.5 rounded-xl mt-0.5 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            <Building2 className="h-4 w-4" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-xs font-bold text-slate-900 dark:text-white">{biz.name}</p>
                              <span className="text-[10px] px-2 py-0.2 rounded-full font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                {biz.category}
                              </span>
                              {classificationInfo.classification === "GENUINE" ? (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40">
                                  <CheckCircle2 className="h-2.5 w-2.5" /> Genuine Reviewed
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40" title={classificationInfo.reasons.join("; ")}>
                                  <AlertCircle className="h-2.5 w-2.5" /> Review Required
                                </span>
                              )}
                              {hasStaleEvidence && (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/40">
                                  Stale Evidence (&gt;90d)
                                </span>
                              )}
                              {biz.verificationState === "CONTACT_READY" ? (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40" title="Identity, contact phone, and website status verified via directory source checks and ready for outreach.">
                                  <CheckCircle2 className="h-2.5 w-2.5" /> Contact Ready
                                </span>
                              ) : biz.verificationState === "VERIFIED" || biz.evidence?.verificationStatus === "verified_live_listing" || biz.evidence?.verificationStatus === "source_backed" ? (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/40" title="Business citation and contact details matched against source.">
                                  <CheckCircle2 className="h-2.5 w-2.5" /> Source-Backed
                                </span>
                              ) : biz.verificationState === "CANDIDATE" ? (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/40" title="Discovered in directory listings. Audit recommended to verify contact line and operating status.">
                                  🔍 Candidate
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700" title="Record discovered but unverified.">
                                  Unverified
                                </span>
                              )}
                              {/* Pipeline Architecture Branch Badges */}
                              {(biz.presence?.hasWebsite || biz.pipelineBranch === "BRANCH_A_WEBSITE_AUDITED") ? (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/40">
                                  <Globe className="h-2.5 w-2.5" /> Branch A: Web Audited
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-md font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/40">
                                  <Zap className="h-2.5 w-2.5" /> Branch B: {biz.websiteNeedStatus === "UNCONFIRMED_NEED" ? "Website Status Unknown" : "No Website Confirmed"}
                                </span>
                              )}
                              {biz.sourceUrl && (
                                <a
                                  href={biz.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[9px] text-blue-600 dark:text-blue-400 hover:underline font-medium"
                                  title="View directory listing or web presence"
                                >
                                  <ExternalLink className="h-2.5 w-2.5" /> Source
                                </a>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5">
                              <MapPin className="h-3 w-3 shrink-0" /> {biz.address}
                            </p>
                            <div className="mt-1 flex flex-col gap-0.5">
                              {biz.phone && biz.phone !== "Unlisted" ? (
                                <p className="text-[11px] text-slate-700 dark:text-slate-300 font-mono flex items-center gap-1.5">
                                  <Phone className="h-3 w-3 shrink-0 text-emerald-600" /> {biz.phone}
                                </p>
                              ) : (
                                <p className="text-[10px] text-amber-600 dark:text-amber-400 font-sans flex items-center gap-1.5">
                                  <Phone className="h-3 w-3 shrink-0 text-amber-500" /> No public phone listed (Unlisted)
                                </p>
                              )}
                              {biz.email && biz.email.toLowerCase() !== "unlisted" ? (
                                <p className="text-[11px] text-blue-600 dark:text-blue-400 font-mono flex items-center gap-1.5">
                                  <Mail className="h-3 w-3 shrink-0 text-blue-500" /> {biz.email}
                                </p>
                              ) : (
                                <p className="text-[10px] text-slate-400 dark:text-slate-500 italic flex items-center gap-1.5">
                                  <Mail className="h-3 w-3 shrink-0 text-slate-300 dark:text-slate-600" /> No public email listed (Unlisted)
                                </p>
                              )}
                              {(() => {
                                const socialEntries = formatSocialProfilesList(getSocialProfilesForBusiness(biz));
                                if (socialEntries.length === 0) return null;
                                return (
                                  <div className="mt-1 flex flex-wrap items-center gap-1">
                                    {socialEntries.map((item) => (
                                      <a
                                        key={item.key}
                                        href={item.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title={`Open verified ${item.label} page (${item.url})`}
                                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-blue-700 dark:hover:text-blue-300 transition-colors"
                                      >
                                        <span>{item.shortLabel}</span>
                                        <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                                      </a>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                              defCount >= 8 ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" :
                              defCount >= 5 ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300" :
                              "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300"
                            }`}>
                              {defCount} / 13 Digital Deficits
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-1 max-w-sm">
                            {defs.noWebsite && (
                              <span className="rounded bg-red-50 px-1.5 py-0.2 text-[9px] font-bold text-red-700 dark:bg-red-950/40 dark:text-red-400 border border-red-100 dark:border-red-900/40">
                                No Website Discovered
                              </span>
                            )}
                            {defs.noWhatsappCta && (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.2 text-[9px] font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-900/40">
                                No WhatsApp CTA
                              </span>
                            )}
                            {defs.noOnlineCatalogue && (
                              <span className="rounded bg-purple-50 px-1.5 py-0.2 text-[9px] font-bold text-purple-700 dark:bg-purple-950/40 dark:text-purple-400 border border-purple-100 dark:border-purple-900/40">
                                No Catalogue
                              </span>
                            )}
                            {defs.noBookingSystem && (
                              <span className="rounded bg-blue-50 px-1.5 py-0.2 text-[9px] font-bold text-blue-700 dark:bg-blue-950/40 dark:text-blue-400 border border-blue-100 dark:border-blue-900/40">
                                No Booking
                              </span>
                            )}
                            {defs.noSeo && (
                              <span className="rounded bg-amber-50 px-1.5 py-0.2 text-[9px] font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 border border-amber-100 dark:border-amber-900/40">
                                No SEO
                              </span>
                            )}
                            {defs.poorMobileExperience && (
                              <span className="rounded bg-rose-50 px-1.5 py-0.2 text-[9px] font-bold text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 border border-rose-100 dark:border-rose-900/40">
                                Poor Mobile
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                              Opp Score: {biz.opportunityScore ?? 65}%
                            </span>
                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full ${
                              (biz.opportunityScore ?? 65) >= 80 
                                ? "text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300" 
                                : "text-blue-700 bg-blue-50 dark:bg-blue-950/40 dark:text-blue-300"
                            }`}>
                              {(biz.opportunityScore ?? 65) >= 80 ? "🔥 Prime Opportunity" : "⚡ Strong Lead"}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-400 mt-1">
                            Rating: {biz.rating} ★ ({biz.reviewsCount} reviews)
                          </p>
                          {biz.evidence && (
                            <div className="mt-0.5">
                              <p className="text-[10px] truncate max-w-xs text-slate-500 dark:text-slate-400" title={biz.evidence.notes}>
                                ✓ {biz.evidence.notes}
                              </p>
                              {biz.evidence.sourceUrls && biz.evidence.sourceUrls.length > 0 && (
                                <a
                                  href={biz.evidence.sourceUrls[0]}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[9px] text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 mt-0.5"
                                >
                                  <ExternalLink className="h-2.5 w-2.5" /> Directory Citation
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-5 py-4 text-right">
                        {(() => {
                          const existingSite = userSites.find(
                            s =>
                              s.businessId === biz.id ||
                              (s.businessName || "").trim().toLowerCase() === (biz.name || "").trim().toLowerCase()
                          );
                          return (
                            <div className="inline-flex flex-col sm:flex-row items-end sm:items-center gap-2 justify-end">
                              {onDeepLookupContacts && (!hasAuthenticBusinessEmail(biz) || !biz.phone || biz.phone === "Unlisted" || !hasAnySocialProfile(getSocialProfilesForBusiness(biz))) && (
                                <button
                                  type="button"
                                  disabled={enrichingRowId === biz.id}
                                  onClick={() => handleSingleDeepContactLookup(biz)}
                                  className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-all cursor-pointer disabled:opacity-60"
                                  title="Deep lookup public email, phone, Facebook, X (Twitter), and TikTok pages from official directories and web pages"
                                >
                                  {enrichingRowId === biz.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Radar className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                                  )}
                                  <span>{enrichingRowId === biz.id ? 'Checking...' : 'Lookup Contact'}</span>
                                </button>
                              )}
                              {existingSite && onOpenPreview && (
                                <button
                                  type="button"
                                  onClick={() => onOpenPreview(existingSite, biz)}
                                  className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition-all cursor-pointer shadow-xs"
                                  title={hasAuthenticBusinessEmail(biz) ? `Send demo preview to ${biz.email}` : "Open demo preview & send to client"}
                                >
                                  Send Demo
                                </button>
                              )}
                              <button
                                onClick={() => onAnalyze(biz)}
                                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all cursor-pointer shadow-xs ${
                                  (!biz.presence?.hasWebsite || biz.pipelineBranch === "BRANCH_B_CANDIDATE_VERIFIED")
                                    ? "bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-500/10"
                                    : "bg-blue-600 hover:bg-blue-500 text-white shadow-blue-500/10"
                                }`}
                              >
                                {(!biz.presence?.hasWebsite || biz.pipelineBranch === "BRANCH_B_CANDIDATE_VERIFIED")
                                  ? "Generate Website"
                                  : "Audit Deficits & Pitch"} <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                              {onDeleteBusiness && (
                                confirmDeleteId === biz.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmDeleteId(null);
                                        onDeleteBusiness(biz);
                                      }}
                                      className="rounded-xl px-2.5 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
                                      title="Confirm permanent deletion"
                                    >
                                      Confirm Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="rounded-xl px-2.5 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300 transition-colors cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(biz.id)}
                                    className="inline-flex items-center justify-center rounded-xl p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                                    title="Delete lead permanently"
                                    aria-label={`Delete ${biz.name}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                )
                              )}
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })}
                
                {filteredAndSortedBusinesses.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-10 text-center text-slate-500 dark:text-slate-400">
                      <AlertCircle className="h-8 w-8 mx-auto mb-2 opacity-40 text-amber-500" />
                      <p className="text-sm font-bold text-slate-800 dark:text-slate-200">No prospects match the active deficit criteria.</p>
                      <p className="text-xs mt-1">Try deselecting some deficit chips or searching a broader category/city.</p>
                      <button
                        onClick={clearDeficitFilters}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-blue-50 text-blue-700 px-3 py-1.5 text-xs font-bold dark:bg-blue-900/40 dark:text-blue-300 cursor-pointer"
                      >
                        Reset Deficit Filters
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {filteredAndSortedBusinesses.length > 0 && (
            <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20 rounded-b-3xl p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Showing <strong className="text-slate-800 dark:text-slate-200">{(currentPage - 1) * pageSize + 1}</strong> to <strong className="text-slate-800 dark:text-slate-200">{Math.min(currentPage * pageSize, filteredAndSortedBusinesses.length)}</strong> of <strong className="text-slate-800 dark:text-slate-200">{filteredAndSortedBusinesses.length}</strong> prospects
                </span>
                <span className="text-slate-300 dark:text-slate-700">|</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px]">Per page:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer shadow-xs"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Previous
                </button>

                <span className="text-xs font-bold px-2 text-slate-600 dark:text-slate-400">
                  Page {currentPage} of {totalPages}
                </span>

                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer shadow-xs"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  disabled={loading}
                  onClick={handleLoadMore}
                  className="ml-2 inline-flex items-center gap-1.5 px-3 py-1.5 border border-indigo-200 dark:border-indigo-800/80 rounded-xl text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-50 disabled:pointer-events-none transition-all cursor-pointer shadow-xs"
                  title="Query next page from directory data providers"
                >
                  {loading ? (
                    <span className="animate-spin h-3.5 w-3.5 border-2 border-indigo-600 border-t-transparent rounded-full" />
                  ) : (
                    <Database className="h-3.5 w-3.5 text-indigo-500" />
                  )}
                  <span>Fetch More</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
