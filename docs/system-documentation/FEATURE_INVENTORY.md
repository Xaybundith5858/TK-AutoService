# 9. รายการฟีเจอร์และความครอบคลุมของเอกสาร

ตรวจจากโค้ดจริงบน branch `repair-qc` @ `b65c0f6` (2026-11-27): `frontend/src/router.js` (28 หน้าจอ), `backend/src/routes/index.js` (184 API), `config/permissions.js` (7 บทบาท), migration 001–023 (72 ตาราง)
ความหมายสถานะ: **IMPLEMENTED** = มีในโค้ด ทดสอบอัตโนมัติ/ผ่านหน้าจอแล้ว · **PARTIAL** = มีแต่ยังขาดบางส่วน · **NOT IMPLEMENTED** = ยังไม่มี (เอกสารไม่อธิบายว่ามี) · **REQUIRES VERIFICATION** = มีโค้ดแต่ต้องทดสอบกับของจริงที่ร้าน

## 1. ฟีเจอร์

| โมดูล | ฟีเจอร์ | สถานะ | หลักฐาน / หมายเหตุ |
|---|---|---|---|
| เริ่มต้น | เข้าสู่ระบบ 3 ภาษา, ธีมมืด/สว่าง, ค้นหารวม Ctrl+K | IMPLEMENTED | `LoginView`, `AppLayout`, `GlobalSearch` |
| เริ่มต้น | Dashboard ช่วงวันที่ เทียบช่วงก่อน รับเงินตามวิธี/สกุล | IMPLEMENTED | `GET /dashboard/summary` |
| ขาย | POS: ยิงบาร์โค้ด ค้นหลายคำ+สเปก ค้นตามรถ/ตำแหน่ง แถบหมวด ร่างตะกร้า | IMPLEMENTED | `PosView`, `utils/scanner.js` |
| ขาย | รับเงินเงินสด/โอน-QR, THB/LAK/USD, ทอนหลายสกุล, แบ่งจ่าย, client_ref | IMPLEMENTED | `salesService.createOrder/pay` |
| ขาย | สั่งจองมัดจำ, ของพร้อมรอรับ, บันทึกโทร, ริบ/คืนมัดจำ | IMPLEMENTED | D16–D19 |
| ขาย | หน้าบิล: รับเงินภายหลัง ส่งของ คืนสินค้า ยกเลิก (เหตุผล) พิมพ์ | IMPLEMENTED | `OrderDetailView` |
| ขาย | ใบเสนอราคา → แปลงเป็นบิล | IMPLEMENTED | `/quotations` |
| ขาย | ลูกค้า + รถ + ประวัติติดตั้ง/ซื้อ กรองตามรถ | IMPLEMENTED | `/customers/:id` |
| ขาย | ขายติดหนี้/ผ่อน + วงเงิน + อายุลูกหนี้ | PARTIAL | มีโค้ด แต่ปิดเป็นค่าเริ่มต้น (D16) — ร้านไม่ใช้ เอกสารพนักงานไม่สอน |
| ติดตั้ง | ใบงาน มอบช่าง เริ่ม/เสร็จ รูป ตัดสต็อกตอนเสร็จ ประกัน งานเกินกำหนด | IMPLEMENTED | `JobsView`, `jobService` |
| ซ่อม | รับรถ กระดาน หน้างาน | IMPLEMENTED | R-1 |
| ซ่อม | ใบประเมิน อนุมัติลูกค้า (หน้าร้าน/WhatsApp+ไฟล์/วงเงิน) มัดจำตามกฎ อนุญาตโดยผู้จัดการ | IMPLEMENTED | R-2 |
| ซ่อม | เบิก/คืนอะไหล่ ปิดบิล ส่งรถ ประกันวัน+กม. เคลม | IMPLEMENTED | R-3 |
| ซ่อม | ค่าคอมช่าง รายงานส่วนงาน/งานซ่อม | IMPLEMENTED | R-4 |
| ซ่อม | ใบตรวจ 30 ข้อ วินิจฉัย QC แก้แล้วส่ง QC ส่งรถคืนไม่ซ่อม | IMPLEMENTED | R-5, workflow A/B/C/F |
| ซ่อม | ส่งผลให้ลูกค้าทาง WhatsApp อัตโนมัติ | NOT IMPLEMENTED | มีเฉพาะพิมพ์/คัดลอกส่งเอง |
| สินค้า | สินค้าหลัก+รุ่นย่อย SKU part number บาร์โค้ด+ฉลาก 50×30 รถที่ใส่ได้ ประกันสินค้า ชุดสินค้า | IMPLEMENTED | migration 006, 011 |
| สินค้า | นำเข้าสินค้า/ยอดยกมาจาก Excel, นำเข้าไฟล์ supplier | IMPLEMENTED | |
| คลัง | ล็อต FIFO, DOT, ปรับ/เสียหาย/นับ, โอนคลัง, ประวัติเคลื่อนไหว | IMPLEMENTED | `stockService` |
| ซื้อ | PO หลายสกุล ส่วนลด/VAT ต่อบรรทัด หน่วยซื้อ ค่าใช้จ่าย supplier สั่งซ้ำ | IMPLEMENTED | D22–D34 |
| ซื้อ | รับของบางส่วน ค่านำเข้ากระจายต้นทุน จ่าย/คืน/รับเงินคืน supplier | IMPLEMENTED | C47, C48 |
| การเงิน | บัญชีเงินแยกสกุล ยอดยกมา โอน/ฝาก/ถอน/แลก กำไรขาดทุนอัตราแลกเปลี่ยน ห้ามติดลบ | IMPLEMENTED | F1–F9 |
| การเงิน | รายรับ-รายจ่ายอื่น เจ้าหนี้ เงินมัดจำที่ถือ | IMPLEMENTED | `FinanceView` |
| การเงิน | ปิดยอดประจำวัน + นับเงินจริง | IMPLEMENTED | C21 |
| รายงาน | 19 แท็บ กราฟ Excel 3 สกุล | IMPLEMENTED | `ReportsView` |
| รายงาน | ชุดข้อมูลบัญชี Excel 12 แผ่น ตรวจยอด R1–R9 | IMPLEMENTED | `/accountant-pack` |
| รายงาน | VAT ซื้อ / ล็อกงวดบัญชี | NOT IMPLEMENTED | รอเจ้าของ (MULTI_CURRENCY_CHECKLIST ข้อ 10) |
| ระบบ | ข้อมูลหลัก 11 แท็บ, ตั้งค่า 5 แท็บ, ผู้ใช้ 7 บทบาท, audit log | IMPLEMENTED | |
| ระบบ | ศูนย์ช่วยเหลือ 28 บทความ 3 ภาษา ปุ่ม (?)/F1 ทุกหน้า PDF | IMPLEMENTED | `/help` (แทน `/manual` เดิม) |
| อุปกรณ์ | ใบเสร็จ 80mm นับพิมพ์/สำเนา, จอลูกค้า, ค่าตั้งอุปกรณ์ | PARTIAL | ยังไม่ทดสอบกับเครื่องพิมพ์/จอจริง · จอลูกค้าต้องเบราว์เซอร์เดียวกัน |
| อุปกรณ์ | ลิ้นชักเงิน (H5), หน้าทดสอบอุปกรณ์ (H6) | NOT IMPLEMENTED | รอ PD-1…PD-5 |
| ติดตั้งร้าน | ชุดติดตั้ง สำรองทุกวัน+USB คืนข้อมูล อัปเดต | REQUIRES VERIFICATION | ซ้อมบนเครื่องพัฒนาแล้ว ยังไม่ได้ติดตั้งเครื่องร้าน |
| ติดตั้งร้าน | ใช้จากนอกร้าน / HTTPS | NOT IMPLEMENTED | PD-D2 = ยังไม่เปิด |
| ช่องทางขาย | Facebook / TikTok | NOT IMPLEMENTED | เจ้าของเลื่อนไปก่อน |

