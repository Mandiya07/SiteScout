import React, { useMemo, useState } from "react";
import {
  ShieldCheck,
  Sliders,
  Lock,
  Unlock,
  UserCheck,
  Plus,
  Check,
  AlertTriangle,
  History,
  Globe,
  ExternalLink
} from "lucide-react";
import { GeneratedSite } from "../types";
import {
  applyOwnerCmsConfiguration,
  ensureSiteCmsState,
  getAllRegisteredCmsModules,
  resolveDefaultModulesForCategory,
  SITESCOUT_CANONICAL_CATEGORIES,
  UNIVERSAL_CMS_SECTIONS
} from "../lib/cmsModules";
import { authedFetch } from "../lib/firebase";
import { useAuth } from "../lib/AuthContext";

interface OwnerCmsManagerProps {
  sites: GeneratedSite[];
  initialSiteId?: string;
  onUpdateSite?: (updatedSite: GeneratedSite) => Promise<any> | void;
  onCreateClientSite?: (newSite: GeneratedSite) => Promise<any> | void;
  onOpenClientCms?: (site: GeneratedSite) => void;
}

const RESTRICTED_SECTION_OPTIONS = UNIVERSAL_CMS_SECTIONS.filter((s) =>
  ["pages", "content", "modules", "services", "media", "contact", "seo", "announcement"].includes(s.id)
);

