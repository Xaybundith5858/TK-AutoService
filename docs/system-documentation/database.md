# 4. ฐานข้อมูล

- MySQL 8 · ฐานจริง `tk_autoservice` · ฐานทดสอบ `tk_autoservice_test` · 72 ตาราง / 872 คอลัมน์ / 120 foreign key (ตรวจ 2026-11-27: ฐานจริงกับฐานที่ใช้สร้างเอกสารต่างกัน 0 คอลัมน์)
- โครงสร้างสร้างโดย `npm run db:init` แล้วอัปเดตด้วย migration `backend/src/migrations/001–023` (รันซ้ำได้, ตาราง `schema_migrations` เก็บว่ารันอะไรไปแล้ว) — **สำรองก่อน migrate ทุกครั้ง** (`npm run db:backup`)
- ทุกคอลัมน์และชนิดข้อมูล: [data-dictionary.md](data-dictionary.md)

## กฎของข้อมูล

| เรื่อง | วิธีเก็บ |
|---|---|
| เงิน | `DECIMAL(18,2)` บาท · เอกสารเก็บ `rate_lak` / `rate_usd` ตอนสร้าง · บรรทัดชำระเก็บสกุล จำนวน เรต และ `rate_id` → `exchange_rates` |
| เรต | `exchange_rates` เพิ่มอย่างเดียว (ประวัติ ใคร เมื่อไร) |
| สต็อก | `stock_lots` (คงเหลือต่อล็อต + ต้นทุน) + `stock_movements` (ทุกการเข้า/ออก มีเอกสารอ้างอิง) — ไม่มีคอลัมน์ "ยอดคงเหลือ" ที่แก้ตรงได้ |
| เงินสด/ธนาคาร | `financial_accounts` (สกุลเดียวต่อบัญชี) + `cash_transactions` (ทุกเงินเข้า/ออก) — ยอดคำนวณจาก ledger |
| ยกเลิก | เอกสารมี `status` (`void` / `cancelled`) + ผู้ทำ + เหตุผล — ไม่ลบแถว |
| บันทึกการใช้งาน | `audit_logs` (user, action, entity, entity_id, detail JSON) เพิ่มอย่างเดียว |
| รูป | ไฟล์ใน `backend/uploads/` ฐานเก็บเฉพาะ path (`product_images`, `job_photos`) — สำรองพร้อมฐานด้วย `backup:daily` |

## ERD แยกตามกลุ่ม

แสดงเฉพาะ PK, FK และคอลัมน์หลัก · ตารางจากกลุ่มอื่นแสดงเป็นกล่องเปล่า · ทุกเอกสารมี `user_id → users` (วาดในกลุ่มระบบเท่านั้น) · ไฟล์ SVG ซูมได้ไม่แตก

### ขาย ลูกค้า การชำระ
![ERD sales](../assets/diagrams/erd-sales.png)

### งานติดตั้งและงานซ่อม
`job_orders.job_type` = `install` / `repair` · งานซ่อมใช้ `repair_status` · ใบประเมิน `job_estimate_lines` → เข้าบิล `sales_orders` ของงาน
![ERD jobs](../assets/diagrams/erd-jobs.png)

### สินค้า
`product_masters` (สินค้าหลัก) → `products` (รุ่นย่อย = หน่วยที่ขาย/นับสต็อก, SKU `TK-{PREFIX}-000001`)
![ERD products](../assets/diagrams/erd-products.png)

### ซื้อและ supplier
![ERD purchasing](../assets/diagrams/erd-purchasing.png)

### สต็อก
![ERD stock](../assets/diagrams/erd-stock.png)

### เงินและเรต
![ERD finance](../assets/diagrams/erd-finance.png)

### ผู้ใช้ บันทึก ค่าตั้ง
![ERD system](../assets/diagrams/erd-system.png)
