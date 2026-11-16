# TK Auto Service — ระบบบริหารร้านอะไหล่แต่งรถและบริการติดตั้ง

ลูกค้า: TK Design Individual Enterprise (ลาว) ร้านขายอะไหล่/อุปกรณ์แต่งรถ + บริการติดตั้ง
ที่มา requirement: ไฟล์ `.xlsx` แบบสอบถามที่ root (35 ข้อ ตอบ 2026-11-04) สรุปไว้ใน `docs/SYSTEM_DESIGN.md`

## Stack
- Backend: Node.js + Express (MVC: routes / controllers / services / models) + Sequelize → `backend/`
- Frontend: Vue 3 + Vuetify 3 + Vite + Pinia + vue-i18n → `frontend/`
- DB: MySQL 8 localhost:3306

## ฐานข้อมูลและพอร์ต
| ชุด | DB | Backend | Frontend |
|---|---|---|---|
| จริง | `tk_autoservice` | 4100 | 5180 |
| ทดสอบ | `tk_autoservice_test` | 4101 | 5181 |

- พอร์ต 4000 และ 5173 เป็นของโปรเจกต์อื่น ห้ามใช้ ห้าม kill
- ฐาน `auto_custom_shop`, `autoservice` บนเครื่องเป็นของโปรเจกต์อื่น ห้ามแตะ
- รหัสผ่าน DB และบัญชี admin อยู่ใน `backend/.env` (จริง) และ `backend/.env.test` (ทดสอบ)

## กฎที่ห้ามผิด
- เงินฐานคือ THB (กฎ E1–E13): DB เก็บ DECIMAL(18,2) บาท, ใน JS/API เป็นสตางค์จำนวนเต็ม (getter `thb()`) ห้ามใช้ float; SQL ดิบต้อง ×100
- เรต: LAK = กีบต่อ 1 บาท, USD = บาทต่อ 1 ดอลลาร์ ตาราง `exchange_rates` เพิ่มอย่างเดียว ทุกบรรทัดชำระเก็บเรต+rate_id, เอกสารเก็บ rate_lak/rate_usd สำหรับรายงาน 3 สกุล
- ต้นทุนสินค้าแบบ FIFO ตามล็อต; ต้นทุนล็อต = ราคาซื้อ + ค่าใช้จ่ายนำเข้าที่กระจายแล้ว
- stock เปลี่ยนผ่าน `stock_movements` เท่านั้น ห้าม update ยอดคงเหลือตรง ๆ
- เงินเข้า/ออกผ่าน `common.cash` เท่านั้น ทุกแถวต้องมีบัญชีเงิน (กฎ F2) ยอดบัญชีคำนวณจาก ledger ไม่เก็บตรง ๆ
- เอกสารที่กระทบเงินหรือ stock ต้องอยู่ใน DB transaction และห้ามลบ ใช้การยกเลิก (void) พร้อมบันทึกผู้ทำ
- หน้าจอ 3 ภาษา: ลาว (หลัก), ไทย, อังกฤษ ฟอนต์ Phetsarath OT
- เขียนทดสอบบนฐาน `_test` เท่านั้น

## เอกสาร
- `docs/SYSTEM_DESIGN.md` — สรุป requirement, โมดูล, ERD, phase, คำถามที่รอเจ้าของ
- `docs/BUSINESS_RULES.md` — กฎที่เจ้าของยืนยัน (A) และข้อสมมติของผู้พัฒนา (C1–C14)
- `docs/DESIGN_SYSTEM.md` — tokens, component กลาง, กฎหน้าจอ
- `docs/QA_REPORT.md` — ผลตรวจหน้าจอ, audit, สิ่งที่ยังไม่แก้/ยังไม่ตรวจ

