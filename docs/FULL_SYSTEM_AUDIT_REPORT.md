# TK Auto Service — Full System Audit Report

วันที่: 2026-11-27 · branch `repair-qc` · ผู้ตรวจ: Claude (session audit) · สถานะ: **รอบ 1 แก้ CRITICAL/HIGH 3 จุด · รอบ 2 (เจ้าของอนุมัติ 2026-11-27) แก้ MED-1, MED-2, LOW-1…7 · รอบ 3 แก้ MED-3 (ต้องใส่เหตุผล) · รอบ 4 แก้ MED-4 (รับเงินคืนเข้าบัญชี) · ครบทุกข้อ**

---

## 1. สรุปผู้บริหาร

| ระดับ | พบ | แก้แล้วรอบนี้ | รออนุมัติ |
|---|---|---|---|
| CRITICAL | 2 | 2 | 0 |
| HIGH | 1 | 1 | 0 |
| MEDIUM | 4 | 4 (รอบ 2–4) | 0 |
| LOW | 7 | 7 (รอบ 2) | 0 |
| INFO / ตามออกแบบ | 4 | — | — |

- **CRITICAL-1** รับของจาก PO สกุลกีบ คิดต้นทุนล็อตด้วยเรต 1 แทน 600 → ต้นทุนสูง **600 เท่า** (ทุน 600,000 กีบ บันทึกเป็น ฿600,000 แทน ฿1,000) กำไรทุกบิลที่ขายล็อตนั้นติดลบ
- **CRITICAL-2** บิลของงานซ่อมกด "ສົ່ງສິນຄ້າ" ที่หน้าบิลขายได้ → อะไหล่ที่ช่างเบิกไปแล้วถูกตัด stock **ซ้ำอีกรอบ** (stock 17 → 15 ทั้งที่ของออกจริง 2 ชิ้นไปแล้ว)
- **HIGH-1** บิลของงานซ่อมกด "ຍົກເລີກບິນ" ที่หน้าบิลขายได้ → อะไหล่ที่เบิกไม่กลับเข้าคลัง และใบงานค้างสถานะ `cancelled/repairing`
- ข้อมูลในฐานจริงและฐานทดสอบของเจ้าของ **ยังไม่โดน** 3 จุดนี้ (ตรวจด้วย SQL อ่านอย่างเดียว: ไม่มี PO กีบ, ไม่มีบิลงานซ่อมที่ถูกส่งมอบ/ยกเลิกผ่านหน้าบิลขาย, ledger stock = ยอดล็อตทุกสินค้า, ไม่มีบัญชีเงินติดลบ)
- ระบบเงิน/สต็อกหลัก (FIFO, ledger เงิน, client_ref, VAT หลังหักส่วนลด, สิทธิ์ API, transaction rollback) ผ่านการยิงทดสอบทั้งหมด

## 2. ขอบเขตและวิธีตรวจ

- อ่านโค้ด backend ทั้งชั้น routes / middleware / services ที่เกี่ยวกับเงินและ stock (sales, common, stock, purchase, account, finance, repairClose) และหน้าบิลขาย
- ยิง API จริงผ่าน supertest บน **ฐานทิ้ง** `tk_autoservice_audit_test` (ไฟล์ `backend/tests/audit.test.js` 108 เคส) แล้วตรวจสถานะในฐานด้วย SQL ไม่ดูแค่ HTTP 200
- รันชุดเทสต์เดิมบนฐานทิ้ง `tk_autoservice_ci_test` · ทั้งสองฐานลบทิ้งแล้วหลังรัน
- ตรวจฐานจริงและฐานทดสอบของเจ้าของด้วย SQL `READ ONLY` เท่านั้น
- ตรวจหน้าจอบนชุดตรวจ 4102/5182 (ดูอย่างเดียว ไม่กดบันทึก)
- ใช้ผลตรวจเดิมแทนการตรวจซ้ำ: `QA_REPORT.md`, `MULTI_CURRENCY_CHECKLIST.md`, `POS_DASHBOARD_AUDIT.md`, `FORM_FLOW_AUDIT.md`, `HARDWARE_AUDIT.md`, `ACCOUNTANT_PACK.md` (ชุดข้อมูลบัญชี ตรวจยอดกับรายงานกำไร R1–R9 มีเทสต์อยู่แล้ว)

## 3. ข้อมูลจริงถูกแตะหรือไม่

| ฐาน | ก่อน | หลัง | เปลี่ยน |
|---|---|---|---|
| `tk_autoservice` (จริง) | 72 ตาราง 317 แถว | 317 แถว | ไม่เปลี่ยน |
| `tk_autoservice_test` (เจ้าของกำลังลองใช้) | 72 ตาราง 1,644 แถว | 1,644 แถว | ไม่เปลี่ยน |

ไม่มี migration · ไม่แก้ schema · การเข้าสู่ระบบบนชุดตรวจ 4102 ไม่เขียนฐาน

## 4. รายการโมดูลและโฟลว์

- API 163 เส้น + CRUD ข้อมูลหลัก 12 ชุด (×4) · หน้าจอ 26 view · บทบาท 8 (owner, manager, sales, warehouse, technician, accountant, auditor + technician2 ในชุดทดสอบ)
- โฟลว์ที่กระทบเงิน/stock: ขาย POS (สร้างบิล+รับเงิน+ส่งของ) · สั่งจอง/มัดจำ/ริบมัดจำ · ใบเสนอราคา → บิล · คืนสินค้า+คืนเงิน · PO → รับของ (ค่าขนส่ง, ค่าใช้จ่าย supplier, ค่านำเข้า) → จ่าย supplier → คืน supplier · ปรับ/นับ/โอน stock · บัญชีเงินสด/ธนาคาร โอน/แลก · รายรับ-รายจ่าย · ปิดยอดประจำวัน+นับเงิน · งานติดตั้ง · งานซ่อม R-1…R-5 (ใบรับรถ, ใบประเมิน, มัดจำ, เบิก/คืนอะไหล่, QC, ปิดบิล, ส่งรถ, ประกัน, คอมช่าง)
- รายงาน 21 เส้น + ชุดข้อมูลบัญชี + Dashboard

## 5. ตารางข้อบกพร่องทั้งหมด

