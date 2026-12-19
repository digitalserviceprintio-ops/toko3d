import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crown,
  Headphones,
  History,
  Lock,
  Package,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShoppingCart,
  Unlock,
  X,
} from 'lucide-react';
import type { PendingPosOrder, Product, Sale, ServiceTransaction } from '../types';
import { formatDateTime, formatIDR, toIntIDR } from '../lib/format';
import {
  loadStaffAssignments,
  loadStockOverrides,
  submitCashierReport,
  subscribeStaffAssignments,
  type StaffAssignment,
} from '../lib/staffReportsStore';
import {
  archiveClosingRecord,
  buildClosingDraftFromLiveData,
  clearActiveClosingDraft,
  DAY_OPTIONS,
  EMPLOYEE_ROLE_ORDER,
  generateSessionNo,
  getTodayDateKey,
  isStoreWithinSchedule,
  loadActiveClosingDraft,
  loadClosingHistory,
  loadSchedule,
  saveActiveClosingDraft,
  saveSchedule,
  subscribeActiveClosingDraft,
  subscribeClosingHistory,
  subscribeSchedule,
  validateEmployeeClosingReport,
  type EmployeeClosingReport,
  type EmployeeRoleKey,
  type OperationalClosingDraft,
  type OperationalClosingRecord,
  type OperationalSchedule,
} from '../lib/operationsStore';

export type OperationalTab = 'schedule' | 'closing' | 'history';

interface OperationalHoursDrawerProps {
  open: boolean;
  tab: OperationalTab;
  onChangeTab: (tab: OperationalTab) => void;
  onClose: () => void;
  storeName: string;
  products: Product[];
  salesHistory: Sale[];
  services?: ServiceTransaction[];
  activeQueue: PendingPosOrder[];
  onTrigger3DSkill?: (skill: 'owner_inspect' | 'warehouse_audit' | 'cashier_report') => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const ROLE_ICON: Record<EmployeeRoleKey, typeof Crown> = {
  cashier: ShoppingCart,
  service: Headphones,
  warehouse: Package,
  owner: Crown,
};

export default function OperationalHoursDrawer({
  open,
  tab,
  onChangeTab,
  onClose,
  storeName,
  products,
  salesHistory,
  services = [],
  activeQueue,
  onTrigger3DSkill,
  onToast,
}: OperationalHoursDrawerProps) {
  const [schedule, setSchedule] = useState<OperationalSchedule>(() => loadSchedule());
  const [scheduleDraft, setScheduleDraft] = useState<OperationalSchedule>(() => loadSchedule());
  const [closingDraft, setClosingDraft] = useState<OperationalClosingDraft | null>(() =>
    loadActiveClosingDraft(),
  );
  const [closingHistory, setClosingHistory] = useState<OperationalClosingRecord[]>(() =>
    loadClosingHistory(),
  );
  const [assignments, setAssignments] = useState<StaffAssignment[]>(() => loadStaffAssignments());
  const [activeRole, setActiveRole] = useState<EmployeeRoleKey>('cashier');
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);

  useEffect(() => subscribeSchedule(setSchedule), []);
  useEffect(() => subscribeActiveClosingDraft(setClosingDraft), []);
  useEffect(() => subscribeClosingHistory(setClosingHistory), []);
  useEffect(() => subscribeStaffAssignments(setAssignments), []);

  // Keep schedule form synced when drawer opens
  useEffect(() => {
    if (open) {
      setScheduleDraft(loadSchedule());
    }
  }, [open]);

  // Auto-initialize a closing draft when switching to Tutup Operasional tab
  useEffect(() => {
    if (!open || tab !== 'closing' || closingDraft) return;
    const overrideCount = Object.keys(loadStockOverrides()).length;
    const fresh = buildClosingDraftFromLiveData({
      sessionNo: schedule.currentSessionNo,
      salesHistory,
      services,
      products,
      activeQueue,
      assignments,
      overrideCount,
    });
    saveActiveClosingDraft(fresh);
    setClosingDraft(fresh);
  }, [open, tab, closingDraft, schedule.currentSessionNo, salesHistory, services, products, activeQueue, assignments]);

  const withinSchedule = useMemo(() => isStoreWithinSchedule(schedule), [schedule]);

  const submittedCount = useMemo(
    () => (closingDraft ? closingDraft.reports.filter((r) => r.status === 'submitted').length : 0),
    [closingDraft],
  );
  const totalStaffCount = closingDraft ? closingDraft.reports.length : EMPLOYEE_ROLE_ORDER.length;
  const allReportsSubmitted = closingDraft !== null && submittedCount === totalStaffCount;

  const activeReport = useMemo<EmployeeClosingReport | null>(() => {
    if (!closingDraft) return null;
    return closingDraft.reports.find((r) => r.role === activeRole) ?? closingDraft.reports[0] ?? null;
  }, [closingDraft, activeRole]);

  const activeValidation = useMemo(
    () => (activeReport ? validateEmployeeClosingReport(activeReport) : { ok: false, errors: [] }),
    [activeReport],
  );