## คำสั่ง
- สร้างฐาน: `cd backend && npm run db:init` (จริง) / `npm run db:init:test` (ทดสอบ ล้างแล้วสร้างใหม่)
- เทสต์ backend: `cd backend && npm test` (รันบนฐาน `_test` เท่านั้น 41 เทสต์ ล้างฐานทดสอบทุกครั้ง — ถ้าเจ้าของมีข้อมูลลองระบบอยู่ ให้ `npm run db:backup:test` ก่อน แล้วคืนด้วย mysql หลังรัน · ตารางที่สร้างหลัง backup ไม่อยู่ในไฟล์ dump ต้องล้างเอง เช่น `product_fitments`)
- สำรองฐาน: `npm run db:backup` (จริง) → `backups/` · migration: `npm run db:migrate` (สำรองก่อนเสมอ) ไฟล์ใน `backend/src/migrations/` ต้องรันซ้ำได้
- ชุดตรวจแยกเมื่อ 4101/5181 ถูกใช้: `backend-test` จะได้ 4102 อัตโนมัติ + `frontend-verify` (5182 อ่าน `frontend/.env.verify` → `API_PORT=4102`)
- รัน: ดู `.claude/launch.json` (backend, frontend, backend-test, frontend-test)
- บัญชีทดสอบ (ฐาน `_test`): owner, manager, sales, warehouse, technician, technician2, accountant — รหัสใน `backend/.env.test` (`TEST_PASSWORD`)
- บัญชีจริง: `ADMIN_USERNAME` / `ADMIN_PASSWORD` ใน `backend/.env`