| ID | ระดับ | เรื่อง | สถานะ |
|---|---|---|---|
| CRIT-1 | CRITICAL | PO กีบ รับของด้วยเรต 1 → ต้นทุนล็อต ×600 | **แก้แล้ว** |
| CRIT-2 | CRITICAL | ส่งมอบบิลงานซ่อมผ่านหน้าบิลขาย → stock ตัดซ้ำ | **แก้แล้ว** |
| HIGH-1 | HIGH | ยกเลิกบิลงานซ่อมผ่านหน้าบิลขาย → อะไหล่ที่เบิกหาย, ใบงานค้าง | **แก้แล้ว** (รวมกันคืนสินค้าก่อนส่งรถ) |
| MED-1 | MEDIUM | แก้ยอดยกมาของบัญชีให้ต่ำกว่าเงินที่ใช้ไปแล้ว → ยอดติดลบ (ข้ามกฎ F9) | **แก้แล้ว (รอบ 2)** |
| MED-2 | MEDIUM | บิลสั่งจองที่ไม่รับเงิน ส่งซ้ำด้วย client_ref เดิม → ได้ 2 บิล | **แก้แล้ว (รอบ 2)** |
| MED-3 | MEDIUM | ยกเลิกรับเงินของบิลที่ส่งของแล้ว → กลายเป็นลูกหนี้ แม้ปิดขายติดหนี้ (ไม่ต้องใส่เหตุผล) | **แก้แล้ว (รอบ 3)** ต้องใส่เหตุผล |
| MED-4 | MEDIUM | คืนของให้ supplier หลังจ่ายเงินครบ → จ่ายเกินยอดรับ ไม่มีที่บันทึกเงินคืน/เครดิตจาก supplier | **แก้แล้ว (รอบ 4)** รับเงินคืนเข้าบัญชี |
| LOW-1 | LOW | ตัวเลขฐาน 16 เช่น `"0x10"` ผ่านการตรวจ (ได้ 16) ทั้งจำนวนและยอดเงิน | **แก้แล้ว (รอบ 2)** |
| LOW-2 | LOW | `description` ที่ไม่ใช่ข้อความ → 500 แทน 400 | **แก้แล้ว (รอบ 2)** |
| LOW-3 | LOW | ปรับ stock จำนวนเกิน 2,147,483,647 → 500 (INT ล้น) แทน 400 | **แก้แล้ว (รอบ 2)** |
| LOW-4 | LOW | คืนสินค้าทีละชิ้นจากบรรทัดที่หารไม่ลงตัว อาจค้างเศษ 1 สตางค์ | **แก้แล้ว (รอบ 2)** |
| LOW-5 | LOW | เปลี่ยนรหัสผ่านแล้ว token เดิมยังใช้ได้ถึงหมดอายุ (12 ชม.) | **แก้แล้ว (รอบ 2)** |
| LOW-6 | LOW | จำกัดความถี่เฉพาะ login (20 ครั้ง/15 นาที) ไม่มี limiter รวม | **แก้แล้ว (รอบ 2)** limiter รวม 1,200 คำขอ/นาที/IP |
| LOW-7 | LOW | ย้อนวันที่ใบปรับ/โอน stock ได้โดยบทบาทคลัง (`allowBackdate`) | **แก้แล้ว (รอบ 2)** ย้อนวันต้องมี finance.manage |
| INFO-1 | INFO | ช่างคนอื่นเปิดดูใบงานซ่อมที่อยู่ช่วง QC ได้ | ตามออกแบบ RQ-19 (ราคาถูกซ่อน) |
| INFO-2 | INFO | ฝ่ายขายใส่ราคาสูงกว่าราคาตั้งได้ | ตามออกแบบ (ต่ำกว่า/ส่วนลดต้องมีสิทธิ์) |
| INFO-3 | INFO | รับเงินเกินเศษต่ำกว่าขั้นทอน ร้านเก็บเป็นเศษ (rounding) | ตามกฎ D15/E5 |
| INFO-4 | INFO | บัญชีเงินที่ยังไม่ใส่ยอดยกมา ขาย/ทอนไม่ได้ (F9) | ตามกฎ — ต้องตั้งก่อนเปิดร้าน |

## 6. รายละเอียด CRITICAL / HIGH (แก้แล้ว)

### CRIT-1 PO สกุลกีบ: ต้นทุนล็อตสูง 600 เท่า
- ไฟล์: `backend/src/services/purchaseService.js` · `receive()` · `POST /purchase-orders/:id/receive`
- อาการ: PO 600,000 กีบ (เรต 600) รับของแล้ว `goods_thb` = 60,000,000 สตางค์ (฿600,000) ที่ถูกคือ 100,000 (฿1,000) · `products.cost_price` และต้นทุน FIFO เพี้ยนตาม → รายงานกำไร/มูลค่าคลัง/ชุดข้อมูลบัญชีผิดทั้งหมด
- สาเหตุ: บรรทัด `po.currency === 'LAK' ? '1' : …` ค้างจากยุคที่กีบเป็นสกุลฐาน หลังเปลี่ยนเป็น THB (กฎ E4: LAK = กีบต่อ 1 บาท) ไม่ได้แก้ · หน้าจอส่งเรต 600 มาแต่ backend ทิ้ง
- แก้: THB = 1, สกุลอื่นใช้เรตที่กรอกตอนรับ หรือเรตของ PO
- ทดสอบ: เทสต์ `audit 2026-11-27…` ใน `api.test.js` (2 × 600,000 กีบ → ทุน ฿1,000/ชิ้น · กรอกเรต 650 ตอนรับ 650,000 กีบ → ฿1,000) · probe B-LAK-02 ก่อนแก้ FAIL หลังแก้ PASS
- ข้อมูลเดิม: ฐานจริงมี PO บาท 1 ใบ ฐานทดสอบ THB 7 / USD 3 — ไม่มี PO กีบ ไม่ต้องซ่อมข้อมูล

### CRIT-2 ส่งมอบบิลงานซ่อมผ่านหน้าบิลขาย: stock ถูกตัดซ้ำ
- ไฟล์: `backend/src/services/salesService.js` · `deliver()` · `POST /sales-orders/:id/deliver` · หน้าจอ `frontend/src/views/OrderDetailView.vue`
- อาการ: ช่างเบิกอะไหล่ 2 ชิ้น (stock เหลือ 17) แล้วฝ่ายขายเปิดบิล SO ของงานซ่อม (สถานะ open) กด "ສົ່ງສິນຄ້າ" → ตัด FIFO อีก 2 (17 → 15) · รายได้/ต้นทุนเข้าก่อนปิดบิล, ใบงานยังไม่ปิด
- สาเหตุ: บิลงานซ่อมเป็น `sales_orders` ธรรมดา ทาง API ขายไม่รู้ว่าเป็นบิลงานซ่อม ส่วนการปิดบิลที่ถูกต้อง (`repairCloseService.close`) คืนของที่เบิกเข้าล็อตเดิมก่อนแล้วจึงส่งมอบ
- แก้: `assertNotRepairBill()` — บิลที่ผูกกับใบงานซ่อม ส่งมอบ/ยกเลิกผ่าน `/sales-orders` ไม่ได้ ตอบ 409 `REPAIR_BILL` · หน้าบิลซ่อนปุ่ม ส่งสินค้า/ยกเลิก (และคืนสินค้าจนกว่าจะส่งรถ) · `getOrder` ส่ง `job_type`, `repair_status` ของใบงาน
- ทดสอบ: เทสต์ใหม่ยืนยัน 409 + stock เท่าเดิม, ปิดบิลที่หน้างานไม่ตัด stock เพิ่ม · หน้าจอ: บิล SO-2026-00018 (งาน RP-2026-00018) เหลือปุ่ม พิมพ์ / ใบงาน / รับชำระ

### HIGH-1 ยกเลิกบิลงานซ่อมผ่านหน้าบิลขาย: อะไหล่หาย
- ไฟล์: `salesService.js` · `cancelOrder()` · `POST /sales-orders/:id/cancel`
- อาการ: งานที่เบิกอะไหล่ 1 ชิ้นแล้ว ยกเลิกบิลที่หน้าบิลขาย → stock ไม่คืน (14 → 14), ใบงาน `status=cancelled` แต่ `repair_status=repairing`
- สาเหตุ: เส้นทางที่ถูกคือ `POST /jobs/:id/cancel` (คืนอะไหล่ทุกชิ้นด้วย `returnAllParts` แล้วจึงยกเลิกบิล) แต่ API ขายยกเลิกเองได้
- แก้: ยกเลิกจาก API ขายไม่ได้ถ้าเป็นบิลงานซ่อม (เรียกจาก jobService ที่ส่ง transaction มายังได้ตามเดิม) · คืนสินค้าผ่านบิลขายได้เมื่อส่งรถแล้วเท่านั้น
- ทดสอบ: 409 `REPAIR_BILL` · ยกเลิกที่หน้างานยังคืนอะไหล่ (+1) · คืนสินค้าหลังส่งรถได้ (+1)

## 7. รายละเอียด MEDIUM / LOW (ข้อเสนอเดิมรอบ 1 — ผลแก้รอบ 2 อยู่หัวข้อ 7.1)

