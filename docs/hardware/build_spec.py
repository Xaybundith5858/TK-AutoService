# สร้างชุดสเปกอุปกรณ์ TK Auto Service POS → Excel + HTML (แล้วพิมพ์เป็น PDF ด้วย Edge)
# รัน: python -I docs/hardware/build_spec.py  (จากโฟลเดอร์โปรเจกต์)
# สเปกอิงการทำงานจริงของระบบ: เว็บบนเครื่องแม่ข่ายในร้าน, พิมพ์ผ่าน browser (ฟอนต์ลาว), จอลูกค้าซิงก์ในเครื่องเดียวกัน,
# สแกนเนอร์แบบคีย์บอร์ด (HID), ฉลาก 50×30, ไม่มีบัตรเครดิต / API ธนาคาร · ไม่ใส่ราคา (ร้านกรอกเอง)
import base64, io, os, sys
from PIL import Image, ImageDraw, ImageFont
from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

ROOT = os.path.dirname(os.path.abspath(__file__))
MDI = os.path.join(ROOT, '..', '..', 'frontend', 'node_modules', '@mdi', 'font', 'fonts', 'materialdesignicons-webfont.ttf')
ICON = {
    'server': 0xF048B, 'pc': 0xF0AAB, 'monitor': 0xF0379, 'display': 0xF037A, 'scan': 0xF0072, 'receipt': 0xF1057,
    'drawer': 0xF0CF4, 'tablet': 0xF04F6, 'printer': 0xF042A, 'label': 0xF0316, 'ups': 0xF1C3B, 'router': 0xF0469,
    'switch': 0xF0317, 'ap': 0xF0003, 'disk': 0xF02CA, 'keyboard': 0xF0313, 'qr': 0xF0433, 'laptop': 0xF0322,
    'cable': 0xF0201, 'paper': 0xF19DC, 'tag': 0xF04FC,
}
NEED = {'must': 'จำเป็น', 'rec': 'แนะนำ', 'opt': 'เพิ่มทีหลังได้'}

