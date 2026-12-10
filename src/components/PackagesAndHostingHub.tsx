import { FormEvent, useEffect, useMemo, useState } from "react";
import { GeneratedSite } from "../types";
import {
  CustomerLifecycleCostInput,
  DEFAULT_CUSTOMER_LIFECYCLE_INPUT,
  DEFAULT_HOSTING_ECONOMICS_INPUT,
  HostingClientLedgerEntry,
  HostingEconomicsInput,
  SITESCOUT_RECOMMENDED_PRICING_TABLE,
  SITESCOUT_THREE_SAFEGUARDS,
  SITESCOUT_WEBSITE_PACKAGES,
  buildDefaultHostingEntryFromSite,
  calculateCustomerLifecycleCosts,
  calculateHostingEconomics,
  deleteHostingLedgerEntry,
  loadHostingLedgerEntries,
  saveHostingLedgerEntry
} from "../lib/siteScoutPackages";
import {
  ArrowUpRight,
  Calculator,
  Check,
  Database,
  FileText,
  Globe,
  HardDriveDownload,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Sliders,
  Trash2,
  Wallet
} from "lucide-react";

interface PackagesAndHostingHubProps {
  sites: GeneratedSite[];
  userId?: string | null;
  onOpenClientPortal: (site: GeneratedSite) => void;
  onOpenProposal: (site?: GeneratedSite) => void;
}

