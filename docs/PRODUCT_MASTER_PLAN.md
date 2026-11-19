# Product Master, Supplier Mapping & Smart Reordering — แผนงาน

อัปเดต: 2026-11-20 · branch `product-master` (แตกจาก `accountant-pack` d7ccd11) · สถานะ: **รอเจ้าของอนุมัติ**

## 0. สิ่งที่พบจากการสำรวจ

| เรื่อง | ของเดิม | ใช้ต่อ / เปลี่ยน |
|---|---|---|
| สินค้า | ตาราง `products` แบนราบ 1 แถว = 1 SKU ที่ขาย/เก็บ stock · ถูกอ้างจาก 15 ตาราง (`stock_lots`, `stock_movements`, `sales_order_items`, `purchase_order_items`, `goods_receipt_items`, ชุดสินค้า, คืนสินค้า ฯลฯ) | **ใช้ `products` เป็น Variant** (ของที่ขาย/เก็บ stock) แล้วเพิ่มตารางแม่ `product_masters` — ไม่ต้องย้าย FK ทั้ง 15 ตาราง ระบบขาย/คลัง/รายงานเดิมทำงานต่อได้ทันที |
| SKU | พิมพ์เอง แก้ได้ unique | สร้างอัตโนมัติ `TK-{prefix}-000001` แก้ไม่ได้ |
| หมวด | 8 หมวด ไม่มี prefix | เพิ่ม `categories.sku_prefix` แก้ได้ที่ ຂໍ້ມູນຫຼັກ › ໝວດ |
| MPN / รหัส supplier | `products.mpn`, `products.supplier_sku`, `default_supplier_id` (migration 006) ช่องเดียวต่อสินค้า | ย้ายไปตาราง `part_numbers` และ `supplier_product_codes` (หลายค่า) · ช่องเดิมเก็บไว้เป็นค่า "หลัก" สำหรับค้นหา/แสดงผลเร็ว (sync อัตโนมัติ) |
| Barcode | `products.barcode` ช่องเดียว | ตาราง `barcodes` หลายค่า · `products.barcode` = ค่าหลัก (POS สแกนเหมือนเดิม) |
| ราคาขายส่ง/ตัวแทน | มีแล้ว `price_wholesale`, `price_dealer` + ลูกค้ามี `price_level` | ใช้ต่อ ไม่ต้องเพิ่ม |
| PO | รายการเก็บแค่ product_id, qty, unit_price · แสดงชื่อ/SKU จากสินค้าปัจจุบัน (เปลี่ยนชื่อสินค้า = PO เก่าเปลี่ยนตาม) | เพิ่มสแนปช็อต + หน่วยซื้อ + ตัวคูณ + ส่วนลด/ภาษี |
| รับสินค้า / FIFO | `receive()` สร้างล็อตจาก qty รับจริง ต้นทุนรวมค่าขนส่ง/นำเข้า | ใช้ต่อ เพิ่มการแปลงหน่วย (qty ซื้อ × ตัวคูณ = qty stock) |
| คืน supplier | ตัด FIFO จากล็อตไหนก็ได้ของสินค้านั้น | เปลี่ยนให้ตัดจากล็อตของใบรับของ PO นั้นก่อน (อ้างใบรับ + ล็อตเดิม ต้นทุนตรงกับที่รับ) |
| เลขเอกสาร | `doc_sequences` (prefix, year) + `SELECT … FOR UPDATE` | ใช้กลไกเดียวกันกับ SKU (year = 0 = ไม่รีเซ็ตรายปี) |
| ข้อมูลในฐานจริง | **สินค้า 0, PO 0, ล็อต 0**, supplier 1, หมวด 8 | ไม่มีสินค้าเดิมต้องย้ายในฐานจริง · ฐานทดสอบมีสินค้า 14 / PO 8 (ใช้ทดสอบการย้ายข้อมูล) |

## 1. ERD — ของเดิม vs ใหม่

```
ของเดิม                                   ใหม่ (★ = ตาราง/คอลัมน์ใหม่)
categories ──< products                   categories (+★sku_prefix) ──< ★product_masters ──< products (= VARIANT, +★master_id)
brands ─────< products                    brands ──< ★product_masters                         │
suppliers ──< products.default_supplier   ★manufacturers ──< ★part_numbers >── products ──────┤
products.mpn / supplier_sku / barcode     products ──< ★barcodes                              │
                                          suppliers ──< ★supplier_product_codes >── products ─┤
                                          suppliers ──< ★supplier_variant_settings >── products
purchase_orders ──< purchase_order_items  purchase_order_items (+★snapshot, unit, factor, discount, tax, line_total)
goods_receipt_items ── stock_lots          goods_receipt_items (+★conversion_factor, stock_qty) ── stock_lots (ไม่เปลี่ยน)
supplier_return_items                      supplier_return_items (+★goods_receipt_item_id ต่อแถวล็อตที่ตัด)
                                          ★supplier_imports (บันทึกไฟล์ที่นำเข้า + hash กันซ้ำ)
doc_sequences (prefix, year)               doc_sequences ใช้ year = 0 สำหรับเลข SKU ต่อ prefix
```

