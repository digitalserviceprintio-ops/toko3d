-- Virtual Store 3D — Skema PostgreSQL / Supabase (Referensi Migrasi)
-- Catatan: Aplikasi live saat ini terhubung ke Firebase Firestore & Auth.
-- Skrip SQL ini disediakan sebagai referensi migrasi jika Anda memindahkan modul
-- Produk & Stok Barang ke proyek Supabase PostgreSQL di masa mendatang.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Kategori Produk
CREATE TABLE IF NOT EXISTS public.product_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(80) NOT NULL,
  code VARCHAR(24) UNIQUE NOT NULL,
  description TEXT,
  icon VARCHAR(40),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Supplier / Pemasok
CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  contact_person VARCHAR(80),
  phone VARCHAR(40),
  whatsapp VARCHAR(40),
  email VARCHAR(160),
  address TEXT,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Lokasi Stok
CREATE TABLE IF NOT EXISTS public.stock_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(24) UNIQUE NOT NULL,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  location_type VARCHAR(24) NOT NULL CHECK (location_type IN ('rack', 'display', 'cashier', 'warehouse', 'other')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Produk
CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku VARCHAR(48) UNIQUE NOT NULL,
  barcode VARCHAR(48) UNIQUE,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  image_url TEXT,
  category_id UUID NOT NULL REFERENCES public.product_categories(id) ON DELETE RESTRICT,
  brand VARCHAR(80),
  unit VARCHAR(24) NOT NULL DEFAULT 'pcs',
  purchase_price BIGINT NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  selling_price BIGINT NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  average_cost BIGINT NOT NULL DEFAULT 0 CHECK (average_cost >= 0),
  minimum_stock INTEGER NOT NULL DEFAULT 0 CHECK (minimum_stock >= 0),
  is_physical BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_active ON public.products(is_active);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON public.products(barcode);

-- 5. Stok per Lokasi
CREATE TABLE IF NOT EXISTS public.product_location_stocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES public.stock_locations(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, location_id)
);

-- 6. Pembelian Barang
CREATE TABLE IF NOT EXISTS public.purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_number VARCHAR(48) UNIQUE NOT NULL,
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
  subtotal BIGINT NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount BIGINT NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_amount BIGINT NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  additional_cost BIGINT NOT NULL DEFAULT 0 CHECK (additional_cost >= 0),
  total BIGINT NOT NULL DEFAULT 0 CHECK (total >= 0),
  payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
  receiving_status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (receiving_status IN ('draft', 'waiting', 'partial', 'received', 'cancelled')),
  notes TEXT,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id UUID NOT NULL REFERENCES public.purchases(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0 AND received_quantity <= quantity),
  unit_cost BIGINT NOT NULL CHECK (unit_cost >= 0),
  subtotal BIGINT NOT NULL CHECK (subtotal >= 0)
);

-- 7. Inventory Movements (Immutable)
CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  location_id UUID REFERENCES public.stock_locations(id) ON DELETE RESTRICT,
  movement_type VARCHAR(24) NOT NULL CHECK (movement_type IN ('IN', 'OUT', 'ADJUST', 'PURCHASE_RETURN', 'SALE_RETURN', 'OPNAME', 'TRANSFER_IN', 'TRANSFER_OUT')),
  quantity_in INTEGER NOT NULL DEFAULT 0 CHECK (quantity_in >= 0),
  quantity_out INTEGER NOT NULL DEFAULT 0 CHECK (quantity_out >= 0),
  unit_cost BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  reference_type VARCHAR(40) NOT NULL,
  reference_id VARCHAR(64) NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  notes TEXT,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inv_mov_product ON public.inventory_movements(product_id, created_at DESC);

