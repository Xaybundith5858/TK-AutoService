# TK Auto Service — Security Audit Report

วันที่: 2026-11-27 · branch `security-hardening` (แตกจาก `repair-qc` 6f5f10f) · ผู้ตรวจ: Claude (session security audit)
สถานะ: **รอบ 1 Audit → รอบ 2 แก้ (เจ้าของอนุมัติทุกข้อ) → รอบ 3 ตรวจซ้ำอิสระ เสร็จครบ**

> รายงานนี้**ไม่ได้รับรองว่าระบบปลอดภัย 100%** — เป็นผลจากการอ่านโค้ดจริงและยิง API จริงบนฐานทิ้ง ณ วันที่ตรวจ ช่องโหว่ที่ยังไม่มีใครรู้จัก และการตั้งค่าเครื่องร้านจริง อยู่นอกขอบเขตที่ยืนยันได้

---

## A. Executive summary

| ระดับ | พบรอบ 1 | แก้ในโค้ด (รอบ 2) | ส่งเป็นสคริปต์/คู่มือ (ยังไม่ได้ทำบนเครื่องร้าน) | เลื่อน |
|---|---|---|---|---|
| CRITICAL | 0 | — | — | — |
| HIGH | 1 (SEC-01) | 1 | — | — |
| MEDIUM | 9 (SEC-02…10) | 6 (SEC-02, 03, 04, 05, 06, 10) | 3 (SEC-07, 08, 09) | — |
| LOW | 7 (SEC-11…17) | 7 (SEC-16 แก้บางส่วน) | — | vite/esbuild (dev server) |
| INFO | 9 | — | — | ตามออกแบบ |

ผลทดสอบสุดท้าย (รอบ 3, ฐานทิ้งทุกชุด):

| ชุด | ผล |
|---|---|
| `backend/tests/security.test.js` (probe ความปลอดภัย) | **119/119 PASS** (รอบ 1: 76/90 — 14 FAIL = ช่องโหว่) |
| `npm test` (`api.test.js`, เทสต์ธุรกิจ) | **71/71 PASS** |
| `backend/tests/audit.test.js` (probe audit เดิม — เงิน/สถานะ/race) | **109/109 PASS** |
| `npm run build` (frontend, vue-i18n 11) | ผ่าน · ไม่มี source map ใน `dist` |
| Playwright E2E (Edge, หน้าจอจริง ฝ่ายซื้อ + งานซ่อม + หน้าขาย POS) | **11/11 PASS** ติดกัน 4 รอบ |

ภาพรวม:
- **ด่านล็อกอินและสิทธิ์**: 207 route ไม่มี token = 401 · JWT ปลอม/alg none/หมดอายุ/ไม่มี `pv` = 401 · auditor ผ่านด่านเขียน 0 route · บัญชีปิด = token ตายทันที
- **เงินและ stock**: backend คิดราคา/ยอดเองทั้งหมด (ค่า total/paid/amount_thb/exchange_rate จาก client ถูกทิ้ง) · race ส่งของ/รับของ/ขายตัวสุดท้าย/รับเงิน ไม่ซ้ำและ stock ไม่ติดลบ · ตอนนี้จ่าย supplier และค่าใช้จ่ายกันส่งซ้ำแล้ว
- **SQL injection: ไม่พบ** · **Secrets ไม่หลุด** (git 117 commit, `dist`, `docs`, `tools`)
- **ปิดแล้ว**: ระดับราคาลูกค้า/วงเงินเชื่อ/ราคาขาย/ประกัน ต้องมีสิทธิ์ผู้อนุมัติ, ต้นทุนและยอดเงินไม่รั่วไปบทบาทที่ไม่ควรเห็น, กดจ่ายซ้ำ, query object 500, ไฟล์ปลอมนามสกุลรูป, health บอกชื่อฐาน, เดาชื่อผู้ใช้จากเวลา, รหัสผ่านอ่อน, เบอร์ลูกค้าในมุมมองช่าง
- **ยังเหลือ (ต้องทำตอนติดตั้งร้าน)**: เปลี่ยน MySQL จาก root เป็น `tk_app`, จำกัดสิทธิ์โฟลเดอร์สำรอง, ใช้ LAN ปิด (HTTP ในร้าน) — มีสคริปต์และคู่มือแล้วใน `setup-shop.ps1` / `docs/DEPLOY.md` หัวข้อ 10

