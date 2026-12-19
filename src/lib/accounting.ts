import type {
  CashAccount,
  ChartOfAccount,
  JournalEntry,
  JournalLine,
} from '../types';
import { toIntIDR } from './format';

export const DEFAULT_COA: Omit<ChartOfAccount, 'updatedAt'>[] = [
  { code: '1101', name: 'Kas Laci / Kas Toko', category: 'asset', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '1102', name: 'Rekening Bank Utama', category: 'asset', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '1103', name: 'QRIS / Clearing Settlement', category: 'asset', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '1104', name: 'Saldo Deposit Layanan Digital', category: 'asset', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '1105', name: 'Saldo E-Wallet Operasional', category: 'asset', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '1106', name: 'Persediaan Barang Dagang', category: 'asset', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '2101', name: 'Utang Usaha / Pemasok', category: 'liability', normalBalance: 'credit', isSystem: true, balance: 0 },
  { code: '2102', name: 'Clearing Tarik Tunai Tertunda', category: 'liability', normalBalance: 'credit', isSystem: true, balance: 0 },
  { code: '3101', name: 'Modal Pemilik', category: 'equity', normalBalance: 'credit', isSystem: true, balance: 0 },
  { code: '3102', name: 'Laba Ditahan', category: 'equity', normalBalance: 'credit', isSystem: true, balance: 0 },
  { code: '4101', name: 'Penjualan Barang Retail', category: 'revenue', normalBalance: 'credit', isSystem: true, balance: 0 },
  { code: '4102', name: 'Diskon Penjualan', category: 'revenue', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '4201', name: 'Pendapatan Biaya Jasa / Layanan', category: 'revenue', normalBalance: 'credit', isSystem: true, balance: 0 },
  { code: '5101', name: 'Harga Pokok Penjualan (HPP)', category: 'expense', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '5102', name: 'Beban Pokok Layanan Digital', category: 'expense', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '5201', name: 'Beban Listrik, Internet & Utilitas', category: 'expense', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '5202', name: 'Beban Sewa & Pemeliharaan', category: 'expense', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '5203', name: 'Beban Gaji & Operasional', category: 'expense', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '5204', name: 'Beban Perlengkapan & Lain-lain', category: 'expense', normalBalance: 'debit', isSystem: true, balance: 0 },
  { code: '5205', name: 'Beban Selisih Kas Shift', category: 'expense', normalBalance: 'debit', isSystem: true, balance: 0 },
];

export const DEFAULT_CASH_ACCOUNTS: Omit<CashAccount, 'updatedAt'>[] = [
  { id: 'cash-drawer', code: 'KAS-01', name: 'Kas Laci Kasir', type: 'cash', coaCode: '1101', balance: 0, accountNumber: 'Tunai Toko', active: true },
  { id: 'bank-bca', code: 'BNK-01', name: 'Bank Transfer Utama', type: 'bank', coaCode: '1102', balance: 0, accountNumber: '8820-1149-001', active: true },
  { id: 'qris-clearing', code: 'QRS-01', name: 'QRIS Settlement (Clearing)', type: 'clearing', coaCode: '1103', balance: 0, accountNumber: 'Merchant QRIS', active: true },
  { id: 'srv-deposit', code: 'SRV-01', name: 'Deposit Layanan Digital', type: 'service', coaCode: '1104', balance: 0, accountNumber: 'Saldo Manual PPOB', active: true },
  { id: 'ewallet-op', code: 'EWL-01', name: 'E-Wallet Operasional', type: 'ewallet', coaCode: '1105', balance: 0, accountNumber: 'Dompet Operasional', active: true },
];

export function calcMovingAverageCost(
  existingQty: number,
  existingAvgCost: number,
  incomingQty: number,
  incomingUnitCost: number,
): number {
  const safeExistingQty = Math.max(0, Math.round(existingQty));
  const safeIncomingQty = Math.max(0, Math.round(incomingQty));
  const totalQty = safeExistingQty + safeIncomingQty;
  if (totalQty <= 0) return Math.max(0, toIntIDR(incomingUnitCost));
  const totalValue = safeExistingQty * toIntIDR(existingAvgCost) + safeIncomingQty * toIntIDR(incomingUnitCost);
  return Math.round(totalValue / totalQty);
}