## สถานะล่าสุด
- 2026-11-14: Phase 1–7 เสร็จ — backend เทสต์ 23/23, frontend 18 หน้า 3 ภาษา, sweep 108 หน้าผ่าน, กดทดสอบผ่านหน้าจอ 8 โฟลว์, audit แก้ 3 จุด (ย้อนวันที่, ตัวเลขล้น, ช่างเห็นราคา) รายละเอียดใน `docs/QA_REPORT.md`
- รอเจ้าของตัดสิน: ข้อ "ยังไม่แก้" 6 ข้อใน QA_REPORT, ข้อสมมติ C1–C14, โลโก้/ที่อยู่ร้าน, ชุดสี (แก้ที่ `frontend/src/styles/tokens.css`)
- ยังไม่ทำ: Phase 8 (คู่มือผู้ใช้, สคริปต์สำรองข้อมูล, deploy), migration แยกไฟล์, รายการ "ยังไม่ได้ตรวจ" ใน QA_REPORT
- 2026-11-15: หน้าขาย POS ใหม่ (`/sell`), ชุดสินค้า, ค้นหาหลายคำ+สเปก, นำเข้าสินค้า+ยอดยกมาจาก Excel, ค่าขนส่งใน PO, migration + สคริปต์สำรอง — กฎที่ตัดสิน D1–D11 ใน `BUSINESS_RULES.md`
- 2026-11-15 (2): ราคาสินค้าเป็นบาทได้, จ่าย 2 ทาง (เงินสด / โอน-QR), ทอนหลายสกุล + เศษต่ำกว่า 500 ไม่ทอน — กฎ D12–D15
- 2026-11-15 (3): THB เป็นสกุลฐาน — เรตเก็บประวัติ (หน้าตั้งค่า), ทอนหลายสกุลตาม change_step, client_ref กันรับซ้ำ, คืนเงินตามสกุลที่รับ, รายงานกำไร THB/LAK/USD, เงินสดแยกสกุล + กำไร/ขาดทุนอัตราแลกเปลี่ยน · migration 003 · ผลตรวจ QA_REPORT ข้อ 7 · branch `thb-base`
- 2026-11-15 (4): ตรวจข้อค้างผ่านหน้าจอครบ (แยกจ่าย, รับภายหลัง, คืนเงิน, PO USD, แก้สินค้า, บทบาท, TH/EN) + โหมดรายงาน THB+LAK · เทียบ Master Requirement ใน `docs/MULTI_CURRENCY_CHECKLIST.md`
- รอเจ้าของตัดสิน: รายการข้อ 10 ใน MULTI_CURRENCY_CHECKLIST.md (ภาษีกีบ, บัญชีเงินแยกสกุล, FX realized/บัญชีคู่, ต้นทุนงาน, ค่าปัด E5 ฯลฯ)
- 2026-11-15 (5): บัญชีเงินสด/ธนาคารแยกสกุล + โอน/ฝาก/ถอน/แลกเงิน (กฎ F1–F8, migration 004, เทสต์ 34) · แก้ MoneyInput ช่องกีบพิมพ์จุดแล้วยอดเพี้ยน · branch `cash-accounts` · ผลตรวจ QA_REPORT ข้อ 9
- ก่อนใช้จริงต้องใส่ยอดยกมาของแต่ละบัญชี (การเงิน › บัญชีเงิน) · migration ใหม่ทุกครั้ง: `npm run db:backup` แล้ว `npm run db:migrate`
- 2026-11-15 (6): หน่วยนับจัดการได้ (ຂໍ້ມູນຫຼັກ › ໜ່ວຍນັບ, migration 005), ตัวเลือกสเปกต่อช่อง (สี ฯลฯ), หน้าลูกค้า `/customers/:id` รถ+ประวัติติดตั้ง/ซื้อ กรองตามรถ · เทสต์ 35 · branch `customer-vehicles` · QA_REPORT ข้อ 10
- 2026-11-16: POS รับเงินหน้าเดียว (เงินสด/โอน/QR กฎ E14, ทอนหลายสกุล, แบ่งจ่าย, คีย์ลัด) + Dashboard ธุรกิจ (`GET /dashboard/summary`, ช่วงวันที่, เทียบช่วงก่อน, รับเงินตามวิธี/สกุล, ลูกหนี้/เจ้าหนี้/เงินในบัญชี) · เทสต์ 36 · branch `pos-dashboard` · QA_REPORT ข้อ 11, `docs/POS_DASHBOARD_AUDIT.md`
- 2026-11-16 (2): ธีมมืดทั้งระบบ (เจ้าของเลือกแบบ B) — sidebar/แถบบนใหม่, ค้นหา Ctrl+K, แถบสรุปรายการ, ช่องวันที่ dd/mm/yyyy, Dashboard กราฟ+วงแหวน · หน้าจอเท่านั้น backend ไม่เปลี่ยน · branch `ui-dark` · QA_REPORT ข้อ 12, `docs/UI_UX_AUDIT.md`
- 2026-11-16 (3): สลับธีมสว่าง/มืด, จ่าย 2 ทาง เงินสด/โอน(QR) กฎ E15, แจ้งเตือนกลางบน, ฟอนต์ลาวไม่แตก, หมด≠ใกล้หมด (`stock_status`), รูปตอนสร้างสินค้า, บันทึกการใช้งานภาษาคน, แก้ i18n คีย์ 3 ระดับ · branch `ui-feedback` · QA_REPORT ข้อ 13 (มีรายการรอเจ้าของตัดสิน 4 ข้อ)
- 2026-11-16 (4): กฎ F9 ยอดบัญชีเงินห้ามติดลบ (จ่าย/ทอน/คืน/โอนเกินยอดไม่ได้) · เทสต์ 37 · ฐานจริงต้องใส่ยอดยกมาทุกบัญชีก่อนเริ่มขาย/จ่ายเงิน
- 2026-11-16 (5): รัน migration 001–005 บนฐานจริงแล้ว (สำรอง `backups/tk_autoservice-20261116-1313.sql`) ข้อมูลเดิมครบ · เพิ่มสกุลเงิน 3, บัญชีเงิน 6 (ยอดยกมา 0), หน่วย 5 · ยังไม่มีเรต LAK/USD และยอดยกมา — เจ้าของต้องตั้งก่อนขาย
- 2026-11-16 (6): ชุด A ข้อมูลสินค้า+รายงาน — รถที่ใส่ได้ + ค้นตามรถใน POS, MPN/รหัส supplier, ประกันสินค้า (คัดลอกลงบิล), รายงานแยกหมวด/ยี่ห้อ/ลูกค้า, อายุลูกหนี้, ปุ่ม Excel ทุกรายงาน · migration 006 รันแล้วทั้ง 2 ฐาน (ฐานจริงสำรอง `backups/tk_autoservice-20261116-1638.sql`) · กฎ C15–C17 · เทสต์ 40 · branch `product-data-reports` · QA_REPORT ข้อ 14
- 2026-11-16 (7): ชุด B — DOT/ล็อตตอนรับ (migration 007 รันแล้วเฉพาะฐานทดสอบ), รายงานอายุสต็อก / ประวัติราคาซื้อ / ปิดยอดประจำวัน, งานเกินกำหนดในหน้าใบงาน · กฎ C18–C21 · เทสต์ 41 · branch `set-b-reports` · QA_REPORT ข้อ 15
- ขั้นถัดไป: เจ้าของอนุมัติ migration 007 บนฐานจริง (สำรองก่อน) · ให้เจ้าของลองใช้ชุดทดสอบ (4101/5181) แล้วเก็บข้อแก้ไข จากนั้นทำ Phase 8
