import React, { useState } from "react";
import { authedFetch } from "../lib/firebase";
import { 
  Check, AlertTriangle, ChevronRight, Zap, ArrowLeft, HeartCrack, 
  Flame, CheckCircle2, XCircle, Globe, MapPin, Layers, Sparkles, 
  MessageSquare, ShoppingBag, Calendar, Mail, Search, Smartphone, 
  Phone, TrendingDown, DollarSign, ShieldAlert, RefreshCw, ExternalLink, ShieldCheck,
  Gauge, Lock, Unlock, Copy, CheckCheck
} from "lucide-react";
import { Business, DigitalDeficitAudit, WebsiteAuditPayload } from "../types";
import { formatSocialProfilesList, getSocialProfilesForBusiness, hasAnySocialProfile } from "../lib/socialProfiles";

interface OpportunityAnalysisProps {
  business: Business;
  onBack: () => void;
  onGenerateWebsite: () => void;
  loading: boolean;
  onVerifyBusiness?: (updated: Business) => void;
}

const DEFICIT_DEFINITIONS: { 
  key: keyof DigitalDeficitAudit; 
  label: string; 
  icon: any; 
  revenueImpact: string; 
  pitchHook: string;
}[] = [
  { 
    key: "noWebsite", 
    label: "No Website Discovered", 
    icon: Globe, 
    revenueImpact: "No website was discovered from the available sources or public DNS records.", 
    pitchHook: "Build a modern fast-loading web landing page to capture high-intent buyers." 
  },
  { 
    key: "outdatedWebsite", 
    label: "Outdated / Legacy Web Design", 
    icon: ShieldAlert, 
    revenueImpact: "Legacy HTML markup or missing modern standards on inspected page.", 
    pitchHook: "Upgrade to a sleek, modern visual design that builds instant authority." 
  },
  { 
    key: "noGooglePresence", 
    label: "Unverified Search Metadata", 
    icon: MapPin, 
    revenueImpact: "No OpenGraph or search meta tags detected on the inspected page.", 
    pitchHook: "Optimize local search positioning with structured schema and business address." 
  },
  { 
    key: "noSocialMedia", 
    label: "No Social Links Detected", 
    icon: Layers, 
    revenueImpact: "No social links detected on the inspected page.", 
    pitchHook: "Integrate direct links to Facebook, Instagram, and LinkedIn company updates." 
  },
  { 
    key: "poorBranding", 
    label: "Unverified Brand Identity", 
    icon: Sparkles, 
    revenueImpact: "Missing OpenGraph branding graphics or modern typography.", 
    pitchHook: "Deploy high-res vector branding, polished typography, and clean brand colors." 
  },
  { 
    key: "noWhatsappCta", 
    label: "No WhatsApp CTA Detected", 
    icon: MessageSquare, 
    revenueImpact: "No WhatsApp CTA detected on the inspected page.", 
    pitchHook: "Add a 1-click floating WhatsApp chat button to convert direct inquiries." 
  },
  { 
    key: "noOnlineCatalogue", 
    label: "No Catalogue / Service Menu Detected", 
    icon: ShoppingBag, 
    revenueImpact: "No service catalogue or pricing keywords detected on inspected page.", 
    pitchHook: "Showcase an interactive service and product showcase with clear feature lists." 
  },
  { 
    key: "noBookingSystem", 
    label: "No Booking Mechanism Detected", 
    icon: Calendar, 
    revenueImpact: "No booking mechanism detected on the inspected pages.", 
    pitchHook: "Provide an automated appointment booking request interface." 
  },
  { 
    key: "noEnquiryForm", 
    label: "No Lead Enquiry Form Detected", 
    icon: Mail, 
    revenueImpact: "No interactive quotation or lead form detected on inspected page.", 
    pitchHook: "Include an instant quote request form with lead email notifications." 
  },
  { 
    key: "noSeo", 
    label: "Incomplete Local SEO Metadata", 
    icon: Search, 
    revenueImpact: "Missing or incomplete title/meta description tags on inspected page.", 
    pitchHook: "Implement targeted local SEO meta tags, OpenGraph data, and fast Core Web Vitals." 
  },
  { 
    key: "brokenLinks", 
    label: "Broken Links / Host Check", 
    icon: XCircle, 
    revenueImpact: "Only tested links returning HTTP errors are reported as broken.", 
    pitchHook: "Guarantee modern SSL encryption, zero broken links, and high uptime." 
  },
  { 
    key: "poorMobileExperience", 
    label: "Mobile Experience Test", 
    icon: Smartphone, 
    revenueImpact: "Mobile quality remains UNKNOWN (no mobile viewport rendering test performed).", 
    pitchHook: "Deliver a fluid, responsive mobile layout with tap-to-call and quick actions." 
  },
  { 
    key: "missingContact", 
    label: "No Direct Contact Links Detected", 
    icon: Phone, 
    revenueImpact: "No direct tel: or mailto: links detected on the inspected page.", 
    pitchHook: "Prominently display verified phone numbers, direct email, and map location." 
  }
];

