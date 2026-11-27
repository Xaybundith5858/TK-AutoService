# คู่มือผู้ใช้ (PDF)

ไฟล์ PDF อยู่ที่ `frontend/public/help/pdf/` เพราะหน้าศูนย์ช่วยเหลือ (`/help`) ในโปรแกรมเปิดไฟล์จากที่นั่นได้เลย (ปุ่ม "PDF" ในแต่ละบทความ และ "คู่มือฉบับเต็ม")
ไม่ต้องคัดลอกไปเก็บที่อื่น · เนื้อหาเหมือนในศูนย์ช่วยเหลือทุกตัวอักษร เพราะสร้างจากไฟล์เดียวกัน `frontend/src/help/content/*.js`

ทุกไฟล์มีหน้าปก, สารบัญพร้อมเลขหน้า, หัว/ท้ายกระดาษ, เลขหน้า, ฉบับ+วันที่ และ bookmark · ภาพหน้าจอจริงจากฐานทดสอบที่ใส่ข้อมูลตัวอย่าง (ไม่ใช่ข้อมูลลูกค้า)
ผลตรวจอัตโนมัติ (`pdf_build.py` verify): 18 ไฟล์ · ปัญหา 0 · ฟอนต์ Phetsarath OT ฝังในไฟล์ · ไม่มีตัวอักษรแตก (U+FFFD)

## คู่มือฉบับเต็ม

| ภาษา | ไฟล์ | หน้า |
|---|---|---|
| ລາວ (หลัก) | [lo/TK-AutoService-Manual-lo.pdf](../../frontend/public/help/pdf/lo/TK-AutoService-Manual-lo.pdf) | 75 |
| ไทย | [th/TK-AutoService-Manual-th.pdf](../../frontend/public/help/pdf/th/TK-AutoService-Manual-th.pdf) | 75 |
| English | [en/TK-AutoService-Manual-en.pdf](../../frontend/public/help/pdf/en/TK-AutoService-Manual-en.pdf) | 80 |

## คู่มือแยกโมดูล (ภาษาลาว)