  const cashierVariance = useMemo(() => {
    const c = closingDraft?.reports.find((r) => r.role === 'cashier')?.cashierMetrics;
    if (!c) return 0;
    return c.cashActual - c.cashSystem;
  }, [closingDraft]);

  const selectedHistoryRecord = useMemo(() => {
    if (selectedHistoryId) {
      return closingHistory.find((h) => h.id === selectedHistoryId) ?? closingHistory[0] ?? null;
    }
    return closingHistory[0] ?? null;
  }, [closingHistory, selectedHistoryId]);

  const updateDraftReport = (
    role: EmployeeRoleKey,
    updater: (prev: EmployeeClosingReport) => EmployeeClosingReport,
  ) => {
    if (!closingDraft) return;
    const nextReports = closingDraft.reports.map((r) => {
      if (r.role !== role) return r;
      const updated = updater(r);
      return {
        ...updated,
        updatedAtIso: new Date().toISOString(),
      };
    });
    // Keep Owner's verifiedCashVariance automatically aligned with Cashier's correction
    const cMetrics = nextReports.find((r) => r.role === 'cashier')?.cashierMetrics;
    const syncedVariance = cMetrics ? cMetrics.cashActual - cMetrics.cashSystem : 0;
    const finalReports = nextReports.map((r) =>
      r.role === 'owner' && r.ownerMetrics
        ? { ...r, ownerMetrics: { ...r.ownerMetrics, verifiedCashVariance: syncedVariance } }
        : r,
    );
    const nextDraft: OperationalClosingDraft = { ...closingDraft, reports: finalReports };
    saveActiveClosingDraft(nextDraft);
    setClosingDraft(nextDraft);
  };

  const handleRefreshLiveMetrics = () => {
    const overrideCount = Object.keys(loadStockOverrides()).length;
    const fresh = buildClosingDraftFromLiveData({
      sessionNo: schedule.currentSessionNo,
      salesHistory,
      services,
      products,
      activeQueue,
      assignments,
      overrideCount,
    });
    if (!closingDraft) {
      saveActiveClosingDraft(fresh);
      setClosingDraft(fresh);
      onToast('Data rekap terbaru berhasil dimuat.', 'success');
      return;
    }
    // Merge fresh system numbers while keeping employee notes, physical cash count & checkboxes
    const mergedReports = fresh.reports.map((fr) => {
      const old = closingDraft.reports.find((o) => o.role === fr.role);
      if (!old) return fr;
      if (old.status === 'submitted') return old;
      return {
        ...fr,
        employeeName: old.employeeName || fr.employeeName,
        correctionNotes: old.correctionNotes,
        checklist: old.checklist.map((item) => {
          const match = fr.checklist.find((fi) => fi.id === item.id);
          return match ? { ...match, checked: item.checked } : item;
        }),
        cashierMetrics:
          fr.cashierMetrics && old.cashierMetrics
            ? {
                ...fr.cashierMetrics,
                cashActual: old.cashierMetrics.cashActual,
                receiptsPrinted: old.cashierMetrics.receiptsPrinted,
              }
            : fr.cashierMetrics,
        serviceMetrics:
          fr.serviceMetrics && old.serviceMetrics
            ? { ...fr.serviceMetrics, complaintsCount: old.serviceMetrics.complaintsCount }
            : fr.serviceMetrics,
        warehouseMetrics:
          fr.warehouseMetrics && old.warehouseMetrics
            ? {
                ...fr.warehouseMetrics,
                physicalVarianceCount: old.warehouseMetrics.physicalVarianceCount,
              }
            : fr.warehouseMetrics,
        ownerMetrics:
          fr.ownerMetrics && old.ownerMetrics
            ? { ...fr.ownerMetrics, nextDayPlan: old.ownerMetrics.nextDayPlan }
            : fr.ownerMetrics,
        recapConfirmed: false,
        correctionVerified: false,
      };
    });
    const nextDraft: OperationalClosingDraft = { ...closingDraft, reports: mergedReports };
    saveActiveClosingDraft(nextDraft);
    setClosingDraft(nextDraft);
    onToast('Angka sistem disinkronkan ulang. Mohon cek & konfirmasi ulang laporan draft.', 'success');
  };

  const handleSaveSchedule = () => {
    const saved = saveSchedule({
      ...scheduleDraft,
      openTime: scheduleDraft.openTime || '08:00',
      closeTime: scheduleDraft.closeTime || '21:00',
      activeDays: scheduleDraft.activeDays.length > 0 ? scheduleDraft.activeDays : [1, 2, 3, 4, 5, 6, 0],
    });
    setSchedule(saved);
    setScheduleDraft(saved);
    onToast('Jadwal jam operasional berhasil disimpan.', 'success');
  };

  const handleToggleDay = (dayVal: number) => {
    setScheduleDraft((prev) => {
      const exists = prev.activeDays.includes(dayVal);
      if (exists && prev.activeDays.length === 1) return prev;
      return {
        ...prev,
        activeDays: exists
          ? prev.activeDays.filter((d) => d !== dayVal)
          : [...prev.activeDays, dayVal],
      };
    });
  };

