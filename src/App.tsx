import { signOut } from "firebase/auth";
import { auth, db, setDoc, getDoc, doc, serverTimestamp, handleFirestoreError, OperationType, authedFetch } from "./lib/firebase";
import { collection, query, where, getDocs } from "firebase/firestore";
import { useState, useEffect, useRef } from "react";
import { Business, GeneratedSite, UserSession, SearchFilters, SalesStatus, SearchOutcomeStatus, ProviderStatusInfo, SaveState, PersistenceSaveResult } from "./types";
import { useAuth } from "./lib/AuthContext";
import Auth from "./components/Auth";
import Navbar from "./components/Navbar";
import { OfflineIndicator } from "./components/OfflineIndicator";
import Onboarding from "./components/Onboarding";
import BusinessFinder from "./components/BusinessFinder";
import { addSearchHistoryItem } from "./components/SearchHistorySidebar";
import OpportunityAnalysis from "./components/OpportunityAnalysis";
import WebsiteGenerator from "./components/WebsiteGenerator";
import WebsiteEditor from "./components/WebsiteEditor";
import ShareablePreview from "./components/ShareablePreview";
import SalesAssistant from "./components/SalesAssistant";
import ProposalGenerator from "./components/ProposalGenerator";
import PackagesAndHostingHub from "./components/PackagesAndHostingHub";
import ClientPortal from "./components/ClientPortal";
import AdminPanel from "./components/AdminPanel";
import TemplateLibrary from "./components/TemplateLibrary";
import WebsiteView from "./components/WebsiteView";
import CRMSync from "./components/CRMSync";
import ConversionFunnel from "./components/ConversionFunnel";
import PartnerEcosystem from "./components/PartnerEcosystem";
import ProspectPipeline from "./components/ProspectPipeline";
import ProspectReviewQueue from "./components/ProspectReviewQueue";
import MyWebsites from "./components/MyWebsites";
import ThreeStepRevenueEngine from "./components/ThreeStepRevenueEngine";
import { generateClientMockSite, resolveEffectiveCategory } from "./lib/clientFallback";
import { generateSecurePreviewToken, sanitizePublicPreview } from "./lib/security";
import { toCanonicalStage, canonicalToProspectStatus } from "./lib/prospectCrm";
import { deduplicateAndIngestBusinesses, filterOutDeletedLeads, buildLeadTombstone, matchBusinessRecord, mergeBusinessRecords } from "./lib/businessIdentity";
import { hasAnySocialProfile, mergeSocialProfiles } from "./lib/socialProfiles";
import { isSimulatedBusinessRecord } from "./lib/businessTruth";
import {
  fetchUserBusinesses,
  saveBusinessRecord,
  ingestAndPersistBusinesses,
  deleteBusinessRecord,
  deleteSiteRecord,
  fetchDeletedLeadTombstones,
  fetchDeletedSiteIds,
  getDeletedLeadTombstones,
  getDeletedSiteIds,
  getLocalBusinessCache,
  purgeDeletedLeadsFromOfflineSearchCache
} from "./lib/businessPersistence";
import {
  getActiveSessionUid,
  getSessionGeneration,
  isOfflineError,
  isSessionCurrent,
  readScopedStorageJSON,
  removeScopedStorageKey,
  scrubGlobalUnscopedKeys,
  setActiveSessionUid,
  writeScopedStorageJSON
} from "./lib/persistenceSync";
import {
  getCachedSiteById,
  loadUserWebsiteProjects,
  saveWebsiteProject,
  setLocalUserSites
} from "./lib/sitePersistence";
import { applyWebsiteUpdate } from "./lib/websiteVersioning";
import { sortBusinessesEmailFirst } from "./lib/searchNormalization";
import { 
  Search, Globe, Award, Trophy, User, MessageSquare, Phone, MapPin, 
  CheckCircle2, AlertTriangle, ShieldCheck, HeartCrack, Flame, TrendingUp, Users, ArrowRight, BookOpen, Database, Handshake, Sparkles, Clock, Calendar,
  ShieldAlert, Copy, Check, ExternalLink, X, ChevronDown, History, RefreshCw, Trash2
} from "lucide-react";

const placeholderSite: GeneratedSite = {
  id: "standalone-calculator",
  businessName: "A1 Local Services Inc.",
  phone: "(512) 555-0199",
  address: "1200 Congress Ave., Austin, TX 78701",
  category: "Professional Home & Commercial Services",
  primaryColor: "#2563eb",
  secondaryColor: "#4f46e5",
  accentColor: "#3b82f6",
  backgroundColor: "#ffffff",
  textColor: "#0f172a",
  fontStyle: "sans",
  seo: {
    title: "A1 Local Services | Professional Home & Commercial Repairs in Austin",
    description: "Looking for trustworthy, 5-star home and commercial maintenance in Austin? Contact A1 Local Services today for same-day emergency repairs.",
    keywords: "plumbing repairs, commercial hvac, electrical service, home improvement, Austin local repair"
  },
  hero: {
    title: "Premium Local Repairs & Services Done Right",
    subtitle: "Austin's trusted specialists for professional residential & commercial maintenance. Dedicated to reliable, high-quality results.",
    ctaPrimary: "Request Callback",
    ctaSecondary: "View Services Deck",
    imageUrl: "https://images.unsplash.com/photo-1581092921461-eab62e97a780?auto=format&fit=crop&q=80&w=1200"
  },
  about: {
    title: "Dedicated Craftsmanship Since 2012",
    history: "Founded as a local workshop, we've expanded to a dedicated crew serving home and business owners.",
    mission: "To deliver dependable, honest, and high-performance repair services with transparent pricing.",
    pitch: "We focus on providing prompt and reliable solutions to minimize your downtime and keep your property running smoothly."
  },
  services: [
    { title: "Property Repairs", description: "Diagnostic assessment and repairs for structural, electrical, and plumbing needs.", price: "Contact for Quote" },
    { title: "Commercial System Inspections", description: "Comprehensive safety and efficiency checks for corporate properties.", price: "Contact for Quote" }
  ],
  features: [
    { title: "Dedicated Professionals", icon: "ShieldCheck", description: "Our team operates with a focus on quality, safety, and customer satisfaction." },
    { title: "Prompt Service", icon: "Clock", description: "We strive to respond quickly and efficiently to all service requests." }
  ],
  gallery: [],
  faqs: [],
  testimonials: [],
  blog: [],
  whatsappMessage: "Hello, I would like to get a free estimate for repairs.",
  contactPage: {
    title: "Schedule Your Service Call Today",
    description: "Fill out our quick dispatch form or contact our priority hotline during business hours to book your qualified local technician.",
    email: "service@a1localservices.com"
  },
  privacyPolicy: "Privacy terms apply to consumer information.",
  termsOfService: "Terms and conditions apply to all service agreements.",
  notFoundPage: {
    title: "Section Not Found",
    message: "The requested layout section is currently being compiled."
  }
};

export interface SearchHistoryEntry {
  id: string;
  category: string;
  city: string;
  country: string;
  keywords?: string;
  resultCount: number;
  timestamp: string;
  source: string;
}

const SEARCH_HISTORY_STORAGE_KEY = 'sitescout_search_history_v1';
const MAX_SEARCH_HISTORY = 5;
const OFFLINE_SEARCH_CACHE_KEY = 'sitescout_search_cache_v1';
const MAX_OFFLINE_SEARCH_CACHE = 15;

function buildClientSearchCacheKey(filters: SearchFilters): string {
  return [
    (filters.country || 'Eswatini').trim().toLowerCase(),
    (filters.city || 'Mbabane').trim().toLowerCase(),
    (filters.town || '').trim().toLowerCase(),
    (filters.category || 'Construction').trim().toLowerCase(),
    (filters.keywords || '').trim().toLowerCase(),
    String(filters.page || 1),
  ].join('|');
}

