# เอกสารระบบ TK Auto Service (สำหรับส่งมอบลูกค้า)

เอกสารชุดนี้สำหรับผู้ดูแลระบบและฝ่าย IT ของลูกค้า ไม่ใช่คู่มือพนักงาน (คู่มือพนักงานอยู่ที่ [docs/user-manuals](../user-manuals/README.md) และในโปรแกรมปุ่ม (?) / เมนูผู้ใช้ › ຄູ່ມື)
ฉบับ PDF รวมทุกหัวข้อ: [TK-AutoService-System-Documentation.pdf](TK-AutoService-System-Documentation.pdf)

| # | เอกสาร | เนื้อหา | ที่มา |
|---|---|---|---|
| 1 | [overview.md](overview.md) | ธุรกิจ โมดูล บทบาท กฎสำคัญ | เขียนจากโค้ด + BUSINESS_RULES |
| 2 | [architecture.md](architecture.md) | โครงสร้างโปรแกรม เทคโนโลยี โฟลเดอร์ | เขียนจากโค้ด |
| 3 | [process-flows.md](process-flows.md) | flowchart ขาย สั่งจอง ซื้อ ติดตั้ง ซ่อม เงิน | เขียนจาก services |
| 4 | [database.md](database.md) | ERD แยก 7 กลุ่ม + กฎข้อมูล | สร้างอัตโนมัติจาก foreign key |
| 5 | [data-dictionary.md](data-dictionary.md) | ทุกตาราง ทุกคอลัมน์ (72 ตาราง / 872 คอลัมน์) | **สร้างอัตโนมัติ** จาก information_schema |
| 6 | [security.md](security.md) | การเข้าสู่ระบบ สิทธิ์ การซ่อนต้นทุน บันทึกการใช้งาน | เขียนจากโค้ด |
| 7 | [api-permissions.md](api-permissions.md) | ตารางบทบาท × สิทธิ์, หน้าจอ, API 184 เส้น | **สร้างอัตโนมัติ** จาก routes |
| 8 | [operations.md](operations.md) | ติดตั้ง อัปเดต สำรอง คืนข้อมูล แก้ปัญหา | อ้าง [DEPLOY.md](../DEPLOY.md) |
| 9 | [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md) | ฟีเจอร์ทั้งหมด + สถานะ IMPLEMENTED / PARTIAL / NOT IMPLEMENTED | ตรวจจากโค้ด 2026-11-27 |

แผนภาพทั้งหมดอยู่ที่ [docs/assets/diagrams](../assets/diagrams/) (ไฟล์ `.svg` สำหรับแก้/ซูม, `.png` สำหรับเอกสาร, ต้นฉบับ `src/*.mmd`)

## สร้างใหม่หลังแก้โปรแกรม

```powershell
cd tools\docs; npm install
node sysdocs.mjs        # data-dictionary, api-permissions, ERD, วาดแผนภาพใหม่ทั้งหมด
node sysdocs-pdf.mjs    # PDF รวมของเอกสารชุดนี้
```

`sysdocs.mjs` อ่านเฉพาะ `information_schema` (ไม่อ่าน/เขียนข้อมูลธุรกิจ) และเทียบโครงสร้างกับฐานจริงให้ — ถ้าบรรทัดแรกของ data-dictionary บอก "differences: 0" แปลว่าเอกสารตรงกับฐานจริง

เอกสารเดิมที่ยังใช้อ้างอิง: [SYSTEM_DESIGN.md](../SYSTEM_DESIGN.md) (แบบระบบตั้งต้น), [BUSINESS_RULES.md](../BUSINESS_RULES.md) (กฎที่เจ้าของยืนยัน), [FULL_SYSTEM_AUDIT_REPORT.md](../FULL_SYSTEM_AUDIT_REPORT.md) (ผล audit), [DEPLOY.md](../DEPLOY.md) (ติดตั้งที่ร้าน)
