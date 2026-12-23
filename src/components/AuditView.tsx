import { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatDateTime, formatIDR } from '../lib/format';
import { decideApproval } from '../lib/storeService';
import type {
  AppNotification,
  Approval,
  AuditLog,
  CashAccount,
  ChartOfAccount,
  Expense,
  JournalEntry,
  Product,
  Sale,
  Shift,
  UserProfile,
} from '../types';

interface AuditViewProps {
  profile: UserProfile;
  approvals: Approval[];
  auditLogs: AuditLog[];
  notifications: AppNotification[];
  sales: Sale[];
  products: Product[];
  journals: JournalEntry[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  expenses: Expense[];
  shifts: Shift[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function AuditView({
  profile,
  approvals,
  auditLogs,
  notifications,
  sales,
  products,
  journals,
  cashAccounts,
  coaList,
  expenses,
  shifts,
  onToast,
}: AuditViewProps) {
  const isOwner = profile.role === 'owner';
  const [tab, setTab] = useState<'approvals' | 'notifications' | 'logs'>('approvals');
  const [decisionNote, setDecisionNote] = useState('');

  const handleDecision = async (approval: Approval, approve: boolean) => {
    try {
      await decideApproval({
        owner: profile,
        approval,
        approve,
        decisionNote,
        sales,
        products,
        journals,
        cashAccounts,
        coaList,
        expenses,
        shifts,
      });
      setDecisionNote('');
      onToast(approve ? `Persetujuan "${approval.title}" disetujui.` : `Permintaan ditolak.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses persetujuan.', 'error');
    }
  };

  const markRead = async (n: AppNotification) => {
    try {
      await updateDoc(doc(db, 'notifications', n.id), { read: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${n.id}`);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Persetujuan, Notifikasi & Riwayat Aktivitas</h1>
        <p className="text-xs text-slate-500 mt-0.5">Persetujuan admin untuk pembatalan transaksi serta catatan aktivitas yang tersimpan permanen.</p>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 w-fit max-w-full overflow-x-auto">
        <button onClick={() => setTab('approvals')} className={`px-3 py-1.5 text-xs font-medium rounded-lg ${tab === 'approvals' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
          Persetujuan ({approvals.filter((a) => a.status === 'pending').length})
        </button>
        <button onClick={() => setTab('notifications')} className={`px-3 py-1.5 text-xs font-medium rounded-lg ${tab === 'notifications' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
          Notifikasi ({notifications.filter((n) => !n.read).length})
        </button>
        {isOwner && (
          <button onClick={() => setTab('logs')} className={`px-3 py-1.5 text-xs font-medium rounded-lg ${tab === 'logs' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
            Audit Log ({auditLogs.length})
          </button>
        )}
      </div>

      {tab === 'approvals' && (
        <div className="space-y-3">
          {isOwner && approvals.some((a) => a.status === 'pending') && (
            <input
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder="Catatan keputusan owner (opsional, diterapkan saat menyetujui/menolak)"
              className="w-full max-w-md rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          )}
          {approvals.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">Tidak ada permintaan persetujuan saat ini.</div>
          ) : (
            approvals.map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">{a.title}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{a.reason}</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    Diajukan oleh {a.requestedByName} · {formatDateTime(a.createdAt)} · Nominal <span className="font-mono">{formatIDR(a.amount)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {a.status === 'pending' && isOwner ? (
                    <>
                      <button onClick={() => handleDecision(a, false)} className="px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50">Tolak</button>
                      <button onClick={() => handleDecision(a, true)} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800">Setujui</button>
                    </>
                  ) : (
                    <span className={`text-xs font-semibold uppercase ${a.status === 'approved' ? 'text-teal-700' : a.status === 'rejected' ? 'text-rose-600' : 'text-amber-700'}`}>
                      {a.status}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'notifications' && (
        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {notifications.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">Belum ada notifikasi.</div>
          ) : (
            notifications.map((n) => (
              <div key={n.id} className={`p-4 flex items-start justify-between gap-3 ${n.read ? 'opacity-65' : ''}`}>
                <div>
                  <div className="text-xs font-semibold text-slate-900">{n.title}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{n.message}</div>
                  <div className="text-[11px] text-slate-500 mt-1">{formatDateTime(n.createdAt)} · {n.level.toUpperCase()}</div>
                </div>
                {!n.read && (
                  <button onClick={() => markRead(n)} className="text-[11px] font-medium text-teal-700 hover:underline whitespace-nowrap">Tandai dibaca</button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'logs' && isOwner && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Waktu</th>
                  <th className="py-2.5 px-3">Aktor</th>
                  <th className="py-2.5 px-3">Aksi</th>
                  <th className="py-2.5 px-3">Ringkasan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{log.actorName} ({log.actorRole})</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-teal-700">{log.action}</td>
                    <td className="py-2.5 px-3 text-slate-700">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