## B. Vulnerability register

ผลยืนยัน = เคสใน `backend/tests/security.test.js` (รอบ 1 FAIL → รอบ 3 PASS) เว้นที่ระบุ

| ID | ระดับ | ประเภท | โมดูล / ไฟล์ | Endpoint | รายละเอียด | สถานการณ์โจมตี | ผลกระทบธุรกิจ | สิ่งที่แก้ | ผลยืนยัน |
|---|---|---|---|---|---|---|---|---|---|
| SEC-01 | **HIGH** | Confirmed | ลูกค้า · `masterService.customers` | `POST/PUT /customers` → `POST /sales-orders` | ฝ่ายขายตั้ง `price_level = dealer/wholesale` เองได้ บิลใช้ราคาระดับนั้นโดยไม่ต้องมี `sales.price_override` | สร้างลูกค้า "เพื่อน" เป็นตัวแทน ขาย ฿1,000 ในราคา ฿600 | รายได้หาย ข้ามกฎส่วนลด | `assertCustomerTerms`: `price_level` ≠ ค่าเดิม/retail ต้องมี `sales.price_override` → 403 `PRICE_LEVEL_DENIED` · หน้าจอซ่อนช่องเมื่อไม่มีสิทธิ์ | D-LEVEL-01/02: รอบ 1 = 200 → รอบ 3 = 403 · D-LEVEL-04 ผู้จัดการตั้งได้ 200 · D-LEVEL-05 ลูกค้าที่อนุมัติแล้วขายราคาตัวแทนได้ · D-LEVEL-03/06 แก้ข้อมูลอื่นไม่โดนบล็อก |
| SEC-02 | MEDIUM | Confirmed | งานซ่อม · `operationController` | `GET /jobs/:id` + ทุก action ที่คืนใบงาน | `issued_cost_thb`, `unit_cost_thb` ส่งให้ฝ่ายขาย (ไม่มี `cost.view`) | DevTools เห็นต้นทุนอะไหล่ | ต้นทุน/กำไรรั่ว | `hideJob` = `hideCost` + `hidePrices` ทุก response ใบงาน · เพิ่ม `issued_cost_thb` ใน `COST_KEYS` | C-EXPOSE-sales PASS · owner ยังเห็นต้นทุน (G-COST-OK PASS) |
| SEC-03 | MEDIUM | Confirmed | ลูกค้า · `masterController.customerHistory`, `getCustomer` | `GET /customers/:id`, `/customers/:id/history` | คลังได้ยอดบิล/ยอดค้าง ทั้งที่ไม่เห็นราคา (RQ-10) | เปิด URL ตรง | ยอดซื้อลูกค้ารั่ว | ผลลัพธ์ผ่าน `hidePrices` · เพิ่ม `spent_thb`, `outstanding_thb` ใน `PRICE_KEYS` | C-EXPOSE-warehouse PASS (สแกนครบ 7 บทบาท × ทุก GET) |
| SEC-04 | MEDIUM | Confirmed | `purchaseService.pay/refund`, `financeService.createEntry` | `POST /purchase-orders/:id/pay`, `/refund`, `POST /finance/entries` | ไม่มี `client_ref` กันส่งซ้ำ | เน็ตค้าง กดซ้ำ → จ่าย 2 ครั้ง | เงินออกซ้ำ | migration 024: `client_ref` UNIQUE ใน `supplier_payments`, `finance_entries` · ref เดิม = คืนรายการเดิม · ref ไปใช้กับ PO อื่น = 409 `DUPLICATE_REF` · หน้าจอส่ง ref ต่อการเปิดหน้าต่าง | F-SPAY-01: รอบ 1 paid 2,000 → รอบ 3 = 1,000 · F-SPAY-02 จ่ายจริงครั้งที่ 2 ได้ · F-SPAY-03 ref ข้าม PO 409 · F-EXP-01: +2 → +1 · F-EXP-02 รายการจริง 2 รายการบันทึกครบ |
| SEC-05 | MEDIUM | Confirmed | ลูกค้า · `masterService.customers` | `POST/PUT /customers` | ฝ่ายขายตั้งวงเงิน/วันเครดิตเอง | ให้เครดิตตัวเอง (เมื่อเปิดขายติดหนี้) | หนี้เสีย | แก้ `credit_limit/credit_days` ต้องมี `sales.approve_credit` → 403 `CREDIT_TERMS_DENIED` · หน้าจอซ่อนช่อง | D-CREDIT-01/02: 200 → 403 · D-CREDIT-03 ผู้จัดการ 200 · D-CREDIT-04 ไม่บล็อกผิด |
| SEC-06 | MEDIUM | Confirmed (รอบ 2) | ประกัน · `routes` | `PUT /warranties/:id` | ฝ่ายขายยืดวันหมดประกันได้ แล้วเคลม = ค่าซ่อม 0 | ยืดประกันที่หมด → ซ่อมฟรี | ต้นทุนหาย | route ต้องมี `jobs.approve` · ปุ่มแก้ในหน้างานใช้สิทธิ์เดียวกัน | G-WAR-01: sales 403 · G-WAR-02: manager 200 |
| SEC-07 | MEDIUM | Deployment | `backend/.env`, `tools/windows/setup-shop.ps1` | — | backend ต่อ MySQL ด้วย `root` | app/.env หลุด = คุมทุกฐานในเครื่อง | ข้อมูลทุกฐานเสี่ยง | `setup-shop.ps1 -CreateDbUser` สร้าง `tk_app@localhost` รหัสสุ่ม สิทธิ์เฉพาะ `tk_autoservice` (ไม่มี DROP/GRANT/ฐานอื่น) แล้วเปลี่ยน `.env` · คู่มือ DEPLOY หัวข้อ 10 | รอบ 3 ทดสอบด้วยบัญชีชั่วคราวสิทธิ์เดียวกัน: ล็อกอิน/รายงาน/บันทึก/`mysqldump`/migrate ใช้ได้ · DROP TABLE, ฐานอื่น, `mysql.user`, CREATE DATABASE, GRANT ถูกปฏิเสธ · ลบบัญชีทดสอบแล้ว · **ยังไม่ได้เปลี่ยนบนเครื่องพัฒนา/เครื่องร้าน** |
| SEC-08 | MEDIUM | Deployment | `app.js` (HTTP), DEPLOY | ทุก endpoint | HTTP ใน LAN — รหัสผ่าน/token เป็นข้อความธรรมดา | คนใน Wi-Fi ร้านดักได้ | ยึดบัญชี | คู่มือ: LAN สาย หรือ Wi-Fi พนักงาน WPA2/3 แยกจากลูกค้า, เครือข่าย Private, ห้าม forward 4100/3306, ใช้นอกร้านต้องทำ HTTPS ก่อน | เอกสารเท่านั้น — ความเสี่ยงยังอยู่ (หัวข้อ E) |
| SEC-09 | MEDIUM | Deployment | `backups/`, `BACKUP_COPY_DIR` | — | ไฟล์ `.sql` ไม่เข้ารหัส · `backups/` ให้ Authenticated Users แก้ได้ | USB หาย / user อื่นอ่านไฟล์ | ข้อมูลลูกค้า/เงินรั่ว | `setup-shop.ps1` ตั้ง icacls `backups\` และ `backend\.env` ให้ Administrators + SYSTEM + ผู้ติดตั้งเท่านั้น · คู่มือ BitLocker To Go | สคริปต์ parse ผ่าน · **ยังไม่ได้รันบนเครื่องร้าน** |
| SEC-10 | MEDIUM | Confirmed (role) | `masterService.updateProduct`, `productMasterService.updateMaster`, `catalogService.importProducts`, `services` | `PUT /products/:id`, `/product-masters/:id`, `/services/:id`, นำเข้า Excel | คลัง (`products.manage`) แก้ราคาขาย/ราคาค่าแรงได้ | ลดราคาก่อนเพื่อนมาซื้อ | รายได้หาย | `assertPriceEdit`: ราคาขายที่เปลี่ยนต้องมี `sales.price_override` → 403 `PRICE_EDIT_DENIED` (ข้อมูลสินค้าอื่นแก้ได้ตามเดิม) ครอบ 4 ทาง | D-PEDIT-01…09: คลังแก้ราคา 403 (สินค้า/บริการ/รุ่นย่อย/นำเข้า) · คลังแก้รุ่น 200 · คลังสร้างสินค้าใหม่ 200 · ผู้จัดการ 200 · ราคาในฐานไม่เปลี่ยน |
| SEC-11 | LOW | Confirmed | Express query parser, `reportService` | `?status[x]=1`, `?by=constructor` | query object / key prototype → 500 | ยิงให้ log บวม | รบกวน | `query parser = simple` + `Object.hasOwn` | H-QS-01/02/03: 500 → 200/400 |
| SEC-12 | LOW | Confirmed | `middleware.upload` | ทุก upload | ตรวจแค่ mimetype ที่ client บอก | อัป HTML ประกาศเป็น PNG | ไฟล์ขยะ | ตรวจ magic bytes JPEG/PNG/WEBP · ไม่ตรง = ลบไฟล์ + 400 `INVALID_FILE` | I-UP-02: 200 → 400 · รูปจริง 200 · ไฟล์ถูกลบ (I-UP-08) |
| SEC-13 | LOW | Confirmed | `app.js` | `GET /api/health` | บอกชื่อฐาน | สำรวจระบบ | ต่ำ | ตัด `db` ออก (คืน ok/test/missing_tables) | I-HEALTH-01 PASS · HTTP จริงบนพอร์ต 4104 ไม่มีชื่อฐาน |
| SEC-14 | LOW | Confirmed | `masterService.login` | `POST /auth/login` | ไม่มีผู้ใช้ตอบ ~5ms / มี ~100ms | เดาชื่อผู้ใช้ | ต่ำ | bcrypt กับ hash หลอกเมื่อไม่มีผู้ใช้ | I-LOGIN-02: รอบ 1 5 vs 99 ms → รอบ 3 109 vs 129 ms (bcrypt ทั้งคู่) |
| SEC-15 | LOW | Confirmed | `masterService.checkPassword` | `POST/PUT /users`, `/auth/password` | `12345678` ผ่าน | เดารหัสง่าย | ยึดบัญชี | 8–128 ตัว มีตัวอักษร+ตัวเลข ไม่ใช่ตัวซ้ำ (รหัสเดิมใช้ต่อได้) | I-PW-01/02: อ่อน 400 · แข็ง 200 |
| SEC-16 | LOW | Confirmed | frontend/backend deps | — | vue-i18n 10 high, vite/esbuild high (dev), sequelize→uuid moderate | — | ต่ำ | vue-i18n → 11.4.24 (build ผ่าน, 3 ภาษา) · vite เลื่อน (major, dev server เท่านั้น ร้านไม่ใช้) | `npm audit` frontend: 6 → 2 (vite/esbuild) · backend 2 moderate (uuid ไม่ได้ใช้ buf) |
| SEC-17 | LOW | Confirmed (รอบ 2) | `masterController` (vehicles), `operationController.listWarranties` | `GET /vehicles`, `/warranties` | ช่างดึงเบอร์/ที่อยู่ลูกค้าทั้งร้าน | ดึงรายชื่อลูกค้า | ข้อมูลส่วนตัวรั่ว | `hideContacts` ตัด phone/address/tax_id/email เมื่อไม่มีสิทธิ์อ่านลูกค้า (ทะเบียน/รุ่นรถยังเห็น) | G-PII-01: ช่างไม่ได้เบอร์ · G-PII-02: ฝ่ายขายได้ |

INFO (ไม่แก้ตอนนี้ / ตามออกแบบ):
- INFO-1 token ใน `localStorage` — มี CSP `script-src 'self'`, หน้าจอใช้ `{{ }}` (ทดสอบ `<img onerror>` ในชื่อลูกค้าผ่านหน้าจอจริง: แสดงเป็นข้อความ 0 element) · อายุ 12 ชม. · เปลี่ยนรหัส/ปิดบัญชี = ตาย
- INFO-2 รูปใน `/uploads` เปิดได้โดยไม่ล็อกอินถ้ารู้ URL (ชื่อสุ่ม 64 bit)
- INFO-3 MySQL ฟัง `*:3306` แต่บัญชีจำกัด localhost และ firewall ร้านเปิดเฉพาะ 4100 Private
- INFO-4 error 500 เขียน SQL/stack ลง console backend (ไม่ส่ง client, ไม่มีรหัสผ่าน)
- INFO-5 Excel export ใช้ `inlineStr` — ไม่มี formula injection
- INFO-6 ไม่มี lockout ต่อบัญชี (limiter 20 ครั้ง/15 นาที/IP)
- INFO-7 ค่าแรงพิมพ์ชื่อเองไม่มีราคาตั้ง (ตามออกแบบ R1)
- INFO-8 ฝ่ายขายคืนสินค้า+คืนเงินได้โดยไม่ต้องอนุมัติ (มี audit log + รายงานรายการยกเลิก) — กฎธุรกิจ
- INFO-9 ผู้ใช้กรอกเรตเองใน PO/จ่าย supplier/ค่าใช้จ่าย (บทบาทการเงิน/จัดซื้อ) ตามกฎ E3

## C. Tests by category

### รอบ 1 (ก่อนแก้) — 90 เคส: 76 PASS / 14 FAIL

### รอบ 3 (หลังแก้) — `security.test.js` 119 เคส: 119 PASS / 0 FAIL

| กลุ่ม | เคส | ผล | หลักฐานสำคัญ |
|---|---|---|---|
| A. Authentication | 6 | 6/6 | 207 route ไม่มี token = 401 · JWT ผิด secret / alg none / หมดอายุ / ไม่มี `pv` / ขยะ = 401 |
| B. Authorization matrix | 1 + matrix | 1/1 | route เขียนที่ผ่านด่าน: owner 104, manager 99, sales 36, warehouse 35, accountant 17, technician 11, **auditor 0** |
| C. Data exposure (7 บทบาท × ทุก GET) | 7 | 7/7 | ไม่มี `password_hash` · ไม่มีต้นทุนสำหรับผู้ไม่มี `cost.view` · ไม่มียอดเงินสำหรับผู้ไม่มี `sales.view` · ไม่มีเงินเดือน/ค่าคอมที่ไม่ควรเห็น |
| D. Money tampering | 28 | 28/28 | ต่ำกว่าราคาตั้ง/ส่วนลด = 403 · ค่ายอดที่ client ส่งถูกทิ้ง · ระดับราคา/วงเงิน/แก้ราคาขาย ต้องมีสิทธิ์ (ทั้งเคสสำเร็จและเคสถูกปฏิเสธ) |
| E. Inventory / race | 5 | 5/5 | deliver ×5 พร้อมกัน stock −1 · receive ×4 · ขาย 8 คำขอ 5 ชิ้น stock 0 · เบิกไม่เกินอนุมัติ · ledger = ล็อต |
| F. Payment / void | 14 | 14/14 | รับเงินพร้อมกันรับครั้งเดียว · ref ซ้ำ = ใบเดิม (บิล/จ่าย supplier/คืนเงิน supplier/ค่าใช้จ่าย) · ref ข้าม PO = 409 · void เก็บ `voided_by` + audit log |
| G. IDOR / privilege | 22 | 22/22 | ช่างอื่นแตะงาน = 403 · สร้าง owner โดย manager/accountant = 403 · แก้บทบาทตัวเอง = 409 · ประกัน · เบอร์ลูกค้า · บัญชีปิด = 401 |
| H. SQLi / input / error / XSS | 21 | 21/21 | 7 payload SQLi ไม่หลุด · query object ไม่ 500 · body > 1MB = 400 · JSON เสียไม่มี stack · XSS เก็บเป็นข้อความ |
| I. Upload / headers / CORS / login | 15 | 15/15 | magic bytes · 6 MB = 400 · traversal = 404 · helmet/CSP · CORS ต่างโดเมนไม่มี ACAO · health · timing · รหัสอ่อน |

### ชุดอื่นที่รันรอบ 3
- Playwright E2E หน้าขาย POS (`frontend/e2e/pos.spec.js`, 5 เคส): เงินสดยอดพอดี (กดครั้งแรกใส่ยอด ครั้งที่สองปิดบิล ตามกฎ D39) · จ่าย ฿1,000 สำหรับ ฿650 ทอน ฿350 บันทึกตรง · โอน/QR ไม่ส่งบิลจนกด "เงินเข้าแล้ว" · ใส่ตะกร้าเกินคงเหลือไม่ได้ · ฝ่ายขายขายลูกค้าตัวแทนที่ผู้จัดการตั้งได้ราคา ฿600 แต่ไม่มีช่องแก้ราคา และยิง API ตรงตั้งราคาเองได้ 403 · ทุกเคสตรวจยอดบิลกับ stock จาก server
- เคส C งานซ่อมพลาด 2 ใน 9 รอบเต็ม: พิมพ์ในช่องบริการระหว่างหน้าต่างกำลังเปิด รายการตัวเลือกไม่ขึ้น (ปัญหาจังหวะของเทสต์ ไม่ใช่ของระบบ) → แก้ spec ให้คลิกก่อนพิมพ์ หลังแก้ผ่าน 4 รอบติด
- Playwright E2E 6/6 (ฐานทิ้ง `tk_autoservice_e2e_test` + backend 4102 + frontend-verify 5182, ใส่เรต LAK/USD ให้เหมือนฐานทดสอบ) · ตอนแรกมี 2 เคสไม่ผ่านเพราะเตรียมข้อมูลไม่ครบ ไม่ได้เกิดจากการแก้รอบนี้: ฐานใหม่ไม่มีเรต USD เลยกดบันทึก PO ไม่ได้ และ spec งานซ่อมใช้รถคันเดียวกันทุกเคส จึงชนกฎ C41 (รถหนึ่งคันมีงานเปิดได้งานเดียว — กฎนี้เพิ่มหลังเขียน spec) → แก้ `frontend/e2e/repair-workflows.spec.js` ให้สร้างรถใหม่ต่องาน · เคส C ไม่ผ่านหนึ่งครั้งในรอบแรกที่ vite ยัง compile ครั้งแรก (dropdown ไม่ขึ้น) รอบหลังผ่านทุกครั้ง
- `npm test` 71/71 · `audit.test.js` 109/109 (รวม probe เดิม P-DUP, P-CONC, C-F9, S-RBAC, S-SQLI, R-BYP, B-LAK และ CRIT/MED/LOW ของ `FULL_SYSTEM_AUDIT_REPORT.md`)
- HTTP จริง (backend พอร์ต 4104 ฐานทิ้ง): header CSP/helmet ครบ, origin แปลกไม่มี ACAO, `/api/users` ไม่มี token = 401, path traversal = 404/หน้า SPA ไม่มีค่าลับ
- หน้าจอจริง (ฝ่ายขาย): ฟอร์มลูกค้าไม่มีช่องระดับราคา, ชื่อลูกค้า `<img onerror>` แสดงเป็นข้อความ
- บัญชี MySQL สิทธิ์น้อย: ตามแถว SEC-07
- Secrets: `git log --all -p -S` ค่าลับทุกตัว = 0 commit · `frontend/dist` ไม่มี `.map`

## D. What changed

Backend
- `services/commonService.js` — `assertPriceEdit` (ราคาขายที่เปลี่ยนต้องมี `sales.price_override`)
- `services/masterService.js` — `assertCustomerTerms` (ระดับราคา/วงเงิน), ราคาบริการ, ราคาสินค้า, login hash หลอก, นโยบายรหัสผ่าน
- `services/productMasterService.js`, `services/catalogService.js` — ตรวจราคาขายตอนแก้รุ่นย่อย/นำเข้า
- `services/purchaseService.js`, `services/financeService.js` — `client_ref` กันส่งซ้ำ
- `migrations/024_payment_client_ref.js` + `models/index.js` — คอลัมน์/ดัชนี `client_ref`
- `middleware/index.js` — ตรวจ magic bytes, `hideJob`, `hideContacts`, key ต้นทุน/ยอดเงินเพิ่ม
- `controllers/operationController.js`, `controllers/masterController.js` — ใช้ตัวกรองใหม่
- `routes/index.js` — `PUT /warranties/:id` ต้อง `jobs.approve`
- `app.js` — `query parser = simple`, health ไม่บอกชื่อฐาน · `reportService.js` — `Object.hasOwn` · `config/env.js` — รองรับ `UPLOAD_DIR`

Frontend
- `PurchaseDetailView.vue`, `FinanceView.vue` — ส่ง `client_ref`
- `CustomersView.vue` — ช่องระดับราคา/เครดิตแสดงเฉพาะผู้มีสิทธิ์ · `JobDetailView.vue` — ปุ่มแก้ประกันตามสิทธิ์ `jobs.approve`
- `i18n/dict.js` — ข้อความ error ใหม่ 3 ภาษา · `package.json` — vue-i18n 11

Tests / tools / docs
- ใหม่: `backend/tests/security.test.js` (ไม่ยอมรันบนฐานที่ไม่ใช่ฐานทิ้ง), `backend/tests/rowcount.js`
- `api.test.js`, `audit.test.js` — ลูกค้าระดับตัวแทน/วงเงิน สร้างโดยผู้จัดการ (ตามกฎใหม่)
- `tools/windows/setup-shop.ps1` — `-CreateDbUser`, จำกัดสิทธิ์ `backups\` และ `.env`
- `docs/DEPLOY.md` หัวข้อ 10 — ความปลอดภัยเครื่องร้าน

ฐานข้อมูล
- migration 024 รันแล้ว ฐานทดสอบ (สำรอง `backups/tk_autoservice_test-20261127-2124.sql`) และฐานจริง (สำรอง `backups/tk_autoservice-20261127-2132.sql`) · ทั้ง 2 ฐาน 72 ตาราง 874 คอลัมน์ · แถวเพิ่มเฉพาะ `schema_migrations` 23 → 24

กฎที่เปลี่ยน (เจ้าของอนุมัติ): ระดับราคาลูกค้าต้อง `sales.price_override` · วงเงิน/วันเครดิตต้อง `sales.approve_credit` · แก้ประกันต้อง `jobs.approve` · ราคาขาย/ค่าแรงต้อง `sales.price_override` (คลังแก้ข้อมูลอื่นได้) · รหัสผ่านใหม่ต้องมีตัวอักษร+ตัวเลข

## E. Remaining risks

| ความเสี่ยง | ระดับ | เหตุที่ยังอยู่ | ลดได้อย่างไร |
|---|---|---|---|
| HTTP ใน LAN (SEC-08) | MEDIUM | ร้านใช้ LAN ไม่มีโดเมน/ใบรับรอง | LAN สาย/Wi-Fi พนักงาน WPA2/3 · ใช้นอกร้านต้องทำ HTTPS ก่อน |
| MySQL ยังใช้ root บนเครื่องพัฒนาและฐานจริงปัจจุบัน (SEC-07) | MEDIUM | ต้องรัน `setup-shop.ps1 -CreateDbUser` บนเครื่องร้าน | รันตอนติดตั้ง |
| ไฟล์สำรองไม่เข้ารหัส (SEC-09) | MEDIUM | ขึ้นกับเครื่อง/USB จริง | ACL จากสคริปต์ + BitLocker To Go |
| token ใน `localStorage` (INFO-1) | LOW | ถ้ามี XSS ในอนาคตขโมยได้ | CSP มีอยู่, ห้ามใช้ `v-html` กับข้อมูลผู้ใช้ |
| รูปใน `/uploads` เปิดได้ถ้ารู้ URL (INFO-2) | LOW | ไม่มีการตรวจ token ตอนโหลดรูป | ถ้าต้องการ: เสิร์ฟรูปผ่าน route ที่ต้องล็อกอิน (งานแยก) |
| ไม่มี lockout ต่อบัญชี (INFO-6) | LOW | มีแค่ limiter ต่อ IP | รหัสแข็ง (SEC-15) |
| vite/esbuild (SEC-16) | LOW | ต้องอัป major · กระทบ dev server เท่านั้น | อัปตอนว่าง พร้อมทดสอบ build |
| E2E มี 11 เคส (ฝ่ายซื้อ, งานซ่อม, หน้าขาย POS) | — | การเงิน, รายงาน, คืนสินค้า, แบ่งจ่ายหลายสกุล ยังไม่มี E2E (ใช้ API probe แทน) | เพิ่มเมื่อมีเวลา |
| อุปกรณ์จริง / เครื่องร้านจริง | — | ไม่อยู่ในเครื่องพัฒนา | ทดสอบตอนติดตั้ง |

## F. Production security checklist

| หัวข้อ | สถานะ | สิ่งที่ต้องทำก่อนใช้จริง |
|---|---|---|
| HTTPS | ❌ HTTP ใน LAN | ใช้ LAN ปิดตาม DEPLOY หัวข้อ 10 · ห้ามเปิดออกอินเทอร์เน็ต |
| Environment | ✅ สคริปต์สร้าง `.env` ใหม่, `NODE_ENV=production`, `JWT_SECRET` สุ่มต่อเครื่อง | ห้ามคัดลอก `.env` จากเครื่องพัฒนา |
| DB permissions | ⚠️ สคริปต์พร้อม ยังไม่รัน | `setup-shop.ps1 -CreateDbUser` · root ใช้เฉพาะคืนข้อมูล |
| CORS | ✅ เฉพาะ localhost/same-origin (ทดสอบแล้ว) | — |
| Security headers | ✅ helmet + CSP + nosniff + frame | — |
| Authentication | ✅ JWT + `pv` ผูกรหัสผ่าน, hash หลอก, รหัสแข็ง | เปลี่ยนรหัส owner หลังติดตั้ง · พนักงานใช้บัญชีตัวเอง |
| Authorization | ✅ ตรวจที่ API ทุก route (matrix 7 บทบาท) | สร้างผู้ใช้ด้วยบทบาทที่ถูกต้อง |
| Rate limit | ✅ login 20/15 นาที/IP, รวม 1,200/นาที/IP | — |
| Backup | ⚠️ `backup:daily` 22:00 + USB | รัน ACL ในสคริปต์ · BitLocker USB · ซ้อมคืนข้อมูล 1 ครั้ง |
| Logging | ✅ audit log การแก้เงิน/ราคา/ประกัน · error ไม่ส่งรายละเอียดให้ client | — |
| Dependencies | ⚠️ เหลือ vite/esbuild (dev) + uuid moderate | `npm audit` ก่อนสร้างชุดติดตั้งทุกครั้ง |
| Error handling | ✅ 4xx มีรหัส error · 500 ไม่มี stack ถึง client · query object ไม่ 500 | — |

## สรุปคำตอบ

- **ปลอดภัยพอสำหรับทดสอบแบบควบคุมหรือไม่?** — **ใช่** บนเครื่องพัฒนา/LAN ร้าน ที่คนเข้าได้มีแต่พนักงาน: ช่องโหว่ที่ยืนยันในโค้ดปิดครบ และ probe 119 + 71 + 109 เคส และ E2E 11 เคส ผ่านทั้งหมด
- **พร้อมใช้งานจริงหรือไม่?** — **ยังไม่พร้อมทันที** ต้องทำรายการติดตั้งให้ครบก่อน (ด้านล่าง) ระบบไม่ได้ปลอดภัย 100% — ความเสี่ยงที่เหลืออยู่ในหัวข้อ E
- **ต้องทำอะไรก่อนใช้จริง**
  1. ติดตั้งด้วย `setup-shop.ps1 -CreateDbUser` (บัญชี `tk_app`, ACL `backups\` และ `.env`)
  2. เครือข่าย: LAN สาย/Wi-Fi พนักงาน WPA2/3 แยกจากลูกค้า, Private, ไม่ forward พอร์ต
  3. เปลี่ยนรหัส owner และสร้างบัญชีพนักงานแยกคน ตามบทบาท
  4. USB สำรองเปิด BitLocker To Go และซ้อมคืนข้อมูล 1 ครั้ง
  5. รัน Playwright E2E (ฐานทดสอบต้องมีเรต LAK/USD) และ `npm audit` ทุกครั้งก่อน `make-package.ps1`
  6. ตั้งข้อมูลฐานจริงให้ครบ (ราคาขาย, เรต, ยอดยกมา) ตามขั้นถัดไปใน CLAUDE.md