| ID | ไฟล์ / API | สาเหตุ | ทางแก้ที่เสนอ | เทสต์ที่จะเพิ่ม |
|---|---|---|---|---|
| MED-1 | `accountService.update` · `PUT /finance/accounts/:id` | แก้ `opening_balance`/`opening_date` ไม่ตรวจยอดหลังแก้ (probe: ยกมา 100 ใช้ไป 80 แก้เป็น 0 → ยอด −80) | หลังแก้ เรียก `assertFunds` → ติดลบ = 409 `INSUFFICIENT_FUNDS` พร้อมบอกขาดเท่าไร | C-F9-02 |
| MED-2 | `salesService.createOrder` · `POST /sales-orders` | `client_ref` เก็บในตาราง payments เท่านั้น บิลที่ไม่มีเงินจึงกันซ้ำไม่ได้ (probe ได้บิล 13 และ 14) | เพิ่มคอลัมน์ `client_ref` UNIQUE ใน `sales_orders` (migration ต้องสำรองก่อน) หรือให้หน้าจอส่งเฉพาะตอนมีเงิน + กันปุ่มกดซ้ำ | P-DUP-03 |
| MED-3 | `salesService.voidPayment` · `POST /payments/:id/void` | ยกเลิกเงินของบิลที่ส่งของแล้วได้เสมอ → ยอดค้าง แม้ปิดขายติดหนี้ (D16) | เจ้าของเลือก: (ก) ต้องใส่เหตุผล (ข) ห้ามเมื่อปิดขายติดหนี้ ให้ใช้คืนสินค้าแทน (ค) คงเดิม | เจ้าของเลือก (ก) → แก้รอบ 3 |
| MED-4 | `purchaseService.returnToSupplier` | ลด `received_amount` แต่ไม่มีเงินคืนจาก supplier | เจ้าของเลือก: บันทึก "เงินคืนจาก supplier" เข้าบัญชี หรือยอดเครดิตใช้กับ PO ถัดไป | เจ้าของเลือกรับเงินคืนเข้าบัญชี → แก้รอบ 4 |
| LOW-1 | `utils/money.js` `int()` / `amount()` | `Number("0x10")`, `new Decimal("0x10")` รับเลขฐาน 16 | ตรวจด้วย regex `^-?\d+(\.\d+)?$` ก่อนแปลง | V-QTY-10, V-PAY-07 |
| LOW-2 | `salesService.buildItems` | `(it.description \|\| …).slice` กับตัวเลข | `String()` + จำกัดความยาว | V-DESC-01 |
| LOW-3 | `stockService.createAdjustment` | ไม่มีเพดานจำนวน | จำกัด 1–1,000,000 | V-ADJ-05 |
| LOW-4 | `salesService.returnItems` | `mulDiv(net, qty, item.qty)` ต่อครั้ง ไม่สะสม | คิดแบบสะสมเหมือน `lineValue` ของ PO (ครั้งที่คืนครบได้เศษที่เหลือ) | คืน 1+1+1 ของบรรทัด ฿1,000 = ฿1,000 พอดี |
| LOW-5 | `middleware.auth` | JWT ไม่มีเวอร์ชันรหัสผ่าน | เก็บ `password_changed_at` เทียบกับ `iat` | login เก่าหลังเปลี่ยนรหัส = 401 |
| LOW-7 | `stockService` `allowBackdate: true` | ตั้งใจให้คลังย้อนวันได้ | เจ้าของยืนยันว่าคงไว้หรือให้เฉพาะ finance.manage | — |

### 7.1 รอบ 2 — แก้ตามที่เจ้าของอนุมัติ

| ID | แก้ที่ | สิ่งที่เปลี่ยน | ทดสอบ |
|---|---|---|---|
| MED-1 | `accountService.update` | แก้ยอดยกมา/วันเริ่มแล้วตรวจ F9 ทันที ติดลบ = 409 `INSUFFICIENT_FUNDS` บอกยอดที่ขาด ข้อมูลไม่เปลี่ยน | ยกมา 100 USD ใช้ 80 → แก้เป็น 0 ได้ 409 ขาด 80.00 ยอดยังเป็น 100 · แก้เป็น 80 ได้ |
| MED-2 | migration `022_order_client_ref`, `salesService.createOrder`, `SaleFormView.vue` | `sales_orders.client_ref` UNIQUE · สร้างบิลด้วย ref เดิม = คืนบิลเดิม (ตามลำดับและพร้อมกัน) · หน้าสร้างบิลส่ง ref ทุกครั้ง (เดิมส่งเฉพาะตอนมีมัดจำ) | ส่งซ้ำ 2 แบบ ได้บิลเดียว |
| LOW-1 | `utils/money.js` | ข้อความตัวเลขต้องเป็นฐานสิบ: `"0x10"`, `"1e3"`, `"Infinity"`, `"12.0"` (จำนวน) = 400 · `" 2 "` ยังรับ | จำนวน, ยอดรับเงิน, เรต |
| LOW-2 | `salesService.buildItems` | `description` ไม่ใช่ข้อความ = 400 `INVALID_VALUE` | 123 → 400 |
| LOW-3 | `stockService` | เพดาน 1,000,000 ต่อบรรทัด (ปรับ/ชำรุด/นับ/โอน) = 400 แทน 500 | 3,000,000,000 → 400 ทั้ง 3 แบบ |
| LOW-4 | `salesService.returnItems` | ยอดคืนคิดสะสม | บรรทัด 1,000.00 × 3 คืน 1+1+1 = 333.33 + 333.34 + 333.33 = 1,000.00 พอดี |
| LOW-5 | `middleware.auth`, `masterService`, `utils/passwordVersion.js`, `AppLayout.vue` | token มีลายเซ็นของรหัสผ่าน (`pv`) เปลี่ยนรหัส/เจ้าของตั้งรหัสใหม่ → token เก่า 401 · คนที่เปลี่ยนรหัสเองได้ token ใหม่กลับไปเลย | token เครื่องอื่น 401 · token ใหม่ 200 · เจ้าของตั้งรหัสใหม่ → 401 |
| LOW-6 | `routes/index.js` | limiter รวม 1,200 คำขอ/นาที/IP (ฐานทดสอบ 100,000) ตอบ 429 `TOO_MANY_REQUESTS` | มี header RateLimit |
| LOW-7 | `stockService` | ใบปรับ/โอน stock ย้อนวันต้องมี `finance.manage` (เจ้าของ/ผู้จัดการ/บัญชี) · คลัง 403 `BACKDATE_DENIED` · ใบรับของ/คืน supplier ยังย้อนได้ตามเดิม | คลัง 403 ทั้ง 2 แบบ · ผู้จัดการทำได้ |

ผลข้างเคียงที่ต้องรู้: หลังเปิด backend ใหม่ **ทุกคนต้องเข้าสู่ระบบใหม่ 1 ครั้ง** (token เดิมไม่มี `pv`)

Migration 022 (เพิ่มคอลัมน์ว่าง + unique index ไม่แตะข้อมูลเดิม):
- ฐานทดสอบ: สำรอง `backups/tk_autoservice_test-20261127-1440.sql` → รันแล้ว 1,655 → 1,656 แถว (= schema_migrations +1)
- ฐานจริง: สำรอง `backups/tk_autoservice-20261127-1440.sql` → รันแล้ว 317 → 318 แถว (= schema_migrations +1)
- ทั้ง 2 ฐาน 870 → 871 คอลัมน์ ตรงกัน

### 7.2 รอบ 3 — MED-3 (เจ้าของเลือก "ต้องใส่เหตุผล", กฎ C46)

