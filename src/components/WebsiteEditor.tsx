import { useState, useEffect, useRef } from "react";
import { GeneratedSite, ServiceItem, FAQItem, ImageMetadata, SaveState, PersistenceSaveResult } from "../types";
import { getCategoryHeroImage, resolveHeroImageUrl, INLINE_SVG_IMAGE_FALLBACK } from "../lib/heroImages";
import { normalizeWebsiteSchema } from "../lib/websiteSchema";
import { getUnconfirmedSiteDraft, clearUnconfirmedSiteDraft, saveUnconfirmedSiteDraft, UnconfirmedSiteDraft } from "../lib/sitePersistence";
import { getActiveSessionUid } from "../lib/persistenceSync";
import WebsiteView from "./WebsiteView";
import PublishingModal from "./PublishingModal";
import ImagePickerModal from "./ImagePickerModal";
import BusinessTruthProfileCard from "./BusinessTruthProfileCard";
import { 
  Laptop, Smartphone, Eye, EyeOff, Settings2, Sparkles, Check, 
  Trash2, Plus, ArrowLeft, ArrowRight, Save, Globe, X,
  MapPin, Phone, MessageSquare, ChevronDown, ChevronUp, CheckCircle, Info,
  Undo2, Redo2, ArrowUp, ArrowDown, Image as ImageIcon, Scissors, ShieldCheck, 
  HelpCircle, Briefcase, Home, Camera, Utensils, Wrench, HeartPulse, Scale, Star, Heart,
  AlertTriangle, RefreshCw, Loader2
} from "lucide-react";

interface WebsiteEditorProps {
  site: GeneratedSite;
  onBack: () => void;
  onSave: (updatedSite: GeneratedSite) => Promise<PersistenceSaveResult<GeneratedSite> | void> | void;
  onPublish: (updatedSite: GeneratedSite) => void;
  saveState?: SaveState;
  lastSavedAt?: string;
  saveError?: string | null;
}

const sectionLabels: Record<string, string> = {
  hero: "Hero Banner",
  features: "Why Choose Us (Bento Features)",
  services: "Our Specialized Packages",
  about: "About & Core Mission",
  testimonials: "Client Testimonials & Reviews",
  faqs: "Frequently Asked Questions",
  gallery: "Visual Asset Gallery",
  blog: "Latest News & Blog",
  contact: "Interactive Contact Page"
};