export function validateBalancedJournal(lines: JournalLine[]): {
  valid: boolean;
  totalDebit: number;
  totalCredit: number;
  error?: string;
} {
  if (lines.length < 2) {
    return { valid: false, totalDebit: 0, totalCredit: 0, error: 'Jurnal minimal memiliki 2 baris (debit & kredit).' };
  }
  if (lines.length > 20) {
    return { valid: false, totalDebit: 0, totalCredit: 0, error: 'Jurnal maksimal memiliki 20 baris.' };
  }
  let totalDebit = 0;
  let totalCredit = 0;
  for (const line of lines) {
    const d = toIntIDR(line.debit);
    const c = toIntIDR(line.credit);
    if (d < 0 || c < 0) {
      return { valid: false, totalDebit: 0, totalCredit: 0, error: 'Nominal debit/kredit tidak boleh negatif.' };
    }
    if (d > 0 && c > 0) {
      return { valid: false, totalDebit: 0, totalCredit: 0, error: 'Satu baris tidak boleh mengisi debit dan kredit sekaligus.' };
    }
    totalDebit += d;
    totalCredit += c;
  }
  if (totalDebit <= 0 || totalCredit <= 0) {
    return { valid: false, totalDebit, totalCredit, error: 'Total jurnal harus lebih dari Rp 0.' };
  }
  if (totalDebit !== totalCredit) {
    return {
      valid: false,
      totalDebit,
      totalCredit,
      error: `Jurnal tidak seimbang: Debit ${totalDebit} ≠ Kredit ${totalCredit}.`,
    };
  }
  return { valid: true, totalDebit, totalCredit };
}

export function buildReversalLines(lines: JournalLine[]): JournalLine[] {
  return lines.map((line) => ({
    coaCode: line.coaCode,
    coaName: line.coaName,
    debit: toIntIDR(line.credit),
    credit: toIntIDR(line.debit),
    memo: line.memo ? `Pembalik: ${line.memo}` : 'Jurnal pembalik',
  }));
}

export function computeCoaDelta(normalBalance: 'debit' | 'credit', debit: number, credit: number): number {
  const d = toIntIDR(debit);
  const c = toIntIDR(credit);
  return normalBalance === 'debit' ? d - c : c - d;
}

export interface ComputedAccountSummary {
  code: string;
  name: string;
  category: ChartOfAccount['category'];
  normalBalance: 'debit' | 'credit';
  totalDebit: number;
  totalCredit: number;
  balance: number;
}

export interface FinancialStatements {
  accounts: ComputedAccountSummary[];
  trialBalance: {
    totalDebit: number;
    totalCredit: number;
    balanced: boolean;
  };
  incomeStatement: {
    retailSales: number;
    salesDiscount: number;
    serviceFeeRevenue: number;
    totalRevenue: number;
    cogsRetail: number;
    cogsService: number;
    totalCogs: number;
    grossProfit: number;
    expenses: ComputedAccountSummary[];
    totalExpenses: number;
    netProfit: number;
  };
  balanceSheet: {
    assets: ComputedAccountSummary[];
    totalAssets: number;
    liabilities: ComputedAccountSummary[];
    totalLiabilities: number;
    equities: ComputedAccountSummary[];
    totalEquityBeforeNetIncome: number;
    currentNetProfit: number;
    totalEquity: number;
    totalLiabilitiesAndEquity: number;
    balanced: boolean;
  };
  cashFlow: {
    operatingCashIn: number;
    operatingCashOut: number;
    netOperating: number;
    financingCapitalIn: number;
    netChange: number;
    endingLiquidCash: number;
  };
}

/**
 * Menghitung seluruh laporan keuangan secara live dari jurnal yang sudah diposting.
 * Tidak ada angka hardcode.
 */
