# ระบบจัดซื้อ P1–P5 — สรุปส่งมอบ (2026-11-30)

ที่มา: MASTER IMPLEMENTATION PROMPT (Purchasing & Procurement) · ผลตรวจของเดิมและแผน: [PURCHASING_AUDIT.md](PURCHASING_AUDIT.md) · กฎที่เจ้าของตัดสิน D42–D47 และข้อสมมติ C49–C56: [BUSINESS_RULES.md](BUSINESS_RULES.md) · branch `purchasing`

## 1. ทำอะไรเสร็จ

| Phase | commit | ผู้ใช้ได้อะไร | กฎ | ผลตรวจ |
|---|---|---|---|---|
| P1 | `12dd7ac` | PO เว้นราคาได้ → ป้าย "ຍັງບໍ່ມີລາຄາ", พิมพ์/ส่งเป็นใบขอราคา, ปุ่ม "ໃສ່ລາຄາ", รับของไม่ได้จนใส่ราคาครบ | D44 | QA_REPORT ข้อ 69 |
| P2 | `3ddb631` | ใบขอราคาหลาย supplier → บันทึกใบเสนอราคา (แนบไฟล์) → เทียบหลังส่วนลด+VAT ≈ บาท ป้ายถูกสุด (ไม่เลือกให้) → เลือกต่อรายการ → PO ละ supplier | D47, C49–C51 | ข้อ 70 |
| P3 | `73e1147` | แท็บ "ແນະນຳສັ່ງຊື້" (คงเหลือ + กำลังมา − สั่งจอง − อะไหล่งานซ่อม เทียบจุดแจ้งเตือน/เป้า) → PO หรือใบขอราคา · ผูกบรรทัด PO กับบิลสั่งจอง กันสั่งซ้ำ | D45, C52–C54 | ข้อ 71 |
| P4 | `4150755` | รับของ: รับเข้าคลัง / เสียหาย / ปฏิเสธ + เหตุผล (ของเสียไม่เข้าสต็อก ไม่เป็นหนี้ ยังค้างรับ) · "ປິດສ່ວນທີ່ຄ້າງ" · ไฟล์แนบใบรับ | D46, C55 | ข้อ 72 |
| P5 | `2086e1e` | แท็บ "ພາບລວມ" (Dashboard จัดซื้อ) + กลุ่มรายงาน "ຈັດຊື້": PO ค้างรับ, ใบรับสินค้า, หนี้ผู้ขาย, การจ่ายผู้ขาย, เทียบราคาผู้ขาย (+ การสั่งซื้อ, ประวัติราคาซื้อเดิม) · Excel/พิมพ์ | C56 | ข้อ 73 |

ไม่ทำตามที่เจ้าของเลือก: อนุมัติ PO (D42), ใบขอซื้อภายใน PR (D43), จองสต็อกให้บิลสั่งจอง (D45)

## 2. ข้อมูลและ API ที่เพิ่ม

| migration | เพิ่ม | ฐานทดสอบเจ้าของ | ฐานจริง |
|---|---|---|---|
| 025 | `purchase_order_items.unit_price` NULL ได้ | รันแล้ว | **ยังไม่รัน** |
| 026 | `purchase_orders.rfq_id`, `purchase_order_items.quote_item_id` + ตาราง `rfqs`, `rfq_items`, `rfq_suppliers`, `supplier_quotes`, `supplier_quote_items` | รันแล้ว | **ยังไม่รัน** |
| 027 | `products.target_stock` + ตาราง `po_item_links` | รันแล้ว | **ยังไม่รัน** |
| 028 | `purchase_order_items.closed_qty`, `purchase_orders.closed_at/closed_by/close_note`, `goods_receipts.attachment_url/attachment_name` + ตาราง `goods_receipt_issues` | รันแล้ว (สำรอง `backups/tk_autoservice_test-20261130-1758.sql`) | **ยังไม่รัน** |

ฐานทดสอบเจ้าของหลัง 028: 79 ตาราง 950 คอลัมน์ 352 แถว (ตรงโครงสร้างฐานทิ้ง) · ฐานจริง 72 ตาราง 874 คอลัมน์ 320 แถว ไม่ถูกแตะ

API ใหม่ (ทั้งหมดตรวจสิทธิ์ที่ backend):
- P1/P2: `PUT /purchase-orders/:id` (ใส่ราคา), `/rfqs` (GET/POST/PUT), `/rfqs/:id/quotes`, `/quotes/:quoteId/void`, `/selection`, `/create-po`, `/close`, `/cancel`
- P3: `GET /purchase-suggestions`, `GET /purchase-orders/draft`, `POST /purchase-orders` รับ `items[].links`
- P4: `POST /purchase-orders/:id/receive` รับ `damaged_qty / rejected_qty / issue_note`, `POST /purchase-orders/:id/close-remaining`, `POST /goods-receipts/:id/attachment`
- P5: `GET /purchase-dashboard`, `GET /reports/po-outstanding | goods-receipts | payables | supplier-payments | supplier-compare`

## 3. ผลทดสอบ (รันจริง 2026-11-30 บนฐานทิ้ง)

