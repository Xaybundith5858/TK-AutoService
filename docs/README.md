# เอกสาร TK Auto Service

สารบัญเอกสารทั้งหมดของระบบ แยกตามผู้อ่าน · ทุกเอกสารตรวจกับโค้ดและฐานข้อมูลจริงแล้ว (ผลตรวจ: [DOCS_QA_REPORT.md](DOCS_QA_REPORT.md))

## 1. พนักงานร้าน (ภาษาลาวหลัก + ไทย + อังกฤษ)

| เอกสาร | อยู่ที่ |
|---|---|
| **ศูนย์ช่วยเหลือในโปรแกรม**: 30 บทความ 3 ภาษา, ค้นหา, ปุ่ม (?) / F1 ทุกหน้า | เมนู ຜູ້ໃຊ້ › ຄູ່ມື หรือ `/help` · เนื้อหาใน `frontend/src/help/content/` |
| **คู่มือ PDF** 15 โมดูล (ลาว) + ฉบับเต็ม ลาว/ไทย/อังกฤษ | [user-manuals/README.md](user-manuals/README.md) → ไฟล์ใน `frontend/public/help/pdf/` |
| ภาพหน้าจอจริง 67 ภาพ (ข้อมูลตัวอย่าง) | `frontend/public/help/screens/` |

## 2. เจ้าของร้าน / ลูกค้า

| เอกสาร | อยู่ที่ |
|---|---|
| สไลด์นำเสนอระบบ 19 หน้า (แก้ไขได้ใน PowerPoint, นำเข้า Canva ได้) | [presentations/TK-AutoService-Client.pptx](presentations/TK-AutoService-Client.pptx) |
| สไลด์ฉบับ PDF / ภาพแต่ละหน้า 1920×1080 | [presentations/TK-AutoService-Client.pdf](presentations/TK-AutoService-Client.pdf), `presentations/slides/` |
| กฎธุรกิจที่เจ้าของยืนยัน + ข้อสมมติที่รอตัดสิน | [BUSINESS_RULES.md](BUSINESS_RULES.md) |

## 3. ผู้ดูแลระบบ / นักพัฒนาที่รับช่วงต่อ

| เอกสาร | อยู่ที่ |
|---|---|
| **เอกสารระบบ** (ภาพรวม, สถาปัตยกรรม, flow, ERD, ตาราง 72, สิทธิ์ 7×26, API 184, ความปลอดภัย, ติดตั้ง/สำรอง/คืน/แก้ปัญหา) | [system-documentation/README.md](system-documentation/README.md) · PDF 72 หน้า: [TK-AutoService-System-Documentation.pdf](system-documentation/TK-AutoService-System-Documentation.pdf) |
| รายการฟีเจอร์ (IMPLEMENTED / PARTIAL / NOT IMPLEMENTED / REQUIRES VERIFICATION) + ความครอบคลุมของเอกสาร | [system-documentation/FEATURE_INVENTORY.md](system-documentation/FEATURE_INVENTORY.md) |
| แผนภาพ (Mermaid ต้นฉบับ + SVG/PNG) | `assets/diagrams/` (`src/*.mmd`) |
| ติดตั้งเครื่องร้าน | [DEPLOY.md](DEPLOY.md) |
| ออกแบบระบบ / requirement | [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md), [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| ผลตรวจหน้าจอและ audit ที่ผ่านมา | [QA_REPORT.md](QA_REPORT.md), [FULL_SYSTEM_AUDIT_REPORT.md](FULL_SYSTEM_AUDIT_REPORT.md) และไฟล์ `*_AUDIT.md` |
| ระบบจัดซื้อ P1–P5 (ส่งมอบ, สิทธิ์, ผลทดสอบ, migration ที่ฐานจริงยังไม่รัน) | [PURCHASING_DELIVERABLES.md](PURCHASING_DELIVERABLES.md) · ผลตรวจก่อนทำ [PURCHASING_AUDIT.md](PURCHASING_AUDIT.md) |
| เอกสารออกแบบรายเรื่อง | `REPAIR_R*_DESIGN.md`, `THB_BASE_PLAN.md`, `PRODUCT_MASTER_PLAN.md`, `ACCOUNTANT_PACK.md`, `MULTI_CURRENCY_CHECKLIST.md`, `HARDWARE_AUDIT.md` |

## 4. สร้างเอกสารใหม่ (เมื่อหน้าจอหรือกฎเปลี่ยน)

เครื่องมืออยู่ใน `tools/docs/` (ไม่ใช่ส่วนของโปรแกรม) · ต้องมี Node 20+, Python 3 + `playwright` + `PyMuPDF`, Microsoft Edge, และ PowerPoint (เฉพาะส่งออกสไลด์)

```powershell
cd tools\docs; npm install
```

**ชุดเอกสาร** (ฐานทิ้งแยก ไม่แตะฐานจริงหรือฐานทดสอบของเจ้าของ): backend 4103 + หน้าจอ 5183

```powershell
cd backend; $env:DB_NAME='tk_autoservice_docs_test'; node src/scripts/initDb.js --env=.env.test --reset --profile=full
```

```powershell
cd backend; $env:DB_NAME='tk_autoservice_docs_test'; $env:PORT='4103'; node src/server.js --env=.env.test
```

```powershell
Set-Content frontend\.env.docs 'API_PORT=4103'; cd frontend; npx vite --mode docs --port 5183 --strictPort
```

```powershell
node tools/docs/seed-demo.mjs
```

จากนั้น (`DOCS_WEB` ค่าเริ่มต้น `http://localhost:5183`):

| คำสั่ง | ผลลัพธ์ |
|---|---|
| `node tools/docs/check-help.mjs` | ตรวจบทความ: คีย์ `[[...]]` มีใน `dict.js`, บทความที่อ้างถึงมีจริง, ภาพมีไฟล์ |
| `node tools/docs/screenshots.mjs [ชื่อชุด]` | ภาพหน้าจอ → `frontend/public/help/screens/` (ปฏิเสธถ้าไม่ใช่ฐาน `*_docs_test`) |
| `node tools/docs/qa-help.mjs` | ตรวจศูนย์ช่วยเหลือในเบราว์เซอร์ 46 ข้อ (ปุ่ม (?), F1, ค้นหา 3 ภาษา, ก่อน/ถัดไป, PDF, มือถือ) |
| `node tools/docs/manuals.mjs` | คู่มือ PDF 18 ไฟล์ |
| `node tools/docs/sysdocs.mjs` | `data-dictionary.md`, `api-permissions.md`, ERD จาก schema/โค้ดจริง + แปลง `.mmd` → SVG/PNG |
| `node tools/docs/sysdocs-pdf.mjs` | PDF เอกสารระบบ |
| `node tools/docs/deck.mjs` แล้ว `powershell -ExecutionPolicy Bypass -File tools\docs\deck-export.ps1` | สไลด์ PPTX → PDF + PNG |

เสร็จแล้วปิด backend 4103 / vite 5183 และลบฐาน `tk_autoservice_docs_test` ได้