# (key, ชื่อกลุ่ม, ใครใช้, สีพื้นรูป, สีไอคอน, รายการ)
# รายการ: (icon, ชื่อ, จำนวน, หน่วย, ความจำเป็น, [สเปก], ใช้ทำอะไรในระบบ, หมายเหตุ)
GROUPS = [
    ('server', 'เครื่องแม่ข่ายและสำรองข้อมูล', 'ทั้งร้าน (ตั้งในห้องสำนักงาน)', '#e8eef8', '#2f5597', [
        ('server', 'Mini PC เครื่องแม่ข่าย', 1, 'เครื่อง', 'must',
         ['Intel Core i5 Gen 12 ขึ้นไป (หรือ AMD Ryzen 5 5600 ขึ้นไป)', 'RAM 16GB', 'SSD NVMe 512GB', 'Windows 11 Pro 64-bit', 'Gigabit LAN (RJ45)', 'USB อย่างน้อย 4 ช่อง'],
         'รันฐานข้อมูล MySQL + ระบบหลังบ้าน + หน้าเว็บ POS ทุกเครื่องในร้านเปิดผ่าน browser',
         'ตั้ง IP คงที่ · เปิดตลอดเวลาที่ร้านเปิด · ร้านเล็กใช้เครื่องแคชเชียร์เป็นแม่ข่ายได้ ถ้าสเปกเท่านี้'),
        ('ups', 'UPS เครื่องสำรองไฟ', 1, 'เครื่อง', 'must',
         ['1000VA / 600W ขึ้นไป', 'Line-interactive มี AVR', 'สำรองไฟได้อย่างน้อย 10 นาที', 'ช่องเสียบอย่างน้อย 4 ช่อง'],
         'ไฟดับระหว่างบันทึกบิล ฐานข้อมูลไม่เสีย มีเวลาปิดเครื่องอย่างปลอดภัย',
         'เสียบ: แม่ข่าย, Router, Switch, PC แคชเชียร์'),
        ('disk', 'ฮาร์ดดิสก์ภายนอก (สำรองข้อมูล)', 2, 'ลูก', 'must',
         ['SSD หรือ HDD 1TB', 'USB 3.0 ขึ้นไป'],
         'เก็บไฟล์สำรองฐานข้อมูลประจำวัน',
         'สลับใช้ 2 ลูก เก็บไว้นอกร้าน 1 ลูก (กันไฟไหม้/ขโมย)'),
    ]),
    ('cashier', 'จุดขาย / แคชเชียร์', 'พนักงานแคชเชียร์ (ราคาต่อ 1 จุดขาย)', '#fdeee4', '#c55a11', [
        ('pc', 'PC แคชเชียร์', 1, 'เครื่อง', 'must',
         ['Intel Core i3 Gen 12 ขึ้นไป', 'RAM 8GB', 'SSD 256GB', 'Windows 11', 'ช่องต่อจอ 2 ช่อง (HDMI + HDMI/DisplayPort)', 'USB อย่างน้อย 4 ช่อง · Gigabit LAN'],
         'เปิดหน้าขาย สแกนสินค้า รับเงิน พิมพ์ใบเสร็จ',
         'ต้องต่อจอได้ 2 จอ (จอพนักงาน + จอลูกค้า) · ไม่ต้องซื้อถ้าใช้ Mini PC แม่ข่ายเป็นเครื่องแคชเชียร์'),
        ('monitor', 'จอพนักงาน', 1, 'จอ', 'must',
         ['24 นิ้ว IPS', 'Full HD 1920×1080', 'HDMI'],
         'หน้าขาย, Dashboard, รายงาน',
         'จอสัมผัสไม่จำเป็น ระบบใช้เมาส์/คีย์บอร์ดและคีย์ลัด F2 F4 F8 F9 ได้ครบ'),
        ('display', 'จอลูกค้า', 1, 'จอ', 'must',
         ['15.6–21.5 นิ้ว', 'Full HD', 'HDMI', 'ขาตั้งหรือแขนจับหันหาลูกค้า'],
         'แสดงรายการสินค้า ยอดเงิน เงินรับ เงินทอน และบัญชีรับโอนให้ลูกค้าเห็น',
         'ต้องต่อกับ PC แคชเชียร์เครื่องเดียวกัน (ระบบซิงก์ภายในเครื่อง) ไม่ใช่จอแยกเครื่อง'),
        ('scan', 'เครื่องสแกนบาร์โค้ด 2D (มีสาย)', 1, 'เครื่อง', 'must',
         ['USB Plug & Play แบบ Keyboard HID', 'อ่าน EAN-13, Code 128, QR Code', 'อ่านจากหน้าจอมือถือได้', 'มีขาตั้ง สแกนอัตโนมัติ (hands-free)', 'ตั้งให้ส่ง Enter ท้ายรหัสได้'],
         'สแกนสินค้าเข้าตะกร้าในหน้าขาย ยิงได้ทันทีไม่ต้องคลิกช่องค้นหา',
         'บาร์โค้ดร้านที่ระบบสร้างเป็น EAN-13 ขึ้นต้น 20'),
        ('receipt', 'เครื่องพิมพ์ใบเสร็จ', 1, 'เครื่อง', 'must',
         ['Thermal 80mm (พื้นที่พิมพ์ 72mm) 203 dpi', 'ESC/POS', 'USB + LAN', 'ตัดกระดาษอัตโนมัติ · ความเร็ว 200 mm/s ขึ้นไป', 'มีไดรเวอร์ Windows 11 ตั้งกระดาษ 80mm ได้', 'มีพอร์ตลิ้นชักเงิน (DK / RJ11 24V)'],
         'พิมพ์ใบเสร็จ 80mm หลังรับเงิน พิมพ์ซ้ำขึ้นคำว่า "ສຳເນົາ"',
         'ระบบพิมพ์ผ่าน browser เพื่อให้ภาษาลาวออกถูก จึงต้องมีไดรเวอร์ Windows (คำถาม PD-1)'),
        ('drawer', 'ลิ้นชักเก็บเงิน', 1, 'ใบ', 'must',
         ['ต่อกับเครื่องพิมพ์ใบเสร็จ (RJ11/RJ12 24V)', 'ช่องแบงก์ 4–5 ช่อง ช่องเหรียญ 5–8 ช่อง', 'มีกุญแจล็อก', 'ขนาดช่องใส่แบงก์กีบและบาทได้'],
         'เก็บเงินสดหลายสกุล (กีบ บาท ดอลลาร์)',
         'การสั่งเปิดลิ้นชักจากระบบทำในขั้น H5 หลังเจ้าของตอบว่าใครเปิดได้ (PD-2)'),
        ('keyboard', 'คีย์บอร์ด + เมาส์', 1, 'ชุด', 'must',
         ['USB', 'คีย์บอร์ดมีปุ่ม F1–F12 และแป้นตัวเลข (Numpad)'],
         'คีย์ลัดหน้าขาย และกรอกจำนวนเงิน', ''),
        ('qr', 'ป้าย QR รับโอน', 1, 'ป้าย', 'rec',
         ['QR ของบัญชีธนาคารร้าน พิมพ์เคลือบ', 'ขาตั้งหน้าเคาน์เตอร์'],
         'ลูกค้าสแกนโอนเงิน แคชเชียร์ดูยอดเข้าแล้วกดยืนยันในระบบ',
         'ระบบไม่เชื่อมต่อ API ธนาคาร (คำถาม PD-3 เรื่องรูป QR บนจอลูกค้า)'),
    ]),
    ('sales', 'พนักงานขาย (ให้คำปรึกษาหน้าร้าน)', 'พนักงานขาย', '#e7f4ec', '#2e7d4f', [
        ('tablet', 'แท็บเล็ต', 1, 'เครื่อง', 'rec',
         ['10–11 นิ้ว', 'Android 12 ขึ้นไป หรือ iPad', 'RAM 4GB ขึ้นไป', 'Wi-Fi 5 (802.11ac) ขึ้นไป', 'เคสกันกระแทก'],
         'ค้นสินค้าตามรุ่นรถ/สเปก ดูสต็อก ทำใบเสนอราคาและสั่งจองกับลูกค้าที่หน้าร้าน',
         'ใช้ Chrome หรือ Safari รุ่นล่าสุด · เพิ่มจำนวนตามพนักงานขาย'),
    ]),
    ('tech', 'ช่างติดตั้ง', 'ช่าง (ราคาต่อ 1–2 ช่องซ่อม)', '#f1ecfa', '#6a4c9c', [
        ('tablet', 'แท็บเล็ตช่าง', 1, 'เครื่อง', 'rec',
         ['10 นิ้ว', 'RAM 4GB ขึ้นไป', 'Wi-Fi 5 ขึ้นไป', 'เคสกันกระแทก + ฟิล์มกันรอย', 'ขาตั้งหรือที่แขวนในช่องซ่อม'],
         'เปิดใบงาน ดูรายการที่ต้องติดตั้ง ดูข้อมูลรถลูกค้า กดเริ่ม/ปิดงาน',
         '1 เครื่องต่อ 1–2 ช่องซ่อม · ช่างไม่เห็นราคาทุนตามสิทธิ์ในระบบ'),
    ]),
    ('stock', 'คลังสินค้า / รับของ', 'พนักงานคลัง', '#fdf3dc', '#9c6b00', [
        ('pc', 'PC หรือโน้ตบุ๊กคลัง', 1, 'เครื่อง', 'must',
         ['Intel Core i3 Gen 12 ขึ้นไป', 'RAM 8GB', 'SSD 256GB', 'Windows 11', 'ถ้าเป็น PC: จอ 21.5 นิ้วขึ้นไป'],
         'รับของตามใบสั่งซื้อ ตรวจนับสต็อก พิมพ์ฉลากบาร์โค้ด', ''),
        ('scan', 'เครื่องสแกนบาร์โค้ดไร้สาย 2D', 1, 'เครื่อง', 'must',
         ['2.4GHz หรือ Bluetooth ระยะ 30 เมตรขึ้นไป', 'แบตใช้ได้ทั้งวัน', 'โหมดจำข้อมูลเมื่อหลุดสัญญาณ', 'อ่าน EAN-13, Code 128, QR', 'แบบ Keyboard HID'],
         'สแกนสินค้าตอนรับของและตรวจนับในคลัง', ''),
        ('label', 'เครื่องพิมพ์ฉลากบาร์โค้ด', 1, 'เครื่อง', 'must',
         ['Direct thermal (หรือ thermal transfer ถ้าต้องการฉลากทนนาน)', '203 dpi', 'หน้ากว้างพิมพ์ 50mm ขึ้นไป (รองรับถึง 4 นิ้ว/108mm)', 'เซนเซอร์ช่องว่างฉลาก (gap)', 'USB (มี LAN ยิ่งดี)', 'มีไดรเวอร์ Windows ตั้งขนาด 50×30mm ได้'],
         'พิมพ์ฉลาก 50×30 มม. จากใบรับสินค้า จำนวนตามที่รับเข้า',
         'ใช้สติกเกอร์ 50×30 มม.'),
    ]),
    ('office', 'ผู้จัดการ / บัญชี / สำนักงาน', 'เจ้าของ ผู้จัดการ บัญชี', '#e9f3f7', '#1f6f8b', [
        ('laptop', 'PC หรือโน้ตบุ๊กสำนักงาน', 1, 'เครื่อง', 'must',
         ['Intel Core i5 Gen 12 ขึ้นไป', 'RAM 16GB', 'SSD 512GB', 'Windows 11', 'จอ 24 นิ้ว Full HD'],
         'Dashboard รายงาน ชุดข้อมูลบัญชี Excel ตั้งค่าระบบ ตั้งเรตเงิน', ''),
        ('printer', 'เครื่องพิมพ์ A4', 1, 'เครื่อง', 'must',
         ['เลเซอร์ขาวดำ', 'พิมพ์ 2 หน้าอัตโนมัติ (duplex)', 'LAN หรือ Wi-Fi', '30 แผ่น/นาทีขึ้นไป'],
         'ใบเสนอราคา ใบสั่งซื้อ ใบกำกับภาษี ใบส่งของ รายงาน', 'ใช้ร่วมกันทุกเครื่องผ่านเครือข่าย'),
    ]),
    ('network', 'เครือข่าย', 'ทั้งร้าน', '#eef0f3', '#4a5563', [
        ('router', 'Router อินเทอร์เน็ต', 1, 'เครื่อง', 'must',
         ['Gigabit', 'ล็อก IP ให้เครื่องแม่ข่ายได้ (DHCP reservation)'],
         'เชื่อมทุกเครื่องในร้าน', 'ใช้ของผู้ให้บริการอินเทอร์เน็ตได้ถ้าตรงสเปก'),
        ('switch', 'Switch', 1, 'เครื่อง', 'must',
         ['Gigabit 8 พอร์ต (unmanaged พอ)'],
         'ต่อสาย LAN แม่ข่าย PC แคชเชียร์ เครื่องพิมพ์', ''),
        ('ap', 'Wi-Fi Access Point', 1, 'เครื่อง', 'must',
         ['Wi-Fi 6 (802.11ax)', 'PoE หรือมีอะแดปเตอร์', 'ติดให้สัญญาณถึงหน้าร้าน ช่องซ่อม และคลัง'],
         'แท็บเล็ตพนักงานขายและช่าง', 'ร้านกว้างหรือมีผนังกั้นอาจต้อง 2 ตัว'),
        ('cable', 'สาย LAN + ปลั๊กกันไฟกระชาก', 1, 'ชุด', 'must',
         ['สาย LAN Cat6 ตามระยะหน้างาน', 'รางปลั๊กมีกันไฟกระชาก'],
         'เดินสายเครื่องที่ตั้งประจำ', 'จำนวนสายวัดหน้างาน'),
    ]),
    ('supply', 'วัสดุสิ้นเปลือง (ซื้อครั้งแรก)', 'แคชเชียร์ คลัง สำนักงาน', '#f6efe9', '#8a5a3c', [
        ('paper', 'กระดาษความร้อน 80×80 มม.', 1, 'ลัง', 'must',
         ['กว้าง 80 มม.', 'ขนาดม้วนตามที่เครื่องพิมพ์รองรับ'],
         'ใบเสร็จ', ''),
        ('tag', 'สติกเกอร์ฉลาก 50×30 มม.', 1, 'ลัง', 'must',
         ['ขนาด 50×30 มม.', 'ชนิดตามเครื่อง (direct thermal / thermal transfer)', 'แกนม้วนตามเครื่องพิมพ์ฉลาก'],
         'ฉลากบาร์โค้ดสินค้า', ''),
        ('printer', 'กระดาษ A4 + โทนเนอร์', 1, 'ชุด', 'must',
         ['กระดาษ A4 80 แกรม', 'โทนเนอร์ตรงรุ่นเครื่องพิมพ์'],
         'เอกสาร A4', ''),
    ]),
]