### ตารางใหม่

| ตาราง | คอลัมน์หลัก | ข้อบังคับ |
|---|---|---|
| `product_masters` | name (ลาว), name_th, name_en (ไม่บังคับ), category_id, brand_id, description, is_active | – |
| `products` (variant) | +master_id, +variant_name (เช่น `205/55R16`) · ที่เหลือคงเดิม (sku, specs, unit, ราคา 3 ระดับ, min_stock, is_stocked, is_active, ประกัน, รถที่ใส่ได้) | sku unique แก้ไม่ได้ |
| `manufacturers` | name, country, is_active | name unique |
| `part_numbers` | variant_id, manufacturer_id (null ได้), type `MPN/OEM/AFTERMARKET`, part_no (ตามที่พิมพ์ เก็บต้นฉบับ), part_no_norm (ตัวใหญ่ ตัดช่องว่าง/ขีด ใช้จับคู่), is_primary | unique (variant, manufacturer, type, part_no_norm) · เลขเดียวกันคนละผู้ผลิตได้ · ไม่ใช่ SKU |
| `barcodes` | variant_id, code, type `EAN13/UPC/CODE128/OTHER`, source `manufacturer/internal`, is_primary | code unique ทั้งระบบ |
| `supplier_product_codes` | supplier_id, variant_id, supplier_sku, supplier_part_no, currency_code, last_purchase_price, last_purchase_date, last_po_id, is_preferred | unique (supplier, variant) · unique (supplier, supplier_sku) เมื่อมีค่า · คนละ supplier ใช้รหัสเดียวกันได้ |
| `supplier_variant_settings` | supplier_id, variant_id, purchase_unit, conversion_factor (stock ต่อ 1 หน่วยซื้อ, จำนวนเต็ม ≥ 1), moq, pack_size, lead_time_days | unique (supplier, variant) · "supplier หลัก" เก็บที่เดียวคือ `supplier_product_codes.is_preferred` (กันข้อมูลซ้ำสองที่) |
| `supplier_imports` | supplier_id, file_name, file_hash, rows, matched, mapped, created_products, user_id | log การนำเข้า |

### คอลัมน์ใหม่ใน `purchase_order_items` (สแนปช็อต — PO เก่าไม่เปลี่ยนเมื่อสินค้าเปลี่ยน)
`sku`, `name`, `mpn`, `supplier_code`, `purchase_unit`, `conversion_factor` (ค่าเริ่มต้น 1), `discount_amount`, `tax_rate`, `tax_amount`, `line_total` — ทั้งหมดสกุลของ PO DECIMAL(18,2) · `qty` และ `received_qty`/`returned_qty` นับเป็น **หน่วยซื้อ**

## 2. กฎการคำนวณ (ตัวอย่างตัวเลข)

**แปลงหน่วย** — ซื้อไฟ LED เป็น "ກ່ອງ" 1 กล่อง = 4 ชิ้น
```
PO: 5 กล่อง × 40.00 USD = 200.00 USD · ส่วนลด 10.00 → 190.00 USD
รับ 5 กล่อง เรต 33.50 → มูลค่าสินค้า 6,365.00 บาท · ค่าขนส่งที่กระจายมา 135.00 บาท
stock เข้า = 5 × 4 = 20 ชิ้น · ต้นทุนต่อชิ้น = (6,365.00 + 135.00) ÷ 20 = 325.00 บาท → ล็อต FIFO 20 ชิ้น @ 325.00
```
**SKU** — หมวดช่วงล่าง prefix `SUS` · เลขถัดไปเก็บใน `doc_sequences(prefix='SKU-SUS', year=0)` ล็อกแถวใน transaction → สองคนบันทึกพร้อมกันได้ `TK-SUS-000001` และ `TK-SUS-000002` ไม่ชน
**ราคาซื้อล่าสุด** — อัปเดต `supplier_product_codes.last_purchase_price` (สกุล PO) ตอนบันทึก PO · ราคาขาย/ต้นทุนเปลี่ยนไม่แก้ล็อตเก่า (ต้นทุนล็อตคงเดิมตลอด)
**คืน supplier** — คืน 2 ชิ้นจาก PO ที่รับ 2 ใบ → ตัดจากล็อตของใบรับ PO นั้นเรียงเก่า→ใหม่ ต้นทุนคืน = ต้นทุนล็อตที่รับมาจริง

