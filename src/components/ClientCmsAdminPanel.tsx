import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard,
  FileText,
  Type,
  Layers,
  Briefcase,
  Image as ImageIcon,
  Phone,
  Search,
  Eye,
  Rocket,
  History,
  ShieldCheck,
  Save,
  Check,
  AlertTriangle,
  Lock,
  Plus,
  Trash2,
  RotateCcw,
  Monitor,
  Smartphone,
  Sparkles,
  CheckCircle2
} from "lucide-react";
import {
  CmsCategoryModuleData,
  CmsContentSnapshot,
  CmsMediaAsset,
  CmsMediaFolder,
  GeneratedSite
} from "../types";
import {
  ClientCmsDraftPatch,
  ensureSiteCmsState,
  getEnabledModulesForSite,
  publishClientCmsDraft,
  resolvePublishedSiteProjection,
  restoreClientCmsVersion,
  sanitizeSiteForClientCms,
  saveClientCmsDraft,
  UNIVERSAL_CMS_SECTIONS,
  UniversalCmsSectionId,
  validateAndRegisterCmsMedia
} from "../lib/cmsModules";
import { authedFetch } from "../lib/firebase";
import { useAuth } from "../lib/AuthContext";
import { ClientActorIdentity } from "../lib/siteScoutPackages";
import ClientCmsMediaLibrary from "./ClientCmsMediaLibrary";
import WebsiteView from "./WebsiteView";

interface ClientCmsAdminPanelProps {
  site: GeneratedSite;
  onSave?: (updatedSite: GeneratedSite) => Promise<void> | void;
  isOwnerAssistMode?: boolean;
}

const SECTION_ICONS: Record<UniversalCmsSectionId, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  pages: FileText,
  content: Type,
  modules: Layers,
  services: Briefcase,
  media: ImageIcon,
  contact: Phone,
  seo: Search,
  preview: Eye,
  publishing: Rocket,
  versions: History,
  account: ShieldCheck
};