CHECKS = [
    'ทุกเครื่องเปิดระบบด้วย Google Chrome หรือ Microsoft Edge รุ่นล่าสุด',
    'เครื่องสแกน: แบบ Keyboard HID และตั้งให้ส่ง Enter ท้ายรหัส · ตอนยิงให้คีย์บอร์ดเป็นภาษาอังกฤษ',
    'เครื่องพิมพ์ใบเสร็จและเครื่องพิมพ์ฉลาก: ต้องมีไดรเวอร์ Windows 11 (มีแค่ ESC/POS SDK ไม่พอ)',
    'PC แคชเชียร์ต้องต่อจอได้ 2 จอ และจอลูกค้าต้องต่อกับเครื่องแคชเชียร์เครื่องเดียวกัน',
    'ลิ้นชักเงินต้องพอร์ตตรงกับเครื่องพิมพ์ใบเสร็จ (RJ11/RJ12 24V)',
    'เครื่องแม่ข่ายต้องได้ IP คงที่ และเสียบ UPS',
    'ไม่ต้องซื้อ: เครื่องรูดบัตร (ร้านรับเงินสดและโอนเท่านั้น), โปรแกรม POS อื่น, Cloud Server',
]
PENDING = [
    ('PD-1', 'รุ่นเครื่องพิมพ์ใบเสร็จ ต่อ USB หรือ LAN และขนาดกระดาษ (สเปกนี้เลือกแบบมีทั้ง USB+LAN และ 80 มม.)'),
    ('PD-2', 'ใครเปิดลิ้นชักเงินได้ และเปิดเมื่อไร'),
    ('PD-3', 'จอลูกค้าแสดงเลขบัญชี/รูป QR ธนาคารหรือไม่'),
    ('PD-4', 'พิมพ์ใบเสร็จอัตโนมัติหลังรับเงิน หรือกดปุ่มเอง'),
    ('PD-5', 'ภาษาและสกุลเงินบนใบเสร็จ'),
]