## 3. Migration 011 และการย้ายข้อมูล (รันซ้ำได้ ไม่ลบข้อมูล)

1. สร้างตารางใหม่ 7 ตาราง + คอลัมน์ใหม่ (ตรวจก่อนเพิ่มทุกขั้น)
2. `categories.sku_prefix` เติมตามแผนที่ที่เจ้าของอนุมัติ (ข้อ 5)
3. สินค้าเดิมแต่ละตัว → สร้าง `product_masters` 1 แถว (ชื่อ/หมวด/ยี่ห้อ/คำอธิบายเดิม) แล้วผูก `master_id`
4. `products.mpn` → `part_numbers` (MPN, primary, ผู้ผลิต = ยี่ห้อของสินค้าถ้ามี) · `products.barcode` → `barcodes` (manufacturer, primary)
5. `products.default_supplier_id` + `supplier_sku` → `supplier_product_codes` (preferred) · ประวัติ PO เดิม → สร้างแถว mapping ของคู่ supplier+สินค้าที่เคยซื้อ พร้อมราคา/วันที่ล่าสุด (รหัส supplier ว่าง)
6. รายการ PO เดิม → เติมสแนปช็อตจากสินค้าปัจจุบัน, conversion_factor = 1, line_total = qty × unit_price (ยอด PO เดิมไม่เปลี่ยน)
7. SKU เดิม: ตามที่เจ้าของเลือก (ข้อ 5.1) · ตั้งค่าเลขถัดไปของแต่ละ prefix ให้เกินเลขที่มีอยู่
- ฐานทดสอบ: รันเอง · **ฐานจริง: เจ้าของรัน** `npm run db:backup` แล้ว `npm run db:migrate` (ฐานจริงยังไม่มีสินค้า/PO จึงมีแค่การสร้างตาราง + prefix หมวด)

**Backward compatibility**: `POST/PUT /products` เดิมยังใช้ได้ (ไม่ส่ง master → สร้าง master ให้อัตโนมัติ) · POS, ขาย, คลัง, รายงาน ใช้ `products` เหมือนเดิม · `sku` ที่ส่งมาจะถูกปฏิเสธ (สร้างอัตโนมัติ)

## 4. API (ต่อกับ router เดิม ไม่ทำซ้ำ)

| API | หน้าที่ |
|---|---|
| `GET/POST/PUT /product-masters[/:id]` | สินค้าแม่ + variants ทั้งหมดในคำขอเดียว (ฟอร์มใหม่) |
| `GET /products/search` | ค้นแคตตาล็อก (ชื่อ, SKU, MPN/OEM, barcode, รหัส supplier, สเปก) คืน variant + master |
| `GET /products/lookup?code=` | หา variant ตัวเดียวจาก barcode / SKU / part no / รหัส supplier (`supplier_id`) |
| `GET/POST /variants/:id/suppliers` | mapping + settings ของ variant ต่อ supplier (POST = เพิ่ม/แก้ของ supplier นั้นเท่านั้น) |
| `POST /variants/:id/part-numbers`, `/barcodes`, `POST /variants/:id/barcodes/internal` | จัดการเลขอะไหล่/บาร์โค้ด + สร้างบาร์โค้ดภายใน |
| `GET/POST/PUT /manufacturers` | ข้อมูลหลักผู้ผลิต |
| `GET /suppliers/:id/products` | สินค้าที่ supplier นี้มี mapping (แท็บแคตตาล็อกของ supplier) |
| `GET /suppliers/:id/purchase-history` | ประวัติซื้อ (กรองสินค้า/วันที่) + `?frequent=1` = ซื้อบ่อย (จากประวัติจริง) |
| `GET /purchase-history` | หน้าประวัติการซื้อ (ทุก supplier, กรองสินค้า/supplier/วันที่) |
| `POST /purchase-orders`, `POST /purchase-orders/:id/items` | สร้าง PO / เพิ่มรายการใน PO ที่ยังไม่รับ |
| `GET /purchase-orders/reorder/:id` | ร่างรายการจาก PO เก่า ด้วย mapping/ราคา/หน่วยปัจจุบัน (ไม่สร้างอะไร) |
| `POST /purchase-orders/:id/reorder` | สร้าง PO ใหม่จาก PO เก่า (PO เก่าไม่ถูกแตะ) |
| `POST /suppliers/:id/import` | นำเข้า Excel ของ supplier: `dry_run` จับคู่ → ผู้ใช้จับคู่ที่เหลือ → บันทึก mapping (+ สร้างสินค้าใหม่เมื่อยืนยัน) |

## 5. คำถามที่รอเจ้าของ (มีค่าแนะนำ)

