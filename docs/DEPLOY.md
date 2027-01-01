# ติดตั้งใช้งานจริงที่ร้าน (Phase 8)

แบบที่เตรียมไว้: **คอมเครื่องหลักในร้าน (Windows) เป็นเครื่องแม่** ส่วนเครื่องอื่นในร้าน (แท็บเล็ต มือถือ คอมหน้าร้าน) เปิดผ่าน Wi-Fi/LAN เดียวกัน
โปรแกรมเปิดพอร์ตเดียวคือ `4100` ทั้ง API และหน้าจอ ไม่ต้องเปิด dev server ของหน้าจอแยก

> **2026-12-20 เจ้าของเปลี่ยนเป็น cloud server (หัวข้อ 11)** · เดิม: เจ้าของเลือกค่าแนะนำ PD-D1…D5 ทั้งหมด (2026-11-26, หัวข้อ 8) · เครื่องมือติดตั้งพร้อมและซ้อมติดตั้งบนเครื่องพัฒนาแล้ว · การติดตั้งบนเครื่องร้านต้องทำที่เครื่องนั้น (หัวข้อ 2)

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

**ที่เครื่องพัฒนา** — สร้างชุดติดตั้ง (โปรแกรมจาก commit ล่าสุด + ข้อมูลจริงตอนนี้ + รูป):

```powershell
powershell -ExecutionPolicy Bypass -File tools\windows\make-package.ps1
```

สร้าง **หลังทดสอบเสร็จและตั้งข้อมูลฐานจริงครบแล้วเท่านั้น** (ราคาขาย, เรต, ยอดยกมา, ผู้ใช้) — ได้ `backups\package\TK-AutoService-YYYYMMDD-HHmm.zip` — มีข้อมูลร้านจริง คัดลอกด้วย USB เท่านั้น ไม่ส่งทาง chat/อีเมล
หลังสร้างชุดติดตั้งแล้ว **ห้ามขาย/บันทึกบนเครื่องพัฒนาอีก** (ข้อมูลจะไม่ตามไปเครื่องร้าน) ถ้าจำเป็นให้สร้างชุดใหม่

**ที่เครื่องร้าน**

| # | ทำอะไร | หมายเหตุ |
|---|---|---|
| 1 | ติดตั้ง **MySQL 8.0** (Server) | ตั้งรหัส root ที่เดายาก จดเก็บไว้ที่ปลอดภัย |
| 2 | ติดตั้ง **Node.js LTS** (20 ขึ้นไป) | เลือก "Add to PATH" |
| 3 | แตกไฟล์ zip ไปที่ `C:\TK-AutoService` | ได้โฟลเดอร์ `backend`, `frontend`, `tools`, `docs`, `transfer` |
| 4 | เปิด PowerShell แบบ **Run as Administrator** แล้วรัน `setup-shop.ps1` (ด้านล่าง) | สร้าง `backend\.env` (ถามรหัส MySQL, สุ่ม JWT_SECRET), เปิด firewall 4100 เฉพาะ Private, ตั้ง Task Scheduler "TK Start" + "TK Backup" 22:00, ตั้งสำเนา USB, บอก IP เครื่อง |
| 5 | ดับเบิลคลิก `tools\windows\first-install.cmd` | ติดตั้ง package → คืนข้อมูลจาก `transfer` → สำรอง → migration → build หน้าจอ · **มีฐานอยู่แล้ว = ไม่ทำ** (กันทับข้อมูลร้าน) |
| 6 | ดับเบิลคลิก `tools\windows\start-shop.cmd` (ครั้งต่อไปเปิดเองเมื่อ log on) | หน้าต่างนี้ต้องเปิดค้างไว้ (ปิด = ระบบหยุด) |
| 7 | เปิด `http://localhost:4100` แล้วเข้าสู่ระบบด้วยบัญชีเดิมของฐานจริง | เปลี่ยนรหัสผ่านทันที (เมนูผู้ใช้มุมขวาบน) |
| 8 | ตั้ง IP คงที่ที่ router + ตั้ง Wi-Fi ร้านเป็น Private network | เครื่องอื่นเปิด `http://<IP>:4100` |
| 9 | ดับเบิลคลิก `backup-daily.cmd` หนึ่งครั้ง | `backups\backup-log.txt` ต้องมี `backup done` (และ `copy ok` ถ้าเสียบ USB) |
| 10 | ตั้งค่าก่อนเริ่มขาย | เรต LAK/USD, ยอดยกมาทุกบัญชีเงิน, ราคาขายสินค้า (Profender 36 รายการยังเป็น 0), ผู้ใช้ของพนักงาน |