| # | ไฟล์ | หน้า | บทความในคู่มือ |
|---|---|---|---|
| 01 | [01-getting-started.pdf](../../frontend/public/help/pdf/lo/01-getting-started.pdf) | 7 | ເລີ່ມໃຊ້ງານລະບົບ (`getting-started`)<br>ໜ້າຫຼັກ (Dashboard) (`dashboard`) |
| 02 | [02-pos-sales.pdf](../../frontend/public/help/pdf/lo/02-pos-sales.pdf) | 7 | ຂາຍສິນຄ້າໜ້າຮ້ານ (POS) (`pos-sell`)<br>ຮັບເງິນ ແລະ ເງິນທອນ (ຫຼາຍສະກຸນ) (`pos-payment`) |
| 03 | [03-orders-preorders.pdf](../../frontend/public/help/pdf/lo/03-orders-preorders.pdf) | 8 | ສັ່ງຈອງ ແລະ ມັດຈຳ (`preorder`)<br>ບິນຂາຍທັງໝົດ (`orders`)<br>ໜ້າບິນ: ຮັບເງິນ, ສົ່ງຂອງ, ຄືນ, ຍົກເລີກ, ພິມ (`order-detail`) |
| 04 | [04-quotations.pdf](../../frontend/public/help/pdf/lo/04-quotations.pdf) | 5 | ໃບສະເໜີລາຄາ (`quotations`) |
| 05 | [05-customers-vehicles.pdf](../../frontend/public/help/pdf/lo/05-customers-vehicles.pdf) | 5 | ລູກຄ້າ ແລະ ລົດ (`customers`) |
| 06 | [06-products.pdf](../../frontend/public/help/pdf/lo/06-products.pdf) | 5 | ສິນຄ້າ: ສິນຄ້າຫຼັກ, ລຸ້ນຍ່ອຍ, ບາໂຄດ (`products`) |
| 07 | [07-stock.pdf](../../frontend/public/help/pdf/lo/07-stock.pdf) | 5 | ສາງສິນຄ້າ: ຍອດ, ເຄື່ອນໄຫວ, ນັບ, ເສຍຫາຍ, ໂອນ (`stock`) |
| 08 | [08-purchasing-suppliers.pdf](../../frontend/public/help/pdf/lo/08-purchasing-suppliers.pdf) | 7 | ສ້າງໃບສັ່ງຊື້ (`purchasing`)<br>ຮັບສິນຄ້າ, ຈ່າຍເງິນ ແລະ ຄືນຜູ້ສະໜອງ (`purchase-detail`) |
| 09 | [09-installation-jobs.pdf](../../frontend/public/help/pdf/lo/09-installation-jobs.pdf) | 5 | ໃບງານຕິດຕັ້ງ (`install-jobs`) |
| 10 | [10-repair-jobs.pdf](../../frontend/public/help/pdf/lo/10-repair-jobs.pdf) | 15 | ຮັບລົດເຂົ້າສ້ອມ (`repair-intake`)<br>ກະດານງານສ້ອມ (`repairs-board`)<br>ໃບປະເມີນ, ອະນຸມັດ ແລະ ມັດຈຳ (`repair-estimate`)<br>ໃບກວດລົດ, ກວດວິເຄາະ ແລະ QC (`repair-checks`)<br>ເບີກອາໄຫຼ່, ປິດບິນ ແລະ ສົ່ງລົດ (`repair-close`) |
| 11 | [11-finance.pdf](../../frontend/public/help/pdf/lo/11-finance.pdf) | 6 | ການເງິນ: ບັນຊີເງິນ, ລາຍຮັບ-ລາຍຈ່າຍ, ໂອນ (`finance`)<br>ປິດຍອດປະຈຳວັນ ແລະ ນັບເງິນ (`daily-close`) |
| 12 | [12-reports-accountant.pdf](../../frontend/public/help/pdf/lo/12-reports-accountant.pdf) | 8 | ລາຍງານ (`reports`)<br>ຊຸດຂໍ້ມູນບັນຊີ (`accountant-pack`) |
| 13 | [13-settings-users-master.pdf](../../frontend/public/help/pdf/lo/13-settings-users-master.pdf) | 10 | ຕັ້ງຄ່າ: ເລດ, ຂໍ້ມູນຮ້ານ, ງານສ້ອມ (`settings`)<br>ຜູ້ໃຊ້, ບົດບາດ ແລະ ບັນທຶກການໃຊ້ງານ (`users-roles`)<br>ຂໍ້ມູນຫຼັກ (`master-data`) |
| 14 | [14-hardware-receipts.pdf](../../frontend/public/help/pdf/lo/14-hardware-receipts.pdf) | 5 | ອຸປະກອນໜ້າຮ້ານ: ເຄື່ອງຍິງບາໂຄດ, ໃບບິນ, ຈໍລູກຄ້າ (`hardware`) |
| 15 | [15-backup-restore.pdf](../../frontend/public/help/pdf/lo/15-backup-restore.pdf) | 4 | ສຳຮອງ ແລະ ກູ້ຄືນຂໍ້ມູນ (`backup`) |

## สร้างใหม่หลังแก้เนื้อหา

1. แก้บทความใน `frontend/src/help/content/*.js` แล้ว `node tools/docs/check-help.mjs`
2. ถ้าหน้าจอเปลี่ยน ถ่ายภาพใหม่ `node tools/docs/screenshots.mjs [ชื่อชุด]` (ต้องเปิดชุดเอกสาร 4103/5183 — ดู `docs/README.md`)
3. `node tools/docs/manuals.mjs` → ไฟล์ทั้งหมดในตารางด้านบน (ต้องมี Python + playwright + PyMuPDF และ Microsoft Edge)