def icon_png(code, bg, fg, size=240):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, size - 1, size - 1), radius=size // 6, fill=bg)
    f = ImageFont.truetype(MDI, int(size * 0.62))
    ch = chr(code)
    l, t, r, b = d.textbbox((0, 0), ch, font=f)
    d.text(((size - (r - l)) / 2 - l, (size - (b - t)) / 2 - t), ch, font=f, fill=fg)
    return img


def png_bytes(img):
    buf = io.BytesIO(); img.save(buf, 'PNG'); return buf.getvalue()


def rows():
    n = 0
    for gk, gname, who, bg, fg, items in GROUPS:
        for it in items:
            n += 1
            yield n, gk, gname, who, bg, fg, it


def build_excel(path):
    wb = Workbook()
    ws = wb.active; ws.title = 'รายการซื้อ'
    F = 'Leelawadee UI'
    thin = Side(style='thin', color='D0D5DD')
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    ws['A1'] = 'TK Auto Service — รายการอุปกรณ์สำหรับระบบ POS (Car Accessories)'
    ws['A1'].font = Font(name=F, size=15, bold=True)
    ws['A2'] = 'สเปกขั้นต่ำตามการทำงานจริงของระบบ · ราคาให้ร้านกรอกเองตามใบเสนอราคาผู้ขาย · ช่อง "รวม" คำนวณอัตโนมัติ'
    ws['A2'].font = Font(name=F, size=10, color='667085')
    head = ['#', 'รูป', 'กลุ่ม / ผู้ใช้', 'อุปกรณ์', 'จำนวน', 'หน่วย', 'ความจำเป็น', 'สเปกขั้นต่ำ', 'ใช้ทำอะไรในระบบ', 'หมายเหตุ', 'ราคา/หน่วย (กรอก)', 'รวม']
    ws.append([]); ws.append(head)
    hr = 4
    for c in range(1, len(head) + 1):
        cell = ws.cell(hr, c); cell.font = Font(name=F, bold=True, color='FFFFFF'); cell.fill = PatternFill('solid', fgColor='2F3B4C')
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True); cell.border = box
    widths = [5, 11, 22, 26, 8, 8, 12, 46, 34, 34, 15, 15]
    for i, w in enumerate(widths): ws.column_dimensions[chr(65 + i)].width = w
    r = hr
    last_group = None
    need_fill = {'must': 'FDE8E7', 'rec': 'E7F4EC', 'opt': 'EEF0F3'}
    for n, gk, gname, who, bg, fg, it in rows():
        ic, name, qty, unit, need, spec, use, note = it
        if gk != last_group:
            r += 1
            ws.cell(r, 1, gname + '  ·  ' + who).font = Font(name=F, bold=True, size=11, color=fg.lstrip('#'))
            ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=len(head))
            ws.cell(r, 1).fill = PatternFill('solid', fgColor=bg.lstrip('#'))
            ws.row_dimensions[r].height = 22
            last_group = gk
        r += 1
        vals = [n, '', gname, name, qty, unit, NEED[need], '\n'.join('• ' + s for s in spec), use, note, None, f'=IF(K{r}="","",E{r}*K{r})']
        for c, v in enumerate(vals, 1):
            cell = ws.cell(r, c, v)
            cell.font = Font(name=F, size=10, bold=(c == 4))
            cell.alignment = Alignment(vertical='top', wrap_text=True, horizontal='center' if c in (1, 5, 6, 7) else 'left')
            cell.border = box
        ws.cell(r, 7).fill = PatternFill('solid', fgColor=need_fill[need])
        ws.cell(r, 11).fill = PatternFill('solid', fgColor='FFFBEA')
        ws.cell(r, 11).number_format = '#,##0'; ws.cell(r, 12).number_format = '#,##0'
        ws.row_dimensions[r].height = max(66, 15 * len(spec) + 8)
        img = XLImage(io.BytesIO(png_bytes(icon_png(ICON[ic], bg, fg, 120).resize((70, 70)))))
        img.width = img.height = 70
        ws.add_image(img, f'B{r}')
    r += 2
    ws.cell(r, 10, 'รวมทั้งหมด').font = Font(name=F, bold=True)
    ws.cell(r, 12, f'=SUM(L{hr + 1}:L{r - 2})').font = Font(name=F, bold=True)
    ws.cell(r, 12).number_format = '#,##0'
    ws.freeze_panes = f'E{hr + 1}'
    ws.page_setup.orientation = 'landscape'; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    ws2 = wb.create_sheet('เช็คก่อนซื้อ')
    ws2.column_dimensions['A'].width = 8; ws2.column_dimensions['B'].width = 110
    ws2['A1'] = 'สิ่งที่ต้องเช็คตอนซื้อ (ให้ใช้กับระบบได้)'; ws2['A1'].font = Font(name=F, size=13, bold=True)
    for i, c in enumerate(CHECKS, 3):
        ws2.cell(i, 1, '☐').font = Font(name=F, size=12); ws2.cell(i, 2, c).font = Font(name=F, size=11)
        ws2.cell(i, 2).alignment = Alignment(wrap_text=True)
    k = 3 + len(CHECKS) + 1
    ws2.cell(k, 1, 'คำถามที่รอเจ้าของร้านตอบ (เกี่ยวกับอุปกรณ์)').font = Font(name=F, size=13, bold=True)
    for i, (pid, q) in enumerate(PENDING, k + 2):
        ws2.cell(i, 1, pid).font = Font(name=F, bold=True); ws2.cell(i, 2, q).font = Font(name=F, size=11)

    ws3 = wb.create_sheet('สรุปตามกลุ่ม')
    ws3.append(['กลุ่ม', 'ผู้ใช้', 'จำนวนรายการ', 'จำเป็น', 'แนะนำ'])
    for c in ws3[1]: c.font = Font(name=F, bold=True)
    for gk, gname, who, bg, fg, items in GROUPS:
        ws3.append([gname, who, len(items), sum(1 for i in items if i[4] == 'must'), sum(1 for i in items if i[4] == 'rec')])
    for col, w in zip('ABCDE', (36, 40, 14, 10, 10)): ws3.column_dimensions[col].width = w
    for row in ws3.iter_rows(min_row=2):
        for c in row: c.font = Font(name=F)
    wb.save(path)