```powershell
powershell -ExecutionPolicy Bypass -File C:\TK-AutoService\tools\windows\setup-shop.ps1 -UsbDir E:\TK-Backup
```

- เปลี่ยน `E:` เป็นอักษรไดรฟ์ USB จริง · ลองดูก่อนโดยไม่เปลี่ยนอะไร: เติม `-DryRun`
- เริ่มฐานใหม่แทนการย้ายข้อมูล (ไม่ใช่ค่าที่เลือก): ข้ามข้อ 5 แล้วรัน `npm ci --omit=dev` + `npm run db:init` ใน `backend` แล้ว `update.cmd`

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
| `BACKUP_DIR` (ไม่บังคับ) | โฟลเดอร์สำรองหลัก ไม่ตั้ง = `backups` ในโปรเจกต์ |
| `BACKUP_COPY_DIR` (setup-shop ตั้งให้) | สำเนาที่สอง เช่น `E:\TK-Backup` (USB) · ไม่ได้เสียบ = ข้ามพร้อม `WARN` ในบันทึก สำรองหลักยังสำเร็จ |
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

`setup-shop.ps1` ตั้งให้ (ตั้งเองได้ที่ Windows › Task Scheduler ถ้าไม่ใช้สคริปต์):

| งาน | Trigger | Action | ตั้งค่า |
|---|---|---|---|
| `TK Start` | At log on (ผู้ใช้ที่รันสคริปต์) | `tools\windows\start-shop.cmd` | ไม่จำกัดเวลา |
| `TK Backup` | Daily 22:00 | `tools\windows\backup-daily.cmd` | รันด้วย SYSTEM (ไม่ต้อง log on), เครื่องปิดตอน 22:00 = รันทันทีเมื่อเปิดเครื่อง |

ให้ Windows ล็อกอินผู้ใช้ร้านอัตโนมัติ และตั้ง Power › ไม่ให้ sleep เมื่อเสียบไฟ (ตั้งเองที่เครื่อง)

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

## 8. ค่าที่เจ้าของเลือก (PD-D, 2026-11-26: ใช้ค่าแนะนำทั้งหมด)

| # | เรื่อง | ที่ตัดสิน | ทำแล้วในเครื่องมือ |
|---|---|---|---|
| PD-D1 | เครื่องแม่ | คอมหน้าร้านที่เปิดทั้งวัน + UPS กันไฟตก | ติดตั้งทั้งหมดบนเครื่องนี้ · UPS เจ้าของจัดหา |
| PD-D2 | เปิดจากนอกร้าน | ยังไม่เปิด (ใช้ใน LAN เท่านั้น) | firewall เปิด 4100 เฉพาะ Private ไม่มี port forward · ถ้าต้องการภายหลัง = งานแยก (HTTPS + VPN) |
| PD-D3 | สำรองนอกเครื่อง | USB ประจำร้าน + เจ้าของคัดลอกกลับบ้านทุกสัปดาห์ | `BACKUP_COPY_DIR` คัดลอกทุกวันไป USB อัตโนมัติ (เก็บ 30 ชุดเหมือนกัน) · การนำ USB กลับบ้านเจ้าของทำเอง |
| PD-D4 | เวลาสำรอง | 22:00 | งาน `TK Backup` 22:00 + รันย้อนเมื่อเปิดเครื่อง |
| PD-D5 | ข้อมูลเริ่มต้น | ย้ายฐานจริงปัจจุบันไปเครื่องร้าน | `make-package.ps1` → `first-install.cmd` |

## 9. ตรวจหลังติดตั้ง (checklist)

- [ ] `http://localhost:4100/api/health` ตอบ `"ok":true`, `"test":false` และ `missing_tables` ว่าง
- [ ] เครื่องอื่นในร้านเปิดหน้าเข้าสู่ระบบได้ ฟอนต์ลาวไม่แตก
- [ ] ถ่าย/อัปโหลดรูปสินค้าแล้วเห็นรูป
- [ ] ปิด start-shop.cmd แล้วเปิดใหม่ ข้อมูลยังอยู่
- [ ] รัน backup-daily.cmd หนึ่งครั้ง มีไฟล์ `.sql` และ `backup-log.txt` เขียนว่า `backup done`
- [ ] ทดลองคืนไฟล์สำรองลงฐานทดสอบ: `npm run db:restore:test -- --file=...` สำเร็จ
- [ ] พิมพ์ใบเสร็จ 80mm และเอกสาร A4 จากเครื่องหน้าร้าน

## 10. ความปลอดภัยของเครื่องร้าน (security audit 2026-11-27)