| แก้ที่ | สิ่งที่เปลี่ยน | ทดสอบ |
|---|---|---|
| `salesService.voidPayment`, `operationController` | ยกเลิกรายการรับเงินของบิลที่ส่งของแล้ว (สถานะ partial/delivered) ต้องมีเหตุผล ไม่มีหรือมีแต่ช่องว่าง = 400 `REASON_REQUIRED` ข้อมูลไม่เปลี่ยน · เหตุผล (≤255 ตัว) เก็บใน audit log และขึ้นในรายงานรายการยกเลิก · มัดจำของบิลที่ยังไม่ส่งของไม่บังคับ (เหมือนเดิม) | ไม่มีเหตุผล → 400 · `"   "` → 400 · ยอดรับยังเป็น 500.00 · ใส่เหตุผล → ยกเลิกได้ ยอดค้าง 500.00 · รายงานยกเลิกแสดงเหตุผล · มัดจำบิลเปิดยกเลิกได้โดยไม่ใส่ |
| `OrderDetailView.vue`, `i18n/dict.js` | ปุ่มยกเลิกรับเงินเปิดหน้าต่างยืนยัน มีช่องเหตุผล (บังคับเมื่อบิลส่งของแล้ว ปุ่มกดไม่ได้จนกว่าจะใส่) + คำเตือน "ยกเลิกแล้วยอด ฿… จะกลับเป็นค้างจ่าย" 3 ภาษา | เปิดดูบนหน้าจอชุดตรวจ 5182 (ไม่กดบันทึก) ปุ่มปิดอยู่เมื่อช่องว่าง |

### 7.3 รอบ 4 — MED-4 (เจ้าของเลือก "รับเงินคืนเข้าบัญชี", กฎ C47)

| แก้ที่ | สิ่งที่เปลี่ยน | ทดสอบ |
|---|---|---|
| migration `023_supplier_refund`, `models` | `supplier_payments.type` = payment / refund (ค่าเริ่มต้น payment) · `cash_transactions.source` เพิ่ม `supplier_refund` | รันซ้ำได้ · ข้อมูลเดิมเป็น payment ทั้งหมด |
| `purchaseService.refund`, `POST /purchase-orders/:id/refund` (สิทธิ์ `purchase.pay`) | รับเงินคืน = เลขเอกสาร `SF-…` สกุลเดียวกับ PO เงินเข้าบัญชีที่เลือก (ไม่เลือก = บัญชีหลัก) · รับได้ไม่เกิน "จ่ายแล้ว − มูลค่าที่รับ" · ยอดจ่ายของ PO ลดลง เจ้าหนี้กลับเป็น 0 | ยังไม่จ่ายเกิน → 409 `NO_REFUND_DUE` · จ่าย 1,000 คืนของ 300 → เจ้าหนี้ −300 · ขอคืน 300.01 → 409 `OVER_REFUND` (max 300.00) · คืน 300 → จ่ายสุทธิ 700 บัญชี +300 เจ้าหนี้ 0 · พนักงานขาย 403 |
| `purchaseService.voidPayment` | ยกเลิกเงินรับคืน → ยอดจ่ายกลับ เงินออกจากบัญชี (ตรวจ F9) · ยกเลิกเงินจ่ายเดิมก่อนเงินรับคืน = 409 `VOID_REFUND_FIRST` | ยกเลิกรับคืน → จ่าย 1,000 บัญชี 0 · รับคืนใหม่ได้ |
| `accountantPackService` | แผ่นจ่าย supplier แสดงเงินรับคืนเป็นยอดติดลบ (ผลรวม = จ่ายสุทธิ) · เจ้าหนี้ณวันที่หักเงินรับคืน | แถว −300.00 · ตรวจเจ้าหนี้ = หน้าเจ้าหนี้ ผ่าน |
| `PurchaseDetailView.vue`, `i18n/dict.js` | ปุ่ม "ຮັບເງິນຄືນຈາກ supplier" แสดงเมื่อจ่ายเกินมูลค่าที่รับ · บรรทัดสรุป "supplier ຕ້ອງຄືນເງິນ" · หน้าต่างบอกยอดสูงสุด ปุ่มกดไม่ได้ถ้าเกิน · รายการจ่ายมีป้าย "ຮັບຄືນ" และยอด − · ข้อความ error 3 ภาษา | กดบนหน้าจอชุดตรวจ (ฐานทิ้ง): PO 1,000 รับ 700 → ปุ่มขึ้น ยอด 300.00 → บันทึก → จ่ายแล้ว 700.00 ค้างจ่าย 0.00 ปุ่มหาย |

Migration 023 (เพิ่มคอลัมน์ค่าเริ่มต้น + ขยาย ENUM ไม่แตะข้อมูลเดิม):
- ฐานทดสอบ: สำรอง `backups/tk_autoservice_test-20261127-1511.sql` → 1,656 → 1,657 แถว (= schema_migrations +1)
- ฐานจริง: สำรอง `backups/tk_autoservice-20261127-1511.sql` → 318 → 319 แถว (= schema_migrations +1)
- ทั้ง 2 ฐาน 871 → 872 คอลัมน์ ตรงกัน

### 7.4 รอบ 5 — เพดานจ่าย supplier หักของที่คืน (เจ้าของสั่ง 2026-11-27, กฎ C48)

| แก้ที่ | สิ่งที่เปลี่ยน | ทดสอบ |
|---|---|---|
| `purchaseService.pay` | เพดาน = ยอด PO − มูลค่าที่คืน supplier แล้ว (เดิม = ยอด PO) · จ่ายล่วงหน้าก่อนรับของยังได้ตามเดิม · error บอกยอดที่ยังจ่ายได้ | PO 1,000 รับ 10 คืน 3 ก่อนจ่าย → จ่าย 700.01 ได้ 409 (เหลือ 700.00) · จ่าย 400 + 300 ได้ · จ่ายแล้ว = รับแล้ว = 700 · PO ใหม่ยังไม่รับ จ่ายล่วงหน้า 1,000 ได้ |
| `PurchaseDetailView.vue` | "ยังไม่ได้จ่าย" และยอดที่เติมให้ในหน้าต่างจ่ายหักของที่คืน | หน้าจอชุดตรวจ: PO คืน 3 ก่อนจ่าย → ยังไม่ได้จ่าย 700.00 เติม 700 (เดิม 1,000) |

ตรวจหน้าจอเพิ่ม: หน้าต่างรับเงินคืนเลือกบัญชีอื่น (ไม่ใช่บัญชีหลัก) ได้ → เงินเข้าบัญชีที่เลือก ยอด 2,000 − 1,000 + 300 = 1,300.00 · รอบก่อนเลือกไม่ได้เพราะพิกัดคลิกใน pane เพี้ยน ไม่ใช่ปัญหาหน้าจอ

## 8. Input validation matrix (ทดสอบจริง)

| ช่อง | 100 | 0 | −1 | 1.5 | ABC | 100ABC | ว่าง | null | ใหญ่มาก | หมายเหตุ |
|---|---|---|---|---|---|---|---|---|---|---|
| จำนวนสินค้าในบิล (`qty`) | ✅ 200 | ✅ 400 | ✅ 400 | ✅ 400 | ✅ 400 | ✅ 400 | ✅ 400 | ✅ 400 | ✅ 400 (1e20) | `"0x10"` ผ่าน (LOW-1) · DB INT |
| ราคาขาย (สตางค์) | ✅ | ✅ 200 (ของแถม) | ✅ 400 | ✅ 400 | ✅ 400 | — | ✅ 400 | ใช้ราคาตั้ง | ✅ 400 | ทศนิยมสตางค์ไม่รับ (ตั้งใจ) |
| ส่วนลดรายการ | ✅ | ✅ | ✅ 400 | ✅ 400 | — | — | — | 0 | >ยอด 400 | ส่วนลด >100% ไม่ได้ |
| ส่วนลดท้ายบิล | ✅ | ✅ | ✅ 400 | — | — | — | — | 0 | >ยอด 400 | ฝ่ายขายไม่มีสิทธิ์ 403 |
| ยอดรับเงิน THB/USD | ✅ | ✅ 400 | ✅ 400 | ✅ (2 ตำแหน่ง) | ✅ 400 | — | — | — | ✅ 400 (>1e12) | 3 ตำแหน่ง 400 · `"0x10"` ผ่าน (LOW-1) |
| ยอดรับเงิน LAK | ✅ | ✅ 400 | ✅ 400 | ✅ 400 | ✅ 400 | — | — | — | ✅ | กีบไม่มีทศนิยม |
| ปรับ stock (`qty`) | ✅ | ✅ 400 | ตัดออก (เกินมี 409) | ✅ 400 | ✅ 400 | — | — | — | ❌ 500 (LOW-3) | |
| วงเงินลูกค้า | — | — | ✅ 400 | ✅ 400 | — | — | ว่าง=null | — | — | |
| VAT % | — | — | — | — | ✅ 400 | — | — | — | 150 → 400 | |
| เรตแลกเปลี่ยน | — | ✅ 400 | ✅ 400 | ✅ ทศนิยม | — | — | — | — | — | |
| ราคา/ส่วนลด/VAT ใน PO | — | ✅ ราคา 0 ได้ | — | ✅ 2 ตำแหน่ง | — | — | — | — | VAT 101 → 400 | 3 ตำแหน่ง 400 · ส่วนลด > ยอด 400 |