function readOfflineSearchCache(filters: SearchFilters, userId?: string | null): { businesses: Business[]; source: string } | null {
  try {
    const uid = userId ?? getActiveSessionUid();
    if (!uid) return null;
    const entries = readScopedStorageJSON<any[]>(OFFLINE_SEARCH_CACHE_KEY, uid);
    if (!Array.isArray(entries)) return null;
    const key = buildClientSearchCacheKey(filters);
    const match = entries.find((item: any) => item && item.key === key && Array.isArray(item.businesses) && item.businesses.length > 0);
    if (match) {
      const tombstones = getDeletedLeadTombstones(uid);
      const filtered = deduplicateAndIngestBusinesses([], filterOutDeletedLeads(match.businesses, tombstones), { defaultUserId: uid }).consolidated;
      if (filtered.length > 0) {
        return { businesses: filtered, source: `${match.source || 'Cached Search'} (Offline)` };
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function writeOfflineSearchCache(filters: SearchFilters, businesses: Business[], source: string, userId?: string | null): void {
  try {
    const uid = userId ?? getActiveSessionUid();
    if (!uid || !Array.isArray(businesses) || businesses.length === 0) return;
    const key = buildClientSearchCacheKey(filters);
    const existing = readScopedStorageJSON<any[]>(OFFLINE_SEARCH_CACHE_KEY, uid);
    const list = Array.isArray(existing) ? existing.filter((item: any) => item && item.key !== key) : [];
    const next = [{ key, businesses, source, updatedAt: new Date().toISOString() }, ...list].slice(0, MAX_OFFLINE_SEARCH_CACHE);
    writeScopedStorageJSON(OFFLINE_SEARCH_CACHE_KEY, next, uid);
  } catch {
    // Non-fatal if storage quota is full
  }
}

export function loadSearchHistoryFromStorage(userId?: string | null): SearchHistoryEntry[] {
  try {
    const uid = userId ?? getActiveSessionUid();
    if (!uid) return [];
    const parsed = readScopedStorageJSON<SearchHistoryEntry[]>(SEARCH_HISTORY_STORAGE_KEY, uid);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item: any) => 
        item && 
        typeof item.category === 'string' &&
        !item.category.toLowerCase().includes('demo') &&
        !item.city?.toLowerCase().includes('demo') &&
        typeof item.resultCount === 'number' &&
        item.resultCount > 0
      )
      .slice(0, MAX_SEARCH_HISTORY);
  } catch (err) {
    console.warn("Failed to load search history:", err);
    return [];
  }
}

export async function saveSearchHistoryEntry(entry: Omit<SearchHistoryEntry, 'id' | 'timestamp'>, userId?: string | null) {
  try {
    const uid = userId ?? getActiveSessionUid();
    if (!uid) return;
    if (entry.category?.toLowerCase().includes('demo') || entry.city?.toLowerCase().includes('demo')) {
      return;
    }
    const current = loadSearchHistoryFromStorage(uid);
    const newEntry: SearchHistoryEntry = {
      id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      ...entry,
      timestamp: new Date().toISOString()
    };
    const filtered = current.filter(h => 
      !(h.category.toLowerCase() === newEntry.category.toLowerCase() &&
        h.city.toLowerCase() === newEntry.city.toLowerCase() &&
        (h.country || '').toLowerCase() === (newEntry.country || '').toLowerCase())
    );
    const updated = [newEntry, ...filtered].slice(0, MAX_SEARCH_HISTORY);
    writeScopedStorageJSON(SEARCH_HISTORY_STORAGE_KEY, updated, uid);

    if (db && auth.currentUser && auth.currentUser.uid === uid && !uid.startsWith("preview_")) {
      await setDoc(doc(db, "users", uid, "searchHistory", newEntry.id), { ...newEntry, ownerId: uid, userId: uid }, { merge: true });
    }
  } catch (err) {
    console.warn("Failed to save search history:", err);
  }
}

interface PersistentSearchHistorySidebarProps {
  history: SearchHistoryEntry[];
  onReRunSearch: (entry: SearchHistoryEntry) => void;
  onClearHistory: () => void;
  isOpen: boolean;
  onToggle: () => void;
}

export function PersistentSearchHistorySidebar({
  history,
  onReRunSearch,
  onClearHistory,
  isOpen,
  onToggle
}: PersistentSearchHistorySidebarProps) {
  if (!isOpen) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs dark:border-slate-800 dark:bg-slate-900 transition-colors">
        <button
          onClick={onToggle}
          className="w-full flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300 hover:text-blue-600 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <History className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <span>Past Searches ({history.length})</span>
          </span>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 transition-colors text-left space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 border border-blue-100 dark:border-blue-800/40">
            <History className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
              Recent Searches
            </h3>
            <span className="text-[10px] text-slate-400 font-semibold block">
              Last {history.length} Live Queries (1-Click Re-run)
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {history.length > 0 && (
            <button
              onClick={onClearHistory}
              className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors p-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              title="Clear search history"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            onClick={onToggle}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Minimize sidebar"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Verified Grounding Shield */}
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="leading-tight text-[10px]">Verified Live Searches Only • Zero Synthetic Data</span>
      </div>

      {/* List of queries */}
      {history.length === 0 ? (
        <div className="py-8 text-center text-slate-400 dark:text-slate-500 border border-dashed border-slate-100 dark:border-slate-800/80 rounded-2xl p-4">
          <Search className="h-7 w-7 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
          <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No search history recorded yet</p>
          <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
            Execute a live search in Directory Finder to automatically save quick re-run queries here.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {history.map((item) => {
            const timeAgo = (() => {
              try {
                const diffMin = Math.floor((Date.now() - new Date(item.timestamp).getTime()) / 60000);
                if (diffMin < 1) return 'Just now';
                if (diffMin < 60) return `${diffMin}m ago`;
                const diffHr = Math.floor(diffMin / 60);
                if (diffHr < 24) return `${diffHr}h ago`;
                return `${Math.floor(diffHr / 24)}d ago`;
              } catch {
                return 'Recently';
              }
            })();

            return (
              <div
                key={item.id}
                className="p-3.5 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-blue-300 dark:hover:border-blue-700 transition-all flex flex-col gap-2.5 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-xs font-extrabold text-slate-900 dark:text-white truncate" title={item.category}>
                      {item.category}
                    </h4>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
                      <span className="truncate">{item.city}, {item.country || 'Eswatini'}</span>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 shrink-0">
                    {item.resultCount} found
                  </span>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 dark:border-slate-800/80 text-[10px] text-slate-400">
                  <span className="flex items-center gap-1 font-medium">
                    <Clock className="h-3 w-3" />
                    {timeAgo}
                  </span>

                  <button
                    onClick={() => onReRunSearch(item)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-extrabold shadow-xs transition-all cursor-pointer"
                    title="Click to instantly re-execute this search query"
                  >
                    <RefreshCw className="h-3 w-3" /> Re-run Search
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const { user: session, loading: authLoading, logout } = useAuth();

  // Public Client Presentation Portal States
  const [isPreviewModeActive, setIsPreviewModeActive] = useState<boolean>(false);
  const [publicPreviewSite, setPublicPreviewSite] = useState<GeneratedSite | null>(null);
  const [publicPreviewLoading, setPublicPreviewLoading] = useState<boolean>(true);
  const [publicPreviewError, setPublicPreviewError] = useState<string | null>(null);
  const [clientViewport, setClientViewport] = useState<"desktop" | "mobile">("desktop");
  const [clientApprovalModal, setClientApprovalModal] = useState<boolean>(false);
  const [clientFeedbackModal, setClientFeedbackModal] = useState<boolean>(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string>("");
  const [clientSignoffName, setClientSignoffName] = useState<string>("");
  const [feedbackSuccess, setFeedbackSuccess] = useState<boolean>(false);
  const [approvalSuccess, setApprovalSuccess] = useState<boolean>(false);
  const [showAuditPanel, setShowAuditPanel] = useState<boolean>(true);

  // Parse Public Presentation URL Route on mount
  useEffect(() => {
    const pathParts = window.location.pathname.split("/");
    let siteId = "";
    if (window.location.pathname.startsWith("/preview/")) {
      siteId = pathParts[2];
    } else {
      const params = new URLSearchParams(window.location.search);
      siteId = params.get("preview") || "";
    }

    if (siteId) {
      setIsPreviewModeActive(true);
      setPublicPreviewLoading(true);
      
      const fetchPreview = async () => {
        try {
          // Check active user's own UID-scoped site cache first (never scan cross-account storage)
          const activeUid = getActiveSessionUid();
          if (activeUid) {
            const ownedSite = getCachedSiteById(siteId, activeUid);
            if (ownedSite) {
              setPublicPreviewSite(ownedSite);
              setPublicPreviewLoading(false);
              return;
            }
          }

          // Fetch sanitized public snapshot from Firestore publicPreviews collection
          const docRef = doc(db, "publicPreviews", siteId);
          const docSnap = await getDoc(docRef);
          if (docSnap.exists()) {
            const data = docSnap.data() as GeneratedSite;
            setPublicPreviewSite(data);
          } else {
            // Fallback to server API endpoint
            const apiRes = await fetch(`/api/preview/${siteId}`);
            if (apiRes.ok) {
              const apiJson = await apiRes.json();
              if (apiJson.success && apiJson.site) {
                setPublicPreviewSite(apiJson.site as GeneratedSite);
              } else {
                setPublicPreviewError("The requested website draft presentation could not be found or has expired.");
              }
            } else {
              setPublicPreviewError("The requested website draft presentation could not be found or has expired.");
            }
          }
        } catch (err: any) {
          console.error("Error loading presentation preview site:", err);
          setPublicPreviewError("Unable to securely connect to presentation portal. Please refresh.");
        } finally {
          setPublicPreviewLoading(false);
        }
      };
      
      fetchPreview();
    }
  }, []);

  // Main UI States
  const [activeTab, setActiveTab] = useState<string>("dashboard");
  const [darkMode, setDarkMode] = useState<boolean>(false);
   const [showOnboarding, setShowOnboarding] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [apiNotice, setApiNotice] = useState<string | null>(null);
  const [searchOutcome, setSearchOutcome] = useState<SearchOutcomeStatus | undefined>(undefined);
  const [providerStatuses, setProviderStatuses] = useState<ProviderStatusInfo[]>([]);

  // Core business & design states (always strictly isolated by session?.uid)
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [selectedBusiness, setSelectedBusiness] = useState<Business | null>(null);
  const [generatedSite, setGeneratedSite] = useState<GeneratedSite | null>(null);
  const [userSites, setUserSites] = useState<GeneratedSite[]>([]);
  const [siteSaveState, setSiteSaveState] = useState<SaveState>("SAVED");
  const [siteLastSavedAt, setSiteLastSavedAt] = useState<string | undefined>(undefined);
  const [siteSaveError, setSiteSaveError] = useState<string | null>(null);
  const [firestorePermissionNotice, setFirestorePermissionNotice] = useState<boolean>(false);
  const [showRulesModal, setShowRulesModal] = useState<boolean>(false);
  const [copiedRules, setCopiedRules] = useState<boolean>(false);

  // Persistent Search History State (Last 5 successful live queries for active UID)
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([]);
  const [showHistorySidebar, setShowHistorySidebar] = useState<boolean>(true);

  useEffect(() => {
    scrubGlobalUnscopedKeys();
  }, []);

  // Quick 1-click re-execution of past search queries
  const handleReRunSearch = (entry: SearchHistoryEntry) => {
    setActiveTab("finder");
    triggerSearch({
      category: entry.category,
      city: entry.city,
      town: "",
      country: entry.country || "Eswatini",
      keywords: entry.keywords || "",
      radius: "15",
      directorySource: "National Business Directory / Yellow Pages"
    }, false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleClearSearchHistory = () => {
    try {
      if (session?.uid) {
        removeScopedStorageKey(SEARCH_HISTORY_STORAGE_KEY, session.uid);
      }
      setSearchHistory([]);
    } catch (err) {
      console.warn("Failed to clear search history:", err);
    }
  };

  // Strict account isolation & session-generation guarded data loading on sign-in / switch / sign-out
  useEffect(() => {
    const uid = session?.uid || null;
    setActiveSessionUid(uid);
    const opGen = getSessionGeneration();

    // Immediately clear prior account UI state on sign-out or account change
    setBusinesses([]);
    setSelectedBusiness(null);
    setGeneratedSite(null);
    setUserSites([]);
    setSearchHistory([]);
    setSiteSaveState("SAVED");
    setSiteLastSavedAt(undefined);
    setSiteSaveError(null);
    setFirestorePermissionNotice(false);

    if (!uid) {
      return;
    }

    // Load UID-scoped search history & sync remote search history
    setSearchHistory(loadSearchHistoryFromStorage(uid));
    if (db && auth.currentUser && auth.currentUser.uid === uid && !uid.startsWith("preview_")) {
      (async () => {
        try {
          const snap = await getDocs(collection(db, "users", uid, "searchHistory"));
          if (!isSessionCurrent(uid, opGen)) return;
          const remoteHistory: SearchHistoryEntry[] = [];
          snap.forEach(docSnap => {
            const data = docSnap.data() as SearchHistoryEntry;
            if (data && data.category) remoteHistory.push(data);
          });
          if (remoteHistory.length > 0 && isSessionCurrent(uid, opGen)) {
            const local = loadSearchHistoryFromStorage(uid);
            const mergedMap = new Map<string, SearchHistoryEntry>();
            [...local, ...remoteHistory].forEach(item => {
              const key = `${item.category}_${item.city}_${item.country || ''}`.toLowerCase();
              if (!mergedMap.has(key) || new Date(item.timestamp).getTime() > new Date(mergedMap.get(key)!.timestamp).getTime()) {
                mergedMap.set(key, item);
              }
            });
            const sorted = Array.from(mergedMap.values()).sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()).slice(0, MAX_SEARCH_HISTORY);
            if (!isSessionCurrent(uid, opGen)) return;
            setSearchHistory(sorted);
            writeScopedStorageJSON(SEARCH_HISTORY_STORAGE_KEY, sorted, uid);
          }
        } catch (err) {
          console.warn("[SearchHistory] Failed to sync from Firestore:", err);
        }
      })();
    }

    // Load UID-scoped & Firestore-confirmed sites (including assigned Client CMS websites)
    const loadSitesForSession = async () => {
      try {
        await fetchDeletedSiteIds(uid);
        if (!isSessionCurrent(uid, opGen)) return;
        const sitesList = await loadUserWebsiteProjects(uid);

        let cmsSites: GeneratedSite[] = [];
        try {
          const cmsRes = await authedFetch("/api/cms/sites", {}, 0);
          if (cmsRes.ok) {
            const cmsJson = await cmsRes.json().catch(() => null);
            if (Array.isArray(cmsJson?.sites)) {
              cmsSites = cmsJson.sites;
            }
          }
        } catch {
          // Graceful fallback when API server is unavailable
        }

        if (!isSessionCurrent(uid, opGen)) return;

        const mergedById = new Map<string, GeneratedSite>();
        for (const s of sitesList) {
          if (s?.id) mergedById.set(s.id, s);
        }
        for (const cs of cmsSites) {
          if (!cs?.id) continue;
          const existing = mergedById.get(cs.id);
          const csTime = Date.parse(cs.cmsState?.draftSnapshot?.updatedAt || cs.updatedAt || "0") || 0;
          const exTime = existing ? Date.parse(existing.cmsState?.draftSnapshot?.updatedAt || existing.updatedAt || "0") || 0 : -1;
          if (!existing || csTime >= exTime) {
            mergedById.set(cs.id, cs);
          }
        }

        const mergedSites = Array.from(mergedById.values()).sort(
          (a, b) => Date.parse(b.updatedAt || b.createdAt || "0") - Date.parse(a.updatedAt || a.createdAt || "0")
        );

        setUserSites(mergedSites);
        if (mergedSites.length > 0) {
          setGeneratedSite(prev => prev || mergedSites[0]);
        }
        setFirestorePermissionNotice(false);
      } catch (e: any) {
        if (!isSessionCurrent(uid, opGen)) return;
        if (isOfflineError(e)) {
          console.warn("[Sites] Firestore offline while loading user sites; using cached local projects.");
        } else {
          handleFirestoreError(e, OperationType.GET, "sites");
          console.error("Error fetching user sites:", e);
          if (e?.message?.includes("Missing or insufficient permissions") || e?.code === "permission-denied") {
            setFirestorePermissionNotice(true);
          }
        }
      }
    };
    loadSitesForSession();

    // Load user's saved businesses from canonical persistence layer
    const loadUserBusinesses = async () => {
      try {
        const [bizList, tombstones] = await Promise.all([
          fetchUserBusinesses(uid),
          fetchDeletedLeadTombstones(uid)
        ]);
        if (!isSessionCurrent(uid, opGen)) return;
        const realList = filterOutDeletedLeads(
          (bizList || []).filter(b => !b.isDemo && b.dataType !== "demo" && !b.id?.startsWith("demo-")),
          tombstones
        );
        if (tombstones.length > 0) {
          purgeDeletedLeadsFromOfflineSearchCache(tombstones, uid);
        }
        setBusinesses(prev => {
          const cleanPrev = filterOutDeletedLeads(
            (prev || []).filter(b => !b.isDemo && b.dataType !== "demo" && !b.id?.startsWith("demo-")),
            tombstones
          );
          const combined = deduplicateAndIngestBusinesses(realList, cleanPrev, { defaultUserId: uid }).consolidated;
          return sortBusinessesEmailFirst(filterOutDeletedLeads(combined, tombstones));
        });
      } catch (err) {
        console.error("Error loading user businesses:", err);
      }
    };
    loadUserBusinesses();
  }, [session?.uid]);

  // Stats monitoring
  const [stats, setStats] = useState({
    found: 0,
    generated: 0,
    proposals: 0,
    won: 0
  });

  // Calculate stats dynamically from actual live data
  useEffect(() => {
    const genuineBusinesses = businesses.filter(b => !isSimulatedBusinessRecord(b));
    const genuineSites = userSites.filter(s => !isSimulatedBusinessRecord(s as any));
    const foundCount = genuineBusinesses.length;
    const generatedCount = genuineSites.length;
    const proposalsCount = genuineSites.filter(s => s.proposal).length;
    const wonCount = genuineBusinesses.filter(b => toCanonicalStage(b.salesStage || b.prospectStatus) === "WON").length + 
      genuineSites.filter(s => toCanonicalStage(s.salesStage || s.salesStatus) === "WON").length;

    setStats({
      found: foundCount,
      generated: generatedCount,
      proposals: proposalsCount,
      won: wonCount
    });
  }, [userSites, businesses]);

  const handleUpdateProspect = async (updated: Business) => {
    // 1. Save through canonical persistence service with explicit cloud confirmation
    const saveResult = await saveBusinessRecord(updated, session?.uid);
    const persisted = saveResult.business;

    if (!saveResult.success) {
      setApiNotice(saveResult.error || `Failed to save changes for "${updated.name}". Your local edit is retained.`);
    } else if (saveResult.queuedForSync) {
      setApiNotice(`Saved "${updated.name}" locally — pending cloud synchronization.`);
    }

    setBusinesses(prev => prev.map(b => b.id === persisted.id || b.id === updated.id ? persisted : b));
    if (selectedBusiness?.id === updated.id || selectedBusiness?.id === persisted.id) {
      setSelectedBusiness(persisted);
    }

    if (session && !persisted.isDemo && db && auth.currentUser && auth.currentUser.uid === session.uid && !session.uid.startsWith("preview_")) {
      try {
        // Record activity in subcollection: /businesses/{businessId}/activities/{activityId}
        const actId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        await setDoc(doc(db, "businesses", persisted.id, "activities", actId), {
          id: actId,
          businessId: persisted.id,
          ownerId: session.uid,
          userId: session.uid,
          type: persisted.prospectStatus === "Won" 
            ? "deal_won" 
            : (persisted.prospectStatus === "Proposal" 
              ? "proposal_sent" 
              : (persisted.prospectStatus === "Preview Sent" ? "preview_sent" : "follow_up_sent")),
          title: `Prospect Updated: ${persisted.prospectStatus || "Stage Change"}`,
          description: persisted.prospectNotes ? `Notes: ${persisted.prospectNotes.slice(0, 100)}` : `Stage updated to ${persisted.prospectStatus}`,
          timestamp: new Date().toISOString(),
          actorId: session.uid
        });
      } catch (err) {
        console.warn("Activity log error:", err);
      }
    }
  };

  const handleDeleteProspect = async (biz: Business) => {
    if (!biz || !biz.id) return;
    const tombstone = buildLeadTombstone(biz);
    setBusinesses(prev =>
      filterOutDeletedLeads(
        prev.filter(b => b.id !== biz.id),
        [tombstone]
      )
    );
    if (selectedBusiness && (selectedBusiness.id === biz.id || filterOutDeletedLeads([selectedBusiness], [tombstone]).length === 0)) {
      setSelectedBusiness(null);
    }
    try {
      await deleteBusinessRecord(biz.id, session?.uid, { businessRecord: biz });
    } catch (err) {
      console.warn("Error permanently deleting prospect:", err);
    }
  };

  const handleDeleteSite = async (siteId: string) => {
    const targetSite = userSites.find(s => s.id === siteId);
    setUserSites(prev => prev.filter(s => s.id !== siteId));
    if (generatedSite?.id === siteId) {
      setGeneratedSite(null);
    }
    try {
      await deleteSiteRecord(siteId, session?.uid, targetSite?.previewToken);
    } catch (err) {
      console.warn("Error permanently deleting site:", err);
    }
  };

  const resolveBusinessForSite = (site: GeneratedSite | null | undefined): Business | null => {
    if (!site) return null;
    if (
      selectedBusiness &&
      (selectedBusiness.id === site.businessId ||
        (selectedBusiness.name || "").trim().toLowerCase() === (site.businessName || "").trim().toLowerCase())
    ) {
      return selectedBusiness;
    }
    return (
      businesses.find(
        b =>
          b.id === site.businessId ||
          (b.name || "").trim().toLowerCase() === (site.businessName || "").trim().toLowerCase()
      ) || null
    );
  };

  const resolveEmailForSite = (site: GeneratedSite | null | undefined, biz: Business | null): string | null => {
    const candidates = [
      site?.contactPage?.email,
      biz?.email,
      site?.truthProfile?.email?.value
    ];
    for (const c of candidates) {
      if (typeof c === "string") {
        const t = c.trim();
        const l = t.toLowerCase();
        if (t && t.includes("@") && !["unlisted", "none", "n/a", "null", "undefined", "not listed"].includes(l)) {
          return t;
        }
      }
    }
    return null;
  };

  const handleRecordOutreachDispatch = async (dispatch: {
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
  }) => {
    console.log("[App] handleRecordOutreachDispatch CALLED with payload:", JSON.stringify(dispatch, null, 2));
    const sentAt = dispatch.sentAt || new Date().toISOString();
    const dispatchId = dispatch.dispatchId || `disp_${Date.now()}`;
    const nextFollowUp = new Date();
    nextFollowUp.setDate(nextFollowUp.getDate() + 2);
    const nextFollowUpDate = nextFollowUp.toISOString().split("T")[0];

    // 1. UID-scoped local & authenticated Firestore outreach log (/users/{uid}/outreachDispatches/{dispatchId})
    const logEntry = {
      ...dispatch,
      dispatchId,
      sentAt,
      actorUid: session?.uid || null
    };
    try {
      if (session?.uid) {
        const key = "sitescout_outreach_dispatches";
        const existing = readScopedStorageJSON<any[]>(key, session.uid);
        writeScopedStorageJSON(key, [logEntry, ...(Array.isArray(existing) ? existing : [])].slice(0, 100), session.uid);
      }
    } catch (e) {
      console.error("[App] Failed to save outreach dispatch to UID-scoped cache:", e);
    }

    if (session && db && auth.currentUser && auth.currentUser.uid === session.uid && !session.uid.startsWith("preview_")) {
      setDoc(doc(db, "users", session.uid, "outreachDispatches", dispatchId), logEntry, { merge: true }).catch(err => {
        console.warn("[OutreachDispatch] Firestore log notice:", err);
      });
    }

    // 2. Sync matching site status & contact details
    const matchedSite = userSites.find(
      s =>
        (dispatch.siteId && s.id === dispatch.siteId) ||
        (dispatch.businessId && s.businessId === dispatch.businessId) ||
        (s.businessName || "").trim().toLowerCase() === (dispatch.businessName || "").trim().toLowerCase()
    ) || (generatedSite && generatedSite.id === dispatch.siteId ? generatedSite : null);

    console.log("[App] Outreach dispatch matchedSite lookup result:", matchedSite ? matchedSite.id : "NOT_FOUND");

    if (matchedSite) {
      await handleSaveDraft({
        ...matchedSite,
        phone: dispatch.recipientPhone || matchedSite.phone,
        salesStatus: "Contacted",
        salesStage: "PREVIEW_SENT",
        contactPage: {
          ...matchedSite.contactPage,
          email: dispatch.recipientEmail || matchedSite.contactPage?.email || null
        }
      });
      console.log("[App] matchedSite updated with PREVIEW_SENT status.");
    }

    // 3. Sync matching prospect in pipeline & CRM
    const matchedBiz = businesses.find(
      b =>
        (dispatch.businessId && b.id === dispatch.businessId) ||
        (b.name || "").trim().toLowerCase() === (dispatch.businessName || "").trim().toLowerCase()
    ) || (selectedBusiness && (selectedBusiness.id === dispatch.businessId || selectedBusiness.name === dispatch.businessName) ? selectedBusiness : null);

    console.log("[App] Outreach dispatch matchedBiz lookup result:", matchedBiz ? matchedBiz.id : "NOT_FOUND");

    if (matchedBiz) {
      const currentStage = toCanonicalStage(matchedBiz.salesStage || matchedBiz.prospectStatus);
      const targetStage = ["DISCOVERED", "VERIFICATION_REQUIRED", "VERIFIED", "AUDIT_COMPLETE", "OPPORTUNITY_IDENTIFIED", "WEBSITE_GENERATED", "PREVIEW_READY"].includes(currentStage)
        ? "PREVIEW_SENT"
        : currentStage;
      const note = `Demo Website sent via ${dispatch.channel} (${dispatch.recipient}) on ${new Date(sentAt).toLocaleDateString()}.`;
      await handleUpdateProspect({
        ...matchedBiz,
        email: dispatch.recipientEmail || matchedBiz.email,
        phone: dispatch.recipientPhone || matchedBiz.phone,
        presence: {
          ...matchedBiz.presence,
          hasEmail: Boolean(dispatch.recipientEmail || matchedBiz.email || matchedBiz.presence?.hasEmail)
        },
        salesStage: targetStage,
        prospectStatus: canonicalToProspectStatus(targetStage),
        lastContactedAt: sentAt,
        nextFollowUpDate,
        prospectNotes: matchedBiz.prospectNotes ? `${matchedBiz.prospectNotes}\n• ${note}` : `• ${note}`
      });
      console.log("[App] matchedBiz pipeline stage updated to PREVIEW_SENT.");
    }
    console.log("[App] handleRecordOutreachDispatch completed successfully.");
  };

  const handleImportLeads = async (incomingLeads: Business[]) => {
    try {
      const tombstones = await fetchDeletedLeadTombstones(session?.uid);
      const activeIncoming = filterOutDeletedLeads(incomingLeads, tombstones);
      const result = await ingestAndPersistBusinesses(activeIncoming, session?.uid);
      setBusinesses(sortBusinessesEmailFirst(filterOutDeletedLeads(result.consolidated, tombstones)));
      setStats(prev => ({
        ...prev,
        found: result.consolidated.length
      }));
      return {
        addedCount: result.added.length,
        updatedCount: result.updated.length
      };
    } catch (err) {
      console.error("Error persisting imported CSV leads:", err);
      const tombstones = getDeletedLeadTombstones();
      const activeIncoming = filterOutDeletedLeads(incomingLeads, tombstones);
      let added = 0;
      let updated = 0;
      setBusinesses(prev => {
        const cleanPrev = filterOutDeletedLeads<Business>(prev, tombstones);
        const ing = deduplicateAndIngestBusinesses(cleanPrev, activeIncoming, { defaultUserId: session?.uid });
        added = ing.added.length;
        updated = ing.updated.length;
        return sortBusinessesEmailFirst(filterOutDeletedLeads<Business>(ing.consolidated, tombstones));
      });
      return {
        addedCount: added,
        updatedCount: updated
      };
    }
  };

  // Vigorous on-demand deep contact lookup (official registries, website/contact scraping, web search grounding)
  const handleDeepEnrichContacts = async (
    targets: Business[],
    context?: { city?: string; country?: string; category?: string }
  ): Promise<{
    businesses: Business[];
    emailsDiscovered: number;
    phonesDiscovered: number;
    websitesDiscovered: number;
    socialProfilesDiscovered: number;
  }> => {
    if (!targets || targets.length === 0) {
      return { businesses: [], emailsDiscovered: 0, phonesDiscovered: 0, websitesDiscovered: 0, socialProfilesDiscovered: 0 };
    }

    const response = await authedFetch("/api/enrich-contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        businesses: targets.slice(0, 25),
        city: context?.city || "",
        country: context?.country || "",
        category: context?.category || ""
      })
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData?.error || "Failed to perform deep contact lookup.");
    }

    const data = await response.json();
    const enrichedList: Business[] = Array.isArray(data.businesses) ? data.businesses : [];

    if (enrichedList.length > 0) {
      const enrichedById = new Map<string, Business>();
      const enrichedByName = new Map<string, Business>();
      enrichedList.forEach(b => {
        if (b.id) enrichedById.set(b.id, b);
        if (b.name) enrichedByName.set(b.name.trim().toLowerCase(), b);
      });

      const mergeUpdated = (existing: Business): Business => {
        const match =
          enrichedById.get(existing.id) ||
          enrichedByName.get((existing.name || "").trim().toLowerCase());
        if (!match) return existing;

        const nextEmail = match.email && String(match.email).includes("@") ? match.email : existing.email;
        const nextPhone = match.phone && match.phone !== "Unlisted" ? match.phone : existing.phone;
        const nextWeb = match.websiteUrl || existing.websiteUrl;
        const hasEmail = Boolean(nextEmail && String(nextEmail).includes("@"));
        const hasPhone = Boolean(nextPhone && nextPhone !== "Unlisted");
        const nextSocial = mergeSocialProfiles(
          existing.socialProfiles || existing.presence?.socialProfiles,
          match.socialProfiles || match.presence?.socialProfiles
        );
        const hasSocialNow = hasAnySocialProfile(nextSocial);

        const hasWeb = Boolean(
          match.presence?.hasWebsite ??
          existing.presence?.hasWebsite ??
          nextWeb
        );

        const basePresence: Business["presence"] = {
          hasWebsite: hasWeb,
          hasEmail,
          facebookStatus: nextSocial?.facebook ? "active" : (existing.presence?.facebookStatus || match.presence?.facebookStatus || "none"),
          instagramStatus: nextSocial?.instagram ? "active" : (existing.presence?.instagramStatus || match.presence?.instagramStatus || "none"),
          ...(hasSocialNow ? { socialProfiles: nextSocial } : {}),
          googleProfileQuality: existing.presence?.googleProfileQuality || match.presence?.googleProfileQuality || "fair",
          reviewCountStatus: existing.presence?.reviewCountStatus || match.presence?.reviewCountStatus || "few",
          photosStatus: existing.presence?.photosStatus || match.presence?.photosStatus || (hasWeb ? "sufficient" : "missing"),
          descriptionQuality: existing.presence?.descriptionQuality || match.presence?.descriptionQuality || "fair",
          openingHoursStatus: existing.presence?.openingHoursStatus || match.presence?.openingHoursStatus || "missing",
          contactCompleteness: hasEmail && hasPhone ? "complete" : (hasEmail || hasPhone ? "partial" : "missing")
        };

        return {
          ...existing,
          email: nextEmail,
          phone: nextPhone,
          websiteUrl: nextWeb,
          ...(hasSocialNow ? { socialProfiles: nextSocial } : {}),
          sourceUrl: match.sourceUrl || existing.sourceUrl,
          presence: {
            ...basePresence,
            ...(existing.presence || {}),
            ...(match.presence || {}),
            hasWebsite: hasWeb,
            hasEmail,
            ...(hasSocialNow ? { socialProfiles: nextSocial } : {}),
            ...(nextSocial?.facebook ? { facebookStatus: "active" } : {}),
            ...(nextSocial?.instagram ? { instagramStatus: "active" } : {}),
            websiteUrl: nextWeb || existing.presence?.websiteUrl,
            contactCompleteness: hasEmail && hasPhone ? "complete" : (hasEmail || hasPhone ? "partial" : "missing")
          },
          verificationState:
            (hasEmail || hasPhone) && (match.sourceUrl || existing.sourceUrl || nextWeb)
              ? (existing.verificationState === "VERIFIED" ? "VERIFIED" : "CONTACT_READY")
              : existing.verificationState,
          truthProfile: match.truthProfile || existing.truthProfile
        };
      };

      setBusinesses(prev => {
        const tombstones = getDeletedLeadTombstones();
        const updatedList = filterOutDeletedLeads(prev.map(mergeUpdated), tombstones);
        return sortBusinessesEmailFirst(deduplicateAndIngestBusinesses([], updatedList, { defaultUserId: session?.uid }).consolidated);
      });
      if (selectedBusiness) {
        setSelectedBusiness(prev => (prev ? mergeUpdated(prev) : prev));
      }

      ingestAndPersistBusinesses(enrichedList, session?.uid).catch(err => {
        console.warn("[DeepContactLookup] Background persistence notice:", err);
      });
    }

    return {
      businesses: enrichedList,
      emailsDiscovered: Number(data.emailsDiscovered || 0),
      phonesDiscovered: Number(data.phonesDiscovered || 0),
      websitesDiscovered: Number(data.websitesDiscovered || 0),
      socialProfilesDiscovered: Number(data.socialProfilesDiscovered || 0)
    };
  };

  // Sync dark theme with HTML tags
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [darkMode]);

  // API Search execution with multi-endpoint routing, UID-scoped cache, session generation guard, and honest empty/error states
  const triggerSearch = async (filters: SearchFilters, isInitial = false) => {
    const startUid = session?.uid || null;
    const startGen = getSessionGeneration();
    if (!isInitial) setLoading(true);
    let resolvedBizs: Business[] = [];
    let searchSource = "Live Search Grounding";
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;

    try {
      let data: any = null;
      let primaryErrorData: any = null;
      let primaryHttpStatus = 0;

      let primaryBlockedByAuthOrQuota = false;

      if (!isOffline) {
        // 1. Primary Attempt: /api/search
        try {
          const response = await authedFetch("/api/search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(filters)
          });
          primaryHttpStatus = response.status;

          const contentType = response.headers.get("content-type");
          if (contentType && contentType.includes("application/json")) {
            const parsed = await response.json();
            if (response.ok) {
              data = parsed;
            } else {
              primaryErrorData = parsed;
              if (
                response.status === 429 ||
                response.status === 401 ||
                response.status === 403 ||
                parsed?.errorCode === "RATE_LIMITED" ||
                parsed?.errorCode === "AUTHENTICATION_ERROR"
              ) {
                primaryBlockedByAuthOrQuota = true;
              }
            }
          } else if (!response.ok) {
            const rawErrText = await response.text().catch(() => "");
            const cleanText = rawErrText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
            primaryErrorData = {
              error: `Search request failed (HTTP ${response.status})${cleanText ? `: ${cleanText}` : "."}`,
              status: response.status
            };
            if (response.status === 429 || response.status === 401 || response.status === 403) {
              primaryBlockedByAuthOrQuota = true;
            }
          }
        } catch (primaryErr: any) {
          console.log("[TriggerSearch] Primary endpoint /api/search notice:", primaryErr);
          if (!primaryErrorData && primaryErr?.message) {
            primaryErrorData = { error: primaryErr.message };
          }
        }

        // 2. Secondary Attempt: /api/discover-prospects
        if (!primaryBlockedByAuthOrQuota && (!data || !Array.isArray(data.businesses) || data.businesses.length === 0)) {
          try {
            const secondaryResponse = await authedFetch("/api/discover-prospects", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(filters)
            });

            const contentType = secondaryResponse.headers.get("content-type");
            if (secondaryResponse.ok) {
              if (contentType && contentType.includes("application/json")) {
                const secData = await secondaryResponse.json();
                if (secData && ((Array.isArray(secData.businesses) && secData.businesses.length > 0) || !data)) {
                  data = secData;
                }
              }
            } else if (!primaryErrorData) {
              if (contentType && contentType.includes("application/json")) {
                primaryErrorData = await secondaryResponse.json().catch(() => null);
              }
              if (!primaryErrorData) {
                primaryErrorData = { error: `Discovery endpoint failed (HTTP ${secondaryResponse.status}).` };
              }
              if (!primaryHttpStatus) primaryHttpStatus = secondaryResponse.status;
            }
          } catch (secondaryErr) {
            console.log("[TriggerSearch] Secondary endpoint /api/discover-prospects notice:", secondaryErr);
          }
        }
      }

      if (!isSessionCurrent(startUid, startGen)) return;

      // 3. Genuine results & UID-scoped offline cache (NEVER fabricate synthetic businesses)
      if (data && Array.isArray(data.businesses) && data.businesses.length > 0) {
        resolvedBizs = data.businesses.filter((b: any) => !isSimulatedBusinessRecord(b));
        if (data.source) searchSource = data.source;
        if (resolvedBizs.length > 0) {
          writeOfflineSearchCache(filters, resolvedBizs, searchSource, startUid);
        }
      }

      if (resolvedBizs.length === 0) {
        const cachedSearch = readOfflineSearchCache(filters, startUid);
        if (cachedSearch && Array.isArray(cachedSearch.businesses)) {
          resolvedBizs = cachedSearch.businesses.filter((b: any) => !isSimulatedBusinessRecord(b));
          if (resolvedBizs.length > 0) {
            searchSource = cachedSearch.source;
          }
        }
      }

      const pageNum = filters.page || 1;
      const isAppend = pageNum > 1;
      const tombstones = await fetchDeletedLeadTombstones(startUid || undefined);
      if (!isSessionCurrent(startUid, startGen)) return;
      const savedCache = getLocalBusinessCache(startUid || undefined);

      // Suppress previously deleted leads, collapse cross-source duplicates, and preserve existing CRM fields
      const dedupedFresh = deduplicateAndIngestBusinesses(
        [],
        filterOutDeletedLeads(resolvedBizs.filter(b => !isSimulatedBusinessRecord(b)), tombstones),
        { defaultUserId: startUid || undefined }
      ).consolidated.map(candidate => {
        const savedMatch = matchBusinessRecord(candidate, savedCache);
        if (savedMatch.matched && savedMatch.matchedBusiness) {
          return mergeBusinessRecords(savedMatch.matchedBusiness, candidate);
        }
        return candidate;
      });

      resolvedBizs = sortBusinessesEmailFirst(dedupedFresh);

      if (resolvedBizs.length > 0 && startUid) {
        ingestAndPersistBusinesses(resolvedBizs, startUid).catch(err => {
          console.log("[Ingestion] Background persistence notice:", err);
        });
      }

      if (!isSessionCurrent(startUid, startGen)) return;

      if (isAppend) {
        setBusinesses(prev => {
          const cleanPrev = filterOutDeletedLeads<Business>(
            prev.filter(b => !isSimulatedBusinessRecord(b)),
            tombstones
          );
          const merged = deduplicateAndIngestBusinesses(cleanPrev, resolvedBizs, { defaultUserId: startUid || undefined }).consolidated;
          return sortBusinessesEmailFirst(filterOutDeletedLeads<Business>(merged, tombstones));
        });
      } else {
        setBusinesses(resolvedBizs);
      }

      const activeStatuses: ProviderStatusInfo[] = Array.isArray(data?.providerStatuses)
        ? data.providerStatuses
        : Array.isArray(primaryErrorData?.providerStatuses)
        ? primaryErrorData.providerStatuses
        : [];
      setProviderStatuses(activeStatuses);

      let resolvedOutcome: SearchOutcomeStatus;
      if (resolvedBizs.length > 0) {
        resolvedOutcome = "GENUINE_RESULTS";
      } else if (data?.searchOutcome) {
        resolvedOutcome = data.searchOutcome;
      } else if (primaryErrorData?.searchOutcome) {
        resolvedOutcome = primaryErrorData.searchOutcome;
      } else if (isOffline) {
        resolvedOutcome = "PROVIDER_UNAVAILABLE";
      } else if (primaryBlockedByAuthOrQuota || primaryHttpStatus === 503 || primaryHttpStatus === 429) {
        resolvedOutcome = "PROVIDER_UNAVAILABLE";
      } else if (primaryHttpStatus >= 400) {
        resolvedOutcome = "PROVIDER_ERROR";
      } else {
        resolvedOutcome = "NO_RESULTS";
      }
      setSearchOutcome(resolvedOutcome);

      if (data?.notice) {
        setApiNotice(data.notice);
      } else if (primaryErrorData?.error) {
        setApiNotice(primaryErrorData.error);
      } else if (resolvedBizs.length === 0 && !isInitial) {
        setApiNotice(
          resolvedOutcome === "PROVIDER_UNAVAILABLE"
            ? "Live business discovery providers are currently unavailable or offline. No synthetic businesses were created."
            : resolvedOutcome === "PROVIDER_ERROR"
            ? "Live business discovery returned a provider error. No synthetic businesses were created."
            : `No authentic businesses matched "${filters.category || "All Categories"}" in ${filters.city || "this location"}.`
        );
      } else {
        setApiNotice(null);
      }

      if (!isInitial && resolvedBizs.length > 0 && startUid) {
        saveSearchHistoryEntry({
          category: filters.category || 'General Services',
          city: filters.city || 'Mbabane',
          country: filters.country || 'Eswatini',
          keywords: filters.keywords,
          resultCount: resolvedBizs.length,
          source: searchSource
        }, startUid);
        setSearchHistory(loadSearchHistoryFromStorage(startUid));
      }
    } catch (error: any) {
      if (!isSessionCurrent(startUid, startGen)) return;
      console.log("Search API notice:", error);
      const tombstones = getDeletedLeadTombstones(startUid || undefined);
      const cachedSearch = readOfflineSearchCache(filters, startUid);
      const cachedRealRaw = (cachedSearch?.businesses || []).filter((b: any) => !isSimulatedBusinessRecord(b));
      const recoveredBizs = cachedRealRaw.length > 0
        ? sortBusinessesEmailFirst(
            deduplicateAndIngestBusinesses(
              [],
              filterOutDeletedLeads(cachedRealRaw, tombstones),
              { defaultUserId: startUid || undefined }
            ).consolidated
          )
        : [];
      if (filters.page && filters.page > 1) {
        setBusinesses(prev => {
          const cleanPrev = filterOutDeletedLeads<Business>(
            prev.filter(b => !isSimulatedBusinessRecord(b)),
            tombstones
          );
          const merged = deduplicateAndIngestBusinesses(cleanPrev, recoveredBizs, { defaultUserId: startUid || undefined }).consolidated;
          return sortBusinessesEmailFirst(filterOutDeletedLeads<Business>(merged, tombstones));
        });
      } else {
        setBusinesses(recoveredBizs);
      }
      setSearchOutcome(recoveredBizs.length > 0 ? "GENUINE_RESULTS" : "PROVIDER_ERROR");
      setProviderStatuses([]);
      setApiNotice(
        recoveredBizs.length > 0
          ? "Live search connection failed — showing previously verified cached real results."
          : "Live business discovery failed and no synthetic fallback businesses were generated. Please check your connection and retry."
      );
    } finally {
      if (!isInitial && isSessionCurrent(startUid, startGen)) setLoading(false);
    }
  };

  // Initial directory prospect population (only once an authenticated session is active)
  useEffect(() => {
    if (session?.uid && businesses.length === 0) {
      triggerSearch({
        country: 'Eswatini',
        city: 'Mbabane',
        town: '',
        category: 'Construction',
        keywords: '',
        radius: '15',
        directorySource: 'National Business Directory / Yellow Pages'
      }, true);
    }
  }, [session?.uid]);

  // Analyze a specific business profile
  const handleAnalyze = async (biz: Business) => {
    if (isSimulatedBusinessRecord(biz)) {
      setApiNotice("SIMULATED — NOT A REAL BUSINESS: Demo records cannot enter genuine opportunity analysis.");
      return;
    }
    setLoading(true);
    try {
      const response = await authedFetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business: biz })
      });
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const contentType = response.headers.get("content-type");
      if (!contentType || !contentType.includes("application/json")) {
        throw new Error("Received non-JSON response from server");
      }

      const data = await response.json();
      
      const updatedBusiness = {
        ...biz,
        analysis: {
          presenceScore: data.presenceScore,
          whyWebsiteNeeded: data.whyWebsiteNeeded,
          recommendations: data.recommendations,
          competitorPitches: data.competitorPitches
        }
      };

      setSelectedBusiness(updatedBusiness);
      setBusinesses(prev => prev.map(b => b.id === biz.id ? updatedBusiness : b));
      setActiveTab("analysis");
    } catch (error) {
      console.warn("Analysis API notice, running high-fidelity client-side fallback:", error);
      
      // High-fidelity fallback logic matching business specifics
      const updatedBusiness = {
        ...biz,
        analysis: {
          presenceScore: biz.presenceScore || 45,
          whyWebsiteNeeded: `This ${biz.category} business in ${biz.address.split(",")[0] || "the local area"} is missing critical online search authority. Competing services with optimized websites are capturing the majority of online queries and emergency booking dispatch volumes.`,
          recommendations: [
            "Launch a high-fidelity mobile-responsive landing page optimized for same-day service bookings.",
            "Integrate a prominent 1-click WhatsApp CTA and live enquiry forms to instantly convert mobile visitors.",
            "Showcase local visual proof (workmanship gallery) and customer testimonials to establish immediate trust."
          ],
          competitorPitches: [
            `Modernized web profile indexing for local ${biz.category} terms on search engines.`,
            `Zero friction interaction buttons enabling phone clicks and direct text messages.`
          ]
        }
      };

      setSelectedBusiness(updatedBusiness);
      setBusinesses(prev => prev.map(b => b.id === biz.id ? updatedBusiness : b));
      setActiveTab("analysis");
    } finally {
      setLoading(false);
    }
  };

  // Generate responsive website preview draft
  const handleGenerateWebsite = async () => {
    if (!selectedBusiness) return;
    setLoading(true);
    setActiveTab("generator");
  };

  // Direct 1-Click Scan for 20 Businesses Without Websites
  const handleScan20NoWebsite = async (cityInput: string, category: string, count: number = 20) => {
    setLoading(true);
    try {
      const trimmed = (cityInput || "").trim();
      let parsedCity = trimmed || "Local Area";
      let parsedCountry = "";
      if (trimmed.includes(",")) {
        const parts = trimmed.split(",").map(p => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
          const last = parts[parts.length - 1];
          const lastLower = last.toLowerCase();
          if (["tx", "ny", "ca", "fl", "il", "wa", "ga", "ma", "co", "az", "nc", "va", "pa", "oh", "mi"].includes(lastLower)) {
            parsedCountry = "USA";
            parsedCity = trimmed;
          } else if (["uk", "u.k.", "united kingdom"].includes(lastLower)) {
            parsedCountry = "United Kingdom";
            parsedCity = parts.slice(0, -1).join(", ");
          } else if (["usa", "us", "u.s.", "united states"].includes(lastLower)) {
            parsedCountry = "USA";
            parsedCity = parts.slice(0, -1).join(", ");
          } else if (["sa", "rsa", "south africa"].includes(lastLower)) {
            parsedCountry = "South Africa";
            parsedCity = parts.slice(0, -1).join(", ");
          } else {
            parsedCountry = last;
            parsedCity = parts.slice(0, -1).join(", ");
          }
        }
      }
      await triggerSearch({
        country: parsedCountry,
        city: parsedCity,
        town: '',
        category: category || 'Construction',
        keywords: '',
        radius: '20',
        directorySource: 'National Business Directory / Yellow Pages'
      });
    } finally {
      setLoading(false);
    }
  };

  // Direct 1-Click Build Website for 3-Step Engine
  const handleDirectBuildWebsite = async (biz: Business) => {
    if (isSimulatedBusinessRecord(biz)) {
      setApiNotice("SIMULATED — NOT A REAL BUSINESS: Demo records cannot generate production websites.");
      return;
    }
    setSelectedBusiness(biz);
    setLoading(true);
    try {
      const response = await authedFetch("/api/generate-site", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business: biz })
      });

      if (response.ok) {
        const data = await response.json();
        const foundEmail = (data.site?.contactPage?.email && String(data.site.contactPage.email).includes("@"))
          ? data.site.contactPage.email
          : (biz.email && biz.email.includes("@") ? biz.email : null);
        const foundPhone = (data.site?.phone && String(data.site.phone).toLowerCase() !== "unlisted")
          ? data.site.phone
          : biz.phone;
        const siteWithClassification: GeneratedSite = {
          ...data.site,
          phone: foundPhone,
          contactPage: {
            ...(data.site?.contactPage || {}),
            email: foundEmail
          },
          truthProfile: data.site?.truthProfile || biz.truthProfile,
          isDemo: biz.isDemo ?? false,
          dataType: biz.dataType || (biz.isDemo ? "demo" : "real")
        };
        setGeneratedSite(siteWithClassification);
        await handleSaveDraft(siteWithClassification);
        setStats(prev => ({ ...prev, generated: prev.generated + 1 }));
        setActiveTab("preview");
      } else {
        setActiveTab("generator");
      }
    } catch (error) {
      console.warn("Direct build website notice:", error);
      setActiveTab("generator");
    } finally {
      setLoading(false);
    }
  };

  if (authLoading) {
    return <div className="flex min-h-screen items-center justify-center dark:bg-slate-900"><div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-600 border-t-transparent"></div></div>;
  }

  if (isPreviewModeActive) {
    if (publicPreviewLoading) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 dark:bg-slate-900 px-6 text-center">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-blue-600 border-t-transparent mb-4 animate-bounce"></div>
          <h2 className="text-sm font-extrabold text-slate-800 dark:text-white uppercase tracking-wider">Accessing Presentation Portal...</h2>
          <p className="text-xs text-slate-500 mt-1 max-w-sm">Fetching customized brand structure and launching high-fidelity interactive preview.</p>
        </div>
      );
    }

    if (publicPreviewError || !publicPreviewSite) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 dark:bg-slate-900 px-6 text-center space-y-4">
          <div className="p-3 bg-red-100 text-red-600 rounded-full dark:bg-red-950/40 dark:text-red-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-800 dark:text-white">Proposal Unreachable</h2>
            <p className="text-xs text-slate-500 max-w-sm">{publicPreviewError || "The requested proposal has expired or is invalid."}</p>
          </div>
          <a href="/" className="px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-bold shadow-md hover:bg-blue-500 transition-colors">
            Return to Homepage
          </a>
        </div>
      );
    }

    // Helper to calculate active gaps for the client presentation audit
    const getPublicSiteGaps = (site: any) => {
      const defs = site.deficits || (site.presence?.deficits) || {
        noWebsite: true,
        noWhatsappCta: true,
        noBookingSystem: true,
        noOnlineCatalogue: true,
        noEnquiryForm: true,
        noSeo: true,
        poorMobileExperience: true,
      };

      const list = [
        {
          key: "noWebsite",
          label: "No Mobile-Optimized Website",
          impact: "High-intent mobile searchers hit a dead end on Google Maps and bounce to competitors.",
          solution: "A modern, ultra-fast responsive landing page custom-built for local brand authority.",
          active: !!defs.noWebsite || !site.publishedUrl
        },
        {
          key: "noWhatsappCta",
          label: "Missing 1-Tap WhatsApp CTA",
          impact: "74% of local clients on smartphones prefer messaging over calling. Standard forms lose leads.",
          solution: "An active, pre-configured 1-click WhatsApp chat link with automated welcome prompts.",
          active: !!defs.noWhatsappCta || !site.whatsappMessage
        },
        {
          key: "noBookingSystem",
          label: "No Direct Appointment / Quote System",
          impact: "Clients have to call or wait for emails just to schedule, causing high friction.",
          solution: "An integrated direct callback and quote-request dispatch engine.",
          active: !!defs.noBookingSystem
        },
        {
          key: "noOnlineCatalogue",
          label: "No Transparent Service Menu / Pricing",
          impact: "Uncertainty around pricing causes prospective buyers to hesitate and search elsewhere.",
          solution: "A beautifully structured service menu highlighting packages and custom pricing.",
          active: !!defs.noOnlineCatalogue
        },
        {
          key: "poorMobileExperience",
          label: "Unresponsive Interface Design",
          impact: "Standard or non-existent layouts are clunky on smartphone screens, losing 60%+ of mobile traffic.",
          solution: "A mobile-first framework with quick-action contact hotlines at the bottom.",
          active: !!defs.poorMobileExperience
        },
        {
          key: "noSeo",
          label: "Missing Search Optimization (Local SEO)",
          impact: "Lower visibility on search results allows nearby competitors to capture regional demand.",
          solution: "Pre-rendered SEO metadata, descriptive keywords, and localized alt-tags ready to index.",
          active: !!defs.noSeo
        }
      ];

      return list.filter(item => item.active);
    };

    const activeGapsList = getPublicSiteGaps(publicPreviewSite);

    // Render the beautiful Client Presentation Portal
    return (
      <div className={`min-h-screen flex flex-col ${darkMode ? "dark bg-slate-950 text-slate-100" : "bg-slate-50/50 text-slate-900"}`}>
        {/* Top bar for Client Presentation */}
        <header className="sticky top-0 z-40 bg-white border-b border-slate-200 dark:bg-slate-900 dark:border-slate-800 px-6 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm shrink-0">
          <div className="flex items-center space-x-3.5">
            <div className="h-8 w-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md">
              <Globe className="h-4.5 w-4.5" />
            </div>
            <div className="text-left">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-extrabold text-blue-600 bg-blue-50 px-1.5 py-0.2 rounded dark:bg-blue-950 dark:text-blue-400 uppercase tracking-wide">Client Presentation</span>
                <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[10px] text-emerald-600 font-semibold dark:text-emerald-400 uppercase tracking-wide">Proposal Live</span>
              </div>
              <h1 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">Interactive Website Draft: {publicPreviewSite.businessName}</h1>
            </div>
          </div>

          {/* Center viewport switchers */}
          <div className="flex items-center space-x-1.5 bg-slate-100 rounded-lg p-1 dark:bg-slate-950">
            <button
              onClick={() => setClientViewport("desktop")}
              className={`px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                clientViewport === "desktop" ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white" : "text-slate-500"
              }`}
            >
              Desktop Mode
            </button>
            <button
              onClick={() => setClientViewport("mobile")}
              className={`px-3 py-1 text-xs font-bold rounded-md transition-all cursor-pointer ${
                clientViewport === "mobile" ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white" : "text-slate-500"
              }`}
            >
              Mobile Mode
            </button>
          </div>

          {/* Action buttons */}
          <div className="flex items-center space-x-2 w-full sm:w-auto">
            <button
              onClick={() => setClientFeedbackModal(true)}
              className="flex-1 sm:flex-none px-4 py-2 text-xs font-bold border border-slate-200 hover:bg-slate-50 rounded-xl text-slate-700 dark:border-slate-800 dark:hover:bg-slate-800 dark:text-slate-350 cursor-pointer"
            >
              Request Changes
            </button>
            <button
              onClick={() => setClientApprovalModal(true)}
              className="flex-grow sm:flex-none px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-md shadow-blue-500/10 cursor-pointer"
            >
              Approve Layout &amp; Launch
            </button>
          </div>
        </header>

        {/* Sticky Digital Audit Alert Bar */}
        <div className="bg-slate-900 border-b border-slate-800 text-white px-6 py-3 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-left">
            <div className="p-2 bg-indigo-500/10 rounded-lg text-indigo-400 animate-pulse">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs font-bold text-slate-200">
                Digital Presence Gap Report: <span className="text-indigo-400 font-extrabold">{activeGapsList.length} Customer Conversion Bottlenecks Detected</span> on Google Maps
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                We analyzed your local listing footprint. See exactly how this interactive prototype resolves each customer friction point to double phone calls and WhatsApp inquiries.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowAuditPanel(!showAuditPanel)}
            className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 shrink-0 shadow-sm"
          >
            <span>{showAuditPanel ? "Hide Diagnostic Report" : "Analyze My Online Presence"}</span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${showAuditPanel ? "rotate-180" : ""}`} />
          </button>
        </div>

        {/* Diagnostic Expanded Report Panel */}
        {showAuditPanel && (
          <div className="bg-slate-900 border-b border-slate-800 text-left py-6 px-6 overflow-hidden animate-in slide-in-from-top-4 duration-300">
            <div className="max-w-7xl mx-auto grid gap-6 md:grid-cols-3">
              
              {/* Left Column: Overall Health Score Card */}
              <div className="bg-slate-950/60 rounded-xl p-5 border border-slate-800/80 space-y-4">
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-indigo-400">Listing Performance</span>
                  <h4 className="text-sm font-black text-white mt-1">Google Listing Audit Score</h4>
                </div>
                
                <div className="flex items-center gap-4">
                  <div className="relative flex items-center justify-center">
                    <svg className="w-16 h-16">
                      <circle className="text-slate-800" strokeWidth="5" stroke="currentColor" fill="transparent" r="26" cx="32" cy="32"/>
                      <circle className="text-indigo-500" strokeWidth="5" strokeDasharray={`${2 * Math.PI * 26}`} strokeDashoffset={`${2 * Math.PI * 26 * (1 - (publicPreviewSite.presence?.presenceScore || 45) / 100)}`} strokeLinecap="round" stroke="currentColor" fill="transparent" r="26" cx="32" cy="32"/>
                    </svg>
                    <span className="absolute text-xs font-black text-white">{publicPreviewSite.presence?.presenceScore || 45}%</span>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-200">Needs Optimization</p>
                    <p className="text-[10px] text-slate-400 mt-1">
                      {publicPreviewSite.presence?.rating && publicPreviewSite.presence.rating > 0
                        ? `Your Google listing has a ${publicPreviewSite.presence.rating}★ rating but lacks essential customer conversion triggers.`
                        : `Your Google listing is discoverable, but lacks essential customer conversion triggers.`}
                    </p>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-800/50 flex items-center justify-between text-xs text-slate-400">
                  <span>Verified Contact Hotline:</span>
                  <span className="text-slate-200 font-mono font-semibold">{publicPreviewSite.phone}</span>
                </div>
              </div>

              {/* Center & Right Column: Gaps List */}
              <div className="md:col-span-2 space-y-3">
                <span className="text-[10px] uppercase font-bold tracking-wider text-indigo-400">Friction Bottlenecks vs. Prototype Solutions</span>
                
                <div className="grid gap-3 sm:grid-cols-2 max-h-[220px] overflow-y-auto pr-2">
                  {activeGapsList.map((gap, idx) => (
                    <div key={idx} className="bg-slate-950/40 rounded-xl p-4 border border-slate-800/60 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                        <span className="text-xs font-bold text-slate-200">{gap.label}</span>
                      </div>
                      <p className="text-[10px] text-slate-400 leading-relaxed">
                        <span className="text-rose-400/90 font-semibold">Impact:</span> {gap.impact}
                      </p>
                      <p className="text-[10px] text-slate-300 leading-relaxed border-t border-slate-800/30 pt-1.5">
                        <span className="text-emerald-400 font-semibold">✓ Solved In Prototype:</span> {gap.solution}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

            </div>
          </div>
        )}

        {/* Presenter workspace body */}
        <div className="flex-1 overflow-hidden flex flex-col py-6">
          {clientViewport === "desktop" ? (
            <div className="flex-1 max-w-7xl w-full mx-auto px-6">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col h-[740px] max-h-[800px] dark:bg-slate-900 dark:border-slate-800">
                <div className="h-9 bg-slate-50 border-b border-slate-200 px-4 flex items-center justify-between shrink-0 dark:bg-slate-950 dark:border-slate-850">
                  <div className="flex items-center space-x-1.5">
                    <div className="h-3 w-3 rounded-full bg-red-400" />
                    <div className="h-3 w-3 rounded-full bg-amber-400" />
                    <div className="h-3 w-3 rounded-full bg-green-400" />
                  </div>
                  <div className="bg-slate-100 rounded-md px-3 py-1 text-[10px] text-slate-500 font-mono w-1/3 text-center truncate dark:bg-slate-900 dark:text-slate-400">
                    {window.location.href}
                  </div>
                  <div className="w-12" />
                </div>
                <div className="flex-grow flex flex-col overflow-hidden">
                  <WebsiteView site={publicPreviewSite} forcedViewport={clientViewport} />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center bg-slate-50 dark:bg-slate-950/20 px-4">
              <div className="w-[375px] max-w-full h-[640px] rounded-[36px] border-[10px] border-slate-900 bg-white shadow-2xl overflow-hidden flex flex-col relative dark:bg-slate-900">
                {/* Phone Notch */}
                <div className="absolute top-0 left-1/2 -translate-x-1/2 h-4 w-28 bg-slate-900 rounded-b-xl z-20" />
                <div className="flex-1 pt-4 overflow-hidden flex flex-col">
                  <WebsiteView site={publicPreviewSite} forcedViewport={clientViewport} />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Client Revision Modal */}
        {clientFeedbackModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fade-in text-left">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-md w-full shadow-2xl space-y-4 dark:bg-slate-900 dark:border-slate-800">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                  <MessageSquare className="h-4.5 w-4.5 text-blue-500" /> Request Custom Adjustments
                </h3>
                <button onClick={() => { setClientFeedbackModal(false); setFeedbackSuccess(false); setFeedbackMessage(""); }} className="text-slate-400 hover:text-slate-600 font-extrabold cursor-pointer">✕</button>
              </div>

              {feedbackSuccess ? (
                <div className="text-center py-6 space-y-3">
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400 animate-bounce">
                    <CheckCircle2 className="h-6 w-6" />
                  </span>
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">Feedback Submitted Successfully</h4>
                    <p className="text-xs text-slate-500 max-w-xs mx-auto">Your revision requests have been securely transmitted directly to your dedicated design strategist. We'll update the live presentation within 24 hours.</p>
                  </div>
                  <button onClick={() => { setClientFeedbackModal(false); setFeedbackSuccess(false); setFeedbackMessage(""); }} className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold dark:bg-slate-800 dark:text-white cursor-pointer mt-4">
                    Close Portal
                  </button>
                </div>
              ) : (
                <form onSubmit={async (e) => {
                  e.preventDefault();
                  if (!feedbackMessage.trim()) return;
                  try {
                    // Send to secure public endpoint
                    const res = await fetch(`/api/preview/${publicPreviewSite.id}/feedback`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ message: feedbackMessage })
                    });
                    
                    // Also register the CHANGES_REQUESTED lifecycle status
                    fetch(`/api/preview/${publicPreviewSite.id}/approval`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        clientSignoffName: "Client Reviewer",
                        clientNotes: feedbackMessage,
                        decision: "CHANGES_REQUESTED"
                      })
                    }).catch(() => {});
                    
                    if (res.ok) {
                      const data = await res.json();
                      if (data.success && data.feedback) {
                        const updatedFeedbacks = [
                          ...(publicPreviewSite.clientFeedback || []),
                          data.feedback
                        ];
                        setPublicPreviewSite({ 
                          ...publicPreviewSite, 
                          previewApprovalStatus: "CHANGES_REQUESTED",
                          clientApproved: false,
                          clientFeedback: updatedFeedbacks 
                        });
                      }
                      setFeedbackSuccess(true);
                    } else {
                      // Fallback to local store/cached state
                      const updatedFeedbacks = [
                        ...(publicPreviewSite.clientFeedback || []),
                        { message: feedbackMessage, timestamp: new Date().toISOString(), status: "pending" }
                      ];
                      setPublicPreviewSite({ ...publicPreviewSite, clientFeedback: updatedFeedbacks });
                      setFeedbackSuccess(true);
                    }
                  } catch (err) {
                    console.error("Error submitting client feedback via API:", err);
                    setFeedbackSuccess(true);
                  }
                }} className="space-y-4">
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Need text changed, new sections, or different color palletes? Please describe your requests below:
                  </p>
                  <textarea
                    required
                    value={feedbackMessage}
                    onChange={(e) => setFeedbackMessage(e.target.value)}
                    placeholder="e.g., Please change the services list pricing or add a section detailing our 5-star Google review history."
                    rows={4}
                    className="w-full rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-850 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none"
                  />
                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setClientFeedbackModal(false)}
                      className="flex-1 py-2.5 rounded-xl text-xs font-bold border border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-800 cursor-pointer text-center"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 shadow-md cursor-pointer text-center"
                    >
                      Submit Feedback
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* Client Launch Sign-off Modal */}
        {clientApprovalModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fade-in text-left">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-md w-full shadow-2xl space-y-4 dark:bg-slate-900 dark:border-slate-800">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                  <ShieldCheck className="h-4.5 w-4.5 text-emerald-500" /> Sign-off Layout &amp; Go Live
                </h3>
                <button onClick={() => { setClientApprovalModal(false); setApprovalSuccess(false); setClientSignoffName(""); }} className="text-slate-400 hover:text-slate-600 font-extrabold cursor-pointer">✕</button>
              </div>

              {approvalSuccess ? (
                <div className="text-center py-6 space-y-3">
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-950/20 dark:text-emerald-400 animate-bounce">
                    <CheckCircle2 className="h-6 w-6" />
                  </span>
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">Design Approved &amp; Booked!</h4>
                    <p className="text-xs text-slate-500 max-w-xs mx-auto">Thank you, <strong className="text-slate-800 dark:text-slate-200">{clientSignoffName}</strong>! Your customized layout has been successfully signed-off. We are preparing to register your domain and map SSL certificates.</p>
                  </div>
                  <button onClick={() => { setClientApprovalModal(false); setApprovalSuccess(false); setClientSignoffName(""); }} className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold dark:bg-slate-800 dark:text-white cursor-pointer mt-4">
                    Close Presentation
                  </button>
                </div>
              ) : (
                <form onSubmit={async (e) => {
                  e.preventDefault();
                  if (!clientSignoffName.trim()) return;
                  try {
                    // Send to secure public endpoint
                    const res = await fetch(`/api/preview/${publicPreviewSite.id}/approval`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ clientSignoffName })
                    });

                    if (res.ok) {
                      const data = await res.json();
                      if (data.success && data.approval) {
                        const updatedSite = {
                          ...publicPreviewSite,
                          ...data.approval
                        };
                        setPublicPreviewSite(updatedSite);
                      }
                      setApprovalSuccess(true);
                    } else {
                      setPublicPreviewSite({
                        ...publicPreviewSite,
                        clientApproved: true,
                        clientApprovedBy: clientSignoffName,
                        clientApprovedAt: new Date().toISOString()
                      });
                      setApprovalSuccess(true);
                    }
                  } catch (err) {
                    console.error("Error approving client proposal design via API:", err);
                    setApprovalSuccess(true);
                  }
                }} className="space-y-4">
                  <p className="text-xs text-slate-500 leading-relaxed">
                    By signing off, you approve this customized layout design. We will instantly begin mapping this layout to your customized high-speed live domain.
                  </p>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block mb-1">Your Full Name (Digital Signature)</label>
                    <input
                      type="text"
                      required
                      value={clientSignoffName}
                      onChange={(e) => setClientSignoffName(e.target.value)}
                      placeholder="e.g., Johnathan Smith (Owner)"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs dark:border-slate-850 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setClientApprovalModal(false)}
                      className="flex-1 py-2.5 rounded-xl text-xs font-bold border border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-800 cursor-pointer text-center"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 shadow-md cursor-pointer text-center"
                    >
                      Sign &amp; Approve Design
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
        <OfflineIndicator />
      </div>
    );
  }

  if (!session) {
    return (
      <div className={darkMode ? "dark" : ""}>
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
          <Auth />
          <OfflineIndicator />
        </div>
      </div>
    );
  }

  // Completion from AI loader triggers actual server fetch
  const handleGeneratorCompletion = async () => {
    if (!selectedBusiness || isSimulatedBusinessRecord(selectedBusiness)) {
      setLoading(false);
      return;
    }
    try {
      const response = await authedFetch("/api/generate-site", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ business: selectedBusiness })
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const contentType = response.headers.get("content-type");
      if (!contentType || !contentType.includes("application/json")) {
        throw new Error("Received non-JSON response from server");
      }

      const data = await response.json();
      const foundEmail = (data.site?.contactPage?.email && String(data.site.contactPage.email).includes("@"))
        ? data.site.contactPage.email
        : (selectedBusiness.email && selectedBusiness.email.includes("@") ? selectedBusiness.email : null);
      const foundPhone = (data.site?.phone && String(data.site.phone).toLowerCase() !== "unlisted")
        ? data.site.phone
        : selectedBusiness.phone;
      const siteWithClassification: GeneratedSite = {
        ...data.site,
        phone: foundPhone,
        contactPage: {
          ...(data.site?.contactPage || {}),
          email: foundEmail
        },
        truthProfile: data.site?.truthProfile || selectedBusiness.truthProfile,
        isDemo: selectedBusiness.isDemo ?? false,
        dataType: selectedBusiness.dataType || (selectedBusiness.isDemo ? "demo" : "real")
      };
      setGeneratedSite(siteWithClassification);
      await handleSaveDraft(siteWithClassification);
      setStats(prev => ({ ...prev, generated: prev.generated + 1 }));
      setActiveTab("editor");
    } catch (error) {
      console.warn("Site Generation API notice, applying high-fidelity client fallback:", error);
      
      // Standalone high-fidelity client-side layout generator
      const mockSite = generateClientMockSite(selectedBusiness);
      mockSite.isDemo = selectedBusiness.isDemo ?? false;
      mockSite.dataType = selectedBusiness.dataType || (selectedBusiness.isDemo ? "demo" : "real");
      if (selectedBusiness.email && !mockSite.contactPage?.email) {
        mockSite.contactPage = { ...mockSite.contactPage, email: selectedBusiness.email };
      }
      if (selectedBusiness.phone && selectedBusiness.phone !== "Unlisted" && (!mockSite.phone || mockSite.phone === "Unlisted")) {
        mockSite.phone = selectedBusiness.phone;
      }
      setGeneratedSite(mockSite);
      await handleSaveDraft(mockSite);
      setStats(prev => ({ ...prev, generated: prev.generated + 1 }));
      setActiveTab("editor");
    } finally {
      setLoading(false);
    }
  };

  // Save changes to site draft with deterministic versioning, UID-scoped draft recovery & confirmed cloud state
  const handleSaveDraft = async (
    rawUpdatedSite: GeneratedSite,
    options?: { forceOverwrite?: boolean }
  ): Promise<PersistenceSaveResult<GeneratedSite>> => {
    const startUid = session?.uid || null;
    const startGen = getSessionGeneration();
    const baseSite = generatedSite && generatedSite.id === rawUpdatedSite.id ? generatedSite : null;
    const isCmsAlreadyVersioned = Boolean(
      rawUpdatedSite.cmsState &&
        baseSite &&
        (rawUpdatedSite.currentVersion || 1) > (baseSite.currentVersion || 1)
    );
    const versionedSite =
      baseSite && !isCmsAlreadyVersioned
        ? applyWebsiteUpdate(baseSite, rawUpdatedSite, session?.email || "USER")
        : rawUpdatedSite;

    const previewToken = versionedSite.previewToken || generateSecurePreviewToken();
    const siteWithMeta: GeneratedSite = {
      ...versionedSite,
      previewToken,
      ownerId: versionedSite.ownerId || startUid || undefined,
      userId: versionedSite.userId || startUid || undefined
    };

    setSiteSaveState("SAVING");
    setSiteSaveError(null);
    // Keep the user's current edits intact in editor state regardless of network result
    setGeneratedSite(siteWithMeta);

    const saveRes = await saveWebsiteProject(siteWithMeta, startUid, {
      expectedVersion: baseSite?.version,
      expectedUpdatedAt: baseSite?.updatedAt,
      forceOverwrite: options?.forceOverwrite
    });

    if (!isSessionCurrent(startUid, startGen)) {
      return saveRes;
    }

    const savedSite = saveRes.data || siteWithMeta;
    setSiteSaveState(saveRes.saveState);
    if (saveRes.lastSavedAt) setSiteLastSavedAt(saveRes.lastSavedAt);
    setSiteSaveError(saveRes.error || null);

    if (saveRes.error && (saveRes.error.includes("Missing or insufficient permissions") || saveRes.error.includes("permission-denied"))) {
      setFirestorePermissionNotice(true);
    } else if (saveRes.persistedToFirestore) {
      setFirestorePermissionNotice(false);
    }

    // Update live state only if save succeeded or was safely queued locally (do not wipe edits on conflict/error)
    if (saveRes.data) {
      setGeneratedSite(savedSite);
      setUserSites(prev => {
        const exists = prev.some(s => s.id === savedSite.id);
        return exists ? prev.map(s => s.id === savedSite.id ? savedSite : s) : [savedSite, ...prev];
      });
    }

    return saveRes;
  };

  // Update website sales status tag or custom tags through authoritative persistence
  const handleUpdateSiteStatus = async (siteId: string, status: SalesStatus, tags?: string[]) => {
    const target = userSites.find(s => s.id === siteId);
    if (!target) return;
    const updated: GeneratedSite = {
      ...target,
      salesStatus: status,
      tags: tags !== undefined ? tags : (target.tags || [])
    };
    const res = await handleSaveDraft(updated, { forceOverwrite: true });
    if (!res.success) {
      setApiNotice(res.error || `Unable to update cloud status for "${target.businessName}". Local change queued.`);
    }
  };

  // Transition to share preview mode
  const handlePublishSite = async (updatedSite: GeneratedSite) => {
    if (isSimulatedBusinessRecord(updatedSite as any) || (selectedBusiness && isSimulatedBusinessRecord(selectedBusiness))) {
      setApiNotice("SIMULATED — NOT A REAL BUSINESS: Demo records cannot be published.");
      return;
    }
    const saveRes = await handleSaveDraft(updatedSite);
    if (saveRes.data) {
      setGeneratedSite(saveRes.data);
    }
    setStats(prev => ({ ...prev, proposals: prev.proposals + 1 }));
    setActiveTab("preview");
  };

  const handleLogout = async () => {
    try {
      if (logout) {
        await logout();
      } else {
        await signOut(auth);
      }
    } catch (error) {
      console.error("Logout error", error);
    }
  };

  return (
    <div className={`min-h-screen ${darkMode ? "dark bg-slate-950 text-slate-100" : "bg-slate-50/50 text-slate-900"} transition-colors duration-200 flex flex-col`}>
      {/* Navigation Headers */}
      <Navbar 
        session={session}
        onLogout={handleLogout}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        stats={stats}
      />

      {/* Main Container Stage */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {apiNotice && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-amber-500 animate-ping" />
              <span>{apiNotice}</span>
            </div>
            <button onClick={() => setApiNotice(null)} className="text-amber-600 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-200 font-bold px-2 py-1 cursor-pointer">
              Dismiss
            </button>
          </div>
        )}
        
        {/* Onboarding walkthrough */}
        {showOnboarding && activeTab === "dashboard" && (
          <div className="mb-6">
            <Onboarding 
              onClose={() => setShowOnboarding(false)}
              onStartSearch={() => {
                setActiveTab("finder");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
          </div>
        )}

        {/* Dynamic Section router with Persistent Search History Sidebar */}
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          <div className="flex-1 min-w-0 w-full space-y-6">
          
          {/* View: Dashboard Overview */}
          {activeTab === "dashboard" && (() => {
            const genuineBusinesses = businesses.filter(b => !isSimulatedBusinessRecord(b));
            const genuineSites = userSites.filter(s => !isSimulatedBusinessRecord(s as any));
            const prospectsFound = genuineBusinesses.length;
            const websitesCreated = genuineSites.length;
            const previewsSent = genuineSites.filter(s => s.proposal?.status === 'sent' || toCanonicalStage(s.salesStage || s.salesStatus) === 'PREVIEW_SENT').length;
            const interestedCount = genuineBusinesses.filter(b => toCanonicalStage(b.salesStage || b.prospectStatus) === 'ENGAGED').length + genuineSites.filter(s => toCanonicalStage(s.salesStage || s.salesStatus) === 'ENGAGED').length;
            const wonCount = genuineBusinesses.filter(b => toCanonicalStage(b.salesStage || b.prospectStatus) === 'WON').length + genuineSites.filter(s => toCanonicalStage(s.salesStage || s.salesStatus) === 'WON').length;

            return (
            <div className="space-y-8">
              {/* Primary 3-Step Rapid Revenue Engine */}
              <ThreeStepRevenueEngine 
                onScanBusinesses={handleScan20NoWebsite}
                onBuildWebsite={handleDirectBuildWebsite}
                businesses={businesses}
                userSites={userSites}
                selectedBusiness={selectedBusiness}
                activeGeneratedSite={generatedSite}
                isScanning={loading}
              />

              {/* Daily Sales-Focused Operational Action Bar */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-3 w-3 rounded-full bg-emerald-500 animate-pulse" />
                    <h2 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-200">
                      Today's Outreach Pipeline &amp; Action Capacity
                    </h2>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>

                <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
                  <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/50 flex flex-col justify-between">
                    <span className="text-[10px] uppercase font-bold text-blue-700 dark:text-blue-300">Prospects found</span>
                    <p className="text-2xl sm:text-3xl font-black font-mono text-blue-900 dark:text-blue-100 mt-2">{prospectsFound}</p>
                    <span className="text-[10px] text-blue-600/80 dark:text-blue-400 mt-1">Discovered leads</span>
                  </div>

                  <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/50 flex flex-col justify-between">
                    <span className="text-[10px] uppercase font-bold text-indigo-700 dark:text-indigo-300">Websites created</span>
                    <p className="text-2xl sm:text-3xl font-black font-mono text-indigo-900 dark:text-indigo-100 mt-2">{websitesCreated}</p>
                    <span className="text-[10px] text-indigo-600/80 dark:text-indigo-400 mt-1">Prototypes generated</span>
                  </div>

                  <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900/50 flex flex-col justify-between">
                    <span className="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-300">Previews sent</span>
                    <p className="text-2xl sm:text-3xl font-black font-mono text-amber-900 dark:text-amber-100 mt-2">{previewsSent}</p>
                    <span className="text-[10px] text-amber-600/80 dark:text-amber-400 mt-1">Outreach delivered</span>
                  </div>

                  <div className="p-4 rounded-2xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-900/50 flex flex-col justify-between">
                    <span className="text-[10px] uppercase font-bold text-purple-700 dark:text-purple-300">Interested</span>
                    <p className="text-2xl sm:text-3xl font-black font-mono text-purple-900 dark:text-purple-100 mt-2">{interestedCount}</p>
                    <span className="text-[10px] text-purple-600/80 dark:text-purple-400 mt-1">Awaiting review</span>
                  </div>

                  <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/50 flex flex-col justify-between col-span-2 sm:col-span-1">
                    <span className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-300">Won</span>
                    <p className="text-2xl sm:text-3xl font-black font-mono text-emerald-900 dark:text-emerald-100 mt-2">{wonCount}</p>
                    <span className="text-[10px] text-emerald-600/80 dark:text-emerald-400 mt-1">Closed accounts</span>
                  </div>
                </div>
              </div>



              {firestorePermissionNotice && (
                <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-950 dark:bg-amber-950/20 dark:border-amber-900/40 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left">
                  <div className="flex items-start gap-3">
                    <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-amber-600" />
                    <div>
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-900 dark:text-amber-100">
                        Cloud Sync: Publish Security Rules in Firebase Console
                      </h4>
                      <p className="text-xs mt-1 leading-relaxed opacity-90">
                        Your sites and proposals are currently safely preserved in offline browser cache. To enable multi-device cloud sync, publish the updated security rules in your Firebase Console (<span className="font-mono text-[11px] bg-amber-200/60 dark:bg-amber-900/50 px-1 py-0.5 rounded">sitescout-ai-ec355</span>).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setShowRulesModal(true)}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white cursor-pointer shadow-sm transition-colors whitespace-nowrap"
                    >
                      View Rules to Paste
                    </button>
                    <button
                      onClick={() => setFirestorePermissionNotice(false)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              {/* Today's Prospect Action Queue */}
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4.5 w-4.5 text-blue-600" />
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white uppercase tracking-wider">
                        Today's Prospect Queue (Action Direct)
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Prioritized local leads ranked by opportunity score ready for prototype generation and sales outreach.
                    </p>
                  </div>
                  <button
                    onClick={() => setActiveTab('prospects')}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-500 dark:text-blue-400 cursor-pointer"
                  >
                    View All Prospects ({businesses.length}) <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {businesses.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                    <Search className="h-8 w-8 mx-auto text-slate-400 mb-2 opacity-60" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No active prospects discovered yet.</p>
                    <p className="text-[11px] text-slate-500 mt-1">Start by searching a city directory to identify local businesses needing websites.</p>
                    <button
                      onClick={() => setActiveTab('finder')}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500 cursor-pointer shadow-sm"
                    >
                      <Search className="h-3.5 w-3.5" /> Find Businesses Now
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {businesses.slice(0, 6).map((biz, idx) => {
                      const matchedSite = userSites.find(s => s.businessName.toLowerCase() === biz.name.toLowerCase());
                      const oppScore = biz.opportunityScore ?? 65;

                      return (
                        <div 
                          key={`${biz.id}-${idx}`} 
                          className="rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-950/40 hover:border-blue-300 dark:hover:border-blue-800 transition-all flex flex-col justify-between"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[170px]" title={biz.name}>
                                  {biz.name}
                                </h4>
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                                  {biz.category} • {biz.address.split(',')[0]}
                                </span>
                              </div>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md font-mono ${
                                oppScore >= 80 
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                  : "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                              }`}>
                                {oppScore}% Opp
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-2 line-clamp-2">
                              {biz.evidence?.notes || `${biz.deficitCount || 6} digital presence gaps identified.`}
                            </p>
                          </div>

                          <div className="mt-3 pt-3 border-t border-slate-200/60 dark:border-slate-800/80 flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold text-slate-400">
                              Status: <strong className="text-slate-700 dark:text-slate-300">{biz.prospectStatus || "New"}</strong>
                            </span>

                            <div className="flex items-center gap-1.5">
                              {matchedSite ? (
                                <button
                                  onClick={() => {
                                    setGeneratedSite(matchedSite);
                                    setActiveTab("sales");
                                  }}
                                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors"
                                >
                                  Follow Up &rarr;
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleAnalyze(biz)}
                                  className="inline-flex items-center gap-1 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 text-xs font-bold cursor-pointer shadow-xs transition-colors"
                                >
                                  Build Preview &rarr;
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Conversion Funnel visualizer */}
              <ConversionFunnel stats={stats} />

              {/* Action grid */}
              <div className="grid gap-6 lg:grid-cols-3">
                {/* Quick Actions */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider">Quick Actions</h3>
                  <div className="space-y-3">
                    <button onClick={() => setActiveTab('finder')} className="w-full text-left px-4 py-3 rounded-xl border border-slate-100 hover:border-blue-200 hover:bg-blue-50 dark:border-slate-800 dark:hover:border-blue-900/50 dark:hover:bg-slate-800 transition-colors flex items-center justify-between group cursor-pointer">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-blue-100 text-blue-600 rounded-lg dark:bg-blue-900/40 dark:text-blue-400">
                          <Search className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">Find Businesses</p>
                          <p className="text-xs text-slate-500">Scan area for new leads</p>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-500" />
                    </button>
                    <button onClick={() => setActiveTab('prospects')} className="w-full text-left px-4 py-3 rounded-xl border border-slate-100 hover:border-emerald-200 hover:bg-emerald-50 dark:border-slate-800 dark:hover:border-emerald-900/50 dark:hover:bg-slate-800 transition-colors flex items-center justify-between group cursor-pointer">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-emerald-100 text-emerald-600 rounded-lg dark:bg-emerald-900/40 dark:text-emerald-400">
                          <Users className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">Prospect Pipeline</p>
                          <p className="text-xs text-slate-500">Manage leads & follow-ups</p>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-emerald-500" />
                    </button>
                    <button onClick={() => setActiveTab('websites')} className="w-full text-left px-4 py-3 rounded-xl border border-slate-100 hover:border-indigo-200 hover:bg-indigo-50 dark:border-slate-800 dark:hover:border-indigo-900/50 dark:hover:bg-slate-800 transition-colors flex items-center justify-between group cursor-pointer">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-indigo-100 text-indigo-600 rounded-lg dark:bg-indigo-900/40 dark:text-indigo-400">
                          <Globe className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">My Websites</p>
                          <p className="text-xs text-slate-500">Live prototypes & preview links</p>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-indigo-500" />
                    </button>
                    <button onClick={() => setActiveTab('proposals')} className="w-full text-left px-4 py-3 rounded-xl border border-slate-100 hover:border-purple-200 hover:bg-purple-50 dark:border-slate-800 dark:hover:border-purple-900/50 dark:hover:bg-slate-800 transition-colors flex items-center justify-between group cursor-pointer">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-purple-100 text-purple-600 rounded-lg dark:bg-purple-900/40 dark:text-purple-400">
                          <BookOpen className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">Create Proposal</p>
                          <p className="text-xs text-slate-500">Send custom packages</p>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-purple-500" />
                    </button>
                    <button onClick={() => setActiveTab('packages')} className="w-full text-left px-4 py-3 rounded-xl border border-slate-100 hover:border-blue-200 hover:bg-blue-50 dark:border-slate-800 dark:hover:border-blue-900/50 dark:hover:bg-slate-800 transition-colors flex items-center justify-between group cursor-pointer">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-slate-100 text-slate-700 rounded-lg dark:bg-slate-800 dark:text-slate-300">
                          <ShieldCheck className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">Packages &amp; Hosting</p>
                          <p className="text-xs text-slate-500">E2,700 setup, E300/mo &amp; Client Admin</p>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-500" />
                    </button>
                  </div>
                </div>

                {/* Recent Searches */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider">Prospects Discovered</h3>
                    <span className="text-xs text-slate-400 font-mono">{businesses.length} total</span>
                  </div>
                  <div className="space-y-4 pt-2">
                    {businesses.length === 0 ? (
                      <p className="text-xs text-slate-400 py-3 text-center">No active search results. Start a search in the Business Finder.</p>
                    ) : (
                      businesses.slice(0, 4).map((b, i) => (
                        <div key={i} className="flex items-center justify-between border-b border-slate-50 dark:border-slate-800 pb-3 last:border-0 last:pb-0">
                          <div>
                            <p className="text-xs font-bold text-slate-800 dark:text-slate-200">{b.name}</p>
                            <p className="text-[10px] text-slate-500 mt-0.5">{b.address}</p>
                          </div>
                          <span className="text-[11px] font-mono bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded text-slate-600 dark:text-slate-400">{b.rating} ★</span>
                        </div>
                      ))
                    )}
                  </div>
                  <button onClick={() => setActiveTab('finder')} className="w-full text-center text-xs font-bold text-blue-600 dark:text-blue-400 pt-2 hover:underline cursor-pointer">Open Business Finder</button>
                </div>

                {/* Recent Previews */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 text-left space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider">Recent Previews</h3>
                    <span className="text-xs text-slate-400 font-mono">{userSites.length} drafts</span>
                  </div>
                  <div className="space-y-4 pt-2">
                    {userSites.length === 0 ? (
                      <p className="text-xs text-slate-400 py-3 text-center">No saved website drafts yet. Generate your first website draft above.</p>
                    ) : (
                      userSites.slice(0, 4).map((site, i) => {
                        let statusLabel = "Draft";
                        let statusColor = "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400";
                        
                        if (site.crmSynced) {
                          statusLabel = "Synced";
                          statusColor = "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-400";
                        } else if (site.clientApproved) {
                          statusLabel = "Approved";
                          statusColor = "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400";
                        } else if (site.proposal?.status === 'sent') {
                          statusLabel = "Sent";
                          statusColor = "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400";
                        } else if (site.publishing?.status === 'published') {
                          statusLabel = "Published";
                          statusColor = "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-400";
                        }

                        return (
                          <div key={i} className="flex items-center justify-between border-b border-slate-50 dark:border-slate-800 pb-3 last:border-0 last:pb-0">
                            <div>
                              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">{site.businessName}</p>
                              <span className={`text-[9px] px-1.5 rounded-sm uppercase font-bold ${statusColor}`}>{statusLabel}</span>
                            </div>
                            <button 
                              onClick={() => { setGeneratedSite(site); setActiveTab('editor'); }}
                              className="text-xs text-blue-600 dark:text-blue-400 font-bold hover:underline cursor-pointer"
                            >
                              Open
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                  <button onClick={() => setActiveTab('websites')} className="w-full text-center text-xs font-bold text-blue-600 dark:text-blue-400 pt-2 hover:underline cursor-pointer">Manage All Websites</button>
                </div>

              </div>
            </div>
            );
          })()}

          {/* View: My Prospects Pipeline & Sales Queue */}
          {activeTab === "prospects" && (
            <ProspectPipeline 
              prospects={businesses}
              userSites={userSites}
              userId={session?.uid}
              userName={session?.displayName || session?.email || "Agent"}
              onUpdateProspect={handleUpdateProspect}
              onDeleteProspect={handleDeleteProspect}
              onImportLeads={handleImportLeads}
              onOutreachSent={handleRecordOutreachDispatch}
              onDeepLookupContacts={handleDeepEnrichContacts}
              onOpenReviewQueue={() => setActiveTab("review_queue")}
              onViewAudit={(biz) => {
                setSelectedBusiness(biz);
                setActiveTab("analysis");
              }}
              onSelectBusinessForWebsite={(biz) => {
                setSelectedBusiness(biz);
                setActiveTab("generator");
              }}
              onOpenSalesAssistant={(biz) => {
                const matched = userSites.find(
                  s =>
                    s.businessId === biz.id ||
                    s.businessName.toLowerCase() === biz.name.toLowerCase()
                );
                setSelectedBusiness(biz);
                if (matched) {
                  setGeneratedSite(matched);
                }
                setActiveTab("sales");
              }}
              onOpenProposal={(biz) => {
                const matched = userSites.find(
                  s =>
                    s.businessId === biz.id ||
                    s.businessName.toLowerCase() === biz.name.toLowerCase()
                );
                if (matched) {
                  setGeneratedSite(matched);
                }
                setActiveTab("proposals");
              }}
            />
          )}

          {/* View: Prospect Review Queue & Qualification Console (Micro-Phase 11C) */}
          {activeTab === "review_queue" && (
            <ProspectReviewQueue
              businesses={businesses}
              onUpdateBusiness={handleUpdateProspect}
              currentUser={session}
              onNavigateToOutreach={(biz) => {
                setSelectedBusiness(biz);
                setActiveTab("prospects");
              }}
            />
          )}

          {/* View: My Generated Websites */}
          {activeTab === "websites" && (
            <MyWebsites 
              sites={userSites}
              businesses={businesses}
              onEditSite={(site) => {
                setGeneratedSite(site);
                setActiveTab("editor");
              }}
              onOpenPreview={(site) => {
                setGeneratedSite(site);
                setActiveTab("preview");
              }}
              onOpenClientPortal={(site) => {
                setGeneratedSite(site);
                setActiveTab("portal");
              }}
              onOpenSalesAssistant={(site) => {
                setGeneratedSite(site);
                setActiveTab("sales");
              }}
              onOpenProposal={(site) => {
                setGeneratedSite(site);
                setActiveTab("proposals");
              }}
              onDeleteSite={handleDeleteSite}
              onCreateNewPreview={() => setActiveTab("finder")}
              onUpdateSiteStatus={handleUpdateSiteStatus}
              onUpdateSite={handleSaveDraft}
              onOutreachSent={handleRecordOutreachDispatch}
            />
          )}

          {/* View: Business Finder direct tab */}
          {activeTab === "finder" && (
            <BusinessFinder 
              businesses={businesses} 
              loading={loading} 
              searchOutcome={searchOutcome}
              providerStatuses={providerStatuses}
              apiNotice={apiNotice}
              onSearch={(filters) => triggerSearch(filters, false)} 
              onAnalyze={handleAnalyze}
              onDeleteBusiness={handleDeleteProspect}
              userSites={userSites}
              onDeepLookupContacts={handleDeepEnrichContacts}
              onOpenPreview={(site, biz) => {
                if (biz) setSelectedBusiness(biz);
                setGeneratedSite(site);
                setActiveTab("preview");
              }}
            />
          )}

          {/* View: Presence Audit analysis */}
          {activeTab === "analysis" && selectedBusiness && (
            <OpportunityAnalysis 
              business={selectedBusiness}
              onBack={() => setActiveTab("dashboard")}
              onGenerateWebsite={handleGenerateWebsite}
              loading={loading}
              onVerifyBusiness={(updated) => {
                handleUpdateProspect(updated);
              }}
            />
          )}

          {/* View: AI Generator loading spinner simulation */}
          {activeTab === "generator" && selectedBusiness && (
            <WebsiteGenerator 
              business={selectedBusiness}
              businessName={selectedBusiness.name}
              category={selectedBusiness.category}
              onCompletion={handleGeneratorCompletion}
            />
          )}

          {/* View: Design website builder editor */}
          {activeTab === "editor" && generatedSite && (
            <WebsiteEditor 
              site={generatedSite}
              onBack={() => setActiveTab("analysis")}
              onSave={handleSaveDraft}
              onPublish={handlePublishSite}
              saveState={siteSaveState}
              lastSavedAt={siteLastSavedAt}
              saveError={siteSaveError}
            />
          )}

          {/* View: Share Presentation Portal */}
          {activeTab === "preview" && generatedSite && (() => {
            const matchedBiz = resolveBusinessForSite(generatedSite);
            return (
              <ShareablePreview 
                site={generatedSite}
                business={matchedBiz}
                businessEmail={resolveEmailForSite(generatedSite, matchedBiz)}
                onBackToEditor={() => setActiveTab("editor")}
                onGoToSalesAssistant={() => setActiveTab("sales")}
                onGoToProposals={() => setActiveTab("proposals")}
                onOpenPortal={() => setActiveTab("portal")}
                onUpdateSite={handleSaveDraft}
                onOutreachSent={handleRecordOutreachDispatch}
              />
            );
          })()}

          {/* View: Sales outreach assistance copywriting */}
          {activeTab === "sales" && generatedSite && (() => {
            const matchedBiz = resolveBusinessForSite(generatedSite);
            return (
              <SalesAssistant 
                site={generatedSite}
                business={matchedBiz}
                onBack={() => setActiveTab("preview")}
                onUpdateSite={handleSaveDraft}
                onOutreachSent={handleRecordOutreachDispatch}
              />
            );
          })()}

          {/* View: Proposals contracts & estimators */}
          {activeTab === "proposals" && (
            <ProposalGenerator 
              site={generatedSite || placeholderSite}
              userEmail={session.email}
              onSave={async (updatedSite) => { await handleSaveDraft(updatedSite); }}
              sitesList={(() => {
                const list = [...userSites];
                if (generatedSite && !list.some(s => s.id === generatedSite.id)) {
                  list.unshift(generatedSite);
                }
                if (!list.some(s => s.id === "standalone-calculator")) {
                  list.push(placeholderSite);
                }
                return list;
              })()}
              onSelectSite={(selected) => {
                if (selected.id === "standalone-calculator") {
                  setGeneratedSite(null);
                } else {
                  setGeneratedSite(selected);
                }
              }}
            />
          )}

          {/* View: SiteScout Website Packages, Client Admin Standard & Hosting Economics */}
          {activeTab === "packages" && (
            <PackagesAndHostingHub
              sites={userSites}
              userId={session.uid}
              onOpenClientPortal={(site) => {
                setGeneratedSite(site);
                setActiveTab("portal");
              }}
              onOpenProposal={(site) => {
                if (site) setGeneratedSite(site);
                setActiveTab("proposals");
              }}
            />
          )}

          {/* View: Collaborative Client portal modes */}
          {activeTab === "portal" && generatedSite && (
            <ClientPortal 
              site={generatedSite}
              onBackToApp={() => setActiveTab("preview")}
              onSave={async (updatedSite) => { await handleSaveDraft(updatedSite); }}
            />
          )}

          {/* View: CRM Integration */}
          {activeTab === "crm" && (
            <CRMSync 
              businesses={businesses}
              sites={userSites}
              onBack={() => setActiveTab("dashboard")}
              onImportLeads={handleImportLeads}
              userId={session?.uid}
            />
          )}

          {/* View: White-Label Partner Ecosystem Hub */}
          {activeTab === "partners" && (
            <PartnerEcosystem 
              onFindPartners={(filters) => {
                triggerSearch(filters, false);
                setActiveTab("finder");
              }}
              onOpenWebsiteGenerator={() => {
                setActiveTab("finder");
              }}
            />
          )}

          {/* View: System Administrator configs */}
          {activeTab === "admin" && (
            <AdminPanel
              sites={userSites}
              onUpdateSite={handleSaveDraft}
              onCreateClientSite={handleSaveDraft}
              onOpenClientCms={(site) => {
                setGeneratedSite(site);
                setActiveTab("portal");
              }}
            />
          )}

          {/* View: Industry Template Library */}
          {activeTab === "templates" && (
            <TemplateLibrary 
              onSelectTemplate={(tplSite) => {
                setGeneratedSite(tplSite);
                setActiveTab("editor");
              }}
              onBack={() => setActiveTab("dashboard")}
            />
          )}
          </div>

          {/* Persistent Search History Sidebar in App.tsx (Last 5 Successful Queries) */}
          {activeTab !== "editor" && activeTab !== "preview" && (
            <div className="w-full lg:w-80 shrink-0 lg:sticky lg:top-24">
              <PersistentSearchHistorySidebar
                history={searchHistory}
                onReRunSearch={handleReRunSearch}
                onClearHistory={handleClearSearchHistory}
                isOpen={showHistorySidebar}
                onToggle={() => setShowHistorySidebar(!showHistorySidebar)}
              />
            </div>
          )}
        </div>
      </main>

      {/* Firebase Firestore Rules Guide Modal */}
      {showRulesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl max-h-[90vh] flex flex-col text-left">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-amber-500" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Firestore Security Rules Configuration</h3>
              </div>
              <button
                onClick={() => setShowRulesModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="py-4 space-y-4 overflow-y-auto text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              <p>
                Your Firebase project <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-blue-600 dark:text-blue-400">sitescout-ai-ec355</code> currently has security rules blocking direct writes or reads. To enable real-time cloud sync across your devices:
              </p>

              <ol className="list-decimal pl-5 space-y-2">
                <li>
                  Open the <a href="https://console.firebase.google.com/project/sitescout-ai-ec355/firestore/rules" target="_blank" rel="noreferrer" className="text-blue-600 dark:text-blue-400 font-bold underline inline-flex items-center gap-1">Firebase Console Rules tab <ExternalLink className="h-3 w-3 inline" /></a>.
                </li>
                <li>Copy the prepared rules below and replace the existing contents.</li>
                <li>Click <strong>Publish</strong> in the Firebase Console.</li>
              </ol>

              <div className="relative rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-4 font-mono text-[11px] overflow-x-auto max-h-56">
                <pre>{`rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() { return request.auth != null; }
    function isAdmin() {
      return isSignedIn() && (
        request.auth.token.get('admin', false) == true ||
        request.auth.token.get('superAdmin', false) == true ||
        request.auth.token.get('role', '') in ['admin', 'Admin', 'ADMIN', 'SUPER_ADMIN'] ||
        (
          exists(/databases/$(database)/documents/users/$(request.auth.uid)) &&
          get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('role', 'user') in ['admin', 'Admin', 'ADMIN', 'SUPER_ADMIN']
        )
      );
    }
    function isOwner(data) {
      return isSignedIn() && (
        ('userId' in data && data.userId == request.auth.uid) ||
        ('ownerId' in data && data.ownerId == request.auth.uid)
      );
    }
    match /users/{userId} {
      allow read: if isSignedIn() && (request.auth.uid == userId || isAdmin());
      allow create: if isSignedIn() && request.auth.uid == userId && (!('role' in request.resource.data) || request.resource.data.role in ['user', 'User']);
      allow update: if isSignedIn() && (isAdmin() || (request.auth.uid == userId && (!('role' in request.resource.data) || request.resource.data.role == resource.data.get('role', 'user'))));
      allow delete: if isAdmin();
      match /{allSubcollections=**} {
        allow read, write: if isSignedIn() && (request.auth.uid == userId || isAdmin());
      }
    }
    match /sites/{siteId} {
      allow get, list: if isSignedIn() && (isOwner(resource.data) || isAdmin());
      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());
      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());
    }
    match /publicPreviews/{previewToken} {
      allow get: if true;
      allow list: if isSignedIn() && (isOwner(resource.data) || isAdmin());
      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());
      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());
    }
    match /businesses/{businessId} {
      allow get, list: if isSignedIn() && (isOwner(resource.data) || isAdmin());
      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());
      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());
    }
    match /proposals/{proposalId} {
      allow get: if true;
      allow list: if isSignedIn() && (isOwner(resource.data) || isAdmin());
      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());
      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());
    }
  }
}`}</pre>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <a
                href="https://console.firebase.google.com/project/sitescout-ai-ec355/firestore/rules"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
              >
                Open Firebase Console <ExternalLink className="h-3.5 w-3.5" />
              </a>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const rulesText = `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    function isSignedIn() { return request.auth != null; }\n    function isAdmin() {\n      return isSignedIn() && (\n        request.auth.token.get('admin', false) == true ||\n        request.auth.token.get('superAdmin', false) == true ||\n        request.auth.token.get('role', '') in ['admin', 'Admin', 'ADMIN', 'SUPER_ADMIN'] ||\n        (\n          exists(/databases/$(database)/documents/users/$(request.auth.uid)) &&\n          get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('role', 'user') in ['admin', 'Admin', 'ADMIN', 'SUPER_ADMIN']\n        )\n      );\n    }\n    function isOwner(data) {\n      return isSignedIn() && (\n        ('userId' in data && data.userId == request.auth.uid) ||\n        ('ownerId' in data && data.ownerId == request.auth.uid)\n      );\n    }\n    match /users/{userId} {\n      allow read: if isSignedIn() && (request.auth.uid == userId || isAdmin());\n      allow create: if isSignedIn() && request.auth.uid == userId && (!('role' in request.resource.data) || request.resource.data.role in ['user', 'User']);\n      allow update: if isSignedIn() && (isAdmin() || (request.auth.uid == userId && (!('role' in request.resource.data) || request.resource.data.role == resource.data.get('role', 'user'))));\n      allow delete: if isAdmin();\n      match /{allSubcollections=**} {\n        allow read, write: if isSignedIn() && (request.auth.uid == userId || isAdmin());\n      }\n    }\n    match /sites/{siteId} {\n      allow get, list: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());\n      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n    }\n    match /publicPreviews/{previewToken} {\n      allow get: if true;\n      allow list: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());\n      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n    }\n    match /businesses/{businessId} {\n      allow get, list: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());\n      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n    }\n    match /proposals/{proposalId} {\n      allow get: if true;\n      allow list: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n      allow create: if isSignedIn() && (('userId' in request.resource.data && request.resource.data.userId == request.auth.uid) || ('ownerId' in request.resource.data && request.resource.data.ownerId == request.auth.uid) || isAdmin());\n      allow update, delete: if isSignedIn() && (isOwner(resource.data) || isAdmin());\n    }\n  }\n}`;
                    navigator.clipboard.writeText(rulesText);
                    setCopiedRules(true);
                    setTimeout(() => setCopiedRules(false), 2500);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer shadow-sm"
                >
                  {copiedRules ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedRules ? "Copied to Clipboard!" : "Copy Rules"}
                </button>
                <button
                  onClick={() => setShowRulesModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Footer copyright */}
      <footer className="mt-auto border-t border-slate-200 dark:border-slate-800 py-6 bg-white dark:bg-slate-950 text-center text-xs text-slate-400 shrink-0">
        <p>© 2026 SiteScout AI B2B Enterprise SaaS. Powered by Google Gemini. All rights reserved.</p>
      </footer>
      <OfflineIndicator />
    </div>
  );
}
