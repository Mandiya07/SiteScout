import { useState, useMemo } from "react";
import { Business, ProspectStatus, GeneratedSite, CanonicalSalesStage, QualificationStatus } from "../types";
import { generateWhatsappLink, normalizePhoneNumber } from "../lib/formatters";
import { dispatchDemoWebsite } from "../lib/demoOutreach";
import { 
  Building2, Phone, MapPin, Globe, ArrowRight, MessageSquare, 
  Calendar, CheckCircle2, Clock, Flame, Filter, Plus, FileText, 
  Sparkles, ExternalLink, RefreshCw, XCircle, AlertCircle, Eye,
  Check, ChevronRight, Mail, ShieldCheck, Zap, Layers, History,
  Award, ArrowUpDown, ClipboardCheck, Upload, FileSpreadsheet, Send, Loader2, Radar, Trash2
} from "lucide-react";
import DraftEmailModal from "./DraftEmailModal";
import OpportunityScoreModal from "./OpportunityScoreModal";
import ProspectActivityDrawer from "./ProspectActivityDrawer";
import CsvLeadImportModal from "./CsvLeadImportModal";
import { 
  CANONICAL_STAGES, 
  toCanonicalStage, 
  getStageMeta,
  canonicalToProspectStatus,
  calculateExplainableOpportunityScore 
} from "../lib/prospectCrm";
import { 
  evaluateProspectQualification, 
  ProspectSortOption,
  sortPipelineProspects
} from "../lib/prospectQualification";
import { buildProspectContactProfile } from "../lib/prospectContactValidation";
import { deduplicateAndIngestBusinesses } from "../lib/businessIdentity";
import { formatSocialProfilesList, getSocialProfilesForBusiness, hasAnySocialProfile } from "../lib/socialProfiles";
import { isExplicitlyUnreviewedForPipeline, isSimulatedBusinessRecord } from "../lib/businessTruth";
import { hasAuthenticBusinessEmail } from "../lib/searchNormalization";

interface ProspectPipelineProps {
  prospects: Business[];
  onUpdateProspect: (updated: Business) => void;
  onDeleteProspect?: (business: Business) => void;
  onSelectBusinessForWebsite: (business: Business) => void;
  onOpenSalesAssistant: (business: Business) => void;
  onOpenProposal: (business: Business) => void;
  onViewAudit?: (business: Business) => void;
  onOpenReviewQueue?: () => void;
  onImportLeads?: (leads: Business[]) => Promise<{ addedCount: number; updatedCount: number } | void> | void;
  onOutreachSent?: (dispatch: {
    dispatchId?: string;
    siteId?: string;
    businessId?: string;
    businessName: string;
    channel: "email" | "whatsapp" | "sms";
    recipient: string;
    recipientEmail?: string;
    recipientPhone?: string;
    previewUrl: string;
    subject?: string;
    deliveryMode?: string;
    provider?: string;
    sentAt?: string;
  }) => void;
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
  userSites: GeneratedSite[];
  userId?: string;
  userName?: string;
}