ผลตรวจเต็มอยู่ที่ `docs/security/SECURITY_AUDIT_REPORT.md`

| เรื่อง | ทำอย่างไร |
|---|---|
| บัญชี MySQL (SEC-07) | รัน `setup-shop.ps1 -CreateDbUser` → สร้าง `tk_app@localhost` สิทธิ์เฉพาะฐาน `tk_autoservice` (ไม่มี DROP / GRANT / ฐานอื่น) และเปลี่ยน `DB_USER` ใน `backend\.env` เป็น `tk_app` · `root` เก็บไว้ใช้คืนข้อมูลเท่านั้น: เปิด PowerShell แล้ว `$env:DB_USER='root'; $env:DB_PASSWORD='<รหัส root>'; npm run db:restore -- --file=... --yes-real` |
| `.env` และ `backups\` (SEC-09) | `setup-shop.ps1` ตั้งสิทธิ์ให้อ่านได้เฉพาะ Administrators, SYSTEM และผู้ใช้ที่ติดตั้ง · USB สำรองควรเปิด BitLocker To Go และเก็บในที่ล็อกได้ · ห้ามส่งไฟล์ `.sql` / ชุดติดตั้งทางแชตหรืออีเมล |
| เครือข่าย (SEC-08) | ร้านใช้ HTTP ใน LAN: เครื่องหน้าร้านต่อสาย LAN หรือ Wi-Fi ของพนักงานที่ตั้งรหัส WPA2/WPA3 (ไม่ใช่ Wi-Fi ลูกค้า) · ตั้งเครือข่ายเป็น Private (firewall เปิดพอร์ต 4100 เฉพาะ Private) · ห้าม forward พอร์ต 4100 / 3306 ออกอินเทอร์เน็ต · ถ้าจะเปิดใช้จากนอกร้าน ใช้แบบ cloud หัวข้อ 11 (HTTPS) |
| รหัสผ่าน (SEC-15) | รหัสใหม่ ≥ 8 ตัว มีตัวอักษรและตัวเลข · เปลี่ยนรหัส owner จากค่าตั้งต้นหลังติดตั้ง · พนักงานแต่ละคนใช้บัญชีตัวเอง (บันทึกการใช้งานผูกกับคน) |
| `NODE_ENV` / `JWT_SECRET` | `production` และสุ่มใหม่ต่อเครื่อง (setup-shop.ps1 ทำให้) — ห้ามคัดลอก `.env` จากเครื่องพัฒนา |

## 11. Cloud server (Linux, ผ่านอินเทอร์เน็ต) — เจ้าของเลือก 2026-12-20

เจ้าของเลือกเช่า cloud server แยกเครื่องสำหรับร้าน TK (ไม่ใช้เครื่องร้านเป็นเครื่องแม่) แบบเดียวกับระบบน้ำดื่ม (`Water-Production-Plant/docs/DEPLOY_GUIDE.md`) · หัวข้อ 2–10 ยังใช้ได้ถ้าวันหนึ่งกลับไปใช้เครื่องร้าน

```
มือถือ / คอมในร้าน ──HTTPS 443──> Caddy (ใบรับรองฟรี) ──> backend Node 127.0.0.1:4100 ──> MySQL 127.0.0.1:3306
```

**ต่างจากเครื่องร้าน**
- อินเทอร์เน็ตร้านล่ม = ขายไม่ได้ → เตรียมเน็ตสำรอง (hotspot มือถือ)
- ไม่มี USB / Task Scheduler / `*.cmd` / `setup-shop.ps1` / `make-package.ps1` → ใช้ cron + คัดลอกไฟล์สำรองออกนอก server เอง
- จอลูกค้า `/customer-display` ยังต้องเปิดบนเครื่องเดียวกับหน้าขาย (BroadcastChannel)
- ค่าใน `backend/.env` เพิ่ม (โค้ดรองรับแล้ว 2026-12-20, ไม่ตั้ง = แบบเดิมในร้าน):

| ค่า | ใส่ | ทำไม |
|---|---|---|
| `NODE_ENV` | `production` | `JWT_SECRET` สั้นกว่า 32 ตัว = ไม่ยอมเปิด |
| `HOST` | `127.0.0.1` | ต่อ 4100 ได้จากในเครื่องเท่านั้น ข้างนอกผ่าน Caddy |
| `TRUST_PROXY` | `loopback` | เห็น IP จริงของผู้ใช้ — ไม่ตั้ง = ทุกคนเป็น IP เดียว ตัวกันเดารหัสล็อกทั้งร้านพร้อมกัน |
| `HTTPS_ONLY` | `1` | HSTS + upgrade-insecure-requests |
| `CORS_ORIGIN` | `https://<ชื่อเว็บ>` | ต้องมี `https://` ไม่มี `/` ท้าย |
| `TZ` | `Asia/Vientiane` | เวลาเอกสาร/ชื่อไฟล์สำรอง |
| `BACKUP_KEEP` | `30` | เก็บกี่ชุดบน server |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `owner` / รหัสชั่วคราว | ใช้ครั้งเดียวตอน `db:init` สร้างผู้ใช้ owner (≥ 8 ตัว มีตัวอักษร+ตัวเลข) · เข้าแล้วเปลี่ยนรหัสทันที |

