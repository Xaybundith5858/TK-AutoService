const { Sequelize, DataTypes: T, Op } = require('sequelize');
const Decimal = require('decimal.js');
const env = require('../config/env');
const { AppError } = require('../utils/errors');

const sequelize = new Sequelize(env.DB_NAME, env.DB_USER, env.DB_PASSWORD, {
  host: env.DB_HOST,
  port: env.DB_PORT,
  dialect: 'mysql',
  logging: false,
  timezone: '+07:00',
  dialectOptions: { supportBigNumbers: true, bigNumberStrings: false },
  define: { underscored: true, charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
  pool: { max: 10 },
});

// ---------- column helpers ----------
// เงินฐาน THB (กฎ E1): ในฐานเก็บ DECIMAL(18,2) เป็นบาท · ใน JS และ API เป็น "สตางค์" จำนวนเต็ม (570000 = 5,700.00 บาท)
// ทุกฟิลด์ที่ลงท้าย _thb และราคา/ต้นทุน/วงเงิน ใช้หน่วยนี้ คำนวณด้วยจำนวนเต็มได้ตรง ไม่มี float
// raw SQL (รายงาน) อ่านค่าจากฐานเป็นบาท ต้องคูณ 100 เอง
const thb = (name, extra = {}) => ({
  type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0,
  get() { const v = this.getDataValue(name); return v == null ? null : new Decimal(v).mul(100).toNumber(); },
  set(v) {
    if (v == null) return this.setDataValue(name, v);
    const n = typeof v === 'string' ? Number(v) : v;
    if (!Number.isSafeInteger(n)) throw new Error(`${name}: satang must be an integer (got ${v})`);
    this.setDataValue(name, new Decimal(n).div(100).toFixed(2));
  },
  ...extra,
});
const amt = () => ({ type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 });
const rate = () => ({ type: T.DECIMAL(18, 6), allowNull: false, defaultValue: 1 });
const fk = (allowNull = true) => ({ type: T.INTEGER, allowNull });
const str = (len = 191, allowNull = true) => ({ type: T.STRING(len), allowNull });
const qty = (def = 0) => ({ type: T.INTEGER, allowNull: false, defaultValue: def });
const bool = (def = true) => ({ type: T.BOOLEAN, allowNull: false, defaultValue: def });
const CUR = () => ({ type: T.ENUM('LAK', 'THB', 'USD'), allowNull: false, defaultValue: 'THB' });
const METHOD = () => ({ type: T.ENUM('cash', 'transfer', 'qr', 'card'), allowNull: false, defaultValue: 'cash' });
const docNo = () => ({ type: T.STRING(30), allowNull: false, unique: true });
const def = (name, tableName, attrs, opts = {}) => sequelize.define(name, attrs, { tableName, ...opts });
const { REPAIR_STATUSES } = require('../migrations/016_repair_jobs');
const { INSTALL_STATUSES } = require('../migrations/035_install_flow');

// ---------- core ----------
const User = def('User', 'users', {
  username: { type: T.STRING(50), allowNull: false, unique: true },
  password_hash: str(100, false),
  full_name: str(100, false),
  role: { type: T.ENUM('owner', 'manager', 'sales', 'warehouse', 'technician', 'accountant', 'auditor'), allowNull: false },
  phone: str(30),
  is_active: bool(),
  commission_bp: { type: T.INTEGER, allowNull: false, defaultValue: 0 }, // % คอมจากค่าแรง (R6) 1,000 = 10%
  salary_thb: thb('salary_thb', { allowNull: true, defaultValue: null }), // ข้อมูลอ้างอิง
}, { defaultScope: { attributes: { exclude: ['password_hash'] } }, scopes: { withPassword: {} } });

const Setting = def('Setting', 'settings', {
  key: { type: T.STRING(50), primaryKey: true },
  value: { type: T.TEXT, allowNull: true },
});

// สกุลเงิน (กฎ E1–E5): THB เป็นฐาน · rate_mode: per_base = จำนวนสกุลนี้ต่อ 1 THB (1 THB = 600 LAK)
// to_base = THB ต่อ 1 หน่วยสกุลนี้ (1 USD = 33.50 THB) · due_step = ยอดที่ต้องรับปัดขึ้นทีละ · change_step = ทอนปัดลงทีละ
const Currency = def('Currency', 'currencies', {
  code: { type: T.CHAR(3), primaryKey: true },
  name: str(50, false),
  decimals: { type: T.TINYINT, allowNull: false, defaultValue: 2 },
  rate_mode: { type: T.ENUM('base', 'per_base', 'to_base'), allowNull: false },
  due_step: { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0.01 },
  change_step: { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 1 },
  is_base: bool(false),
  is_active: bool(),
});

// ประวัติเรต (กฎ E3): เพิ่มแถวอย่างเดียว ห้าม UPDATE/DELETE · เรตที่ใช้ = แถวล่าสุดที่ effective_at <= เวลาเอกสาร
const ExchangeRate = def('ExchangeRate', 'exchange_rates', {
  currency: { type: T.CHAR(3), allowNull: false, references: { model: 'currencies', key: 'code' } },
  rate: { type: T.DECIMAL(18, 6), allowNull: false },
  prev_rate: { type: T.DECIMAL(18, 6), allowNull: true },
  effective_at: { type: T.DATE, allowNull: false },
  note: str(255),
  user_id: { type: T.INTEGER, allowNull: false, references: { model: 'users', key: 'id' } },
}, { updatedAt: false, indexes: [{ fields: ['currency', 'effective_at'] }] });

const DocSequence = def('DocSequence', 'doc_sequences', {
  prefix: str(10, false),
  year: { type: T.INTEGER, allowNull: false },
  last_no: qty(),
}, { indexes: [{ unique: true, fields: ['prefix', 'year'] }] });

const AuditLog = def('AuditLog', 'audit_logs', {
  user_id: fk(),
  action: str(50, false),
  entity: str(50, false),
  entity_id: fk(),
  detail: { type: T.JSON },
}, { updatedAt: false });

// ---------- catalog ----------
const Category = def('Category', 'categories', {
  name: str(100, false), name_th: str(100), name_en: str(100),
  spec_schema: { type: T.JSON, allowNull: false, defaultValue: [] }, // [{key,label,label_th,label_en,unit}]
  sku_prefix: { type: T.STRING(6), allowNull: true, unique: true }, // SKU = TK-{prefix}-000001 (เจ้าของ 2026-11-20) แก้ได้ที่ข้อมูลหลัก
  track_serial: bool(false), // หมวดนี้บันทึกเลข serial ต่อชิ้นตอนขาย/ส่งมอบ (C62) เช่น กล้อง เครื่องเสียง
  is_active: bool(),
});

const Brand = def('Brand', 'brands', { name: { type: T.STRING(100), allowNull: false, unique: true }, is_active: bool() });

// สินค้าแม่ (Product Master): ชื่อ/หมวด/ยี่ห้อ/คำอธิบาย/รูป ร่วมกันของทุกรุ่นย่อย (variant)
const ProductMaster = def('ProductMaster', 'product_masters', {
  name: str(191, false), name_th: str(191), name_en: str(191),
  category_id: fk(), brand_id: fk(), description: { type: T.TEXT }, is_active: bool(),
}, { indexes: [{ fields: ['name'] }] });

// products = VARIANT (ของที่ขายและเก็บ stock จริง) — ตารางอื่นทั้งหมดอ้าง product_id เหมือนเดิม
// sku สร้างอัตโนมัติ TK-{prefix}-000001 แก้ไม่ได้ · mpn / barcode / supplier_sku = ค่าหลักที่ sync จาก part_numbers / barcodes / supplier_product_codes
const Product = def('Product', 'products', {
  master_id: fk(), variant_name: str(100),
  sku: { type: T.STRING(50), allowNull: false, unique: true },
  barcode: { type: T.STRING(50), allowNull: true, unique: true },
  name: str(191, false),
  category_id: fk(), brand_id: fk(), default_supplier_id: fk(),
  model: str(100),
  mpn: str(80), // รหัสผู้ผลิต (Manufacturer / OEM part no.) เช่น Bilstein T4430 — ไม่ unique เพราะคนละยี่ห้ออาจซ้ำ
  supplier_sku: str(80), // รหัสสินค้าของ supplier หลัก ใช้ตอนสั่งซื้อ
  unit: str(30),
  specs: { type: T.JSON, allowNull: false, defaultValue: {} },
  description: { type: T.TEXT },
  cost_price: thb('cost_price'),
  price_retail: thb('price_retail'),
  price_wholesale: thb('price_wholesale'),
  price_dealer: thb('price_dealer'),
  min_stock: qty(),
  target_stock: { type: T.INTEGER, allowNull: true }, // P3: เติมถึงจำนวนนี้ (ว่าง = จุดแจ้งเตือน × 2, กฎ C52)
  // ประกันสินค้า (เพิ่ม 2026-11-16): 0 = ไม่มี · คัดลอกไปที่รายการบิลตอนขาย (ราคา/เงื่อนไขเปลี่ยนภายหลังไม่กระทบบิลเก่า)
  warranty_months: qty(), warranty_km: qty(), warranty_terms: str(255),
  is_stocked: bool(), // false = ไม่เก็บ stock ต้องสั่งก่อน
  is_active: bool(),
}, { indexes: [{ fields: ['mpn'] }] });

// รูปของรุ่นย่อย (product_id) หรือของสินค้าแม่ (master_id) — รุ่นย่อยที่ไม่มีรูปของตัวเองใช้รูปของสินค้าแม่
const ProductImage = def('ProductImage', 'product_images', { product_id: fk(), master_id: fk(), path: str(255, false), sort: qty() });

// ผู้ผลิต (Bilstein, Michelin …) แยกจากยี่ห้อที่ขาย เพราะเลขอะไหล่ผูกกับผู้ผลิต
const Manufacturer = def('Manufacturer', 'manufacturers', { name: { type: T.STRING(100), allowNull: false, unique: true }, country: str(60), is_active: bool() });
// เลขอะไหล่: เลขเดียวกันคนละผู้ผลิตได้ · part_no เก็บตามที่พิมพ์ · part_no_norm (ตัวใหญ่ ไม่มีช่องว่าง/ขีด) ใช้ค้นหาและจับคู่ · ไม่ใช่ SKU
const PartNumber = def('PartNumber', 'part_numbers', {
  variant_id: fk(false), manufacturer_id: fk(),
  type: { type: T.ENUM('MPN', 'OEM', 'AFTERMARKET'), allowNull: false, defaultValue: 'MPN' },
  part_no: str(80, false), part_no_norm: str(80, false), is_primary: bool(false),
}, { indexes: [{ fields: ['part_no_norm'] }, { unique: true, fields: ['variant_id', 'manufacturer_id', 'type', 'part_no_norm'], name: 'part_numbers_unique' }] });
// บาร์โค้ด: ของผู้ผลิต หรือของร้าน (internal EAN-13 ขึ้นต้น 20) · code ไม่ซ้ำทั้งระบบ
const Barcode = def('Barcode', 'barcodes', {
  variant_id: fk(false), code: { type: T.STRING(50), allowNull: false, unique: true },
  type: { type: T.ENUM('EAN13', 'UPC', 'CODE128', 'OTHER'), allowNull: false, defaultValue: 'EAN13' },
  source: { type: T.ENUM('manufacturer', 'internal'), allowNull: false, defaultValue: 'manufacturer' },
  is_primary: bool(false),
}, { indexes: [{ fields: ['variant_id'] }] });
// รหัสสินค้าของ supplier ต่อรุ่นย่อย: 1 แถวต่อ (supplier, variant) · รหัสซ้ำในร้านเดียวกันไม่ได้ · คนละร้านใช้รหัสเดียวกันได้
const SupplierProductCode = def('SupplierProductCode', 'supplier_product_codes', {
  supplier_id: fk(false), variant_id: fk(false),
  supplier_sku: str(80), supplier_part_no: str(80),
  currency_code: { type: T.CHAR(3), allowNull: true },
  // ราคาล่าสุดต่อหน่วยซื้อ สกุล currency_code (กฎ D31): รับของจริงล่าสุด → ไม่มี: PO ล่าสุดที่ไม่ยกเลิก · หน่วยซื้อต้องตรงกับหน่วยปัจจุบัน
  last_purchase_price: { type: T.DECIMAL(18, 2), allowNull: true },
  last_purchase_date: { type: T.DATEONLY, allowNull: true }, last_po_id: fk(),
  last_price_source: { type: T.ENUM('received', 'ordered'), allowNull: true },
  last_purchase_unit: str(30), last_exchange_rate: { type: T.DECIMAL(18, 6), allowNull: true },
  last_tax_rate: { type: T.DECIMAL(5, 2), allowNull: true }, last_discount_amount: { type: T.DECIMAL(18, 2), allowNull: true },
  last_qty: { type: T.INTEGER, allowNull: true },
  is_preferred: bool(false),
}, { indexes: [{ unique: true, fields: ['supplier_id', 'variant_id'], name: 'spc_supplier_variant' }, { unique: true, fields: ['supplier_id', 'supplier_sku'], name: 'spc_supplier_sku' }, { fields: ['variant_id'] }] });
// เงื่อนไขซื้อต่อ supplier: หน่วยซื้อ + ตัวคูณเป็นหน่วย stock (1 ກ່ອງ = 4 ຊິ້ນ), สั่งขั้นต่ำ, ขนาดแพ็ก, ระยะรอของ (วัน)
const SupplierVariantSetting = def('SupplierVariantSetting', 'supplier_variant_settings', {
  supplier_id: fk(false), variant_id: fk(false),
  purchase_unit: str(30), conversion_factor: qty(1), moq: qty(), pack_size: qty(), lead_time_days: qty(),
}, { indexes: [{ unique: true, fields: ['supplier_id', 'variant_id'], name: 'svs_supplier_variant' }] });
// บันทึกการนำเข้าไฟล์ Excel ของ supplier
const SupplierImport = def('SupplierImport', 'supplier_imports', {
  supplier_id: fk(false), file_name: str(191), file_hash: str(64), rows: qty(), matched: qty(), mapped: qty(), created_products: qty(), user_id: fk(),
}, { updatedAt: false });

// รถที่สินค้าใส่ได้ (fitment): สินค้า 1 ชิ้นใส่ได้หลายรถ · model ว่าง = ทุกรุ่นของยี่ห้อ · ปีว่าง = ไม่จำกัด
const ProductFitment = def('ProductFitment', 'product_fitments', {
  product_id: fk(false),
  make: str(60, false), model: str(60), chassis: str(60),
  year_from: { type: T.SMALLINT, allowNull: true }, year_to: { type: T.SMALLINT, allowNull: true },
  engine: str(60), drive: str(20), position: str(40), note: str(255),
}, { indexes: [{ fields: ['product_id'] }, { fields: ['make', 'model'] }] });

// ชุดสินค้า: ปุ่มลัดขายหลายรายการพร้อมกัน (เช่น โช้คคู่หน้า + คู่หลัง, ล้อ 4 วง)
// ไม่มีราคาของตัวเอง ราคาชุด = ผลรวมราคาสินค้าในชุดตามระดับลูกค้า stock ตัดที่สินค้าแต่ละตัว
const ProductSet = def('ProductSet', 'product_sets', {
  code: { type: T.STRING(30), allowNull: false, unique: true },
  name: str(191, false), category_id: fk(), brand_id: fk(), note: str(255), is_active: bool(),
});
const ProductSetItem = def('ProductSetItem', 'product_set_items', { set_id: fk(false), product_id: fk(false), qty: qty(1) });

const Service = def('Service', 'services', {
  code: { type: T.STRING(30), allowNull: false, unique: true },
  name: str(150, false), name_th: str(150), name_en: str(150),
  price: thb('price'),
  // R-2 (RQ-5): เหมา = ราคาตายตัว · ชั่วโมง = ชั่วโมง × อัตรา (อัตราของบริการ ถ้าว่างใช้อัตราร้าน settings.repair_hourly_rate_thb)
  pricing: { type: T.ENUM('flat', 'hourly'), allowNull: false, defaultValue: 'flat' },
  hourly_rate_thb: thb('hourly_rate_thb', { allowNull: true, defaultValue: null }),
  warranty_days: qty(), warranty_km: qty(), // ประกันงานตั้งต้นของบริการ (RQ-2: 0 จนกว่าเจ้าของตั้ง)
  qc_required: bool(false), after_photo_required: bool(false), // C102/C103 ใบงานติดตั้ง: ต้อง QC / ต้องมีรูปหลังติดตั้ง (ตั้งต้น ไม่ต้อง = แบบเดิม)
  is_diagnosis: bool(false), // RQ-24: ค่ากวดวิเคราะ (เลือกในใบประเมินแล้วติ๊กให้เอง)
  repair_system_id: fk(), // C110 ประเภทงาน → ใบ QC งานติดตั้ง
  is_active: bool(),
});

// ---------- partners ----------
const Supplier = def('Supplier', 'suppliers', {
  code: { type: T.STRING(30), allowNull: false, unique: true },
  name: str(150, false), contact_name: str(100), phone: str(50), email: str(100),
  address: str(255), country: str(60), currency: CUR(), note: { type: T.TEXT }, is_active: bool(),
});

const Customer = def('Customer', 'customers', {
  code: { type: T.STRING(30), allowNull: false, unique: true },
  name: str(150, false),
  type: { type: T.ENUM('general', 'regular', 'dealer', 'garage', 'wholesale'), allowNull: false, defaultValue: 'general' },
  price_level: { type: T.ENUM('retail', 'wholesale', 'dealer'), allowNull: false, defaultValue: 'retail' },
  phone: str(50), address: str(255), tax_id: str(50),
  credit_limit: thb('credit_limit'),
  credit_days: qty(),
  note: { type: T.TEXT }, is_active: bool(),
});

// หน่วยนับ (ชิ้น, ຄູ່, ວົງ, inch, mm …) จัดการที่ ຂໍ້ມູນຫຼັກ › ໜ່ວຍ · ค่าที่พิมพ์ใหม่ในสินค้า/ช่องสเปก ถูกเพิ่มเข้ามาอัตโนมัติ
const Unit = def('Unit', 'units', { name: { type: T.STRING(30), allowNull: false, unique: true }, is_active: bool() });
const Vehicle = def('Vehicle', 'vehicles', {
  customer_id: fk(false),
  brand: str(60), model: str(60), year: { type: T.INTEGER }, plate: str(30), vin: str(40), color: str(30),
  note: { type: T.TEXT },
});

// ---------- inventory ----------
const Warehouse = def('Warehouse', 'warehouses', {
  code: { type: T.STRING(20), allowNull: false, unique: true }, name: str(100, false), is_active: bool(),
});

const StockLot = def('StockLot', 'stock_lots', {
  product_id: fk(false), warehouse_id: fk(false),
  received_at: { type: T.DATE, allowNull: false },
  qty_in: qty(), qty_remaining: qty(),
  unit_cost_thb: thb('unit_cost_thb'),
  source_type: str(30, false), // receipt | sale_return | adjust | transfer
  goods_receipt_item_id: fk(),
  lot_code: str(40), // DOT ยาง / lot แบต ที่กรอกตอนรับ (โอนคลังคงค่าเดิม)
}, { indexes: [{ fields: ['product_id', 'warehouse_id', 'received_at'] }] });

const StockMovement = def('StockMovement', 'stock_movements', {
  product_id: fk(false), warehouse_id: fk(false), lot_id: fk(false),
  type: {
    type: T.ENUM('receipt', 'sale', 'sale_return', 'supplier_return', 'adjust_in', 'adjust_out', 'damage', 'transfer_in', 'transfer_out', 'repair_issue', 'repair_return', 'install_issue', 'install_return'),
    allowNull: false,
  },
  qty: { type: T.INTEGER, allowNull: false }, // + เข้า / − ออก
  unit_cost_thb: thb('unit_cost_thb'),
  ref_type: str(30), ref_id: fk(), ref_no: str(30),
  user_id: fk(), note: str(255),
}, { updatedAt: false, indexes: [{ fields: ['product_id', 'created_at'] }, { fields: ['ref_type', 'ref_id'] }] });

const StockAdjustment = def('StockAdjustment', 'stock_adjustments', {
  number: docNo(),
  type: { type: T.ENUM('damage', 'adjust', 'count'), allowNull: false },
  warehouse_id: fk(false), adjust_date: { type: T.DATEONLY, allowNull: false },
  note: str(255), user_id: fk(),
});
const StockAdjustmentItem = def('StockAdjustmentItem', 'stock_adjustment_items', {
  adjustment_id: fk(false), product_id: fk(false),
  system_qty: qty(), counted_qty: { type: T.INTEGER }, qty_change: { type: T.INTEGER, allowNull: false },
  cost_thb: thb('cost_thb'), reason: str(255),
});

const StockTransfer = def('StockTransfer', 'stock_transfers', {
  number: docNo(), from_warehouse_id: fk(false), to_warehouse_id: fk(false),
  transfer_date: { type: T.DATEONLY, allowNull: false }, note: str(255), user_id: fk(),
});
const StockTransferItem = def('StockTransferItem', 'stock_transfer_items', {
  transfer_id: fk(false), product_id: fk(false), qty: qty(), cost_thb: thb('cost_thb'),
});

// ---------- purchasing ----------
const PurchaseOrder = def('PurchaseOrder', 'purchase_orders', {
  number: docNo(), supplier_id: fk(false),
  order_date: { type: T.DATEONLY, allowNull: false }, expected_date: { type: T.DATEONLY },
  currency: CUR(), exchange_rate: rate(), is_import: bool(false),
  status: { type: T.ENUM('ordered', 'partial', 'received', 'cancelled'), allowNull: false, defaultValue: 'ordered' },
  // ค่าขนส่งที่ผู้ขายเก็บรวมในใบเดียวกัน (สกุลของ PO) รวมอยู่ใน total_amount แล้ว
  shipping_amount: amt(),
  // ค่าใช้จ่ายอื่นจาก supplier (กฎ D34) รวมอยู่ใน total_amount แล้ว กระจายเข้าต้นทุนตามมูลค่าเหมือนค่าขนส่ง
  supplier_charge_amount: amt(), supplier_charge_note: str(200),
  total_amount: amt(), received_amount: amt(), paid_amount: amt(),
  sales_order_id: fk(), note: { type: T.TEXT }, user_id: fk(),
  closed_at: { type: T.DATE }, closed_by: fk(), close_note: str(255), // P4: ปิดส่วนที่ค้าง (ใคร เมื่อไร ทำไม)
  rfq_id: fk(), // สร้างจากใบขอราคา (P2)
});
// qty / received_qty / returned_qty นับเป็น "หน่วยซื้อ" · stock = qty × conversion_factor
// สแนปช็อต (sku, name, mpn, supplier_code, หน่วย, ตัวคูณ) ไม่เปลี่ยนเมื่อสินค้าเปลี่ยนภายหลัง
// line_total = (qty × unit_price − discount_amount) + tax_amount · VAT ซื้อรวมเข้าต้นทุน (เจ้าของ 2026-11-20)
const PurchaseOrderItem = def('PurchaseOrderItem', 'purchase_order_items', {
  po_id: fk(false), product_id: fk(false), qty: qty(), unit_price: { type: T.DECIMAL(18, 2), allowNull: true, defaultValue: 0 }, received_qty: qty(), // unit_price NULL = ยังไม่มีราคา (D44)
  returned_qty: qty(),
  sku: str(50), name: str(191), mpn: str(80), supplier_code: str(80), purchase_unit: str(30), conversion_factor: qty(1),
  discount_amount: amt(), tax_rate: { type: T.DECIMAL(5, 2), allowNull: false, defaultValue: 0 }, tax_amount: amt(), line_total: amt(),
  quote_item_id: fk(), // ราคามาจากใบเสนอราคาบรรทัดนี้ (P2)
  closed_qty: qty(), // P4 (D46): ส่วนที่ค้างแล้วกด "ปิดส่วนที่ค้าง" — ไม่รอรับอีก
});

const GoodsReceipt = def('GoodsReceipt', 'goods_receipts', {
  number: docNo(), po_id: fk(false), warehouse_id: fk(false),
  receipt_date: { type: T.DATEONLY, allowNull: false }, exchange_rate: rate(),
  // shipping_* = ส่วนของค่าขนส่งใน PO ที่ตกกับใบรับนี้ (จ่ายผ่าน supplier ไม่ลงเงินสด) รวมอยู่ใน landed_thb แล้ว
  shipping_amount: amt(), shipping_thb: thb('shipping_thb'),
  charge_amount: amt(), charge_thb: thb('charge_thb'), // ส่วนของค่าใช้จ่ายอื่นจาก supplier (D34) รวมอยู่ใน landed_thb แล้ว
  goods_amount: amt(), // มูลค่าสินค้าที่รับ สกุล PO หลังส่วนลด + VAT
  goods_thb: thb('goods_thb'), landed_thb: thb('landed_thb'), note: str(255), user_id: fk(),
  attachment_url: str(255), attachment_name: str(191), // P4: รูป/PDF ใบส่งของ หรือของเสีย
});
const GoodsReceiptItem = def('GoodsReceiptItem', 'goods_receipt_items', {
  receipt_id: fk(false), po_item_id: fk(false), product_id: fk(false), qty: qty(), unit_price: amt(),
  goods_thb: thb('goods_thb'), landed_thb: thb('landed_thb'), unit_cost_thb: thb('unit_cost_thb'),
  lot_code: str(40),
  conversion_factor: qty(1), stock_qty: qty(), // qty หน่วยซื้อ × ตัวคูณ = stock_qty ที่เข้าล็อต · unit_cost_thb ต่อหน่วย stock
});
// P4 (D46): ของเสีย/ปฏิเสธตอนรับ — ไม่เข้าสต็อก ไม่สร้างเจ้าหนี้ ยังค้างใน PO (หน่วยซื้อ)
const GoodsReceiptIssue = def('GoodsReceiptIssue', 'goods_receipt_issues', {
  receipt_id: fk(false), po_item_id: fk(false), product_id: fk(false), damaged_qty: qty(), rejected_qty: qty(), note: str(255),
}, { updatedAt: false, indexes: [{ fields: ['receipt_id'] }, { fields: ['po_item_id'] }] });
const LandedCost = def('LandedCost', 'landed_costs', {
  receipt_id: fk(false),
  type: { type: T.ENUM('freight', 'import_tax', 'handling', 'bank_fee', 'other'), allowNull: false },
  currency: CUR(), amount: amt(), exchange_rate: rate(), amount_thb: thb('amount_thb'),
  method: METHOD(), note: str(255), user_id: fk(),
});

const SupplierPayment = def('SupplierPayment', 'supplier_payments', {
  number: docNo(), supplier_id: fk(false), po_id: fk(false),
  // refund = supplier คืนเงินที่จ่ายเกินยอดรับ (หลังคืนของ, กฎ C47) เงินเข้าบัญชี · paid_amount ของ PO = จ่าย − รับคืน
  type: { type: T.ENUM('payment', 'refund'), allowNull: false, defaultValue: 'payment' },
  pay_date: { type: T.DATEONLY, allowNull: false }, method: METHOD(),
  currency: CUR(), amount: amt(), exchange_rate: rate(), amount_thb: thb('amount_thb'),
  status: { type: T.ENUM('posted', 'void'), allowNull: false, defaultValue: 'posted' },
  note: str(255), user_id: fk(), voided_by: fk(),
  client_ref: { type: T.STRING(40), allowNull: true }, // กันกดจ่ายซ้ำ (SEC-04) — unique index supplier_payments_client_ref
}, { indexes: [{ fields: ['client_ref'], unique: true, name: 'supplier_payments_client_ref' }] });

const SupplierReturn = def('SupplierReturn', 'supplier_returns', {
  number: docNo(), supplier_id: fk(false), po_id: fk(false), warehouse_id: fk(false),
  return_date: { type: T.DATEONLY, allowNull: false }, amount: amt(), note: str(255), user_id: fk(),
});
const SupplierReturnItem = def('SupplierReturnItem', 'supplier_return_items', {
  return_id: fk(false), po_item_id: fk(false), product_id: fk(false), qty: qty(), unit_price: amt(), cost_thb: thb('cost_thb'),
  goods_receipt_item_id: fk(), stock_qty: qty(), amount: amt(), // 1 แถว = ส่วนที่ตัดคืนจากล็อตของใบรับเดิม (qty หน่วยซื้อ, stock_qty หน่วย stock, amount สกุล PO)
});

// ---------- sales ----------
const itemCols = () => ({
  item_type: { type: T.ENUM('product', 'service'), allowNull: false },
  product_id: fk(), service_id: fk(),
  description: str(255, false),
  qty: qty(1),
  unit_price_thb: thb('unit_price_thb'),
  discount_thb: thb('discount_thb'),
  line_total_thb: thb('line_total_thb'),
});
const totalCols = () => ({
  subtotal_thb: thb('subtotal_thb'), discount_thb: thb('discount_thb'),
  total_thb: thb('total_thb'), vat_thb: thb('vat_thb'),
});

const Quotation = def('Quotation', 'quotations', {
  number: docNo(), customer_id: fk(), vehicle_id: fk(),
  quote_date: { type: T.DATEONLY, allowNull: false }, valid_until: { type: T.DATEONLY },
  status: { type: T.ENUM('open', 'converted', 'cancelled'), allowNull: false, defaultValue: 'open' },
  ...totalCols(), sales_order_id: fk(), note: { type: T.TEXT }, user_id: fk(),
});
const QuotationItem = def('QuotationItem', 'quotation_items', { quotation_id: fk(false), ...itemCols() });

const SalesOrder = def('SalesOrder', 'sales_orders', {
  number: docNo(), quotation_id: fk(), customer_id: fk(), vehicle_id: fk(), warehouse_id: fk(false),
  order_date: { type: T.DATEONLY, allowNull: false },
  channel: { type: T.ENUM('store', 'phone', 'online', 'wholesale'), allowNull: false, defaultValue: 'store' },
  status: { type: T.ENUM('open', 'partial', 'delivered', 'cancelled'), allowNull: false, defaultValue: 'open' },
  ...totalCols(),
  paid_thb: thb('paid_thb'), returned_thb: thb('returned_thb'),
  payment_term: { type: T.ENUM('cash', 'credit', 'installment'), allowNull: false, defaultValue: 'cash' },
  due_date: { type: T.DATEONLY }, credit_approved_by: fk(),
  tax_invoice_no: { type: T.STRING(30), unique: true },
  salesperson_id: fk(), note: { type: T.TEXT }, user_id: fk(),
  pickup_deadline: { type: T.DATEONLY }, // วันสุดท้ายที่ให้ลูกค้ามารับของ (D18) ไม่บังคับ
  receipt_prints: { type: T.INTEGER, allowNull: false, defaultValue: 0 }, // จำนวนครั้งที่พิมพ์ใบเสร็จ 80mm (H3) ครั้งที่ 2+ = สำเนา
  client_ref: { type: T.STRING(40), allowNull: true }, // กันบันทึกบิลซ้ำ (audit MED-2) — unique index ชื่อ sales_orders_client_ref
}, { indexes: [{ fields: ['order_date'] }, { fields: ['customer_id'] }, { fields: ['client_ref'], unique: true, name: 'sales_orders_client_ref' }] });
// ริบมัดจำ (D17): ลูกค้ายกเลิกสั่งจอง ร้านไม่คืนเงิน → เงินที่รับไว้ทั้งหมดเป็นรายได้ของร้าน ณ วันที่ยกเลิก (ไม่มีเงินเข้า/ออกเพิ่ม)
const DepositForfeit = def('DepositForfeit', 'deposit_forfeits', {
  order_id: fk(false), forfeit_date: { type: T.DATEONLY, allowNull: false }, amount_thb: thb('amount_thb'),
  rate_lak: { type: T.DECIMAL(18, 6), allowNull: true }, rate_usd: { type: T.DECIMAL(18, 6), allowNull: true },
  reason: str(255, false), user_id: fk(),
}, { updatedAt: false, indexes: [{ fields: ['forfeit_date'] }, { fields: ['order_id'], unique: true }] });
// บันทึกการโทร/แจ้งลูกค้าให้มารับของ (D18) เพิ่มอย่างเดียว
const OrderContact = def('OrderContact', 'order_contacts', { order_id: fk(false), note: str(255), user_id: fk() }, { updatedAt: false, indexes: [{ fields: ['order_id'] }] });
const SalesOrderItem = def('SalesOrderItem', 'sales_order_items', {
  order_id: fk(false), ...itemCols(),
  net_total_thb: thb('net_total_thb'), // หลังกระจายส่วนลดท้ายบิล
  delivered_qty: qty(), returned_qty: qty(),
  warranty_months: qty(), warranty_km: qty(), warranty_terms: str(255), // ประกันสินค้าตอนขาย (คัดลอกจากสินค้า)
  revenue_thb: thb('revenue_thb'), // รายได้ที่รับรู้แล้ว (ตามที่ส่ง)
  cost_thb: thb('cost_thb'), // ต้นทุน FIFO ที่ตัดแล้ว
});

const Delivery = def('Delivery', 'deliveries', {
  number: docNo(), order_id: fk(false), warehouse_id: fk(false),
  delivery_date: { type: T.DATEONLY, allowNull: false }, note: str(255), user_id: fk(),
  rate_lak: { type: T.DECIMAL(18, 6), allowNull: true }, rate_usd: { type: T.DECIMAL(18, 6), allowNull: true }, // เรตตอนออกเอกสาร (รายงานเป็นกีบ/ดอลลาร์ กฎ E7)
}, { indexes: [{ fields: ['delivery_date'] }] });
const DeliveryItem = def('DeliveryItem', 'delivery_items', {
  delivery_id: fk(false), order_item_id: fk(false), item_type: { type: T.ENUM('product', 'service'), allowNull: false },
  product_id: fk(), service_id: fk(), qty: qty(), revenue_thb: thb('revenue_thb'), cost_thb: thb('cost_thb'),
});

const Payment = def('Payment', 'payments', {
  number: docNo(),
  type: { type: T.ENUM('deposit', 'payment', 'refund'), allowNull: false },
  customer_id: fk(), order_id: fk(false),
  pay_date: { type: T.DATEONLY, allowNull: false },
  total_thb: thb('total_thb'), // ยอดที่ตัดบิล (refund เก็บเป็นค่าบวก)
  rounding_thb: thb('rounding_thb'), // เศษที่ไม่ทอน (กฎ E5): รับจริง = total + เงินทอน + rounding
  client_ref: { type: T.STRING(40), allowNull: true, unique: true }, // กันกดรับเงินซ้ำ (กฎ E9)
  status: { type: T.ENUM('posted', 'void'), allowNull: false, defaultValue: 'posted' },
  note: str(255), user_id: fk(), voided_by: fk(),
}, { indexes: [{ fields: ['pay_date'] }] });
const PaymentLine = def('PaymentLine', 'payment_lines', {
  payment_id: fk(false), method: METHOD(), currency: CUR(),
  amount: { type: T.DECIMAL(18, 2), allowNull: false }, // ยอดที่รับจริงในสกุลนั้น ติดลบ = เงินทอน/คืนเงิน
  exchange_rate: rate(), rate_id: fk(), // เรตที่ใช้ (สแนปช็อต) + แถวในประวัติเรต
  amount_thb: thb('amount_thb'), // ยอดเทียบเท่าบาท
});

const Installment = def('Installment', 'installments', {
  order_id: fk(false), seq: qty(1), due_date: { type: T.DATEONLY, allowNull: false },
  amount_thb: thb('amount_thb'), paid_thb: thb('paid_thb'),
});

const SalesReturn = def('SalesReturn', 'sales_returns', {
  number: docNo(), order_id: fk(false), customer_id: fk(), warehouse_id: fk(false),
  return_date: { type: T.DATEONLY, allowNull: false },
  total_thb: thb('total_thb'), refund_thb: thb('refund_thb'), note: str(255), user_id: fk(),
  rate_lak: { type: T.DECIMAL(18, 6), allowNull: true }, rate_usd: { type: T.DECIMAL(18, 6), allowNull: true }, // เรตตอนออกเอกสาร (รายงานเป็นกีบ/ดอลลาร์ กฎ E7)
}, { indexes: [{ fields: ['return_date'] }] });
// เลข serial ต่อชิ้น (C62): ผูกกับบรรทัดบิลที่ส่งของแล้ว (ขาย/สั่งจอง/งานซ่อม/ติดตั้ง) · ไม่บังคับตอนขาย (บิลขึ้นป้ายยังไม่ครบ)
// sold = อยู่กับลูกค้า · returned = ลูกค้าคืนแล้ว (เลขเดิมขายใหม่ได้) · เลข sold ของสินค้าเดียวกันซ้ำกันไม่ได้
const ItemSerial = def('ItemSerial', 'item_serials', {
  order_item_id: fk(false), order_id: fk(false), product_id: fk(false), serial: str(80, false),
  status: { type: T.ENUM('sold', 'returned'), allowNull: false, defaultValue: 'sold' },
  return_id: fk(), returned_at: { type: T.DATE, allowNull: true }, user_id: fk(),
}, { indexes: [{ fields: ['serial'] }, { fields: ['order_item_id'] }, { fields: ['product_id', 'serial'] }] });
const SalesReturnItem = def('SalesReturnItem', 'sales_return_items', {
  return_id: fk(false), order_item_id: fk(false), product_id: fk(), service_id: fk(), qty: qty(),
  amount_thb: thb('amount_thb'), cost_thb: thb('cost_thb'), restock: bool(),
});

// ---------- service jobs ----------
// ใบงาน 2 ประเภท: install = ติดตั้ง/ตกแต่ง (เกิดจากบิลขายเสมอ) · repair = ซ่อม (เปิดจากใบรับรถ บิลออกทีหลัง, หมวด J)
// งานซ่อมใช้ repair_status เป็นขั้นตอนหลัก และ status เดิมตามไปด้วย (inspecting = scheduled, ระหว่างทำ = in_progress, ส่งรถ = completed)
const JobOrder = def('JobOrder', 'job_orders', {
  number: docNo(), job_type: { type: T.ENUM('install', 'repair'), allowNull: false, defaultValue: 'install' },
  order_id: fk(), customer_id: fk(), vehicle_id: fk(),
  scheduled_at: { type: T.DATE }, started_at: { type: T.DATE }, completed_at: { type: T.DATE },
  status: { type: T.ENUM('scheduled', 'in_progress', 'completed', 'cancelled'), allowNull: false, defaultValue: 'scheduled' },
  repair_status: { type: T.ENUM(...REPAIR_STATUSES), allowNull: true },
  odometer_in: { type: T.INTEGER, allowNull: true }, odometer_out: { type: T.INTEGER, allowNull: true }, // เลขไมล์ตอนรับ/ส่งรถ (ประกันแบบ กม. R5)
  fuel_level: { type: T.TINYINT, allowNull: true }, // น้ำมันในถัง 0–4 (เต็ม = 4)
  symptom: { type: T.TEXT }, belongings: str(255), promised_at: { type: T.DATE },
  system_ids: { type: T.JSON, allowNull: true }, // ระบบงานซ่อม (repair_systems.id)
  loose_items: str(255), // C96: รับเฉพาะชิ้นส่วนที่ถอดมาแล้ว ไม่มีรถ (vehicle_id ว่าง) เช่น ຫົວສີດ Denso 4 ຫົວ
  // RQ-1: มัดจำไม่ครบ ผู้จัดการอนุญาตให้เริ่มซ่อมได้ (บันทึกผู้อนุญาต เวลา เหตุผล) · RQ-7: เวลาที่รถพร้อมรับ (นับวันรอรับ)
  deposit_waived_by: fk(), deposit_waived_at: { type: T.DATE }, deposit_waive_reason: str(255), ready_at: { type: T.DATE },
  qc_requested_at: { type: T.DATE, allowNull: true }, qc_requested_by: fk(), // W-1: ช่างแจ้ง "ซ่อมแล้ว ส่ง QC"
  // R-3: ปิดงาน/ออกบิล (ใคร เมื่อไร) · ส่งรถ (ใคร)
  closed_at: { type: T.DATE }, closed_by: fk(), delivered_by: fk(),
  // A / RQ-27: ส่งรถคืนไม่ซ่อม (สถานะ cancelled + returned_at) — เหตุผล not_wanted|diagnosis_declined|repair_declined|other
  returned_at: { type: T.DATE }, returned_by: fk(), return_reason: str(30), return_note: str(255),
  // C98–C107 ใบงานติดตั้ง: ขั้นงาน (status เดิมคงไว้) · พักงาน · ส่งมอบ · ยกเลิก · ผู้จัดการอนุญาตส่งมอบค้างจ่าย
  install_status: { type: T.ENUM(...INSTALL_STATUSES), allowNull: true },
  paused_at: { type: T.DATE }, pause_reason: str(30), pause_note: str(255), handover_at: { type: T.DATE },
  cancelled_at: { type: T.DATE }, cancelled_by: fk(), cancel_reason: str(255),
  unpaid_approved_by: fk(), unpaid_approved_at: { type: T.DATE }, unpaid_reason: str(255), unpaid_amount_thb: thb('unpaid_amount_thb', { allowNull: true, defaultValue: null }),
  note: { type: T.TEXT }, user_id: fk(),
}, { indexes: [{ fields: ['scheduled_at'] }, { name: 'job_orders_job_type_repair_status', fields: ['job_type', 'repair_status'] }] });
const RepairSystem = def('RepairSystem', 'repair_systems', {
  name: { type: T.STRING(100), allowNull: false, unique: true }, name_th: str(100), name_en: str(100), is_active: bool(),
  injector_test: bool(false), // C95: งานระบบนี้มีใบทดสอบหัวฉีดทีละหัว
  sort: qty(0), // C108 ลำดับประเภทงาน
});
// ใบประเมินราคางานซ่อม (R-2): บรรทัดรออนุมัติ → อนุมัติ (เข้าบิล) / ไม่อนุมัติ · round = ครั้งที่ประเมิน (ซ่อมเพิ่ม = รอบใหม่)
// labor = ค่าแรง (เหมา: qty 1 · ชั่วโมง: qty = ชั่วโมง ทศนิยม 2) · part = อะไหล่ร้าน · customer_part = ลูกค้าเอามา ราคา 0 ไม่ประกันชิ้น (R3, RQ-4)
const JobEstimateLine = def('JobEstimateLine', 'job_estimate_lines', {
  job_id: fk(false), line_type: { type: T.ENUM('labor', 'part', 'customer_part'), allowNull: false },
  service_id: fk(), product_id: fk(), description: str(255, false),
  pricing: { type: T.ENUM('flat', 'hourly'), allowNull: false, defaultValue: 'flat' },
  qty: { type: T.DECIMAL(10, 2), allowNull: false, defaultValue: 1, get() { const v = this.getDataValue('qty'); return v == null ? null : Number(v); } },
  unit_price_thb: thb('unit_price_thb'), discount_thb: thb('discount_thb'), line_total_thb: thb('line_total_thb'),
  warranty_days: qty(), warranty_km: qty(),
  status: { type: T.ENUM('pending', 'approved', 'declined'), allowNull: false, defaultValue: 'pending' },
  round: qty(1), approval_id: fk(), order_item_id: fk(), user_id: fk(),
  manager_approved_by: fk(), manager_approved_at: { type: T.DATE, allowNull: true }, // C113 งานเพิ่มผ่านผู้จัดการ (ค่าตั้ง extra_work_manager_approval)
  // R-3: ยอดเบิกสุทธิ (อะไหล่ร้าน) + ต้นทุนที่เบิก · ค่าที่ยืนยันตอนปิดงาน · บรรทัดเคลมประกัน (ราคา 0)
  issued_qty: qty(), issued_cost_thb: thb('issued_cost_thb'), used_qty: { type: T.INTEGER, allowNull: true },
  actual_hours: { type: T.DECIMAL(10, 2), allowNull: true, get() { const v = this.getDataValue('actual_hours'); return v == null ? null : Number(v); } },
  warranty_id: fk(),
  check_result_id: fk(), // R-5: บรรทัดที่สร้างจากข้อในใบตรวจรถ (กดเพิ่มได้ครั้งเดียวต่อข้อ)
  // B/C (RQ-24/25): ค่าวินิจฉัย — คิดแยก ไม่หักจากค่าซ่อม · ขอบเขตงานที่จะตรวจ · เวลาที่คาด (นาที)
  is_diagnosis: bool(false), scope: str(500), expected_minutes: { type: T.INTEGER, allowNull: true },
  work_done_at: { type: T.DATE, allowNull: true }, work_done_by: fk(), // T-1: ช่างกด "แล้ว"
}, { indexes: [{ fields: ['job_id'] }] });
// เบิก (+) / คืน (−) อะไหล่ของงานซ่อมต่อล็อต (R-3) เพิ่มอย่างเดียว
// C99 ยอดจองอะไหล่ของใบงานติดตั้งต่อบรรทัดบิล (ยังอยู่ในคลัง) · ใช้จริงแล้วย้ายไป install_part_uses
const JobReservation = def('JobReservation', 'job_reservations', {
  job_id: fk(false), order_item_id: fk(false), product_id: fk(false), warehouse_id: fk(false), qty: qty(),
}, { indexes: [{ unique: true, fields: ['order_item_id'] }, { fields: ['product_id', 'warehouse_id'] }, { fields: ['job_id'] }] });
// C100 ช่างใช้อะไหล่จริง (+) / แก้คืน (−) ต่อล็อต เพิ่มอย่างเดียว · stock ออกตอนใช้ (install_issue) · รายได้/ต้นทุนเข้าตอนส่งมอบ
const InstallPartUse = def('InstallPartUse', 'install_part_uses', {
  job_id: fk(false), order_item_id: fk(false), product_id: fk(false), warehouse_id: fk(false), lot_id: fk(false),
  qty: { type: T.INTEGER, allowNull: false }, unit_cost_thb: thb('unit_cost_thb'), note: str(30), user_id: fk(),
}, { updatedAt: false, indexes: [{ fields: ['job_id'] }, { fields: ['order_item_id'] }] });
const JobPartIssue = def('JobPartIssue', 'job_part_issues', {
  job_id: fk(false), estimate_line_id: fk(false), product_id: fk(false), warehouse_id: fk(false), lot_id: fk(false),
  qty: { type: T.INTEGER, allowNull: false }, unit_cost_thb: thb('unit_cost_thb'), user_id: fk(),
}, { updatedAt: false, indexes: [{ fields: ['job_id'] }] });
// W-3 คำขอเบิกอะไหล่ (ค่าตั้ง parts_flow = request): ใครขอ ใครจ่าย ใครรับคืน — ยอด stock จริงอยู่ที่ job_part_issues
const PART_REQUEST_STATUSES = ['requested', 'issued', 'partially_returned', 'returned', 'consumed', 'rejected', 'cancelled'];
const JobPartRequest = def('JobPartRequest', 'job_part_requests', {
  job_id: fk(false), estimate_line_id: fk(false), product_id: fk(false), qty: qty(),
  status: { type: T.ENUM(...PART_REQUEST_STATUSES), allowNull: false, defaultValue: 'requested' },
  requested_by: fk(), note: str(255), issued_qty: qty(), issued_by: fk(), issued_at: { type: T.DATE, allowNull: true },
  returned_qty: qty(), returned_by: fk(), returned_at: { type: T.DATE, allowNull: true },
  handled_by: fk(), handled_at: { type: T.DATE, allowNull: true }, reason: str(255), // ไม่จ่าย / ยกเลิกคำขอ
}, { indexes: [{ fields: ['job_id'] }, { fields: ['status'] }, { fields: ['estimate_line_id'] }] });
// C85: ความด่วน 4 ระดับ (คำแนะนำ เช่น เฝ้าดู แยกไปที่ advice)
const URGENCY = ['normal', 'recommended', 'urgent', 'critical'];
// W-2 บันทึกของช่างระหว่างซ่อม (เพิ่มอย่างเดียว ยกเลิก = voided_at): work โน้ต · finding พบเพิ่ม · hours ชั่วโมงจริงต่อค่าแรง
const JobNote = def('JobNote', 'job_notes', {
  job_id: fk(false), kind: { type: T.ENUM('work', 'finding', 'hours'), allowNull: false }, text: str(1000),
  estimate_line_id: fk(), hours: { type: T.DECIMAL(6, 2), allowNull: true, get() { const v = this.getDataValue('hours'); return v == null ? null : Number(v); } },
  user_id: fk(), voided_at: { type: T.DATE, allowNull: true }, voided_by: fk(),
  // T-2 (finding): ระบบ / ความด่วน / รูป / อะไหล่ที่ควรใช้ · client_ref กันส่งซ้ำเมื่อเน็ตหลุด
  repair_system_id: fk(), severity: { type: T.ENUM(...URGENCY), allowNull: true }, photo_path: str(255), // photo_path = รูปแรก (ของเดิม) · รูปทั้งหมดอยู่ใน photos
  product_id: fk(), product_qty: { type: T.INTEGER, allowNull: true }, client_ref: { type: T.STRING(40), allowNull: true, unique: true },
  severity_reason: str(255), advice: { type: T.ENUM('monitor', 'inspect', 'repair', 'replace'), allowNull: true },
  locations: { type: T.JSON }, observed: str(500), photos: { type: T.JSON },
  stage: { type: T.ENUM('intake', 'repair', 'qc'), allowNull: true }, // C112 พบขั้นไหน (server ใส่เอง)
}, { indexes: [{ fields: ['job_id'] }] });
// C89 อะไหล่ที่ควรใช้ 1 แถวต่อสินค้า · job_notes.product_id/product_qty = รายการแรก (ของเดิม)
const JobNotePart = def('JobNotePart', 'job_note_parts', {
  note_id: fk(false), product_id: fk(false), qty: { type: T.INTEGER, allowNull: false },
}, { updatedAt: false, indexes: [{ unique: true, fields: ['note_id', 'product_id'] }, { fields: ['product_id'] }] });
// C87 ประวัติความด่วน เพิ่มอย่างเดียว: แถวแรก = ตอนแจ้ง (from ว่าง)
const JobNoteUrgency = def('JobNoteUrgency', 'job_note_urgency', {
  note_id: fk(false), from_level: { type: T.ENUM(...URGENCY), allowNull: true }, to_level: { type: T.ENUM(...URGENCY), allowNull: false }, reason: str(255), user_id: fk(),
}, { updatedAt: false, indexes: [{ fields: ['note_id'] }] });
// T-1 จับเวลาต่อรายการซ่อม · ended_at ว่าง = กำลังทำ · note_id = บันทึกชั่วโมงที่ลงให้ · needs_hours = เกิน 12 ชม. ช่างต้องใส่เอง
const JobWorkLog = def('JobWorkLog', 'job_work_logs', {
  job_id: fk(false), estimate_line_id: fk(false), user_id: fk(false), started_at: { type: T.DATE, allowNull: false }, ended_at: { type: T.DATE, allowNull: true },
  note_id: fk(), needs_hours: bool(false),
}, { indexes: [{ fields: ['job_id'] }, { fields: ['user_id', 'ended_at'] }] });
// T-2/T-3 รายการให้ช่างแตะเลือก: problem = ปัญหาต่อระบบงานซ่อม · test_fail = เหตุผลที่ทดสอบไม่ผ่าน · unsafe = เหตุผลที่ห้ามขับ
const RepairProblem = def('RepairProblem', 'repair_problems', {
  kind: { type: T.ENUM('problem', 'test_fail', 'unsafe'), allowNull: false }, repair_system_id: fk(), name: str(150, false), name_th: str(150), name_en: str(150), sort: qty(), is_active: bool(),
}, { indexes: [{ fields: ['kind', 'is_active'] }] });
// W-1 แจ้งเตือนในระบบ 1 แถวต่อผู้รับ · data ไม่มีราคา/เบอร์ลูกค้า
const Notification = def('Notification', 'notifications', {
  user_id: fk(false), type: str(40, false), job_id: fk(), data: { type: T.JSON }, actor_id: fk(), read_at: { type: T.DATE, allowNull: true },
}, { updatedAt: false, indexes: [{ fields: ['user_id', 'read_at'] }, { fields: ['job_id'] }] });
// คำตอบลูกค้าต่อใบประเมิน (R7) เพิ่มอย่างเดียว: ช่องทาง ผู้บันทึก เวลา รายการ ยอด หลักฐาน
const JobApproval = def('JobApproval', 'job_approvals', {
  job_id: fk(false), channel: { type: T.ENUM('in_store', 'whatsapp', 'within_limit'), allowNull: false },
  approved_ids: { type: T.JSON }, declined_ids: { type: T.JSON },
  approved_thb: thb('approved_thb'), declined_thb: thb('declined_thb'),
  evidence_path: str(255), note: str(255), user_id: fk(),
}, { updatedAt: false, indexes: [{ fields: ['job_id'] }] });
// กฎมัดจำงานซ่อม (R4): ระบบงานซ่อม (ว่าง = ทุกระบบ) + ยอดอนุมัติขั้นต่ำ → % · ไม่มีกฎ = ไม่เก็บมัดจำ
const DepositRule = def('DepositRule', 'deposit_rules', {
  repair_system_id: fk(), min_total_thb: thb('min_total_thb'), percent: { type: T.INTEGER, allowNull: false }, is_active: bool(),
});
const JobTechnician = def('JobTechnician', 'job_technicians', { job_id: fk(false), user_id: fk(false), share_bp: { type: T.INTEGER, allowNull: true } },
  { indexes: [{ unique: true, fields: ['job_id', 'user_id'] }] });
const JobPhoto = def('JobPhoto', 'job_photos', {
  job_id: fk(false), kind: { type: T.ENUM('before', 'after', 'during'), allowNull: false }, path: str(255, false), user_id: fk(),
});
// R-5 (RQ-16…23): ใบตรวจรถ (ฟรี) + QC · รายการตั้งในข้อมูลหลัก · ผลเก็บสแนปช็อตชื่อ/หมวด/หน่วย ณ วันตรวจ
const CHECK_STATUSES = ['good', 'watch', 'critical', 'not_checked', 'pass', 'fail', 'na'];
const CheckItem = def('CheckItem', 'check_items', {
  kind: { type: T.ENUM('inspection', 'qc', 'injector'), allowNull: false }, group_name: str(100), name: str(150, false), name_th: str(150), name_en: str(150),
  unit: str(20), repair_system_id: fk(), sort: qty(), is_active: bool(),
  is_required: bool(true), // C109 ข้อบังคับ: N/A ต้องมีเหตุผล · ไม่บังคับ = ไม่ตอบได้
}, { indexes: [{ fields: ['kind', 'is_active'] }] });
const JobCheck = def('JobCheck', 'job_checks', {
  job_id: fk(false), kind: { type: T.ENUM('inspection', 'qc', 'diagnosis', 'test'), allowNull: false }, round: qty(1),
  status: { type: T.ENUM('draft', 'done'), allowNull: false, defaultValue: 'draft' }, result: { type: T.ENUM('pass', 'fail'), allowNull: true },
  inspector_id: fk(), done_at: { type: T.DATE, allowNull: true }, odometer: { type: T.INTEGER, allowNull: true }, note: str(500),
  work_key: str(40), // QC: เลขเบิกอะไหล่/บรรทัดใบประเมินล่าสุดตอนปิดใบ — เปลี่ยน = ต้อง QC ใหม่ (Q5)
  findings: { type: T.TEXT }, procedure: { type: T.TEXT }, recommendation: { type: T.TEXT }, // C: ผลวินิจฉัย
  root_cause: { type: T.TEXT }, minutes_spent: { type: T.INTEGER, allowNull: true }, // W-2: สาเหตุ + เวลาที่ใช้จริง (นาที)
  rework_done_at: { type: T.DATE, allowNull: true }, rework_by: fk(), // F / RQ-30: ช่างแจ้ง "แก้แล้ว ส่ง QC" (แจ้งเท่านั้น)
}, { indexes: [{ fields: ['job_id', 'kind'] }] });
const JobCheckResult = def('JobCheckResult', 'job_check_results', {
  check_id: fk(false), item_id: fk(), group_name: str(100), name: str(150, false), name_th: str(150), name_en: str(150), unit: str(20), sort: qty(),
  status: { type: T.ENUM(...CHECK_STATUSES), allowNull: true }, // QC ว่าง = ยังไม่ตอบ
  value: { type: T.DECIMAL(12, 2), allowNull: true, get() { const v = this.getDataValue('value'); return v == null ? null : Number(v); } },
  note: str(255), photo_path: str(255), copied: bool(false), na_reason: str(30), // W-2: เหตุผลที่ไม่ได้ตรวจ
  is_required: bool(true), // C109 ข้อบังคับ ณ วันตรวจ
  estimate_line_id: fk(), assignee_id: fk(), action: str(255), // F / RQ-29: QC ไม่ผ่าน — รายการงาน / ช่างที่ต้องแก้ / วิธีแก้ (ไม่บังคับ)
}, { indexes: [{ fields: ['check_id'] }] });
// C95 ใบทดสอบหัวฉีด: 1 แถวต่อหัว + ผลก่อน/หลังซ่อมอย่างละ 1 แถว · readings เก็บชื่อจุดทดสอบ ณ วันนั้น
const JobInjector = def('JobInjector', 'job_injectors', {
  job_id: fk(false), position: { type: T.INTEGER, allowNull: false }, brand: str(60), part_no: str(60), serial: str(80), user_id: fk(),
}, { indexes: [{ unique: true, fields: ['job_id', 'position'] }] });
const JobInjectorTest = def('JobInjectorTest', 'job_injector_tests', {
  injector_id: fk(false), phase: { type: T.ENUM('before', 'after'), allowNull: false }, result: { type: T.ENUM('pass', 'repair', 'replace'), allowNull: true },
  readings: { type: T.JSON }, note: str(255), user_id: fk(),
}, { indexes: [{ unique: true, fields: ['injector_id', 'phase'] }] });
// C97 ส่งมอบรถที่ยังห้ามขับ (เพิ่มอย่างเดียว): ขอ / อนุญาต / ไม่อนุญาต / ลูกค้ารับทราบ · risks = ปัญหา ณ ตอนนั้น
const JobHandoverDecision = def('JobHandoverDecision', 'job_handover_decisions', {
  job_id: fk(false), kind: { type: T.ENUM('requested', 'approved', 'refused', 'acknowledged'), allowNull: false },
  reason: str(500), risks: { type: T.JSON, allowNull: false }, warning: { type: T.TEXT }, person: str(150), evidence_path: str(255), user_id: fk(false),
}, { updatedAt: false, indexes: [{ fields: ['job_id'] }] });
const Warranty = def('Warranty', 'warranties', {
  job_id: fk(false), order_item_id: fk(), customer_id: fk(), vehicle_id: fk(),
  description: str(255, false), start_date: { type: T.DATEONLY, allowNull: false }, end_date: { type: T.DATEONLY, allowNull: true }, // ว่าง = ไม่จำกัดวัน (ประกัน กม. อย่างเดียว)
  note: str(255),
  // R-3: ประกันงานซ่อมต่อบรรทัด · กม. (อย่างไหนถึงก่อน C37) · covers ค่าแรง / ตัวอะไหล่
  estimate_line_id: fk(), start_km: { type: T.INTEGER, allowNull: true }, end_km: { type: T.INTEGER, allowNull: true },
  covers: { type: T.ENUM('labor', 'part'), allowNull: true },
});

// ---------- finance ----------
const FinanceCategory = def('FinanceCategory', 'finance_categories', {
  name: str(100, false), name_th: str(100), name_en: str(100),
  kind: { type: T.ENUM('income', 'expense'), allowNull: false }, is_active: bool(),
});
const FinanceEntry = def('FinanceEntry', 'finance_entries', {
  number: docNo(), kind: { type: T.ENUM('income', 'expense'), allowNull: false }, category_id: fk(false),
  entry_date: { type: T.DATEONLY, allowNull: false }, method: METHOD(),
  currency: CUR(), amount: amt(), exchange_rate: rate(), amount_thb: thb('amount_thb'),
  status: { type: T.ENUM('posted', 'void'), allowNull: false, defaultValue: 'posted' },
  note: str(255), user_id: fk(), voided_by: fk(),
  rate_lak: { type: T.DECIMAL(18, 6), allowNull: true }, rate_usd: { type: T.DECIMAL(18, 6), allowNull: true }, // เรตตอนออกเอกสาร (รายงานเป็นกีบ/ดอลลาร์ กฎ E7)
  client_ref: { type: T.STRING(40), allowNull: true }, // กันกดบันทึกซ้ำ (SEC-04) — unique index finance_entries_client_ref
}, { indexes: [{ fields: ['client_ref'], unique: true, name: 'finance_entries_client_ref' }] });
const CashTransaction = def('CashTransaction', 'cash_transactions', {
  txn_date: { type: T.DATEONLY, allowNull: false },
  direction: { type: T.ENUM('in', 'out'), allowNull: false },
  source: { type: T.ENUM('sale', 'deposit', 'refund', 'change', 'supplier_payment', 'supplier_refund', 'landed_cost', 'expense', 'income', 'transfer'), allowNull: false },
  method: METHOD(), currency: CUR(), amount: amt(), exchange_rate: rate(), amount_thb: thb('amount_thb'),
  ref_type: str(30), ref_id: fk(), ref_no: str(30), voided: bool(false), user_id: fk(),
  account_id: fk(), // บัญชีเงินที่เงินเข้า/ออก (ลิ้นชักหรือธนาคาร แยกสกุล)
}, { updatedAt: false, indexes: [{ fields: ['txn_date'] }, { fields: ['ref_type', 'ref_id'] }, { fields: ['account_id', 'txn_date'] }] });
// บัญชีเงิน: เงินสด/ธนาคาร หนึ่งบัญชีมีสกุลเดียว ยอดคงเหลือ = ยอดยกมา + Σ cash_transactions ของบัญชีนั้น (ไม่เก็บยอดตรง ๆ)
const FinancialAccount = def('FinancialAccount', 'financial_accounts', {
  code: { type: T.STRING(20), allowNull: false, unique: true }, name: str(100, false),
  type: { type: T.ENUM('cash', 'bank'), allowNull: false }, currency: CUR(),
  is_default: bool(false), is_active: bool(),
  opening_balance: amt(), opening_date: { type: T.DATEONLY, allowNull: true }, // ยอดนับได้ ณ ต้นวัน opening_date (สกุลของบัญชี)
  bank_name: str(100), account_no: str(50), note: str(255), user_id: fk(),
});
// ยอดเงินที่นับได้จริงตอนปิดยอด (กฎ C21): system_amount = ยอดในระบบตอนนับ, difference = นับได้ − ระบบ (+ เกิน / − ขาด)
// เพิ่มอย่างเดียว นับซ้ำ = แถวใหม่ · ไม่ลง ledger (ปรับยอดต้องบันทึกรายรับ/รายจ่ายแยก)
const CashCount = def('CashCount', 'cash_counts', {
  count_date: { type: T.DATEONLY, allowNull: false }, account_id: fk(false), currency: CUR(),
  system_amount: amt(), counted_amount: amt(), difference: { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 },
  note: str(255), user_id: fk(),
}, { updatedAt: false, indexes: [{ fields: ['count_date', 'account_id'] }] });
// โอนระหว่างบัญชี / ฝาก / ถอน / แลกเงินข้ามสกุล: ลง ledger 2 แถว (ออกจากต้นทาง เข้าปลายทาง) source = 'transfer'
// ยอดบาทของแต่ละขาใช้เรตร้าน ณ วันนั้น · fx_diff_thb = to_amount_thb − from_amount_thb (กำไร/ขาดทุนจากการแลกเทียบเรตร้าน)
const AccountTransfer = def('AccountTransfer', 'account_transfers', {
  number: docNo(), transfer_date: { type: T.DATEONLY, allowNull: false },
  from_account_id: fk(false), to_account_id: fk(false),
  from_currency: CUR(), from_amount: amt(), from_rate: rate(), from_amount_thb: thb('from_amount_thb'),
  to_currency: CUR(), to_amount: amt(), to_rate: rate(), to_amount_thb: thb('to_amount_thb'),
  fx_diff_thb: thb('fx_diff_thb'),
  status: { type: T.ENUM('posted', 'void'), allowNull: false, defaultValue: 'posted' },
  note: str(255), user_id: fk(), voided_by: fk(), void_reason: str(255),
  client_ref: { type: T.STRING(40), allowNull: true, unique: true }, // กันกดซ้ำ
});

// ---------- associations ----------
// ---------- ใบขอราคา (RFQ) + ใบเสนอราคาจาก supplier (P2, กฎ D47) ----------
// RFQ ไม่กระทบเงิน/สต็อก · ราคาในใบเสนอราคาเป็นสกุลของใบเสนอ · เทียบเป็นบาทด้วยเรตร้านปัจจุบัน (ดูอย่างเดียว)
const Rfq = def('Rfq', 'rfqs', {
  number: docNo(), rfq_date: { type: T.DATEONLY, allowNull: false }, needed_by: { type: T.DATEONLY },
  status: { type: T.ENUM('open', 'closed', 'cancelled'), allowNull: false, defaultValue: 'open' },
  note: { type: T.TEXT }, user_id: fk(), cancelled_by: fk(),
});
// qty นับเป็นหน่วยซื้อเหมือน PO · selected_quote_item_id = supplier ที่เลือกสำหรับรายการนี้ (คนเลือก ระบบไม่เลือกถูกสุดให้)
const RfqItem = def('RfqItem', 'rfq_items', {
  rfq_id: fk(false), product_id: fk(false), qty: qty(1), note: str(255),
  selected_quote_item_id: fk(), po_item_id: fk(),
});
const RfqSupplier = def('RfqSupplier', 'rfq_suppliers', {
  rfq_id: fk(false), supplier_id: fk(false),
}, { indexes: [{ fields: ['rfq_id', 'supplier_id'], unique: true, name: 'rfq_suppliers_rfq_supplier' }] });
const SupplierQuote = def('SupplierQuote', 'supplier_quotes', {
  rfq_id: fk(false), supplier_id: fk(false), quote_ref: str(60),
  quote_date: { type: T.DATEONLY, allowNull: false }, valid_until: { type: T.DATEONLY },
  currency: CUR(), shipping_amount: amt(), lead_days: { type: T.INTEGER }, note: str(255),
  attachment_url: str(255), attachment_name: str(191),
  status: { type: T.ENUM('active', 'void'), allowNull: false, defaultValue: 'active' },
  user_id: fk(), voided_by: fk(),
});
// unit_price NULL = supplier ไม่เสนอรายการนี้ · qty = จำนวนที่เสนอ (อาจน้อยกว่าที่ขอ)
const SupplierQuoteItem = def('SupplierQuoteItem', 'supplier_quote_items', {
  quote_id: fk(false), rfq_item_id: fk(false), product_id: fk(false),
  qty: qty(1), unit_price: { type: T.DECIMAL(18, 2), allowNull: true },
  discount_amount: amt(), tax_rate: { type: T.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
  lead_days: { type: T.INTEGER }, note: str(255),
});

// P3: บรรทัด PO นี้ซื้อให้บิลสั่งจองบรรทัดนั้น จำนวนเท่าไร (หน่วย stock) — ติดตามสั่ง/รับ/ค้าง ต่อบิลลูกค้า · PO ยกเลิก = ลิงก์ไม่นับ
const PoItemLink = def('PoItemLink', 'po_item_links', {
  po_item_id: fk(false), order_item_id: fk(false), qty: qty(), user_id: fk(),
}, { updatedAt: false, indexes: [{ fields: ['po_item_id'] }, { fields: ['order_item_id'] }] });

const link = (Child, Parent, key, as, many) => {
  Child.belongsTo(Parent, { foreignKey: key, as });
  if (many) Parent.hasMany(Child, { foreignKey: key, as: many });
};
link(ProductMaster, Category, 'category_id', 'category');
link(ProductMaster, Brand, 'brand_id', 'brand');
link(Product, ProductMaster, 'master_id', 'master', 'variants');
link(ProductImage, ProductMaster, 'master_id', 'master_ref', 'images');
link(PartNumber, Product, 'variant_id', 'variant', 'part_numbers');
link(PartNumber, Manufacturer, 'manufacturer_id', 'manufacturer');
link(Barcode, Product, 'variant_id', 'variant', 'barcodes');
link(SupplierProductCode, Product, 'variant_id', 'variant', 'supplier_codes');
link(SupplierProductCode, Supplier, 'supplier_id', 'supplier');
link(SupplierVariantSetting, Product, 'variant_id', 'variant', 'supplier_settings');
link(SupplierVariantSetting, Supplier, 'supplier_id', 'supplier');
link(SupplierImport, Supplier, 'supplier_id', 'supplier');
link(Product, Category, 'category_id', 'category');
link(Product, Brand, 'brand_id', 'brand');
link(Product, Supplier, 'default_supplier_id', 'supplier');
link(ProductImage, Product, 'product_id', 'product', 'images');
link(ProductFitment, Product, 'product_id', 'product', 'fitments');
link(Vehicle, Customer, 'customer_id', 'customer', 'vehicles');
link(StockLot, Product, 'product_id', 'product', 'lots');
link(StockLot, Warehouse, 'warehouse_id', 'warehouse');
link(StockMovement, Product, 'product_id', 'product');
link(StockMovement, Warehouse, 'warehouse_id', 'warehouse');
link(StockMovement, User, 'user_id', 'user');
link(StockAdjustmentItem, StockAdjustment, 'adjustment_id', 'adjustment', 'items');
link(StockAdjustmentItem, Product, 'product_id', 'product');
link(StockAdjustment, Warehouse, 'warehouse_id', 'warehouse');
link(StockAdjustment, User, 'user_id', 'user');
link(StockTransferItem, StockTransfer, 'transfer_id', 'transfer', 'items');
link(StockTransferItem, Product, 'product_id', 'product');
link(StockTransfer, Warehouse, 'from_warehouse_id', 'from_warehouse');
link(StockTransfer, Warehouse, 'to_warehouse_id', 'to_warehouse');
link(PurchaseOrder, Supplier, 'supplier_id', 'supplier');
link(PurchaseOrder, User, 'user_id', 'user');
link(PurchaseOrderItem, PurchaseOrder, 'po_id', 'po', 'items');
link(PurchaseOrderItem, Product, 'product_id', 'product');
link(GoodsReceipt, PurchaseOrder, 'po_id', 'po', 'receipts');
link(GoodsReceipt, Warehouse, 'warehouse_id', 'warehouse');
link(GoodsReceiptItem, GoodsReceipt, 'receipt_id', 'receipt', 'items');
link(GoodsReceiptItem, PurchaseOrderItem, 'po_item_id', 'po_item');
link(GoodsReceiptItem, Product, 'product_id', 'product');
link(GoodsReceiptIssue, GoodsReceipt, 'receipt_id', 'receipt', 'issues');
link(GoodsReceiptIssue, PurchaseOrderItem, 'po_item_id', 'po_item');
link(GoodsReceiptIssue, Product, 'product_id', 'product');
link(LandedCost, GoodsReceipt, 'receipt_id', 'receipt', 'landed_costs');
link(SupplierPayment, PurchaseOrder, 'po_id', 'po', 'payments');
link(SupplierPayment, Supplier, 'supplier_id', 'supplier');
link(SupplierReturn, PurchaseOrder, 'po_id', 'po', 'returns');
link(Rfq, User, 'user_id', 'user');
link(RfqItem, Rfq, 'rfq_id', 'rfq', 'items');
link(RfqItem, Product, 'product_id', 'product');
link(RfqSupplier, Rfq, 'rfq_id', 'rfq', 'suppliers');
link(RfqSupplier, Supplier, 'supplier_id', 'supplier');
link(SupplierQuote, Rfq, 'rfq_id', 'rfq', 'quotes');
link(SupplierQuote, Supplier, 'supplier_id', 'supplier');
link(SupplierQuoteItem, SupplierQuote, 'quote_id', 'quote', 'items');
link(PurchaseOrder, Rfq, 'rfq_id', 'rfq');
link(PoItemLink, PurchaseOrderItem, 'po_item_id', 'po_item', 'links');
link(PoItemLink, SalesOrderItem, 'order_item_id', 'order_item', 'po_links');
link(SupplierReturnItem, SupplierReturn, 'return_id', 'return', 'items');
link(SupplierReturnItem, Product, 'product_id', 'product');
link(SupplierReturnItem, GoodsReceiptItem, 'goods_receipt_item_id', 'receipt_item');
link(Quotation, Customer, 'customer_id', 'customer');
link(Quotation, Vehicle, 'vehicle_id', 'vehicle');
link(Quotation, User, 'user_id', 'user');
link(QuotationItem, Quotation, 'quotation_id', 'quotation', 'items');
link(SalesOrder, Customer, 'customer_id', 'customer', 'orders');
link(SalesOrder, Vehicle, 'vehicle_id', 'vehicle');
link(SalesOrder, User, 'salesperson_id', 'salesperson');
link(SalesOrder, Warehouse, 'warehouse_id', 'warehouse');
link(DepositForfeit, SalesOrder, 'order_id', 'order');
SalesOrder.hasOne(DepositForfeit, { foreignKey: 'order_id', as: 'forfeit' });
link(DepositForfeit, User, 'user_id', 'user');
link(OrderContact, SalesOrder, 'order_id', 'order', 'contacts');
link(OrderContact, User, 'user_id', 'user');
link(SalesOrderItem, SalesOrder, 'order_id', 'order', 'items');
link(SalesOrderItem, Product, 'product_id', 'product');
link(SalesOrderItem, Service, 'service_id', 'service');
link(Delivery, SalesOrder, 'order_id', 'order', 'deliveries');
link(DeliveryItem, Delivery, 'delivery_id', 'delivery', 'items');
link(DeliveryItem, SalesOrderItem, 'order_item_id', 'order_item');
link(Payment, SalesOrder, 'order_id', 'order', 'payments');
link(Payment, Customer, 'customer_id', 'customer');
link(Payment, User, 'user_id', 'user');
link(PaymentLine, Payment, 'payment_id', 'payment', 'lines');
link(Installment, SalesOrder, 'order_id', 'order', 'installments');
link(SalesReturn, SalesOrder, 'order_id', 'order', 'returns');
link(SalesReturnItem, SalesReturn, 'return_id', 'return', 'items');
link(SalesReturnItem, SalesOrderItem, 'order_item_id', 'order_item');
link(ItemSerial, SalesOrderItem, 'order_item_id', 'order_item', 'serials');
link(ItemSerial, SalesOrder, 'order_id', 'order', 'serials');
link(ItemSerial, Product, 'product_id', 'product');
link(JobOrder, SalesOrder, 'order_id', 'order', 'jobs');
link(JobOrder, Customer, 'customer_id', 'customer');
link(JobOrder, Vehicle, 'vehicle_id', 'vehicle', 'jobs');
link(JobTechnician, JobOrder, 'job_id', 'job', 'technicians');
link(JobTechnician, User, 'user_id', 'user');
link(JobPhoto, JobOrder, 'job_id', 'job', 'photos');
link(JobEstimateLine, JobOrder, 'job_id', 'job', 'estimate_lines');
link(JobEstimateLine, Service, 'service_id', 'service');
link(JobEstimateLine, Product, 'product_id', 'product');
link(JobApproval, JobOrder, 'job_id', 'job', 'approvals');
link(JobApproval, User, 'user_id', 'user');
link(JobPartRequest, JobOrder, 'job_id', 'job', 'part_requests');
link(JobPartRequest, Product, 'product_id', 'product');
link(JobPartRequest, User, 'requested_by', 'requester');
link(JobPartRequest, User, 'issued_by', 'issuer');
link(JobPartRequest, User, 'returned_by', 'returner');
link(JobPartRequest, User, 'handled_by', 'handler');
link(JobNote, JobOrder, 'job_id', 'job', 'notes');
link(JobNote, User, 'user_id', 'user');
link(JobNote, Product, 'product_id', 'product');
link(JobNotePart, JobNote, 'note_id', 'note', 'parts');
link(JobInjectorTest, JobInjector, 'injector_id', 'injector', 'tests');
link(JobInjectorTest, User, 'user_id', 'user');
link(JobHandoverDecision, User, 'user_id', 'user');
link(JobNotePart, Product, 'product_id', 'product');
link(JobNoteUrgency, JobNote, 'note_id', 'note', 'urgency_log');
link(JobNoteUrgency, User, 'user_id', 'user');
link(JobWorkLog, User, 'user_id', 'user');
link(RepairProblem, RepairSystem, 'repair_system_id', 'system');
link(Notification, User, 'actor_id', 'actor');
link(JobReservation, JobOrder, 'job_id', 'job', 'reservations');
link(InstallPartUse, JobOrder, 'job_id', 'job', 'install_uses');
link(InstallPartUse, User, 'user_id', 'user');
link(JobPartIssue, JobOrder, 'job_id', 'job', 'part_issues');
link(JobPartIssue, User, 'user_id', 'user');
link(JobPartIssue, Warehouse, 'warehouse_id', 'warehouse');
link(JobPartIssue, JobEstimateLine, 'estimate_line_id', 'line', 'issues');
link(JobEstimateLine, Warranty, 'warranty_id', 'claim_warranty');
link(JobOrder, User, 'deposit_waived_by', 'waived_by');
link(JobOrder, User, 'returned_by', 'returned_user');
link(DepositRule, RepairSystem, 'repair_system_id', 'system');
link(CheckItem, RepairSystem, 'repair_system_id', 'system');
link(Service, RepairSystem, 'repair_system_id', 'system');
link(JobCheck, JobOrder, 'job_id', 'job', 'checks');
link(JobCheck, User, 'inspector_id', 'inspector');
link(JobCheckResult, JobCheck, 'check_id', 'check', 'results');
link(JobCheck, User, 'rework_by', 'rework_user');
link(JobCheckResult, User, 'assignee_id', 'assignee');
link(JobCheckResult, JobEstimateLine, 'estimate_line_id', 'estimate_line_ref');
link(Warranty, JobOrder, 'job_id', 'job', 'warranties');
link(Warranty, Customer, 'customer_id', 'customer');
link(Warranty, Vehicle, 'vehicle_id', 'vehicle');
link(FinanceEntry, FinanceCategory, 'category_id', 'category');
link(FinanceEntry, User, 'user_id', 'user');
link(AuditLog, User, 'user_id', 'user');
link(ExchangeRate, User, 'user_id', 'user');
link(ExchangeRate, Currency, 'currency', 'cur');
link(PaymentLine, ExchangeRate, 'rate_id', 'rate_row');
link(ProductSetItem, ProductSet, 'set_id', 'set', 'items');
link(ProductSetItem, Product, 'product_id', 'product');
link(ProductSet, Category, 'category_id', 'category');
link(ProductSet, Brand, 'brand_id', 'brand');
link(CashTransaction, FinancialAccount, 'account_id', 'account');
link(CashTransaction, User, 'user_id', 'user');
link(FinancialAccount, User, 'user_id', 'user');
link(AccountTransfer, FinancialAccount, 'from_account_id', 'from_account');
link(AccountTransfer, FinancialAccount, 'to_account_id', 'to_account');
link(AccountTransfer, User, 'user_id', 'user');
link(CashCount, FinancialAccount, 'account_id', 'account');
link(CashCount, User, 'user_id', 'user');

// หน่วยที่ใช้ในสินค้า/ช่องสเปก → เพิ่มเข้าตารางหน่วยถ้ายังไม่มี
const ensureUnits = async (names, options) => {
  for (const n of new Set(names.map((x) => String(x || '').trim()).filter(Boolean))) {
    await Unit.findOrCreate({ where: { name: n.slice(0, 30) }, transaction: options?.transaction });
  }
};
Product.addHook('afterSave', (p, o) => ensureUnits([p.unit], o));
Category.addHook('afterSave', (c, o) => ensureUnits((c.spec_schema || []).map((s) => s.unit), o));

// ---------- SKU อัตโนมัติ (เจ้าของ 2026-11-20): TK-{prefix หมวด}-000001 เลขแยกต่อ prefix ----------
const SKU_FALLBACK_PREFIX = 'ACC'; // สินค้าไม่มีหมวด = อุปกรณ์ทั่วไป
const SKU_RE = /^TK-[A-Z0-9]{2,6}-\d{6,}$/;
/** prefix จากหมวด · หมวดที่ยังไม่ตั้ง prefix → ต้องตั้งก่อน */
async function skuPrefixFor(categoryId, t) {
  if (!categoryId) return SKU_FALLBACK_PREFIX;
  const c = await Category.findByPk(categoryId, { attributes: ['id', 'name', 'sku_prefix'], transaction: t });
  if (!c) throw new AppError(400, 'INVALID_CATEGORY', 'Category not found', { field: 'category_id' });
  if (!c.sku_prefix) throw new AppError(409, 'CATEGORY_NO_PREFIX', `Category "${c.name}" has no SKU prefix`, { category: c.name, field: 'category_id' });
  return c.sku_prefix;
}
/**
 * เลข SKU ถัดไปของ prefix: แถวตัวนับ doc_sequences(prefix='SKU-XXX', year=0) ล็อก FOR UPDATE ใน transaction เดียวกับการสร้างสินค้า
 * → สองคนบันทึกพร้อมกันได้คนละเลข · แถวตัวนับสร้างด้วย INSERT IGNORE นอก transaction (กัน deadlock ตอนสร้างครั้งแรกพร้อมกัน)
 * ข้ามเลขที่มีอยู่แล้ว (เช่น SKU รูปแบบใหม่ที่นำเข้ามา)
 */
async function nextSku(prefix, t) {
  if (!t) return sequelize.transaction((t2) => nextSku(prefix, t2));
  const key = `SKU-${prefix}`;
  // ตรวจนอก transaction (เห็นแถวล่าสุด) · สร้างเฉพาะครั้งแรก — ถ้า INSERT ทุกครั้ง จะรอล็อกที่ transaction ตัวเองถืออยู่ (สร้างหลายสินค้าในคำขอเดียว)
  const [have] = await sequelize.query('SELECT 1 FROM doc_sequences WHERE prefix = ? AND year = 0', { replacements: [key] });
  if (!have.length) await sequelize.query('INSERT IGNORE INTO doc_sequences (prefix, year, last_no, created_at, updated_at) VALUES (?, 0, 0, NOW(), NOW())', { replacements: [key] });
  const row = await DocSequence.findOne({ where: { prefix: key, year: 0 }, transaction: t, lock: t.LOCK.UPDATE });
  let sku;
  do {
    row.last_no += 1;
    sku = `TK-${prefix}-${String(row.last_no).padStart(6, '0')}`;
  } while (await Product.findOne({ where: { sku }, attributes: ['id'], transaction: t }));
  await row.save({ transaction: t });
  return sku;
}
// ทุกทางที่สร้างสินค้า (ฟอร์ม, นำเข้า Excel, นำเข้าไฟล์ supplier) ผ่าน hook นี้: ไม่มีสินค้าแม่ → สร้างให้ 1 ตัว · SKU ออกให้อัตโนมัติเสมอ
Product.addHook('beforeValidate', async (p, o) => {
  // Product.update แบบ static ก็ build instance ใหม่มาตรวจ (มี o.skip) → ไม่ใช่การสร้างสินค้า
  if (!p.isNewRecord || o?.skip?.length) return;
  const t = o?.transaction;
  if (!p.master_id) {
    const pm = await ProductMaster.create({ name: p.name, category_id: p.category_id, brand_id: p.brand_id, description: p.description, is_active: p.is_active ?? true }, { transaction: t });
    p.master_id = pm.id;
  }
  if (!p.sku) p.sku = await nextSku(await skuPrefixFor(p.category_id, t), t);
});

/** ใช้ transaction ที่ส่งมา หรือเปิดใหม่ */
const tx = (t, fn) => (t ? fn(t) : sequelize.transaction(fn));

/** ตารางของ model ที่ไม่มีในฐาน (ว่าง = ครบ) */
async function missingTables() {
  const [rows] = await sequelize.query('SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
  const have = new Set(rows.map((r) => r.t));
  return [...new Set(Object.values(sequelize.models).map((mo) => mo.getTableName()))].filter((t) => !have.has(t)).sort();
}

module.exports = {
  missingTables,
  sequelize, Sequelize, Op, tx, nextSku, skuPrefixFor, SKU_RE, CashCount, DepositForfeit, OrderContact,
  User, Setting, Currency, ExchangeRate, DocSequence, AuditLog, Unit,
  ProductMaster, Manufacturer, PartNumber, Barcode, SupplierProductCode, SupplierVariantSetting, SupplierImport,
  Category, Brand, Product, ProductImage, ProductFitment, ProductSet, ProductSetItem, Service,
  Supplier, Customer, Vehicle,
  Warehouse, StockLot, StockMovement, StockAdjustment, StockAdjustmentItem, StockTransfer, StockTransferItem,
  PurchaseOrder, PurchaseOrderItem, GoodsReceipt, GoodsReceiptItem, LandedCost, SupplierPayment, SupplierReturn, SupplierReturnItem,
  Rfq, RfqItem, RfqSupplier, SupplierQuote, SupplierQuoteItem, PoItemLink, GoodsReceiptIssue,
  Quotation, QuotationItem, SalesOrder, SalesOrderItem, Delivery, DeliveryItem, Payment, PaymentLine, Installment, SalesReturn, SalesReturnItem, ItemSerial,
  JobOrder, JobTechnician, JobPhoto, Warranty, RepairSystem, JobEstimateLine, JobApproval, DepositRule, JobPartIssue, JobReservation, InstallPartUse, INSTALL_STATUSES, JobPartRequest, JobNote, JobNotePart, JobNoteUrgency, URGENCY, JobWorkLog, RepairProblem, Notification,
  CheckItem, JobCheck, JobCheckResult, CHECK_STATUSES, JobInjector, JobInjectorTest, JobHandoverDecision,
  FinanceCategory, FinanceEntry, CashTransaction, FinancialAccount, AccountTransfer,
};