export default function PackagesAndHostingHub({
  sites,
  userId,
  onOpenClientPortal,
  onOpenProposal
}: PackagesAndHostingHubProps) {
  const [selectedPortalSiteId, setSelectedPortalSiteId] = useState<string>(sites[0]?.id || "");
  const [economicsInput, setEconomicsInput] = useState<HostingEconomicsInput>({
    ...DEFAULT_HOSTING_ECONOMICS_INPUT
  });

  const [customerCostInput, setCustomerCostInput] = useState<CustomerLifecycleCostInput>({
    ...DEFAULT_CUSTOMER_LIFECYCLE_INPUT
  });

  // Ledger state (persisted per user + synced with userSites)
  const [customLedgerEntries, setCustomLedgerEntries] = useState<HostingClientLedgerEntry[]>([]);
  const [loadingLedger, setLoadingLedger] = useState<boolean>(true);
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState<boolean>(false);

  // Add client form fields
  const [newBusinessName, setNewBusinessName] = useState("");
  const [newDomainName, setNewDomainName] = useState("");
  const [newRenewalDate, setNewRenewalDate] = useState(
    new Date(Date.now() + 330 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [newDomainCost, setNewDomainCost] = useState(450);
  const [newBillingCycle, setNewBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [newMonthlyFee, setNewMonthlyFee] = useState(300);
  const [newAnnualFee, setNewAnnualFee] = useState(3300);
  const [newInfraCost, setNewInfraCost] = useState(35);
  const [newSupportMinutes, setNewSupportMinutes] = useState(15);
  const [newCollectionStatus, setNewCollectionStatus] = useState<"PAID" | "DUE" | "OVERDUE">("PAID");
  const [newBackupStatus, setNewBackupStatus] = useState<"VERIFIED" | "PENDING" | "OVERDUE">("VERIFIED");

  useEffect(() => {
    if (!selectedPortalSiteId && sites.length > 0) {
      setSelectedPortalSiteId(sites[0].id);
    }
  }, [sites, selectedPortalSiteId]);

  useEffect(() => {
    let mounted = true;
    setLoadingLedger(true);
    loadHostingLedgerEntries(userId)
      .then((entries) => {
        if (mounted) {
          setCustomLedgerEntries(entries);
        }
      })
      .finally(() => {
        if (mounted) setLoadingLedger(false);
      });
    return () => {
      mounted = false;
    };
  }, [userId]);

  // Combine persisted ledger rows with generated sites not yet customized in the ledger
  const mergedLedgerEntries = useMemo(() => {
    const byId = new Map<string, HostingClientLedgerEntry>();
    for (const site of sites) {
      const def = buildDefaultHostingEntryFromSite(site, userId);
      byId.set(def.id, def);
    }
    for (const entry of customLedgerEntries) {
      byId.set(entry.id, entry);
    }
    return Array.from(byId.values()).sort((a, b) => a.domainRenewalDate.localeCompare(b.domainRenewalDate));
  }, [sites, customLedgerEntries, userId]);

  const economics = useMemo(() => calculateHostingEconomics(economicsInput), [economicsInput]);
  const customerCosts = useMemo(
    () => calculateCustomerLifecycleCosts(customerCostInput),
    [customerCostInput]
  );

  const ledgerMetrics = useMemo(() => {
    const activeCount = mergedLedgerEntries.length;
    const totalMonthlyBilled = mergedLedgerEntries.reduce(
      (sum, item) =>
        sum + (item.billingCycle === "annual" ? Math.round((item.annualFee || 3300) / 12) : (item.monthlyFee || 0)),
      0
    );
    const totalPaid = mergedLedgerEntries
      .filter((item) => item.collectionStatus === "PAID")
      .reduce(
        (sum, item) =>
          sum + (item.billingCycle === "annual" ? Math.round((item.annualFee || 3300) / 12) : (item.monthlyFee || 0)),
        0
      );
    const totalInfra = mergedLedgerEntries.reduce((sum, item) => sum + (item.hostingInfraCost || 0), 0);
    const totalSupportMinutes = mergedLedgerEntries.reduce(
      (sum, item) => sum + (item.supportMinutesThisMonth || 0),
      0
    );
    const verifiedBackupsCount = mergedLedgerEntries.filter((item) => item.backupStatus === "VERIFIED").length;
    const dueOrOverdueCount = mergedLedgerEntries.filter(
      (item) => item.collectionStatus === "DUE" || item.collectionStatus === "OVERDUE"
    ).length;

    return {
      activeCount,
      totalMonthlyBilled,
      totalPaid,
      totalInfra,
      totalSupportMinutes,
      verifiedBackupsCount,
      dueOrOverdueCount
    };
  }, [mergedLedgerEntries]);

  const handleUpdateEconomics = (field: keyof HostingEconomicsInput, rawValue: string) => {
    const parsed = Number(rawValue);
    setEconomicsInput((prev) => ({
      ...prev,
      [field]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
    }));
  };

  const handlePersistLedgerEntry = async (updated: HostingClientLedgerEntry) => {
    setSavingRowId(updated.id);
    try {
      const next = await saveHostingLedgerEntry(updated, userId);
      setCustomLedgerEntries(next);
    } finally {
      setSavingRowId(null);
    }
  };

  const handleAddLedgerRow = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = newBusinessName.trim();
    const trimmedDomain = newDomainName.trim();
    if (!trimmedName || !trimmedDomain) return;

    const entry: HostingClientLedgerEntry = {
      id: `host_manual_${Date.now()}`,
      userId: userId || undefined,
      ownerId: userId || undefined,
      businessName: trimmedName,
      domainName: trimmedDomain,
      domainRenewalDate: newRenewalDate,
      domainAnnualCost: Number(newDomainCost) || 450,
      billingCycle: newBillingCycle,
      monthlyFee: Number(newMonthlyFee) || 300,
      annualFee: Number(newAnnualFee) || 3300,
      hostingInfraCost: Number(newInfraCost) || 35,
      supportMinutesThisMonth: Number(newSupportMinutes) || 0,
      backupStatus: newBackupStatus,
      lastBackupAt: new Date().toISOString().slice(0, 10),
      sslActive: true,
      uptimePercent: 99.9,
      collectionStatus: newCollectionStatus,
      updatedAt: new Date().toISOString()
    };

    const next = await saveHostingLedgerEntry(entry, userId);
    setCustomLedgerEntries(next);
    setNewBusinessName("");
    setNewDomainName("");
    setShowAddForm(false);
  };

  const handleDeleteRow = async (entryId: string) => {
    const next = await deleteHostingLedgerEntry(entryId, userId);
    setCustomLedgerEntries(next);
  };

  const selectedSite = sites.find((s) => s.id === selectedPortalSiteId) || sites[0];

  return (
    <div className="space-y-8 text-left">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
            SiteScout AI Commercial Standard
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-1">
            Website Packages &amp; Recurring Operations
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Formalized E2,700 once-off website development, E300/month hosting &amp; support, included self-service Client Admin Panel with Three Safeguards, and recurring capacity planning.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {sites.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5">
              <select
                value={selectedSite?.id || ""}
                onChange={(e) => setSelectedPortalSiteId(e.target.value)}
                aria-label="Select website for Client Admin Panel"
                className="bg-transparent px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none cursor-pointer max-w-[190px]"
              >
                {sites.map((site) => (
                  <option key={site.id} value={site.id} className="dark:bg-slate-900">
                    {site.businessName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => selectedSite && onOpenClientPortal(selectedSite)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sliders className="h-3.5 w-3.5" />
                Open Client Admin
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onOpenProposal(selectedSite)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" />
            Generate Quote
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Section 1: Formalized 3-Part Website Packages */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              SiteScout AI — Website Packages
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Self-service website administration is included on every website as a core SiteScout AI selling point, not an optional extra.
            </p>
          </div>
          <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
            Standard Offering: E2,700 Setup + E300/mo
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {SITESCOUT_WEBSITE_PACKAGES.map((pkg) => {
            const isCoreAdmin = pkg.id === "administration";
            return (
              <div
                key={pkg.id}
                className={`rounded-2xl border p-6 flex flex-col justify-between transition-colors ${
                  isCoreAdmin
                    ? "border-blue-300 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20"
                    : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                    <div>
                      <span className="text-xs font-mono font-semibold text-slate-400">
                        {pkg.number}. {pkg.cadenceLabel}
                      </span>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {pkg.title}
                      </h3>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {pkg.priceLabel}
                      </p>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {pkg.cadenceLabel}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {pkg.summary}
                  </p>

                  <ul className="space-y-2 pt-1">
                    {pkg.items.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300"
                      >
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {isCoreAdmin && (
                  <div className="mt-5 pt-4 border-t border-blue-200/70 dark:border-blue-900/50 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                      Core competitive advantage
                    </span>
                    {selectedSite && (
                      <button
                        type="button"
                        onClick={() => onOpenClientPortal(selectedSite)}
                        className="text-xs font-semibold text-blue-700 dark:text-blue-300 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Open Client Panel &rarr;
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 1B: Recommended Pricing Schedule & Transparent Year 1 / Year 2+ Customer Cost */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Recommended SiteScout AI Pricing &amp; Transparent Domain Separation
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Offer clients both monthly (E300/month) and optional annual prepaid (E3,300/year) hosting, with domain registration kept transparent and separate.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCustomerCostInput({ ...DEFAULT_CUSTOMER_LIFECYCLE_INPUT })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Recommended Rates
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Recommended Pricing Table + Adjustable Customer Inputs */}
          <div className="lg:col-span-7 space-y-4">
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3.5">Service</th>
                    <th className="py-2.5 px-3.5">Suggested Charge</th>
                    <th className="py-2.5 px-3.5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {SITESCOUT_RECOMMENDED_PRICING_TABLE.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 px-3.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {row.service}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {row.suggestedChargeLabel}
                      </td>
                      <td className="py-2.5 px-3.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {row.note}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Adjustable Rates for Domain Extension & Optional Annual Discount */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Development (E)
                </label>
                <input
                  type="number"
                  min={0}
                  value={customerCostInput.developmentFee}
                  onChange={(e) =>
                    setCustomerCostInput((prev) => ({
                      ...prev,
                      developmentFee: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Monthly Host (E)
                </label>
                <input
                  type="number"
                  min={0}
                  value={customerCostInput.monthlyHostingFee}
                  onChange={(e) =>
                    setCustomerCostInput((prev) => ({
                      ...prev,
                      monthlyHostingFee: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Annual Prepaid (E)
                </label>
                <input
                  type="number"
                  min={0}
                  value={customerCostInput.annualPrepaidHostingFee}
                  onChange={(e) =>
                    setCustomerCostInput((prev) => ({
                      ...prev,
                      annualPrepaidHostingFee: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Domain Renewal (E/yr)
                </label>
                <input
                  type="number"
                  min={0}
                  value={customerCostInput.domainRenewalFee}
                  onChange={(e) =>
                    setCustomerCostInput((prev) => ({
                      ...prev,
                      domainRenewalFee: Math.max(0, Number(e.target.value) || 0)
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Domain renewal note: E450/year is a suggested starting price, not a guaranteed registrar cost. Adjust above according to the client's actual domain extension (.co.sz, .com, .org) and registrar renewal price.
            </p>
          </div>

          {/* Transparent First-Year vs Year 2+ Customer Totals */}
          <div className="lg:col-span-5 space-y-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Option A: Monthly Hosting (Standard)
                </span>
                <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                  E{customerCostInput.monthlyHostingFee}/mo
                </span>
              </div>
              <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 border-t border-slate-200/80 dark:border-slate-800 pt-2.5">
                <div className="flex justify-between">
                  <span>Year 1 total (E{customerCostInput.developmentFee.toLocaleString()} dev + E{customerCosts.annualHostingOnMonthlyPlan.toLocaleString()} hosting + Yr 1 domain incl.)</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    E{customerCosts.year1TotalMonthlyPlan.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Year 2+ annual (E{customerCosts.annualHostingOnMonthlyPlan.toLocaleString()} hosting + E{customerCosts.year2DomainFee.toLocaleString()} domain renewal)</span>
                  <span className="font-mono tabular-nums font-bold text-blue-700 dark:text-blue-400">
                    E{customerCosts.year2PlusTotalMonthlyPlan.toLocaleString()}/yr
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                  Option B: Annual Prepaid Hosting (Optional)
                </span>
                <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  Save E{customerCosts.annualPrepaidSavings.toLocaleString()}/yr
                </span>
              </div>
              <div className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 border-t border-emerald-200/70 dark:border-emerald-900/50 pt-2.5">
                <div className="flex justify-between">
                  <span>Year 1 total (E{customerCostInput.developmentFee.toLocaleString()} dev + E{customerCosts.annualHostingOnPrepaidPlan.toLocaleString()} prepaid + Yr 1 domain incl.)</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    E{customerCosts.year1TotalAnnualPlan.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Year 2+ annual (E{customerCosts.annualHostingOnPrepaidPlan.toLocaleString()} prepaid + E{customerCosts.year2DomainFee.toLocaleString()} domain renewal)</span>
                  <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                    E{customerCosts.year2PlusTotalAnnualPlan.toLocaleString()}/yr
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                Optional upfront discount: flexible monthly billing remains available so clients are never forced into annual lock-in.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Three Safeguards */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Three Enforced Client Administration Safeguards
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Built directly into every Client Admin Panel session so self-service stays safe and reversible.
              </p>
            </div>
          </div>
          {selectedSite && (
            <button
              type="button"
              onClick={() => onOpenClientPortal(selectedSite)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Test Safeguards on {selectedSite.businessName}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {SITESCOUT_THREE_SAFEGUARDS.map((guard) => (
            <div
              key={guard.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-4 space-y-2"
            >
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400">
                  {guard.number}
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {guard.title}
                </h3>
              </div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-200 leading-relaxed">
                {guard.description}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1 border-t border-slate-200/70 dark:border-slate-800">
                {guard.enforcedMechanism}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: Financial & Capacity Planning (50 Clients = E15,000 MRR Benchmark) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Calculator className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Recurring Hosting Financial Model (50 Clients = E15,000/mo Benchmark)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Track domain renewals, hosting infrastructure, support time, backups, and payment collection before calculating net recurring income.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setEconomicsInput({ ...DEFAULT_HOSTING_ECONOMICS_INPUT })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset 50-Client E300 Model
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Gross Monthly MRR</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              E{economics.grossMonthlyRecurringRevenue.toLocaleString()}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
              {economicsInput.activeHostingClients} clients &times; E{economicsInput.monthlyFeePerClient}/mo
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tracked Expenses + Loss</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1">
              E{(economics.totalMonthlyExpenses + economics.monthlyCollectionLoss).toLocaleString()}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
              Domains, infra, support, backups &amp; uncollected
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Estimated Net Monthly</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
              E{economics.netMonthlyProfit.toLocaleString()}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
              Net margin: {economics.netMarginPercent}%
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Annualized Net Profit</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400 mt-1">
              E{economics.netAnnualProfit.toLocaleString()}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
              Gross annual: E{economics.grossAnnualRecurringRevenue.toLocaleString()}
            </p>
          </div>
        </div>

        {/* Interactive Cost & Revenue Controls + Cost Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Active Hosting Clients
              </label>
              <input
                type="number"
                min={0}
                value={economicsInput.activeHostingClients}
                onChange={(e) => handleUpdateEconomics("activeHostingClients", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Monthly Fee per Client (E)
              </label>
              <input
                type="number"
                min={0}
                value={economicsInput.monthlyFeePerClient}
                onChange={(e) => handleUpdateEconomics("monthlyFeePerClient", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Annual Domain Renewal / Client (E)
              </label>
              <input
                type="number"
                min={0}
                value={economicsInput.annualDomainRenewalCostPerClient}
                onChange={(e) => handleUpdateEconomics("annualDomainRenewalCostPerClient", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Hosting Infrastructure Total / Mo (E)
              </label>
              <input
                type="number"
                min={0}
                value={economicsInput.monthlyHostingInfraTotal}
                onChange={(e) => handleUpdateEconomics("monthlyHostingInfraTotal", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Support Hours / Month
              </label>
              <input
                type="number"
                min={0}
                value={economicsInput.supportHoursPerMonth}
                onChange={(e) => handleUpdateEconomics("supportHoursPerMonth", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Support Hourly Cost (E/hr)
              </label>
              <input
                type="number"
                min={0}
                value={economicsInput.supportHourlyCost}
                onChange={(e) => handleUpdateEconomics("supportHourlyCost", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Backup &amp; Recovery Storage / Mo (E)
              </label>
              <input
                type="number"
                min={0}
                value={economicsInput.monthlyBackupInfraTotal}
                onChange={(e) => handleUpdateEconomics("monthlyBackupInfraTotal", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Payment Uncollected Allowance (%)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={economicsInput.uncollectedPercent}
                onChange={(e) => handleUpdateEconomics("uncollectedPercent", e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>
          </div>

          {/* Tracked Operational Cost Ledger Summary */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-5 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              5 Core Operational Cost Categories
            </h3>
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800 text-xs">
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-700 dark:text-slate-300">1. Domain renewals (monthly reserve)</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  - E{economics.monthlyDomainRenewalReserve.toLocaleString()}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-700 dark:text-slate-300">2. Hosting infrastructure</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  - E{economics.monthlyHostingInfraTotal.toLocaleString()}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-700 dark:text-slate-300">3. Support time allocation</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  - E{economics.monthlySupportTimeCost.toLocaleString()}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-700 dark:text-slate-300">4. Backups &amp; recovery storage</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  - E{economics.monthlyBackupInfraTotal.toLocaleString()}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <span className="text-slate-700 dark:text-slate-300">5. Payment collection leakage</span>
                <span className="font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                  - E{economics.monthlyCollectionLoss.toLocaleString()}
                </span>
              </div>
              <div className="pt-3 flex items-center justify-between gap-2 text-sm font-bold">
                <span className="text-slate-900 dark:text-slate-100">Collected Net Monthly</span>
                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  E{economics.netMonthlyProfit.toLocaleString()} / mo
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Per-Client Hosting, Domain, Support & Payment Collection Ledger */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Server className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Client Hosting, Domain Renewals, Backups &amp; Payment Collection Ledger
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live operational register combining your generated client sites and custom hosting accounts.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm(!showAddForm)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            {showAddForm ? "Close Form" : "Add Hosting Client"}
          </button>
        </div>

        {/* Operational Rollup Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Tracked Sites</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {ledgerMetrics.activeCount}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Monthly Billed</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              E{ledgerMetrics.totalMonthlyBilled.toLocaleString()}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Collected MRR</span>
            <span className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              E{ledgerMetrics.totalPaid.toLocaleString()}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Backups Verified</span>
            <span className="text-lg font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400">
              {ledgerMetrics.verifiedBackupsCount}/{ledgerMetrics.activeCount}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Support Time</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {ledgerMetrics.totalSupportMinutes}m
            </span>
          </div>
        </div>

        {/* Add Custom Client Hosting Row Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddLedgerRow}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          >
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Business Name *
              </label>
              <input
                type="text"
                required
                value={newBusinessName}
                onChange={(e) => setNewBusinessName(e.target.value)}
                placeholder="e.g. Swaziland Builders Ltd"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Domain Name *
              </label>
              <input
                type="text"
                required
                value={newDomainName}
                onChange={(e) => setNewDomainName(e.target.value)}
                placeholder="e.g. swazibuilders.co.sz"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Domain Renewal Date
              </label>
              <input
                type="date"
                value={newRenewalDate}
                onChange={(e) => setNewRenewalDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Hosting Billing Plan
              </label>
              <select
                value={newBillingCycle}
                onChange={(e) => setNewBillingCycle(e.target.value as "monthly" | "annual")}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
              >
                <option value="monthly">Monthly (E300/mo)</option>
                <option value="annual">Annual Prepaid (E3,300/yr)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {newBillingCycle === "annual" ? "Annual Prepaid Hosting Fee (E)" : "Monthly Hosting Fee (E)"}
              </label>
              <input
                type="number"
                min={0}
                value={newBillingCycle === "annual" ? newAnnualFee : newMonthlyFee}
                onChange={(e) =>
                  newBillingCycle === "annual"
                    ? setNewAnnualFee(Number(e.target.value))
                    : setNewMonthlyFee(Number(e.target.value))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Domain Renewal / Yr (E450 base)
              </label>
              <input
                type="number"
                min={0}
                value={newDomainCost}
                onChange={(e) => setNewDomainCost(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Hosting Infra Cost / Mo (E)
              </label>
              <input
                type="number"
                min={0}
                value={newInfraCost}
                onChange={(e) => setNewInfraCost(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Backup Status
              </label>
              <select
                value={newBackupStatus}
                onChange={(e) => setNewBackupStatus(e.target.value as "VERIFIED" | "PENDING" | "OVERDUE")}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
              >
                <option value="VERIFIED">Verified</option>
                <option value="PENDING">Pending</option>
                <option value="OVERDUE">Overdue</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Payment Collection
              </label>
              <select
                value={newCollectionStatus}
                onChange={(e) => setNewCollectionStatus(e.target.value as "PAID" | "DUE" | "OVERDUE")}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
              >
                <option value="PAID">Paid</option>
                <option value="DUE">Due</option>
                <option value="OVERDUE">Overdue</option>
              </select>
            </div>
            <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 hover:bg-blue-500 text-white px-4 py-1.5 text-xs font-semibold cursor-pointer"
              >
                Save Client Hosting Record
              </button>
            </div>
          </form>
        )}

        {/* Ledger Table */}
        {loadingLedger ? (
          <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <RefreshCw className="h-4 w-4 animate-spin text-blue-500" />
            <span>Loading hosting operations ledger...</span>
          </div>
        ) : mergedLedgerEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
            <Database className="h-8 w-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No active client hosting records yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Generate a website preview or click "Add Hosting Client" above to track domain renewals, SSL, uptime, backups, support minutes, and E300/month billing.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-3.5">Client &amp; Domain</th>
                  <th className="py-3 px-3.5">Domain Renewal (Separate)</th>
                  <th className="py-3 px-3.5">SSL &amp; Uptime</th>
                  <th className="py-3 px-3.5">Backups</th>
                  <th className="py-3 px-3.5">Support Time</th>
                  <th className="py-3 px-3.5">Infra Cost</th>
                  <th className="py-3 px-3.5">Hosting Billing Plan</th>
                  <th className="py-3 px-3.5">Payment Collection</th>
                  <th className="py-3 px-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {mergedLedgerEntries.map((row) => {
                  const matchedSite = row.siteId ? sites.find((s) => s.id === row.siteId) : undefined;
                  const rowCycle = row.billingCycle || "monthly";
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-3.5">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{row.businessName}</p>
                        <div className="flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          <Globe className="h-3 w-3 shrink-0" />
                          <span>{row.domainName}</span>
                        </div>
                      </td>

                      <td className="py-3 px-3.5 space-y-1">
                        <input
                          type="date"
                          aria-label={`Domain renewal date for ${row.businessName}`}
                          value={row.domainRenewalDate}
                          onChange={(e) =>
                            handlePersistLedgerEntry({ ...row, domainRenewalDate: e.target.value })
                          }
                          className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-[11px] font-mono tabular-nums text-slate-800 dark:text-slate-200 block"
                        />
                        <div className="flex items-center gap-1 text-[10px] font-mono text-slate-500">
                          <span>E</span>
                          <input
                            type="number"
                            min={0}
                            aria-label={`Domain renewal price for ${row.businessName}`}
                            value={row.domainAnnualCost}
                            onChange={(e) =>
                              handlePersistLedgerEntry({
                                ...row,
                                domainAnnualCost: Math.max(0, Number(e.target.value) || 0)
                              })
                            }
                            className="w-16 rounded border border-slate-200 dark:border-slate-700 bg-transparent px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-800 dark:text-slate-200"
                          />
                          <span>/yr</span>
                        </div>
                      </td>

                      <td className="py-3 px-3.5 font-mono tabular-nums">
                        <span className="block text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          {row.sslActive ? "SSL Active" : "SSL Pending"}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.uptimePercent.toFixed(1)}% uptime
                        </span>
                      </td>

                      <td className="py-3 px-3.5">
                        <select
                          aria-label={`Backup status for ${row.businessName}`}
                          value={row.backupStatus}
                          onChange={(e) =>
                            handlePersistLedgerEntry({
                              ...row,
                              backupStatus: e.target.value as "VERIFIED" | "PENDING" | "OVERDUE",
                              lastBackupAt: new Date().toISOString().slice(0, 10)
                            })
                          }
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-semibold outline-none cursor-pointer"
                        >
                          <option value="VERIFIED">Verified</option>
                          <option value="PENDING">Pending</option>
                          <option value="OVERDUE">Overdue</option>
                        </select>
                        <span className="block text-[10px] font-mono text-slate-400 mt-0.5">
                          {row.lastBackupAt}
                        </span>
                      </td>

                      <td className="py-3 px-3.5">
                        <div className="flex items-center gap-1.5 font-mono tabular-nums">
                          <span>{row.supportMinutesThisMonth}m</span>
                          <button
                            type="button"
                            onClick={() =>
                              handlePersistLedgerEntry({
                                ...row,
                                supportMinutesThisMonth: (row.supportMinutesThisMonth || 0) + 15
                              })
                            }
                            className="rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-[10px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="Log 15 minutes support"
                          >
                            +15m
                          </button>
                        </div>
                      </td>

                      <td className="py-3 px-3.5 font-mono tabular-nums">
                        E{row.hostingInfraCost}
                      </td>

                      <td className="py-3 px-3.5 space-y-1">
                        <select
                          aria-label={`Billing plan for ${row.businessName}`}
                          value={rowCycle}
                          onChange={(e) =>
                            handlePersistLedgerEntry({
                              ...row,
                              billingCycle: e.target.value as "monthly" | "annual"
                            })
                          }
                          className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-semibold outline-none cursor-pointer block"
                        >
                          <option value="monthly">Monthly (E{row.monthlyFee}/mo)</option>
                          <option value="annual">Annual (E{(row.annualFee ?? 3300).toLocaleString()}/yr)</option>
                        </select>
                        <span className="block text-[10px] font-mono text-slate-400">
                          {rowCycle === "annual"
                            ? `E${(row.annualFee ?? 3300).toLocaleString()} prepaid`
                            : `E${(row.monthlyFee * 12).toLocaleString()}/yr billed monthly`}
                        </span>
                      </td>

                      <td className="py-3 px-3.5">
                        <select
                          aria-label={`Collection status for ${row.businessName}`}
                          value={row.collectionStatus}
                          onChange={(e) =>
                            handlePersistLedgerEntry({
                              ...row,
                              collectionStatus: e.target.value as "PAID" | "DUE" | "OVERDUE"
                            })
                          }
                          className={`rounded-lg border px-2 py-1 text-[11px] font-semibold outline-none cursor-pointer ${
                            row.collectionStatus === "PAID"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                              : row.collectionStatus === "DUE"
                                ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
                                : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                          }`}
                        >
                          <option value="PAID">Paid</option>
                          <option value="DUE">Due</option>
                          <option value="OVERDUE">Overdue</option>
                        </select>
                      </td>

                      <td className="py-3 px-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {matchedSite && (
                            <button
                              type="button"
                              onClick={() => onOpenClientPortal(matchedSite)}
                              className="rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                            >
                              Admin
                            </button>
                          )}
                          {row.id.startsWith("host_manual_") && (
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(row.id)}
                              disabled={savingRowId === row.id}
                              aria-label={`Delete hosting record for ${row.businessName}`}
                              className="rounded-lg p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
          <span className="flex items-center gap-1.5">
            <HardDriveDownload className="h-3.5 w-3.5 text-slate-400" />
            <span>Every website includes basic backup and recovery arrangements plus controlled client editing.</span>
          </span>
          <span className="flex items-center gap-1.5 font-mono">
            <Wallet className="h-3.5 w-3.5 text-slate-400" />
            <span>Due or overdue accounts: {ledgerMetrics.dueOrOverdueCount}</span>
          </span>
        </div>
      </section>
    </div>
  );
}