-- 8. Stock Opname
CREATE TABLE IF NOT EXISTS public.stock_opnames (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opname_number VARCHAR(48) UNIQUE NOT NULL,
  opname_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  created_by UUID NOT NULL,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.stock_opname_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opname_id UUID NOT NULL REFERENCES public.stock_opnames(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  system_quantity INTEGER NOT NULL CHECK (system_quantity >= 0),
  physical_quantity INTEGER NOT NULL CHECK (physical_quantity >= 0),
  difference INTEGER NOT NULL,
  unit_cost BIGINT NOT NULL CHECK (unit_cost >= 0),
  notes TEXT
);

-- 9. Mutasi Stok Antar Lokasi
CREATE TABLE IF NOT EXISTS public.stock_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_number VARCHAR(48) UNIQUE NOT NULL,
  source_location_id UUID NOT NULL REFERENCES public.stock_locations(id) ON DELETE RESTRICT,
  destination_location_id UUID NOT NULL REFERENCES public.stock_locations(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_progress', 'completed', 'cancelled')),
  created_by UUID NOT NULL,
  approved_by UUID,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (source_location_id <> destination_location_id)
);

CREATE TABLE IF NOT EXISTS public.stock_transfer_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id UUID NOT NULL REFERENCES public.stock_transfers(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0)
);

-- 10. Row Level Security (RLS)
ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_location_stocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_opnames ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_opname_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfer_items ENABLE ROW LEVEL SECURITY;

-- Contoh kebijakan berbasis role (asumsikan tabel public.profiles memiliki kolom id & role)
CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS BOOLEAN LANGUAGE SQL SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'owner'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS BOOLEAN LANGUAGE SQL SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('owner', 'kasir')
  );
$$;

CREATE POLICY "staff_read_categories" ON public.product_categories FOR SELECT USING (public.is_staff());
CREATE POLICY "owner_manage_categories" ON public.product_categories FOR ALL USING (public.is_owner());

CREATE POLICY "staff_read_suppliers" ON public.suppliers FOR SELECT USING (public.is_staff());
CREATE POLICY "owner_manage_suppliers" ON public.suppliers FOR ALL USING (public.is_owner());

CREATE POLICY "staff_read_locations" ON public.stock_locations FOR SELECT USING (public.is_staff());
CREATE POLICY "owner_manage_locations" ON public.stock_locations FOR ALL USING (public.is_owner());

CREATE POLICY "staff_read_products" ON public.products FOR SELECT USING (public.is_staff());
CREATE POLICY "owner_manage_products" ON public.products FOR ALL USING (public.is_owner());

CREATE POLICY "staff_read_loc_stocks" ON public.product_location_stocks FOR SELECT USING (public.is_staff());
CREATE POLICY "owner_manage_loc_stocks" ON public.product_location_stocks FOR ALL USING (public.is_owner());

CREATE POLICY "owner_manage_purchases" ON public.purchases FOR ALL USING (public.is_owner());
CREATE POLICY "owner_manage_purchase_items" ON public.purchase_items FOR ALL USING (public.is_owner());

CREATE POLICY "staff_read_movements" ON public.inventory_movements FOR SELECT USING (public.is_staff());
CREATE POLICY "staff_insert_movements" ON public.inventory_movements FOR INSERT WITH CHECK (public.is_staff() AND created_by = auth.uid());

CREATE POLICY "staff_read_opnames" ON public.stock_opnames FOR SELECT USING (public.is_staff());
CREATE POLICY "owner_manage_opnames" ON public.stock_opnames FOR ALL USING (public.is_owner());
CREATE POLICY "staff_read_opname_items" ON public.stock_opname_items FOR SELECT USING (public.is_staff());
CREATE POLICY "owner_manage_opname_items" ON public.stock_opname_items FOR ALL USING (public.is_owner());

CREATE POLICY "staff_read_transfers" ON public.stock_transfers FOR SELECT USING (public.is_staff());
CREATE POLICY "staff_create_transfers" ON public.stock_transfers FOR INSERT WITH CHECK (public.is_staff() AND created_by = auth.uid());
CREATE POLICY "owner_update_transfers" ON public.stock_transfers FOR UPDATE USING (public.is_owner());
CREATE POLICY "staff_read_transfer_items" ON public.stock_transfer_items FOR SELECT USING (public.is_staff());
CREATE POLICY "staff_insert_transfer_items" ON public.stock_transfer_items FOR INSERT WITH CHECK (public.is_staff());