  const handleOpenOperations = () => {
    const now = new Date();
    const todayPrefix = `OPR-${getTodayDateKey(now).replace(/-/g, '')}`;
    const todayCount = closingHistory.filter((h) => h.sessionNo.startsWith(todayPrefix)).length;
    const nextSession = generateSessionNo(now, todayCount + 1);
    const saved = saveSchedule({
      ...schedule,
      ...scheduleDraft,
      isOpen: true,
      currentSessionNo: nextSession,
      lastOpenedAtIso: now.toISOString(),
    });
    clearActiveClosingDraft();
    setClosingDraft(null);
    setSchedule(saved);
    setScheduleDraft(saved);
    onToast(`Toko resmi DIBUKA untuk sesi ${nextSession}.`, 'success');
  };

  const handleSubmitEmployeeReport = (role: EmployeeRoleKey) => {
    const target = closingDraft?.reports.find((r) => r.role === role);
    if (!target || !closingDraft) return;
    const check = validateEmployeeClosingReport(target);
    if (!check.ok) {
      onToast(check.errors[0], 'error');
      return;
    }
    updateDraftReport(role, (prev) => ({
      ...prev,
      status: 'submitted',
      submittedAtIso: new Date().toISOString(),
    }));
    if (role === 'cashier') onTrigger3DSkill?.('cashier_report');
    else if (role === 'warehouse') onTrigger3DSkill?.('warehouse_audit');
    else if (role === 'owner') onTrigger3DSkill?.('owner_inspect');

    const remaining = closingDraft.reports.filter(
      (r) => r.role !== role && r.status !== 'submitted',
    );
    if (remaining.length > 0) {
      setActiveRole(remaining[0].role);
      onToast(
        `Laporan ${target.roleLabel} berhasil diserahkan. Lanjutkan rekap ${remaining[0].roleLabel}.`,
        'success',
      );
    } else {
      onToast(
        `Seluruh ${closingDraft.reports.length}/${closingDraft.reports.length} laporan pegawai sudah diserahkan! Siap tutup operasional.`,
        'success',
      );
    }
  };

  const handleReopenEmployeeReport = (role: EmployeeRoleKey) => {
    updateDraftReport(role, (prev) => ({
      ...prev,
      status: 'draft',
      submittedAtIso: undefined,
    }));
    onToast('Laporan dibuka kembali untuk dikoreksi ulang.', 'success');
  };