### ข้อมูลเริ่มต้น: ฐานว่างบน server (เจ้าของเลือก 2026-12-20)
- server เริ่มจาก `npm run db:init` (ข้อมูลตั้งต้นตามร้านจริง profile `shop`: หมวด 11 (ไม่มีเครื่องเสียง/กล้อง/ผ้าเบรก), หน่วย, บริการ 14 (ปั๊ม/หัวฉีด 8 ราคา 0 ต้องตั้งก่อนรับงาน), สกุลเงิน 3, บัญชีเงิน 6, คลังหลัก, ประเภทงาน 6 (ช่วงล่าง, ปั๊มและหัวฉีด, ล้อ/ยาง, ไฟ/LED, 4x4, อื่น ๆ) + ข้อ QC/ปัญหา, ไม่มีใบตรวจรถฟรี, owner) แล้วเจ้าของใส่ข้อมูลจริงบน server เอง · `--profile=full` = ชุดเดิมสำหรับเทสต์เท่านั้น
- **ไม่ย้ายฐานจริงจากเครื่องพัฒนา** และไม่ลบ — ฐาน `tk_autoservice` บนเครื่องพัฒนาเก็บไว้ดูย้อนหลัง (Profender 36 + PO-2026-00001 ที่ยังไม่รับของ)
- สินค้า Profender 36 รายการ: นำเข้าไฟล์ supplier `supplier-files/Profender/2-นำเข้าระบบ/PROFENDER-SOLV26111694.xlsx` บน server แล้วสร้าง PO ใหม่ตอนสั่ง/รับของจริง
- ลำดับตั้งข้อมูลบน server: ข้อมูลร้าน + บัญชีธนาคาร/รูป QR + เรต LAK/USD → ยอดยกมาบัญชีเงิน (ตรงเงินจริงวันเริ่ม) → สินค้า/PO/รับของ (ค่าขนส่ง) → ราคาขาย + ราคาบริการ → ผู้ใช้พนักงาน
- ถ้าวันหน้าต้องย้ายฐานที่มีข้อมูล: `backup:daily` ที่เครื่องต้นทาง → `scp` ไฟล์ .sql + โฟลเดอร์ uploads → `npm run db:restore -- --file=… --uploads=… --yes-real` → `npm run db:migrate` (ไฟล์มีข้อมูลร้านจริง ห้ามส่งทางแชต/อีเมล)