export default function WebsiteEditor({
  site: initialSite,
  onBack,
  onSave,
  onPublish,
  saveState: parentSaveState,
  lastSavedAt: parentLastSavedAt,
  saveError: parentSaveError
}: WebsiteEditorProps) {
  // Initialize state with canonical schema parameters
  const [site, setSite] = useState<GeneratedSite>(() => {
    return normalizeWebsiteSchema(initialSite);
  });

  const [viewport, setViewport] = useState<"desktop" | "mobile" | "seo">("desktop");
  const [activeSection, setActiveSection] = useState<string>("content");
  const [activePage, setActivePage] = useState<"home" | "about" | "services" | "gallery" | "blog" | "contact" | "privacy" | "terms" | "404">("home");
  const [saveStatus, setSaveStatus] = useState<string>("");
  const [localSaveState, setLocalSaveState] = useState<SaveState>(
    parentSaveState || initialSite.saveState || "SAVED"
  );
  const [localSaveError, setLocalSaveError] = useState<string | null>(parentSaveError || null);
  const [localLastSavedAt, setLocalLastSavedAt] = useState<string | undefined>(
    parentLastSavedAt || initialSite.lastSavedAt
  );
  const [pendingRecoveryDraft, setPendingRecoveryDraft] = useState<UnconfirmedSiteDraft | null>(() => {
    const uid = getActiveSessionUid();
    if (!uid || !initialSite?.id) return null;
    const draft = getUnconfirmedSiteDraft(initialSite.id, uid);
    if (draft && draft.site && JSON.stringify(draft.site) !== JSON.stringify(initialSite)) {
      return draft;
    }
    return null;
  });
  const isSavingRef = useRef<boolean>(false);
  const [showPublishModal, setShowPublishModal] = useState<boolean>(false);
  const [showTruthModal, setShowTruthModal] = useState<boolean>(false);
  const [imagePicker, setImagePicker] = useState<{
    isOpen: boolean;
    target: "hero" | "about" | "services" | "gallery";
    serviceIndex?: number;
    galleryIndex?: number;
    currentUrl?: string;
    serviceName?: string;
  }>({ isOpen: false, target: "hero" });

  const handleApplyPickedImage = (img: ImageMetadata) => {
    const updated = { ...site };
    const currentAttributions = [...(updated.imageAttributions || [])];

    if (imagePicker.target === "hero") {
      updated.hero = {
        ...updated.hero,
        imageUrl: img.fullUrl,
        photographer: img.photographer,
        photographerUrl: img.photographerUrl,
        license: img.license,
        imageMetadata: img
      };
    } else if (imagePicker.target === "about") {
      updated.about = {
        ...updated.about,
        imageUrl: img.fullUrl,
        imageMetadata: img
      };
    } else if (imagePicker.target === "services" && typeof imagePicker.serviceIndex === "number") {
      const srvs = [...(updated.services || [])];
      srvs[imagePicker.serviceIndex] = {
        ...srvs[imagePicker.serviceIndex],
        imageUrl: img.fullUrl,
        imageMetadata: img
      };
      updated.services = srvs;
    } else if (imagePicker.target === "gallery" && typeof imagePicker.galleryIndex === "number") {
      const g = [...(updated.gallery || [])];
      g[imagePicker.galleryIndex] = {
        url: img.fullUrl,
        alt: img.alt || `${site.category} project`,
        photographer: img.photographer,
        photographerUrl: img.photographerUrl,
        license: img.license,
        relevanceScore: img.relevanceScore,
        imageMetadata: img
      };
      updated.gallery = g;
    }

    // Add or update in attributions list
    const filteredAttr = currentAttributions.filter(a => a.id !== img.id && a.fullUrl !== img.fullUrl);
    updated.imageAttributions = [img, ...filteredAttr];

    handleSiteUpdate(updated, false);
  };

  // Undo / Redo stacks
  const [history, setHistory] = useState<GeneratedSite[]>([
    JSON.parse(JSON.stringify({
      ...initialSite,
      sectionsOrder: initialSite.sectionsOrder || ["hero", "features", "services", "about", "testimonials", "faqs", "gallery", "blog", "contact"],
      logoType: initialSite.logoType || "text",
      logoIcon: initialSite.logoIcon || "Sparkles"
    }))
  ]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);

  const MAX_HISTORY_DEPTH = 30;

  // Helper to append a state checkpoint with bounded memory footprint
  const commitHistory = (newSite: GeneratedSite) => {
    const cleanedHistory = history.slice(0, historyIndex + 1);
    const lastState = cleanedHistory[cleanedHistory.length - 1];
    
    // Check if anything has actually changed
    if (JSON.stringify(lastState) !== JSON.stringify(newSite)) {
      let nextHistory = [...cleanedHistory, JSON.parse(JSON.stringify(newSite))];
      if (nextHistory.length > MAX_HISTORY_DEPTH) {
        nextHistory = nextHistory.slice(nextHistory.length - MAX_HISTORY_DEPTH);
      }
      setHistory(nextHistory);
      setHistoryIndex(nextHistory.length - 1);
    }
  };

  const handleUndo = () => {
    if (historyIndex > 0) {
      const prevIndex = historyIndex - 1;
      setHistoryIndex(prevIndex);
      setSite(JSON.parse(JSON.stringify(history[prevIndex])));
    }
  };

  const handleRedo = () => {
    if (historyIndex < history.length - 1) {
      const nextIndex = historyIndex + 1;
      setHistoryIndex(nextIndex);
      setSite(JSON.parse(JSON.stringify(history[nextIndex])));
    }
  };

  // Sync parent save state when external persistence finishes
  useEffect(() => {
    if (parentSaveState && localSaveState !== "UNSAVED" && localSaveState !== "SAVING") {
      setLocalSaveState(parentSaveState);
    }
  }, [parentSaveState]);

  useEffect(() => {
    if (parentLastSavedAt) setLocalLastSavedAt(parentLastSavedAt);
  }, [parentLastSavedAt]);

  useEffect(() => {
    if (parentSaveError !== undefined) setLocalSaveError(parentSaveError);
  }, [parentSaveError]);

  // Site state updater (marks draft UNSAVED and preserves unconfirmed local recovery checkpoint)
  const handleSiteUpdate = (updatedSite: GeneratedSite, skipHistory = false) => {
    setSite(updatedSite);
    setLocalSaveState("UNSAVED");
    setLocalSaveError(null);
    const uid = getActiveSessionUid();
    if (uid && updatedSite.id) {
      saveUnconfirmedSiteDraft(updatedSite, uid, {
        baseVersion: initialSite.version,
        baseUpdatedAt: initialSite.updatedAt
      });
    }
    if (!skipHistory) {
      commitHistory(updatedSite);
    }
  };

  // Keyboard shortcut listener for Undo (Ctrl+Z) / Redo (Ctrl+Y)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        handleUndo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [historyIndex, history]);

  // Handle generic text/style update
  const updateField = (section: string, field: string, value: any, skipHistory = true) => {
    let updatedSite: GeneratedSite;
    if (section === "root") {
      updatedSite = { ...site, [field]: value };
    } else {
      updatedSite = {
        ...site,
        [section]: {
          ...(site as any)[section],
          [field]: value
        }
      };
    }
    handleSiteUpdate(updatedSite, skipHistory);
  };

  // Layout modifiers
  const sectionsOrder = site.sectionsOrder || ["hero", "features", "services", "about", "testimonials", "faqs", "gallery", "blog", "contact"];

  const moveSection = (index: number, direction: "up" | "down") => {
    const newOrder = [...sectionsOrder];
    const target = direction === "up" ? index - 1 : index + 1;
    if (target >= 0 && target < newOrder.length) {
      const temp = newOrder[index];
      newOrder[index] = newOrder[target];
      newOrder[target] = temp;
      handleSiteUpdate({ ...site, sectionsOrder: newOrder }, false);
    }
  };

  const removeSection = (index: number) => {
    const newOrder = sectionsOrder.filter((_, i) => i !== index);
    handleSiteUpdate({ ...site, sectionsOrder: newOrder }, false);
  };

  const addSection = (sectionId: string) => {
    if (!sectionsOrder.includes(sectionId)) {
      const newOrder = [...sectionsOrder, sectionId];
      handleSiteUpdate({ ...site, sectionsOrder: newOrder }, false);
    }
  };

  // Services dynamic editor helpers
  const handleServiceChange = (index: number, field: string, value: any, skipHistory = true) => {
    const updatedServices = [...site.services];
    updatedServices[index] = { ...updatedServices[index], [field]: value };
    handleSiteUpdate({ ...site, services: updatedServices }, skipHistory);
  };

  const addService = () => {
    const updatedServices = [
      ...site.services,
      { title: "New Custom Service Offered", description: "Premium service details customized for client requirements.", price: "Request a Quote" }
    ];
    handleSiteUpdate({ ...site, services: updatedServices }, false);
  };

  const removeService = (index: number) => {
    const updatedServices = site.services.filter((_, i) => i !== index);
    handleSiteUpdate({ ...site, services: updatedServices }, false);
  };

  // FAQ dynamic editor helpers
  const handleFaqChange = (index: number, field: string, value: any, skipHistory = true) => {
    const updatedFaqs = [...site.faqs];
    updatedFaqs[index] = { ...updatedFaqs[index], [field]: value };
    handleSiteUpdate({ ...site, faqs: updatedFaqs }, skipHistory);
  };

  const addFaq = () => {
    const updatedFaqs = [
      ...site.faqs,
      { question: "Frequently Asked Question Here?", answer: "Provide helpful response information for customers." }
    ];
    handleSiteUpdate({ ...site, faqs: updatedFaqs }, false);
  };

  const removeFaq = (index: number) => {
    const updatedFaqs = site.faqs.filter((_, i) => i !== index);
    handleSiteUpdate({ ...site, faqs: updatedFaqs }, false);
  };

  // Trigger persistent draft save with explicit cloud confirmation & duplicate-submit protection
  const triggerSave = async () => {
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    setLocalSaveState("SAVING");
    setLocalSaveError(null);
    setSaveStatus("");
    try {
      const res = await Promise.resolve(onSave(site));
      if (res && typeof res === "object" && "saveState" in res) {
        setLocalSaveState(res.saveState);
        if (res.lastSavedAt) setLocalLastSavedAt(res.lastSavedAt);
        if (res.error) setLocalSaveError(res.error);
        if (res.data && res.persistedToFirestore) {
          setSite(normalizeWebsiteSchema(res.data));
        }
        if (res.saveState === "SAVED") {
          setSaveStatus("Saved to Cloud & Local");
          setPendingRecoveryDraft(null);
        } else if (res.saveState === "SYNC_PENDING") {
          setSaveStatus("Saved locally — pending cloud sync");
        } else {
          setSaveStatus("");
        }
      } else {
        setLocalSaveState("SAVED");
        setLocalLastSavedAt(new Date().toISOString());
        setSaveStatus("Draft save requested");
      }
      setTimeout(() => setSaveStatus(""), 3500);
    } catch (err: any) {
      setLocalSaveState("SAVE_FAILED");
      setLocalSaveError(err?.message || "Failed to save draft. Your local edits are preserved.");
    } finally {
      isSavingRef.current = false;
    }
  };

  // Run Content Integrity & Compliance Audit
  const handleRunIntegrityCheck = async () => {
    const normalized = normalizeWebsiteSchema(site, null, false);
    setSite(normalized);
    commitHistory(normalized);
    await Promise.resolve(onSave(normalized));
    const report = normalized.contentIntegrity;
    if (report && (report.unverifiedPricesSanitizedCount > 0 || report.liabilityClaimsSanitizedCount > 0)) {
      setSaveStatus(`Sanitized ${report.unverifiedPricesSanitizedCount} unverified price(s) & ${report.liabilityClaimsSanitizedCount} liability claim(s)!`);
    } else {
      setSaveStatus("Content Integrity & Compliance 100% Verified!");
    }
    setTimeout(() => setSaveStatus(""), 4000);
  };

  // Trigger publish preview
  const triggerPublish = () => {
    onPublish(site);
  };

  // Resolves styling categories to actual CSS families
  const getFontFamilyClass = (style: string) => {
    switch (style) {
      case "serif": return "font-serif";
      case "display": return "font-sans tracking-tight font-black";
      case "modern": return "font-sans uppercase tracking-wider font-semibold";
      default: return "font-sans";
    }
  };

  // Renders beautiful icons mapped from selection ID
  const renderHeaderLogo = () => {
    const logoType = site.logoType || "text";
    if (logoType === "icon") {
      const iconId = site.logoIcon || "Sparkles";
      const logoIcons: Record<string, any> = {
        Sparkles, Wrench, Utensils, HeartPulse, Scale, Briefcase, Home, Camera, Scissors, ShieldCheck
      };
      const SelectedIcon = logoIcons[iconId] || Sparkles;
      return (
        <div className={`text-sm font-bold flex items-center gap-2 ${getFontFamilyClass(site.fontStyle)} cursor-pointer`} style={{ color: site.primaryColor }} onClick={() => setActivePage('home')}>
          <SelectedIcon className="h-5 w-5" style={{ color: site.primaryColor }} />
          <span>{site.businessName}</span>
        </div>
      );
    } else if (logoType === "image" && site.logoUrl) {
      return (
        <div className="flex items-center gap-2 cursor-pointer" onClick={() => setActivePage('home')}>
          <img src={site.logoUrl} alt={site.businessName} className="h-8 w-auto object-contain max-w-[150px]" referrerPolicy="no-referrer" />
        </div>
      );
    } else {
      return (
        <div className={`text-sm font-bold ${getFontFamilyClass(site.fontStyle)} cursor-pointer`} style={{ color: site.primaryColor }} onClick={() => setActivePage('home')}>
          {site.businessName}
        </div>
      );
    }
  };

  // Modular JSX compiler for website homepage blocks
  const renderSection = (sectionId: string) => {
    switch (sectionId) {
      case "hero":
        const heroImgUrl = resolveHeroImageUrl(site);
        return (
          <section key="hero" className="relative px-5 py-20 text-center overflow-hidden flex items-center justify-center min-h-[380px]">
            <div className="absolute inset-0 z-0 select-none">
              <img src={heroImgUrl} alt="Hero banner illustration" className="w-full h-full object-cover object-center" referrerPolicy="no-referrer" />
              <div
                className="absolute inset-0"
                style={{
                  background: "linear-gradient(180deg, rgba(15, 23, 42, 0.72) 0%, rgba(15, 23, 42, 0.84) 50%, rgba(15, 23, 42, 0.94) 100%)",
                }}
              />
              <div className="absolute inset-0 opacity-20 mix-blend-color" style={{ backgroundColor: site.primaryColor }} />
            </div>
            <div className="relative z-10 max-w-xl mx-auto space-y-4 px-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/20 text-white text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: site.accentColor || "#38bdf8" }} />
                <span>{site.category || site.businessName}</span>
              </div>
              <h1 className={`text-2xl sm:text-3xl font-extrabold leading-tight text-white ${getFontFamilyClass(site.fontStyle)} drop-shadow-md`}>
                {site.hero.title}
              </h1>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed font-sans max-w-lg mx-auto">
                {site.hero.subtitle}
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold text-white shadow-md cursor-pointer" style={{ backgroundColor: site.accentColor }}>
                  {site.hero.ctaPrimary}
                </button>
                <button className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold border border-white/30 bg-white/15 text-white cursor-pointer">
                  {site.hero.ctaSecondary}
                </button>
              </div>
            </div>
          </section>
        );
      case "features":
        return (
          <section key="features" className="p-6 max-w-2xl mx-auto">
            <h3 className={`text-center text-sm font-bold text-slate-400 uppercase tracking-wider mb-5 ${getFontFamilyClass(site.fontStyle)}`}>
              Why Choose Us
            </h3>
            <div className="grid gap-4 sm:grid-cols-3">
              {site.features?.map((feat, i) => (
                <div key={i} className="bg-white rounded-xl border border-slate-100 p-4 shadow-sm text-center space-y-2 dark:bg-slate-950 dark:border-slate-800">
                  <span className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300">
                    <Check className="h-4.5 w-4.5" />
                  </span>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white font-sans">{feat.title}</h4>
                  <p className="text-[10px] text-slate-500 leading-relaxed font-sans">{feat.description}</p>
                </div>
              ))}
            </div>
          </section>
        );
      case "services":
        return (
          <section key="services" className="p-6 bg-slate-50/50 max-w-2xl mx-auto border-t border-b border-slate-100/50">
            <h3 className={`text-center text-base font-bold text-slate-800 mb-5 ${getFontFamilyClass(site.fontStyle)}`} style={{ color: site.primaryColor }}>
              Our Specialized Packages
            </h3>
            <div className="space-y-4">
              {site.services?.map((srv, i) => (
                <div key={i} className="bg-white rounded-xl border border-slate-100 p-4 shadow-sm flex items-center justify-between dark:bg-slate-950 dark:border-slate-800">
                  <div className="text-left space-y-1 pr-4">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white font-sans">{srv.title}</h4>
                    <p className="text-[10px] text-slate-500 leading-relaxed font-sans">{srv.description}</p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-blue-50 px-3 py-1 text-xs font-extrabold text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                    {srv.price}
                  </span>
                </div>
              ))}
            </div>
          </section>
        );
      case "about":
        return (
          <section key="about" className="p-6 max-w-2xl mx-auto text-center space-y-4">
            <h3 className={`text-base font-bold text-slate-800 ${getFontFamilyClass(site.fontStyle)}`} style={{ color: site.primaryColor }}>
              {site.about.title}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed max-w-lg mx-auto font-sans">
              {site.about.history}
            </p>
            <blockquote className="border-l-4 border-slate-200 pl-4 py-1 italic text-xs text-slate-500 text-left max-w-md mx-auto font-sans" style={{ borderLeftColor: site.accentColor }}>
              "{site.about.mission}"
            </blockquote>
          </section>
        );
      case "gallery":
        return site.gallery && (
          <section key="gallery" className="p-6 max-w-2xl mx-auto">
            <h3 className={`text-center text-base font-bold text-slate-800 mb-5 ${getFontFamilyClass(site.fontStyle)}`} style={{ color: site.primaryColor }}>
              Gallery
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {site.gallery.map((img, i) => (
                <div key={i} className="group relative aspect-square overflow-hidden rounded-xl border border-slate-200 shadow-xs">
                  <img src={img.url} alt={img.alt} className="object-cover w-full h-full group-hover:scale-105 transition-transform duration-300" referrerPolicy="no-referrer" />
                  {img.alt && (
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/40 to-transparent p-2.5 pt-6 text-white text-[11px] font-semibold leading-tight drop-shadow-xs">
                      {img.alt}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      case "testimonials":
        return (site.testimonials && site.testimonials.length > 0) ? (
          <section key="testimonials" className="p-6 max-w-2xl mx-auto">
            <h3 className={`text-center text-sm font-bold text-slate-800 mb-5 ${getFontFamilyClass(site.fontStyle)}`} style={{ color: site.primaryColor }}>
              What Our Clients Say
            </h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {site.testimonials.map((test, i) => (
                <div key={i} className="bg-white rounded-xl border border-slate-100 p-4 shadow-sm text-left dark:bg-slate-950 dark:border-slate-800">
                  {test.rating > 0 && (
                    <div className="flex items-center gap-1 mb-2">
                      {Array.from({ length: 5 }).map((_, j) => (
                        <svg key={j} className={`w-3 h-3 ${j < test.rating ? 'text-amber-400' : 'text-slate-200'}`} fill="currentColor" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"></path></svg>
                      ))}
                    </div>
                  )}
                  <p className="text-[10px] text-slate-600 italic mb-2 leading-relaxed font-sans">"{test.review}"</p>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200 font-sans">- {test.name}</p>
                </div>
              ))}
            </div>
          </section>
        ) : null;
      case "faqs":
        return (
          <section key="faqs" className="p-6 bg-slate-50 max-w-2xl mx-auto rounded-t-2xl">
            <h3 className={`text-center text-sm font-bold text-slate-800 mb-5 ${getFontFamilyClass(site.fontStyle)}`} style={{ color: site.primaryColor }}>
              Frequently Asked Questions
            </h3>
            <div className="space-y-3">
              {site.faqs?.map((faq, i) => (
                <div key={i} className="bg-white rounded-xl p-3.5 shadow-xs text-left dark:bg-slate-950">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-white flex items-center justify-between font-sans">
                    <span>{faq.question}</span>
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  </h4>
                  <p className="text-[10px] text-slate-500 leading-relaxed mt-1.5 pt-1.5 border-t border-slate-50 font-sans">
                    {faq.answer}
                  </p>
                </div>
              ))}
            </div>
          </section>
        );
      case "blog":
        return site.blog && (
          <section key="blog" className="p-6 max-w-2xl mx-auto">
            <h3 className={`text-center text-base font-bold text-slate-800 mb-5 ${getFontFamilyClass(site.fontStyle)}`} style={{ color: site.primaryColor }}>
              Latest News & Articles
            </h3>
            <div className="space-y-4">
              {site.blog.map((post, i) => (
                <div key={i} className="bg-white rounded-xl border border-slate-100 p-5 shadow-sm text-left dark:bg-slate-950 dark:border-slate-800">
                  <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider mb-2 block">{post.category}</span>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-2 font-sans">{post.title}</h4>
                  <p className="text-xs text-slate-500 leading-relaxed font-sans">{post.summary}</p>
                  <button className="mt-3 text-[10px] font-bold text-slate-800 dark:text-slate-200 hover:underline">Read More &rarr;</button>
                </div>
              ))}
            </div>
          </section>
        );
      case "contact":
        return site.contactPage && (
          <section key="contact" className="p-6 max-w-2xl mx-auto">
            <h3 className={`text-center text-base font-bold text-slate-800 mb-2 ${getFontFamilyClass(site.fontStyle)}`} style={{ color: site.primaryColor }}>
              {site.contactPage.title}
            </h3>
            <p className="text-xs text-slate-600 text-center mb-6 font-sans">{site.contactPage.description}</p>
            <div className="bg-white rounded-xl border border-slate-100 p-6 shadow-sm dark:bg-slate-950 dark:border-slate-800 text-center">
               <div className="flex flex-col items-center justify-center space-y-4">
                  <p className="text-sm text-slate-600 dark:text-slate-400">Reach out directly via email or phone to discuss your needs.</p>
                  
                  <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                    {site.contactPage?.email && site.contactPage.email.trim().toLowerCase() !== "unlisted" && (
                      <a href={`mailto:${site.contactPage.email}`} className="flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-xs font-bold text-white shadow-md cursor-pointer transition-transform hover:scale-105" style={{ backgroundColor: site.accentColor }}>
                        <MessageSquare className="h-4 w-4" />
                        Email Us
                      </a>
                    )}
                    {site.phone && site.phone.trim().toLowerCase() !== "unlisted" && (
                      <a href={`tel:${site.phone}`} className="flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-xs font-bold shadow-sm border border-slate-200 bg-white text-slate-800 cursor-pointer transition-transform hover:scale-105 dark:bg-slate-900 dark:border-slate-700 dark:text-white">
                        <Phone className="h-4 w-4" />
                        Call {site.phone}
                      </a>
                    )}
                  </div>
               </div>
            </div>
            <div className="mt-6 flex flex-col items-center gap-2 text-xs text-slate-600">
              <div className="flex items-center gap-2 font-sans"><Phone className="h-4 w-4" /> {site.phone && site.phone.trim().toLowerCase() !== "unlisted" ? site.phone : "Phone: Unlisted"}</div>
              <div className="flex items-center gap-2 font-sans"><MapPin className="h-4 w-4" /> {site.address}</div>
              <div className="flex items-center gap-2 font-sans"><MessageSquare className="h-4 w-4" /> {site.contactPage?.email || "Email: Unlisted"}</div>
            </div>
            
            <div className="mt-8 rounded-xl overflow-hidden border border-slate-200 h-48 bg-slate-100 flex items-center justify-center relative">
              <div className="absolute inset-0 opacity-50 bg-[url('https://images.unsplash.com/photo-1524661135-423995f22d0b?auto=format&fit=crop&w=800&q=80')] bg-cover bg-center"></div>
              <div className="relative z-10 bg-white/90 backdrop-blur-sm p-3 rounded-lg shadow-sm border border-slate-200 flex items-center gap-2">
                <MapPin className="h-5 w-5 text-red-500" />
                <span className="text-xs font-bold text-slate-800 font-sans">{site.businessName}</span>
              </div>
            </div>
          </section>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-6rem)] overflow-hidden">
      {/* Top action control bar */}
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950 px-6 shrink-0">
        <div className="flex items-center space-x-3">
          <button
            onClick={onBack}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Back"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          
          <div className="hidden md:flex items-center space-x-1 border-l border-slate-200 dark:border-slate-800 pl-3">
            <button
              onClick={handleUndo}
              disabled={historyIndex === 0}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-950 disabled:opacity-30 disabled:pointer-events-none dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              onClick={handleRedo}
              disabled={historyIndex >= history.length - 1}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-950 disabled:opacity-30 disabled:pointer-events-none dark:hover:bg-slate-800 transition-colors cursor-pointer"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 className="h-4 w-4" />
            </button>
          </div>

          <div>
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Live Preview Builder
              </h2>
              <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded dark:bg-blue-950 dark:text-blue-300 dark:border-blue-900">
                v{site.currentVersion || site.version || 1}
              </span>
              {site.previewApprovalStatus && (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                  site.previewApprovalStatus === "APPROVED" 
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900"
                    : site.previewApprovalStatus === "CHANGES_REQUESTED"
                    ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900"
                    : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
                }`}>
                  {site.previewApprovalStatus.replace(/_/g, " ")}
                </span>
              )}
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">Editing structure for: {site.businessName}</p>
          </div>
        </div>

        {/* Viewport controls */}
        <div className="flex items-center space-x-1.5 rounded-lg bg-slate-200/60 p-1 dark:bg-slate-900">
          <button
            onClick={() => setViewport("desktop")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
              viewport === "desktop" ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white" : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Laptop className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Desktop</span>
          </button>
          <button
            onClick={() => setViewport("mobile")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
              viewport === "mobile" ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white" : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Mobile</span>
          </button>
          <button
            onClick={() => setViewport("seo")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-all cursor-pointer ${
              viewport === "seo" ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white" : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Globe className="h-3.5 w-3.5" /> <span className="hidden sm:inline">SEO Panel</span>
          </button>
        </div>

        {/* Draft Saving Status notification & Recovery actions */}
        <div className="flex items-center space-x-2 sm:space-x-3">
          {localSaveState === "SAVING" ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 bg-blue-50 px-2.5 py-1 rounded-full border border-blue-100 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-900/40">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
            </span>
          ) : localSaveState === "SAVE_FAILED" || localSaveState === "SYNC_FAILED" ? (
            <button
              type="button"
              onClick={triggerSave}
              title={localSaveError || "Save failed — click to retry"}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-full border border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-900/40 cursor-pointer"
            >
              <AlertTriangle className="h-3.5 w-3.5" /> Save Failed — Retry
            </button>
          ) : localSaveState === "SYNC_PENDING" ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/40">
              <RefreshCw className="h-3 w-3" /> Pending Sync
            </span>
          ) : localSaveState === "UNSAVED" ? (
            <span className="hidden md:inline-flex items-center gap-1 text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/40">
              Unsaved edits
            </span>
          ) : (
            <span className="hidden md:inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-100 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/30">
              <CheckCircle className="h-3.5 w-3.5" /> {saveStatus || (localLastSavedAt ? `Saved ${new Date(localLastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : "Saved")}
            </span>
          )}
          <button
            onClick={handleRunIntegrityCheck}
            className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50/80 px-3 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300 transition-all cursor-pointer shadow-2xs"
            title="Run Content Integrity & Compliance Audit"
          >
            <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span className="hidden sm:inline">Audit Integrity</span>
          </button>
          <button
            onClick={() => setShowTruthModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 transition-all cursor-pointer shadow-2xs"
            title="Inspect Business Truth Profile"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="hidden sm:inline">Truth Profile</span>
          </button>
          <button
            onClick={triggerSave}
            disabled={localSaveState === "SAVING"}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 transition-all cursor-pointer disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" /> {localSaveState === "SAVING" ? "Saving..." : "Save Draft"}
          </button>
          <button
            onClick={() => setShowPublishModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-xs shadow-blue-500/10 hover:bg-blue-500 focus:outline-none dark:bg-blue-600 dark:hover:bg-blue-500 transition-all cursor-pointer"
          >
            <Globe className="h-3.5 w-3.5" /> Send Preview
          </button>
        </div>
      </div>

      {/* Explicit Save Error or Unconfirmed Local Draft Recovery Banner */}
      {(localSaveError || pendingRecoveryDraft) && (
        <div className="px-6 py-2.5 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          {localSaveError ? (
            <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{localSaveError} Your current edits remain intact in the editor.</span>
            </div>
          ) : pendingRecoveryDraft ? (
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-semibold">
              <Info className="h-4 w-4 shrink-0" />
              <span>
                Unsaved local draft found from {new Date(pendingRecoveryDraft.savedAt).toLocaleString()}. Restore or discard?
              </span>
            </div>
          ) : null}
          <div className="flex items-center gap-2">
            {pendingRecoveryDraft && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const restored = normalizeWebsiteSchema(pendingRecoveryDraft.site);
                    setSite(restored);
                    commitHistory(restored);
                    setLocalSaveState("UNSAVED");
                    setPendingRecoveryDraft(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                >
                  Restore Draft
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const uid = getActiveSessionUid();
                    if (uid) clearUnconfirmedSiteDraft(site.id, uid);
                    setPendingRecoveryDraft(null);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 font-semibold cursor-pointer"
                >
                  Discard
                </button>
              </>
            )}
            {localSaveError && (
              <button
                type="button"
                onClick={triggerSave}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
              >
                Retry Save
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main content grid split */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Side: Editorial Drawer */}
        <div className={`w-full md:w-[32%] lg:w-[350px] xl:w-[390px] shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/40 flex-col h-full overflow-y-auto ${activeSection === 'preview' ? 'hidden md:flex' : 'flex'}`}>
          {/* Section index select list */}
          <div className="flex border-b border-slate-100 dark:border-slate-800 scrollbar-none overflow-x-auto shrink-0 bg-slate-50/50 dark:bg-slate-950/20">
            {[
              { id: "content", label: "Content" },
              { id: "images", label: "Images" },
              { id: "colors", label: "Colors" },
              { id: "sections", label: "Sections" },
              { id: "seo", label: "SEO" },
              { id: "preview", label: "Preview" }
            ].map((sec) => (
              <button
                key={sec.id}
                onClick={() => setActiveSection(sec.id)}
                className={`flex-1 min-w-[90px] py-3 text-xs font-bold text-center border-b-2 transition-all cursor-pointer ${
                  activeSection === sec.id
                    ? "border-blue-600 text-blue-600 dark:border-blue-500 dark:text-blue-400"
                    : "border-transparent text-slate-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                {sec.label}
              </button>
            ))}
          </div>

          {/* Form edit fields container */}
          <div className="flex-1 p-5 space-y-5">
            {activeSection === "sections" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-blue-50 bg-blue-50/20 p-4 dark:border-blue-900/30 dark:bg-blue-950/10 mb-2">
                  <h4 className="text-xs font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider flex items-center gap-1">
                    <Settings2 className="h-3.5 w-3.5" /> Homepage Layout Manager
                  </h4>
                  <p className="text-[11px] text-blue-600 dark:text-blue-400/80 mt-1 leading-relaxed">
                    Toggle section visibility on the home screen, or drag and drop order using simple up/down controls.
                  </p>
                </div>

                {/* Ordered Active Sections list */}
                <div className="space-y-2">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 block">Active Layout Hierarchy</label>
                  <div className="space-y-2">
                    {sectionsOrder.map((secId, index) => (
                      <div key={secId} className="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/50 shadow-xs">
                        <div className="text-left">
                          <span className="text-[10px] text-blue-600 font-mono font-bold uppercase tracking-wide">#{index + 1}</span>
                          <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 mt-0.5">{sectionLabels[secId] || secId}</h4>
                        </div>
                        
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveSection(index, "up")}
                            className="p-1 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none dark:hover:bg-slate-800 cursor-pointer"
                            title="Move Up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={index === sectionsOrder.length - 1}
                            onClick={() => moveSection(index, "down")}
                            className="p-1 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none dark:hover:bg-slate-800 cursor-pointer"
                            title="Move Down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSection(index)}
                            className="p-1 rounded text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/10 cursor-pointer"
                            title="Hide Section"
                          >
                            <EyeOff className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Inactive Sections list */}
                {Object.keys(sectionLabels).filter(id => !sectionsOrder.includes(id)).length > 0 && (
                  <div className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 block">Available / Hidden Sections</label>
                    <div className="space-y-1.5">
                      {Object.keys(sectionLabels).filter(id => !sectionsOrder.includes(id)).map((secId) => (
                        <div key={secId} className="flex items-center justify-between p-2 px-3 rounded-lg border border-dashed border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/30 text-left">
                          <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{sectionLabels[secId] || secId}</span>
                          <button
                            type="button"
                            onClick={() => addSection(secId)}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-600 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-400 cursor-pointer"
                          >
                            <Plus className="h-3 w-3" /> Add
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeSection === "colors" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-blue-50 bg-blue-50/20 p-4 dark:border-blue-900/30 dark:bg-blue-950/10 mb-2">
                  <h4 className="text-xs font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider flex items-center gap-1">
                    <Settings2 className="h-3.5 w-3.5" /> Brand Aesthetic Styling
                  </h4>
                  <p className="text-[11px] text-blue-600 dark:text-blue-400/80 mt-1 leading-relaxed">
                    Personalize colors, typography systems, and high-fidelity custom logos to make this client deal spectacular.
                  </p>
                </div>

                {/* Brand Logo Builder */}
                <div className="p-3.5 rounded-xl border border-slate-200/80 bg-slate-50/20 space-y-3 dark:border-slate-800">
                  <h4 className="text-xs font-extrabold text-slate-800 dark:text-white uppercase tracking-wider">Business Brand Logo</h4>
                  
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-1">Logo Type</label>
                    <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg dark:bg-slate-900">
                      {["text", "icon", "image"].map((type) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => handleSiteUpdate({ ...site, logoType: type as any }, false)}
                          className={`py-1 text-[10px] font-bold rounded capitalize transition-all cursor-pointer ${
                            (site.logoType || "text") === type 
                              ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white" 
                              : "text-slate-500 hover:text-slate-800"
                          }`}
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  </div>

                  {site.logoType === "icon" && (
                    <div className="space-y-2 animate-fade-in">
                      <label className="text-[10px] font-bold text-slate-500 block">Choose Brand Icon Symbol</label>
                      <div className="grid grid-cols-5 gap-1.5">
                        {[
                          { id: "Sparkles", icon: Sparkles },
                          { id: "Wrench", icon: Wrench },
                          { id: "Utensils", icon: Utensils },
                          { id: "HeartPulse", icon: HeartPulse },
                          { id: "Scale", icon: Scale },
                          { id: "Briefcase", icon: Briefcase },
                          { id: "Home", icon: Home },
                          { id: "Camera", icon: Camera },
                          { id: "Scissors", icon: Scissors },
                          { id: "ShieldCheck", icon: ShieldCheck }
                        ].map((item) => {
                          const Icon = item.icon;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleSiteUpdate({ ...site, logoIcon: item.id }, false)}
                              className={`p-1.5 rounded-lg border flex items-center justify-center transition-all cursor-pointer ${
                                (site.logoIcon || "Sparkles") === item.id
                                  ? "border-blue-600 bg-blue-50 text-blue-600 dark:border-blue-500 dark:bg-blue-950 dark:text-blue-400"
                                  : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800"
                              }`}
                              title={item.id}
                            >
                              <Icon className="h-4 w-4" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {site.logoType === "image" && (
                    <div className="space-y-2 animate-fade-in">
                      <label className="text-[10px] font-bold text-slate-500 block">Custom Logo Image URL</label>
                      <input
                        type="text"
                        value={site.logoUrl || ""}
                        onChange={(e) => updateField("root", "logoUrl", e.target.value, true)}
                        onBlur={() => commitHistory(site)}
                        placeholder="e.g., https://example.com/logo.png"
                        className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none"
                      />
                      {site.logoUrl && (
                        <div className="mt-1 h-12 rounded border border-slate-100 bg-white p-1.5 flex items-center justify-center dark:bg-slate-950 dark:border-slate-800">
                          <img
                            src={site.logoUrl}
                            alt="Logo preview"
                            className="h-full w-auto object-contain"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.src = INLINE_SVG_IMAGE_FALLBACK;
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Primary color selector */}
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Primary Theme Color</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      value={site.primaryColor}
                      onChange={(e) => updateField("root", "primaryColor", e.target.value, false)}
                      className="h-8 w-12 rounded cursor-pointer border border-slate-200 shrink-0"
                    />
                    <input
                      type="text"
                      value={site.primaryColor}
                      onChange={(e) => updateField("root", "primaryColor", e.target.value, true)}
                      onBlur={() => commitHistory(site)}
                      className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    />
                  </div>
                </div>

                {/* Accent Color selector */}
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Action Button Accent Color</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      value={site.accentColor}
                      onChange={(e) => updateField("root", "accentColor", e.target.value, false)}
                      className="h-8 w-12 rounded cursor-pointer border border-slate-200 shrink-0"
                    />
                    <input
                      type="text"
                      value={site.accentColor}
                      onChange={(e) => updateField("root", "accentColor", e.target.value, true)}
                      onBlur={() => commitHistory(site)}
                      className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    />
                  </div>
                </div>

                {/* Font Selector */}
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Typography Font Pairing</label>
                  <select
                    value={site.fontStyle}
                    onChange={(e) => updateField("root", "fontStyle", e.target.value, false)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="sans">Sleek Sans-Serif (Standard General)</option>
                    <option value="serif">Elegant Editorial Serif (Legal, Luxury)</option>
                    <option value="display">Tech Space Display (Trades, Plumbing)</option>
                    <option value="modern">Minimalist Modern (Spa, Salon)</option>
                  </select>
                </div>

                {/* Header business brand overrides */}
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Display Business Name</label>
                  <input
                    type="text"
                    value={site.businessName}
                    onChange={(e) => updateField("root", "businessName", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Contact Call Hotlines</label>
                  <input
                    type="text"
                    value={site.phone}
                    onChange={(e) => updateField("root", "phone", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none"
                  />
                </div>
              </div>
            )}

            {activeSection === "seo" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-amber-50 bg-amber-50/20 p-4 dark:border-amber-900/20 dark:bg-amber-950/10">
                  <h4 className="text-xs font-bold text-amber-800 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1">
                    <Info className="h-3.5 w-3.5" /> Built-In SEO Core Tags
                  </h4>
                  <p className="text-[11px] text-amber-600 dark:text-amber-500 mt-1 leading-relaxed">
                    Custom titles and search descriptions used by Google Search crawlers to rank pages local listings.
                  </p>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Google Meta Title</label>
                  <input
                    type="text"
                    value={site.seo.title}
                    onChange={(e) => updateField("seo", "title", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Meta Search Description</label>
                  <textarea
                    rows={4}
                    value={site.seo.description}
                    onChange={(e) => updateField("seo", "description", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Target Keywords (Comma-separated)</label>
                  <input
                    type="text"
                    value={site.seo.keywords}
                    onChange={(e) => updateField("seo", "keywords", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none"
                  />
                </div>
              </div>
            )}

            {activeSection === "content" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><Sparkles className="h-4 w-4 text-blue-500" /> Hero Section</h3>
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Hero Bold Headline</label>
                  <textarea
                    rows={3}
                    value={site.hero.title}
                    onChange={(e) => updateField("hero", "title", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-bold focus:outline-none leading-relaxed"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Hero Subtitle Text</label>
                  <textarea
                    rows={4}
                    value={site.hero.subtitle}
                    onChange={(e) => updateField("hero", "subtitle", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Primary Action Button Text</label>
                  <input
                    type="text"
                    value={site.hero.ctaPrimary}
                    onChange={(e) => updateField("hero", "ctaPrimary", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none"
                  />
                </div>

                {/* Hero Image replacement tool */}
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">Hero Section Background/Featured Image</label>
                  {site.hero.imageUrl ? (
                    <div className="relative rounded-lg overflow-hidden border border-slate-200 aspect-video mb-2 bg-slate-50">
                      <img
                        src={site.hero.imageUrl}
                        alt="Hero illustration thumbnail"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const el = e.currentTarget;
                          if (!el.dataset.fb) {
                            el.dataset.fb = "1";
                            el.src = getCategoryHeroImage(site.category);
                          } else if (el.src !== INLINE_SVG_IMAGE_FALLBACK) {
                            el.src = INLINE_SVG_IMAGE_FALLBACK;
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => updateField("hero", "imageUrl", "", false)}
                        className="absolute top-2 right-2 p-1.5 bg-black/70 rounded-full text-white hover:bg-black transition-all cursor-pointer"
                        title="Remove Image"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="p-4 border-2 border-dashed border-slate-200 rounded-lg text-center dark:border-slate-800">
                      <p className="text-[11px] text-slate-400">No Hero image currently active.</p>
                    </div>
                  )}
                  
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={site.hero.imageUrl || ""}
                      onChange={(e) => updateField("hero", "imageUrl", e.target.value, true)}
                      onBlur={() => commitHistory(site)}
                      placeholder="Paste image URL here"
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setImagePicker({
                            isOpen: true,
                            target: "hero",
                            currentUrl: site.hero.imageUrl
                          });
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-50 border border-blue-200 py-1.5 px-2 text-[10px] font-bold text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300 cursor-pointer"
                      >
                        <ImageIcon className="h-3 w-3" /> Browse Stock Library
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const stockImages = [
                            "https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=800&q=80",
                            "https://images.unsplash.com/photo-1581578731548-c64695cc6952?auto=format&fit=crop&w=800&q=80",
                            "https://images.unsplash.com/photo-1504307651254-35680f356dfd?auto=format&fit=crop&w=800&q=80",
                            "https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=800&q=80",
                            "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=800&q=80",
                            "https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=800&q=80"
                          ];
                          const randomUrl = stockImages[Math.floor(Math.random() * stockImages.length)];
                          updateField("hero", "imageUrl", randomUrl, false);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white py-1.5 px-2 text-[10px] font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 cursor-pointer"
                      >
                        <Sparkles className="h-3 w-3" /> Random
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeSection === "content" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><Briefcase className="h-4 w-4 text-blue-500" /> About Section</h3>
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">About Section Title</label>
                  <input
                    type="text"
                    value={site.about.title}
                    onChange={(e) => updateField("about", "title", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-bold focus:outline-none"
                  />
                </div>

                {/* About Visual Image */}
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/20 space-y-2">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 block">About Visual Photo</label>
                  {site.about.imageUrl && (
                    <div className="relative aspect-video rounded-lg overflow-hidden border border-slate-200 bg-white">
                      <img
                        src={site.about.imageUrl}
                        alt="About preview"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const el = e.currentTarget;
                          if (!el.dataset.fb) {
                            el.dataset.fb = "1";
                            el.src = getCategoryHeroImage(site.category);
                          } else if (el.src !== INLINE_SVG_IMAGE_FALLBACK) {
                            el.src = INLINE_SVG_IMAGE_FALLBACK;
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => updateField("about", "imageUrl", "", false)}
                        className="absolute top-1.5 right-1.5 p-1 bg-black/70 rounded-full text-white hover:bg-black cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setImagePicker({
                        isOpen: true,
                        target: "about",
                        currentUrl: site.about.imageUrl
                      });
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-50 border border-blue-200 py-1.5 px-2 text-[10px] font-bold text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300 cursor-pointer"
                  >
                    <ImageIcon className="h-3 w-3" /> Browse Stock Photo for About Section
                  </button>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">History Pitch Paragraph</label>
                  <p className="text-[10px] text-slate-400 mb-1.5">Keep this focused on your story and craftsmanship; physical addresses belong in the Contact tab.</p>
                  <textarea
                    rows={4}
                    value={site.about.history}
                    onChange={(e) => updateField("about", "history", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Core Mission Statement</label>
                  <textarea
                    rows={3}
                    value={site.about.mission}
                    onChange={(e) => updateField("about", "mission", e.target.value, true)}
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none"
                  />
                </div>
              </div>
            )}

            {activeSection === "content" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><Settings2 className="h-4 w-4 text-blue-500" /> Services Packages</h3>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Business Packages</label>
                  <button
                    onClick={addService}
                    className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-600 dark:bg-blue-950 dark:text-blue-400 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> Add Item
                  </button>
                </div>

                <div className="space-y-3">
                  {site.services?.map((srv, i) => (
                    <div key={i} className="rounded-xl border border-slate-100 bg-slate-50/50 p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-950/20">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Package {i + 1}</span>
                        <button
                          onClick={() => removeService(i)}
                          className="rounded p-1 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={srv.title}
                          onChange={(e) => handleServiceChange(i, "title", e.target.value, true)}
                          onBlur={() => commitHistory(site)}
                          className="col-span-2 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold dark:border-slate-800 dark:bg-slate-900 text-slate-800 dark:text-white"
                          placeholder="Title"
                        />
                        <input
                          type="text"
                          value={srv.price}
                          onChange={(e) => handleServiceChange(i, "price", e.target.value, true)}
                          onBlur={() => commitHistory(site)}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-bold dark:border-slate-800 dark:bg-slate-900 text-blue-600 dark:text-blue-400 text-center"
                          placeholder="Price"
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={srv.description}
                        onChange={(e) => handleServiceChange(i, "description", e.target.value, true)}
                        onBlur={() => commitHistory(site)}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs leading-relaxed dark:border-slate-800 dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                        placeholder="Description"
                      />

                      {/* Service Thumbnail Selector */}
                      <div className="flex items-center justify-between pt-1">
                        {srv.imageUrl ? (
                          <div className="flex items-center gap-2">
                            <img
                              src={srv.imageUrl}
                              alt={srv.title}
                              className="h-7 w-7 rounded object-cover border border-slate-200"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                const el = e.currentTarget;
                                if (!el.dataset.fb) {
                                  el.dataset.fb = "1";
                                  el.src = getCategoryHeroImage(site.category);
                                } else if (el.src !== INLINE_SVG_IMAGE_FALLBACK) {
                                  el.src = INLINE_SVG_IMAGE_FALLBACK;
                                }
                              }}
                            />
                            <span className="text-[10px] text-slate-500 line-clamp-1 max-w-[120px]">Has image</span>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400">No service image</span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setImagePicker({
                              isOpen: true,
                              target: "services",
                              serviceIndex: i,
                              serviceName: srv.title,
                              currentUrl: srv.imageUrl
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded bg-white border border-slate-200 px-2 py-0.5 text-[9px] font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 cursor-pointer"
                        >
                          <ImageIcon className="h-2.5 w-2.5" /> Choose Stock Image
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeSection === "content" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><HelpCircle className="h-4 w-4 text-blue-500" /> FAQs</h3>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-extrabold text-slate-700 dark:text-slate-300 uppercase tracking-wide">FAQ Accordions</label>
                  <button
                    onClick={addFaq}
                    className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-600 dark:bg-blue-950 dark:text-blue-400 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> Add FAQ
                  </button>
                </div>

                <div className="space-y-3">
                  {site.faqs?.map((faq, i) => (
                    <div key={i} className="rounded-xl border border-slate-100 bg-slate-50/50 p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-950/20">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-slate-400 uppercase">Accordion {i + 1}</span>
                        <button
                          onClick={() => removeFaq(i)}
                          className="rounded p-1 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={faq.question}
                        onChange={(e) => handleFaqChange(i, "question", e.target.value, true)}
                        onBlur={() => commitHistory(site)}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold dark:border-slate-800 dark:bg-slate-900 text-slate-800 dark:text-white"
                        placeholder="FAQ Question"
                      />
                      <textarea
                        rows={3}
                        value={faq.answer}
                        onChange={(e) => handleFaqChange(i, "answer", e.target.value, true)}
                        onBlur={() => commitHistory(site)}
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs leading-relaxed dark:border-slate-800 dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                        placeholder="FAQ Answer Detail"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeSection === "images" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><ImageIcon className="h-4 w-4 text-blue-500" /> Visual Gallery</h3>
                <div className="rounded-xl border border-blue-50 bg-blue-50/20 p-4 dark:border-blue-900/30 dark:bg-blue-950/10 mb-2">
                  <h4 className="text-xs font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider flex items-center gap-1.5">
                    <ImageIcon className="h-4 w-4" /> Gallery Asset Images
                  </h4>
                  <p className="text-[11px] text-blue-600 dark:text-blue-400/80 mt-1 leading-relaxed">
                    Review or update the image placeholders generated for the site gallery. Use "Browse Library" to select from industry taxonomy stock.
                  </p>
                </div>
                
                <div className="space-y-4">
                  {site.gallery?.map((img, i) => (
                     <div key={i} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/20 space-y-2">
                       <div className="flex items-center justify-between">
                         <span className="text-[10px] font-bold text-slate-400 uppercase">Gallery Photo {i + 1}</span>
                         <div className="flex items-center gap-1.5">
                           <button
                             type="button"
                             onClick={() => {
                               setImagePicker({
                                 isOpen: true,
                                 target: "gallery",
                                 galleryIndex: i,
                                 currentUrl: img.url
                               });
                             }}
                             className="inline-flex items-center gap-1 rounded bg-blue-50 px-2.5 py-1 text-[9px] font-bold text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 cursor-pointer"
                           >
                             <ImageIcon className="h-2.5 w-2.5" /> Browse Library
                           </button>
                           <button
                             type="button"
                             onClick={() => {
                               const newGallery = [...(site.gallery || [])];
                               const stockImages = [
                                 "https://images.unsplash.com/photo-1542013936693-884638332954?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1504307651254-35680f356dfd?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1581578731548-c64695cc6952?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1519494026892-80bbd2d6fd0d?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1507207611509-ec012433ff52?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1576091160550-2173dba999ef?auto=format&fit=crop&w=800&q=80",
                                 "https://images.unsplash.com/photo-1606811971618-4486d14f3f99?auto=format&fit=crop&w=800&q=80"
                               ];
                               newGallery[i].url = stockImages[Math.floor(Math.random() * stockImages.length)];
                               handleSiteUpdate({ ...site, gallery: newGallery }, false);
                             }}
                             className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 text-[9px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
                           >
                             <Sparkles className="h-2.5 w-2.5" /> Random
                           </button>
                         </div>
                       </div>
                       
                       <div className="flex gap-3">
                         <div className="h-14 w-14 shrink-0 rounded-lg overflow-hidden border border-slate-200 bg-white">
                           <img
                             src={img.url}
                             alt="Thumbnail preview"
                             className="w-full h-full object-cover"
                             referrerPolicy="no-referrer"
                             onError={(e) => {
                               const el = e.currentTarget;
                               if (!el.dataset.fb) {
                                 el.dataset.fb = "1";
                                 el.src = getCategoryHeroImage(site.category);
                               } else if (el.src !== INLINE_SVG_IMAGE_FALLBACK) {
                                 el.src = INLINE_SVG_IMAGE_FALLBACK;
                               }
                             }}
                           />
                         </div>
                         <div className="flex-1 space-y-1.5">
                           <input
                             type="text"
                             value={img.url}
                             onChange={(e) => {
                               const newGallery = [...(site.gallery || [])];
                               newGallery[i].url = e.target.value;
                               handleSiteUpdate({ ...site, gallery: newGallery }, true);
                             }}
                             onBlur={() => commitHistory(site)}
                             className="w-full rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-800 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none"
                             placeholder="Image URL"
                           />
                           <input
                             type="text"
                             value={img.alt}
                             onChange={(e) => {
                               const newGallery = [...(site.gallery || [])];
                               newGallery[i].alt = e.target.value;
                               handleSiteUpdate({ ...site, gallery: newGallery }, true);
                             }}
                             onBlur={() => commitHistory(site)}
                             className="w-full rounded border border-slate-200 px-2 py-1 text-[10px] dark:border-slate-800 dark:bg-slate-900 text-slate-500 dark:text-slate-400 focus:outline-none"
                             placeholder="Alt Text (SEO description)"
                           />
                         </div>
                       </div>
                     </div>
                  ))}
                </div>
              </div>
            )}

            {activeSection === "content" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><Star className="h-4 w-4 text-amber-500" /> Client Reviews</h3>
                <div className="rounded-xl border border-blue-50 bg-blue-50/20 p-4 dark:border-blue-900/30 dark:bg-blue-950/10 mb-2">
                  <h4 className="text-xs font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider">Client Reviews</h4>
                  <p className="text-[11px] text-blue-600 dark:text-blue-400/80 mt-1 leading-relaxed">
                    Edit the AI-generated testimonials or replace them with real client feedback.
                  </p>
                </div>
                {!site.testimonials || site.testimonials.length === 0 ? (
                  <div className="text-center py-8 px-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-900/10">
                    <Star className="h-6 w-6 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
                      Customer reviews can be added when available.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {site.testimonials.map((t, i) => (
                      <div key={i} className="space-y-2 rounded-xl border border-slate-100 p-3.5 dark:border-slate-800 bg-slate-50/20 relative group">
                        <button
                          onClick={() => {
                            const newT = (site.testimonials || []).filter((_, idx) => idx !== i);
                            handleSiteUpdate({ ...site, testimonials: newT, isUserSupplied: true }, false);
                          }}
                          className="absolute top-2.5 right-2.5 text-slate-400 hover:text-rose-500 transition-colors p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Delete Review"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                        <div className="pr-6">
                          <input 
                            type="text" 
                            value={t.name} 
                            onChange={(e) => {
                              const newT = [...(site.testimonials || [])];
                              newT[i].name = e.target.value;
                              handleSiteUpdate({ ...site, testimonials: newT }, true);
                            }} 
                            onBlur={() => commitHistory(site)}
                            className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-bold dark:border-slate-800 dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none" 
                            placeholder="Reviewer Name" 
                          />
                        </div>
                        <textarea 
                          value={t.review} 
                          rows={3} 
                          onChange={(e) => {
                            const newT = [...(site.testimonials || [])];
                            newT[i].review = e.target.value;
                            handleSiteUpdate({ ...site, testimonials: newT }, true);
                          }} 
                          onBlur={() => commitHistory(site)}
                          className="w-full rounded border border-slate-200 px-2 py-1 text-xs leading-relaxed dark:border-slate-800 dark:bg-slate-900 text-slate-600 dark:text-slate-300 focus:outline-none" 
                          placeholder="Review Content" 
                        />
                      </div>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => {
                    const newT = [...(site.testimonials || [])];
                    newT.push({ name: "New Client Feedback", review: "Highly professional service, strongly recommend!", rating: 5 });
                    handleSiteUpdate({ ...site, testimonials: newT, isUserSupplied: true }, false);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 focus:outline-none"
                >
                  <Plus className="h-3.5 w-3.5 text-slate-500" /> Add Custom Review
                </button>
              </div>
            )}

            {activeSection === "content" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><MessageSquare className="h-4 w-4 text-blue-500" /> Contact Details</h3>
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Contact Page Email</label>
                  <input 
                    type="text" 
                    value={site.contactPage?.email || ""} 
                    onChange={(e) => {
                      handleSiteUpdate({ ...site, contactPage: { ...site.contactPage, email: e.target.value } as any }, true);
                    }} 
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none" 
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">WhatsApp Message</label>
                  <textarea 
                    rows={3} 
                    value={site.whatsappMessage} 
                    onChange={(e) => {
                      handleSiteUpdate({ ...site, whatsappMessage: e.target.value }, true);
                    }} 
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-medium focus:outline-none" 
                  />
                </div>
              </div>
            )}

            {activeSection === "content" && (
              <div className="space-y-4 pb-6 border-b border-slate-100 dark:border-slate-800">
                <h3 className="font-extrabold text-slate-800 dark:text-slate-200 text-sm flex items-center gap-2"><Scale className="h-4 w-4 text-blue-500" /> Legal Policies</h3>
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Privacy Policy</label>
                  <textarea 
                    rows={5} 
                    value={site.privacyPolicy || ""} 
                    onChange={(e) => {
                      handleSiteUpdate({ ...site, privacyPolicy: e.target.value }, true);
                    }} 
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none" 
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">Terms of Service</label>
                  <textarea 
                    rows={5} 
                    value={site.termsOfService || ""} 
                    onChange={(e) => {
                      handleSiteUpdate({ ...site, termsOfService: e.target.value }, true);
                    }} 
                    onBlur={() => commitHistory(site)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950 text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none" 
                  />
                </div>
              </div>
            )}
            
            {activeSection === "preview" && (
              <div className="flex flex-col items-center justify-center h-64 text-slate-400 space-y-4">
                <Eye className="h-8 w-8 opacity-20" />
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Preview Mode Active</p>
                <p className="text-[10px] text-center max-w-[200px] text-slate-400">
                  Select a tab above to continue editing content.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right Side: Responsive Render Stage */}
        <div className={`${activeSection === 'preview' ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 flex-col bg-slate-100 dark:bg-slate-950 p-3 md:p-4 lg:p-5 items-center justify-center overflow-y-auto relative`}>
          <div className="absolute top-2 right-4 text-[10px] font-mono text-slate-400 bg-slate-200/50 px-2 py-0.5 rounded dark:bg-slate-900/45">
            DEVICE: {viewport.toUpperCase()} RENDER
          </div>

          {viewport === "seo" ? (
            /* SEO preview screen visualization */
            <div className="w-full max-w-2xl rounded-xl bg-white p-6 shadow-md border border-slate-200 text-left dark:bg-slate-900 dark:border-slate-800">
              <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded dark:bg-blue-950/50 dark:text-blue-400">Google SERP Simulator</span>
              <h3 className="mt-3 text-sm font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Estimated Mobile Search Appearance</h3>
              
              <div className="mt-4 rounded-xl border border-slate-200 p-4 bg-white shadow-sm space-y-1.5 dark:bg-slate-950 dark:border-slate-800 max-w-xl">
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span className="rounded bg-slate-100 p-0.5 dark:bg-slate-800">🌐</span>
                  <span>https://preview.sitescout.ai › {site.id}</span>
                </div>
                <h4 className="text-lg text-blue-800 dark:text-blue-400 hover:underline cursor-pointer font-medium font-sans">
                  {site.seo.title || `${site.businessName} - Reliable Trade Professional`}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-sans">
                  {site.seo.description || "Expert services customized to your needs. Highly rated, local expertise, responsive client callbacks available."}
                </p>
              </div>

              <div className="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800 space-y-4">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">Generated Page Schema Tags (JSON-LD)</h4>
                <pre className="text-[10px] font-mono text-slate-500 bg-slate-50 p-3 rounded-lg dark:bg-slate-950/50 dark:text-slate-400 overflow-x-auto leading-relaxed border border-slate-100 dark:border-slate-800">
{`{
  "@context": "https://schema.org",
  "@type": "LocalBusiness",
  "name": "${site.businessName}",
  "address": "${site.address}",
  "telephone": "${site.phone}",
  "url": "https://preview.sitescout.ai/${site.id}",
  "image": "https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=600",
  "description": "${site.seo.description}"
}`}
                </pre>
              </div>
            </div>
          ) : (
            /* Layout Frame */
            <div 
              className={`bg-white text-slate-900 rounded-2xl shadow-xl transition-all duration-300 border border-slate-200 overflow-hidden flex flex-col dark:bg-slate-900 dark:border-slate-800 ${
                viewport === "mobile" 
                  ? "w-[375px] max-w-full h-[660px] rounded-[36px] border-[10px] border-slate-900 relative" 
                  : "w-full max-w-6xl h-[780px] max-h-[840px]"
              }`}
            >
              {viewport === "mobile" && (
                /* Phone Notch */
                <div className="absolute top-0 left-1/2 -translate-x-1/2 h-4 w-32 bg-slate-900 rounded-b-xl z-20" />
              )}

              {/* Dynamic scroll view (delegated to WebsiteView) */}
              <div className={`flex-grow flex flex-col overflow-hidden ${viewport === "mobile" ? "pt-4" : ""}`}>
                <WebsiteView site={site} forcedViewport={viewport} />
              </div>
            </div>
          )}
        </div>
      </div>

      {showPublishModal && (
        <PublishingModal 
          site={site} 
          onClose={() => setShowPublishModal(false)} 
          onSavePublish={(updated) => {
            setSite(updated);
            onPublish(updated);
            setShowPublishModal(false);
          }} 
        />
      )}

      {imagePicker.isOpen && (
        <ImagePickerModal
          isOpen={imagePicker.isOpen}
          onClose={() => setImagePicker(prev => ({ ...prev, isOpen: false }))}
          onSelectImage={handleApplyPickedImage}
          currentImageUrl={imagePicker.currentUrl}
          industry={site.category || "Professional Services"}
          sectionTarget={imagePicker.target}
          serviceName={imagePicker.serviceName}
          location={site.address}
        />
      )}

      {showTruthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs animate-fade-in">
          <div className="relative w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Business Truth Profile Audit
                </h3>
              </div>
              <button
                onClick={() => setShowTruthModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              SiteScout enforces absolute trust transparency. Confirmed facts are embedded directly, unconfirmed fields require client verification, and AI copy is labeled as draft suggestions.
            </p>

            <BusinessTruthProfileCard truthProfile={site.truthProfile} business={{ name: site.businessName, category: site.category, phone: site.phone, address: site.address } as any} />

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setShowTruthModal(false)}
                className="px-5 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