ทศนิยมยอมให้ตามธุรกิจ: ยอดบาท/ดอลลาร์ 2 ตำแหน่ง · เรต 6 ตำแหน่ง · ชั่วโมงค่าแรง 2 ตำแหน่ง · กีบและจำนวนสินค้าเป็นจำนวนเต็ม · ชั้นฐานข้อมูล: เงิน DECIMAL(18,2), เรต DECIMAL(18,6), ไม่มีคอลัมน์ FLOAT/DOUBLE (I-DEC-01)

## 9. การเงิน

- ราคาคิดจากฐาน (ราคาตามระดับลูกค้า) ไม่ใช่จากหน้าจอ · ราคาต่ำกว่าตั้ง/ส่วนลดต้องมี `sales.price_override` (V-TAMP-01, V-DISC-08/09)
- VAT รวมใน คิดจากยอดหลังหักส่วนลดรายการ+ท้ายบิล: 3 × 1,000 − 100 − 50 = 2,850 → VAT 186.45 (F-VAT-01)
- ส่วนลดท้ายบิลกระจายลงบรรทัด `net_total_thb` ผลรวมเท่ายอดบิลพอดี (I-INV-01 ทุกบิล)
- หลายสกุล: บรรทัดรับเงินเก็บเรต + `rate_id` ณ วันรับ · เอกสารย้อนวันใช้เรตของวันนั้น (`rateCutoff` เวลาลาว) · เงินทอนตาม change_step
- กำไร FIFO: ต้นทุนตัดจากล็อตเก่าก่อน รวมค่าขนส่ง/ค่านำเข้าที่กระจาย · ชุดข้อมูลบัญชีตรงรายงานกำไร R1–R9 (เทสต์เดิม)
- จุดที่ผิด: CRIT-1 (ต้นทุน PO กีบ) — แก้แล้ว

## 10. คลังและจัดซื้อ

- PO → รับครบ/บางส่วน · รับเกิน 409 `OVER_RECEIPT` · รับซ้ำบรรทัดเดิม 400 · PO ปิดแล้ว 409 · ยกเลิก PO ที่จ่ายเงินแล้ว 409 (เทสต์เดิม)
- stock ติดลบไม่ได้: ตัด FIFO ล็อก `FOR UPDATE` · ปรับออกเกินมี 409 (V-ADJ-06) · ขายพร้อมกัน 3 คำขอ ของเหลือ 2 → สำเร็จ 2 ล้ม 1 stock = 0 (P-CONC-01)
- ledger = ยอด: Σ `stock_movements.qty` = Σ `stock_lots.qty_remaining` ทุกสินค้า (I-STK-01) ทั้งฐานทิ้ง ฐานจริง และฐานทดสอบของเจ้าของ · ไม่มีล็อตติดลบ/เกินรับ (I-STK-02)
- คืน supplier ตัดจากล็อตของใบรับนั้นเท่านั้น (ต้นทุนตรง) · หลังจ่ายครบ รับเงินคืนเข้าบัญชีได้ (MED-4, C47)
- จุดที่ผิด: CRIT-2, HIGH-1 (บิลงานซ่อม) — แก้แล้ว

## 11. POS และการรับเงิน

- กดซ้ำ/เน็ตหลุด: `client_ref` เดิมส่งพร้อมกัน 2 ครั้ง → เงิน 1 รายการ บิล 1 ใบ คำขอที่แพ้ rollback ไม่มีบิลค้าง (P-DUP-01/02) · รับมัดจำซ้ำพร้อมกัน → ตัดยอดครั้งเดียว (P-DUP-04) · ใช้ `client_ref` ข้ามบิล 409 (P-DUP-05) · บิลไม่มีเงิน MED-2
- เงินโอน/QR ต้องติ๊กยืนยันเงินเข้า (D39) · โอนเกินยอด 409 (ทอนจากเงินโอนไม่ได้)
- ยอดบิล = จ่าย + ค้าง: `order.paid_thb` = Σ เงินรับ − คืนเงิน ทุกบิล (I-PAY-01) · บรรทัดรับเงินรวม = ยอดตัดบิล + เศษ (I-PAY-02) · ledger เงินต่อใบรับ = บรรทัดรับเงิน (I-CASH-01) · ทุกแถวมีบัญชี (I-CASH-02)
- คืนเงินตามสกุลที่รับ (E10) · ใบเสร็จนับครั้งพิมพ์ ครั้งที่ 2+ = สำเนา, บิลยกเลิกพิมพ์ไม่ได้ (เทสต์เดิม)
- บัญชีเงิน F9: จ่ายเกินยอด 409 (C-F9-01) · MED-1 แก้ยอดยกมาข้ามการตรวจ

## 12. ผู้ใช้ สิทธิ์ และความปลอดภัย API

- สิทธิ์กันที่ API ทุกเส้น (`need`/`needAll`) ไม่ใช่แค่ซ่อนปุ่ม · ผู้ใช้โหลดจากฐานทุกคำขอ (ปิดบัญชี/เปลี่ยนบทบาทมีผลทันที) · ทดสอบ 8 กรณี 401/403 ผ่าน (S-RBAC-01…08)
- IDOR: ระบบร้านเดียว ไม่มีข้อมูลแยกสาขา · ช่างเห็นเฉพาะงานตัวเอง ยกเว้นช่วง QC (INFO-1)
- Mass assignment: CRUD ใช้ `pick()` เฉพาะช่องที่กำหนด (id/created_at ถูกทิ้ง S-MASS-01) · แก้บทบาทตัวเองไม่ได้ (S-MASS-02/03)
- SQL injection: Sequelize parameter + `replacements` ใน SQL ดิบ · 4 รูปแบบผ่าน (S-SQLI-01…04)
- ข้อมูลอ่อนไหว: ไม่ส่ง `password_hash` (S-DATA-02) · ต้นทุนซ่อนจากบทบาทที่ไม่มี `cost.view` (S-DATA-01) · ราคาซ่อนจากช่าง · audit log ไม่เก็บรหัสผ่าน
- เงินคำนวณที่ backend จากค่าในฐาน: ราคา, ส่วนลดตรวจสิทธิ์, VAT, ยอดค้าง, เงินทอน, ต้นทุน — client ส่งได้แค่จำนวน/ราคาที่ผ่านกฎ
- body จำกัด 1 MB (S-BODY-01) · helmet + CORS เฉพาะ localhost/ค่าที่ตั้ง · rate limit เฉพาะ login (LOW-6) · LOW-5 token หลังเปลี่ยนรหัส

## 13. ความถูกต้องของฐานข้อมูล