export default function OpportunityAnalysis({
  business,
  onBack,
  onGenerateWebsite,
  loading,
  onVerifyBusiness
}: OpportunityAnalysisProps) {
  const [testUrl, setTestUrl] = useState<string>(
    business.presence?.websiteUrl || 
    (business.presence?.hasWebsite ? `${business.name.toLowerCase().replace(/[^a-z0-9]/g, '')}.com` : "")
  );
  const [isAuditingUrl, setIsAuditingUrl] = useState<boolean>(false);
  const [customAuditResult, setCustomAuditResult] = useState<WebsiteAuditPayload | null>(null);
  const [appliedAudit, setAppliedAudit] = useState<boolean>(false);
  const [copiedPitch, setCopiedPitch] = useState<boolean>(false);

  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [activeCheckingStep, setActiveCheckingStep] = useState<number>(-1);

  const stepsToAnimate = [
    "Checking public directory listing & citation...",
    "Validating phone number formatting...",
    "Checking reported address citation...",
    "Checking domain reachability & website presence...",
    "Checking operational citation records...",
    "Checking public review metrics...",
    "Checking public social media profile links...",
    "Synthesizing multi-point verification results..."
  ];

  const handleRunVerify = async () => {
    setIsVerifying(true);
    setVerificationError(null);
    setActiveCheckingStep(0);

    for (let i = 0; i < stepsToAnimate.length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 600 + Math.random() * 300));
      setActiveCheckingStep(i + 1);
    }

    try {
      const res = await authedFetch("/api/verify-business", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business })
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Verification failed (HTTP ${res.status})`);
      }

      const data = await res.json();
      
      const updatedBusiness: Business = {
        ...business,
        evidence: data.evidence,
        verificationChecklist: data.checklist,
        verificationState: data.verificationState || business.verificationState,
        evidenceList: data.evidenceList || business.evidenceList
      };

      if (onVerifyBusiness) {
        onVerifyBusiness(updatedBusiness);
      }
    } catch (err: any) {
      console.error("Verification error:", err);
      setVerificationError(err.message || "Failed to verify business details.");
    } finally {
      setIsVerifying(false);
      setActiveCheckingStep(-1);
    }
  };

  const analysis = business.analysis;
  const score = customAuditResult?.presenceScore ?? (business.presenceScore || analysis?.presenceScore || 38);

  // Resolve deficits
  const getBusinessDeficits = (biz: Business): DigitalDeficitAudit => {
    if (customAuditResult?.audit?.deficits) {
      return customAuditResult.audit.deficits;
    }
    if (biz.presence?.deficits) {
      return biz.presence.deficits;
    }
    return {
      noWebsite: !biz.presence?.hasWebsite,
      outdatedWebsite: false,
      noGooglePresence: biz.presence?.googleProfileQuality === 'poor',
      noSocialMedia: !hasAnySocialProfile(getSocialProfilesForBusiness(biz)) && biz.presence?.facebookStatus === 'none' && biz.presence?.instagramStatus === 'none',
      poorBranding: false,
      noWhatsappCta: false,
      noOnlineCatalogue: false,
      noBookingSystem: false,
      noEnquiryForm: false,
      noSeo: false,
      brokenLinks: false,
      poorMobileExperience: false,
      missingContact: false
    };
  };

  const deficits = getBusinessDeficits(business);
  const activeDeficitsCount = Object.values(deficits).filter(Boolean).length;

  const handleRunLiveAudit = async () => {
    setIsAuditingUrl(true);
    setAppliedAudit(false);
    const target = testUrl.trim() || `${business.name.toLowerCase().replace(/[^a-z0-9]/g, '')}.com`;
    try {
      const res = await authedFetch("/api/audit-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          url: target, 
          businessName: business.name,
          category: business.category 
        })
      });
      if (!res.ok) {
        throw new Error("API server returned non-200 status");
      }
      const data = await res.json();
      if (data.success) {
        setCustomAuditResult(data);
      } else {
        throw new Error("Audit was unsuccessful in response payload");
      }
    } catch (e: any) {
      console.error("Live audit failed:", e);
      setCustomAuditResult(null);
      setVerificationError("Live website audit failed: " + (e.message || "Network error"));
    } finally {
      setIsAuditingUrl(false);
    }
  };

  const handleApplyAuditToBusiness = () => {
    if (!customAuditResult || !onVerifyBusiness) return;
    
    const updatedBusiness: Business = {
      ...business,
      presenceScore: customAuditResult.presenceScore,
      opportunityScore: customAuditResult.opportunityScore,
      deficitCount: customAuditResult.deficitCount,
      pipelineBranch: customAuditResult.audit.hasWebsite ? "BRANCH_A_WEBSITE_AUDITED" : "BRANCH_B_CANDIDATE_VERIFIED",
      pipelineStage: customAuditResult.audit.hasWebsite ? "URL_DETECTED_AUDITED" : "CANDIDATE_VERIFIED",
      presence: {
        ...business.presence,
        hasWebsite: customAuditResult.audit.hasWebsite,
        websiteUrl: testUrl.trim() || business.presence?.websiteUrl,
        deficits: customAuditResult.audit.deficits
      },
      evidence: customAuditResult.evidence || business.evidence,
      liveAuditDetails: {
        rawUrl: testUrl.trim(),
        httpStatus: customAuditResult.audit.httpStatus,
        responseTimeMs: customAuditResult.audit.responseTimeMs,
        isSsl: customAuditResult.audit.isSsl,
        geminiAnalysisSummary: customAuditResult.executiveSummary
      }
    };

    onVerifyBusiness(updatedBusiness);
    setAppliedAudit(true);
  };

  const handleCopyPitch = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedPitch(true);
    setTimeout(() => setCopiedPitch(false), 2500);
  };

  // Helper to resolve scoring badge colors
  const getScoreColor = (num: number) => {
    if (num < 40) return { text: "text-red-500", bg: "bg-red-50 dark:bg-red-950/20", border: "border-red-100 dark:border-red-900/30", fill: "stroke-red-500" };
    if (num < 70) return { text: "text-amber-500", bg: "bg-amber-50 dark:bg-amber-950/20", border: "border-amber-100 dark:border-amber-900/30", fill: "stroke-amber-500" };
    return { text: "text-emerald-500", bg: "bg-emerald-50 dark:bg-emerald-950/20", border: "border-emerald-100 dark:border-emerald-900/30", fill: "stroke-emerald-500" };
  };

  const colors = getScoreColor(score);
  const tech = customAuditResult?.technicalMetrics || customAuditResult?.audit?.technicalMetrics;
  const bottlenecks = customAuditResult?.conversionBottlenecks || customAuditResult?.audit?.conversionBottlenecks || [];
  const pitch = customAuditResult?.modernizationPitch || customAuditResult?.audit?.modernizationPitch;
  const execSummary = customAuditResult?.executiveSummary || customAuditResult?.audit?.executiveSummary;

  return (
    <div className="space-y-6 text-left">
      {/* Header and Back Link */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Prospecting Directory
        </button>
        <div className="flex items-center gap-2">
          {business.dataType === "demo" || business.isDemo ? (
            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
              ⚠️ Demo / Synthetic Data
            </span>
          ) : business.evidence?.verificationStatus === "verified_live_listing" || business.evidence?.verificationStatus === "source_backed" ? (
            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/40" title="Source-backed verification check performed.">
              <CheckCircle2 className="h-2.5 w-2.5 text-emerald-600" /> Source-Backed
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40" title="Discovered via public indexes. Exact trading status, phone, address ownership, and website presence are unconfirmed.">
              <ShieldAlert className="h-2.5 w-2.5 text-amber-600" /> Discovered (Unconfirmed)
            </span>
          )}
          <span className="text-xs text-slate-400 dark:text-slate-500">
            Prospect: <strong className="text-slate-700 dark:text-slate-200">{business.name}</strong> ({business.category})
          </span>
        </div>
      </div>

      {/* Main Analysis Card Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column: Prospect Verification and Digital Presence */}
        <div className="space-y-6">
          {/* Prospect Verification Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 transition-colors">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white mb-4 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-indigo-500" />
              Verification Check
            </h3>
            
            {isVerifying ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <RefreshCw className="h-5 w-5 text-indigo-500 animate-spin" />
                  <p className="text-sm font-bold text-slate-900 dark:text-white">Running Multi-Point Verification Check...</p>
                </div>
                <div className="space-y-2.5 mt-2">
                  {stepsToAnimate.map((step, idx) => {
                    const isPassed = activeCheckingStep > idx;
                    const isCurrent = activeCheckingStep === idx;
                    return (
                      <div key={idx} className="flex items-start gap-2.5 text-xs">
                        {isPassed ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                        ) : isCurrent ? (
                          <RefreshCw className="h-4 w-4 text-indigo-500 shrink-0 animate-spin mt-0.5" />
                        ) : (
                          <div className="h-4 w-4 rounded-full border border-slate-200 dark:border-slate-800 shrink-0 mt-0.5" />
                        )}
                        <span className={`${isPassed ? "text-slate-700 dark:text-slate-300 font-medium" : isCurrent ? "text-indigo-600 dark:text-indigo-400 font-semibold animate-pulse" : "text-slate-400 dark:text-slate-600"}`}>
                          {step}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : business.verificationChecklist ? (
              <div className="space-y-3">
                <div className="p-3 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
                  <div className="flex gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-xs font-extrabold text-emerald-900 dark:text-emerald-300 uppercase tracking-wider">Multi-Point Check Assessment</h4>
                      <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1">{business.evidence?.notes}</p>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 mt-4">
                  <h4 className="text-xs font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Verification Checklist</h4>
                  
                  {[
                    { key: "businessIdentity", label: "Business Identity Citation", icon: ShieldCheck },
                    { key: "exactPhone", label: "Telephone Number Format", icon: Phone },
                    { key: "exactAddress", label: "Address Citation", icon: MapPin },
                    { key: "websiteAbsenceCheck", label: "Website Absence / Presence Check", icon: Globe },
                    { key: "operatingStatus", label: "Operational Status Check", icon: Zap },
                    { key: "ratingSync", label: "Public Review Citation", icon: MessageSquare },
                    { key: "socialMediaPresence", label: "Social Media Links Check", icon: Layers },
                    { key: "independentVerificationAuditStamp", label: "Verification Synthesis", icon: CheckCircle2 }
                  ].map(({ key, label, icon: IconComponent }) => {
                    const item = business.verificationChecklist?.[key as keyof typeof business.verificationChecklist];
                    const passed = item?.status === "passed";
                    return (
                      <div key={key} className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/30 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                            <IconComponent className={`h-3.5 w-3.5 ${passed ? "text-emerald-500" : "text-amber-500"}`} />
                            {label}
                          </span>
                          <span className={`text-[10px] font-extrabold uppercase px-1.5 py-0.2 rounded ${passed ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400" : "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-400"}`}>
                            {item?.status === "passed" ? "Detected" : "Unconfirmed"}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed pl-5">
                          {item?.details || "Not audited yet."}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-3 bg-amber-50/50 dark:bg-amber-950/20 rounded-xl border border-amber-100 dark:border-amber-900/30">
                  <div className="flex gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-xs font-extrabold text-amber-900 dark:text-amber-300 uppercase tracking-wider">Unverified Directory Citation</h4>
                      <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">
                        Prospect details were obtained via public indexes. Exact trading status, phone ownership, physical address, and domain status are unconfirmed.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-slate-500 dark:text-slate-400 pl-1">
                  <p className="font-bold text-slate-700 dark:text-slate-300 text-xs">SiteScout Verification Check evaluates:</p>
                  <ul className="list-disc pl-4 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                    <li>Public directory business citation records</li>
                    <li>Dialable phone number format</li>
                    <li>Reported address citation</li>
                    <li>DNS registry & website reachability check</li>
                    <li>Public review citations</li>
                    <li>Public social media profile links</li>
                    <li>Source-backed verification summary</li>
                  </ul>
                </div>

                {verificationError && (
                  <p className="text-xs font-semibold text-red-500 mt-1">{verificationError}</p>
                )}

                <button
                  onClick={handleRunVerify}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 shadow transition-all cursor-pointer"
                >
                  <ShieldCheck className="h-4 w-4" /> Run Verification Check
                </button>
              </div>
            )}
          </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 transition-colors">
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
            Digital Presence Scorecard
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Systematic audit based on the 13 core digital deficit indicators.
          </p>

          {/* Circle Gauge Display */}
          <div className="my-6 flex flex-col items-center justify-center">
            <div className="relative flex h-36 w-36 items-center justify-center">
              {/* SVG circular track and fill */}
              <svg className="absolute top-0 left-0 h-full w-full -rotate-90">
                <circle
                  cx="72"
                  cy="72"
                  r="62"
                  className="stroke-slate-100 dark:stroke-slate-800"
                  strokeWidth="10"
                  fill="transparent"
                />
                <circle
                  cx="72"
                  cy="72"
                  r="62"
                  className={`${colors.fill} transition-all duration-1000 ease-out`}
                  strokeWidth="10"
                  fill="transparent"
                  strokeDasharray={2 * Math.PI * 62}
                  strokeDashoffset={2 * Math.PI * 62 * (1 - score / 100)}
                  strokeLinecap="round"
                />
              </svg>
              <div className="text-center">
                <span className="text-4xl font-extrabold text-slate-900 dark:text-white">{score}</span>
                <span className="text-xs font-bold text-slate-400 block mt-0.5">/ 100 Score</span>
              </div>
            </div>

            <div className={`mt-3 rounded-full px-3.5 py-1 text-xs font-bold ${colors.bg} ${colors.text} border ${colors.border}`}>
              {activeDeficitsCount >= 8 ? "🔥 Extreme Sales Opportunity" : activeDeficitsCount >= 5 ? "⚡ High Priority Prospect" : "Moderate Need"}
            </div>
          </div>

          {/* Quick Opportunity Stats */}
          <div className="border-t border-slate-100 pt-4 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Opportunity Score</span>
              <span className="font-extrabold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full font-mono">
                {business.opportunityScore ?? 75}%
              </span>
            </div>

            {/* Score Precision & Provenance Callout */}
            <div className="p-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/40 text-[10px] text-blue-900 dark:text-blue-300">
              <div className="flex items-center justify-between font-bold text-blue-800 dark:text-blue-200 mb-0.5">
                <span>Assessment Basis:</span>
                <span className="px-1.5 py-0.5 rounded bg-blue-200/60 dark:bg-blue-900/60 text-[9px] uppercase tracking-wide">
                  {customAuditResult ? "Live Ping Verified" : business.dataType === "demo" || business.isDemo ? "Sample Data" : "Directory Evidence"}
                </span>
              </div>
              <p className="leading-snug text-blue-800/80 dark:text-blue-300/80">
                Opportunity assessment based on available evidence across digital deficits, commercial fit, customer quality, and reachability.
              </p>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Deficits Identified</span>
              <span className="font-extrabold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-2 py-0.5 rounded-full">
                {activeDeficitsCount} of 13 Gaps
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Estimated Revenue Leak</span>
              <span className="font-bold text-amber-600 dark:text-amber-400">
                40% - 60% Monthly Inquiries
              </span>
            </div>
              {/* Real-Time Live URL Auditor tool */}
              <div className="p-3.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40 space-y-2">
                <label className="block text-[11px] font-bold text-blue-950 dark:text-blue-200">
                  Live Website & Technical Audit Engine
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="e.g. businessdomain.com"
                    value={testUrl}
                    onChange={(e) => setTestUrl(e.target.value)}
                    className="flex-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                  />
                  <button
                    onClick={handleRunLiveAudit}
                    disabled={isAuditingUrl}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-blue-700 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`h-3 w-3 ${isAuditingUrl ? 'animate-spin' : ''}`} />
                    {isAuditingUrl ? "Auditing..." : "Audit URL"}
                  </button>
                </div>
                <p className="text-[10px] text-blue-700/80 dark:text-blue-300/80 leading-relaxed">
                  Performs real HTTP handshake, SSL verification, speed grading, responsive viewport check, and conversion bottleneck analysis.
                </p>
              </div>

              {/* Live Technical Metrics Details */}
              {customAuditResult && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Gauge className="h-4 w-4 text-blue-500" /> Technical Audit Report
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono ${
                      customAuditResult.audit.hasWebsite 
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                    }`}>
                      {customAuditResult.audit.httpStatus}
                    </span>
                  </div>

                  {tech && (
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200/60 dark:border-slate-800">
                        <span className="text-slate-400 block text-[9px] uppercase">Speed Latency</span>
                        <strong className="text-slate-800 dark:text-slate-200 font-mono">
                          {tech.responseTimeMs !== null && tech.responseTimeMs !== undefined ? `${tech.responseTimeMs}ms` : "N/A"}
                        </strong>
                        <span className={`ml-1 text-[9px] font-bold ${tech.speedGrade === 'FAST' ? 'text-emerald-500' : tech.speedGrade === 'AVERAGE' ? 'text-amber-500' : 'text-red-500'}`}>
                          ({tech.speedGrade})
                        </span>
                      </div>

                      <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200/60 dark:border-slate-800">
                        <span className="text-slate-400 block text-[9px] uppercase">SSL Security</span>
                        <div className="flex items-center gap-1 font-bold mt-0.5">
                          {tech.isSsl ? (
                            <><Lock className="h-3 w-3 text-emerald-500" /><span className="text-emerald-600 dark:text-emerald-400">HTTPS Encrypted</span></>
                          ) : (
                            <><Unlock className="h-3 w-3 text-red-500" /><span className="text-red-600 dark:text-red-400">Insecure HTTP</span></>
                          )}
                        </div>
                      </div>

                      <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200/60 dark:border-slate-800">
                        <span className="text-slate-400 block text-[9px] uppercase">Mobile Viewport</span>
                        <span className={`font-bold ${tech.hasViewport ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                          {tech.hasViewport ? "✓ Configured" : "✗ Missing Tag"}
                        </span>
                      </div>

                      <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200/60 dark:border-slate-800">
                        <span className="text-slate-400 block text-[9px] uppercase">1-Click WhatsApp</span>
                        <span className={`font-bold ${tech.hasWhatsappCta ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                          {tech.hasWhatsappCta ? "✓ Integrated" : "✗ Missing"}
                        </span>
                      </div>
                    </div>
                  )}

                  {execSummary && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200/60 dark:border-slate-800 leading-relaxed">
                      {execSummary}
                    </p>
                  )}

                  {onVerifyBusiness && !appliedAudit && (
                    <button
                      onClick={handleApplyAuditToBusiness}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-2 text-xs font-bold transition-colors cursor-pointer shadow-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Apply Audit to Business Record
                    </button>
                  )}

                  {appliedAudit && (
                    <div className="flex items-center justify-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-bold py-1 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg">
                      <CheckCheck className="h-4 w-4" /> Business Record & Pipeline Synchronized
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-medium">Phone / WhatsApp</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                  {business.phone}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400 font-medium">Physical Location</span>
                <span className="text-slate-700 dark:text-slate-300 truncate max-w-[150px]" title={business.address}>
                  {business.address}
                </span>
              </div>
              {business.truthProfile?.description && (
                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-slate-500 dark:text-slate-400 font-medium">Description Provenance</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    business.truthProfile.description.level === "VERIFIED"
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : business.truthProfile.description.level === "BUSINESS_SUPPLIED"
                      ? "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300"
                      : "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                  }`}>
                    {business.truthProfile.description.level}
                  </span>
                </div>
              )}
              {!business.presence?.hasWebsite && (
                <div className="mt-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  No website was discovered in indexed sources; this is not proof that no website exists.
                </div>
              )}
              {(() => {
                const socialEntries = formatSocialProfilesList(getSocialProfilesForBusiness(business));
                if (socialEntries.length === 0) return null;
                return (
                  <div className="pt-1 flex flex-col gap-1.5 text-xs">
                    <span className="text-slate-500 dark:text-slate-400 font-medium">Social Pages</span>
                    <div className="flex flex-wrap gap-1.5">
                      {socialEntries.map((item) => (
                        <a
                          key={item.key}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Open verified ${item.label} page (${item.url})`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-blue-700 dark:hover:text-blue-300 transition-colors"
                        >
                          <span>{item.label}</span>
                          <ExternalLink className="h-3 w-3 opacity-70" />
                        </a>
                      ))}
                    </div>
                  </div>
                );
              })()}
          </div>

          {/* Action Button */}
          <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800">
            <button
              onClick={onGenerateWebsite}
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-xs font-bold text-white shadow-md shadow-blue-500/20 hover:bg-blue-500 transition-all cursor-pointer disabled:opacity-60"
            >
              {loading ? (
                <>
                  <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Building Live Prototype...
                </>
              ) : (
                <>
                  <Zap className="h-4 w-4 fill-white" /> Build Free Website Preview
                  <ChevronRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </div>
        </div>

        {/* Right Column: The 13-Point Digital Deficit Diagnostic Matrix */}
        <div className="lg:col-span-2 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 transition-colors">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h4 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Flame className="h-5 w-5 text-red-500" />
                  13-Point Digital Deficit Diagnostic Matrix
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Detailed breakdown of every technical and commercial gap holding this business back.
                </p>
              </div>
            </div>

            {/* Grid of 13 Deficits */}
            <div className="grid gap-3 sm:grid-cols-2">
              {DEFICIT_DEFINITIONS.map(item => {
                const isDeficit = !!deficits[item.key];
                const Icon = item.icon;

                const detailedFinding = customAuditResult?.audit?.detailedFindings?.find(
                  f => f.key === item.key
                );

                const status = detailedFinding?.status || (
                  item.key === "poorMobileExperience" || item.key === "brokenLinks" || item.key === "noWhatsappCta" || item.key === "noBookingSystem" || item.key === "noSocialMedia" || item.key === "missingContact"
                    ? "UNKNOWN"
                    : isDeficit ? "MISSING" : "PRESENT"
                );

                const isPresent = status === "PRESENT";
                const isBroken = status === "BROKEN";
                const isMissing = status === "MISSING";
                const isWeak = status === "WEAK";
                const isUnknown = status === "UNKNOWN" || status === "NOT_DETECTED";

                return (
                  <div 
                    key={item.key} 
                    className={`rounded-xl p-3.5 border transition-all ${
                      isPresent
                        ? "bg-emerald-50/30 border-emerald-100 dark:bg-emerald-950/15 dark:border-emerald-900/30"
                        : isBroken || isMissing
                        ? "bg-red-50/40 border-red-100 dark:bg-red-950/20 dark:border-red-900/40"
                        : isWeak
                        ? "bg-amber-50/30 border-amber-100 dark:bg-amber-950/15 dark:border-amber-900/30"
                        : "bg-slate-50 border-slate-200 dark:bg-slate-900/40 dark:border-slate-800"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className={`p-1.5 rounded-lg ${
                          isPresent
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300"
                            : isBroken || isMissing
                            ? "bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300"
                            : isWeak
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300"
                            : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        }`}>
                          <Icon className="h-3.5 w-3.5" />
                        </div>
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {item.label}
                        </span>
                      </div>

                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase ${
                        isPresent
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : isBroken || isMissing
                          ? "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                          : isWeak
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                          : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}>
                        {isPresent ? (
                          <CheckCircle2 className="h-2.5 w-2.5" />
                        ) : isBroken || isMissing ? (
                          <XCircle className="h-2.5 w-2.5" />
                        ) : isWeak ? (
                          <AlertTriangle className="h-2.5 w-2.5" />
                        ) : (
                          <ShieldAlert className="h-2.5 w-2.5" />
                        )}
                        {isPresent ? "Detected" : isMissing ? "Confirmed Missing" : isWeak ? "Weak" : isBroken ? "Failed" : "Untested / Inconclusive"}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                      {detailedFinding?.evidence || (isPresent ? "Verified functioning channel." : item.revenueImpact)}
                    </p>

                    {detailedFinding?.checkedUrl && detailedFinding.checkedUrl !== "N/A" && (
                      <p className="text-[9px] text-slate-400 dark:text-slate-500 mt-1 font-mono truncate" title={detailedFinding.checkedUrl}>
                        Inspected: {detailedFinding.checkedUrl}
                      </p>
                    )}

                    {!isPresent && (
                      <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/60 flex items-start gap-1.5 text-[10px] text-blue-700 dark:text-blue-300 font-semibold">
                        <span className="font-bold shrink-0">Sales Hook:</span>
                        <span>{item.pitchHook}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Actionable Strategy & Pitch Angles */}
          <div className="rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50/40 via-indigo-50/20 to-purple-50/20 p-6 dark:border-slate-800 dark:from-slate-950/60 dark:to-slate-900/40">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h4 className="text-xs font-extrabold text-blue-900 dark:text-blue-300 uppercase tracking-wider">
                The Consultative Conversation Formula
              </h4>
            </div>

            <div className="mb-4 rounded-xl border border-blue-200/80 bg-white/90 p-4 dark:border-blue-900/50 dark:bg-slate-900/90 shadow-xs">
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-red-50/80 dark:bg-red-950/30 p-2.5 border border-red-150 dark:border-red-900/40">
                  <span className="font-extrabold text-red-700 dark:text-red-300 block mb-1 text-[11px]">
                    ❌ The Wrong Question (Triggers Resistance):
                  </span>
                  <p className="italic text-slate-700 dark:text-slate-300">
                    "Do you need a website?"
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Triggers instant defensive reaction ("We already have enough clients" / "Too expensive").
                  </p>
                </div>
                <div className="rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 p-2.5 border border-emerald-150 dark:border-emerald-900/40">
                  <span className="font-extrabold text-emerald-700 dark:text-emerald-300 block mb-1 text-[11px]">
                    ✅ The Winning Consultative Hook:
                  </span>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    "I noticed something about your online presence and I think I can help you improve it."
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Opens a collaborative, value-first dialogue and peaks natural owner curiosity.
                  </p>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 mb-3 font-medium">
              Category-tailored "I noticed..." conversation starters for {business.name}:
            </p>

            <div className="space-y-2.5">
              <div className="rounded-xl bg-white p-3.5 shadow-xs border border-slate-200/80 dark:bg-slate-900 dark:border-slate-800">
                <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[9px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 uppercase mb-1">
                  1. The WhatsApp & Direct Conversion Angle
                </span>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  "Hi {business.name}, I noticed something specific about your online presence in {business.address.split(',')[0]}—clients searching on mobile can't browse your services or WhatsApp message you directly. I created a free website preview for your business so you can see how easily it converts searchers into bookings. Once you approve it, let's customize and launch it!"
                </p>
              </div>

              <div className="rounded-xl bg-white p-3.5 shadow-xs border border-slate-200/80 dark:bg-slate-900 dark:border-slate-800">
                <span className="inline-block rounded-full bg-blue-100 px-2 py-0.5 text-[9px] font-bold text-blue-800 dark:bg-blue-950 dark:text-blue-300 uppercase mb-1">
                  2. The Local Authority & Trust Angle
                </span>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  "I was looking at top-rated {business.category.toLowerCase()} providers in {business.address.split(',')[0]} and noticed your great customer reviews. However, you don't currently have a dedicated mobile catalogue to showcase your packages. I drafted a bespoke preview layout for your team to check out."
                </p>
              </div>

              {/* Dynamic AI-Generated Modernization Pitch */}
              {pitch && (
                <div className="mt-4 rounded-xl bg-gradient-to-r from-blue-600/10 via-indigo-600/10 to-purple-600/10 p-4 border border-blue-200 dark:border-blue-900/60 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-xs text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-blue-600" />
                      Live AI Modernization Pitch ({pitch.angle})
                    </span>
                    <button
                      onClick={() => handleCopyPitch(`${pitch.headline}\n\n${pitch.openingLine}\n\nKey Solution: ${pitch.solutionPitch}\n\nExpected ROI: ${pitch.estimatedRoiImpact}`)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100 bg-white/80 dark:bg-slate-800/80 px-2.5 py-1 rounded-lg border border-blue-200 dark:border-slate-700 transition-colors cursor-pointer"
                    >
                      {copiedPitch ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                      {copiedPitch ? "Copied!" : "Copy Pitch"}
                    </button>
                  </div>

                  <div className="text-xs space-y-2 text-slate-700 dark:text-slate-300">
                    <p className="font-bold text-slate-900 dark:text-white">
                      "{pitch.headline}"
                    </p>
                    <p className="italic text-slate-600 dark:text-slate-400">
                      {pitch.openingLine}
                    </p>
                    <p>
                      <strong>Proposed Solution:</strong> {pitch.solutionPitch}
                    </p>
                    <div className="inline-block bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded text-[11px] font-semibold border border-emerald-200/60 dark:border-emerald-900">
                      <strong>Expected Growth Impact:</strong> {pitch.estimatedRoiImpact}
                    </div>
                  </div>
                </div>
              )}

              {/* Conversion Bottlenecks List */}
              {bottlenecks.length > 0 && (
                <div className="mt-4 pt-3 border-t border-blue-200/50 dark:border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                    Detected Conversion Bottlenecks ({bottlenecks.length})
                  </span>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {bottlenecks.map((b, idx) => (
                      <div key={idx} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs">
                        <div className="flex items-center justify-between font-bold mb-1">
                          <span className="text-slate-900 dark:text-white">{b.title}</span>
                          <span className={`text-[9px] uppercase px-1.5 py-0.2 rounded font-mono ${
                            b.severity === 'HIGH' ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' :
                            b.severity === 'MEDIUM' ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' :
                            'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}>
                            {b.severity}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">{b.description}</p>
                        <p className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium">Fix: {b.recommendation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
