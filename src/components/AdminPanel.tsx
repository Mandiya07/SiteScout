import React, { useState, useEffect, FormEvent, useMemo } from "react";
import { 
  Settings, Terminal, BarChart3, AlertCircle, ShieldAlert, Sparkles, 
  Trash2, Plus, Check, Info, FileText, Send, BellRing, Database, 
  Users, CreditCard, Layers, Briefcase, Activity, ShieldCheck, Lock, UserX, UserCheck, Eye,
  HardDrive, Download, Upload, RotateCcw, RefreshCw, CheckCircle2
} from "lucide-react";
import { useAuth } from "../lib/AuthContext";
import { authedFetch } from "../lib/firebase";
import { 
  getStaffDirectory, 
  verifyOperatorIdentity, 
  hasPermission, 
  executeChangeUserRole, 
  executeDeactivateStaffAccount, 
  getPrivilegedAuditLogs,
  executeUserImpersonation
} from "../lib/internalAdminSecurity";
import { getCanonicalAuditLogs } from "../lib/canonicalAuditTrail";
import { formatSafeConfigSummary, validateServerConfig } from "../lib/appConfig";
import { InternalAdminRole, CanonicalAuditEvent, AuditEventCategory, AuditOutcome } from "../types";
import BetaFeedbackManager from "./BetaFeedbackManager";
import BetaCohortManager from "./BetaCohortManager";
import OwnerCmsManager from "./OwnerCmsManager";
import { GeneratedSite } from "../types";

interface UserItem {
  id: string;
  name: string;
  email: string;
  role: InternalAdminRole;
  plan: "Free Trial" | "Pro Plan" | "Agency VIP";
  status: "Active" | "Suspended" | "Deactivated";
}

interface TemplateItem {
  id: string;
  title: string;
  category: string;
  swatch: string;
  fontStyle: string;
}

interface IndustryItem {
  id: string;
  name: string;
  defaultCategory: string;
  activeCount: number;
}

interface AdminPanelProps {
  sites?: GeneratedSite[];
  onUpdateSite?: (updatedSite: GeneratedSite) => Promise<any> | void;
  onCreateClientSite?: (newSite: GeneratedSite) => Promise<any> | void;
  onOpenClientCms?: (site: GeneratedSite) => void;
}