  const handleFinalizeClosing = () => {
    if (!closingDraft) return;
    if (!allReportsSubmitted) {
      onToast(
        `Belum bisa tutup operasional: masih ${totalStaffCount - submittedCount} pegawai yang belum menyerahkan laporan.`,
        'error',
      );
      return;
    }

    const cashierRep = closingDraft.reports.find((r) => r.role === 'cashier');
    const ownerRep = closingDraft.reports.find((r) => r.role === 'owner');
    const cMetrics = cashierRep?.cashierMetrics;
    const nowIso = new Date().toISOString();

    const record: OperationalClosingRecord = {
      id: `cls_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sessionNo: closingDraft.sessionNo,
      dateKey: closingDraft.dateKey,
      openTime: schedule.openTime,
      closeTime: schedule.closeTime,
      closedAtIso: nowIso,
      closedBy: ownerRep?.employeeName || 'Owner / Manajer',
      totalSales: cMetrics?.grossSales ?? 0,
      totalTransactions: cMetrics?.transactionsCount ?? 0,
      cashSystem: cMetrics?.cashSystem ?? 0,
      cashActual: cMetrics?.cashActual ?? 0,
      cashVariance: (cMetrics?.cashActual ?? 0) - (cMetrics?.cashSystem ?? 0),
      finalNote:
        closingDraft.finalNote.trim() ||
        `Tutup operasional sesi ${closingDraft.sessionNo} telah melalui rekap & koreksi 4 pegawai.`,
      reports: closingDraft.reports,
    };

    const nextHistory = archiveClosingRecord(record);
    setClosingHistory(nextHistory);
    setSelectedHistoryId(record.id);

    // Push cashier closing recap into Owner's Staff Reports drawer too
    if (cMetrics) {
      submitCashierReport({
        periodType: 'harian',
        periodKey: closingDraft.dateKey,
        periodLabel: `Tutup Operasional (${closingDraft.dateKey})`,
        cashierName: cashierRep?.employeeName || 'Kasir Utama',
        totalTransactions: cMetrics.transactionsCount,
        totalItemsSold: cMetrics.itemsSold,
        grossSales: cMetrics.grossSales,
        totalCogs: ownerRep?.ownerMetrics?.totalCogs ?? 0,
        grossProfit: ownerRep?.ownerMetrics?.grossProfit ?? 0,
        cashTotal: cMetrics.cashActual,
        nonCashTotal: cMetrics.nonCashTotal,
        cashReceived: cMetrics.cashActual,
        changeAmount: 0,
        notes: `[Tutup Operasional ${closingDraft.sessionNo}] Selisih kas: ${formatIDR(record.cashVariance)}. ${cashierRep?.correctionNotes || 'Data sudah dikoreksi.'}`,
      });
    }

    const closedSchedule = saveSchedule({
      ...schedule,
      isOpen: false,
      lastClosedAtIso: nowIso,
    });
    setSchedule(closedSchedule);
    setScheduleDraft(closedSchedule);
    clearActiveClosingDraft();
    setClosingDraft(null);
    onTrigger3DSkill?.('owner_inspect');
    onChangeTab('history');
    onToast(
      `Tutup operasional sesi ${record.sessionNo} selesai! Seluruh laporan 4 pegawai diarsipkan.`,
      'success',
    );
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/45 no-print" onClick={onClose} />
      <aside className="relative z-10 w-full max-w-4xl bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 text-white ${
                schedule.isOpen ? 'bg-teal-700' : 'bg-rose-600'
              }`}
            >
              <Clock className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  Jam Operasional & Tutup Operasional
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    schedule.isOpen
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  {schedule.isOpen ? 'TOKO BUKA' : 'TOKO TUTUP'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {storeName} · Sesi {schedule.currentSessionNo} · Jadwal {schedule.openTime}–{schedule.closeTime}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {tab === 'history' && selectedHistoryRecord && (
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                aria-label="Cetak berita acara tutup operasional"
              >
                <Printer className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Cetak Berita Acara</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              aria-label="Tutup panel operasional"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto shrink-0 no-print">
          {(
            [
              { id: 'schedule', label: 'Jam Operasional', icon: Clock, badge: '' },
              {
                id: 'closing',
                label: 'Tutup Operasional (Wajib Laporan)',
                icon: Lock,
                badge: closingDraft ? `${submittedCount}/${totalStaffCount}` : '',
              },
              {
                id: 'history',
                label: 'Riwayat Tutup',
                icon: History,
                badge: closingHistory.length > 0 ? String(closingHistory.length) : '',
              },
            ] as { id: OperationalTab; label: string; icon: typeof Clock; badge: string }[]
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                {t.badge && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                      active ? 'bg-white text-teal-800' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#f8fafc]">
          {/* TAB 1: JAM OPERASIONAL */}
          {tab === 'schedule' && (
            <div className="space-y-4">
              {/* Status Hero Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {schedule.isOpen ? (
                      <Unlock className="w-4.5 h-4.5 text-emerald-700" />
                    ) : (
                      <Lock className="w-4.5 h-4.5 text-rose-600" />
                    )}
                    <h3 className="text-base font-bold text-slate-900">
                      {schedule.isOpen
                        ? 'Operasional Toko Sedang Berjalan'
                        : 'Operasional Toko Sedang Ditutup'}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600">
                    Jadwal harian: <strong>{schedule.openTime}</strong> –{' '}
                    <strong>{schedule.closeTime}</strong> ·{' '}
                    {withinSchedule ? 'Dalam jam operasional.' : 'Di luar jam operasional.'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {schedule.lastOpenedAtIso
                      ? `Terakhir dibuka: ${formatDateTime(new Date(schedule.lastOpenedAtIso))}`
                      : ''}
                    {schedule.lastClosedAtIso
                      ? ` · Terakhir ditutup: ${formatDateTime(new Date(schedule.lastClosedAtIso))}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {schedule.isOpen ? (
                    <button
                      type="button"
                      onClick={() => onChangeTab('closing')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Mulai Tutup Operasional</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenOperations}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Buka Operasional Baru</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Quick Live Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Sesi Aktif</div>
                  <div className="text-xs font-bold font-mono text-slate-900 mt-1 truncate">
                    {schedule.currentSessionNo}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Antrean Aktif</div>
                  <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {activeQueue.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Progres Tutup Hari Ini</div>
                  <div className="text-lg font-bold text-teal-700 tabular-nums mt-0.5">
                    {closingDraft ? `${submittedCount}/${totalStaffCount}` : '0/4'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Total Arsip Tutup</div>
                  <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {closingHistory.length}
                  </div>
                </div>
              </div>

              {/* Schedule Configuration Form */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Pengaturan Jam Operasional</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Atur jam buka, jam tutup, hari operasional aktif, dan catatan shift harian.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Jam Buka</span>
                    <input
                      type="time"
                      value={scheduleDraft.openTime}
                      onChange={(e) =>
                        setScheduleDraft((p) => ({ ...p, openTime: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Jam Tutup</span>
                    <input
                      type="time"
                      value={scheduleDraft.closeTime}
                      onChange={(e) =>
                        setScheduleDraft((p) => ({ ...p, closeTime: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    />
                  </label>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-slate-700 block">
                    Hari Operasional Aktif
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {DAY_OPTIONS.map((d) => {
                      const active = scheduleDraft.activeDays.includes(d.value);
                      return (
                        <button
                          key={d.value}
                          type="button"
                          onClick={() => handleToggleDay(d.value)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {d.short}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Catatan Jam Istirahat / Shift
                  </span>
                  <textarea
                    rows={2}
                    value={scheduleDraft.breakNote}
                    onChange={(e) =>
                      setScheduleDraft((p) => ({ ...p, breakNote: e.target.value }))
                    }
                    placeholder="Mis. Istirahat siang bergantian tanpa menutup kasir..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                  />
                </label>

                <div className="flex justify-end pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleSaveSchedule}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Simpan Jam Operasional</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: TUTUP OPERASIONAL (WAJIB REKAP & KOREKSI PER PEGAWAI) */}
          {tab === 'closing' && closingDraft && (
            <div className="space-y-4">
              {/* Gate / Progress Banner */}
              <div
                className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  allReportsSubmitted
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : 'border-amber-200 bg-amber-50/70'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {allReportsSubmitted ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5">
                    <div
                      className={`text-xs font-bold ${
                        allReportsSubmitted ? 'text-emerald-900' : 'text-amber-900'
                      }`}
                    >
                      {allReportsSubmitted
                        ? 'Seluruh Laporan Pegawai Lengkap & Terverifikasi!'
                        : `Wajib Rekap & Koreksi Pegawai (${submittedCount}/${totalStaffCount} Selesai)`}
                    </div>
                    <p
                      className={`text-[11px] ${
                        allReportsSubmitted ? 'text-emerald-800' : 'text-amber-800'
                      }`}
                    >
                      {allReportsSubmitted
                        ? 'Semua pegawai (Kasir, Staf Layanan, Pegawai Gudang, dan Owner) sudah menyerahkan laporannya. Toko siap ditutup.'
                        : 'Tutup operasional terkunci sampai setiap pegawai merekap ulang, mengoreksi selisih fisik, mencentang checklist, dan menyerahkan laporan detailnya.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshLiveMetrics}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sinkronkan Data Live</span>
                </button>
              </div>

              {activeQueue.length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 flex items-center gap-2 text-xs text-rose-800">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Perhatian: masih ada <strong>{activeQueue.length} antrean pelanggan aktif</strong>{' '}
                    di Toko Virtual 3D. Pastikan seluruh antrean diselesaikan atau dibatalkan sebelum
                    tutup toko.
                  </span>
                </div>
              )}

              {/* 4 Employee Report Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                {closingDraft.reports.map((rep) => {
                  const Icon = ROLE_ICON[rep.role];
                  const isActive = activeRole === rep.role;
                  const done = rep.status === 'submitted';
                  return (
                    <button
                      key={rep.role}
                      type="button"
                      onClick={() => setActiveRole(rep.role)}
                      className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                        isActive
                          ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700/20'
                          : done
                            ? 'border-emerald-200 bg-white hover:bg-emerald-50/40'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            done ? 'text-emerald-700' : isActive ? 'text-teal-700' : 'text-slate-500'
                          }`}
                        />
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                            done
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {done ? 'Diserahkan' : 'Wajib Koreksi'}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-slate-900 mt-2 truncate">
                        {rep.roleLabel}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">{rep.employeeName}</div>
                    </button>
                  );
                })}
              </div>

              {/* Active Employee Detailed Recap & Correction Form */}
              {activeReport && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Laporan Detail & Koreksi — {activeReport.roleLabel}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {activeReport.status === 'submitted' && activeReport.submittedAtIso
                          ? `Sudah diserahkan pada ${formatDateTime(new Date(activeReport.submittedAtIso))}.`
                          : 'Periksa setiap angka, koreksi bila ada selisih fisik, lalu centang konfirmasi wajib.'}
                      </p>
                    </div>
                    {activeReport.status === 'submitted' && (
                      <button
                        type="button"
                        onClick={() => handleReopenEmployeeReport(activeReport.role)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Koreksi Ulang</span>
                      </button>
                    )}
                  </div>

                  {/* Employee Name */}
                  <label className="block max-w-sm space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Nama Pegawai Penanggung Jawab *
                    </span>
                    <input
                      type="text"
                      disabled={activeReport.status === 'submitted'}
                      value={activeReport.employeeName}
                      onChange={(e) =>
                        updateDraftReport(activeReport.role, (p) => ({
                          ...p,
                          employeeName: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    />
                  </label>

                  {/* Role-specific Recap & Correction Inputs */}
                  {activeReport.role === 'cashier' && activeReport.cashierMetrics && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                          <div className="text-[11px] text-slate-500">Total Transaksi</div>
                          <div className="text-base font-bold tabular-nums text-slate-900">
                            {activeReport.cashierMetrics.transactionsCount}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                          <div className="text-[11px] text-slate-500">Total Item Terjual</div>
                          <div className="text-base font-bold tabular-nums text-slate-900">
                            {activeReport.cashierMetrics.itemsSold}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                          <div className="text-[11px] text-slate-500">Omzet Penjualan</div>
                          <div className="text-sm font-bold tabular-nums text-slate-900">
                            {formatIDR(activeReport.cashierMetrics.grossSales)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                          <div className="text-[11px] text-slate-500">Non-Tunai (QRIS/TF)</div>
                          <div className="text-sm font-bold tabular-nums text-slate-900">
                            {formatIDR(activeReport.cashierMetrics.nonCashTotal)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-teal-50/50 border border-teal-200">
                        <div>
                          <div className="text-[11px] font-semibold text-slate-600">
                            Kas Tunai Sistem
                          </div>
                          <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-1">
                            {formatIDR(activeReport.cashierMetrics.cashSystem)}
                          </div>
                        </div>
                        <label className="block space-y-1">
                          <span className="text-[11px] font-semibold text-slate-700">
                            Koreksi Uang Fisik Laci (Rp) *
                          </span>
                          <input
                            type="number"
                            min={0}
                            disabled={activeReport.status === 'submitted'}
                            value={activeReport.cashierMetrics.cashActual}
                            onChange={(e) =>
                              updateDraftReport('cashier', (p) => ({
                                ...p,
                                cashierMetrics: p.cashierMetrics
                                  ? { ...p.cashierMetrics, cashActual: Math.max(0, toIntIDR(Number(e.target.value))) }
                                  : undefined,
                              }))
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold tabular-nums disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                          />
                        </label>
                        <div>
                          <div className="text-[11px] font-semibold text-slate-600">
                            Selisih Kas (Fisik − Sistem)
                          </div>
                          <div
                            className={`text-sm font-bold font-mono tabular-nums mt-1 ${
                              cashierVariance === 0
                                ? 'text-emerald-700'
                                : cashierVariance < 0
                                  ? 'text-rose-600'
                                  : 'text-amber-700'
                            }`}
                          >
                            {cashierVariance === 0
                              ? 'Pas (Rp 0)'
                              : `${cashierVariance > 0 ? '+' : '-'}${formatIDR(Math.abs(cashierVariance))}`}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeReport.role === 'service' && activeReport.serviceMetrics && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                        <div className="text-[11px] text-slate-500">Pesanan Dibantu</div>
                        <div className="text-base font-bold tabular-nums text-slate-900">
                          {activeReport.serviceMetrics.assistedOrders}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                        <div className="text-[11px] text-slate-500">Omzet Bantuan</div>
                        <div className="text-sm font-bold tabular-nums text-slate-900">
                          {formatIDR(activeReport.serviceMetrics.assistedSales)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                        <div className="text-[11px] text-slate-500">Fee Jasa Konter</div>
                        <div className="text-sm font-bold tabular-nums text-slate-900">
                          {formatIDR(activeReport.serviceMetrics.serviceFeeTotal)}
                        </div>
                      </div>
                      <label className="rounded-lg bg-teal-50/50 border border-teal-200 p-2.5 block space-y-1">
                        <span className="text-[11px] font-semibold text-slate-700">
                          Keluhan Pelanggan
                        </span>
                        <input
                          type="number"
                          min={0}
                          disabled={activeReport.status === 'submitted'}
                          value={activeReport.serviceMetrics.complaintsCount}
                          onChange={(e) =>
                            updateDraftReport('service', (p) => ({
                              ...p,
                              serviceMetrics: p.serviceMetrics
                                ? {
                                    ...p.serviceMetrics,
                                    complaintsCount: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                  }
                                : undefined,
                            }))
                          }
                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs font-bold tabular-nums disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                  )}

                  {activeReport.role === 'warehouse' && activeReport.warehouseMetrics && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                        <div className="text-[11px] text-slate-500">SKU Diperiksa</div>
                        <div className="text-base font-bold tabular-nums text-slate-900">
                          {activeReport.warehouseMetrics.skuChecked}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                        <div className="text-[11px] text-slate-500">Total Unit Stok</div>
                        <div className="text-base font-bold tabular-nums text-slate-900">
                          {activeReport.warehouseMetrics.totalUnits}
                        </div>
                      </div>
                      <div className="rounded-lg bg-amber-50 border border-amber-200 p-3">
                        <div className="text-[11px] text-amber-800">Menipis / Habis</div>
                        <div className="text-base font-bold tabular-nums text-amber-900">
                          {activeReport.warehouseMetrics.lowStockCount} /{' '}
                          {activeReport.warehouseMetrics.outOfStockCount}
                        </div>
                      </div>
                      <label className="rounded-lg bg-teal-50/50 border border-teal-200 p-2.5 block space-y-1">
                        <span className="text-[11px] font-semibold text-slate-700">
                          Selisih Fisik SKU
                        </span>
                        <input
                          type="number"
                          min={0}
                          disabled={activeReport.status === 'submitted'}
                          value={activeReport.warehouseMetrics.physicalVarianceCount}
                          onChange={(e) =>
                            updateDraftReport('warehouse', (p) => ({
                              ...p,
                              warehouseMetrics: p.warehouseMetrics
                                ? {
                                    ...p.warehouseMetrics,
                                    physicalVarianceCount: Math.max(
                                      0,
                                      Math.round(Number(e.target.value) || 0),
                                    ),
                                  }
                                : undefined,
                            }))
                          }
                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs font-bold tabular-nums disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                  )}

                  {activeReport.role === 'owner' && activeReport.ownerMetrics && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                          <div className="text-[11px] text-slate-500">Total Pendapatan</div>
                          <div className="text-sm font-bold tabular-nums text-slate-900">
                            {formatIDR(activeReport.ownerMetrics.totalRevenue)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                          <div className="text-[11px] text-slate-500">Laba Kotor</div>
                          <div className="text-sm font-bold tabular-nums text-teal-700">
                            {formatIDR(activeReport.ownerMetrics.grossProfit)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 col-span-2 sm:col-span-1">
                          <div className="text-[11px] text-slate-500">Verifikasi Selisih Kas</div>
                          <div
                            className={`text-sm font-bold tabular-nums ${
                              cashierVariance === 0 ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {cashierVariance === 0
                              ? 'Pas (Rp 0)'
                              : `${cashierVariance > 0 ? '+' : '-'}${formatIDR(Math.abs(cashierVariance))}`}
                          </div>
                        </div>
                      </div>
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-slate-700">
                          Rencana / Tindak Lanjut Hari Berikutnya
                        </span>
                        <input
                          type="text"
                          disabled={activeReport.status === 'submitted'}
                          value={activeReport.ownerMetrics.nextDayPlan}
                          onChange={(e) =>
                            updateDraftReport('owner', (p) => ({
                              ...p,
                              ownerMetrics: p.ownerMetrics
                                ? { ...p.ownerMetrics, nextDayPlan: e.target.value }
                                : undefined,
                            }))
                          }
                          placeholder="Mis. Restock kabel data, setoran kas pagi, briefing shift..."
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                        />
                      </label>
                    </div>
                  )}

                  {/* Mandatory Checklist */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-800">
                      Checklist Rekap & Koreksi Wajib ({activeReport.roleLabel})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {activeReport.checklist.map((item) => (
                        <label
                          key={item.id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            item.checked
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={activeReport.status === 'submitted'}
                            checked={item.checked}
                            onChange={(e) =>
                              updateDraftReport(activeReport.role, (p) => ({
                                ...p,
                                checklist: p.checklist.map((c) =>
                                  c.id === item.id ? { ...c, checked: e.target.checked } : c,
                                ),
                              }))
                            }
                            className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Correction Notes */}
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-slate-800">
                      Catatan Koreksi / Temuan Selisih
                    </span>
                    <textarea
                      rows={2}
                      disabled={activeReport.status === 'submitted'}
                      value={activeReport.correctionNotes}
                      onChange={(e) =>
                        updateDraftReport(activeReport.role, (p) => ({
                          ...p,
                          correctionNotes: e.target.value,
                        }))
                      }
                      placeholder="Tuliskan hasil pemeriksaan ulang atau penjelasan jika ada selisih kas, stok, maupun keluhan pelanggan..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    />
                  </label>

                  {/* Two Mandatory Attestation Checkboxes */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                    <label className="flex items-start gap-2.5 text-xs text-slate-800 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={activeReport.status === 'submitted'}
                        checked={activeReport.recapConfirmed}
                        onChange={(e) =>
                          updateDraftReport(activeReport.role, (p) => ({
                            ...p,
                            recapConfirmed: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>
                        Saya menyatakan seluruh data pada bagian {activeReport.roleLabel} telah{' '}
                        <strong>direkap ulang</strong> dengan lengkap.
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5 text-xs text-slate-800 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={activeReport.status === 'submitted'}
                        checked={activeReport.correctionVerified}
                        onChange={(e) =>
                          updateDraftReport(activeReport.role, (p) => ({
                            ...p,
                            correctionVerified: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>
                        Saya telah <strong>mengoreksi seluruh selisih</strong> dan memastikan laporan
                        sesuai kondisi fisik sebelum diserahkan.
                      </span>
                    </label>
                  </div>

                  {/* Inline validation feedback */}
                  {activeReport.status !== 'submitted' && !activeValidation.ok && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
                      {activeValidation.errors.map((err, i) => (
                        <div key={i} className="text-[11px] text-amber-900 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                          <span>{err}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Submit Employee Report Button */}
                  {activeReport.status !== 'submitted' && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={!activeValidation.ok}
                        onClick={() => handleSubmitEmployeeReport(activeReport.role)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Serahkan Laporan {activeReport.roleLabel}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Final Close Operations Box */}
              <div className="rounded-xl border border-slate-300 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Finalisasi Tutup Operasional
                    </h3>
                    <p className="text-xs text-slate-500">
                      Status pengumpulan laporan wajib: <strong>{submittedCount}/{totalStaffCount} pegawai</strong>.
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Selisih Kas Final</div>
                    <div
                      className={`text-sm font-bold tabular-nums ${
                        cashierVariance === 0 ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {cashierVariance === 0
                        ? 'Pas (Rp 0)'
                        : `${cashierVariance > 0 ? '+' : '-'}${formatIDR(Math.abs(cashierVariance))}`}
                    </div>
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={closingDraft.finalNote}
                  onChange={(e) => {
                    const nextDraft = { ...closingDraft, finalNote: e.target.value };
                    saveActiveClosingDraft(nextDraft);
                    setClosingDraft(nextDraft);
                  }}
                  placeholder="Catatan berita acara penutupan operasional (opsional)..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                />

                <button
                  type="button"
                  disabled={!allReportsSubmitted}
                  onClick={handleFinalizeClosing}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  <span>
                    {allReportsSubmitted
                      ? 'Selesaikan Tutup Operasional & Arsipkan Laporan'
                      : `Terkunci — Selesaikan ${totalStaffCount - submittedCount} Laporan Pegawai Lagi`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: RIWAYAT TUTUP OPERASIONAL */}
          {tab === 'history' && (
            <div className="space-y-4">
              {closingHistory.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-2">
                  <History className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-slate-800">
                    Belum Ada Riwayat Tutup Operasional
                  </div>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Setelah seluruh pegawai menyelesaikan rekap, koreksi, dan tutup operasional,
                    arsip berita acara akan muncul di sini.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="space-y-2 no-print">
                    {closingHistory.map((h) => {
                      const active = selectedHistoryRecord?.id === h.id;
                      return (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() => setSelectedHistoryId(h.id)}
                          className={`w-full text-left p-3.5 rounded-xl border cursor-pointer transition-colors ${
                            active
                              ? 'border-teal-700 bg-teal-50/70'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold font-mono text-slate-900">
                              {h.sessionNo}
                            </span>
                            <span className="text-[10px] font-semibold text-slate-500">
                              {h.dateKey}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-teal-800 tabular-nums mt-1">
                            {formatIDR(h.totalSales)}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {h.totalTransactions} trx · Selisih{' '}
                            <span
                              className={
                                h.cashVariance === 0
                                  ? 'text-emerald-700 font-semibold'
                                  : 'text-rose-600 font-semibold'
                              }
                            >
                              {formatIDR(h.cashVariance)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {selectedHistoryRecord && (
                    <div
                      id="printable-closing"
                      className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                    >
                      <div className="pb-3 border-b border-slate-200">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">
                              Berita Acara Tutup Operasional — {selectedHistoryRecord.sessionNo}
                            </h3>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {storeName} · Jadwal {selectedHistoryRecord.openTime}–
                              {selectedHistoryRecord.closeTime} · Ditutup{' '}
                              {formatDateTime(new Date(selectedHistoryRecord.closedAtIso))} oleh{' '}
                              {selectedHistoryRecord.closedBy}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                          <div className="text-[10px] text-slate-500">Omzet</div>
                          <div className="text-xs font-bold tabular-nums text-slate-900">
                            {formatIDR(selectedHistoryRecord.totalSales)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                          <div className="text-[10px] text-slate-500">Kas Sistem</div>
                          <div className="text-xs font-bold tabular-nums text-slate-900">
                            {formatIDR(selectedHistoryRecord.cashSystem)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                          <div className="text-[10px] text-slate-500">Kas Fisik</div>
                          <div className="text-xs font-bold tabular-nums text-slate-900">
                            {formatIDR(selectedHistoryRecord.cashActual)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                          <div className="text-[10px] text-slate-500">Selisih</div>
                          <div
                            className={`text-xs font-bold tabular-nums ${
                              selectedHistoryRecord.cashVariance === 0
                                ? 'text-emerald-700'
                                : 'text-rose-600'
                            }`}
                          >
                            {formatIDR(selectedHistoryRecord.cashVariance)}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <div className="text-xs font-bold text-slate-800">
                          Laporan Detail & Verifikasi Pegawai ({selectedHistoryRecord.reports.length}
                          /4 Diserahkan)
                        </div>
                        {selectedHistoryRecord.reports.map((rep) => (
                          <div
                            key={rep.role}
                            className="rounded-lg border border-slate-200 p-3 space-y-1 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">
                                {rep.roleLabel} — {rep.employeeName}
                              </span>
                              <span className="text-[10px] font-semibold text-emerald-700">
                                Direkap & Dikoreksi
                              </span>
                            </div>
                            {rep.correctionNotes && (
                              <p className="text-[11px] text-slate-700">
                                Catatan Koreksi: {rep.correctionNotes}
                              </p>
                            )}
                            {rep.ownerMetrics?.nextDayPlan && (
                              <p className="text-[11px] text-teal-800">
                                Rencana Besok: {rep.ownerMetrics.nextDayPlan}
                              </p>
                            )}
                            <p className="text-[10px] text-slate-500">
                              Checklist: {rep.checklist.filter((c) => c.checked).length}/
                              {rep.checklist.length} selesai
                              {rep.submittedAtIso
                                ? ` · Diserahkan ${formatDateTime(new Date(rep.submittedAtIso))}`
                                : ''}
                            </p>
                          </div>
                        ))}
                      </div>

                      {selectedHistoryRecord.finalNote && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700">
                          <strong>Catatan Penutupan:</strong> {selectedHistoryRecord.finalNote}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