- มี foreign key ทั้งระบบ (I-FK-01) · `payments.client_ref`, `account_transfers.client_ref`, เลขเอกสาร UNIQUE (I-UQ-01/02) · เลขเอกสารรันล็อกแถว `doc_sequences`
- เอกสารเงิน/stock อยู่ใน transaction เดียว: ทดสอบ rollback ด้วยการขายพร้อมกันที่ stock ไม่พอ → ไม่มีแถวเงินค้าง (P-CONC-02) · F9 ตรวจหลังลงรายการใน transaction เดียวกัน
- ยกเลิกแทนลบ: payments, supplier payments, finance entries, account transfers ใช้ `voided`/`status=void` · ไม่มีการลบแถวเงิน/stock — ลบเฉพาะรูปภาพ, บรรทัดใบประเมินที่ยังรอคำตอบ, รายการ PO ตอนแก้ PO ที่ยังไม่รับ/ไม่จ่าย และชุดข้อมูลหลักที่บันทึกแทนทั้งชุด (บาร์โค้ด, part number, รถที่ใส่ได้, ช่างในงาน)
- เวลา: Sequelize `timezone: '+07:00'`, `today()` = เวลาลาว, ตัดเรตตามสิ้นวันลาว

## 14. หน้าจอ, ข้อความผิดพลาด, ภาษา

- ข้อความ i18n 2,052 คีย์ ครบ 3 ภาษาทุกคีย์ · คีย์ที่ใช้ในโค้ด 1,494 ไม่มีคีย์ที่หายไป
- ผลตรวจฟอร์ม (ข้อความใกล้ช่อง, ไม่ทิ้งข้อมูลเมื่อบันทึกไม่ผ่าน, กันกดซ้ำ, Esc ถามก่อนทิ้ง) ยังเป็นไปตาม `FORM_FLOW_AUDIT.md` — รอบนี้ไม่ได้กดฟอร์มซ้ำทุกหน้า
- หน้าบิลขาย: ซ่อนปุ่มที่ไม่ควรกดบนบิลงานซ่อม (CRIT-2/HIGH-1) ตรวจบนจอแล้ว · `vite build` ผ่าน

## 15. ผลทดสอบอัตโนมัติ

- ชุดเทสต์เดิม `npm test` บนฐานทิ้ง: ก่อนแก้ 66/66 · หลังแก้ **67/67** (เพิ่มเทสต์ `audit 2026-11-27`)
- probe `tests/audit.test.js` 108 เคส: ก่อนแก้ 97 ผ่าน / 11 ไม่ผ่าน · หลังรอบ 1 **100 / 8** · หลังรอบ 2 **108 / 0** · หลังรอบ 4 **109 / 0** (เพิ่ม I-PO-01 ยอดจ่าย PO = จ่าย − รับคืน) (S-IDOR-01 เปลี่ยนเป็นตรวจว่าช่างที่เปิดงานช่วง QC ไม่เห็นราคา/ต้นทุน ตาม RQ-19)
- `npm test` หลังรอบ 2: **68/68** · หลังรอบ 3: **69/69** · หลังรอบ 4: **70/70** · หลังรอบ 5: **71/71**
- รัน: `cd backend && DB_NAME=tk_autoservice_audit_test node --test tests/audit.test.js` (ฐานต้องลงท้าย `_test` และไม่ใช่ `tk_autoservice_test`) แล้วลบฐานทิ้ง
- Playwright E2E 6 เคสเดิม: รอบนี้ไม่ได้รัน (ไม่ได้แก้ส่วนที่ E2E ครอบคลุม นอกจากปุ่มหน้าบิล ซึ่งตรวจบนจอแล้ว)

ตารางผลหลังแก้รอบ 2 (ID, โมดูล, สถานการณ์, input, คาดหวัง, ได้จริง, ผล):

