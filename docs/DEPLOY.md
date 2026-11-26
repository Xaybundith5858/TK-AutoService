# ติดตั้งใช้งานจริงที่ร้าน (Phase 8)

แบบที่เตรียมไว้: **คอมเครื่องหลักในร้าน (Windows) เป็นเครื่องแม่** ส่วนเครื่องอื่นในร้าน (แท็บเล็ต มือถือ คอมหน้าร้าน) เปิดผ่าน Wi-Fi/LAN เดียวกัน
โปรแกรมเปิดพอร์ตเดียวคือ `4100` ทั้ง API และหน้าจอ ไม่ต้องเปิด dev server ของหน้าจอแยก

> ยังไม่ได้ติดตั้งจริง ต้องรอเจ้าของตอบคำถาม PD-D1…D5 (หัวข้อ 8) ก่อน

## 1. ภาพรวม

```
เครื่องแม่ (Windows)                         เครื่องอื่นในร้าน
┌──────────────────────────────┐            ┌───────────────────────┐
│ MySQL 8  (localhost:3306)    │            │ เบราว์เซอร์ (Chrome/Edge) │
│ Node.js  backend :4100  ─────┼── LAN ────►│ http://192.168.1.20:4100 │
│   ├ /api/*   = ระบบ          │            └───────────────────────┘
│   ├ /uploads = รูปสินค้า/งาน  │
│   └ /*       = หน้าจอ (dist) │
│ backups\  สำรองทุกวัน → USB  │
└──────────────────────────────┘
```

- `backend/src/app.js` ส่งไฟล์ `frontend/dist` ให้เมื่อมีไฟล์ `dist/index.html` (ปิดได้ด้วย `SERVE_FRONTEND=0`)
- เส้นทาง `/api/*` ที่ไม่มีอยู่จะตอบ 401/404 เป็น JSON ไม่ส่งหน้าเว็บกลับ
- `index.html` ไม่ถูกแคช ส่วนไฟล์ JS/CSS ที่มี hash ในชื่อแคชได้ 30 วัน จึงอัปเดตได้โดยไม่ต้องล้างแคชเบราว์เซอร์
- ใช้ HTTP ธรรมดาใน LAN ได้ (เอา `upgrade-insecure-requests` และ HSTS ออกแล้ว)

## 2. ติดตั้งครั้งแรก

| # | ทำอะไร | หมายเหตุ |
|---|---|---|
| 1 | ติดตั้ง **MySQL 8** (Server + Shell/Client) | ตั้งรหัส root ที่เดายาก จดเก็บไว้ที่ปลอดภัย |
| 2 | ติดตั้ง **Node.js LTS** (20 ขึ้นไป) | เลือก "Add to PATH" |
| 3 | คัดลอกโฟลเดอร์โปรเจกต์ไปไว้ เช่น `C:\TK-AutoService` | ไม่ต้องเอา `node_modules`, `backups`, `uploads/test` |
| 4 | สร้าง `backend\.env` จาก `backend\.env.example` | ดูหัวข้อ 3 |
| 5 | ดับเบิลคลิก `tools\windows\update.cmd` | ติดตั้ง package → สำรอง → migration → build หน้าจอ |
| 6 | ครั้งแรกเท่านั้น: `cd backend` แล้ว `npm run db:init` | สร้างฐาน + บัญชี owner จาก `ADMIN_*` (ถ้าย้ายฐานเดิมมา ใช้ `db:restore` แทน หัวข้อ 6) |
| 7 | ดับเบิลคลิก `tools\windows\start-shop.cmd` | หน้าต่างนี้ต้องเปิดค้างไว้ (ปิด = ระบบหยุด) |
| 8 | เปิด `http://localhost:4100` บนเครื่องแม่ แล้วเข้าสู่ระบบ | เปลี่ยนรหัสผ่าน owner ทันที (เมนูผู้ใช้มุมขวาบน) |
| 9 | ตั้งค่าก่อนเริ่มขาย | เรต LAK/USD, ยอดยกมาทุกบัญชีเงิน, ราคาขายสินค้า, ผู้ใช้ของพนักงาน |

> ข้อ 6 ห้ามรัน `db:init` ซ้ำบนฐานที่มีข้อมูลแล้ว

## 3. ไฟล์ `backend\.env` บนเครื่องร้าน