## 2. ความครอบคลุมของเอกสาร (coverage checklist)

ทุกหน้าจอที่มีแถบเมนูมีปุ่ม (?) ที่แถบบน (กด F1 ได้) — เปิดบทความตามตารางนี้ (`ROUTE_ARTICLES` ใน `frontend/src/help/index.js`)

| หน้าจอ | บทความ (?) | คู่มือ PDF | ภาพหน้าจอจริง |
|---|---|---|---|
| `/` Dashboard | dashboard | 01 | dashboard, topbar |
| `/login` | getting-started (ไม่มีแถบเมนู) | 01 | login |
| `/sell` | pos-sell, pos-payment | 02 | pos, pos-cart |
| `/sell/order` | preorder | 03 | sell-order, order-preorder |
| `/orders`, `/orders/:id` | orders, order-detail | 03 | orders, order-detail |
| `/quotations`, `/quotations/new` | quotations | 04 | quotations, quotation-new |
| `/customers`, `/customers/:id` | customers | 05 | customers, customer-detail |
| `/products` | products | 06 | products, product-form |
| `/stock` | stock | 07 | stock, stock-movements |
| `/purchases`, `/purchases/:id` | purchasing, purchase-detail | 08 | purchases, purchase-detail, purchase-received |
| `/jobs`, `/jobs/new`, `/jobs/:id` | install-jobs | 09 | jobs, job-detail |
| `/repairs/new` | repair-intake | 10 | repair-intake |
| `/repairs` | repairs-board | 10 | repairs-board |
| `/repairs/:id` | repair-estimate (+ repair-checks, repair-close ในบทความที่เกี่ยวข้อง) | 10 | repair-inspecting, repair-estimate, repair-diagnosis, repair-repairing, repair-technician, repair-delivered |
| `/finance` | finance | 11 | finance, finance-tab1 |
| `/reports?tab=dailyClose` | daily-close | 11 | report-dailyClose |
| `/reports` | reports | 12 | report-sales, report-profit |
| `/accountant-pack` | accountant-pack | 12 | accountant-pack |
| `/master` | master-data | 13 | master |
| `/settings` (rates/shop/repair) | settings | 13 | settings-rates, settings-shop, settings-repair |
| `/settings?tab=users\|audit` | users-roles | 13 | settings-users, settings-audit |
| `/receipt/:id`, `/customer-display` | hardware (หน้าเต็มจอ ไม่มีปุ่ม (?)) | 14 | receipt, customer-display |
| สำรอง/คืนข้อมูล (ไม่มีหน้าจอ) | backup | 15 | — |
| `/help`, `/help/:id` | ศูนย์ช่วยเหลือเอง | — | help-center, help-drawer, mobile-help |

ผลตรวจอัตโนมัติ `node tools/docs/check-help.mjs`: 28 บทความ, ทุก `[[คีย์]]` มีใน `dict.js`, ทุกบทความอยู่ในโมดูล, ทุกบทความที่อ้างถึงมีอยู่, ภาพหน้าจอที่อ้างถึง 42 ภาพมีไฟล์ครบ — ผล QA ทั้งหมดใน [docs/DOCS_QA_REPORT.md](../DOCS_QA_REPORT.md)