| ชุด | ผล |
|---|---|
| backend `api.test.js` (ฐาน `tk_autoservice_p1_test`) | **76/76** |
| Playwright E2E (backend 4102 + frontend 5182) | **18/18** — เพิ่ม `rfq.spec.js`, `reorder.spec.js`, `receive-issues.spec.js`, `purchase-reports.spec.js` |
| security probe `security.test.js` (ฐาน `tk_autoservice_sec_test`) | 10/10 กลุ่ม |
| audit probe `audit.test.js` (ฐาน `tk_autoservice_sec_test`) | 8/8 กลุ่ม |
| axe-core หน้าจัดซื้อใหม่ทั้งหมด × 2 ธีม × 1366/390 | 0 |
| build / check-help | ผ่าน / OK (30 บทความ) |

## 4. ตรวจความปลอดภัยของจัดซื้อ

ตารางสิทธิ์ (GET ทุก endpoint × 7 บทบาท บนฐานทิ้ง) · บทบาทที่ไม่มี `cost.view` ถูกตรวจว่าไม่มีช่องเงินในคำตอบ (unit_price, line_total, *_amount, *_thb, last_cost, exchange_rate ฯลฯ)

| endpoint | owner | manager | sales | warehouse | technician | accountant | auditor |
|---|---|---|---|---|---|---|---|
| PO list/detail, แนะนำ, ภาพรวม, ประวัติซื้อ, RFQ | 200 | 200 | 403 | 200 ไม่มีเงิน | 403 | 200 | 200 |
| รายงาน PO ค้างรับ / ใบรับสินค้า | 200 | 200 | 403 | 200 ไม่มีเงิน | 403 | 200 | 200 |
| รายงานการสั่งซื้อ / ประวัติราคา / หนี้ / การจ่าย / เทียบราคา | 200 | 200 | 403 | 403 | 403 | 200 | 200 |

เขียนข้อมูล: สร้าง/แก้/ยกเลิก PO, ใบขอราคา, ปิดส่วนที่ค้าง = `purchase.manage` (owner, manager) · รับของ = `purchase.receive` · จ่าย/รับเงินคืน = `purchase.pay` · บันทึก/เลือกใบเสนอราคา = `purchase.manage` + `cost.view`

จุดที่ตรวจในโค้ด:
- เอกสารที่กระทบสต็อก/เงิน (รับของ, ปิดส่วนที่ค้าง, จ่าย, คืน) อยู่ใน transaction + ล็อกแถว PO + audit log
- จำนวน/เงินตรวจที่ server (จำนวนเต็ม, ไม่เกินค้างรับ, ไม่เกินเพดานจ่าย C48/C55, กันจ่ายซ้ำด้วย `client_ref`)
- ไฟล์แนบตรวจ magic bytes (PDF/รูป) — ไฟล์ปลอมได้ 400 · ลบไฟล์เก่าจาก path ใน DB เท่านั้น
- SQL รายงานใช้ replacements ทุกค่าที่มาจากผู้ใช้ · วันที่/รหัสตรวจรูปแบบก่อน · ค้นหาตัดที่ 100 ตัว
- ข้อความ (เหตุผล, หมายเหตุ) ตัดที่ 255 ตัว · หน้าจอแสดงผ่าน Vue (escape)

ไม่พบช่องโหว่ใหม่ · ข้อสังเกต (ของเดิม ไม่ได้แก้): ไฟล์ใน `/uploads` เปิดได้ถ้ารู้ URL (ชื่อไฟล์สุ่ม, ใช้ใน LAN) — เหมือนรูปสินค้าและไฟล์ใบเสนอราคา

## 5. สิ่งที่เจ้าของต้องทำ / ยังไม่เสร็จ

1. ฐานจริงยังไม่มี migration 025–028 → ก่อนใช้จัดซื้อชุดใหม่ที่ร้าน: `cd backend && npm run db:backup` แล้ว `npm run db:migrate` (หรือได้เองตอนติดตั้งชุดใหม่ผ่าน `update.cmd`)
2. backend ทดสอบของเจ้าของ (4101) ต้องเปิดใหม่จึงจะเห็นฟีเจอร์ P4/P5
3. ข้อสมมติ C49–C56 รอเจ้าของยืนยัน (ค่าตั้งต้นทำตามคำแนะนำ)

ยังไม่ได้ตรวจ: อุปกรณ์จริงไม่เกี่ยว · PDF ของรายงานใช้การพิมพ์ของเบราว์เซอร์ · แนบไฟล์ผ่านหน้าต่างเลือกไฟล์จริงของ OS (E2E ไม่ได้กด) · รายงาน P5 กับ PO สกุล LAK/USD ตรวจด้วยสูตร ไม่มีเทสต์แยกสกุล · เทียบราคาผู้ขายใช้ใบรับจริงเท่านั้น (ไม่รวมใบเสนอราคาที่ไม่ได้ซื้อ) · ลิงก์บิลสั่งจองผ่านเส้นทาง RFQ → PO ยังไม่ผูก (ผูกเฉพาะ PO จากหน้าแนะนำ)