| ค่า | ใส่อะไร |
|---|---|
| `NODE_ENV` | `production` (start-shop.cmd ตั้งให้อยู่แล้ว) |
| `PORT` | `4100` |
| `TZ` | `Asia/Vientiane` |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` | ของ MySQL เครื่องร้าน |
| `DB_NAME` | `tk_autoservice` (ห้ามลงท้าย `_test`) |
| `JWT_SECRET` | สุ่มยาว 48 ตัวขึ้นไป: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` — ห้ามใช้ค่าเดียวกับเครื่องพัฒนา |
| `JWT_EXPIRES_IN` | `12h` (ล็อกอินใหม่วันละครั้ง) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | ใช้ตอน `db:init` ครั้งแรกเท่านั้น หลังเปลี่ยนรหัสในหน้าจอแล้วลบค่านี้ทิ้งได้ |
| `BACKUP_DIR` (ไม่บังคับ) | โฟลเดอร์สำรอง เช่น `E:\TK-Backup` |
| `BACKUP_KEEP` (ไม่บังคับ) | จำนวนชุดที่เก็บ ค่าตั้งต้น 30 |

ไฟล์ `.env` ห้ามส่งทาง chat/อีเมล และห้ามขึ้น git

## 4. ให้เครื่องอื่นในร้านเปิดได้

1. ตั้ง IP เครื่องแม่ให้คงที่ (ตั้งที่ router: DHCP reservation หรือตั้งใน Windows) เช่น `192.168.1.20`
2. เปิด firewall พอร์ต 4100 เฉพาะเครือข่าย Private — รันใน PowerShell แบบ Administrator:

```powershell
New-NetFirewallRule -DisplayName "TK Auto Service 4100" -Direction Inbound -Protocol TCP -LocalPort 4100 -Profile Private -Action Allow
```

3. ตั้ง Wi-Fi ของร้านใน Windows เป็น "Private network"
4. เครื่องอื่นเปิด `http://192.168.1.20:4100` แล้วบันทึกเป็นบุ๊กมาร์ก/ไอคอนหน้าจอหลัก
5. จอลูกค้า: เปิด `http://192.168.1.20:4100/customer-display` บนจอที่สอง **ของเครื่องเดียวกับหน้าขาย** (ใช้ BroadcastChannel ทำงานในเบราว์เซอร์เดียวกันเท่านั้น)

ห้ามเปิดพอร์ต 4100 ออกอินเทอร์เน็ต (port forward) — ระบบยังไม่มี HTTPS

## 5. เปิดเองเมื่อเปิดเครื่อง + สำรองทุกวัน (Task Scheduler)

ผู้ใช้ตั้งเองที่ Task Scheduler (Windows › Task Scheduler › Create Task):

| งาน | Trigger | Action | ตั้งค่าเพิ่ม |
|---|---|---|---|
| `TK Start` | At log on (ผู้ใช้ร้าน) | `C:\TK-AutoService\tools\windows\start-shop.cmd` | ไม่ต้องติ๊ก "Stop the task if it runs longer than" |
| `TK Backup` | Daily 22:00 | `C:\TK-AutoService\tools\windows\backup-daily.cmd` | "Run whether user is logged on or not", "Run task as soon as possible after a scheduled start is missed" |

- start-shop.cmd เปิดใหม่เองใน 5 วินาทีถ้าโปรแกรมหลุด บันทึกอยู่ที่ `backups\server-log.txt`
- สำรองทุกวันได้ไฟล์ `tk_autoservice-YYYYMMDD-HHmm.sql` + โฟลเดอร์ `uploads-tk_autoservice-…` (รูป) เก็บล่าสุด 30 ชุด ผลอยู่ที่ `backups\backup-log.txt` ถ้าพังจะมีคำว่า `BACKUP FAILED`
- เครื่องปิดตอน 22:00 → สำรองตอนเปิดเครื่องครั้งถัดไป

## 6. สำรองและคืนข้อมูล

**สำรองนอกเครื่อง (สำคัญที่สุด)** — ไฟล์สำรองอยู่ดิสก์เดียวกับฐานข้อมูล ถ้าดิสก์เสีย/โดนขโมยก็หายพร้อมกัน
- ตั้ง `BACKUP_DIR` เป็น USB/ดิสก์ลูกที่สอง หรือ
- อย่างน้อยสัปดาห์ละครั้ง คัดลอกไฟล์ `.sql` ล่าสุด + โฟลเดอร์ `uploads-…` ล่าสุดไปเก็บนอกร้าน