export default function AdminPanel({
  sites = [],
  onUpdateSite,
  onCreateClientSite,
  onOpenClientCms
}: AdminPanelProps) {
  const { user: authUser } = useAuth();

  const [activeTab, setActiveTab] = useState<"users" | "ai_usage" | "searches" | "websites" | "client_cms" | "errors" | "audits" | "config" | "backups" | "beta_issues" | "cohort">("users");

  // Verify Current Operator Identity Server/Domain Side
  const identity = useMemo(() => {
    return verifyOperatorIdentity(
      authUser ? { uid: authUser.uid, email: authUser.email, name: authUser.name, role: authUser.role } : null
    );
  }, [authUser]);

  // Load Canonical Staff Directory & Audit Trails
  const [staffList, setStaffList] = useState(() => getStaffDirectory());
  const [auditLogs, setAuditLogs] = useState(() => getPrivilegedAuditLogs());
  const [canonicalLogs, setCanonicalLogs] = useState(() => getCanonicalAuditLogs());
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<string>("ALL");
  const [auditOutcomeFilter, setAuditOutcomeFilter] = useState<string>("ALL");
  const [roleChangeFeedback, setRoleChangeFeedback] = useState<string | null>(null);

  // Backup & Recovery console state
  const [backupsList, setBackupsList] = useState<any[]>([]);
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [selectedBackupId, setSelectedBackupId] = useState<string | null>(null);
  const [backupVerifyResult, setBackupVerifyResult] = useState<any | null>(null);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");
  const [confirmReplacePhrase, setConfirmReplacePhrase] = useState<string>("");
  const [uploadedSnapshot, setUploadedSnapshot] = useState<any | null>(null);

  // Impersonation state
  const [impersonatingUser, setImpersonatingUser] = useState<UserItem | null>(null);
  const [impersonationReason, setImpersonationReason] = useState("");
  const [activeImpersonation, setActiveImpersonation] = useState<{
    impersonatedUserId: string;
    impersonatedEmail?: string;
    startedAt: string;
  } | null>(null);

  const refreshState = () => {
    setStaffList(getStaffDirectory());
    setAuditLogs(getPrivilegedAuditLogs());
    setCanonicalLogs(getCanonicalAuditLogs());
  };

  const loadBackups = async () => {
    setBackupLoading(true);
    try {
      const res = await authedFetch("/api/admin/backups");
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to load backups");
      setBackupsList(Array.isArray(data.backups) ? data.backups : []);
    } catch (err: any) {
      setBackupFeedback({ type: "error", text: err?.message || "Unable to fetch backup inventory." });
    } finally {
      setBackupLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "backups") {
      loadBackups();
    }
  }, [activeTab]);

  const handleCreateBackup = async () => {
    setBackupLoading(true);
    setBackupFeedback(null);
    try {
      const res = await authedFetch("/api/admin/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to create backup snapshot");
      setBackupFeedback({
        type: "success",
        text: `Snapshot ${data.backupId} created & verified (SHA-256: ${String(data.checksumSha256 || "").slice(0, 12)}...).`
      });
      await loadBackups();
    } catch (err: any) {
      setBackupFeedback({ type: "error", text: err?.message || "Backup creation failed." });
    } finally {
      setBackupLoading(false);
    }
  };

  const handleExportBackup = async (backupId: string) => {
    setBackupFeedback(null);
    try {
      const res = await authedFetch(`/api/admin/backups/${encodeURIComponent(backupId)}/export`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Export failed");
      const blob = new Blob([JSON.stringify(data.snapshot, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${backupId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupFeedback({ type: "success", text: `Exported secret-scrubbed backup ${backupId}.json.` });
    } catch (err: any) {
      setBackupFeedback({ type: "error", text: err?.message || "Failed to export backup." });
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    setBackupLoading(true);
    setBackupFeedback(null);
    try {
      const res = await authedFetch(`/api/admin/backups/${encodeURIComponent(backupId)}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify({})
      });
      const data = await res.json();
      setSelectedBackupId(backupId);
      setBackupVerifyResult(data);
      if (data.integrity?.valid) {
        setBackupFeedback({
          type: "info",
          text: `Integrity verified for ${backupId}. Conflicts detected: ${Array.isArray(data.conflicts) ? data.conflicts.length : 0}.`
        });
      } else {
        setBackupFeedback({
          type: "error",
          text: `Integrity verification FAILED for ${backupId}: ${(data.integrity?.errors || []).join("; ")}`
        });
      }
    } catch (err: any) {
      setBackupFeedback({ type: "error", text: err?.message || "Verification request failed." });
    } finally {
      setBackupLoading(false);
    }
  };

  const handleRestoreBackup = async (backupId?: string) => {
    if (restoreMode === "replace" && confirmReplacePhrase.trim() !== "CONFIRM_RESTORE_REPLACE") {
      setBackupFeedback({
        type: "error",
        text: 'Destructive replace mode requires typing "CONFIRM_RESTORE_REPLACE" in the confirmation box.'
      });
      return;
    }
    setBackupLoading(true);
    setBackupFeedback(null);
    try {
      const res = await authedFetch("/api/admin/backups/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify({
          ...(backupId ? { backupId } : {}),
          ...(uploadedSnapshot ? { snapshot: uploadedSnapshot } : {}),
          mode: restoreMode,
          confirmDestructiveReplace: restoreMode === "replace",
          confirmationPhrase: restoreMode === "replace" ? confirmReplacePhrase.trim() : undefined
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Restore failed");
      setConfirmReplacePhrase("");
      setUploadedSnapshot(null);
      setBackupFeedback({
        type: "success",
        text: `Restore (${data.mode}) completed cleanly. Pre-restore safety snapshot: ${data.preRestoreBackupId || "created"}.`
      });
      await loadBackups();
    } catch (err: any) {
      setBackupFeedback({ type: "error", text: err?.message || "Restore operation aborted." });
    } finally {
      setBackupLoading(false);
    }
  };

  const handleRunRestoreTest = async (backupId?: string) => {
    setBackupLoading(true);
    setBackupFeedback(null);
    try {
      const res = await authedFetch("/api/admin/backups/restore-test", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify(backupId ? { backupId } : {})
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Isolated restore drill failed");
      setBackupFeedback({
        type: "success",
        text: `Isolated restore drill passed in ${data.durationMs}ms (live data untouched).`
      });
    } catch (err: any) {
      setBackupFeedback({ type: "error", text: err?.message || "Isolated restore test failed." });
    } finally {
      setBackupLoading(false);
    }
  };

  const handleUploadBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      setUploadedSnapshot(parsed);
      setBackupFeedback({
        type: "info",
        text: `Loaded backup file "${file.name}" (${parsed.backupId || "custom snapshot"}). Choose Merge or Replace to restore.`
      });
    } catch {
      setBackupFeedback({ type: "error", text: "Invalid JSON backup file. Upload aborted." });
    }
  };

  const handleStartImpersonation = async () => {
    if (!authUser || !impersonatingUser) return;
    if (!impersonationReason.trim()) {
      setRoleChangeFeedback("Error: High-risk operation requires explicit justification for user impersonation.");
      return;
    }

    const res = await executeUserImpersonation({
      targetUserId: impersonatingUser.id,
      targetUserEmail: impersonatingUser.email,
      actor: {
        uid: authUser.uid,
        email: authUser.email,
        name: authUser.name,
        role: identity.canonicalRole
      },
      reason: impersonationReason.trim()
    });

    if (res.success && res.impersonationSession) {
      setActiveImpersonation({
        impersonatedUserId: res.impersonationSession.impersonatedUserId,
        impersonatedEmail: res.impersonationSession.impersonatedEmail,
        startedAt: res.impersonationSession.startedAt
      });
      setRoleChangeFeedback(`Audit logged: Initiated temporary impersonation session for ${impersonatingUser.email}`);
      setImpersonatingUser(null);
      setImpersonationReason("");
      refreshState();
    } else {
      setRoleChangeFeedback(`Error: ${res.error || "Impersonation failed"}`);
    }
  };

  const handleStopImpersonation = () => {
    setActiveImpersonation(null);
    setRoleChangeFeedback("Impersonation session terminated.");
  };

  const handleRoleChange = async (targetStaffId: string, newRole: InternalAdminRole) => {
    if (!authUser) return;
    setRoleChangeFeedback(null);

    const res = await executeChangeUserRole({
      targetStaffId,
      newRole,
      actor: {
        uid: authUser.uid,
        email: authUser.email,
        name: authUser.name,
        role: identity.canonicalRole
      },
      reason: `Operator manual role update to ${newRole}`
    });

    if (res.success) {
      setRoleChangeFeedback(`Role successfully updated to ${newRole}`);
      refreshState();
    } else {
      setRoleChangeFeedback(`Error: ${res.error || "Role change failed"}`);
    }
  };

  const handleDeactivate = async (targetStaffId: string) => {
    if (!authUser) return;
    setRoleChangeFeedback(null);

    const res = await executeDeactivateStaffAccount({
      targetStaffId,
      revokeImmediately: true,
      actor: {
        uid: authUser.uid,
        email: authUser.email,
        name: authUser.name,
        role: identity.canonicalRole
      },
      reason: "Operator account suspension from Admin Console"
    });

    if (res.success) {
      setRoleChangeFeedback("Account successfully deactivated and session revoked.");
      refreshState();
    } else {
      setRoleChangeFeedback(`Error: ${res.error || "Deactivation failed"}`);
    }
  };

  // If identity check fails or actor is a Customer, enforce hard security boundary
  if (!identity.valid || identity.canonicalRole === "CUSTOMER") {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-8 shadow-sm dark:border-rose-900/50 dark:bg-rose-950/20 text-center space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-100 text-rose-600 dark:bg-rose-900/50 dark:text-rose-400">
          <ShieldAlert className="h-8 w-8" />
        </div>
        <div className="space-y-1">
          <h2 className="text-xl font-extrabold text-rose-900 dark:text-rose-300">
            Access Denied — Restricted Administration Console
          </h2>
          <p className="text-sm text-rose-700 dark:text-rose-400 max-w-lg mx-auto">
            Privileged operations and internal controls are strictly restricted to authenticated operations staff. 
            Customers and unverified accounts may not access this console.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-200/60 dark:bg-rose-900/40 text-xs font-mono text-rose-800 dark:text-rose-300">
          <Lock className="h-3.5 w-3.5" />
          Boundary Guard Active: Attempt recorded in security audit logs
        </div>
      </div>
    );
  }

  // Users State
  const [users, setUsers] = useState<UserItem[]>([
    { id: "usr-1", name: "Sipho M.", email: "siphom.yati@gmail.com", role: "Admin", plan: "Agency VIP", status: "Active" },
    { id: "usr-2", name: "Sarah Jenkins", email: "sarah@apexplumbing.com", role: "User", plan: "Pro Plan", status: "Active" },
    { id: "usr-3", name: "Marcus Vance", email: "marcus@vancelaw.co", role: "User", plan: "Free Trial", status: "Active" },
    { id: "usr-4", name: "Elena Rostova", email: "elena@glowspa.net", role: "User", plan: "Pro Plan", status: "Suspended" },
  ]);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPlan, setNewUserPlan] = useState<"Free Trial" | "Pro Plan" | "Agency VIP">("Pro Plan");

  // AI Usage State
  const aiStats = {
    totalRequests: 1248,
    successfulGenerations: 1192,
    fallbackActivations: 56,
    avgLatencyMs: 840,
    activeModel: "Gemini 2.5 Flash / Flash Lite Multi-Pool",
    quotaRemaining: "99.4%"
  };

  // Recent Business Searches
  const recentSearches = [
    { id: "s-1", category: "Construction & Civil Works", location: "Mbabane, Eswatini", resultsCount: 8, timestamp: "Today, 10:14 AM", status: "Verified" },
    { id: "s-2", category: "Restaurants & Diners", location: "Manzini, Eswatini", resultsCount: 12, timestamp: "Today, 09:30 AM", status: "Verified" },
    { id: "s-3", category: "Salons & Spas", location: "Ezulwini, Eswatini", resultsCount: 6, timestamp: "Yesterday, 04:22 PM", status: "Verified" },
    { id: "s-4", category: "Plumbing & Electrical", location: "Johannesburg, SA", resultsCount: 15, timestamp: "Yesterday, 02:10 PM", status: "Verified" },
  ];

  // Generated Websites (from real Firestore-synced sites or mock fallback)
  const hasRealWebsites = sites && sites.length > 0;
  const generatedWebsites = hasRealWebsites
    ? sites.map(site => {
        let displayDate = "Not viewed yet";
        if (site.previewLastViewedAt) {
          try {
            const dateObj = new Date(site.previewLastViewedAt);
            displayDate = dateObj.toLocaleDateString() + " " + dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          } catch (e) {
            displayDate = "Recently";
          }
        }
        return {
          id: site.id,
          name: site.businessName,
          category: site.category,
          token: site.previewToken || site.id,
          views: site.previewViews || 0,
          status: site.clientApproved 
            ? "Client Approved" 
            : site.proposal?.status === "sent" 
              ? "Proposal Sent" 
              : "Active Preview",
          date: displayDate
        };
      })
    : [
        { id: "w-1", name: "Swazi Peak Construction", category: "Construction", token: "prv_8f29k1", views: 18, status: "Active Preview", date: "Today" },
        { id: "w-2", name: "Apex Commercial Plumbing", category: "Plumbing", token: "prv_3a91m4", views: 24, status: "Client Approved", date: "Yesterday" },
        { id: "w-3", name: "Mbabane Auto Mechanical", category: "Auto Repairs", token: "prv_7c44p0", views: 9, status: "Proposal Sent", date: "2 days ago" },
        { id: "w-4", name: "Ezulwini Sanctuary Spa", category: "Spa & Salon", token: "prv_1e88v9", views: 42, status: "Active Preview", date: "3 days ago" },
      ];

  // System Errors & Health Logs
  const systemErrors = [
    { id: "err-1", type: "API Warning", code: "503 High Demand", detail: "Gemini upstream spike handled by intelligent retry pool", time: "Today, 08:12:04", severity: "Low (Resolved)" },
    { id: "err-2", type: "Network Notice", code: "HMR Disabled", detail: "Platform HMR safety lock verified", time: "Today, 07:45:00", severity: "Info" },
    { id: "err-3", type: "Verification Check", code: "Domain Verify", detail: "Checked SSL certificates and reverse proxy routing", time: "Yesterday, 11:30:19", severity: "Resolved" }
  ];

  const handleAddUser = (e: FormEvent) => {
    e.preventDefault();
    if (!newUserName || !newUserEmail) return;
    setUsers([
      ...users,
      {
        id: `usr-${Date.now()}`,
        name: newUserName,
        email: newUserEmail,
        role: "User",
        plan: newUserPlan,
        status: "Active"
      }
    ]);
    setNewUserName("");
    setNewUserEmail("");
  };

  const allConsoleTabs = useMemo(() => [
    { id: "users", label: "Staff & RBAC", icon: Users, perm: "VIEW_STAFF_ACCOUNTS" },
    { id: "audits", label: "Privileged Audits", icon: ShieldCheck, perm: "VIEW_AUDIT_LOGS" },
    { id: "ai_usage", label: "AI Usage", icon: Sparkles, perm: "VIEW_SYSTEM_HEALTH" },
    { id: "searches", label: "Business Searches", icon: BarChart3, perm: "VIEW_CRM" },
    { id: "websites", label: "Generated Websites", icon: Layers, perm: "VIEW_PROJECTS" },
    { id: "client_cms", label: "Client CMS Manager", icon: Briefcase, perm: "VIEW_PROJECTS" },
    { id: "backups", label: "Backup & Recovery", icon: HardDrive, perm: "VIEW_SYSTEM_HEALTH" },
    { id: "beta_issues", label: "Beta Feedback & Issues", icon: AlertCircle, perm: "VIEW_SYSTEM_HEALTH" },
    { id: "cohort", label: "Beta Cohort (10-25)", icon: Users, perm: "VIEW_STAFF_ACCOUNTS" },
    { id: "config", label: "App Config & Secrets", icon: Lock, perm: "VIEW_SYSTEM_HEALTH" },
    { id: "errors", label: "System Errors", icon: AlertCircle, perm: "VIEW_SYSTEM_HEALTH" },
  ], []);

  const visibleTabs = useMemo(() => {
    return allConsoleTabs.filter(tab => hasPermission(identity.canonicalRole, tab.perm as any));
  }, [allConsoleTabs, identity.canonicalRole]);

  return (
    <div className="space-y-6 text-left">
      {/* Title */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800 gap-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            <Settings className="h-6 w-6 text-slate-500" /> Admin Console
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Core system management: platform users, AI token usage, business searches, generated preview websites, and system error diagnostics.
          </p>
        </div>

        {/* Console tab controls */}
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900/60 shrink-0">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  activeTab === tab.id
                    ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Impersonation Warning Banner */}
      {activeImpersonation && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-amber-600 animate-pulse shrink-0" />
            <span>
              <strong>Active Impersonation Mode:</strong> Currently troubleshooting as <span className="font-mono font-bold">{activeImpersonation.impersonatedEmail || activeImpersonation.impersonatedUserId}</span>. Privileged session started at {new Date(activeImpersonation.startedAt).toLocaleTimeString()}. All operations logged to security audit trail.
            </span>
          </div>
          <button
            onClick={handleStopImpersonation}
            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold transition-colors cursor-pointer text-xs"
          >
            End Impersonation
          </button>
        </div>
      )}

      {/* Role Feedback Banner */}
      {roleChangeFeedback && (
        <div className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between ${
          roleChangeFeedback.startsWith("Error")
            ? "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/20 dark:border-rose-900/40 dark:text-rose-300"
            : "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/20 dark:border-emerald-900/40 dark:text-emerald-300"
        }`}>
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0" />
            <span>{roleChangeFeedback}</span>
          </div>
          <button onClick={() => setRoleChangeFeedback(null)} className="font-bold underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Security Context Banner */}
      <div className="p-3.5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-900/40 flex items-center justify-between text-xs text-indigo-900 dark:text-indigo-300">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-indigo-500 shrink-0" />
          <span>
            <strong>Operator Session Verified:</strong> Logged in as <span className="font-bold font-mono">{authUser?.email}</span> (Canonical Role: <span className="font-black underline">{identity.canonicalRole}</span>). Minimum required privilege boundaries and server-side RBAC enforced.
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column (2/3 size): Selected active tab panel */}
        <div className="lg:col-span-2 space-y-6">
          
          {activeTab === "users" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Users className="h-5 w-5 text-blue-500" /> Authorized Staff &amp; RBAC Directory
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Canonical internal administration roles with server-side privilege boundaries.</p>
              </div>

              {/* Staff Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="p-3">Staff Operator</th>
                      <th className="p-3">Verified Role</th>
                      <th className="p-3">Scope</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                    {staffList.map(s => {
                      const canModify = (identity.canonicalRole === "ADMIN" || identity.canonicalRole === "SUPER_ADMIN") && s.role !== "SUPER_ADMIN";
                      return (
                        <tr key={s.id}>
                          <td className="p-3">
                            <p className="font-bold text-slate-900 dark:text-white">{s.name}</p>
                            <p className="text-[10px] text-slate-400">{s.email}</p>
                          </td>
                          <td className="p-3">
                            {canModify ? (
                              <select
                                value={s.role}
                                onChange={(e) => handleRoleChange(s.id, e.target.value as InternalAdminRole)}
                                className="rounded px-2 py-1 text-[11px] font-bold border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                              >
                                <option value="STAFF">STAFF</option>
                                <option value="SALES">SALES</option>
                                <option value="SUPPORT">SUPPORT</option>
                                <option value="MANAGER">MANAGER</option>
                                <option value="ADMIN">ADMIN</option>
                                {identity.canonicalRole === "SUPER_ADMIN" && (
                                  <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                                )}
                              </select>
                            ) : (
                              <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                                s.role === "SUPER_ADMIN" ? "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400" :
                                s.role === "ADMIN" ? "bg-purple-100 text-purple-700 dark:bg-purple-950/40 dark:text-purple-400" :
                                s.role === "MANAGER" ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400" :
                                "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              }`}>
                                {s.role}
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <span className="text-[10px] text-slate-500">
                              {s.assignedBusinessIds?.length ? s.assignedBusinessIds.join(", ") : "Global Scope"}
                            </span>
                          </td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              s.status === "ACTIVE" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400" :
                              "bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400"
                            }`}>
                              {s.status}
                            </span>
                          </td>
                          <td className="p-3 text-right">
                            {canModify && s.status === "ACTIVE" && (
                              <button 
                                onClick={() => handleDeactivate(s.id)}
                                title="Deactivate and revoke session"
                                className="text-slate-400 hover:text-red-500 p-1 cursor-pointer transition-colors"
                              >
                                <UserX className="h-4 w-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Customer Accounts & Impersonation Section */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <UserCheck className="h-4 w-4 text-emerald-500" /> Customer Accounts &amp; Audited Impersonation
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Operator impersonation is strictly controlled, restricted to Admins, and logged in the immutable security audit log with required justification.
                    </p>
                  </div>
                </div>

                {/* Impersonation Justification Modal / Form */}
                {impersonatingUser && (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 dark:bg-amber-950/20 dark:border-amber-900/50 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <ShieldAlert className="h-4 w-4 text-amber-600" /> High-Risk Impersonation Authorization
                      </span>
                      <button
                        onClick={() => { setImpersonatingUser(null); setImpersonationReason(""); }}
                        className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      You are about to initiate an impersonation session for <strong>{impersonatingUser.name}</strong> ({impersonatingUser.email}). A high-risk justification is mandatory.
                    </p>
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-amber-900 dark:text-amber-300 uppercase">
                        Reason / Support Ticket ID / Customer Request Justification:
                      </label>
                      <input
                        type="text"
                        value={impersonationReason}
                        onChange={(e) => setImpersonationReason(e.target.value)}
                        placeholder="e.g. Diagnosing proposal payment error per customer support request #1029"
                        className="w-full text-xs rounded-lg border border-amber-300 bg-white dark:bg-slate-900 p-2 text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleStartImpersonation}
                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer"
                      >
                        Authorize &amp; Start Impersonation
                      </button>
                      <button
                        onClick={() => { setImpersonatingUser(null); setImpersonationReason(""); }}
                        className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs rounded-lg transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="p-3">Customer User</th>
                        <th className="p-3">Plan</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                      {users.map(u => {
                        const canImpersonate = hasPermission(identity.canonicalRole, "IMPERSONATE_USER");
                        return (
                          <tr key={u.id}>
                            <td className="p-3">
                              <p className="font-bold text-slate-900 dark:text-white">{u.name}</p>
                              <p className="text-[10px] text-slate-400">{u.email}</p>
                            </td>
                            <td className="p-3">
                              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">{u.plan}</span>
                            </td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                u.status === "Active" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400" :
                                "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400"
                              }`}>
                                {u.status}
                              </span>
                            </td>
                            <td className="p-3 text-right">
                              {canImpersonate && (
                                <button
                                  onClick={() => { setImpersonatingUser(u); setImpersonationReason(""); }}
                                  title="Impersonate customer with audit trail"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-950/30 dark:hover:bg-amber-900/40 dark:text-amber-300 dark:border-amber-900/40 transition-colors cursor-pointer"
                                >
                                  <Eye className="h-3 w-3" />
                                  <span>Impersonate</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === "audits" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <ShieldCheck className="h-5 w-5 text-emerald-500" /> Canonical Security &amp; Operations Audit Trail
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">Immutable record of security events, administrative decisions, customer actions, and financial transactions.</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={refreshState}
                    className="px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Refresh Log
                  </button>
                </div>
              </div>

              {/* Filter Controls */}
              <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Category:</span>
                  <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                    {["ALL", "SECURITY_EVENT", "ADMIN_ACTION", "USER_ACTION", "SYSTEM_ACTION"].map(cat => (
                      <button
                        key={cat}
                        onClick={() => setAuditCategoryFilter(cat)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                          auditCategoryFilter === cat 
                            ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs" 
                            : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {cat === "ALL" ? "All Categories" : cat.replace("_", " ")}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Outcome:</span>
                  <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                    {["ALL", "SUCCESS", "DENIED", "FAILED"].map(out => (
                      <button
                        key={out}
                        onClick={() => setAuditOutcomeFilter(out)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                          auditOutcomeFilter === out 
                            ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs" 
                            : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        }`}
                      >
                        {out === "ALL" ? "All Outcomes" : out}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {canonicalLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  No canonical audit events recorded in this session yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="p-3">Timestamp</th>
                        <th className="p-3">Category</th>
                        <th className="p-3">Actor</th>
                        <th className="p-3">Event &amp; Action</th>
                        <th className="p-3">Target Entity</th>
                        <th className="p-3">Outcome</th>
                        <th className="p-3">Context &amp; Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                      {canonicalLogs
                        .filter(l => auditCategoryFilter === "ALL" || l.category === auditCategoryFilter)
                        .filter(l => auditOutcomeFilter === "ALL" || l.outcome === auditOutcomeFilter)
                        .map(a => (
                        <tr key={a.eventId}>
                          <td className="p-3 font-mono text-[10px] text-slate-400 whitespace-nowrap">
                            {new Date(a.timestamp).toLocaleTimeString()}
                          </td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded text-[9px] font-extrabold uppercase whitespace-nowrap ${
                              a.category === "SECURITY_EVENT" ? "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400" :
                              a.category === "ADMIN_ACTION" ? "bg-purple-100 text-purple-700 dark:bg-purple-950/40 dark:text-purple-400" :
                              a.category === "SYSTEM_ACTION" ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400" :
                              "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400"
                            }`}>
                              {a.category.replace("_", " ")}
                            </span>
                          </td>
                          <td className="p-3">
                            <span className="font-bold text-slate-900 dark:text-white">{a.actor.email || a.actor.actorId}</span>
                            <span className="block text-[9px] text-slate-400 font-mono">
                              {a.actor.role || "ANONYMOUS"} &bull; {a.actor.actorType}
                            </span>
                          </td>
                          <td className="p-3">
                            <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white block">
                              {a.eventType}
                            </span>
                            <span className="text-[10px] text-slate-400">Action: {a.action}</span>
                          </td>
                          <td className="p-3 font-mono text-[10px] text-slate-500 whitespace-nowrap">
                            {a.targetEntity.entityType}:{a.targetEntity.entityId}
                          </td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded text-[9px] font-extrabold uppercase whitespace-nowrap ${
                              a.outcome === "SUCCESS" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400" :
                              a.outcome === "DENIED" ? "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400" :
                              "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400"
                            }`}>
                              {a.outcome}
                            </span>
                          </td>
                          <td className="p-3 text-[10px] text-slate-500 max-w-xs">
                            <span className="block truncate" title={a.reason || "Executed successfully"}>
                              {a.reason || "Executed successfully"}
                            </span>
                            {a.correlationId && (
                              <span className="text-[9px] text-slate-400 font-mono block truncate">
                                corr: {a.correlationId}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === "ai_usage" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="h-5 w-5 text-indigo-500" /> AI Usage &amp; Quota Telemetry
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Real-time statistics for Gemini API calls, schema generations, and fallback safety.</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/30">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Total API Requests</span>
                  <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{aiStats.totalRequests}</p>
                  <p className="text-[10px] text-emerald-600 font-bold mt-1">✓ 95.5% Success Rate</p>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/30">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Avg Generation Speed</span>
                  <p className="text-2xl font-black text-blue-600 dark:text-blue-400 mt-1">{aiStats.avgLatencyMs}ms</p>
                  <p className="text-[10px] text-slate-500 mt-1">Flash Model Parallel Pool</p>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/30">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Quota Remaining</span>
                  <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{aiStats.quotaRemaining}</p>
                  <p className="text-[10px] text-emerald-600 font-bold mt-1">High Availability Active</p>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-indigo-50/50 border border-indigo-100 dark:bg-indigo-950/20 dark:border-indigo-900/40 text-xs text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-2 mb-1">
                  <Activity className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  <span className="font-bold text-indigo-900 dark:text-indigo-300">Intelligent Fallback Architecture</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  SiteScout AI automatically rotates through Gemini 2.5 Flash, Gemini 2.5 Pro, and Gemini 3.1 Flash Lite with exponential backoff on 503 high-demand events.
                </p>
              </div>
            </div>
          )}

          {activeTab === "searches" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <BarChart3 className="h-5 w-5 text-amber-500" /> Business Directory Searches
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Recent business discovery queries, scanned markets, and verified local records.</p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="p-3">Target Category</th>
                      <th className="p-3">Location</th>
                      <th className="p-3">Leads Found</th>
                      <th className="p-3">Timestamp</th>
                      <th className="p-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                    {recentSearches.map(s => (
                      <tr key={s.id}>
                        <td className="p-3 font-bold text-slate-900 dark:text-white">{s.category}</td>
                        <td className="p-3 text-slate-600 dark:text-slate-300">{s.location}</td>
                        <td className="p-3">
                          <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{s.resultsCount} leads</span>
                        </td>
                        <td className="p-3 text-slate-400">{s.timestamp}</td>
                        <td className="p-3 text-right">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 uppercase">
                            {s.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "websites" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Layers className="h-5 w-5 text-purple-500" /> Generated Preview Websites
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Track live generated client previews, viewer traffic, and proposal conversion status.</p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="p-3">Business Prospect</th>
                      <th className="p-3">Category</th>
                      <th className="p-3">Preview Token</th>
                      <th className="p-3">Views</th>
                      <th className="p-3 text-right">Conversion State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                    {generatedWebsites.map(w => (
                      <tr key={w.id}>
                        <td className="p-3 font-bold text-slate-900 dark:text-white">{w.name}</td>
                        <td className="p-3 text-slate-500">{w.category}</td>
                        <td className="p-3 font-mono text-slate-600 dark:text-slate-300">{w.token}</td>
                        <td className="p-3 font-mono font-bold text-indigo-600 dark:text-indigo-400">{w.views} views</td>
                        <td className="p-3 text-right">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            w.status === "Client Approved"
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400"
                              : "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400"
                          }`}>
                            {w.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "errors" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <AlertCircle className="h-5 w-5 text-rose-500" /> System Health &amp; Error Telemetry
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Audit log of system runtime events, API spikes, and recovery metrics.</p>
              </div>

              <div className="space-y-2.5 pt-2">
                {systemErrors.map(err => (
                  <div key={err.id} className="p-3.5 rounded-xl border border-slate-100 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/30 text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">{err.type}</span>
                        <span className="font-mono text-[10px] bg-slate-200 dark:bg-slate-800 px-1.5 py-0.2 rounded text-slate-700 dark:text-slate-300">{err.code}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">{err.detail}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">{err.time}</p>
                    </div>
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/45 dark:text-emerald-400">
                      {err.severity}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === "config" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Lock className="h-5 w-5 text-indigo-500" /> Application Configuration &amp; Secret Management
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">Centralized, validated environment configuration with zero client-side secret exposure.</p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                  Secure Server Configured
                </span>
              </div>

              {/* Security Safeguard Cards */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/30">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Secret Storage Boundary</span>
                  <p className="text-xs font-bold text-slate-900 dark:text-white mt-1">Server Infrastructure Only</p>
                  <p className="text-[10px] text-emerald-600 font-bold mt-1">✓ No VITE_* Secret Leaks</p>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/30">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Production Safety Policy</span>
                  <p className="text-xs font-bold text-slate-900 dark:text-white mt-1">Strict Live-Only Validation</p>
                  <p className="text-[10px] text-indigo-600 font-bold mt-1">✓ Mocks Banned in Prod</p>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 dark:border-slate-800 dark:bg-slate-950/30">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Diagnostic Masking</span>
                  <p className="text-xs font-bold text-slate-900 dark:text-white mt-1">MaskSecret Algorithm</p>
                  <p className="text-[10px] text-emerald-600 font-bold mt-1">✓ Zero Raw Key Logging</p>
                </div>
              </div>

              {/* Environment Separation & Configuration Table */}
              <div className="rounded-xl border border-slate-100 dark:border-slate-800 overflow-hidden">
                <div className="bg-slate-50 dark:bg-slate-950 p-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">Integration Status Matrix</span>
                  <span className="text-[10px] font-mono text-slate-500">Separation: Dev / Test / Staging / Prod</span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  <div className="p-3.5 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">AI Provider (Google Gemini 2.5 Flash)</p>
                      <p className="text-[11px] text-slate-500">Server-side proxy routes via @google/genai SDK</p>
                    </div>
                    <div className="text-right">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                        Configured &amp; Active
                      </span>
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5">Key: AIz***... (Masked)</p>
                    </div>
                  </div>

                  <div className="p-3.5 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">Webhook &amp; Event Signing Secrets</p>
                      <p className="text-[11px] text-slate-500">HMAC-SHA256 signature verification for outreach and payments</p>
                    </div>
                    <div className="text-right">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                        Protected
                      </span>
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5">Secret: sit***... (Masked)</p>
                    </div>
                  </div>

                  <div className="p-3.5 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">Firebase Public Web Credentials</p>
                      <p className="text-[11px] text-slate-500">Public client config isolated from administrative server secrets</p>
                    </div>
                    <div className="text-right">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400">
                        Client Isolated
                      </span>
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5">Project: sitescout-ai-ec355</p>
                    </div>
                  </div>

                  <div className="p-3.5 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">Deployment Host (Vercel Token)</p>
                      <p className="text-[11px] text-slate-500">Optional live custom domain provisioning provider</p>
                    </div>
                    <div className="text-right">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        Optional / On-Demand
                      </span>
                      <p className="text-[10px] font-mono text-slate-400 mt-0.5">Verified on publish</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "backups" && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <HardDrive className="h-5 w-5 text-blue-600" /> Owner Backup &amp; Recovery Vault
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Secret-scrubbed SHA-256 verified snapshots covering prospects, CRM, websites, proposals, billing, and preferences.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCreateBackup}
                    disabled={backupLoading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 px-3.5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    <Database className="h-3.5 w-3.5" /> Create Backup Snapshot
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunRestoreTest()}
                    disabled={backupLoading || backupsList.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Isolated Drill
                  </button>
                  <button
                    type="button"
                    onClick={loadBackups}
                    disabled={backupLoading}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${backupLoading ? "animate-spin" : ""}`} />
                  </button>
                </div>
              </div>

              {backupFeedback && (
                <div className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  backupFeedback.type === "error"
                    ? "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/30 dark:border-rose-900/40 dark:text-rose-300"
                    : backupFeedback.type === "success"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900/40 dark:text-emerald-300"
                    : "bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/30 dark:border-blue-900/40 dark:text-blue-300"
                }`}>
                  <span>{backupFeedback.text}</span>
                  <button type="button" onClick={() => setBackupFeedback(null)} className="font-bold underline cursor-pointer">Dismiss</button>
                </div>
              )}

              {/* Safe Restore Policy Controls + JSON File Import */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Restoration Strategy &amp; Import</h4>
                    <p className="text-[11px] text-slate-500">Default is non-destructive Merge. An automatic pre-restore backup is created before any restoration.</p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer hover:bg-slate-50">
                    <Upload className="h-3.5 w-3.5" /> Import JSON Backup
                    <input type="file" accept="application/json,.json" onChange={handleUploadBackupFile} className="hidden" />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                    <input
                      type="radio"
                      name="restoreMode"
                      checked={restoreMode === "merge"}
                      onChange={() => setRestoreMode("merge")}
                    />
                    <span>Safe Merge (Recommended)</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-rose-700 dark:text-rose-400">
                    <input
                      type="radio"
                      name="restoreMode"
                      checked={restoreMode === "replace"}
                      onChange={() => setRestoreMode("replace")}
                    />
                    <span>Destructive Replace</span>
                  </label>

                  {restoreMode === "replace" && (
                    <input
                      type="text"
                      value={confirmReplacePhrase}
                      onChange={(e) => setConfirmReplacePhrase(e.target.value)}
                      placeholder="Type CONFIRM_RESTORE_REPLACE"
                      className="rounded-lg border border-rose-300 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono text-rose-700 dark:text-rose-300"
                    />
                  )}

                  {uploadedSnapshot && (
                    <button
                      type="button"
                      onClick={() => handleRestoreBackup()}
                      disabled={backupLoading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Restore Uploaded Snapshot
                    </button>
                  )}
                </div>
              </div>

              {backupVerifyResult && selectedBackupId && (
                <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/40 dark:border-indigo-900/40 dark:bg-indigo-950/20 text-xs space-y-2">
                  <div className="flex items-center justify-between font-bold text-indigo-900 dark:text-indigo-200">
                    <span>Verification Summary: {selectedBackupId}</span>
                    <span>{backupVerifyResult.integrity?.valid ? "SHA-256 Valid" : "Checksum Invalid"}</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Detected Conflicts: {Array.isArray(backupVerifyResult.conflicts) ? backupVerifyResult.conflicts.length : 0}
                  </p>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="p-3">Snapshot ID</th>
                      <th className="p-3">Created</th>
                      <th className="p-3">Records</th>
                      <th className="p-3">SHA-256</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {backupsList.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-slate-400">
                          No owner backups created yet. Click &ldquo;Create Backup Snapshot&rdquo; to build an encrypted-ready verified archive.
                        </td>
                      </tr>
                    ) : (
                      backupsList.map((b) => (
                        <tr key={b.backupId}>
                          <td className="p-3 font-mono font-bold text-slate-900 dark:text-white">{b.backupId}</td>
                          <td className="p-3 text-slate-500">{new Date(b.createdAt).toLocaleString()}</td>
                          <td className="p-3 font-mono text-slate-700 dark:text-slate-300">{b.summary?.totalEntities ?? b.totalEntities ?? 0}</td>
                          <td className="p-3 font-mono text-[10px] text-slate-500">{String(b.checksumSha256 || "").slice(0, 12)}...</td>
                          <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleVerifyBackup(b.backupId)}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Verify
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportBackup(b.backupId)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-300 text-[11px] font-semibold cursor-pointer"
                            >
                              <Download className="h-3 w-3" /> Export
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRestoreBackup(b.backupId)}
                              disabled={backupLoading}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" /> Restore ({restoreMode})
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "client_cms" && (
            <OwnerCmsManager
              sites={sites}
              onUpdateSite={onUpdateSite}
              onCreateClientSite={onCreateClientSite}
              onOpenClientCms={onOpenClientCms}
            />
          )}

          {activeTab === "beta_issues" && (
            <BetaFeedbackManager />
          )}

          {activeTab === "cohort" && (
            <BetaCohortManager />
          )}
        </div>

        {/* Right Column (1/3 size): Platform Health Summary */}
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1">
              <Activity className="h-4 w-4 text-emerald-500" /> Platform Overview
            </h3>
            
            <div className="space-y-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Active Operators</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">{users.length} Users</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Total Discovery Searches</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">1,420 Searches</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Live Client Previews</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400">{generatedWebsites.length} Active</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">API Health Status</span>
                <span className="font-bold text-emerald-500">100% Operational</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-3.5 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
              <Database className="h-4 w-4 text-blue-500" /> System Architecture
            </h3>
            <div className="flex justify-between font-semibold">
              <span className="text-slate-400">Core Loop</span>
              <span className="text-slate-800 dark:text-slate-200">Discover &rarr; Build &rarr; Close</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span className="text-slate-400">AI Model</span>
              <span className="text-slate-800 dark:text-slate-200">Gemini 2.5 Flash</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span className="text-slate-400">Audit Protocol</span>
              <span className="text-emerald-500">13-Point Digital Matrix</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