def build_html(path):
    esc = lambda s: (s or '').replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    total = sum(len(g[5]) for g in GROUPS)
    parts = []
    for gi, (gk, gname, who, bg, fg, items) in enumerate(GROUPS, 1):
        cards = []
        for it in items:
            ic, name, qty, unit, need, spec, use, note = it
            b64 = base64.b64encode(png_bytes(icon_png(ICON[ic], bg, fg))).decode()
            cards.append(f'''<div class="card"><img src="data:image/png;base64,{b64}" alt="">
<div class="body"><div class="t"><span>{esc(name)} × {qty} {esc(unit)}</span><span class="need {need}">{NEED[need]}</span></div>
<ul>{''.join(f'<li>{esc(s)}</li>' for s in spec)}</ul>
<div class="use">ใช้ทำ: {esc(use)}</div>{f'<div class="note">หมายเหตุ: {esc(note)}</div>' if note else ''}</div></div>''')
        parts.append(f'''<section><h2 style="--g:{fg};--gb:{bg}"><span class="n">{gi}</span>{esc(gname)}<small>{esc(who)}</small></h2>{''.join(cards)}</section>''')
    html = f'''<!doctype html><html lang="th"><head><meta charset="utf-8"><title>TK Auto Service — สเปกอุปกรณ์ POS</title>
<style>
@page {{ size: A4; margin: 12mm 12mm 14mm; }}
* {{ box-sizing: border-box; }}
body {{ font-family: 'Leelawadee UI', 'Phetsarath OT', Tahoma, sans-serif; color: #1d2433; font-size: 11.5px; line-height: 1.5; margin: 0; }}
header {{ border-bottom: 2px solid #1d2433; padding-bottom: 8px; margin-bottom: 10px; display: flex; gap: 14px; align-items: center; }}
header img {{ width: 64px; height: 64px; object-fit: contain; }}
h1 {{ font-size: 20px; margin: 0; }}
.sub {{ color: #667085; font-size: 11px; }}
.chip {{ display: inline-block; background: #e7f4ec; color: #2e7d4f; border-radius: 99px; padding: 1px 10px; font-size: 10.5px; font-weight: 600; margin-top: 4px; }}
.summary {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin: 8px 0 12px; }}
.summary div {{ border: 1px solid #e4e7ec; border-radius: 8px; padding: 6px 8px; }}
.summary b {{ display: block; font-size: 12px; }}
section {{ margin-bottom: 8px; }}
h2 {{ font-size: 15px; margin: 12px 0 6px; padding: 6px 10px; background: var(--gb); color: var(--g); border-radius: 8px; display: flex; align-items: center; gap: 8px; break-after: avoid; }}
h2 .n {{ background: var(--g); color: #fff; border-radius: 6px; width: 22px; height: 22px; display: inline-grid; place-items: center; font-size: 12px; }}
h2 small {{ margin-left: auto; font-weight: 400; color: #475467; font-size: 11px; }}
.card {{ display: grid; grid-template-columns: 78px 1fr; gap: 12px; padding: 8px 4px; border-bottom: 1px solid #eef0f3; break-inside: avoid; }}
.card img {{ width: 78px; height: 78px; }}
.t {{ font-weight: 700; font-size: 13px; display: flex; justify-content: space-between; gap: 8px; }}
.need {{ font-size: 10px; font-weight: 600; border-radius: 99px; padding: 1px 8px; white-space: nowrap; align-self: flex-start; }}
.need.must {{ background: #fde8e7; color: #b42318; }} .need.rec {{ background: #e7f4ec; color: #2e7d4f; }} .need.opt {{ background: #eef0f3; color: #475467; }}
ul {{ margin: 3px 0 3px 18px; padding: 0; }}
.use {{ color: #344054; }} .note {{ color: #667085; font-size: 10.5px; }}
.box {{ border: 1px solid #e4e7ec; border-radius: 8px; padding: 8px 12px; margin-top: 10px; break-inside: avoid; }}
.box h3 {{ margin: 0 0 4px; font-size: 13px; }}
.box li {{ margin: 2px 0; }}
footer {{ color: #98a2b3; font-size: 10px; margin-top: 10px; }}
</style></head><body>
<header><img src="../../frontend/public/brand/logo.webp" alt=""><div>
<h1>Local Testing &amp; Shop Hardware — Car Accessories POS</h1>
<div class="sub">TK Auto Service · ชุดอุปกรณ์สำหรับระบบขายหน้าร้าน งานช่าง คลังสินค้า และสำนักงาน</div>
<span class="chip">สเปกขั้นต่ำตามการทำงานจริงของระบบ · ใช้ได้ทั้งทดสอบในร้านและใช้งานจริง</span></div></header>
<div class="summary">
<div><b>{len(GROUPS)} กลุ่ม · {total} รายการ</b>แยกตามผู้ใช้งาน</div>
<div><b>1 จุดขาย</b>จำนวนในชุดนี้คิดสำหรับ 1 เคาน์เตอร์</div>
<div><b>ไม่ระบุยี่ห้อ/ราคา</b>เลือกรุ่นที่ตรงสเปก ราคาตามผู้ขาย</div>
<div><b>ไฟล์ Excel</b>มีช่องกรอกราคา รวมอัตโนมัติ</div>
</div>
{''.join(parts)}
<div class="box"><h3>สิ่งที่ต้องเช็คตอนซื้อ</h3><ul>{''.join(f'<li>{esc(c)}</li>' for c in CHECKS)}</ul></div>
<div class="box"><h3>คำถามที่รอเจ้าของร้านตอบ (เกี่ยวกับอุปกรณ์)</h3><ul>{''.join(f'<li><b>{p}</b> {esc(q)}</li>' for p, q in PENDING)}</ul></div>
<footer>จัดทำโดยทีมพัฒนาระบบ · ข้อมูลอุปกรณ์อิงความต้องการของระบบ TK Auto Service เวอร์ชันปัจจุบัน · ไอคอน Material Design Icons (Apache 2.0)</footer>
</body></html>'''
    open(path, 'w', encoding='utf-8').write(html)


if __name__ == '__main__':
    out = ROOT
    build_excel(os.path.join(out, 'TK_POS_Hardware_Spec.xlsx'))
    build_html(os.path.join(out, 'TK_POS_Hardware_Spec.html'))
    print('ok', sum(len(g[5]) for g in GROUPS), 'items')