**คำสั่ง (ใน `backend`)**

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run db:backup` | สำรองฐานจริงทันที (ทำก่อนอัปเดตทุกครั้ง — update.cmd ทำให้แล้ว) |
| `npm run backup:daily` | สำรองฐาน + รูป + ลบชุดเก่าเกิน `BACKUP_KEEP` |
| `npm run db:restore -- --file=..\backups\tk_autoservice-YYYYMMDD-HHmm.sql --yes-real` | คืนฐานจริง |
| เพิ่ม `--uploads=..\backups\uploads-tk_autoservice-YYYYMMDD-HHmm` | คืนรูปด้วย |

**คืนข้อมูลทีละขั้น**
1. ปิดหน้าต่าง start-shop.cmd (ระบบไม่ยอมคืนถ้ายังมีโปรแกรมต่อฐานอยู่)
2. รันคำสั่ง `db:restore` ด้านบน — ระบบจะสำรองข้อมูลปัจจุบันเก็บไว้ก่อนเสมอ (ย้อนกลับได้) และรูปเดิมจะย้ายไปโฟลเดอร์ `-before-restore-…` ไม่ลบ
3. `npm run db:migrate` (ไฟล์สำรองเก่ากว่าโปรแกรมจะถูกอัปเดตโครงสร้างให้)
4. เปิด start-shop.cmd แล้วตรวจยอดบัญชีเงินและบิลล่าสุด

ไฟล์ที่ขาดกลางทาง (ไม่มี "Dump completed") ระบบไม่ยอมคืน

## 7. อัปเดตโปรแกรมเวอร์ชันใหม่

1. ปิด start-shop.cmd
2. คัดลอกไฟล์โปรแกรมใหม่ทับ (ยกเว้น `backend\.env`, `backups`, `uploads`)
3. ดับเบิลคลิก `update.cmd` — สำรองก่อน แล้ว migration และ build หน้าจอ หยุดทันทีถ้าขั้นใดผิด
4. เปิด start-shop.cmd → เครื่องอื่นกดรีเฟรชหน้าเว็บหนึ่งครั้ง

## 8. คำถามที่รอเจ้าของ (PD-D)

| # | คำถาม | ค่าแนะนำ |
|---|---|---|
| PD-D1 | ใช้เครื่องไหนเป็นเครื่องแม่? เปิดทั้งวันได้ไหม? มี UPS ไหม? | คอมหน้าร้านที่เปิดทั้งวัน + UPS กันไฟตก |
| PD-D2 | ต้องเปิดดูจากนอกร้าน (บ้าน/มือถือ 4G) ไหม? | ยังไม่เปิด — ถ้าต้องการ ต้องทำ HTTPS + VPN (เช่น Tailscale) หรือย้ายขึ้น server เช่า เป็นงานแยก |
| PD-D3 | เก็บไฟล์สำรองนอกเครื่องที่ไหน? ใครรับผิดชอบ? | USB ประจำร้าน + คัดลอกกลับบ้านทุกสัปดาห์ โดยเจ้าของ |
| PD-D4 | เวลาสำรองประจำวัน | 22:00 หลังปิดร้าน |
| PD-D5 | ย้ายข้อมูลจากเครื่องพัฒนาไปเครื่องร้าน หรือเริ่มฐานใหม่? | ย้ายฐานจริงปัจจุบัน (มีสินค้า Profender 36 รายการ + PO-2026-00001) ด้วย `db:backup` → `db:restore` |

## 9. ตรวจหลังติดตั้ง (checklist)

- [ ] `http://localhost:4100/api/health` ตอบ `"ok":true`, `"test":false` และ `missing_tables` ว่าง
- [ ] เครื่องอื่นในร้านเปิดหน้าเข้าสู่ระบบได้ ฟอนต์ลาวไม่แตก
- [ ] ถ่าย/อัปโหลดรูปสินค้าแล้วเห็นรูป
- [ ] ปิด start-shop.cmd แล้วเปิดใหม่ ข้อมูลยังอยู่
- [ ] รัน backup-daily.cmd หนึ่งครั้ง มีไฟล์ `.sql` และ `backup-log.txt` เขียนว่า `backup done`
- [ ] ทดลองคืนไฟล์สำรองลงฐานทดสอบ: `npm run db:restore:test -- --file=...` สำเร็จ
- [ ] พิมพ์ใบเสร็จ 80mm และเอกสาร A4 จากเครื่องหน้าร้าน
