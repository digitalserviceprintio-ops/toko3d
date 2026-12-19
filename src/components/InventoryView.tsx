import { useState } from 'react';
import type {
  CashAccount,
  Category,
  ChartOfAccount,
  InventoryMovement,
  InventorySubRoute,
  NavRoute,
  Product,
  Purchase,
  Sale,
  StockLocation,
  StockOpname,
  StockTransfer,
  Supplier,
  UserProfile,
} from '../types';
import InventoryDashboard from './inventory/InventoryDashboard';
import ProductsManager from './inventory/ProductsManager';
import CategoriesManager from './inventory/CategoriesManager';
import SuppliersManager from './inventory/SuppliersManager';
import PurchasesManager from './inventory/PurchasesManager';
import StockInOutManager from './inventory/StockInOutManager';
import StockTransfersManager from './inventory/StockTransfersManager';
import StockOpnameManager from './inventory/StockOpnameManager';
import MinStockManager from './inventory/MinStockManager';
import StockHistoryView from './inventory/StockHistoryView';
import BarcodeLabelsView from './inventory/BarcodeLabelsView';
import InventoryReportsView from './inventory/InventoryReportsView';

export const INVENTORY_SUBMENUS: { id: InventorySubRoute; label: string }[] = [
  { id: 'inv_dashboard', label: 'Dashboard Persediaan' },
  { id: 'inv_products', label: 'Daftar Produk' },
  { id: 'inv_categories', label: 'Kategori Produk' },
  { id: 'inv_suppliers', label: 'Supplier / Pemasok' },
  { id: 'inv_purchases', label: 'Pembelian Barang' },
  { id: 'inv_stock_in', label: 'Stok Masuk' },
  { id: 'inv_stock_out', label: 'Stok Keluar' },
  { id: 'inv_transfers', label: 'Mutasi Stok' },
  { id: 'inv_opname', label: 'Stock Opname' },
  { id: 'inv_min_stock', label: 'Stok Minimum' },
  { id: 'inv_history', label: 'Riwayat Stok' },
  { id: 'inv_labels', label: 'Barcode & Label' },
  { id: 'inv_reports', label: 'Laporan Persediaan' },
];

interface InventoryViewProps {
  activeSubRoute: InventorySubRoute;
  onSelectSubRoute: (route: NavRoute) => void;
  profile: UserProfile;
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  locations: StockLocation[];
  purchases: Purchase[];
  movements: InventoryMovement[];
  transfers: StockTransfer[];
  opnames: StockOpname[];
  sales: Sale[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function InventoryView({
  activeSubRoute,
  onSelectSubRoute,
  profile,
  products,
  categories,
  suppliers,
  locations,
  purchases,
  movements,
  transfers,
  opnames,
  sales,
  cashAccounts,
  coaList,
  onToast,
}: InventoryViewProps) {
  const [restockPrefill, setRestockPrefill] = useState<Product | null>(null);

  const handleStartRestockDraft = (product: Product) => {
    setRestockPrefill(product);
    onSelectSubRoute('inv_purchases');
  };

  return (
    <div className="space-y-4">
      {/* Compact Sub-navigation bar for quick switching on mobile/desktop */}
      <div className="overflow-x-auto border-b border-slate-200 bg-white rounded-t-xl px-2 no-print">
        <div className="flex items-center gap-1 min-w-max">
          {INVENTORY_SUBMENUS.map((item) => {
            const active = activeSubRoute === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectSubRoute(item.id)}
                className={`px-3 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-teal-700 text-teal-800 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeSubRoute === 'inv_dashboard' && (
        <InventoryDashboard
          products={products}
          purchases={purchases}
          movements={movements}
          sales={sales}
          onNavigate={onSelectSubRoute}
          onStartRestockDraft={handleStartRestockDraft}
        />
      )}

      {activeSubRoute === 'inv_products' && (
        <ProductsManager
          profile={profile}
          products={products}
          categories={categories}
          suppliers={suppliers}
          locations={locations}
          sales={sales}
          purchases={purchases}
          movements={movements}
          coaList={coaList}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_categories' && (
        <CategoriesManager
          profile={profile}
          categories={categories}
          products={products}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_suppliers' && (
        <SuppliersManager
          profile={profile}
          suppliers={suppliers}
          purchases={purchases}
          products={products}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_purchases' && (
        <PurchasesManager
          profile={profile}
          purchases={purchases}
          products={products}
          suppliers={suppliers}
          locations={locations}
          cashAccounts={cashAccounts}
          coaList={coaList}
          prefillProduct={restockPrefill}
          onClearPrefill={() => setRestockPrefill(null)}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_stock_in' && (
        <StockInOutManager
          mode="in"
          profile={profile}
          products={products}
          locations={locations}
          movements={movements}
          coaList={coaList}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_stock_out' && (
        <StockInOutManager
          mode="out"
          profile={profile}
          products={products}
          locations={locations}
          movements={movements}
          coaList={coaList}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_transfers' && (
        <StockTransfersManager
          profile={profile}
          transfers={transfers}
          products={products}
          locations={locations}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_opname' && (
        <StockOpnameManager
          profile={profile}
          products={products}
          categories={categories}
          opnames={opnames}
          coaList={coaList}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_min_stock' && (
        <MinStockManager
          profile={profile}
          products={products}
          onStartRestockDraft={handleStartRestockDraft}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_history' && (
        <StockHistoryView
          movements={movements}
          products={products}
          categories={categories}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_labels' && (
        <BarcodeLabelsView
          profile={profile}
          products={products}
          onToast={onToast}
        />
      )}

      {activeSubRoute === 'inv_reports' && (
        <InventoryReportsView
          products={products}
          categories={categories}
          suppliers={suppliers}
          purchases={purchases}
          movements={movements}
          sales={sales}
          opnames={opnames}
          onToast={onToast}
        />
      )}
    </div>
  );
}