### ขั้นตอนบน server (Ubuntu 24.04, 1 core / 2 GB พอ)
| # | ทำอะไร | คำสั่ง |
|---|---|---|
| 1 | เวลา + firewall | `timedatectl set-timezone Asia/Vientiane` · `ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable` (**allow SSH ก่อน enable**) + security group ของ cloud เปิด 22/80/443 เท่านั้น |
| 2 | ลงโปรแกรม | MySQL 8 (`bind-address = 127.0.0.1`), Node.js LTS 20+, `apt-get install -y caddy`, `npm i -g pm2` |
| 3 | ฐาน + user | `sudo mysql` แล้ว `CREATE DATABASE tk_autoservice CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE USER 'tk_app'@'localhost' IDENTIFIED BY '<สุ่ม>'; GRANT ALL ON tk_autoservice.* TO 'tk_app'@'localhost'; GRANT PROCESS ON *.* TO 'tk_app'@'localhost';` · สิทธิ์เฉพาะฐานนี้ (คืนข้อมูล = DROP/CREATE ฐานนี้ได้) · PROCESS ให้ `mysqldump` และตัวเช็กการเชื่อมต่อตอนคืนข้อมูล · root ของ MySQL บน Ubuntu ล็อกอินผ่าน `sudo mysql` เท่านั้น (ไม่ใช้กับโปรแกรม) |
| 4 | โค้ด | `git clone` ไปที่ `/opt/tk-autoservice` (repo private ต้องมี deploy key อ่านอย่างเดียว) หรือ `git archive` แบบระบบน้ำดื่ม |
| 5 | `.env` | สร้างบน server จาก `backend/.env.example` + ค่าตารางด้านบน · `JWT_SECRET=$(openssl rand -hex 32)` · `chmod 600 backend/.env` · ห้ามคัดลอก `.env` จากเครื่องพัฒนา |
| 6 | ติดตั้ง | `cd backend && npm ci --omit=dev` · `cd ../frontend && npm ci && npm run build` |
| 7 | ฐานเริ่มต้น | `cd /opt/tk-autoservice/backend && npm run db:init` (ฐานว่าง → ตาราง + ข้อมูลตั้งต้น + owner จาก `ADMIN_*` + บันทึก migration ครบ) · ลบ `ADMIN_PASSWORD` ออกจาก `.env` หลังเข้าระบบและเปลี่ยนรหัสแล้ว |
| 8 | เปิดแอป | `pm2 start src/server.js --name tk-autoservice --cwd /opt/tk-autoservice/backend; pm2 save; pm2 startup` |
| 9 | HTTPS | `/etc/caddy/Caddyfile`: `<ip-ขีด>.sslip.io { encode gzip; reverse_proxy 127.0.0.1:4100 }` (มีโดเมนใช้ชื่อโดเมน) → `systemctl reload caddy` |
| 10 | สำรองทุกวัน | crontab `0 22 * * * cd /opt/tk-autoservice/backend && /usr/bin/npm run backup:daily >> /var/log/tk-backup.log 2>&1` · ลองรันหนึ่งครั้ง · **คัดลอกออกนอก server ทุกสัปดาห์** `scp -r root@<IP>:/opt/tk-autoservice/backups ./tk-backups` (server หาย = สำรองบน server หายด้วย) |
| 11 | ตรวจ | `curl -s https://<ชื่อ>/api/health` = `"ok":true,"test":false,"missing_tables":0` · `http://<IP>` ส่งต่อเป็น https · พอร์ต 4100/3306 จากข้างนอกต่อไม่ได้ · เปิดหน้าเข้าสู่ระบบจากมือถือ 4G · รูปสินค้าขึ้น · ล็อกอินผิด 20 ครั้งจากเครื่องเดียว เครื่องอื่นยังเข้าได้ (TRUST_PROXY ถูก) |
| 12 | เจ้าของทำเอง | เปลี่ยนรหัส owner ทันที (เมนูผู้ใช้มุมขวาบน) · รหัสจริงไม่ผ่านคนอื่น |

### อัปเดตเวอร์ชัน
```
# เครื่องพัฒนา: npm test ผ่าน → merge → push
cd /opt/tk-autoservice/backend && npm run db:backup     # สำรองก่อนทุกครั้ง
cd /opt/tk-autoservice && git pull
cd backend && npm ci --omit=dev && npm run db:migrate
cd ../frontend && npm ci && npm run build
pm2 restart tk-autoservice && curl -s https://<ชื่อ>/api/health
```
- บรรทัดไหน error ให้หยุด ดูสาเหตุ `pm2 logs tk-autoservice --lines 50` · `missing_tables` ไม่เป็น 0 = ลืม `db:migrate`
- ไม่แก้โค้ดบน server · server เป็นข้อมูลจริง อ่านได้ ห้ามเขียนทดสอบ

### คำตอบเจ้าของ (PD-C, 2026-12-20)
- PD-C1 ชื่อเว็บ: **โดเมนร้าน ใส่ภายหลัง** → เริ่มด้วย `<ip-ขีด>.sslip.io` ได้ก่อน ได้โดเมนแล้วแก้ชื่อใน Caddyfile + `CORS_ORIGIN` แล้ว `systemctl reload caddy` + `pm2 restart tk-autoservice`
- PD-C2 repo: **public แล้ว** → server ใช้ `git clone https://github.com/Xaybundith5858/TK-AutoService.git` ไม่ต้องมี deploy key · ตรวจแล้ว 2026-12-20: ไม่มี `.env` / `.sql` / รหัสผ่านจริงในไฟล์หรือประวัติ git · ห้าม commit `.env`, `backups/`, `uploads/`, ไฟล์ข้อมูลลูกค้า
- PD-C3 IP + SSH: **ยังไม่ได้เช่า** (กำลังคุยราคา) — ได้แล้วเริ่มขั้นตอนบน server ข้อ 1
- PD-C4 ข้อมูลเริ่มต้น: **ฐานว่างบน server** แล้วใส่ข้อมูลจริงบน server (ไม่ย้าย/ไม่ลบฐานเครื่องพัฒนา)