export function computeFinancialStatements(
  coaList: ChartOfAccount[],
  journals: JournalEntry[],
): FinancialStatements {
  const map = new Map<string, ComputedAccountSummary>();

  for (const acc of coaList) {
    map.set(acc.code, {
      code: acc.code,
      name: acc.name,
      category: acc.category,
      normalBalance: acc.normalBalance,
      totalDebit: 0,
      totalCredit: 0,
      balance: 0,
    });
  }

  let financingCapitalIn = 0;
  let operatingCashIn = 0;
  let operatingCashOut = 0;
  const liquidCodes = new Set(['1101', '1102', '1103', '1104', '1105']);

  for (const j of journals) {
    const isCapital = j.referenceType === 'capital';
    for (const line of j.lines) {
      let row = map.get(line.coaCode);
      if (!row) {
        row = {
          code: line.coaCode,
          name: line.coaName,
          category: line.coaCode.startsWith('1')
            ? 'asset'
            : line.coaCode.startsWith('2')
              ? 'liability'
              : line.coaCode.startsWith('3')
                ? 'equity'
                : line.coaCode.startsWith('4')
                  ? 'revenue'
                  : 'expense',
          normalBalance: line.coaCode.startsWith('1') || line.coaCode.startsWith('5') ? 'debit' : 'credit',
          totalDebit: 0,
          totalCredit: 0,
          balance: 0,
        };
        map.set(line.coaCode, row);
      }
      const d = toIntIDR(line.debit);
      const c = toIntIDR(line.credit);
      row.totalDebit += d;
      row.totalCredit += c;

      if (liquidCodes.has(line.coaCode)) {
        if (isCapital) {
          financingCapitalIn += d - c;
        } else {
          operatingCashIn += d;
          operatingCashOut += c;
        }
      }
    }
  }

  let totalTrialDebit = 0;
  let totalTrialCredit = 0;
  const accounts = Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));

  for (const acc of accounts) {
    acc.balance = acc.normalBalance === 'debit' ? acc.totalDebit - acc.totalCredit : acc.totalCredit - acc.totalDebit;
    totalTrialDebit += acc.totalDebit;
    totalTrialCredit += acc.totalCredit;
  }

  const getBal = (code: string) => map.get(code)?.balance ?? 0;

  const retailSales = getBal('4101');
  const salesDiscount = getBal('4102');
  const serviceFeeRevenue = accounts
    .filter((a) => a.category === 'revenue' && a.code !== '4101' && a.code !== '4102')
    .reduce((sum, a) => sum + a.balance, 0);
  const totalRevenue = retailSales + serviceFeeRevenue - salesDiscount;

  const cogsRetail = getBal('5101');
  const cogsService = getBal('5102');
  const totalCogs = cogsRetail + cogsService;
  const grossProfit = totalRevenue - totalCogs;

  const expenses = accounts.filter((a) => a.category === 'expense' && a.code !== '5101' && a.code !== '5102');
  const totalExpenses = expenses.reduce((sum, a) => sum + a.balance, 0);
  const netProfit = grossProfit - totalExpenses;

  const assets = accounts.filter((a) => a.category === 'asset');
  const totalAssets = assets.reduce((sum, a) => sum + a.balance, 0);

  const liabilities = accounts.filter((a) => a.category === 'liability');
  const totalLiabilities = liabilities.reduce((sum, a) => sum + a.balance, 0);

  const equities = accounts.filter((a) => a.category === 'equity');
  const totalEquityBeforeNetIncome = equities.reduce((sum, a) => sum + a.balance, 0);
  const totalEquity = totalEquityBeforeNetIncome + netProfit;
  const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;

  const endingLiquidCash = assets
    .filter((a) => liquidCodes.has(a.code))
    .reduce((sum, a) => sum + a.balance, 0);

  return {
    accounts,
    trialBalance: {
      totalDebit: totalTrialDebit,
      totalCredit: totalTrialCredit,
      balanced: totalTrialDebit === totalTrialCredit,
    },
    incomeStatement: {
      retailSales,
      salesDiscount,
      serviceFeeRevenue,
      totalRevenue,
      cogsRetail,
      cogsService,
      totalCogs,
      grossProfit,
      expenses,
      totalExpenses,
      netProfit,
    },
    balanceSheet: {
      assets,
      totalAssets,
      liabilities,
      totalLiabilities,
      equities,
      totalEquityBeforeNetIncome,
      currentNetProfit: netProfit,
      totalEquity,
      totalLiabilitiesAndEquity,
      balanced: totalAssets === totalLiabilitiesAndEquity,
    },
    cashFlow: {
      operatingCashIn,
      operatingCashOut,
      netOperating: operatingCashIn - operatingCashOut,
      financingCapitalIn,
      netChange: financingCapitalIn + (operatingCashIn - operatingCashOut),
      endingLiquidCash,
    },
  };
}

export function expenseCategoryToCoa(category: string): { code: string; name: string } {
  const lower = category.toLowerCase();
  if (lower.includes('listrik') || lower.includes('internet') || lower.includes('utilitas') || lower.includes('air')) {
    return { code: '5201', name: 'Beban Listrik, Internet & Utilitas' };
  }
  if (lower.includes('sewa') || lower.includes('rawat') || lower.includes('service')) {
    return { code: '5202', name: 'Beban Sewa & Pemeliharaan' };
  }
  if (lower.includes('gaji') || lower.includes('operasional') || lower.includes('transport')) {
    return { code: '5203', name: 'Beban Gaji & Operasional' };
  }
  return { code: '5204', name: 'Beban Perlengkapan & Lain-lain' };
}