1. **SKU เดิม** — ฐานจริงยังไม่มีสินค้า แนะนำ: สินค้าใหม่ทุกตัวได้ SKU รูปแบบใหม่ · ถ้ามีสินค้าที่นำเข้าจาก Excel ก่อนหน้านี้ (ฐานทดสอบ) ให้ **คงรหัสเดิม** ไม่เปลี่ยน
2. **หมวด → prefix** — หมวดในระบบตอนนี้ 8 หมวด ไม่ตรงกับ 9 prefix:
   - ตรงกัน: ລໍ້ແມັກ WHL · ຢາງ TYR · ຊ່ວງລຸ່ມ SUS · ໄຟ LED · ຊຸດແຕ່ງ BDK · ອາໄຫຼ່ທົ່ວໄປ ACC
   - ยังไม่มีหมวด: ເຄື່ອງສຽງ AUD, ກ້ອງໜ້າລົດ CAM, ຜ້າເບກ BRK → แนะนำ **เพิ่ม 3 หมวด**
   - มีหมวดแต่ไม่มี prefix: ອອບໂຣດ, ແຕ່ງກະບະ → แนะนำ `OFR`, `PKP` (หรือใช้ ACC)
   - หมวดใหม่ที่ยังไม่ตั้ง prefix → แนะนำบังคับตั้ง prefix ก่อนสร้างสินค้า
3. **ส่วนลดและ VAT ในใบสั่งซื้อ** — แนะนำ: ส่วนลดต่อรายการเป็นจำนวนเงิน (ใช่) · VAT ซื้อเป็น % ต่อรายการ ไม่บังคับ และ **รวมเข้าต้นทุนสินค้า** (ร้านไม่ได้ขอคืน VAT ซื้อ)
4. **บาร์โค้ดภายใน + ป้าย** — แนะนำ EAN-13 ขึ้นต้น `20` (ช่วงเลขใช้ในร้าน) สแกนได้ทุกเครื่อง · ป้าย 50×30 มม. มีชื่อ, SKU, ราคาขายปลีก
5. **หน่วยซื้อ** — แนะนำตัวคูณเป็นจำนวนเต็ม (1 กล่อง = 4 ชิ้น) ไม่รองรับเศษ เพราะ stock นับเป็นชิ้นเต็ม
6. **นำเข้าแถวที่ไม่เจอสินค้า** — แนะนำ: สร้างสินค้าใหม่ได้เฉพาะเจ้าของ/ผู้จัดการ หลังกดยืนยันทีละแถวหรือทั้งชุด

## 6. Phase

| Phase | งาน | commit |
|---|---|---|
| 1 | Migration 011 + models + ตัวนับ SKU + ย้ายข้อมูลเดิม (ฐานทดสอบ) | ✔ |
| 2 | Backend สินค้า: master/variant, ผู้ผลิต, เลขอะไหล่, บาร์โค้ด (+ภายใน), mapping/settings supplier, search/lookup | ✔ |
| 3 | Backend จัดซื้อ: สแนปช็อต PO, หน่วย/ตัวคูณ, ส่วนลด/ภาษี, รับแปลงหน่วย, คืนอ้างล็อต, ประวัติซื้อ/ซื้อบ่อย, reorder, นำเข้า Excel supplier | ✔ |
| 4 | เทสต์ 16 สถานการณ์ของเจ้าของ + SKU พร้อมกัน · `npm test` บนฐาน `_test` | ✔ |
| 5 | Frontend: prefix ในหมวด, ข้อมูลหลักผู้ผลิต, ฟอร์มสินค้าแบบ section A–F, พิมพ์ป้ายบาร์โค้ด, Smart PO (เลือก supplier → 4 แท็บ), หน้าประวัติการซื้อ + สั่งซ้ำ, นำเข้า Excel · 3 ภาษา | ✔ |
| 6 | ตรวจหน้าจอ 4102/5182 (3 ภาษา, 2 ธีม, 375–1920) + อัปเดต QA_REPORT, BUSINESS_RULES, SYSTEM_DESIGN, CLAUDE.md | ✔ |

## 7. ความเสี่ยง
- ฟอร์มสินค้าเดิมและการนำเข้า Excel สินค้า (`/products/import`) ต้องปรับให้ไม่รับ SKU จากไฟล์สำหรับสินค้าใหม่ (ไฟล์เก่าที่มีคอลัมน์ SKU = ใช้จับคู่สินค้าที่มีอยู่เท่านั้น)
- การเปลี่ยนการคืน supplier ให้ตัดจากล็อตของ PO: ถ้าล็อตนั้นขายไปหมดแล้ว จะแจ้งว่าคืนไม่ได้ (เดิมตัดล็อตอื่นได้) — ถูกต้องกว่าทางบัญชี
