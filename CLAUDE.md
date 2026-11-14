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
- เงินฐานคือ LAK จำนวนเต็ม (BIGINT) ห้ามใช้ float; ยอดสกุลอื่น (THB, USD) เก็บ DECIMAL(18,2) + อัตราแลกเปลี่ยน ณ วันทำรายการ
- ต้นทุนสินค้าแบบ FIFO ตามล็อต; ต้นทุนล็อต = ราคาซื้อ + ค่าใช้จ่ายนำเข้าที่กระจายแล้ว
- stock เปลี่ยนผ่าน `stock_movements` เท่านั้น ห้าม update ยอดคงเหลือตรง ๆ
- เอกสารที่กระทบเงินหรือ stock ต้องอยู่ใน DB transaction และห้ามลบ ใช้การยกเลิก (void) พร้อมบันทึกผู้ทำ
- หน้าจอ 3 ภาษา: ลาว (หลัก), ไทย, อังกฤษ ฟอนต์ Phetsarath OT
- เขียนทดสอบบนฐาน `_test` เท่านั้น

## เอกสาร
- `docs/SYSTEM_DESIGN.md` — สรุป requirement, โมดูล, ERD, phase, คำถามที่รอเจ้าของ
- `docs/BUSINESS_RULES.md` — กฎที่เจ้าของยืนยันแล้ว (ยังไม่สร้าง)

## คำสั่ง
- สร้างฐาน: `cd backend && npm run db:init` (จริง) / `npm run db:init:test` (ทดสอบ ล้างแล้วสร้างใหม่)
- เทสต์ backend: `cd backend && npm test` (รันบนฐาน `_test` เท่านั้น 21 เทสต์)
- รัน: ดู `.claude/launch.json` (backend, frontend, backend-test, frontend-test)
- บัญชีทดสอบ (ฐาน `_test`): owner, manager, sales, warehouse, technician, technician2, accountant — รหัสใน `backend/.env.test` (`TEST_PASSWORD`)
- บัญชีจริง: `ADMIN_USERNAME` / `ADMIN_PASSWORD` ใน `backend/.env`

## สถานะล่าสุด
- 2026-11-14: Phase 1-4 เสร็จ — backend ครบทุกโมดูล (เทสต์ 21/21), frontend ครบ 18 หน้า 3 ภาษา, sweep 72 หน้าไม่มี error, ทดสอบขายผ่านหน้าจอบนชุดทดสอบผ่าน
- ยังไม่ทำ: ดูภาพจริงครบทุกหน้า/ทุก dialog, ทดสอบกดผ่านหน้าจอของจัดซื้อ-ใบงาน-คลัง-การเงิน, `docs/DESIGN_SYSTEM.md`, `docs/QA_REPORT.md`, Phase 7 audit (skill `auditing-business-system`), Phase 8 คู่มือ/สำรองข้อมูล/deploy
- ขั้นถัดไป: ตรวจหน้าจอที่เหลือด้วย skill `verifying-web-ui` บนชุดทดสอบ (4101/5181) แล้วทำ Phase 7