| ID | Module | Scenario | Input | Expected | Actual | Result |
|---|---|---|---|---|---|---|
| V-QTY-01 | Sales/order | item qty=100 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":100}]}` | 200 | 200 | PASS |
| V-QTY-02 | Sales/order | item qty=0 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":0}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-03 | Sales/order | item qty=-1 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":-1}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-04 | Sales/order | item qty=1.5 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1.5}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-05 | Sales/order | item qty="ABC" | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":"ABC"}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-06 | Sales/order | item qty="100ABC" | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":"100ABC"}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-07 | Sales/order | item qty="" | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":""}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-08 | Sales/order | item qty=null | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":null}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-09 | Sales/order | item qty=1e20 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":100000000000000000000}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-10 | Sales/order | item qty="0x10" | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":"0x10"}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-QTY-11 | Sales/order | item qty=" 2 " | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":" 2 "}]}` | 200 | 200 | PASS |
| V-PRICE-01 | Sales/order | unit_price_thb 100000 (owner) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":100000}]}` | 200 | 200 | PASS |
| V-PRICE-02 | Sales/order | unit_price_thb 0 (owner) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":0}]}` | 200 | 200 | PASS |
| V-PRICE-03 | Sales/order | unit_price_thb -1 (owner) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":-1}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PRICE-04 | Sales/order | unit_price_thb 1.5 (satang) (owner) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":1.5}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PRICE-05 | Sales/order | unit_price_thb "ABC" (owner) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":"ABC"}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PRICE-06 | Sales/order | unit_price_thb 1e20 (owner) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":100000000000000000000}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PRICE-07 | Sales/order | unit_price_thb "" (→ list?) (owner) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":""}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-DISC-01 | Sales/discount | item disc 0 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"discount_thb":0}]}` | 200 | 200 | PASS |
| V-DISC-02 | Sales/discount | item disc = line | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"discount_thb":100000}]}` | 200 | 200 | PASS |
| V-DISC-03 | Sales/discount | item disc > line (>100%) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"discount_thb":100001}]}` | 400 INVALID_DISCOUNT | 400 INVALID_DISCOUNT | PASS |
| V-DISC-04 | Sales/discount | item disc -1 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"discount_thb":-1}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-DISC-05 | Sales/discount | item disc 1.5 | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"discount_thb":1.5}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-DISC-06 | Sales/discount | bill disc > subtotal | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1}],"discount_thb":100001}` | 400 INVALID_DISCOUNT | 400 INVALID_DISCOUNT | PASS |
| V-DISC-07 | Sales/discount | bill disc negative | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1}],"discount_thb":-5}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-DISC-08 | Sales/discount | sales role item discount (no price_override) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"discount_thb":100}]}` | 403 PRICE_OVERRIDE_DENIED | 403 PRICE_OVERRIDE_DENIED | PASS |
| V-DISC-09 | Sales/discount | sales role bill discount | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1}],"discount_thb":100}` | 403 PRICE_OVERRIDE_DENIED | 403 PRICE_OVERRIDE_DENIED | PASS |
| V-TAMP-01 | Sales/price | sales role sends price below list (tamper) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":1}]}` | 403 PRICE_OVERRIDE_DENIED | 403 PRICE_OVERRIDE_DENIED | PASS |
| V-TAMP-02 | Sales/price | sales role sends price ABOVE list | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"unit_price_thb":999999}]}` | 200 | 200 | PASS |
| V-TAMP-03 | Sales/price | total computed server-side from DB price | `{"unit_price_thb":999999}` | total = 999999 (server copies accepted price; list price not used) | 999999 | PASS |
| V-DESC-01 | Sales/order | description is a number (not string) | `{"customer_id":1,"items":[{"item_type":"product","product_id":1,"qty":1,"description":12345}]}` | 400 | 400 INVALID_VALUE | PASS |
| V-PAY-01 | Payments | THB "1.555" | `{"lines":[{"method":"cash","currency":"THB","amount":"1.555"}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PAY-02 | Payments | THB -1 | `{"lines":[{"method":"cash","currency":"THB","amount":-1}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PAY-03 | Payments | THB 0 | `{"lines":[{"method":"cash","currency":"THB","amount":0}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PAY-04 | Payments | THB "ABC" | `{"lines":[{"method":"cash","currency":"THB","amount":"ABC"}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PAY-05 | Payments | THB 1e13 | `{"lines":[{"method":"cash","currency":"THB","amount":10000000000000}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PAY-06 | Payments | LAK 1.5 | `{"lines":[{"method":"cash","currency":"LAK","amount":1.5}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PAY-07 | Payments | USD "0x10" | `{"lines":[{"method":"cash","currency":"USD","amount":"0x10"}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PAY-08 | Payments | method "card" | `{"lines":[{"method":"card","currency":"THB","amount":10}]}` | 400 | 400 INVALID_VALUE | PASS |
| V-PAY-09 | Payments | transfer not confirmed | `{"lines":[{"method":"transfer","currency":"THB","amount":10}]}` | 400 | 400 TRANSFER_NOT_CONFIRMED | PASS |
| V-PAY-10 | Payments | transfer over balance (no change from transfer) | `{"lines":[{"method":"transfer","received":true,"currency":"THB","amount":2000}]}` | 409 OVER_PAYMENT | 409 OVER_PAYMENT | PASS |
| V-ADJ-01 | Stock/adjust | adjust +1 | `{"type":"adjust","warehouse_id":1,"items":[{"product_id":2,"qty":1}]}` | 200 | 200 | PASS |
| V-ADJ-02 | Stock/adjust | adjust 0 | `{"type":"adjust","warehouse_id":1,"items":[{"product_id":2,"qty":0}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-ADJ-03 | Stock/adjust | adjust 1.5 | `{"type":"adjust","warehouse_id":1,"items":[{"product_id":2,"qty":1.5}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-ADJ-04 | Stock/adjust | adjust "ABC" | `{"type":"adjust","warehouse_id":1,"items":[{"product_id":2,"qty":"ABC"}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-ADJ-05 | Stock/adjust | adjust 3e9 (INT overflow) | `{"type":"adjust","warehouse_id":1,"items":[{"product_id":2,"qty":3000000000}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-ADJ-06 | Stock/adjust | adjust -999 (more than on hand) | `{"type":"adjust","warehouse_id":1,"items":[{"product_id":2,"qty":-999}]}` | 409 | 409 INSUFFICIENT_STOCK | PASS |
| V-ADJ-07 | Stock/adjust | damage qty 3e9 | `{"type":"damage","warehouse_id":1,"items":[{"product_id":2,"qty":3000000000}]}` | 400 INVALID_NUMBER | 400 INVALID_NUMBER | PASS |
| V-CUS-01 | Customers | credit_limit -1 | `{"name":"x","credit_limit":-1}` | 400 | 400 INVALID_NUMBER | PASS |
| V-CUS-02 | Customers | credit_limit 1.5 | `{"name":"x","credit_limit":1.5}` | 400 | 400 INVALID_NUMBER | PASS |
| V-CUS-03 | Customers | name 300 chars | `{"name":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx...` | 400 | 400 TOO_LONG | PASS |
| V-SET-01 | Settings | vat_rate 150 | `{"vat_rate":150}` | 400 | 400 INVALID_NUMBER | PASS |
| V-SET-02 | Settings | vat_rate "ABC" | `{"vat_rate":"ABC"}` | 400 | 400 INVALID_NUMBER | PASS |
| V-RATE-01 | Rates | rate 0 | `{"currency":"LAK","rate":0}` | 400 | 400 INVALID_NUMBER | PASS |
| V-RATE-02 | Rates | rate -600 | `{"currency":"LAK","rate":-600}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PO-01 | Purchasing | PO unit_price 1.555 | `{"supplier_id":1,"items":[{"product_id":1,"qty":1,"unit_price":"1.555"}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PO-02 | Purchasing | PO discount > line | `{"supplier_id":1,"items":[{"product_id":1,"qty":1,"unit_price":10,"discount_amount":11}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-PO-03 | Purchasing | PO tax_rate 101 | `{"supplier_id":1,"items":[{"product_id":1,"qty":1,"unit_price":10,"tax_rate":101}]}` | 400 | 400 INVALID_NUMBER | PASS |
| V-ACC-01 | Cash accounts | transfer to_amount "ABC" (cross currency) | `{"from_account_id":1,"to_account_id":2,"from_amount":10,"to_amount":"ABC"}` | 400 | 400 INVALID_NUMBER | PASS |
| F-VAT-01 | Finance/VAT | VAT included computed on total after item + bill discount | `3×1000 −100 −50, VAT 7% incl` | total 285000, vat 18645 | 285000/18645 | PASS |
| F-INV-01 | Payments | invoice total = paid + outstanding | `SO-2026-00009` | paid 285000 balance 0 | 285000/0 | PASS |
| F-RET-01 | Sales/return | return 1+1+1 of 3: returned total = line net | `net 285000 / qty 3` | returned 285000, paid 0 | returned 285000, paid 0, balance 0 | PASS |
| P-DUP-01 | POS | same client_ref sent twice in parallel | `client_ref audit-dup-0001 ×2` | 1 payment, both responses same order id | status 200/200, payments 1, ids 10/10 | PASS |
| P-DUP-02 | POS | no orphan order from the losing request | `parallel dup` | losing tx rolled back | orders linked 1/1 | PASS |
| P-DUP-03 | POS | pre-order without payment, same client_ref twice | `client_ref audit-pre-0001 ×2, no payments` | same order id (idempotent) | ids 12/12 | PASS |
| P-DUP-04 | Payments | deposit with same client_ref twice in parallel | `{"lines":[{"method":"cash","currency":"THB","amount":"500.00"}],"client_ref":"audit-pay-0001"}` | paid 50000 once | status 200/200, paid 50000 | PASS |
| P-DUP-05 | Payments | reuse client_ref on another order | `{"lines":[{"method":"cash","currency":"THB","amount":"500.00"}],"client_ref":"audit-pay-0001"}` | 409 DUPLICATE_REF | 409 DUPLICATE_REF | PASS |
| P-CONC-01 | POS/stock | 3 parallel sales of 1 remaining unit (after V-ADJ-01 +1 = 2 on hand) | `qty 1 ×3 parallel` | success = units on hand, stock never < 0 | ok 2, statuses 200/200/409, left 0, lots 1+1 | PASS |
| P-CONC-02 | POS/cash | failed parallel sales leave no cash rows | `after P-CONC-01` | 0 orphan cash rows | 0 | PASS |
| R-ISS-01 | Repair/parts | issue 2 parts deducts stock once | `issue qty 2` | stock 19 → 17 | 19 → 17 | PASS |
| R-BYP-01 | Repair/sales bypass | POST /sales-orders/:id/deliver on a repair bill (sales role) | `order 18` | 409 (must use repair close) and stock unchanged | 409 REPAIR_BILL · stock 17 → 17 | PASS |
| R-BYP-02 | Repair/stock ledger | movements sum = lots remaining after bypass attempt | `product 1` | equal | movements 17 vs lots 17 | PASS |
| R-BYP-03 | Repair/sales bypass | POST /sales-orders/:id/cancel on a repair bill with issued parts | `order 19` | 409 (cancel through the job) — or parts returned + job cancelled | 409 REPAIR_BILL · stock 16 → 16 · job in_progress/repairing | PASS |
| B-LAK-01 | Purchasing/LAK | PO in LAK stores shop rate | `600,000 LAK` | exchange_rate 600 | 600.000000 | PASS |
| B-LAK-02 | Purchasing/LAK | receive LAK PO: goods_thb = 600,000 ÷ 600 = 1,000 baht | `600,000 LAK @600` | goods_thb 100000, unit_cost_thb 100000 | rate 600.000000, goods_thb 100000, unit_cost 100000 | PASS |
| C-F9-01 | Cash/F9 | expense more than balance | `{"kind":"expense","category_id":1,"method":"cash","currency":"USD","amount":50,"account_id":7}` | 409 INSUFFICIENT_FUNDS | 409 INSUFFICIENT_FUNDS | PASS |
| C-F9-02 | Cash/F9 | lower opening balance below money already spent | `opening 100 → 0 after spending 80` | 409 (balance would be −80) | 409 · balance 20.00 | PASS |
| S-RBAC-01 | RBAC | technician lists sales orders | `/sales-orders` | 403 | 403 FORBIDDEN | PASS |
| S-RBAC-02 | RBAC | auditor creates order | `{"items":[]}` | 403 | 403 FORBIDDEN | PASS |
| S-RBAC-03 | RBAC | auditor voids payment | `{}` | 403 | 403 FORBIDDEN | PASS |
| S-RBAC-04 | RBAC | sales views profit report | `/reports/profit` | 403 | 403 FORBIDDEN | PASS |
| S-RBAC-05 | RBAC | warehouse pays supplier | `{"amount":1}` | 403 | 403 FORBIDDEN | PASS |
| S-RBAC-06 | RBAC | accountant changes settings | `{"vat_rate":1}` | 403 | 403 FORBIDDEN | PASS |
| S-RBAC-07 | RBAC | no token | `/sales-orders` | 401 | 401 UNAUTHENTICATED | PASS |
| S-RBAC-08 | RBAC | forged token | `/auth/me` | 401 | 401 UNAUTHENTICATED | PASS |
| S-IDOR-01 | IDOR | technician2 opens a repair job in QC phase (RQ-19) | `/jobs/1` | 200 without prices/cost (or 403) | 200 leaked: none | PASS |
| S-DATA-01 | Sensitive data | technician product list hides cost | `/products` | no cost_price | hidden | PASS |
| S-DATA-02 | Sensitive data | user list never returns password_hash | `/users` | no password_hash | absent | PASS |
| S-MASS-01 | Mass assignment | POST /customers with id/created_at | `{"id":999999}` | id ignored | id 2, code HACK-1 | PASS |
| S-MASS-02 | Mass assignment | manager edits own role via PUT /users | `{"role":"owner"}` | 403 | 403 FORBIDDEN | PASS |
| S-MASS-03 | Mass assignment | owner demotes self | `{"role":"sales"}` | 409 CANNOT_CHANGE_SELF | 409 CANNOT_CHANGE_SELF | PASS |
| S-SQLI-01 | SQL injection | customers ?q= | `' OR 1=1 -- ` | 200, 0 rows, no SQL error | 200 rows 0 | PASS |
| S-SQLI-02 | SQL injection | customers ?q= | `%' UNION SELECT password_hash FROM users -- ` | 200, 0 rows, no SQL error | 200 rows 0 | PASS |
| S-SQLI-03 | SQL injection | customers ?q= | `"; DROP TABLE users; --` | 200, 0 rows, no SQL error | 200 rows 0 | PASS |
| S-SQLI-04 | SQL injection | raw SQL replacement in stock balances | `x' OR '1'='1` | 200, 0 rows | 200 rows 0 | PASS |
| S-BODY-01 | API hardening | 2 MB JSON body | `2MB` | 400/413 (limit 1mb) | 400 | PASS |
| I-STK-01 | Integrity/stock | Σ stock_movements.qty = Σ stock_lots.qty_remaining per product | `all products` | 0 mismatches | [] | PASS |
| I-STK-02 | Integrity/stock | no lot below 0 or above qty_in | `stock_lots` | 0 | 0 | PASS |
| I-PAY-01 | Integrity/payments | order.paid_thb = Σ posted payments − refunds | `all orders` | 0 mismatches | [] | PASS |
| I-INV-01 | Integrity/invoice | Σ line_total − bill discount = total; Σ net_total = total | `all orders` | 0 mismatches | [] | PASS |
| I-PAY-02 | Integrity/payments | Σ payment_lines.amount_thb = applied + rounding (refund = −total) | `all payments` | 0 mismatches | [] | PASS |
| I-CASH-01 | Integrity/cash | cash ledger per payment = payment lines | `all payments` | 0 mismatches | [] | PASS |
| I-CASH-02 | Integrity/cash | every cash row has an account (F2) | `cash_transactions` | 0 | 0 | PASS |
| I-CASH-03 | Integrity/cash | no account balance below 0 (F9) | `financial_accounts` | 0 negative | [] | PASS |
| I-FK-01 | Integrity/schema | foreign keys exist | `information_schema` | > 0 | 120 | PASS |
| I-DEC-01 | Integrity/schema | no FLOAT/DOUBLE columns | `information_schema` | 0 | [] | PASS |
| I-UQ-01 | Integrity/schema | payments.client_ref unique index | `information_schema` | 1 | 1 | PASS |
| I-UQ-02 | Integrity/doc numbers | no duplicate SO numbers | `sales_orders` | 0 | [] | PASS |

ก่อนแก้ 3 เคสนี้ไม่ผ่าน: R-BYP-01 (`200 · stock 17 → 15`), R-BYP-03 (`200 · stock 14 → 14 · job cancelled/repairing`), B-LAK-02 (`rate 1, goods_thb 60000000`)

## 16. สิ่งที่ยังไม่ได้ตรวจ / ความเสี่ยงที่เหลือ / รายการขออนุมัติ

ยังไม่ได้ตรวจรอบนี้:
- อุปกรณ์จริง (เครื่องพิมพ์ 80mm, ลิ้นชัก, เครื่องยิงบาร์โค้ด) — NOT TESTED ตาม `HARDWARE_AUDIT.md`
- ติดตั้งบนเครื่องร้านจริง, คืนข้อมูลจากไฟล์สำรองบนเครื่องร้าน (สคริปต์มีเทสต์ซ้อมบนเครื่องพัฒนาแล้วตาม QA ข้อ 45)
- ไฟดับ/เน็ตหลุดระหว่างกดรับเงินบนหน้าจอจริง (ทดสอบเฉพาะชั้น API ด้วย client_ref)
- กดฟอร์มทุกหน้าใหม่ทั้งหมด, Playwright E2E รอบใหม่
- ทดสอบโหลดจำนวนมาก (หลายเครื่องพร้อมกันนาน ๆ)

ข้อสังเกตเดิม "จ่าย supplier ได้ถึงยอดสั่งเต็มแม้คืนของแล้ว" แก้แล้วในรอบ 5 (C48)

ไฟล์ที่เปลี่ยนรอบ 5: `backend/src/services/purchaseService.js`, `frontend/src/views/PurchaseDetailView.vue`, `backend/tests/api.test.js`

ไฟล์ที่เปลี่ยนรอบ 4: `backend/src/migrations/023_supplier_refund.js` (ใหม่), `migrations/index.js`, `models/index.js`, `services/purchaseService.js`, `services/accountantPackService.js`, `controllers/operationController.js`, `routes/index.js`, `frontend/src/views/PurchaseDetailView.vue`, `frontend/src/i18n/dict.js`, `backend/tests/api.test.js`, `backend/tests/audit.test.js`

ไฟล์ที่เปลี่ยนรอบ 3: `backend/src/services/salesService.js`, `controllers/operationController.js`, `frontend/src/views/OrderDetailView.vue`, `frontend/src/i18n/dict.js`, `backend/tests/api.test.js`

ไฟล์ที่เปลี่ยนรอบ 2: `backend/src/utils/money.js`, `utils/passwordVersion.js` (ใหม่), `middleware/index.js`, `routes/index.js`, `controllers/masterController.js`, `services/masterService.js`, `services/accountService.js`, `services/salesService.js`, `services/stockService.js`, `models/index.js`, `migrations/022_order_client_ref.js` (ใหม่), `migrations/index.js`, `frontend/src/layouts/AppLayout.vue`, `frontend/src/views/SaleFormView.vue`, `backend/tests/api.test.js`, `backend/tests/audit.test.js`

ไฟล์ที่เปลี่ยนรอบ 1: `backend/src/services/purchaseService.js`, `backend/src/services/salesService.js`, `frontend/src/views/OrderDetailView.vue`, `backend/tests/api.test.js`, `backend/tests/audit.test.js` (ใหม่), `docs/FULL_SYSTEM_AUDIT_REPORT.md` (ใหม่)