export default function OwnerCmsManager({
  sites,
  initialSiteId,
  onUpdateSite,
  onCreateClientSite,
  onOpenClientCms
}: OwnerCmsManagerProps) {
  const { user } = useAuth();
  const [selectedSiteId, setSelectedSiteId] = useState<string>(
    initialSiteId || sites[0]?.id || ""
  );
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Create new client website form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newBusinessName, setNewBusinessName] = useState("");
  const [newCategory, setNewCategory] = useState<string>("Restaurants");
  const [newClientEmail, setNewClientEmail] = useState("");
  const [newCity, setNewCity] = useState("Mbabane");

  // Custom module addition state
  const [customModuleId, setCustomModuleId] = useState("");
  const [customModuleLabel, setCustomModuleLabel] = useState("");

  // Suspension reason & editor assignment inputs
  const [ownerEmailDraft, setOwnerEmailDraft] = useState<string | null>(null);
  const [allowedEmailsDraft, setAllowedEmailsDraft] = useState<string | null>(null);
  const [suspendReasonInput, setSuspendReasonInput] = useState("Pending maintenance / owner review");

  const activeSiteRaw = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) || sites[0] || null,
    [sites, selectedSiteId]
  );

  const activeSite = useMemo(
    () => (activeSiteRaw ? ensureSiteCmsState(activeSiteRaw) : null),
    [activeSiteRaw]
  );

  const allRegisteredModules = useMemo(() => getAllRegisteredCmsModules(), []);

  const persistOwnerPatch = async (patch: Record<string, any>, successMsg: string) => {
    if (!activeSite || !user?.uid) return;
    setSaving(true);
    setFeedback(null);
    try {
      const actor = {
        uid: user.uid,
        email: user.email,
        role: "owner" as const
      };
      const localRes = applyOwnerCmsConfiguration(activeSite, patch, actor);
      if (!localRes.success || !localRes.site) {
        setFeedback({ type: "error", text: localRes.error || "Could not update configuration." });
        return;
      }

      // Sync to backend CMS API when available
      try {
        await authedFetch("/api/cms/sites", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ site: activeSite })
        });
        const apiRes = await authedFetch(`/api/cms/sites/${encodeURIComponent(activeSite.id)}/owner-config`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch)
        });
        if (!apiRes.ok) {
          const errJson = await apiRes.json().catch(() => ({}));
          if (apiRes.status === 403) {
            throw new Error(errJson.error || "Server denied owner configuration change.");
          }
        }
      } catch (err: any) {
        if (err?.message?.includes("Server denied")) throw err;
      }

      if (onUpdateSite) {
        await onUpdateSite(localRes.site);
      }
      setFeedback({ type: "success", text: successMsg });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Failed to save owner settings." });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateWebsiteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBusinessName.trim() || !user?.uid) return;
    setSaving(true);
    setFeedback(null);
    try {
      const siteId = `site_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const cleanEmail = newClientEmail.trim().toLowerCase();
      const defaultModules = resolveDefaultModulesForCategory(newCategory);
      const createdBase: GeneratedSite = ensureSiteCmsState({
        id: siteId,
        userId: user.uid,
        ownerId: user.uid,
        businessName: newBusinessName.trim(),
        category: newCategory,
        phone: "",
        address: newCity.trim() || "Local Area",
        clientEmail: cleanEmail || undefined,
        primaryColor: "#1e3a8a",
        secondaryColor: "#0284c7",
        accentColor: "#10b981",
        backgroundColor: "#ffffff",
        textColor: "#0f172a",
        fontStyle: "sans",
        seo: {
          title: `${newBusinessName.trim()} | ${newCategory}`,
          description: `Official website for ${newBusinessName.trim()} (${newCategory}).`,
          keywords: `${newBusinessName.trim()}, ${newCategory}, ${newCity}`
        },
        hero: {
          title: newBusinessName.trim(),
          subtitle: `Quality ${newCategory.toLowerCase()} in ${newCity.trim() || "your area"}.`,
          ctaPrimary: "Contact Us",
          ctaSecondary: "Explore Services"
        },
        about: {
          title: `About ${newBusinessName.trim()}`,
          history: `${newBusinessName.trim()} serves clients in ${newCity.trim() || "our community"} with dependable local expertise.`,
          mission: "Quality service, transparent communication, and reliable turnaround.",
          pitch: ""
        },
        services: [],
        features: [
          { title: "Local Expertise", icon: "MapPin", description: "Serving local customers directly." },
          { title: "Direct Support", icon: "Phone", description: "Fast contact via WhatsApp and enquiry form." },
          { title: "Managed Updates", icon: "Shield", description: "Self-service content management included." }
        ],
        gallery: [],
        faqs: [],
        testimonials: [],
        blog: [],
        whatsappMessage: `Hello ${newBusinessName.trim()}, I would like to enquire about your services.`,
        contactPage: {
          title: `Contact ${newBusinessName.trim()}`,
          description: "Reach out to our team via phone, WhatsApp, or email.",
          email: cleanEmail
        },
        privacyPolicy: "Information submitted via our contact form is used solely to respond to customer enquiries.",
        termsOfService: "Services are provided subject to written quotations and agreed project scope.",
        notFoundPage: {
          title: "Page Not Found",
          message: "The page you requested could not be found."
        },
        clientPortalConfig: {
          ownerEmail: cleanEmail || undefined,
          allowedEditorEmails: cleanEmail ? [cleanEmail] : [],
          controlledEditEnabled: true,
          ownershipLocked: true
        },
        cmsState: {
          assignedCategory: newCategory,
          enabledModules: defaultModules,
          disabledModules: [],
          restrictedSections: [],
          accessStatus: "ACTIVE",
          pages: [],
          categoryData: {},
          mediaLibrary: [],
          activityLog: []
        }
      } as GeneratedSite);

      try {
        await authedFetch("/api/cms/sites", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ site: createdBase })
        });
      } catch {
        // Non-fatal if server offline
      }

      if (onCreateClientSite) {
        await onCreateClientSite(createdBase);
      } else if (onUpdateSite) {
        await onUpdateSite(createdBase);
      }

      setSelectedSiteId(createdBase.id);
      setShowCreateForm(false);
      setNewBusinessName("");
      setNewClientEmail("");
      setFeedback({
        type: "success",
        text: `Provisioned client CMS website for "${createdBase.businessName}" (${newCategory}).`
      });
    } finally {
      setSaving(false);
    }
  };

  if (!activeSite) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
        <Globe className="h-8 w-8 mx-auto text-slate-400" />
        <p className="text-sm font-bold text-slate-900 dark:text-white">No Client Websites Found</p>
        <p className="text-xs text-slate-500">Create a client website below or generate one from Business Finder.</p>
        <button
          type="button"
          onClick={() => setShowCreateForm(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> Provision Client Website
        </button>
      </div>
    );
  }

  const cms = activeSite.cmsState!;
  const isSuspended = cms.accessStatus === "SUSPENDED";
  const currentOwnerEmail = ownerEmailDraft ?? (activeSite.clientPortalConfig?.ownerEmail || activeSite.clientEmail || "");
  const currentAllowedList =
    allowedEmailsDraft ?? (activeSite.clientPortalConfig?.allowedEditorEmails || []).join(", ");

  return (
    <div className="space-y-6 text-left">
      {/* Header & Site Selector */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-blue-600" /> Owner Client CMS Administration
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Assign business categories, toggle category-specific modules, set editable vs restricted sections, and manage client access.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeSite.id}
            onChange={(e) => {
              setSelectedSiteId(e.target.value);
              setOwnerEmailDraft(null);
              setAllowedEmailsDraft(null);
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100"
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.businessName} ({s.cmsState?.assignedCategory || s.category})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowCreateForm(!showCreateForm)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> New Client Site
          </button>

          {onOpenClientCms && (
            <button
              type="button"
              onClick={() => onOpenClientCms(activeSite)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Assist in Client CMS
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            feedback.type === "error"
              ? "bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
              : "bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
          }`}
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Provision New Client Site Drawer */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateWebsiteSubmit}
          className="rounded-2xl border border-blue-200 dark:border-blue-900 bg-blue-50/40 dark:bg-blue-950/20 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
              Create New Client Website &amp; CMS Workspace
            </h4>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                Business Name *
              </label>
              <input
                required
                value={newBusinessName}
                onChange={(e) => setNewBusinessName(e.target.value)}
                placeholder="e.g. Royal Manzini Bistro"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                Assigned Category *
              </label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              >
                {SITESCOUT_CANONICAL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                Client Owner Email
              </label>
              <input
                type="email"
                value={newClientEmail}
                onChange={(e) => setNewClientEmail(e.target.value)}
                placeholder="owner@clientbusiness.com"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                City / Location
              </label>
              <input
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                placeholder="Mbabane"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
          >
            {saving ? "Provisioning..." : "Provision Client Website & Configure CMS"}
          </button>
        </form>
      )}

      {/* Owner Configuration Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Business Category & Module Matrix */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
              <Sliders className="h-4 w-4 text-blue-600" /> Category &amp; CMS Module Configuration
            </h4>
            <span className="text-[11px] font-mono text-slate-500">
              {cms.enabledModules.length} enabled
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
              Assigned Business Category (SiteScout Taxonomy)
            </label>
            <select
              value={cms.assignedCategory}
              disabled={saving}
              onChange={(e) => {
                const cat = e.target.value;
                persistOwnerPatch(
                  { assignedCategory: cat, enabledModules: resolveDefaultModulesForCategory(cat) },
                  `Assigned category set to "${cat}" with tailored industry modules.`
                );
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium"
            >
              {SITESCOUT_CANONICAL_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
              {!SITESCOUT_CANONICAL_CATEGORIES.includes(cms.assignedCategory as any) && (
                <option value={cms.assignedCategory}>{cms.assignedCategory}</option>
              )}
            </select>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Enable / Disable Industry Modules for this Client
            </p>
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {allRegisteredModules.map((mod) => {
                const isEnabled =
                  cms.enabledModules.includes(mod.id) && !(cms.disabledModules || []).includes(mod.id);
                return (
                  <label
                    key={mod.id}
                    className={`flex items-start justify-between gap-3 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                      isEnabled
                        ? "border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20"
                        : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">{mod.label}</p>
                      <p className="text-[10px] text-slate-500 mt-0.5">{mod.description}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={isEnabled}
                      disabled={saving}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const nextEnabled = checked
                          ? Array.from(new Set([...cms.enabledModules, mod.id]))
                          : cms.enabledModules.filter((id) => id !== mod.id);
                        const nextDisabled = checked
                          ? (cms.disabledModules || []).filter((id) => id !== mod.id)
                          : Array.from(new Set([...(cms.disabledModules || []), mod.id]));
                        persistOwnerPatch(
                          { enabledModules: nextEnabled, disabledModules: nextDisabled },
                          `${checked ? "Enabled" : "Disabled"} module "${mod.label}".`
                        );
                      }}
                      className="mt-0.5 h-4 w-4 rounded accent-blue-600"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          {/* Add Custom Category Module without rebuilding CMS */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Add Extensible Custom Module (No Code Rebuild Required)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                value={customModuleLabel}
                onChange={(e) => {
                  const lbl = e.target.value;
                  setCustomModuleLabel(lbl);
                  setCustomModuleId(
                    lbl
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, "_")
                      .replace(/^_+|_+$/g, "")
                  );
                }}
                placeholder="e.g. Fleet Vehicles or Sermon Schedule"
                className="sm:col-span-8 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={saving || !customModuleLabel.trim()}
                onClick={() => {
                  if (!customModuleId || !customModuleLabel.trim()) return;
                  persistOwnerPatch(
                    {
                      customModule: {
                        id: customModuleId,
                        moduleLabel: customModuleLabel.trim()
                      }
                    },
                    `Added custom CMS module "${customModuleLabel.trim()}".`
                  );
                  setCustomModuleLabel("");
                  setCustomModuleId("");
                }}
                className="sm:col-span-4 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                + Add Module
              </button>
            </div>
          </div>
        </div>

        {/* 2. Client Access, Restricted Sections & Suspension */}
        <div className="space-y-6">
          {/* Ownership & Access */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                <UserCheck className="h-4 w-4 text-emerald-600" /> Client Ownership &amp; Section Locks
              </h4>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                  isSuspended
                    ? "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                    : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                }`}
              >
                {cms.accessStatus}
              </span>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                  Assigned Primary Client Email
                </label>
                <input
                  type="email"
                  value={currentOwnerEmail}
                  onChange={(e) => setOwnerEmailDraft(e.target.value)}
                  placeholder="client@business.com"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block mb-1">
                  Authorised Client Editor Emails (comma-separated)
                </label>
                <input
                  type="text"
                  value={currentAllowedList}
                  onChange={(e) => setAllowedEmailsDraft(e.target.value)}
                  placeholder="manager@business.com, staff@business.com"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs bg-white dark:bg-slate-950"
                />
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  persistOwnerPatch(
                    {
                      ownerEmail: currentOwnerEmail.trim().toLowerCase(),
                      allowedEditorEmails: currentAllowedList
                        .split(",")
                        .map((s) => s.trim().toLowerCase())
                        .filter(Boolean)
                    },
                    "Updated authorised client ownership emails."
                  )
                }
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                Save Client Access List
              </button>
            </div>

            {/* Editable vs Restricted Sections */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Section Edit Controls (Checked = Restricted / Owner-Only)
              </p>
              <div className="grid grid-cols-2 gap-2">
                {RESTRICTED_SECTION_OPTIONS.map((sec) => {
                  const locked = cms.restrictedSections.includes(sec.id);
                  return (
                    <label
                      key={sec.id}
                      className={`flex items-center justify-between px-2.5 py-2 rounded-lg border text-xs cursor-pointer ${
                        locked
                          ? "border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200"
                          : "border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        {locked ? <Lock className="h-3 w-3 text-amber-600" /> : <Unlock className="h-3 w-3 text-slate-400" />}
                        {sec.label}
                      </span>
                      <input
                        type="checkbox"
                        checked={locked}
                        disabled={saving}
                        onChange={(e) => {
                          const nextRestricted = e.target.checked
                            ? Array.from(new Set([...cms.restrictedSections, sec.id]))
                            : cms.restrictedSections.filter((s) => s !== sec.id);
                          persistOwnerPatch(
                            { restrictedSections: nextRestricted },
                            `${sec.label} is now ${e.target.checked ? "restricted to owner edits" : "editable by client"}.`
                          );
                        }}
                        className="accent-amber-600"
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Suspend / Restore Access */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              {isSuspended ? (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-2">
                  <p className="text-xs font-bold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" /> Client CMS Access Suspended
                  </p>
                  <p className="text-[11px] text-rose-700 dark:text-rose-300">{cms.suspendedReason}</p>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      persistOwnerPatch(
                        { accessStatus: "ACTIVE" },
                        `Restored client CMS access for "${activeSite.businessName}".`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Restore Client Access
                  </button>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    value={suspendReasonInput}
                    onChange={(e) => setSuspendReasonInput(e.target.value)}
                    placeholder="Reason for suspending client access..."
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs bg-white dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      persistOwnerPatch(
                        { accessStatus: "SUSPENDED", suspendedReason: suspendReasonInput },
                        `Suspended client CMS access for "${activeSite.businessName}".`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Suspend Client Access
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Recent Website Activity & Publish History */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
              <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                <History className="h-4 w-4 text-indigo-600" /> Website Activity &amp; Publish Log
              </h4>
              <span className="text-[11px] font-mono text-slate-500">
                Live v{cms.publishedVersion || activeSite.currentVersion || 1}
              </span>
            </div>

            {cms.activityLog.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">No CMS activity recorded yet for this website.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {cms.activityLog.slice(0, 12).map((act) => (
                  <div
                    key={act.id}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{act.action}</span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {new Date(act.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{act.summary}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">Actor: {act.actor}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