export default function ClientCmsAdminPanel({
  site: incomingSite,
  onSave,
  isOwnerAssistMode = false
}: ClientCmsAdminPanelProps) {
  const { user: authUser } = useAuth();
  const safeInitial = useMemo(() => ensureSiteCmsState(incomingSite), [incomingSite]);

  const [workingSite, setWorkingSite] = useState<GeneratedSite>(safeInitial);
  const [activeSection, setActiveSection] = useState<UniversalCmsSectionId>("dashboard");

  const [draft, setDraft] = useState<CmsContentSnapshot>(
    () =>
      safeInitial.cmsState?.draftSnapshot || {
        businessName: safeInitial.businessName,
        phone: safeInitial.phone,
        address: safeInitial.address,
        whatsappMessage: safeInitial.whatsappMessage,
        hero: { ...safeInitial.hero },
        about: { ...safeInitial.about },
        services: [...(safeInitial.services || [])],
        gallery: [...(safeInitial.gallery || [])],
        contactPage: {
          title: safeInitial.contactPage?.title || "Contact Us",
          description: safeInitial.contactPage?.description || "",
          email: safeInitial.contactPage?.email || ""
        },
        seo: { ...safeInitial.seo },
        announcement: safeInitial.announcement ? { ...safeInitial.announcement } : undefined,
        pages: safeInitial.cmsState?.pages || [],
        categoryData: safeInitial.cmsState?.categoryData || {},
        updatedAt: safeInitial.updatedAt || new Date().toISOString()
      }
  );

  const [isDirty, setIsDirty] = useState(false);
  const [savingState, setSavingState] = useState<"idle" | "autosaving" | "saving" | "publishing">("idle");
  const [statusNotice, setStatusNotice] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [previewViewport, setPreviewViewport] = useState<"desktop" | "mobile">("desktop");
  const [previewMode, setPreviewMode] = useState<"draft" | "live">("draft");
  const [publishConfirmed, setPublishConfirmed] = useState(false);
  const [publishNote, setPublishNote] = useState("");
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync incoming site if ID switches and hydrate authoritative state from /api/cms/sites/:siteId
  useEffect(() => {
    const prepped = ensureSiteCmsState(incomingSite);
    setWorkingSite(prepped);
    if (prepped.cmsState?.draftSnapshot) {
      setDraft(JSON.parse(JSON.stringify(prepped.cmsState.draftSnapshot)));
    }
    setIsDirty(false);

    if (!authUser?.uid) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authedFetch(`/api/cms/sites/${encodeURIComponent(incomingSite.id)}`, {}, 0);
        if (cancelled) return;
        if (res.status === 403) {
          const errJson = await res.json().catch(() => ({}));
          setStatusNotice({
            type: "error",
            text: errJson.error || "Access denied or suspended for this website."
          });
          return;
        }
        if (res.ok) {
          const payload = await res.json().catch(() => null);
          if (!cancelled && payload?.site) {
            const hydrated = ensureSiteCmsState(payload.site);
            setWorkingSite(hydrated);
            if (hydrated.cmsState?.draftSnapshot) {
              setDraft(JSON.parse(JSON.stringify(hydrated.cmsState.draftSnapshot)));
            }
          }
        }
      } catch {
        // Non-fatal offline fallback
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [incomingSite.id, authUser?.uid]);

  const actor: ClientActorIdentity = useMemo(() => {
    const isAdminOrOwner =
      isOwnerAssistMode ||
      authUser?.role === "Admin" ||
      (authUser?.uid && (workingSite.userId === authUser.uid || workingSite.ownerId === authUser.uid));
    return {
      uid: authUser?.uid || workingSite.userId || workingSite.ownerId || "client_session",
      email:
        authUser?.email ||
        workingSite.clientPortalConfig?.ownerEmail ||
        workingSite.clientEmail ||
        workingSite.contactPage?.email ||
        "",
      role: isAdminOrOwner ? "owner" : "client"
    };
  }, [authUser, isOwnerAssistMode, workingSite]);

  const sanitizedViewSite = useMemo(() => sanitizeSiteForClientCms(workingSite), [workingSite]);
  const cms = sanitizedViewSite.cmsState!;
  const enabledModules = useMemo(() => getEnabledModulesForSite(sanitizedViewSite), [sanitizedViewSite]);
  const restrictedSet = useMemo(() => new Set(cms.restrictedSections || []), [cms.restrictedSections]);
  const isOwnerOrAdmin = actor.role === "owner" || actor.role === "admin";
  const isSuspended = cms.accessStatus === "SUSPENDED" && !isOwnerOrAdmin;
  const isSectionLocked = (secId: string) => isSuspended || (!isOwnerOrAdmin && restrictedSet.has(secId));

  const mutateDraft = (updater: (prev: CmsContentSnapshot) => CmsContentSnapshot) => {
    setDraft((prev) => updater(prev));
    setIsDirty(true);
    setPublishConfirmed(false);
  };

  const buildPatchFromDraft = (snap: CmsContentSnapshot): ClientCmsDraftPatch => ({
    businessName: snap.businessName,
    phone: snap.phone,
    address: snap.address,
    whatsappMessage: snap.whatsappMessage,
    hero: snap.hero,
    about: snap.about,
    services: snap.services,
    gallery: snap.gallery,
    contactPage: snap.contactPage,
    seo: snap.seo,
    announcement: snap.announcement,
    pages: snap.pages,
    categoryData: snap.categoryData
  });

  const executeSaveDraft = async (isAutosave: boolean, summary?: string): Promise<boolean> => {
    if (isSuspended) {
      setStatusNotice({
        type: "error",
        text: "Website CMS access is currently suspended. Draft edits cannot be saved."
      });
      return false;
    }

    setSavingState(isAutosave ? "autosaving" : "saving");
    if (!isAutosave) setStatusNotice(null);

    try {
      const patch = buildPatchFromDraft(draft);
      const localRes = saveClientCmsDraft(workingSite, patch, actor, {
        isAutosave,
        changeSummary: summary || (isAutosave ? "Autosaved draft edits." : "Saved draft edits in Client CMS.")
      });

      if (!localRes.success || !localRes.site) {
        setStatusNotice({ type: "error", text: localRes.error || "Draft save blocked." });
        return false;
      }

      let serverSite = localRes.site;
      // Sync to server CMS API if authenticated session exists
      if (authUser?.uid) {
        let httpRejectMsg: string | null = null;
        try {
          const apiRes = await authedFetch(`/api/cms/sites/${encodeURIComponent(workingSite.id)}/draft`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              patch,
              isAutosave,
              changeSummary: summary,
              expectedUpdatedAt: workingSite.cmsState?.draftSnapshot?.updatedAt || workingSite.updatedAt,
              expectedVersion: workingSite.currentVersion || workingSite.version,
              siteSnapshot: workingSite
            })
          });
          if (apiRes.ok) {
            const payload = await apiRes.json().catch(() => null);
            if (payload?.site) {
              serverSite = { ...localRes.site, ...payload.site, cmsState: payload.site.cmsState };
            }
          } else if ([400, 401, 403, 404, 409].includes(apiRes.status) || apiRes.status >= 500) {
            const errJson = await apiRes.json().catch(() => ({}));
            httpRejectMsg =
              errJson.error ||
              (apiRes.status === 409
                ? "Conflict: Newer changes were saved elsewhere. Reload to review before saving."
                : `Server save rejected (${apiRes.status}). Live website remains untouched.`);
          }
        } catch {
          // Network/offline error handled locally below via onSave
        }
        if (httpRejectMsg) {
          throw new Error(httpRejectMsg);
        }
      }

      setWorkingSite(serverSite);
      setIsDirty(false);
      if (onSave) {
        await onSave(serverSite);
      }
      if (!isAutosave) {
        setStatusNotice({
          type: "success",
          text:
            localRes.blockedSections.length > 0
              ? `Draft saved (owner-restricted sections skipped: ${localRes.blockedSections.join(", ")}). Preview and confirm before publishing live.`
              : "Draft saved safely. Your live website remains unchanged until you confirm and publish."
        });
      }
      return true;
    } catch (err: any) {
      setStatusNotice({
        type: "error",
        text: err?.message || "Draft save failed. Please try again; live website was not altered."
      });
      return false;
    } finally {
      setSavingState("idle");
    }
  };

  // Debounced autosave to draft only (never auto-publishes)
  useEffect(() => {
    if (!isDirty || isSuspended || savingState !== "idle") return;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      executeSaveDraft(true);
    }, 1500);
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    };
  }, [draft, isDirty, isSuspended]);

  const handlePublishLive = async () => {
    if (!publishConfirmed) {
      setStatusNotice({
        type: "error",
        text: "Please tick the publish confirmation box after reviewing your draft preview."
      });
      return;
    }
    if (isDirty) {
      const savedOk = await executeSaveDraft(false, "Saved final edits prior to publishing.");
      if (!savedOk) return;
    }

    setSavingState("publishing");
    setStatusNotice(null);
    try {
      const localPub = publishClientCmsDraft(workingSite, actor, {
        confirmed: true,
        publishNote: publishNote.trim() || undefined
      });
      if (!localPub.success || !localPub.site) {
        setStatusNotice({
          type: "error",
          text: localPub.error || "Publish failed. Existing live website remains unchanged."
        });
        return;
      }

      let finalSite = localPub.site;
      if (authUser?.uid) {
        let httpRejectMsg: string | null = null;
        try {
          const apiRes = await authedFetch(`/api/cms/sites/${encodeURIComponent(workingSite.id)}/publish`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              confirmed: true,
              publishNote: publishNote.trim() || undefined,
              expectedUpdatedAt: workingSite.cmsState?.draftSnapshot?.updatedAt || workingSite.updatedAt,
              expectedVersion: workingSite.currentVersion || workingSite.version,
              siteSnapshot: workingSite
            })
          });
          if (!apiRes.ok) {
            const errJson = await apiRes.json().catch(() => ({}));
            httpRejectMsg =
              errJson.error || `Publish rejected (${apiRes.status}). Live website remains unchanged.`;
          } else {
            const payload = await apiRes.json().catch(() => null);
            if (payload?.site) {
              finalSite = { ...localPub.site, ...payload.site };
            }
          }
        } catch {
          // Network unavailability fallback handled by onSave
        }
        if (httpRejectMsg) {
          throw new Error(httpRejectMsg);
        }
      }

      setWorkingSite(finalSite);
      setPublishConfirmed(false);
      setPublishNote("");
      if (onSave) {
        await onSave(finalSite);
      }
      setStatusNotice({
        type: "success",
        text: `Published Version v${finalSite.cmsState?.publishedVersion || finalSite.currentVersion} is now live.`
      });
    } catch (err: any) {
      setStatusNotice({
        type: "error",
        text: err?.message || "Publishing failed. Your live website was not altered."
      });
    } finally {
      setSavingState("idle");
    }
  };

  const handleRestoreVersionToDraft = async (targetVersion: number) => {
    setSavingState("saving");
    setStatusNotice(null);
    try {
      const res = restoreClientCmsVersion(workingSite, targetVersion, actor, { publishImmediately: false });
      if (!res.success || !res.site) {
        setStatusNotice({ type: "error", text: res.error || "Could not restore version." });
        return;
      }
      let nextSite = res.site;
      if (authUser?.uid) {
        let httpRejectMsg: string | null = null;
        try {
          const apiRes = await authedFetch(`/api/cms/sites/${encodeURIComponent(workingSite.id)}/restore`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetVersion, publishImmediately: false })
          });
          if (apiRes.ok) {
            const payload = await apiRes.json().catch(() => null);
            if (payload?.site) {
              nextSite = { ...res.site, cmsState: payload.site.cmsState };
            }
          } else if ([400, 401, 403, 404, 409].includes(apiRes.status) || apiRes.status >= 500) {
            const errJson = await apiRes.json().catch(() => ({}));
            httpRejectMsg = errJson.error || `Server restore rejected (${apiRes.status}).`;
          }
        } catch {
          // Network fallback
        }
        if (httpRejectMsg) {
          throw new Error(httpRejectMsg);
        }
      }
      if (nextSite.cmsState?.draftSnapshot) {
        setDraft(JSON.parse(JSON.stringify(nextSite.cmsState.draftSnapshot)));
      }
      setWorkingSite(nextSite);
      setIsDirty(false);
      if (onSave) await onSave(nextSite);
      setStatusNotice({
        type: "success",
        text: `Version v${targetVersion} restored into your Draft. Preview the restoration and click Confirm & Publish when ready.`
      });
    } catch (err: any) {
      setStatusNotice({ type: "error", text: err?.message || "Failed to restore version." });
    } finally {
      setSavingState("idle");
    }
  };

  const handleUploadMediaAsset = async (input: {
    fileName: string;
    fileType: string;
    fileSize: number;
    urlOrDataUri: string;
    folder: CmsMediaFolder;
    alt?: string;
  }) => {
    if (isSectionLocked("media")) {
      return { ok: false, error: "Media uploads are currently restricted." };
    }
    const localRes = validateAndRegisterCmsMedia(
      cms.mediaLibrary || [],
      input,
      actor.email || actor.uid || "Client"
    );
    if (!localRes.success || !localRes.mediaLibrary || !localRes.asset) {
      return { ok: false, error: localRes.error || "Invalid image file." };
    }

    let nextSite: GeneratedSite = {
      ...workingSite,
      cmsState: {
        ...workingSite.cmsState!,
        mediaLibrary: localRes.mediaLibrary
      }
    };
    let finalAsset = localRes.asset;
    let finalDedup = localRes.deduplicated;

    if (authUser?.uid) {
      try {
        const apiRes = await authedFetch(`/api/cms/sites/${encodeURIComponent(workingSite.id)}/media`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input)
        });
        if (apiRes.ok) {
          const payload = await apiRes.json().catch(() => null);
          if (payload?.site) {
            nextSite = { ...nextSite, cmsState: payload.site.cmsState };
          }
          if (payload?.asset) finalAsset = payload.asset;
          if (typeof payload?.deduplicated === "boolean") finalDedup = payload.deduplicated;
        } else if (apiRes.status === 400 || apiRes.status === 403 || apiRes.status >= 500) {
          const errJson = await apiRes.json().catch(() => ({}));
          return { ok: false, error: errJson.error || `Upload failed (${apiRes.status}).` };
        }
      } catch {
        // Fallback cleanly to local workspace persistence when backend record isn't seeded
      }
    }

    setWorkingSite(nextSite);
    if (onSave) {
      await onSave(nextSite);
    }
    return { ok: true, deduplicated: finalDedup, asset: finalAsset };
  };

  const handleDeleteMediaAsset = async (assetId: string) => {
    if (isSectionLocked("media")) {
      return { ok: false, error: "Media deletion is currently restricted." };
    }
    let nextMedia = (cms.mediaLibrary || []).filter((a) => a.id !== assetId);
    let nextSite: GeneratedSite = {
      ...workingSite,
      cmsState: {
        ...workingSite.cmsState!,
        mediaLibrary: nextMedia
      }
    };

    if (authUser?.uid) {
      try {
        const apiRes = await authedFetch(
          `/api/cms/sites/${encodeURIComponent(workingSite.id)}/media/${encodeURIComponent(assetId)}`,
          {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirmed: true })
          }
        );
        if (apiRes.ok) {
          const payload = await apiRes.json().catch(() => null);
          if (payload?.site) {
            nextSite = { ...nextSite, cmsState: payload.site.cmsState };
          }
        } else if (apiRes.status === 400 || apiRes.status === 403 || apiRes.status >= 500) {
          const errJson = await apiRes.json().catch(() => ({}));
          return { ok: false, error: errJson.error || `Delete failed (${apiRes.status}).` };
        }
      } catch {
        // Fallback cleanly to local workspace persistence
      }
    }

    setWorkingSite(nextSite);
    if (onSave) {
      await onSave(nextSite);
    }
    return { ok: true };
  };

  const updateCategoryData = (updater: (prev: CmsCategoryModuleData) => CmsCategoryModuleData) => {
    mutateDraft((prev) => ({
      ...prev,
      categoryData: updater(prev.categoryData || {})
    }));
  };

  const previewTargetSite: GeneratedSite = useMemo(() => {
    if (previewMode === "live") {
      return resolvePublishedSiteProjection(workingSite);
    }
    return {
      ...workingSite,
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
      announcement: draft.announcement,
      cmsState: {
        ...workingSite.cmsState!,
        pages: draft.pages,
        categoryData: draft.categoryData
      }
    };
  }, [previewMode, workingSite, draft]);

  // Completeness checklist metrics
  const completenessItems = [
    { label: "Business Name & Headline", done: Boolean(draft.businessName && draft.hero?.title) },
    { label: "Phone / Contact Email", done: Boolean(draft.phone || draft.contactPage?.email) },
    { label: "Hero / Brand Photo", done: Boolean(draft.hero?.imageUrl || cms.mediaLibrary.length > 0) },
    { label: "Services or Category Entries", done: draft.services.length > 0 || enabledModules.length > 0 },
    { label: "SEO Title & Description", done: Boolean(draft.seo?.title && draft.seo?.description) }
  ];
  const completedCount = completenessItems.filter((c) => c.done).length;

  const mediaPickerOptions = cms.mediaLibrary || [];

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs text-left">
      {/* Top Bar: Workflow & Quick Save */}
      <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {draft.businessName || workingSite.businessName} — Website CMS
            </h3>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              {cms.assignedCategory}
            </span>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300">
              Live v{cms.publishedVersion || workingSite.currentVersion || 1}
            </span>
            {(isDirty || cms.hasUnpublishedChanges) && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300">
                Draft Unpublished
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Workflow: Edit Content → Save Draft → Preview Changes → Confirm &amp; Publish Live
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {savingState === "autosaving" && (
            <span className="text-[11px] font-medium text-slate-500">Autosaving draft...</span>
          )}
          <button
            type="button"
            disabled={isSuspended || savingState === "saving" || savingState === "publishing"}
            onClick={() => executeSaveDraft(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5 text-blue-600" />
            {savingState === "saving" ? "Saving Draft..." : "Save Draft"}
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("preview")}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5" /> Preview
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("publishing")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
          >
            <Rocket className="h-3.5 w-3.5" /> Publish
          </button>
        </div>
      </div>

      {isSuspended && (
        <div className="mx-5 mt-4 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            <strong>Editing Temporarily Suspended:</strong> {cms.suspendedReason || "Contact your SiteScout administrator to restore self-service access."}
          </span>
        </div>
      )}

      {statusNotice && (
        <div
          className={`mx-5 mt-4 p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            statusNotice.type === "error"
              ? "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
              : "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {statusNotice.type === "error" ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{statusNotice.text}</span>
          </div>
          <button type="button" onClick={() => setStatusNotice(null)} className="underline text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* 2-Column Workspace Layout */}
      <div className="flex flex-col lg:flex-row min-h-[560px]">
        {/* Left Navigation Rail (All 12 Universal Sections) */}
        <aside className="lg:w-64 border-b lg:border-b-0 lg:border-r border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 p-3 shrink-0">
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible pb-1 lg:pb-0">
            {UNIVERSAL_CMS_SECTIONS.map((sec) => {
              const Icon = SECTION_ICONS[sec.id];
              const isActive = activeSection === sec.id;
              const locked = restrictedSet.has(sec.id) && !isOwnerOrAdmin;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSection(sec.id)}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? "bg-blue-600 text-white shadow-2xs"
                      : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{sec.label}</span>
                  </span>
                  {locked && <Lock className={`h-3 w-3 ${isActive ? "text-white/80" : "text-amber-500"}`} />}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Content Workspace */}
        <div className="flex-1 p-5 sm:p-6 space-y-6 min-w-0">
          {/* 1. DASHBOARD */}
          {activeSection === "dashboard" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-500">Published Version</span>
                  <p className="text-xl font-bold text-slate-900 dark:text-white font-mono">
                    v{cms.publishedVersion || workingSite.currentVersion || 1}
                  </p>
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                    {cms.publishedAt ? `Updated ${new Date(cms.publishedAt).toLocaleDateString()}` : "Live Website Active"}
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-500">Active Industry Modules</span>
                  <p className="text-xl font-bold text-slate-900 dark:text-white font-mono">
                    {enabledModules.length} Active
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">{cms.assignedCategory}</p>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-500">Content Completeness</span>
                  <p className="text-xl font-bold text-blue-600 dark:text-blue-400 font-mono">
                    {completedCount}/{completenessItems.length}
                  </p>
                  <p className="text-[11px] text-slate-500">Core sections populated</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                    Enabled Category Modules ({cms.assignedCategory})
                  </h4>
                  <div className="space-y-2">
                    {enabledModules.map((mod) => (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => setActiveSection("modules")}
                        className="w-full text-left p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">{mod.label}</p>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <span className="text-[11px] font-semibold text-blue-600 shrink-0">Edit →</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                    Readiness Checklist
                  </h4>
                  <div className="space-y-2">
                    {completenessItems.map((item) => (
                      <div key={item.label} className="flex items-center gap-2 text-xs">
                        <span
                          className={`h-4 w-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                            item.done
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                              : "bg-slate-100 text-slate-400 dark:bg-slate-800"
                          }`}
                        >
                          {item.done ? "✓" : "•"}
                        </span>
                        <span className={item.done ? "text-slate-800 dark:text-slate-200 font-medium" : "text-slate-500"}>
                          {item.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. WEBSITE PAGES */}
          {activeSection === "pages" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">Website Page Management</h4>
                  <p className="text-xs text-slate-500">
                    Update page headlines, summaries, and toggle optional page visibility. Core layout architecture stays protected.
                  </p>
                </div>
              </div>
              <div className="space-y-3">
                {draft.pages.map((pg, idx) => (
                  <div key={pg.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">{pg.title}</span>
                        <span className="text-[11px] font-mono text-slate-400">/{pg.slug}</span>
                        {pg.isCore && (
                          <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">Core Page</span>
                        )}
                      </div>
                      <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={pg.visible}
                          disabled={isSectionLocked("pages") || pg.id === "home"}
                          onChange={(e) => {
                            const nextPages = [...draft.pages];
                            nextPages[idx] = { ...nextPages[idx], visible: e.target.checked };
                            mutateDraft((p) => ({ ...p, pages: nextPages }));
                          }}
                        />
                        Visible in Navigation
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <input
                        type="text"
                        disabled={isSectionLocked("pages")}
                        value={pg.headline || ""}
                        onChange={(e) => {
                          const nextPages = [...draft.pages];
                          nextPages[idx] = { ...nextPages[idx], headline: e.target.value };
                          mutateDraft((p) => ({ ...p, pages: nextPages }));
                        }}
                        placeholder="Page Headline"
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5"
                      />
                      <input
                        type="text"
                        disabled={isSectionLocked("pages")}
                        value={pg.summary || ""}
                        onChange={(e) => {
                          const nextPages = [...draft.pages];
                          nextPages[idx] = { ...nextPages[idx], summary: e.target.value };
                          mutateDraft((p) => ({ ...p, pages: nextPages }));
                        }}
                        placeholder="Short Page Description"
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. TEXT & BUSINESS INFORMATION */}
          {activeSection === "content" && (
            <div className="space-y-4 text-xs">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Text, Business Information &amp; Announcements</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Business Name</label>
                  <input
                    type="text"
                    disabled={isSectionLocked("content")}
                    value={draft.businessName}
                    onChange={(e) => mutateDraft((p) => ({ ...p, businessName: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Primary Action Button Label</label>
                  <input
                    type="text"
                    disabled={isSectionLocked("content")}
                    value={draft.hero.ctaPrimary || ""}
                    onChange={(e) =>
                      mutateDraft((p) => ({ ...p, hero: { ...p.hero, ctaPrimary: e.target.value } }))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Homepage Hero Headline</label>
                <input
                  type="text"
                  disabled={isSectionLocked("content")}
                  value={draft.hero.title || ""}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, hero: { ...p.hero, title: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Homepage Subheadline</label>
                <textarea
                  rows={2}
                  disabled={isSectionLocked("content")}
                  value={draft.hero.subtitle || ""}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, hero: { ...p.hero, subtitle: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">About Section Heading</label>
                  <input
                    type="text"
                    disabled={isSectionLocked("content")}
                    value={draft.about.title || ""}
                    onChange={(e) =>
                      mutateDraft((p) => ({ ...p, about: { ...p.about, title: e.target.value } }))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Mission Statement</label>
                  <input
                    type="text"
                    disabled={isSectionLocked("content")}
                    value={draft.about.mission || ""}
                    onChange={(e) =>
                      mutateDraft((p) => ({ ...p, about: { ...p.about, mission: e.target.value } }))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">About Business Story</label>
                <textarea
                  rows={3}
                  disabled={isSectionLocked("content")}
                  value={draft.about.history || ""}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, about: { ...p.about, history: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              {/* Announcement Banner */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-3">
                <label className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isSectionLocked("announcement")}
                    checked={Boolean(draft.announcement?.active)}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        announcement: {
                          title: p.announcement?.title || "",
                          message: p.announcement?.message || "",
                          active: e.target.checked
                        }
                      }))
                    }
                  />
                  Show Website Top Announcement Banner
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    disabled={isSectionLocked("announcement")}
                    value={draft.announcement?.title || ""}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        announcement: {
                          title: e.target.value,
                          message: p.announcement?.message || "",
                          active: Boolean(p.announcement?.active)
                        }
                      }))
                    }
                    placeholder="Announcement Title (e.g. Holiday Notice)"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5"
                  />
                  <input
                    type="text"
                    disabled={isSectionLocked("announcement")}
                    value={draft.announcement?.message || ""}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        announcement: {
                          title: p.announcement?.title || "",
                          message: e.target.value,
                          active: Boolean(p.announcement?.active)
                        }
                      }))
                    }
                    placeholder="Banner message shown to website visitors"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 4. CATEGORY-SPECIFIC INDUSTRY MODULES */}
          {activeSection === "modules" && (
            <div className="space-y-6 text-xs">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Industry Modules ({cms.assignedCategory})
                </h4>
                <p className="text-xs text-slate-500">
                  Only modules enabled for your website category appear below. Updates save to Draft until you publish live.
                </p>
              </div>

              {enabledModules.map((mod) => {
                // 4A. Restaurant Menu
                if (mod.id === "restaurant_menu") {
                  const menu = draft.categoryData.restaurantMenu || { categories: ["Mains"], items: [] };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <button
                          type="button"
                          disabled={isSectionLocked("modules")}
                          onClick={() =>
                            updateCategoryData((prev) => ({
                              ...prev,
                              restaurantMenu: {
                                categories: prev.restaurantMenu?.categories || ["Mains"],
                                items: [
                                  ...(prev.restaurantMenu?.items || []),
                                  {
                                    id: `dish_${Date.now()}`,
                                    name: "",
                                    category: "Mains",
                                    price: "",
                                    description: "",
                                    available: true
                                  }
                                ]
                              }
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Dish
                        </button>
                      </div>

                      {menu.items.map((item, idx) => (
                        <div key={item.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={item.name}
                              disabled={isSectionLocked("modules")}
                              onChange={(e) => {
                                const next = [...menu.items];
                                next[idx] = { ...next[idx], name: e.target.value };
                                updateCategoryData((p) => ({ ...p, restaurantMenu: { ...menu, items: next } }));
                              }}
                              placeholder="Dish / Drink Name"
                              className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                            />
                            <input
                              value={item.category}
                              disabled={isSectionLocked("modules")}
                              onChange={(e) => {
                                const next = [...menu.items];
                                next[idx] = { ...next[idx], category: e.target.value };
                                updateCategoryData((p) => ({ ...p, restaurantMenu: { ...menu, items: next } }));
                              }}
                              placeholder="Course (e.g. Mains)"
                              className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <input
                              value={item.price}
                              disabled={isSectionLocked("modules")}
                              onChange={(e) => {
                                const next = [...menu.items];
                                next[idx] = { ...next[idx], price: e.target.value };
                                updateCategoryData((p) => ({ ...p, restaurantMenu: { ...menu, items: next } }));
                              }}
                              placeholder="Price (e.g. E120)"
                              className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateCategoryData((p) => ({
                                  ...p,
                                  restaurantMenu: { ...menu, items: menu.items.filter((_, i) => i !== idx) }
                                }))
                              }
                              className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={item.description}
                              disabled={isSectionLocked("modules")}
                              onChange={(e) => {
                                const next = [...menu.items];
                                next[idx] = { ...next[idx], description: e.target.value };
                                updateCategoryData((p) => ({ ...p, restaurantMenu: { ...menu, items: next } }));
                              }}
                              placeholder="Ingredients / description"
                              className="sm:col-span-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <select
                              value={item.imageUrl || ""}
                              disabled={isSectionLocked("modules")}
                              onChange={(e) => {
                                const next = [...menu.items];
                                next[idx] = { ...next[idx], imageUrl: e.target.value || undefined };
                                updateCategoryData((p) => ({ ...p, restaurantMenu: { ...menu, items: next } }));
                              }}
                              className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            >
                              <option value="">No food photo selected</option>
                              {mediaPickerOptions.map((m) => (
                                <option key={m.id} value={m.url}>
                                  Photo: {m.alt || m.fileName}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                }

                // 4B. Hospitality Rooms
                if (mod.id === "hospitality_rooms") {
                  const hosp = draft.categoryData.hospitalityRooms || { facilities: [], rooms: [] };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <button
                          type="button"
                          disabled={isSectionLocked("modules")}
                          onClick={() =>
                            updateCategoryData((prev) => ({
                              ...prev,
                              hospitalityRooms: {
                                facilities: prev.hospitalityRooms?.facilities || [],
                                rooms: [
                                  ...(prev.hospitalityRooms?.rooms || []),
                                  {
                                    id: `room_${Date.now()}`,
                                    name: "",
                                    rateNote: "",
                                    capacity: "2 Guests",
                                    description: "",
                                    amenities: ["Wi-Fi", "En-suite Bathroom"]
                                  }
                                ]
                              }
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Room
                        </button>
                      </div>
                      <input
                        value={(hosp.facilities || []).join(", ")}
                        disabled={isSectionLocked("modules")}
                        onChange={(e) =>
                          updateCategoryData((p) => ({
                            ...p,
                            hospitalityRooms: {
                              ...hosp,
                              facilities: e.target.value.split(",").map((s) => s.trim()).filter(Boolean)
                            }
                          }))
                        }
                        placeholder="Property facilities (comma-separated, e.g. Wi-Fi, Pool, Breakfast)"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5"
                      />
                      {hosp.rooms.map((rm, idx) => (
                        <div key={rm.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={rm.name}
                              onChange={(e) => {
                                const next = [...hosp.rooms];
                                next[idx] = { ...next[idx], name: e.target.value };
                                updateCategoryData((p) => ({ ...p, hospitalityRooms: { ...hosp, rooms: next } }));
                              }}
                              placeholder="Room / Suite Name"
                              className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                            />
                            <input
                              value={rm.rateNote}
                              onChange={(e) => {
                                const next = [...hosp.rooms];
                                next[idx] = { ...next[idx], rateNote: e.target.value };
                                updateCategoryData((p) => ({ ...p, hospitalityRooms: { ...hosp, rooms: next } }));
                              }}
                              placeholder="Rate (e.g. From E950/night)"
                              className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <input
                              value={rm.capacity}
                              onChange={(e) => {
                                const next = [...hosp.rooms];
                                next[idx] = { ...next[idx], capacity: e.target.value };
                                updateCategoryData((p) => ({ ...p, hospitalityRooms: { ...hosp, rooms: next } }));
                              }}
                              placeholder="Capacity (e.g. 2 Guests)"
                              className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateCategoryData((p) => ({
                                  ...p,
                                  hospitalityRooms: { ...hosp, rooms: hosp.rooms.filter((_, i) => i !== idx) }
                                }))
                              }
                              className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <input
                            value={rm.description}
                            onChange={(e) => {
                              const next = [...hosp.rooms];
                              next[idx] = { ...next[idx], description: e.target.value };
                              updateCategoryData((p) => ({ ...p, hospitalityRooms: { ...hosp, rooms: next } }));
                            }}
                            placeholder="Room overview & bedding details"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                          />
                        </div>
                      ))}
                    </div>
                  );
                }

                // 4C. School Academics & Notices
                if (mod.id === "school_academics") {
                  const sch = draft.categoryData.schoolAcademics || {
                    admissionsInfo: "",
                    admissionsOpen: true,
                    programmes: [],
                    notices: []
                  };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                      <textarea
                        rows={2}
                        value={sch.admissionsInfo}
                        onChange={(e) =>
                          updateCategoryData((p) => ({
                            ...p,
                            schoolAcademics: { ...sch, admissionsInfo: e.target.value }
                          }))
                        }
                        placeholder="Admissions overview & registration requirements"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateCategoryData((p) => ({
                              ...p,
                              schoolAcademics: {
                                ...sch,
                                programmes: [
                                  ...sch.programmes,
                                  { id: `prog_${Date.now()}`, name: "", level: "Primary / Secondary", summary: "" }
                                ]
                              }
                            }))
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          + Add Programme
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCategoryData((p) => ({
                              ...p,
                              schoolAcademics: {
                                ...sch,
                                notices: [
                                  ...sch.notices,
                                  {
                                    id: `notice_${Date.now()}`,
                                    title: "",
                                    date: new Date().toISOString().slice(0, 10),
                                    body: ""
                                  }
                                ]
                              }
                            }))
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                        >
                          + Add School Notice
                        </button>
                      </div>
                      {sch.programmes.map((prog, idx) => (
                        <div key={prog.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60">
                          <input
                            value={prog.name}
                            onChange={(e) => {
                              const next = [...sch.programmes];
                              next[idx] = { ...next[idx], name: e.target.value };
                              updateCategoryData((p) => ({ ...p, schoolAcademics: { ...sch, programmes: next } }));
                            }}
                            placeholder="Programme Name"
                            className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1"
                          />
                          <input
                            value={prog.level}
                            onChange={(e) => {
                              const next = [...sch.programmes];
                              next[idx] = { ...next[idx], level: e.target.value };
                              updateCategoryData((p) => ({ ...p, schoolAcademics: { ...sch, programmes: next } }));
                            }}
                            placeholder="Phase / Level"
                            className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1"
                          />
                          <input
                            value={prog.summary}
                            onChange={(e) => {
                              const next = [...sch.programmes];
                              next[idx] = { ...next[idx], summary: e.target.value };
                              updateCategoryData((p) => ({ ...p, schoolAcademics: { ...sch, programmes: next } }));
                            }}
                            placeholder="Curriculum highlights"
                            className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1"
                          />
                        </div>
                      ))}
                      {sch.notices.map((notice, idx) => (
                        <div key={notice.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-lg bg-amber-50/40 dark:bg-amber-950/20">
                          <input
                            value={notice.title}
                            onChange={(e) => {
                              const next = [...sch.notices];
                              next[idx] = { ...next[idx], title: e.target.value };
                              updateCategoryData((p) => ({ ...p, schoolAcademics: { ...sch, notices: next } }));
                            }}
                            placeholder="Notice Title"
                            className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1"
                          />
                          <input
                            value={notice.date}
                            onChange={(e) => {
                              const next = [...sch.notices];
                              next[idx] = { ...next[idx], date: e.target.value };
                              updateCategoryData((p) => ({ ...p, schoolAcademics: { ...sch, notices: next } }));
                            }}
                            placeholder="Date"
                            className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 font-mono"
                          />
                          <input
                            value={notice.body}
                            onChange={(e) => {
                              const next = [...sch.notices];
                              next[idx] = { ...next[idx], body: e.target.value };
                              updateCategoryData((p) => ({ ...p, schoolAcademics: { ...sch, notices: next } }));
                            }}
                            placeholder="Notice details"
                            className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1"
                          />
                        </div>
                      ))}
                    </div>
                  );
                }

                // 4D. Retail Product Catalogue
                if (mod.id === "retail_catalog") {
                  const retail = draft.categoryData.retailCatalog || { categories: ["Featured"], products: [] };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateCategoryData((p) => ({
                              ...p,
                              retailCatalog: {
                                ...retail,
                                products: [
                                  ...retail.products,
                                  {
                                    id: `prod_${Date.now()}`,
                                    name: "",
                                    category: "Featured",
                                    price: "",
                                    stockStatus: "in_stock",
                                    description: ""
                                  }
                                ]
                              }
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Product
                        </button>
                      </div>
                      {retail.products.map((prod, idx) => (
                        <div key={prod.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={prod.name}
                              onChange={(e) => {
                                const next = [...retail.products];
                                next[idx] = { ...next[idx], name: e.target.value };
                                updateCategoryData((p) => ({ ...p, retailCatalog: { ...retail, products: next } }));
                              }}
                              placeholder="Product Name"
                              className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                            />
                            <input
                              value={prod.category}
                              onChange={(e) => {
                                const next = [...retail.products];
                                next[idx] = { ...next[idx], category: e.target.value };
                                updateCategoryData((p) => ({ ...p, retailCatalog: { ...retail, products: next } }));
                              }}
                              placeholder="Category"
                              className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <input
                              value={prod.price}
                              onChange={(e) => {
                                const next = [...retail.products];
                                next[idx] = { ...next[idx], price: e.target.value };
                                updateCategoryData((p) => ({ ...p, retailCatalog: { ...retail, products: next } }));
                              }}
                              placeholder="Price (e.g. E499)"
                              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <select
                              value={prod.stockStatus || "in_stock"}
                              onChange={(e) => {
                                const next = [...retail.products];
                                next[idx] = { ...next[idx], stockStatus: e.target.value as any };
                                updateCategoryData((p) => ({ ...p, retailCatalog: { ...retail, products: next } }));
                              }}
                              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                            >
                              <option value="in_stock">In Stock</option>
                              <option value="low_stock">Low Stock</option>
                              <option value="out_of_stock">On Order</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                updateCategoryData((p) => ({
                                  ...p,
                                  retailCatalog: { ...retail, products: retail.products.filter((_, i) => i !== idx) }
                                }))
                              }
                              className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <input
                            value={prod.description}
                            onChange={(e) => {
                              const next = [...retail.products];
                              next[idx] = { ...next[idx], description: e.target.value };
                              updateCategoryData((p) => ({ ...p, retailCatalog: { ...retail, products: next } }));
                            }}
                            placeholder="Product details / specifications"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                          />
                        </div>
                      ))}
                    </div>
                  );
                }

                // 4E. Construction Portfolio
                if (mod.id === "construction_portfolio") {
                  const portfolio = draft.categoryData.constructionPortfolio || { projects: [] };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateCategoryData((p) => ({
                              ...p,
                              constructionPortfolio: {
                                projects: [
                                  ...portfolio.projects,
                                  { id: `proj_${Date.now()}`, title: "", location: "", scopeSummary: "" }
                                ]
                              }
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Project
                        </button>
                      </div>
                      {portfolio.projects.map((proj, idx) => (
                        <div key={proj.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={proj.title}
                              onChange={(e) => {
                                const next = [...portfolio.projects];
                                next[idx] = { ...next[idx], title: e.target.value };
                                updateCategoryData((p) => ({ ...p, constructionPortfolio: { projects: next } }));
                              }}
                              placeholder="Project Title"
                              className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                            />
                            <input
                              value={proj.location}
                              onChange={(e) => {
                                const next = [...portfolio.projects];
                                next[idx] = { ...next[idx], location: e.target.value };
                                updateCategoryData((p) => ({ ...p, constructionPortfolio: { projects: next } }));
                              }}
                              placeholder="Location"
                              className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <input
                              value={proj.completionYear || ""}
                              onChange={(e) => {
                                const next = [...portfolio.projects];
                                next[idx] = { ...next[idx], completionYear: e.target.value };
                                updateCategoryData((p) => ({ ...p, constructionPortfolio: { projects: next } }));
                              }}
                              placeholder="Year"
                              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateCategoryData((p) => ({
                                  ...p,
                                  constructionPortfolio: { projects: portfolio.projects.filter((_, i) => i !== idx) }
                                }))
                              }
                              className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <input
                            value={proj.scopeSummary}
                            onChange={(e) => {
                              const next = [...portfolio.projects];
                              next[idx] = { ...next[idx], scopeSummary: e.target.value };
                              updateCategoryData((p) => ({ ...p, constructionPortfolio: { projects: next } }));
                            }}
                            placeholder="Scope summary & completed works"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                          />
                        </div>
                      ))}
                    </div>
                  );
                }

                // 4F. Team / Practitioner Profiles
                if (mod.id === "team_profiles") {
                  const team = draft.categoryData.teamProfiles || { members: [] };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateCategoryData((p) => ({
                              ...p,
                              teamProfiles: {
                                members: [
                                  ...team.members,
                                  { id: `team_${Date.now()}`, name: "", roleTitle: "", qualifications: "", bio: "" }
                                ]
                              }
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Team Member
                        </button>
                      </div>
                      {team.members.map((member, idx) => (
                        <div key={member.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={member.name}
                              onChange={(e) => {
                                const next = [...team.members];
                                next[idx] = { ...next[idx], name: e.target.value };
                                updateCategoryData((p) => ({ ...p, teamProfiles: { members: next } }));
                              }}
                              placeholder="Full Name"
                              className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                            />
                            <input
                              value={member.roleTitle}
                              onChange={(e) => {
                                const next = [...team.members];
                                next[idx] = { ...next[idx], roleTitle: e.target.value };
                                updateCategoryData((p) => ({ ...p, teamProfiles: { members: next } }));
                              }}
                              placeholder="Role / Title"
                              className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <input
                              value={member.qualifications}
                              onChange={(e) => {
                                const next = [...team.members];
                                next[idx] = { ...next[idx], qualifications: e.target.value };
                                updateCategoryData((p) => ({ ...p, teamProfiles: { members: next } }));
                              }}
                              placeholder="Qualifications / Registration"
                              className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateCategoryData((p) => ({
                                  ...p,
                                  teamProfiles: { members: team.members.filter((_, i) => i !== idx) }
                                }))
                              }
                              className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <input
                            value={member.bio}
                            onChange={(e) => {
                              const next = [...team.members];
                              next[idx] = { ...next[idx], bio: e.target.value };
                              updateCategoryData((p) => ({ ...p, teamProfiles: { members: next } }));
                            }}
                            placeholder="Short bio & practice areas"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                          />
                        </div>
                      ))}
                    </div>
                  );
                }

                // 4G. Tourism Tours & Destinations
                if (mod.id === "tourism_tours") {
                  const tourism = draft.categoryData.tourismTours || { destinations: [], tours: [] };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateCategoryData((p) => ({
                              ...p,
                              tourismTours: {
                                ...tourism,
                                tours: [
                                  ...tourism.tours,
                                  { id: `tour_${Date.now()}`, title: "", destination: "", duration: "", priceNote: "", highlights: "" }
                                ]
                              }
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Tour
                        </button>
                      </div>
                      {tourism.tours.map((tr, idx) => (
                        <div key={tr.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={tr.title}
                              onChange={(e) => {
                                const next = [...tourism.tours];
                                next[idx] = { ...next[idx], title: e.target.value };
                                updateCategoryData((p) => ({ ...p, tourismTours: { ...tourism, tours: next } }));
                              }}
                              placeholder="Tour / Package Title"
                              className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                            />
                            <input
                              value={tr.destination}
                              onChange={(e) => {
                                const next = [...tourism.tours];
                                next[idx] = { ...next[idx], destination: e.target.value };
                                updateCategoryData((p) => ({ ...p, tourismTours: { ...tourism, tours: next } }));
                              }}
                              placeholder="Destination"
                              className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <input
                              value={tr.duration}
                              onChange={(e) => {
                                const next = [...tourism.tours];
                                next[idx] = { ...next[idx], duration: e.target.value };
                                updateCategoryData((p) => ({ ...p, tourismTours: { ...tourism, tours: next } }));
                              }}
                              placeholder="Duration"
                              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <input
                              value={tr.priceNote}
                              onChange={(e) => {
                                const next = [...tourism.tours];
                                next[idx] = { ...next[idx], priceNote: e.target.value };
                                updateCategoryData((p) => ({ ...p, tourismTours: { ...tourism, tours: next } }));
                              }}
                              placeholder="Rate"
                              className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateCategoryData((p) => ({
                                  ...p,
                                  tourismTours: { ...tourism, tours: tourism.tours.filter((_, i) => i !== idx) }
                                }))
                              }
                              className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <input
                            value={tr.highlights}
                            onChange={(e) => {
                              const next = [...tourism.tours];
                              next[idx] = { ...next[idx], highlights: e.target.value };
                              updateCategoryData((p) => ({ ...p, tourismTours: { ...tourism, tours: next } }));
                            }}
                            placeholder="Itinerary & highlights"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                          />
                        </div>
                      ))}
                    </div>
                  );
                }

                // 4H. Operating Hours
                if (mod.id === "operating_hours") {
                  const hours = draft.categoryData.operatingHours || { timezoneNote: "", schedule: [] };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <h5 className="font-bold text-slate-900 dark:text-white">{mod.label}</h5>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {hours.schedule.map((row, idx) => (
                          <div key={row.day} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                            <span className="font-semibold w-24 text-slate-800 dark:text-slate-200">{row.day}</span>
                            <label className="flex items-center gap-1 text-[11px] text-slate-500">
                              <input
                                type="checkbox"
                                checked={Boolean(row.closed)}
                                onChange={(e) => {
                                  const next = [...hours.schedule];
                                  next[idx] = { ...next[idx], closed: e.target.checked };
                                  updateCategoryData((p) => ({ ...p, operatingHours: { ...hours, schedule: next } }));
                                }}
                              />
                              Closed
                            </label>
                            {!row.closed && (
                              <div className="flex items-center gap-1">
                                <input
                                  value={row.openTime}
                                  onChange={(e) => {
                                    const next = [...hours.schedule];
                                    next[idx] = { ...next[idx], openTime: e.target.value };
                                    updateCategoryData((p) => ({ ...p, operatingHours: { ...hours, schedule: next } }));
                                  }}
                                  className="w-16 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 font-mono text-center"
                                />
                                <span>–</span>
                                <input
                                  value={row.closeTime}
                                  onChange={(e) => {
                                    const next = [...hours.schedule];
                                    next[idx] = { ...next[idx], closeTime: e.target.value };
                                    updateCategoryData((p) => ({ ...p, operatingHours: { ...hours, schedule: next } }));
                                  }}
                                  className="w-16 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 font-mono text-center"
                                />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }

                // 4I. Extensible Custom Module Renderer
                if (mod.dataKey === "customModules") {
                  const customBucket = draft.categoryData.customModules?.[mod.id] || {
                    moduleLabel: mod.label,
                    entries: []
                  };
                  return (
                    <div key={mod.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Sparkles className="h-3.5 w-3.5 text-blue-600" /> {customBucket.moduleLabel}
                          </h5>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateCategoryData((p) => ({
                              ...p,
                              customModules: {
                                ...(p.customModules || {}),
                                [mod.id]: {
                                  moduleLabel: customBucket.moduleLabel,
                                  entries: [
                                    ...customBucket.entries,
                                    { id: `cust_${Date.now()}`, title: "", description: "" }
                                  ]
                                }
                              }
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Entry
                        </button>
                      </div>
                      {customBucket.entries.map((entry, idx) => (
                        <div key={entry.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <input
                              value={entry.title}
                              onChange={(e) => {
                                const next = [...customBucket.entries];
                                next[idx] = { ...next[idx], title: e.target.value };
                                updateCategoryData((p) => ({
                                  ...p,
                                  customModules: {
                                    ...(p.customModules || {}),
                                    [mod.id]: { ...customBucket, entries: next }
                                  }
                                }));
                              }}
                              placeholder="Item Title"
                              className="sm:col-span-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-semibold"
                            />
                            <input
                              value={entry.priceOrMeta || ""}
                              onChange={(e) => {
                                const next = [...customBucket.entries];
                                next[idx] = { ...next[idx], priceOrMeta: e.target.value };
                                updateCategoryData((p) => ({
                                  ...p,
                                  customModules: {
                                    ...(p.customModules || {}),
                                    [mod.id]: { ...customBucket, entries: next }
                                  }
                                }));
                              }}
                              placeholder="Price / Tag"
                              className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateCategoryData((p) => ({
                                  ...p,
                                  customModules: {
                                    ...(p.customModules || {}),
                                    [mod.id]: {
                                      ...customBucket,
                                      entries: customBucket.entries.filter((_, i) => i !== idx)
                                    }
                                  }
                                }))
                              }
                              className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                          <input
                            value={entry.description}
                            onChange={(e) => {
                              const next = [...customBucket.entries];
                              next[idx] = { ...next[idx], description: e.target.value };
                              updateCategoryData((p) => ({
                                ...p,
                                customModules: {
                                  ...(p.customModules || {}),
                                  [mod.id]: { ...customBucket, entries: next }
                                }
                              }));
                            }}
                            placeholder="Description"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
                          />
                        </div>
                      ))}
                    </div>
                  );
                }
                return null;
              })}
            </div>
          )}

          {/* 5. SERVICES & PRODUCTS */}
          {activeSection === "services" && (
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">Services &amp; Offerings</h4>
                  <p className="text-xs text-slate-500">Add, edit, price, or remove service cards displayed on your site.</p>
                </div>
                <button
                  type="button"
                  disabled={isSectionLocked("services")}
                  onClick={() =>
                    mutateDraft((p) => ({
                      ...p,
                      services: [
                        ...p.services,
                        { title: "", description: "", price: "Request a Quote" }
                      ]
                    }))
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Service
                </button>
              </div>
              <div className="space-y-3">
                {draft.services.map((srv, idx) => (
                  <div key={idx} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        disabled={isSectionLocked("services")}
                        value={srv.title}
                        onChange={(e) => {
                          const next = [...draft.services];
                          next[idx] = { ...next[idx], title: e.target.value };
                          mutateDraft((p) => ({ ...p, services: next }));
                        }}
                        placeholder="Service Title"
                        className="sm:col-span-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-semibold"
                      />
                      <input
                        disabled={isSectionLocked("services")}
                        value={srv.price || ""}
                        onChange={(e) => {
                          const next = [...draft.services];
                          next[idx] = { ...next[idx], price: e.target.value };
                          mutateDraft((p) => ({ ...p, services: next }));
                        }}
                        placeholder="Price (e.g. E450 or Request a Quote)"
                        className="sm:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-mono"
                      />
                      <button
                        type="button"
                        disabled={isSectionLocked("services")}
                        onClick={() =>
                          mutateDraft((p) => ({
                            ...p,
                            services: p.services.filter((_, i) => i !== idx)
                          }))
                        }
                        className="sm:col-span-1 text-slate-400 hover:text-rose-600 flex justify-center items-center cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      disabled={isSectionLocked("services")}
                      value={srv.description}
                      onChange={(e) => {
                        const next = [...draft.services];
                        next[idx] = { ...next[idx], description: e.target.value };
                        mutateDraft((p) => ({ ...p, services: next }));
                      }}
                      placeholder="Describe deliverables and inclusions"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. MEDIA LIBRARY */}
          {activeSection === "media" && (
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Images &amp; Media Library</h4>
                <p className="text-xs text-slate-500">
                  Upload verified images, preview assets, replace Hero/About banners, or manage your Gallery.
                </p>
              </div>
              <ClientCmsMediaLibrary
                mediaLibrary={cms.mediaLibrary || []}
                disabled={isSectionLocked("media")}
                onUploadMedia={handleUploadMediaAsset}
                onDeleteMedia={handleDeleteMediaAsset}
                onSelectForTarget={(asset: CmsMediaAsset, target) => {
                  if (target === "hero") {
                    mutateDraft((p) => ({ ...p, hero: { ...p.hero, imageUrl: asset.url } }));
                    setStatusNotice({ type: "info", text: `Updated Draft Hero image to "${asset.alt || asset.fileName}". Save & preview to confirm.` });
                  } else if (target === "about") {
                    mutateDraft((p) => ({ ...p, about: { ...p.about, imageUrl: asset.url } }));
                    setStatusNotice({ type: "info", text: `Updated Draft About image to "${asset.alt || asset.fileName}". Save & preview to confirm.` });
                  } else {
                    mutateDraft((p) => ({
                      ...p,
                      gallery: [...p.gallery, { url: asset.url, alt: asset.alt || asset.fileName }]
                    }));
                    setStatusNotice({ type: "info", text: `Added "${asset.alt || asset.fileName}" to Draft Gallery.` });
                  }
                }}
              />
            </div>
          )}

          {/* 7. CONTACT DETAILS */}
          {activeSection === "contact" && (
            <div className="space-y-4 text-xs">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Contact Information &amp; WhatsApp Settings</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Phone / WhatsApp Number</label>
                  <input
                    disabled={isSectionLocked("contact")}
                    value={draft.phone}
                    onChange={(e) => mutateDraft((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Public Enquiry Email</label>
                  <input
                    type="email"
                    disabled={isSectionLocked("contact")}
                    value={draft.contactPage.email}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        contactPage: { ...p.contactPage, email: e.target.value }
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Physical Address</label>
                <input
                  disabled={isSectionLocked("contact")}
                  value={draft.address}
                  onChange={(e) => mutateDraft((p) => ({ ...p, address: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">WhatsApp Default Greeting</label>
                <input
                  disabled={isSectionLocked("contact")}
                  value={draft.whatsappMessage}
                  onChange={(e) => mutateDraft((p) => ({ ...p, whatsappMessage: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
            </div>
          )}

          {/* 8. SEO SETTINGS */}
          {activeSection === "seo" && (
            <div className="space-y-4 text-xs">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Search Engine &amp; Social Share Settings</h4>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">SEO Page Title</label>
                <input
                  disabled={isSectionLocked("seo")}
                  value={draft.seo.title || ""}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, seo: { ...p.seo, title: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Meta Description</label>
                <textarea
                  rows={2}
                  disabled={isSectionLocked("seo")}
                  value={draft.seo.description || ""}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, seo: { ...p.seo, description: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">Search Keywords (comma-separated)</label>
                <input
                  disabled={isSectionLocked("seo")}
                  value={draft.seo.keywords || ""}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, seo: { ...p.seo, keywords: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                />
              </div>

              {/* Search Snippet Preview Card */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Google Search Preview</span>
                <p className="text-sm font-semibold text-blue-700 dark:text-blue-400">
                  {draft.seo.title || draft.businessName}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {draft.seo.description || `${draft.businessName} — Official website.`}
                </p>
              </div>
            </div>
          )}

          {/* 9. WEBSITE PREVIEW (DRAFT VS LIVE) */}
          {activeSection === "preview" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("draft")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      previewMode === "draft"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs"
                        : "text-slate-500"
                    }`}
                  >
                    Saved Draft Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("live")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      previewMode === "live"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs"
                        : "text-slate-500"
                    }`}
                  >
                    Current Live Site (v{cms.publishedVersion || 1})
                  </button>
                </div>

                <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                  <button
                    type="button"
                    onClick={() => setPreviewViewport("desktop")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      previewViewport === "desktop" ? "bg-white dark:bg-slate-900 shadow-2xs" : "text-slate-500"
                    }`}
                  >
                    <Monitor className="h-3.5 w-3.5" /> Desktop
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewViewport("mobile")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      previewViewport === "mobile" ? "bg-white dark:bg-slate-900 shadow-2xs" : "text-slate-500"
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" /> Mobile
                  </button>
                </div>
              </div>

              <div
                className={`border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden bg-white mx-auto transition-all ${
                  previewViewport === "mobile" ? "max-w-[390px]" : "w-full"
                } h-[520px] flex flex-col`}
              >
                <WebsiteView site={previewTargetSite} forcedViewport={previewViewport} />
              </div>
            </div>
          )}

          {/* 10. PUBLISHING CONTROLS */}
          {activeSection === "publishing" && (
            <div className="space-y-5 text-xs">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Safe Publishing Workflow</h4>
                <p className="text-xs text-slate-500">
                  Draft edits never alter your live website automatically. Review your draft preview and explicitly confirm before going live.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {["1. Edit", "2. Save Draft", "3. Preview", "4. Confirm", "5. Publish"].map((step, i) => (
                  <div
                    key={step}
                    className={`p-2.5 rounded-xl border text-center font-semibold ${
                      i <= 1 || (i === 3 && publishConfirmed)
                        ? "border-blue-200 bg-blue-50/50 dark:border-blue-900 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300"
                        : "border-slate-200 dark:border-slate-800 text-slate-500"
                    }`}
                  >
                    {step}
                  </div>
                ))}
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Release Summary Note (Optional — recorded in Version History)
                  </label>
                  <input
                    value={publishNote}
                    onChange={(e) => setPublishNote(e.target.value)}
                    placeholder="e.g. Updated seasonal menu prices and contact phone"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer select-none p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                  <input
                    type="checkbox"
                    checked={publishConfirmed}
                    disabled={isSuspended}
                    onChange={(e) => setPublishConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-blue-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    <strong>Publish Confirmation:</strong> I have reviewed the Saved Draft preview and confirm updating the live website from Version{" "}
                    <span className="font-mono font-bold">v{cms.publishedVersion || 1}</span> to{" "}
                    <span className="font-mono font-bold">v{(cms.publishedVersion || 1) + 1}</span>.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveSection("preview")}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer"
                  >
                    Review Draft Preview First
                  </button>
                  <button
                    type="button"
                    disabled={isSuspended || !publishConfirmed || savingState === "publishing"}
                    onClick={handlePublishLive}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                  >
                    <Check className="h-4 w-4" />
                    {savingState === "publishing" ? "Publishing Live..." : "Confirm & Publish Live"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 11. CHANGE HISTORY & VERSION RECOVERY */}
          {activeSection === "versions" && (
            <div className="space-y-5 text-xs">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Version History &amp; Activity Audit</h4>
                <p className="text-xs text-slate-500">
                  Every publish preserves an immutable snapshot. Restoring loads an older version safely into Draft for review.
                </p>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider text-[11px]">
                  Saved Version Snapshots ({workingSite.versionHistory?.length || 1})
                </h5>
                {(!workingSite.versionHistory || workingSite.versionHistory.length === 0) ? (
                  <p className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-slate-500 text-center">
                    Version 1 baseline active. Published updates create restorable snapshots here.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {[...workingSite.versionHistory]
                      .sort((a, b) => (b.version || 0) - (a.version || 0))
                      .map((ver) => {
                        const isLive = ver.version === (cms.publishedVersion || workingSite.currentVersion || 1);
                        return (
                          <div key={ver.version} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-bold text-slate-900 dark:text-white">v{ver.version}</span>
                                <span className="text-slate-500">{ver.createdAt ? new Date(ver.createdAt).toLocaleString() : ""}</span>
                                {isLive && (
                                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Live</span>
                                )}
                              </div>
                              <p className="text-slate-700 dark:text-slate-300 mt-0.5">{ver.changeSummary}</p>
                            </div>
                            {!isLive && (
                              <button
                                type="button"
                                disabled={isSuspended || savingState !== "idle"}
                                onClick={() => handleRestoreVersionToDraft(ver.version)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold cursor-pointer shrink-0"
                              >
                                <RotateCcw className="h-3.5 w-3.5" /> Restore to Draft
                              </button>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider text-[11px]">
                  Recent CMS Activity Log
                </h5>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {cms.activityLog.slice(0, 15).map((entry) => (
                    <div key={entry.id} className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{entry.action}</span>
                        <span className="text-slate-500 ml-2">{entry.summary}</span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 12. ACCOUNT, SAFEGUARDS & ACCESS SETTINGS (No Hosting/Registrar Secrets Exposed) */}
          {activeSection === "account" && (
            <div className="space-y-4 text-xs">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Account Access &amp; Website Safeguards</h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <h5 className="font-bold text-slate-800 dark:text-slate-200">Authorised Website Account</h5>
                  <p className="text-slate-600 dark:text-slate-300">
                    Primary Owner Email:{" "}
                    <span className="font-mono font-semibold">
                      {workingSite.clientPortalConfig?.ownerEmail || workingSite.clientEmail || "Managed via SiteScout Account"}
                    </span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    Additional Authorised Editors:{" "}
                    <span className="font-mono">
                      {(workingSite.clientPortalConfig?.allowedEditorEmails || []).join(", ") || "None assigned"}
                    </span>
                  </p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                    Ownership Separation Active — access is strictly scoped to your assigned website only.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <h5 className="font-bold text-slate-800 dark:text-slate-200">Design &amp; Hosting Protection</h5>
                  <ul className="space-y-1.5 text-slate-600 dark:text-slate-300">
                    <li>• Layout architecture, source code, and typography stay protected automatically.</li>
                    <li>• Domain registrar, DNS routing, SSL, and server infrastructure remain safely managed by SiteScout AI support.</li>
                    <li>• Need a layout change or additional module? Contact support anytime.</li>
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
