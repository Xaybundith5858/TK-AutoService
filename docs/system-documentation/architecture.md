# 2. สถาปัตยกรรม

![Architecture](../assets/diagrams/architecture.png)

## เทคโนโลยี

| ชั้น | ใช้ | ที่อยู่ |
|---|---|---|
| หน้าจอ | Vue 3, Vuetify 3, Vite, Pinia, Vue Router, vue-i18n (dict 3 ภาษา) | `frontend/` |
| API | Node.js 20+, Express (MVC: routes → controllers → services → models) | `backend/src/` |
| ORM / ฐาน | Sequelize, MySQL 8 (InnoDB, utf8mb4) | `backend/src/models/index.js` |
| ความปลอดภัย | helmet (CSP), express-rate-limit, JWT, bcryptjs | `backend/src/app.js`, `middleware/index.js` |
| ทดสอบ | Node test runner (71 เทสต์ บนฐาน `_test`), Playwright E2E (Edge) | `backend/tests/`, `frontend/e2e/` |
| เอกสาร | Playwright + mermaid + PyMuPDF | `tools/docs/` |

## โครงสร้างโฟลเดอร์

```
backend/src/
  app.js              Express + helmet + ส่ง frontend/dist (พอร์ตเดียว 4100)
  server.js           เปิดพอร์ต, ตรวจฐาน
  routes/index.js     ทุก API + สิทธิ์ need()/needAll()
  middleware/         auth (JWT + password version), upload (JPG/PNG/WEBP ≤ 5 MB), hideCost/hidePrices, error handler
  controllers/        masterController (ข้อมูลหลัก), operationController (เอกสาร)
  services/           กฎธุรกิจ: sales, jobService, repairEstimate, repairClose, checkService, purchase, stock (FIFO),
                      account (บัญชีเงิน), finance, report, dashboard, accountantPack, productMaster, catalog
  models/index.js     72 ตาราง
  migrations/001–023  รันซ้ำได้ (npm run db:migrate)
  scripts/            initDb, migrate, backup, backupDaily, restore
  config/             env, permissions (บทบาท), hardware (ค่าอุปกรณ์หน้าร้าน)
frontend/src/
  views/              หน้าจอ 28 เส้นทาง
  components/         CrudTable, ListTable, MoneyInput, PrintDoc, charts/, help/
  help/               ศูนย์ช่วยเหลือ: index.js (โมดูล/การจับคู่หน้า) + content/*.js (28 บทความ 3 ภาษา)
  i18n/dict.js        คำแปล [ลาว, ไทย, อังกฤษ]
  styles/tokens.css   สีธีมมืด/สว่าง
tools/windows/        ติดตั้ง/สำรอง/อัปเดตที่ร้าน (.cmd, .ps1)
tools/docs/           สร้างภาพหน้าจอ คู่มือ PDF เอกสารระบบ สไลด์
```

## การทำงานของคำขอหนึ่งครั้ง

1. เบราว์เซอร์ส่ง `Authorization: Bearer <JWT>` (เก็บใน localStorage `tk_token`, อายุตาม `JWT_EXPIRES_IN` ค่าแนะนำ 12h)
2. `auth` โหลดผู้ใช้จากฐานทุกครั้ง: บัญชีปิด = 401, รหัสผ่านเปลี่ยนแล้ว (`pv` ไม่ตรง) = 401 — บทบาทใหม่มีผลทันที
3. `need('perm')` ตรวจสิทธิ์ตาม `config/permissions.js` — ไม่ผ่าน = 403
4. controller เรียก service — เอกสารที่กระทบเงิน/สต็อกทำใน `sequelize.transaction()` เดียว ล็อกแถว (`lockOrder` ฯลฯ) กันบันทึกพร้อมกัน
5. ผลลัพธ์ผ่าน `hideCost` / `hidePrices` ตัดช่องต้นทุน/ราคาซื้อสำหรับบทบาทที่ไม่มีสิทธิ์
6. ข้อผิดพลาดตอบรูปแบบเดียว `{ error: { code, message } }` หน้าจอแสดงข้อความให้เห็น (ไม่เงียบ)

## เลขเอกสาร

`doc_sequences` ออกเลขต่อปีต่อชนิด เช่น `SO-2026-00001`
SO บิลขาย · QT ใบเสนอราคา · JOB ใบงานติดตั้ง · RP งานซ่อม · PO ใบสั่งซื้อ · GR ใบรับของ · SP จ่าย supplier · RT คืน supplier · SF เงินคืนจาก supplier · DN ส่งของ · SR/RF คืนสินค้า/คืนเงินลูกค้า · TRF โอนเงิน · TF โอนสต็อก · TX รายการเงิน · OPN ยอดยกมา · SET ชุดสินค้า

## หน้าจอทำงานแบบไหน

- หน้าจอทั้งหมดเป็น SPA ที่ backend ส่งจาก `frontend/dist` · `index.html` ไม่แคช ไฟล์ที่มี hash แคช 30 วัน
- ถ้า backend ยังไม่พร้อม หน้าจอแสดง "ລະບົບຍັງບໍ່ພ້ອມ" และลองใหม่ ไม่ออกจากระบบ
- `/api/health` บอกชื่อฐาน, เป็นฐานทดสอบหรือไม่ และตารางที่ขาด