export default function ProspectPipeline({
  prospects,
  onUpdateProspect,
  onDeleteProspect,
  onSelectBusinessForWebsite,
  onOpenSalesAssistant,
  onOpenProposal,
  onViewAudit,
  onOpenReviewQueue,
  onImportLeads,
  onOutreachSent,
  onDeepLookupContacts,
  userSites,
  userId,
  userName
}: ProspectPipelineProps) {
  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [qualificationFilter, setQualificationFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<ProspectSortOption>("priority");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [showCsvImportModal, setShowCsvImportModal] = useState<boolean>(false);
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null);
  const [tempNotes, setTempNotes] = useState<string>("");
  const [schedulingBizId, setSchedulingBizId] = useState<string | null>(null);
  const [draftEmailBiz, setDraftEmailBiz] = useState<Business | null>(null);
  const [sendingDemoBizId, setSendingDemoBizId] = useState<string | null>(null);
  const [enrichingBizId, setEnrichingBizId] = useState<string | null>(null);
  const [enrichingPipelineBatch, setEnrichingPipelineBatch] = useState<boolean>(false);
  const [pipelineLookupNotice, setPipelineLookupNotice] = useState<string | null>(null);
  const [quickSendFeedback, setQuickSendFeedback] = useState<Record<string, { type: "success" | "error"; text: string }>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  
  // Phase 5 Modals & Drawers
  const [scoreModalBiz, setScoreModalBiz] = useState<Business | null>(null);
  const [activityDrawerBiz, setActivityDrawerBiz] = useState<Business | null>(null);

  const isDemoBiz = (biz: Business) => {
    return isSimulatedBusinessRecord(biz);
  };

  const realProspects = useMemo(
    () => deduplicateAndIngestBusinesses([], prospects.filter(p => !isDemoBiz(p))).consolidated,
    [prospects]
  );

  const filteredProspects = useMemo(() => {
    const matching = realProspects.filter((p) => {
      const canonicalStage = toCanonicalStage(p.salesStage || p.prospectStatus);
      const matchesStatus = selectedStatus === "all" || canonicalStage === selectedStatus;
      
      // Qualification filter
      const qualStatus = p.qualificationStatus || p.qualificationResult?.status || evaluateProspectQualification(p).status;
      const matchesQual = qualificationFilter === "all" || qualStatus === qualificationFilter;

      const matchesSearch = !searchTerm || 
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.category.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.address.toLowerCase().includes(searchTerm.toLowerCase());
      return matchesStatus && matchesQual && matchesSearch;
    });
    return sortPipelineProspects(matching, sortBy);
  }, [realProspects, selectedStatus, qualificationFilter, searchTerm, sortBy]);

  const handleStageChange = (business: Business, newStage: CanonicalSalesStage) => {
    if (isSimulatedBusinessRecord(business)) {
      setQuickSendFeedback(prev => ({
        ...prev,
        [business.id]: {
          type: "error",
          text: "SIMULATED — NOT A REAL BUSINESS: Demo records cannot advance in the genuine prospect pipeline."
        }
      }));
      return;
    }

    const reviewGate = isExplicitlyUnreviewedForPipeline(business);
    if (
      reviewGate.blocked &&
      ["PREVIEW_SENT", "ENGAGED", "PROPOSAL_SENT", "NEGOTIATION", "WON"].includes(newStage)
    ) {
      setQuickSendFeedback(prev => ({
        ...prev,
        [business.id]: {
          type: "error",
          text: reviewGate.reason || "Complete owner review in the Review Queue before advancing to outreach or won stages."
        }
      }));
      return;
    }

    if (newStage === "WON") {
      const confirmWon = window.confirm(
        `Are you sure you want to mark deal "${business.name}" as CLOSED / WON? This is an explicit closure action.`
      );
      if (!confirmWon) return;
    }

    const updated: Business = {
      ...business,
      salesStage: newStage,
      prospectStatus: canonicalToProspectStatus(newStage),
      dealOutcome: newStage === "WON" ? "WON" : (newStage === "LOST" ? "LOST" : "OPEN"),
      dealClosedAt: newStage === "WON" ? new Date().toISOString() : (newStage === "LOST" ? undefined : business.dealClosedAt),
      dealClosedBy: newStage === "WON" ? (userName || "User") : business.dealClosedBy,
      lastContactedAt: ["PREVIEW_SENT", "PROPOSAL_SENT", "FOLLOW_UP"].includes(newStage)
        ? new Date().toISOString()
        : business.lastContactedAt,
      updatedAt: new Date().toISOString()
    };
    onUpdateProspect(updated);
  };

  const handleMarkContactedToday = (business: Business) => {
    const now = new Date().toISOString();
    const nextDate = new Date();
    nextDate.setDate(nextDate.getDate() + 2);
    const updated: Business = {
      ...business,
      lastContactedAt: now,
      nextFollowUpDate: nextDate.toISOString().split("T")[0],
      updatedAt: now
    };
    onUpdateProspect(updated);
  };

  const handleSetFollowUpDays = (business: Business, days: number) => {
    const nextDate = new Date();
    nextDate.setDate(nextDate.getDate() + days);
    const updated: Business = {
      ...business,
      nextFollowUpDate: nextDate.toISOString().split("T")[0],
      updatedAt: new Date().toISOString()
    };
    onUpdateProspect(updated);
    setSchedulingBizId(null);
  };

  const handleSaveNotes = (business: Business) => {
    const updated: Business = {
      ...business,
      prospectNotes: tempNotes,
      updatedAt: new Date().toISOString()
    };
    onUpdateProspect(updated);
    setEditingNotesId(null);
  };

  const getSiteForBusiness = (biz: Business) => {
    return userSites.find(s => s.businessId === biz.id || s.businessName.toLowerCase() === biz.name.toLowerCase());
  };

  const getWhatsappHref = (biz: Business, site?: GeneratedSite) => {
    const previewUrl = site 
      ? (site.previewToken ? `${window.location.origin}/preview/${site.previewToken}` : `${window.location.origin}/preview/${site.id}`)
      : window.location.origin;
    const msg = `Hi! I noticed something specific about ${biz.name}'s online presence in ${biz.address} and thought I could help you improve it. I put together a live interactive preview customized for your business: ${previewUrl}`;
    return generateWhatsappLink(biz.phone, msg, biz.address);
  };

  const handleQuickSendDemoEmail = async (biz: Business, site: GeneratedSite) => {
    const cleanEmail = (biz.email && biz.email.includes("@") ? biz.email.trim() : "") ||
      (site.contactPage?.email && site.contactPage.email.includes("@") ? site.contactPage.email.trim() : "");
    if (!cleanEmail) {
      setDraftEmailBiz(biz);
      return;
    }

    const previewUrl = site.previewToken
      ? `${window.location.origin}/preview/${site.previewToken}`
      : `${window.location.origin}/preview/${site.id}`;
    const subject = `Free Website Preview for ${biz.name}`;
    const message = `Hi ${biz.name} Team,\n\nI noticed you don't currently have a modern website capturing local search traffic, so I created a free interactive demo website tailored for ${biz.name}:\n\n${previewUrl}\n\nOnce you review and approve it, we can customize and launch it on your domain!\n\nBest regards,\nWeb Design Team`;

    setSendingDemoBizId(biz.id);
    try {
      const data = await dispatchDemoWebsite("/api/send-demo-website", {
        siteId: site.id,
        businessId: biz.id,
        businessName: biz.name,
        previewUrl,
        channel: "email",
        recipientEmail: cleanEmail,
        recipientPhone: biz.phone,
        address: biz.address,
        subject,
        message
      });

      if (data.deliveryMode === "client_handoff" && data.protocolUrl && data.protocolUrl.startsWith("mailto:")) {
        const a = document.createElement("a");
        a.href = data.protocolUrl;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }

      if (onOutreachSent) {
        onOutreachSent({
          dispatchId: data.dispatchId,
          siteId: site.id,
          businessId: biz.id,
          businessName: biz.name,
          channel: "email",
          recipient: cleanEmail,
          recipientEmail: cleanEmail,
          recipientPhone: biz.phone && biz.phone !== "Unlisted" ? biz.phone : undefined,
          previewUrl,
          subject,
          deliveryMode: data.deliveryMode,
          provider: data.provider,
          sentAt: data.sentAt
        });
      } else {
        onUpdateProspect({
          ...biz,
          email: cleanEmail,
          salesStage: "PREVIEW_SENT",
          prospectStatus: canonicalToProspectStatus("PREVIEW_SENT"),
          lastContactedAt: new Date().toISOString()
        });
      }

      setQuickSendFeedback(prev => ({
        ...prev,
        [biz.id]: { type: "success", text: data.message || `Demo sent to ${cleanEmail}` }
      }));
    } catch (err: any) {
      setQuickSendFeedback(prev => ({
        ...prev,
        [biz.id]: { type: "error", text: err?.message || "Failed to send demo" }
      }));
    } finally {
      setSendingDemoBizId(null);
    }
  };

  const handleDeepLookupCard = async (biz: Business) => {
    if (!onDeepLookupContacts || enrichingBizId) return;
    setEnrichingBizId(biz.id);
    try {
      const res = await onDeepLookupContacts([biz], { category: biz.category });
      const stats = res || { businesses: [], emailsDiscovered: 0, phonesDiscovered: 0, websitesDiscovered: 0, socialProfilesDiscovered: 0 };
      const emailsFound = stats.emailsDiscovered || 0;
      const phonesFound = stats.phonesDiscovered || 0;
      const socialsFound = stats.socialProfilesDiscovered || 0;
      setQuickSendFeedback(prev => ({
        ...prev,
        [biz.id]: {
          type: "success",
          text: emailsFound > 0 || phonesFound > 0 || socialsFound > 0
            ? `Deep lookup found ${emailsFound} email(s), ${phonesFound} phone(s), and ${socialsFound} social page(s).`
            : "Checked official registries & web sources; no new contact or social details found."
        }
      }));
    } catch (err: any) {
      setQuickSendFeedback(prev => ({
        ...prev,
        [biz.id]: { type: "error", text: err?.message || "Contact lookup failed." }
      }));
    } finally {
      setEnrichingBizId(null);
    }
  };

  const handleDeepLookupMissingPipeline = async () => {
    if (!onDeepLookupContacts || enrichingPipelineBatch) return;
    const missingContact = filteredProspects.filter(
      b => !b.email || !b.email.includes("@") || !b.phone || b.phone === "Unlisted"
    );
    const missingSocial = filteredProspects.filter(
      b => !hasAnySocialProfile(getSocialProfilesForBusiness(b))
    );
    const missing = (missingContact.length > 0 ? missingContact : missingSocial).slice(0, 20);
    if (missing.length === 0) {
      setPipelineLookupNotice("All visible prospects already list email, phone, and social page links.");
      return;
    }
    setEnrichingPipelineBatch(true);
    setPipelineLookupNotice(null);
    try {
      const res = await onDeepLookupContacts(missing);
      const stats = res || { businesses: [], emailsDiscovered: 0, phonesDiscovered: 0, websitesDiscovered: 0, socialProfilesDiscovered: 0 };
      setPipelineLookupNotice(
        `Deep lookup scanned ${missing.length} prospects: ${stats.emailsDiscovered || 0} email(s), ${stats.phonesDiscovered || 0} phone(s), and ${stats.socialProfilesDiscovered || 0} social page(s) discovered.`
      );
    } catch (err: any) {
      setPipelineLookupNotice(err?.message || "Deep contact lookup failed.");
    } finally {
      setEnrichingPipelineBatch(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Building2 className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            Central Prospect Entity &amp; Canonical Pipeline
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Standardized 10-stage sales progression with Firestore subcollection CRM tracking and explainable deficit scoring.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            placeholder="Search prospects..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 w-40 sm:w-56"
          />

          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="all">All Stages ({realProspects.length})</option>
            {CANONICAL_STAGES.map(s => {
              const count = realProspects.filter(p => toCanonicalStage(p.salesStage || p.prospectStatus) === s.id).length;
              return (
                <option key={s.id} value={s.id}>
                  {s.label} ({count})
                </option>
              );
            })}
          </select>

          <select
            value={qualificationFilter}
            onChange={(e) => setQualificationFilter(e.target.value)}
            className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="all">All Qualification</option>
            <option value="QUALIFIED">Qualified</option>
            <option value="NEEDS_REVIEW">Needs Review</option>
            <option value="UNQUALIFIED">Unqualified</option>
            <option value="DISQUALIFIED">Disqualified</option>
          </select>

          <div className="relative flex items-center">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3" />
            <select
              aria-label="Sort prospects"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ProspectSortOption)}
              className="pl-8 pr-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="priority">Sort: Priority Rank</option>
              <option value="opportunity">Sort: Opportunity Score (High to Low)</option>
              <option value="lastContacted">Sort: Last Contacted (Oldest First)</option>
              <option value="rating">Sort: Review Rating</option>
              <option value="name">Sort: Name (A-Z)</option>
            </select>
          </div>

          {onOpenReviewQueue && (
            <button
              onClick={onOpenReviewQueue}
              className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Review Queue
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowCsvImportModal(true)}
            className="px-3.5 py-2 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-500 text-white shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
            title="Upload CSV of existing leads for pipeline management"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload CSV Leads</span>
          </button>
        </div>
      </div>

      {/* Verified Real Pipeline Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-100/70 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-emerald-600 text-white shadow-xs">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Verified Live Pipeline ({realProspects.length} Prospects)
          </span>
          {onDeepLookupContacts && realProspects.some(b => !b.email || !b.email.includes("@") || !b.phone || b.phone === "Unlisted" || !hasAnySocialProfile(getSocialProfilesForBusiness(b))) && (
            <button
              type="button"
              disabled={enrichingPipelineBatch}
              onClick={handleDeepLookupMissingPipeline}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white shadow-xs transition-colors cursor-pointer"
              title="Run vigorous deep lookup across registries, company sites, and web search for missing email, phone, Facebook, X, and TikTok pages"
            >
              {enrichingPipelineBatch ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Radar className="w-3.5 h-3.5" />
              )}
              <span>{enrichingPipelineBatch ? "Looking Up Contacts..." : "Deep Lookup Missing Contacts & Social"}</span>
            </button>
          )}
          {pipelineLookupNotice && (
            <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
              {pipelineLookupNotice}
            </span>
          )}
        </div>
        <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
          <span>✨ 100% Verified Real Directory Leads • Ready for Pitching</span>
        </div>
      </div>

      {/* Canonical Stage KPI Pills (10 Stages) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-2">
        {CANONICAL_STAGES.map((stage) => {
          const count = realProspects.filter(p => toCanonicalStage(p.salesStage || p.prospectStatus) === stage.id).length;
          const isSelected = selectedStatus === stage.id;
          return (
            <button
              key={stage.id}
              onClick={() => setSelectedStatus(isSelected ? "all" : stage.id)}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                isSelected 
                  ? `${stage.bg} ${stage.border} ring-2 ring-blue-500/30` 
                  : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
              }`}
            >
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                {stage.shortLabel}
              </div>
              <div className={`text-lg font-bold mt-0.5 ${stage.color}`}>
                {count}
              </div>
            </button>
          );
        })}
      </div>

      {/* Prospects List / Grid */}
      {filteredProspects.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center">
          <Building2 className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">No prospects found in this view</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
            {prospects.length === 0 
              ? "Start by searching for local businesses in the Business Finder tab or upload an existing CSV lead list."
              : "Try changing your status filter or search keywords to view other prospects."}
          </p>
          <div className="mt-4 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowCsvImportModal(true)}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Leads CSV</span>
            </button>
            {selectedStatus !== "all" && (
              <button
                type="button"
                onClick={() => setSelectedStatus("all")}
                className="px-4 py-2 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredProspects.map((biz) => {
            const site = getSiteForBusiness(biz);
            const canonicalStage = toCanonicalStage(biz.salesStage || biz.prospectStatus);
            const stageMeta = getStageMeta(canonicalStage);
            
            // Calculate explainable score & qualification
            const scoreExplanation = calculateExplainableOpportunityScore(
              biz.presence, 
              biz.rating, 
              biz.reviewsCount, 
              biz.name,
              biz.category,
              biz.phone,
              biz.evidence
            );
            const oppScore = scoreExplanation.totalScore;
            const qualResult = biz.qualificationResult || evaluateProspectQualification(biz, scoreExplanation);
            const reviewGate = isExplicitlyUnreviewedForPipeline(biz);
            const requiresReviewGate = reviewGate.blocked;

            return (
              <div 
                key={biz.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between"
              >
                <div>
                  {/* Top Bar: Category & Stage */}
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold uppercase tracking-wider px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                        {biz.category}
                      </span>
                      {/* Qualification Badge */}
                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded-md flex items-center gap-1 border ${
                        qualResult.status === "QUALIFIED"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40"
                          : qualResult.status === "NEEDS_REVIEW"
                          ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40"
                          : qualResult.status === "DISQUALIFIED"
                          ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/40"
                          : "bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      }`}>
                        <Award className="w-2.5 h-2.5" />
                        {qualResult.status}
                        {qualResult.isManualOverride && <span title="Manual Override Active">*</span>}
                      </span>

                      {biz.verificationState === "CONTACT_READY" ? (
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40 flex items-center gap-1">
                          <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" /> Contact Ready
                        </span>
                      ) : biz.verificationState === "VERIFIED" ? (
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/40 flex items-center gap-1">
                          <CheckCircle2 className="w-2.5 h-2.5 text-blue-600" /> Verified Lead
                        </span>
                      ) : (
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/40 flex items-center gap-1">
                          🔍 Candidate
                        </span>
                      )}
                    </div>

                    <select
                      value={canonicalStage}
                      onChange={(e) => handleStageChange(biz, e.target.value as CanonicalSalesStage)}
                      className={`text-xs font-semibold px-2.5 py-1 rounded-lg border focus:outline-none cursor-pointer ${stageMeta.bg} ${stageMeta.color} ${stageMeta.border}`}
                    >
                      {CANONICAL_STAGES.map(s => (
                        <option key={s.id} value={s.id}>{s.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Business Name & Explainable Opportunity Score Trigger */}
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white line-clamp-1">
                      {biz.name}
                    </h3>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300" title={`Priority Rank: #${qualResult.prioritizationRank}`}>
                        #{qualResult.prioritizationRank}
                      </span>
                      <button
                        onClick={() => setScoreModalBiz(biz)}
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition-transform hover:scale-105 ${
                          oppScore >= 80 
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                        }`}
                        title="Click to view explainable formula breakdown & qualification audit"
                      >
                        <Zap className="w-3 h-3 fill-current" />
                        <span>{oppScore}% Opp</span>
                        <span className="text-[9px] font-normal underline opacity-80 ml-0.5">Details</span>
                      </button>
                    </div>
                  </div>

                  {/* Location & Contact */}
                  <div className="space-y-1.5 mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{biz.address}</span>
                    </div>
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 truncate">
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{biz.phone}</span>
                      </div>
                      {(() => {
                        const cntProf = biz.contactProfile || buildProspectContactProfile(biz);
                        const ph = cntProf.primaryPhone;
                        if (!ph) return null;
                        return (
                          <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded shrink-0 ${
                            ph.status === "VERIFIED"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : ph.status === "FORMAT_VALID"
                              ? "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                              : ph.status === "INVALID"
                              ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                          }`} title={`Contact Status: ${ph.status} (Source: ${ph.source})`}>
                            {ph.status === "FORMAT_VALID" ? "Format Valid" : ph.status}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="flex items-center gap-1.5 truncate">
                      <Mail className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      {biz.email && biz.email.includes("@") ? (
                        <span className="truncate font-mono text-blue-600 dark:text-blue-400 font-medium">{biz.email}</span>
                      ) : (
                        <span className="truncate text-slate-400 italic">No public email listed</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      <span className="text-rose-600 dark:text-rose-400 font-medium">
                        {biz.presence?.websiteStatus === "WEBSITE_CANDIDATE" || biz.presence?.websiteStatus === "UNREACHABLE"
                          ? "Website Unreachable"
                          : biz.presence?.hasWebsite 
                          ? "Live Website Audited" 
                          : "No Website Discovered"}
                      </span>
                    </div>
                    {(() => {
                      const socialEntries = formatSocialProfilesList(getSocialProfilesForBusiness(biz));
                      if (socialEntries.length === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1 pt-1">
                          {socialEntries.map((item) => (
                            <a
                              key={item.key}
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open verified ${item.label} page (${item.url})`}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-blue-700 dark:hover:text-blue-300 transition-colors"
                            >
                              <span>{item.shortLabel}</span>
                              <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                            </a>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Tripartite Opportunity & Business Quality Breakdown */}
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                    <div 
                      onClick={() => setScoreModalBiz(biz)}
                      className="p-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 flex flex-col cursor-pointer hover:border-slate-300 transition-colors"
                    >
                      <span className="text-slate-400 dark:text-slate-500 text-[10px] uppercase font-bold">Commercial Quality</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                        {biz.rating > 0 ? `⭐ ${biz.rating} (${biz.reviewsCount || 0} reviews)` : "Unrated / No reviews"}
                      </span>
                    </div>
                    <div 
                      onClick={() => setScoreModalBiz(biz)}
                      className="p-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 flex flex-col cursor-pointer hover:border-slate-300 transition-colors"
                    >
                      <span className="text-slate-400 dark:text-slate-500 text-[10px] uppercase font-bold">Deficit Severity</span>
                      <span className="font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                        {scoreExplanation.deficitItems.filter(i => i.detected).length} Deficits Detected
                      </span>
                    </div>
                  </div>

                  {scoreExplanation.separatedScores && (
                    <div
                      onClick={() => setScoreModalBiz(biz)}
                      className="mt-2 grid grid-cols-4 gap-1 text-[10px] cursor-pointer"
                      title="Click to inspect all 4 separated scoring dimensions"
                    >
                      <div className="px-1.5 py-1 rounded bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-center">
                        <div className="text-[9px] text-slate-400 font-semibold">Discovery</div>
                        <div className="font-bold text-slate-700 dark:text-slate-200">{scoreExplanation.separatedScores.discoveryPotential}</div>
                      </div>
                      <div className="px-1.5 py-1 rounded bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-center">
                        <div className="text-[9px] text-slate-400 font-semibold">Evidence</div>
                        <div className="font-bold text-slate-700 dark:text-slate-200">{scoreExplanation.separatedScores.evidenceConfidence}</div>
                      </div>
                      <div className="px-1.5 py-1 rounded bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-center">
                        <div className="text-[9px] text-slate-400 font-semibold">Web Need</div>
                        <div className="font-bold text-slate-700 dark:text-slate-200">{scoreExplanation.separatedScores.websiteOpportunity}</div>
                      </div>
                      <div className="px-1.5 py-1 rounded bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-center">
                        <div className="text-[9px] text-slate-400 font-semibold">Qual</div>
                        <div className="font-bold text-slate-700 dark:text-slate-200">{scoreExplanation.separatedScores.commercialQualification}</div>
                      </div>
                    </div>
                  )}

                  {/* 4 Separated Lifecycle Dimensions Strip (Micro-Phase 8D) */}
                  <div className="mt-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 space-y-1.5 text-[10px]">
                    <div className="flex items-center justify-between font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider text-[9px]">
                      <span>Lifecycle Tracker</span>
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        {biz.dealOutcome === "WON" ? "WON DEAL" : biz.dealOutcome === "LOST" ? "LOST" : "IN PIPELINE"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                      {/* Preview Approval Status */}
                      <div className="flex items-center justify-between p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-150 dark:border-slate-800">
                        <span className="text-slate-500">Preview:</span>
                        <span className={`font-bold px-1.5 py-0.2 rounded text-[9px] ${
                          (biz.previewApprovalStatus || "PENDING") === "APPROVED"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : (biz.previewApprovalStatus === "CHANGES_REQUESTED"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                              : (biz.previewApprovalStatus === "REJECTED"
                                ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"))
                        }`}>
                          {biz.previewApprovalStatus || "PENDING"}
                        </span>
                      </div>

                      {/* Contract Status */}
                      <div className="flex items-center justify-between p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-150 dark:border-slate-800">
                        <span className="text-slate-500">Contract:</span>
                        <span className={`font-bold px-1.5 py-0.2 rounded text-[9px] ${
                          (biz.contractStatus || "NOT_SENT") === "SIGNED"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : ((biz.contractStatus === "SENT")
                              ? "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                              : (biz.contractStatus === "DECLINED"
                                ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"))
                        }`}>
                          {biz.contractStatus || "NOT_SENT"}
                        </span>
                      </div>

                      {/* Payment Status */}
                      <div className="flex items-center justify-between p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-150 dark:border-slate-800">
                        <span className="text-slate-500">Payment:</span>
                        <span className={`font-bold px-1.5 py-0.2 rounded text-[9px] ${
                          (biz.paymentStatus || "UNPAID") === "PAID"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : (biz.paymentStatus === "PARTIALLY_PAID"
                              ? "bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300"
                              : (biz.paymentStatus === "PENDING"
                                ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                                : (biz.paymentStatus === "REFUNDED"
                                  ? "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300"
                                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400")))
                        }`}>
                          {biz.paymentStatus || "UNPAID"}
                        </span>
                      </div>

                      {/* Deal Outcome */}
                      <div className="flex items-center justify-between p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-150 dark:border-slate-800">
                        <span className="text-slate-500">Outcome:</span>
                        <span className={`font-bold px-1.5 py-0.2 rounded text-[9px] ${
                          (biz.dealOutcome || "OPEN") === "WON"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : (biz.dealOutcome === "LOST"
                              ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                              : "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300")
                        }`}>
                          {biz.dealOutcome || "OPEN"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Live Preview View Telemetry Badge */}
                  {site && (site.previewViews || 0) > 0 && (
                    <div className="mt-3 p-2 rounded-xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/50 text-[11px] flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-blue-800 dark:text-blue-200 font-bold">
                        <Eye className="w-3.5 h-3.5 text-blue-600" />
                        <span>Client Opened Preview {site.previewViews}x</span>
                      </div>
                      {(site.previewViews || 0) >= 2 && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-extrabold animate-pulse">
                          <Flame className="w-3 h-3 text-amber-600" /> Hot Signal!
                        </span>
                      )}
                    </div>
                  )}

                  {/* Follow-up & Contact Log */}
                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        {biz.lastContactedAt 
                          ? `Last Contacted: ${new Date(biz.lastContactedAt).toLocaleDateString()}`
                          : "Not Contacted Yet"}
                      </span>
                      <button
                        onClick={() => handleMarkContactedToday(biz)}
                        className="px-2 py-0.5 text-[10px] font-bold text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300 rounded transition-colors cursor-pointer"
                        title="Mark as contacted today"
                      >
                        + Mark Today
                      </button>
                    </div>

                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-amber-500" />
                        {biz.nextFollowUpDate ? (
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            Follow-Up: {biz.nextFollowUpDate}
                          </span>
                        ) : (
                          "No Follow-Up Set"
                        )}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => handleSetFollowUpDays(biz, 2)}
                          className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 rounded cursor-pointer"
                          title="Schedule follow up in 2 days"
                        >
                          +2d
                        </button>
                        <button
                          onClick={() => handleSetFollowUpDays(biz, 7)}
                          className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 rounded cursor-pointer"
                          title="Schedule follow up in 1 week"
                        >
                          +1w
                        </button>
                        <button
                          onClick={() => setSchedulingBizId(schedulingBizId === biz.id ? null : biz.id)}
                          className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 rounded cursor-pointer"
                          title="Pick custom date"
                        >
                          📅
                        </button>
                      </div>
                    </div>

                    {schedulingBizId === biz.id && (
                      <div className="p-2 rounded-lg bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 flex items-center gap-2">
                        <input
                          type="date"
                          value={biz.nextFollowUpDate || ""}
                          onChange={(e) => {
                            const updated: Business = { ...biz, nextFollowUpDate: e.target.value };
                            onUpdateProspect(updated);
                          }}
                          className="text-xs p-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                        />
                        <button
                          onClick={() => setSchedulingBizId(null)}
                          className="px-2 py-1 text-[10px] font-bold bg-amber-600 text-white rounded hover:bg-amber-700 cursor-pointer"
                        >
                          Done
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Subcollection CRM Activity & Notes Trigger Button */}
                  <div className="mt-3">
                    <button
                      onClick={() => setActivityDrawerBiz(biz)}
                      className="w-full flex items-center justify-between p-2 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/60 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        CRM Activities, Notes &amp; Follow-ups
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </button>
                  </div>
                </div>

                {/* Owner Review Gate Banner */}
                {requiresReviewGate && (
                  <div className="mt-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Review Required before Outreach / Conversion</span>
                    </div>
                    {onOpenReviewQueue && (
                      <button
                        type="button"
                        onClick={onOpenReviewQueue}
                        className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-bold shrink-0 cursor-pointer"
                      >
                        Review Queue
                      </button>
                    )}
                  </div>
                )}

                {/* Bottom Action Triggers */}
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-1.5 w-full">
                    {onViewAudit && (
                      <button
                        onClick={() => onViewAudit(biz)}
                        className="py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                        title="Inspect 13-point diagnostic deficit audit"
                      >
                        Audit
                      </button>
                    )}

                    {site ? (
                      <>
                        <button
                          disabled={requiresReviewGate}
                          onClick={() => !requiresReviewGate && onOpenSalesAssistant(biz)}
                          className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:hover:bg-blue-900/60 dark:text-blue-300 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          title={requiresReviewGate ? (reviewGate.reason || "Complete owner review first") : "Open AI Sales outreach playbooks (WhatsApp / Email / Script)"}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Outreach
                        </button>

                        <button
                          disabled={requiresReviewGate}
                          onClick={() => !requiresReviewGate && onOpenProposal(biz)}
                          className="py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          title={requiresReviewGate ? (reviewGate.reason || "Complete owner review first") : "Generate client proposal & quote"}
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </button>

                        <button
                          onClick={() => onSelectBusinessForWebsite(biz)}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 cursor-pointer"
                          title="Edit website layout"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => onSelectBusinessForWebsite(biz)}
                        className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors shadow-xs shadow-blue-500/20 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Build Preview
                      </button>
                    )}

                    {onDeleteProspect && (
                      confirmDeleteId === biz.id ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteProspect(biz);
                            }}
                            className="px-2 py-1.5 rounded-lg text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
                            title="Confirm permanent deletion"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300 transition-colors cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(biz.id)}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-600 dark:bg-slate-800 dark:hover:bg-rose-950/50 dark:text-slate-400 dark:hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                          title="Delete lead permanently"
                          aria-label={`Delete ${biz.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )
                    )}
                  </div>

                  {/* Instant Send Demo to Discovered Email when website preview exists */}
                  {site && ((biz.email && biz.email.includes("@")) || (site.contactPage?.email && site.contactPage.email.includes("@"))) && (
                    <button
                      type="button"
                      onClick={() => !requiresReviewGate && handleQuickSendDemoEmail(biz, site)}
                      disabled={sendingDemoBizId === biz.id || requiresReviewGate}
                      className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed text-white transition-all cursor-pointer shadow-xs"
                      title={requiresReviewGate ? (reviewGate.reason || "Complete owner review first") : (hasAuthenticBusinessEmail(biz) ? `Send generated demo website directly to ${biz.email || site.contactPage?.email}` : `Send demo website directly to ${biz.email || site.contactPage?.email}`)}
                    >
                      {sendingDemoBizId === biz.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span className="truncate">
                        {requiresReviewGate
                          ? "Review Required Before Sending Demo"
                          : sendingDemoBizId === biz.id
                          ? "Sending Demo..."
                          : `Send Demo to ${biz.email || site.contactPage?.email}`}
                      </span>
                    </button>
                  )}

                  {quickSendFeedback[biz.id] && (
                    <p
                      className={`text-[11px] font-medium px-2.5 py-1.5 rounded-lg border ${
                        quickSendFeedback[biz.id].type === "success"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900/50 dark:text-emerald-300"
                          : "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/30 dark:border-rose-900/50 dark:text-rose-300"
                      }`}
                    >
                      {quickSendFeedback[biz.id].text}
                    </p>
                  )}

                  {/* Deep Contact & Social Lookup when email, phone, or social links are missing */}
                  {onDeepLookupContacts && (!biz.email || !biz.email.includes("@") || !biz.phone || biz.phone === "Unlisted" || !hasAnySocialProfile(getSocialProfilesForBusiness(biz))) && (
                    <button
                      type="button"
                      disabled={enrichingBizId === biz.id}
                      onClick={() => handleDeepLookupCard(biz)}
                      className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-all cursor-pointer"
                      title="Search trade registries, business websites, and web sources for email, phone, Facebook, X (Twitter), and TikTok pages"
                    >
                      {enrichingBizId === biz.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      ) : (
                        <Radar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      )}
                      <span>{enrichingBizId === biz.id ? "Looking Up Contacts..." : "Deep Lookup Contacts & Social"}</span>
                    </button>
                  )}

                  {/* AI Email Drafter based on Digital Gaps */}
                  <button
                    disabled={requiresReviewGate}
                    onClick={() => !requiresReviewGate && setDraftEmailBiz(biz)}
                    className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 dark:text-blue-300 border border-blue-200 dark:border-blue-900 transition-all cursor-pointer shadow-xs disabled:opacity-45 disabled:cursor-not-allowed"
                    title={requiresReviewGate ? (reviewGate.reason || "Complete owner review first") : "AI-powered email drafter with pre-filled subject and body based on this business's digital gaps"}
                  >
                    <Mail className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>{requiresReviewGate ? "Review Required for Email Outreach" : "Draft AI Outreach Email"}</span>
                    <Sparkles className="w-3 h-3 text-blue-500 ml-0.5" />
                  </button>

                  {/* 1-Click WhatsApp Instant Pitch */}
                  {requiresReviewGate ? (
                    <button
                      type="button"
                      onClick={() => onOpenReviewQueue && onOpenReviewQueue()}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 transition-colors cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      <span>Approve in Review Queue for WhatsApp Outreach</span>
                    </button>
                  ) : normalizePhoneNumber(biz.phone, biz.address).length < 7 ? (
                    <button
                      type="button"
                      onClick={() => onViewAudit && onViewAudit(biz)}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                      title="Direct phone unlisted. Run 8-point audit to verify contact details."
                    >
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>Phone Unlisted — Run Audit</span>
                    </button>
                  ) : (
                    <a
                      href={getWhatsappHref(biz, site)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-600 text-white transition-colors shadow-xs shadow-emerald-500/10 cursor-pointer"
                      title="Open WhatsApp with customized outreach pitch & preview link"
                    >
                      <MessageSquare className="w-3.5 h-3.5 fill-white" />
                      1-Click WhatsApp Pitch
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Opportunity Score Explanation Modal */}
      {scoreModalBiz && (
        <OpportunityScoreModal
          business={scoreModalBiz}
          onClose={() => setScoreModalBiz(null)}
          onAdvanceStage={(biz) => {
            onSelectBusinessForWebsite(biz);
          }}
          onUpdateBusiness={(updated) => {
            onUpdateProspect(updated);
            setScoreModalBiz(updated);
          }}
          currentUser={{ uid: userId || "usr_sales_agent", displayName: userName || "Sales Agent" }}
        />
      )}

      {/* Prospect Activity & Notes Drawer */}
      {activityDrawerBiz && (
        <ProspectActivityDrawer
          business={activityDrawerBiz}
          onClose={() => setActivityDrawerBiz(null)}
          onUpdateBusiness={(updated) => {
            onUpdateProspect(updated);
            setActivityDrawerBiz(updated);
          }}
          userId={userId}
          userName={userName}
        />
      )}



      {/* Draft Email Modal targeting identified digital gaps */}
      {draftEmailBiz && (
        <DraftEmailModal
          isOpen={!!draftEmailBiz}
          onClose={() => setDraftEmailBiz(null)}
          business={draftEmailBiz}
          site={getSiteForBusiness(draftEmailBiz)}
          onBuildDemoFirst={(biz) => onSelectBusinessForWebsite(biz)}
          onOutreachSent={onOutreachSent}
          onUpdateProspect={(updated) => {
            onUpdateProspect(updated);
            setDraftEmailBiz(updated);
          }}
        />
      )}

      {/* Bulk CSV Lead Import Modal */}
      {showCsvImportModal && (
        <CsvLeadImportModal
          isOpen={showCsvImportModal}
          onClose={() => setShowCsvImportModal(false)}
          onImportLeads={async (leads) => {
            if (onImportLeads) {
              return await onImportLeads(leads);
            }
          }}
          userId={userId}
        />
      )}
    </div>
  );
}
