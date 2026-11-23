# อุปกรณ์ชุดแรก (สเปก production ใช้ทดสอบก่อนแล้วยกไปร้าน) → HTML แล้วพิมพ์เป็น PDF ด้วย Edge
# รัน: python -I docs/hardware/build_test_kit.py  (จากโฟลเดอร์โปรเจกต์)
# รูปสินค้าจริงจากหน้าร้านอยู่ใน img/ (ฟังก์ชันวาดรูปด้านล่างเก็บไว้เผื่อใช้) · บาร์โค้ดทดสอบใช้ตัววาดเดียวกับระบบ (frontend/src/utils/barcode.js)
import base64, io, json, os, subprocess
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.abspath(__file__))
PROJ = os.path.abspath(os.path.join(ROOT, '..', '..'))
S = 480  # ขนาดรูป

INK = (38, 42, 50); INK2 = (62, 68, 80); EDGE = (24, 27, 33); LIGHT = (232, 235, 240); PAPER = (250, 250, 247)


def canvas(bg):
    im = Image.new('RGB', (S, S), bg)
    return im, ImageDraw.Draw(im)


def shadow(im, box, r=24):
    sh = Image.new('L', (S, S), 0)
    ImageDraw.Draw(sh).rounded_rectangle(box, r, fill=90)
    sh = sh.filter(ImageFilter.GaussianBlur(14))
    im.paste((0, 0, 0), (0, 0), sh.point(lambda v: v // 3))


def receipt_printer():
    im, d = canvas((244, 238, 232))
    shadow(im, (95, 330, 395, 400))
    d.rounded_rectangle((90, 200, 390, 390), 34, fill=INK, outline=EDGE, width=3)
    d.polygon([(110, 205), (370, 205), (350, 150), (130, 150)], fill=INK2, outline=EDGE)
    d.rectangle((150, 160, 330, 172), fill=EDGE)  # ช่องกระดาษ
    d.polygon([(165, 166), (315, 166), (325, 40), (155, 40)], fill=PAPER, outline=(200, 200, 195))
    for y in range(60, 160, 14):
        d.line((178, y, 300 - (y % 28), y), fill=(150, 150, 150), width=3)
    d.rounded_rectangle((120, 240, 175, 256), 6, fill=(90, 96, 108))
    d.ellipse((330, 236, 350, 256), fill=(60, 190, 120))
    d.rounded_rectangle((140, 330, 340, 350), 8, fill=EDGE)
    return im


def label_printer():
    im, d = canvas((246, 241, 226))
    shadow(im, (100, 320, 380, 395))
    d.rounded_rectangle((110, 150, 370, 390), 40, fill=INK, outline=EDGE, width=3)
    d.rounded_rectangle((122, 140, 358, 250), 38, fill=INK2, outline=EDGE, width=3)
    d.rectangle((150, 300, 330, 312), fill=EDGE)
    # ฉลากที่ออกมา
    d.rounded_rectangle((165, 306, 315, 430), 6, fill=PAPER, outline=(205, 205, 200), width=2)
    for i, x in enumerate(range(180, 300, 5)):
        w = 3 if i % 3 else 2
        d.rectangle((x, 330, x + w - 1, 380), fill=(30, 30, 30))
    d.line((180, 395, 300, 395), fill=(140, 140, 140), width=4)
    d.ellipse((330, 280, 348, 298), fill=(60, 190, 120))
    return im


def scanner():
    im, d = canvas((232, 240, 250))
    shadow(im, (170, 380, 330, 420), 30)
    d.rounded_rectangle((160, 380, 330, 410), 16, fill=INK2)  # ขาตั้ง
    d.polygon([(215, 250), (265, 250), (290, 385), (230, 385)], fill=INK, outline=EDGE)  # ด้ามจับ
    d.polygon([(110, 120), (300, 95), (360, 140), (350, 215), (250, 265), (150, 250), (105, 185)], fill=INK, outline=EDGE)
    d.polygon([(300, 95), (360, 140), (350, 215), (330, 200), (338, 145), (290, 112)], fill=INK2)
    d.polygon([(338, 145), (350, 215), (365, 210), (355, 140)], fill=(240, 80, 70))  # หน้าต่างสแกน
    d.rounded_rectangle((205, 255, 228, 300), 8, fill=(240, 120, 40))  # ไกปืน
    d.line((355, 178, 470, 150), fill=(255, 70, 60), width=3)
    d.line((355, 178, 470, 205), fill=(255, 70, 60), width=3)
    d.line((150, 175, 260, 162), fill=(90, 96, 108), width=6)
    return im


def a4_printer():
    im, d = canvas((233, 243, 247))
    shadow(im, (60, 330, 420, 400))
    d.polygon([(150, 150), (330, 150), (320, 60), (160, 60)], fill=PAPER, outline=(200, 200, 195))
    d.rounded_rectangle((60, 160, 420, 360), 26, fill=(214, 219, 226), outline=(160, 166, 176), width=3)
    d.rounded_rectangle((60, 160, 420, 210), 22, fill=(196, 202, 211))
    d.rectangle((110, 270, 370, 290), fill=(150, 156, 166))
    d.polygon([(120, 290), (360, 290), (380, 345), (100, 345)], fill=PAPER, outline=(200, 200, 195))
    d.rounded_rectangle((320, 220, 395, 252), 6, fill=(60, 70, 85))
    d.ellipse((90, 228, 106, 244), fill=(60, 190, 120))
    return im


def monitor():
    im, d = canvas((236, 238, 244))
    shadow(im, (150, 380, 330, 410))
    d.rounded_rectangle((50, 70, 430, 300), 14, fill=EDGE)
    d.rectangle((62, 82, 418, 288), fill=(44, 120, 190))
    d.rectangle((62, 82, 418, 110), fill=(250, 250, 250))
    d.rectangle((80, 125, 260, 270), fill=(240, 244, 250))
    for y in range(140, 260, 22):
        d.rectangle((92, y, 240, y + 10), fill=(205, 212, 222))
    d.rectangle((280, 125, 400, 200), fill=(255, 255, 255))
    d.rectangle((290, 150, 390, 175), fill=(240, 122, 51))
    d.polygon([(215, 300), (265, 300), (280, 380), (200, 380)], fill=INK2)
    d.rounded_rectangle((150, 375, 330, 395), 10, fill=INK)
    return im


def cash_drawer():
    im, d = canvas((246, 239, 233))
    shadow(im, (50, 300, 430, 380))
    d.polygon([(70, 200), (410, 200), (430, 260), (50, 260)], fill=(70, 76, 88))
    d.rounded_rectangle((50, 255, 430, 365), 10, fill=INK, outline=EDGE, width=3)
    for i in range(5):
        x = 92 + i * 62
        d.rectangle((x, 205, x + 50, 250), fill=(96, 104, 118))
        d.rectangle((x + 6, 212, x + 44, 246), fill=(120, 170, 120) if i % 2 else (200, 120, 110))
    d.rounded_rectangle((210, 300, 270, 318), 6, fill=(150, 156, 166))
    d.ellipse((390, 290, 408, 308), fill=(170, 176, 186))
    return im


def thermal_rolls():
    im, d = canvas((244, 238, 232))
    for cx, cy in ((170, 270), (310, 270), (240, 170)):
        d.ellipse((cx - 85, cy - 85, cx + 85, cy + 85), fill=PAPER, outline=(190, 190, 185), width=3)
        d.ellipse((cx - 22, cy - 22, cx + 22, cy + 22), fill=(205, 196, 180), outline=(170, 160, 145), width=2)
        for r in (40, 55, 70):
            d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(228, 228, 224), width=1)
    return im


def label_roll():
    im, d = canvas((246, 241, 226))
    cx, cy = 200, 240
    d.ellipse((cx - 130, cy - 130, cx + 130, cy + 130), fill=PAPER, outline=(190, 190, 185), width=3)
    d.ellipse((cx - 40, cy - 40, cx + 40, cy + 40), fill=(205, 196, 180), outline=(170, 160, 145), width=2)
    d.polygon([(cx + 60, cy + 115), (440, 360), (440, 470), (cx + 20, cy + 130)], fill=(236, 232, 220))
    for k in range(3):
        x0 = 290 + k * 50
        d.rounded_rectangle((x0, 360 + k * 22, x0 + 44, 400 + k * 22), 4, fill=(255, 255, 255), outline=(200, 200, 195))
    return im


def lan_cable():
    im, d = canvas((236, 238, 244))
    d.arc((70, 90, 410, 430), 200, 520, fill=(40, 110, 200), width=14)
    for x, y in ((92, 300), (330, 105)):
        d.rounded_rectangle((x, y, x + 60, y + 40), 6, fill=(220, 226, 236), outline=(150, 160, 175), width=2)
        for k in range(6):
            d.line((x + 10 + k * 8, y + 6, x + 10 + k * 8, y + 18), fill=(212, 170, 60), width=3)
    return im


def png_b64(img):
    buf = io.BytesIO(); img.save(buf, 'PNG', optimize=True); return base64.b64encode(buf.getvalue()).decode()


NEED = {'must': ('จำเป็น', 'must'), 'rec': ('แนะนำ', 'rec'), 'later': ('ซื้อทีหลังได้', 'later')}
# ชุดซื้อครั้งแรก = ของที่ใช้งานจริงที่ร้าน (1 จุดขาย + แม่ข่ายในเครื่องเดียว) และใช้ทดสอบระบบตอนนี้ไปก่อน
# (รูปวาด ไม่ใช้แล้ว, ชื่อ, จำนวน, ความจำเป็น, [สเปก], ใช้ทำอะไร, [ถามคนขาย / เช็คที่ร้าน])
ITEMS = [
    (None, 'คอมเครื่องหลัก (แม่ข่าย + จุดขาย)', '1 เครื่อง', 'must',
     ['Intel Core i5 Gen 12 ขึ้นไป (หรือ Ryzen 5 ขึ้นไป)', 'RAM 16GB', 'SSD NVMe 512GB', 'Windows 11 Pro 64-bit', 'ต่อจอได้ 2 จอพร้อมกัน (จอพนักงาน + จอลูกค้า)', 'USB 4 ช่องขึ้นไป · Gigabit LAN'],
     'รันฐานข้อมูล + ระบบทั้งร้าน และเป็นเครื่องขายหน้าร้าน · ตอนนี้ใช้ทดสอบแทนเครื่องพัฒนาได้เลย',
     ['ถาม: มีช่องต่อจอ 2 ช่องจริง (HDMI + HDMI/DisplayPort/VGA)', 'ถาม: Windows เป็น Pro หรือ Home และมีคีย์บอร์ด/เมาส์ในกล่องไหม (ต้องมีแป้นตัวเลข)']),
    (None, 'จอพนักงาน 24 นิ้ว', '1 จอ', 'must',
     ['23.8–24 นิ้ว IPS', 'Full HD 1920×1080', 'HDMI'],
     'หน้าขาย, Dashboard, รายงาน (จอสัมผัสไม่จำเป็น)', []),
    (None, 'จอลูกค้า', '1 จอ', 'must',
     ['15.6–21.5 นิ้ว Full HD', 'HDMI', 'ขาตั้งหรือแขนจับหันหาลูกค้า'],
     'แสดงรายการ ยอดเงิน เงินรับ เงินทอน ให้ลูกค้าเห็น',
     ['ต่อกับคอมเครื่องหลักเครื่องเดียวกัน (ระบบซิงก์ภายในเครื่อง)']),
    (None, 'เครื่องสแกนบาร์โค้ด 2D แบบมีสาย + ขาตั้ง', '1 เครื่อง', 'must',
     ['USB Plug & Play แบบ Keyboard HID', 'อ่าน EAN-13, Code 128, QR Code', 'อ่านบาร์โค้ดจากหน้าจอมือถือได้', 'มีขาตั้ง สแกนอัตโนมัติ'],
     'สแกนสินค้าเข้าตะกร้าในหน้าขาย · สแกนฉลากที่พิมพ์จากระบบ',
     ['ยิงบาร์โค้ดหน้าสุดท้ายของเอกสารนี้ใส่ Notepad ที่ร้าน ต้องได้ตัวเลขครบและขึ้นบรรทัดใหม่เอง (ส่ง Enter)']),
    (None, 'เครื่องพิมพ์ใบเสร็จ Thermal 80mm', '1 เครื่อง', 'must',
     ['กระดาษ 80mm (พื้นที่พิมพ์ 72mm) 203 dpi', 'ตัดกระดาษอัตโนมัติ', 'USB + LAN', 'ไดรเวอร์ Windows 11 ตั้งขนาดกระดาษ 80mm ได้', 'พอร์ตลิ้นชักเงิน (DK / RJ11 24V)'],
     'พิมพ์ใบเสร็จหลังรับเงิน · พิมพ์ซ้ำขึ้น "ສຳເນົາ" · ภาษาลาวบนกระดาษ',
     ['ถาม: มีไดรเวอร์ Windows ไหม (ระบบพิมพ์ผ่าน browser)', 'ลองพิมพ์หน้าเว็บภาษาลาวที่ร้านก่อนจ่าย']),
    (None, 'ลิ้นชักเก็บเงิน', '1 ใบ', 'must',
     ['ต่อกับเครื่องพิมพ์ใบเสร็จ (RJ11/RJ12 24V)', 'ช่องแบงก์ 4–5 ช่อง ช่องเหรียญ 5–8 ช่อง', 'มีกุญแจล็อก'],
     'เก็บเงินสดหลายสกุล · ระบบสั่งเปิดลิ้นชัก (H5) ทำหลังเจ้าของตอบ PD-2',
     ['ถาม: เสียบกับเครื่องพิมพ์ใบเสร็จตัวที่ซื้อแล้วเด้งเปิดได้']),
    (None, 'เครื่องพิมพ์ฉลากบาร์โค้ด', '1 เครื่อง', 'must',
     ['Direct thermal (ไม่ต้องใช้ผ้าหมึก)', '203 dpi', 'หน้ากว้างพิมพ์ 50mm ขึ้นไป', 'เซนเซอร์ช่องว่างฉลาก (gap)', 'USB (มี LAN ยิ่งดี) · ไดรเวอร์ Windows ตั้งขนาด 50×30mm ได้'],
     'พิมพ์ฉลาก 50×30 มม. จากใบรับสินค้าและหน้าสินค้า',
     ['ถาม: ใช้สติกเกอร์ 50×30 มม. ได้ และแกนม้วนขนาดเท่าไร']),
    (None, 'เครื่องพิมพ์ A4 เลเซอร์', '1 เครื่อง', 'must',
     ['เลเซอร์ขาวดำ', 'พิมพ์ 2 หน้าอัตโนมัติ (duplex)', 'LAN หรือ Wi-Fi (ใช้ร่วมกันทุกเครื่อง)', 'ประมาณ 30 แผ่น/นาที'],
     'ใบสั่งซื้อ (PO), ใบเสนอราคา, ใบรับเงิน/Invoice, ใบกำกับภาษี, รายงาน', []),
    (None, 'UPS เครื่องสำรองไฟ', '1 เครื่อง', 'must',
     ['1000VA / 600W ขึ้นไป', 'Line-interactive มี AVR', 'ช่องเสียบ 4 ช่องขึ้นไป'],
     'ไฟดับระหว่างบันทึกบิล ฐานข้อมูลไม่เสีย มีเวลาปิดเครื่อง · เสียบคอมเครื่องหลัก, จอ, Router',
     ['ไม่เสียบเครื่องพิมพ์เลเซอร์เข้า UPS (กินไฟสูง)']),
    (None, 'ฮาร์ดดิสก์สำรองข้อมูล 1TB', '2 ลูก', 'must',
     ['1TB ขึ้นไป', 'USB 3.0 ขึ้นไป'],
     'เก็บไฟล์สำรองฐานข้อมูลทุกวัน',
     ['สลับใช้ 2 ลูก เก็บไว้นอกร้าน 1 ลูก']),
    (None, 'กระดาษความร้อน 80×80 มม.', '1 ลัง (50 ม้วน)', 'must',
     ['กว้าง 80 มม.', 'ขนาดม้วนตามที่เครื่องพิมพ์รองรับ'],
     'ใบเสร็จ', []),
    (None, 'สติกเกอร์ฉลาก 50×30 มม.', '2 ม้วน', 'must',
     ['50×30 มม. ชนิด direct thermal', 'แกนม้วนตรงกับเครื่องพิมพ์ฉลาก'],
     'ฉลากบาร์โค้ดสินค้า', []),
    (None, 'สาย LAN Cat6 3 ม.', '2 เส้น', 'rec',
     ['Cat6 ยาว 3 เมตร (เดินจริงวัดหน้างาน)'],
     'ต่อคอมเครื่องหลักและเครื่องพิมพ์ใบเสร็จเข้า Router', []),
]


# รุ่นตัวอย่างที่ตรงสเปก + ราคาจากหน้าร้านออนไลน์ในไทย (เปิดดูหน้าเว็บจริง 2026-11-23) — ลำดับตรงกับ ITEMS
# (ไฟล์รูปใน img/, รุ่น, ราคาบาท/หน่วย หรือ None, ไม่รวม VAT?, จำนวนที่ใช้คิดยอด, ร้าน, ลิงก์, หมายเหตุ)
CHECKED = '23/11/2026'
PICKS = [
    ('mini_pc.jpg', 'Lenovo Mini PC i5-13420H / 8GB / 512GB / Win11 (12LN002GTB)', 24050, False, 1, 'JIB',
     'https://www.jib.co.th/web/product/readProduct/67276', 'RAM 8GB ต้องเพิ่มเป็น 16GB (ค่า RAM ยังไม่รวม) · ราคาอัปเดตล่าสุด 07/2025 · ทางเลือก ASUS V500 Mini Tower Ryzen 5 220/16GB/512GB 30,990'),
    ('monitor_staff.jpg', 'ViewSonic VA2432-H 23.8" IPS FHD 100Hz', 2950, False, 1, 'JIB',
     'https://www.jib.co.th/web/product/readProduct/67831', 'ราคาอัปเดตล่าสุด 09/2025'),
    ('monitor.jpg', 'Dell SE2225HM 21.5" FHD (HDMI)', 2400, False, 1, 'JIB',
     'https://www.jib.co.th/web/product/readProduct/78295', ''),
    ('scanner.jpg', 'Zebra DS2208 (USB + ขาตั้ง, รับประกัน 4 ปี)', 3700, True, 1, 'PS Solution',
     'https://pssolution.co.th/product/zebra-ds2208-%E0%B9%80%E0%B8%84%E0%B8%A3%E0%B8%B7%E0%B9%88%E0%B8%AD%E0%B8%87%E0%B8%AA%E0%B9%81%E0%B8%81%E0%B8%99%E0%B8%9A%E0%B8%B2%E0%B8%A3%E0%B9%8C%E0%B9%82%E0%B8%84%E0%B9%89%E0%B8%94/', ''),
    ('receipt_printer.jpg', 'Xprinter XP-N160II (USB + LAN)', 2200, False, 1, 'Xprinter Thailand',
     'https://www.xprinter.co.th/th/products/853560-xprinter-thermal-receipt-printer-80-mm-model-:-xp-n160ii', 'ราคาปกติ 3,500 · ร้าน PBA ขายรุ่น XP-N160II-UL 1,790'),
    ('cash_drawer.jpg', 'Maken SK460 (RJ11, 5 ช่องแบงก์ 8 ช่องเหรียญ)', 2400, True, 1, 'ESS Syntech',
     'https://www.esssyntech.com/product/maken-sk460-rj11-%E0%B8%A5%E0%B8%B4%E0%B9%89%E0%B8%99%E0%B8%8A%E0%B8%B1%E0%B8%81%E0%B9%80%E0%B8%81%E0%B9%87%E0%B8%9A%E0%B9%80%E0%B8%87%E0%B8%B4%E0%B8%99', ''),
    ('label_printer.jpg', 'Xprinter XP-420B (USB, Direct Thermal)', 2200, False, 1, 'Xprinter Thailand',
     'https://www.xprinter.co.th/th/products/852669-xprinter-label-printer-model-%3A-xp-420b-usb', 'รุ่น USB เริ่ม 2,200 · รุ่นเพิ่ม LAN/Bluetooth ถึง 4,000'),
    ('laser_printer.jpg', 'HP LaserJet M211dw (duplex, LAN + Wi-Fi)', 4580, False, 1, 'JIB',
     'https://www.jib.co.th/web/product/readProduct/55237', 'ราคาอัปเดต 07/2026 · หมึก HP 134A/134X'),
    ('ups.jpg', 'APC Easy UPS BV1000I-MST 1000VA/600W', 2990, False, 1, 'JIB',
     'https://www.jib.co.th/web/product/readProduct/42793', 'สั่งออนไลน์มีโปร 2,650'),
    ('backup_hdd.jpg', 'WD My Passport 1TB', 3250, False, 2, 'JIB',
     'https://www.jib.co.th/web/product/readProduct/39816', 'ราคาอัปเดต 20/11/2026 · บางสี 2,990'),
    ('thermal_paper.jpg', 'EasyPrint 80×80 มม. (มีแกน)', 28, False, 50, 'EasyPrint',
     'https://easyprinterthailand.com/thermal-paper-easyprint/', 'ราคาต่อม้วน'),
    ('label_roll.jpg', 'สติกเกอร์ Direct Thermal 50×30 มม.', None, False, 2, '—', '',
     'ไม่พบราคาขนาด 50×30 ที่ยืนยันได้ — ถามร้านที่ซื้อเครื่องพิมพ์ฉลาก (รูปเป็นสติกเกอร์ความร้อนขนาดอื่น)'),
    ('lan_cable.jpg', 'UNITEK Cat6 UTP 3 ม. (C1811GBK)', 109, False, 2, 'JIB',
     'https://www.jib.co.th/web/product/readProduct/85965', ''),
]


def with_vat(p, ex):
    """ราคารวม VAT 7% เป็นบาทเต็ม (ปัดขึ้นเมื่อมีเศษ) — คำนวณด้วยจำนวนเต็ม ไม่ใช้ float"""
    return -(-p * 107 // 100) if ex else p


def img_b64(name):
    return base64.b64encode(open(os.path.join(ROOT, 'img', name), 'rb').read()).decode()


def barcode_svgs():
    js = """
import('file:///%s/frontend/src/utils/barcode.js').then((m) => {
  const codes = ['2000000000015', '8850000000010', 'TK-SUS-000001'];
  console.log(JSON.stringify(codes.map((c) => ({ c, svg: m.barcodeSvg(c, { height: 60 }) }))));
});""" % PROJ.replace('\\', '/')
    out = subprocess.run(['node', '--input-type=module', '-e', js], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def build(path):
    esc = lambda s: (s or '').replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    money = lambda n: f'{n:,}'
    cards, rows = [], []
    tot_now = tot_all = 0
    for i, ((draw, name, qty, need, spec, use, ask), pk) in enumerate(zip(ITEMS, PICKS), 1):
        label, cls = NEED[need]
        photo, model, price, ex, n, store, url, note = pk
        if price is None:
            ptxt, line = 'สอบถามร้าน', None
        else:
            ptxt = f'฿{money(price)}' + (' (ยังไม่รวม VAT 7%)' if ex else '') + (f' × {n}' if n > 1 else '')
            line = with_vat(price, ex) * n
            tot_all += line
            if need != 'later': tot_now += line
        src = f'<a href="{esc(url)}">{esc(store)}</a>' if url else esc(store)
        rows.append(f'<tr><td>{i}</td><td>{esc(model)}</td><td class="r">{n}</td><td class="r">{money(line) if line is not None else "สอบถาม"}</td><td>{label}</td><td>{src}</td></tr>')
        cards.append(f'''<div class="card"><img src="data:image/jpeg;base64,{img_b64(photo)}" alt="">
<div><div class="t"><span>{i}. {esc(name)} × {esc(qty)}</span><span class="need {cls}">{label}</span></div>
<div class="pick">รุ่นตัวอย่าง: <b>{esc(model)}</b> · <span class="price">{ptxt}</span></div>
<div class="srcl">ร้าน: {src} · เช็ค {CHECKED}{(' · ' + esc(note)) if note else ''}</div>
<ul>{''.join(f'<li>{esc(s)}</li>' for s in spec)}</ul>
<div class="use"><b>ทดสอบ:</b> {esc(use)}</div>
{''.join(f'<div class="ask">✔ {esc(a)}</div>' for a in ask)}</div></div>''')
    codes = barcode_svgs()
    names = {'2000000000015': 'EAN-13 บาร์โค้ดร้าน (แบบที่ระบบสร้าง ขึ้นต้น 20)', '8850000000010': 'EAN-13 แบบบาร์โค้ดผู้ผลิต', 'TK-SUS-000001': 'Code 128 (รหัส SKU)'}
    bc = ''.join(f'<div class="bc"><div class="bcl">{names[x["c"]]}</div><div class="bcs">{x["svg"]}</div><div class="bcc">{x["c"]}</div></div>' for x in codes)
    logo = os.path.relpath(os.path.join(PROJ, 'frontend', 'public', 'brand', 'logo.webp'), ROOT).replace('\\', '/')
    html = f'''<!doctype html><html lang="th"><head><meta charset="utf-8"><title>TK — อุปกรณ์ชุดแรก (ทดสอบ + ใช้งานจริง)</title>
<style>
@page {{ size: A4; margin: 12mm 12mm 14mm; }}
* {{ box-sizing: border-box; }}
body {{ font-family: 'Leelawadee UI', Tahoma, sans-serif; color: #1d2433; font-size: 11.5px; line-height: 1.5; margin: 0; }}
header {{ display: flex; gap: 14px; align-items: center; border-bottom: 2px solid #1d2433; padding-bottom: 8px; margin-bottom: 8px; }}
header img {{ width: 60px; height: 60px; object-fit: contain; }}
h1 {{ font-size: 20px; margin: 0; }}
.sub {{ color: #667085; }}
.chip {{ display: inline-block; background: #e7f4ec; color: #2e7d4f; border-radius: 99px; padding: 1px 10px; font-size: 10.5px; font-weight: 600; margin-top: 3px; }}
.intro {{ background: #f6f7f9; border-radius: 8px; padding: 8px 12px; margin-bottom: 6px; }}
.card {{ display: grid; grid-template-columns: 120px 1fr; gap: 14px; padding: 10px 2px; border-bottom: 1px solid #eef0f3; break-inside: avoid; }}
.card img {{ width: 120px; height: 120px; border-radius: 10px; object-fit: contain; background: #fff; border: 1px solid #eef0f3; }}
.pick {{ margin-top: 2px; }} .price {{ color: #b42318; font-weight: 700; }}
.srcl {{ color: #667085; font-size: 10px; }} a {{ color: #1f5fbf; text-decoration: none; }}
table.sum {{ width: 100%; border-collapse: collapse; margin: 6px 0; }}
table.sum th, table.sum td {{ border-bottom: 1px solid #eef0f3; padding: 4px 6px; text-align: left; }}
table.sum th {{ background: #f6f7f9; }} .r {{ text-align: right !important; font-variant-numeric: tabular-nums; }}
table.sum tfoot td {{ font-weight: 700; border-top: 2px solid #1d2433; }}
.warn {{ background: #fff6e5; color: #7a4b00; border-radius: 8px; padding: 6px 10px; font-size: 10.8px; }}
.t {{ font-weight: 700; font-size: 14px; display: flex; justify-content: space-between; gap: 8px; }}
.need {{ font-size: 10px; font-weight: 600; border-radius: 99px; padding: 1px 8px; white-space: nowrap; align-self: flex-start; }}
.need.must {{ background: #fde8e7; color: #b42318; }} .need.rec {{ background: #e7f4ec; color: #2e7d4f; }} .need.later {{ background: #eef0f3; color: #475467; }}
ul {{ margin: 3px 0 3px 18px; padding: 0; }}
.use {{ color: #344054; }} .ask {{ color: #7a4b00; font-size: 10.8px; }}
h2 {{ font-size: 16px; margin: 0 0 6px; }}
.page {{ break-before: page; }}
.bc {{ border: 1px dashed #98a2b3; border-radius: 8px; padding: 10px 14px; margin: 10px 0; text-align: center; }}
.bcl {{ font-weight: 600; margin-bottom: 6px; }}
.bcs svg {{ width: 70mm; height: 22mm; }}
.bcc {{ font-family: Consolas, monospace; font-size: 13px; letter-spacing: 1px; }}
.steps li {{ margin: 3px 0; }}
footer {{ color: #98a2b3; font-size: 10px; margin-top: 8px; }}
</style></head><body>
<header><img src="{logo}" alt=""><div><h1>อุปกรณ์ชุดแรก: ทดสอบตอนนี้ แล้วใช้งานจริงที่ร้าน</h1>
<div class="sub">TK Auto Service POS · สเปกเกรดใช้งานจริง (production) · 1 จุดขาย โดยใช้คอมเครื่องหลักเป็นแม่ข่ายด้วย</div>
<span class="chip">ใช้กับ: หน้าขาย POS · สแกนบาร์โค้ด · พิมพ์ใบเสร็จ 80mm · พิมพ์ฉลาก 50×30 · พิมพ์ PO / ใบรับเงิน A4 · จอลูกค้า</span></div></header>
<div class="intro">ซื้อครั้งเดียว ทดสอบระบบกับของจริงก่อน แล้วยกทั้งชุดไปตั้งที่ร้าน · ยังไม่รวม Router/Switch/Wi-Fi, แท็บเล็ตพนักงานขายและช่าง, สแกนเนอร์ไร้สายของคลัง (ดูเอกสาร TK_POS_Hardware_Spec ซื้อตอนติดตั้งที่ร้าน) · รุ่นและรูปเป็นสินค้าจริงที่ตรงสเปก ใช้เป็นตัวอย่างตอนไปซื้อ — รุ่นอื่นที่สเปกตรงกันใช้แทนได้ · ราคาจากหน้าร้านออนไลน์ในไทย (บาท) เช็ควันที่ {CHECKED} · ข้อ "✔" คือสิ่งที่ต้องถามหรือลองที่ร้านก่อนจ่ายเงิน</div>
{''.join(cards)}
<section class="page"><h2>สรุปราคา (บาท)</h2>
<table class="sum"><thead><tr><th>#</th><th>รุ่นตัวอย่าง</th><th class="r">จำนวน</th><th class="r">รวม (รวม VAT)</th><th>ความจำเป็น</th><th>ร้าน</th></tr></thead>
<tbody>{''.join(rows)}</tbody>
<tfoot><tr><td></td><td colspan="2">รวมทั้งชุด (ไม่รวมสติกเกอร์ 50×30 ที่ยังไม่มีราคา และค่าเพิ่ม RAM)</td><td class="r">{money(tot_all)}</td><td colspan="2"></td></tr></tfoot></table>
<div class="warn">ราคาเป็นราคาหน้าร้านออนไลน์ในประเทศไทย ณ วันที่ {CHECKED} เปลี่ยนได้ตามโปรโมชันและสต็อก ไม่รวมค่าส่ง/ภาษีนำเข้าลาว · ร้านที่ระบุ "ยังไม่รวม VAT 7%" คิด VAT เพิ่มในยอดรวมแล้ว (ปัดขึ้นเป็นบาท) · ซื้อในลาวราคาอาจต่างจากนี้ ใช้สเปกและรุ่นในเอกสารนี้เทียบราคา</div>
</section>
<section class="page"><h2>บาร์โค้ดสำหรับลองเครื่องสแกนที่ร้าน</h2>
<ol class="steps"><li>เปิด Notepad บนคอมของร้าน แล้วเสียบเครื่องสแกน</li><li>ยิงบาร์โค้ดด้านล่างทีละอัน (เปิดไฟล์นี้บนมือถือก็ได้ หรือพิมพ์ออกมา)</li>
<li>ต้องได้ตัวเลข/ตัวอักษรตรงกับที่เขียนใต้บาร์โค้ด และเคอร์เซอร์ขึ้นบรรทัดใหม่เอง (แปลว่าส่ง Enter) — ถ้าไม่ขึ้นบรรทัดใหม่ ให้ร้านตั้งค่า Enter ให้</li>
<li>ถ้าตัวอักษรออกมาแปลก ๆ ให้เปลี่ยนภาษาคีย์บอร์ดเป็นอังกฤษแล้วลองใหม่</li><li>ลอง QR Code อะไรก็ได้ในมือถือ (เช่น QR โอนเงิน) เพื่อเช็คว่าอ่าน 2D ได้</li></ol>
{bc}
<footer>จัดทำโดยทีมพัฒนาระบบ · บาร์โค้ดวาดด้วยตัววาดเดียวกับระบบ (ฉลากที่ระบบพิมพ์จะหน้าตาแบบนี้)</footer></section>
</body></html>'''
    open(path, 'w', encoding='utf-8').write(html)


if __name__ == '__main__':
    build(os.path.join(ROOT, 'TK_First_Purchase_Set.html'))
    print('ok', len(ITEMS), 'items')
