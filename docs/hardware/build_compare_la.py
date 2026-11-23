"""เทียบราคาอุปกรณ์ชุดแรก (สเปก production): ร้านในไทย (build_test_kit.PICKS) กับ Trivico ลาว (trivico.la)
รัน: python -I build_compare_la.py  → TK_Price_Compare_TH_LA.html แล้วพิมพ์เป็น PDF ด้วย Edge headless
เงินคิดเป็นจำนวนเต็มทั้งหมด (บาท / กีบ) ไม่ใช้ float
"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I ไม่ใส่โฟลเดอร์สคริปต์ให้เอง
from build_test_kit import ITEMS, PICKS, NEED, with_vat, img_b64, CHECKED, ROOT, PROJ

# เรต BCEL วันที่ 23/11/2026 รอบ 1: THB ซื้อ 665.72 / ขาย 679.01 กีบ — ใช้ "ขาย" (ราคาที่ต้องจ่ายกีบเพื่อได้บาทไปซื้อของที่ไทย)
RATE_X100 = 67901
RATE_TXT = '679.01'
RATE_SRC = 'https://www.bcel.com.la/bcel/exchange-rate.html?lang=en'

T = 'https://trivico.la/'
# Trivico ตามลำดับ ITEMS: (รูป, รุ่น, [(รายการ, กีบ/หน่วย, จำนวน, ลิงก์)], รุ่นเดียวกับฝั่งไทย?, หมายเหตุ)
LAOS = [
    ('la_pc.jpg', 'ACER Emachines L2 Pro i5-12400 / 16GB / 512GB / Win11 Home + คีย์บอร์ด เมาส์',
     [('ACER L2 Pro i5-12400', 9729000, 1, T + 'acer-computer/acer-emachines-l2-pro-core-i5-12400-max-turbo-44ghz-ram-ddr4-16gb-m2-nvme-512gb-wifi-kb-mouse-no-monitor-p17995.html')],
     False, 'ไม่ใช่ mini PC (Trivico ไม่มีขาย) เป็นเคสเล็กประกอบโดย Trivico · Windows 11 Home (สเปกแนะนำ Pro) · ถามช่องต่อจอ 2 จอ · ประกัน 12 เดือน'),
    ('la_monitor_staff.jpg', 'Acer K240Y Ebi 23.8" IPS FHD 100Hz (HDMI + VGA)',
     [('Acer K240Y Ebi', 1955000, 1, T + 'monitor-pc/led-238-acer-k240y-ebi--ips-hdmi-full-hd-flat-100hz-p8380.html')],
     False, 'ประกัน 12 เดือน'),
    ('la_monitor.jpg', 'Acer EK221Q 21.5" FHD (HDMI)',
     [('Acer EK221Q Hbi', 1555000, 1, T + 'monitor-pc/led-215-acer-ek221q-hbi--va-hdmi-full-hd-flat-120hz-1ms-p19399.html')],
     False, 'ขนาดเท่ากับ Dell ฝั่งไทย · ไม่พบ Dell SE2225HM'),
    ('la_scanner.jpg', 'deli E14952 2D USB + ขาตั้ง deli 15130',
     [('เครื่องสแกน deli E14952', 665000, 1, T + 'barcode-scanner/barcode-scanner-2d-deli-e14952-usb-p14345.html'),
      ('ขาตั้ง deli 15130', 134000, 1, T + 'barcode-scanner/stand-for-barcode-scanner-deli-15130-p14352.html')],
     False, 'คนละยี่ห้อ (Zebra ฝั่งไทยเกรดสูงกว่า ประกัน 4 ปี) · ขาตั้งขายแยก · ทางเลือก Datamax M300 999,000 + ขาตั้ง M900 110,000'),
    ('la_receipt.jpg', 'Xprinter XP-N160II (80mm, LAN + USB)',
     [('XP-N160II LAN+USB', 1210000, 1, T + 'printer-thermal-receipt/thermal-receipt-printer-xprinter-xp-n160ii-80mm-lan-usb-p8812.html')],
     True, 'พิมพ์ 160 mm/วินาที · ประกัน 6 เดือน'),
    ('la_drawer.jpg', 'LASPACK LAS-425 (5 ช่องแบงก์ 8 ช่องเหรียญ)',
     [('LASPACK LAS-425', 910000, 1, T + 'cash-drawer/cash-drawer-laspack-las-425-5bill8coin-channel-w425l445h90mm-p12849.html')],
     False, 'หน้าเว็บยังไม่ระบุช่องต่อ — ถามว่าเป็น RJ11 24V ต่อกับ XP-N160II ได้ไหม'),
    ('la_label.jpg', 'Xprinter XP-420B (108mm, LAN + USB)',
     [('XP-420B LAN+USB', 1675000, 1, T + 'printer-thermal-receipt/barcode-direct-thermal-printer-xprinter-xp-420b-108mm-lan-usb-p22169.html')],
     True, 'รุ่นนี้มี LAN เพิ่ม (ฝั่งไทยเป็น USB อย่างเดียว) · ถูกกว่า: XP-365B 80mm USB 1,260,000'),
    ('la_laser.jpg', 'HP LaserJet M211dw (duplex, Wi-Fi + LAN)',
     [('HP LaserJet M211dw', 3519000, 1, T + 'printer-laser/printer-laser-hp-laserjet-m211dw-wifi--lan-p15909.html')],
     True, 'ราคาปกติ 3,900,000 · 30 แผ่น/นาที · ประกัน 1 ปี'),
    ('la_ups.jpg', 'APC BV1000I-MS 1000VA/600W',
     [('APC BV1000I-MS', 1899000, 1, T + 'ups-power-backup/ups-1000va600w-apc-bv1000i-ms-p16764.html')],
     True, 'ถูกกว่า: Andes BT1000 1000VA 939,000'),
    ('la_hdd.jpg', 'WD My Passport 1TB',
     [('WD My Passport 1TB', 1499000, 2, T + 'hddssd-external/external-hdd-1tb-25-wd-my-passport-p19870.html')],
     True, 'ราคาปกติ 2,070,000/ลูก'),
    ('la_paper.jpg', 'กระดาษความร้อน 80×80 มม. แกน 13 มม. (ลัง 50 ม้วน)',
     [('กระดาษ 80×80 ยกลัง 50 ม้วน', 895000, 1, T + 'printer-thermal-receipt/thermal-paper-80x80mm--core-13mm-carton--50-roll-p8815.html')],
     False, 'แกน 23 มม. ลังละ 795,000 · ซื้อแยกม้วนละ 22,000'),
    ('la_sticker.jpg', 'ไม่มีสติกเกอร์ 50×30 แบบ direct thermal', [], False,
     'มี 4×3 ซม. 2 แถว 48,000 แต่เป็นแบบ thermal transfer ต้องใช้ผ้าหมึก ใช้กับ XP-420B ไม่ได้ — ต้องหาร้านอื่น'),
    ('la_lan.jpg', 'UNITEK Cat6 UTP 3 ม. (Y-C811ABL)',
     [('UNITEK Cat6 3M', 56000, 2, T + 'cable-lan-ethernet/cable-lan-utp-cat6-3m-unitek-y-c811abl-p985.html')],
     False, 'ยี่ห้อเดียวกับฝั่งไทย คนละรหัส'),
]


def to_lak(thb):
    """บาท → กีบ ด้วยเรตขาย BCEL ปัดเป็นกีบเต็ม (เลขจำนวนเต็ม)"""
    return (thb * RATE_X100 + 50) // 100


def build(path):
    esc = lambda s: (s or '').replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    m = lambda n: f'{n:,}'
    cards, rows = [], []
    sums = {'now_th': 0, 'now_la': 0, 'all_th': 0, 'all_la': 0}
    for i, (it, th, la) in enumerate(zip(ITEMS, PICKS, LAOS), 1):
        name, qty, need = it[1], it[2], it[3]
        label, cls = NEED[need]
        _, th_model, th_price, th_ex, th_n, th_store, th_url, _ = th
        la_photo, la_model, la_lines, same, la_note = la
        th_total = with_vat(th_price, th_ex) * th_n if th_price is not None else None
        la_total = sum(p * n for _, p, n, _ in la_lines) if la_lines else None
        th_lak = to_lak(th_total) if th_total is not None else None
        comparable = th_total is not None and la_total is not None
        if comparable:
            for k in ('all',) + (('now',) if need != 'later' else ()):
                sums[k + '_th'] += th_total
                sums[k + '_la'] += la_total
        diff = (th_lak - la_total) if comparable else None
        verdict = ('' if diff is None else
                   f'<span class="cheap">ลาวถูกกว่า {m(diff)} ກີບ</span>' if diff > 0 else
                   f'<span class="dear">ไทยถูกกว่า {m(-diff)} ກີບ</span>' if diff < 0 else 'เท่ากัน')
        la_detail = ''.join(f'<li><a href="{esc(u)}">{esc(t)}</a> {m(p)} ກີບ' + (f' × {n}' if n > 1 else '') + '</li>' for t, p, n, u in la_lines)
        cards.append(f'''<div class="card">
<div class="t"><span>{i}. {esc(name)} × {esc(qty)}</span><span class="need {cls}">{label}</span></div>
<div class="cols">
 <div class="side la"><img src="data:image/jpeg;base64,{img_b64(la_photo)}" alt="">
  <div><div class="tag">ลาว · Trivico</div><b>{esc(la_model)}</b>{' <span class="same">รุ่นเดียวกัน</span>' if same else ''}
  <ul>{la_detail}</ul>
  <div class="amt">{(m(la_total) + ' ກີບ') if la_total is not None else 'ไม่มีขาย'}</div>
  {f'<div class="note">{esc(la_note)}</div>' if la_note else ''}</div></div>
 <div class="side th"><div class="tag">ไทย · {esc(th_store)}</div><b>{esc(th_model)}</b>
  <div class="amt">{('฿' + m(th_total)) if th_total is not None else 'ไม่มีราคา'}</div>
  {f'<div class="note">≈ {m(th_lak)} ກີບ' + (' (รวม VAT 7%)' if th_ex else '') + '</div>' if th_lak is not None else ''}
  <div class="v">{verdict}</div></div>
</div></div>''')
        rows.append(f'<tr><td>{i}</td><td>{esc(name)}</td><td>{label}</td>'
                    f'<td class="r">{m(la_total) if la_total is not None else "—"}</td>'
                    f'<td class="r">{m(th_total) if th_total is not None else "—"}</td>'
                    f'<td class="r">{m(th_lak) if th_lak is not None else "—"}</td>'
                    f'<td class="r">{m(diff) if diff is not None else "—"}</td></tr>')
    logo = os.path.relpath(os.path.join(PROJ, 'frontend', 'public', 'brand', 'logo.webp'), ROOT).replace('\\', '/')
    now_th_lak, all_th_lak = to_lak(sums['now_th']), to_lak(sums['all_th'])
    html = f'''<!doctype html><html lang="th"><head><meta charset="utf-8"><title>TK — เทียบราคาอุปกรณ์ชุดแรก ไทย / ลาว</title>
<style>
@page {{ size: A4; margin: 12mm 12mm 14mm; }}
* {{ box-sizing: border-box; }}
body {{ font-family: 'Leelawadee UI', 'Phetsarath OT', Tahoma, sans-serif; color: #1d2433; font-size: 11px; line-height: 1.5; margin: 0; }}
header {{ display: flex; gap: 14px; align-items: center; border-bottom: 2px solid #1d2433; padding-bottom: 8px; margin-bottom: 8px; }}
header img {{ width: 58px; height: 58px; object-fit: contain; }}
h1 {{ font-size: 19px; margin: 0; }} h2 {{ font-size: 15px; margin: 0 0 6px; }}
.sub {{ color: #667085; }}
.intro {{ background: #f6f7f9; border-radius: 8px; padding: 7px 12px; margin-bottom: 4px; }}
.card {{ padding: 8px 2px; border-bottom: 1px solid #eef0f3; break-inside: avoid; }}
.t {{ font-weight: 700; font-size: 13.5px; display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; }}
.need {{ font-size: 10px; font-weight: 600; border-radius: 99px; padding: 1px 8px; white-space: nowrap; align-self: flex-start; }}
.need.must {{ background: #fde8e7; color: #b42318; }} .need.rec {{ background: #e7f4ec; color: #2e7d4f; }} .need.later {{ background: #eef0f3; color: #475467; }}
.cols {{ display: grid; grid-template-columns: 1.45fr 1fr; gap: 10px; }}
.side {{ border: 1px solid #eef0f3; border-radius: 8px; padding: 7px 9px; }}
.side.la {{ display: grid; grid-template-columns: 96px 1fr; gap: 10px; background: #fbfcff; }}
.side img {{ width: 96px; height: 96px; object-fit: contain; background: #fff; border-radius: 6px; }}
.tag {{ font-size: 10px; font-weight: 700; color: #1f5fbf; }} .th .tag {{ color: #7a4b00; }}
.same {{ font-size: 9.5px; background: #e7f4ec; color: #2e7d4f; border-radius: 99px; padding: 0 7px; font-weight: 600; }}
ul {{ margin: 2px 0 2px 16px; padding: 0; }} a {{ color: #1f5fbf; text-decoration: none; }}
.amt {{ font-size: 14px; font-weight: 800; font-variant-numeric: tabular-nums; }}
.note {{ color: #667085; font-size: 10px; }}
.cheap {{ color: #2e7d4f; font-weight: 700; }} .dear {{ color: #b42318; font-weight: 700; }}
.page {{ break-before: page; }}
table.sum {{ width: 100%; border-collapse: collapse; margin: 6px 0; }}
table.sum th, table.sum td {{ border-bottom: 1px solid #eef0f3; padding: 4px 6px; text-align: left; }}
table.sum th {{ background: #f6f7f9; font-size: 10.5px; }} .r {{ text-align: right !important; font-variant-numeric: tabular-nums; }}
table.sum tfoot td {{ font-weight: 700; border-top: 2px solid #1d2433; }}
.warn {{ background: #fff6e5; color: #7a4b00; border-radius: 8px; padding: 6px 10px; font-size: 10.5px; margin-top: 6px; }}
.warn li {{ margin: 2px 0; }}
</style></head><body>
<header><img src="{logo}" alt=""><div><h1>เทียบราคาอุปกรณ์ชุดแรก: ลาว (Trivico) กับ ไทย</h1>
<div class="sub">TK Auto Service POS · อุปกรณ์ชุดแรก 13 รายการ (สเปกใช้งานจริง) · ราคาหน้าเว็บ เช็ค {CHECKED}</div></div></header>
<div class="intro">ลาว: <a href="https://trivico.la/">Trivico Technology</a> (491 ถนนหนองบอน บ้านนาไซ เมืองไซเสดถา นครหลวงเวียงจันทน์) · ไทย: ร้านในเอกสาร "อุปกรณ์ชุดแรก" ·
แปลงบาทเป็นกีบด้วยเรตขายของ <a href="{RATE_SRC}">BCEL</a> วันที่ {CHECKED}: 1 บาท = {RATE_TXT} ກີບ (ราคาที่ต้องจ่ายกีบเพื่อแลกบาท)</div>
{''.join(cards)}
<section class="page"><h2>สรุปเทียบราคา</h2>
<table class="sum"><thead><tr><th>#</th><th>อุปกรณ์</th><th>ความจำเป็น</th><th class="r">ลาว (ກີບ)</th><th class="r">ไทย (฿)</th><th class="r">ไทยเป็นกีบ</th><th class="r">ส่วนต่าง (ກີບ)<br>บวก = ลาวถูกกว่า</th></tr></thead>
<tbody>{''.join(rows)}</tbody>
<tfoot><tr><td></td><td colspan="2">รวมทั้งชุด (ไม่รวมสติกเกอร์ 50×30)</td><td class="r">{m(sums['all_la'])}</td><td class="r">{m(sums['all_th'])}</td><td class="r">{m(all_th_lak)}</td><td class="r">{m(all_th_lak - sums['all_la'])}</td></tr></tfoot></table>
<div class="warn"><b>ก่อนสั่งซื้อ</b><ul>
<li>หน้าเว็บ Trivico ทุกรายการขึ้น "CONTACT" — โทร 020 9999 3458 ถามสต็อกและราคาล่าสุดก่อนไป · หน้าเว็บไม่ได้บอกว่าราคารวมภาษีหรือไม่</li>
<li>ราคาไทยยังไม่รวมค่าส่งข้ามแดนและภาษีนำเข้า ถ้ารวมแล้ว ส่วนต่างที่ลาวถูกกว่าจะยิ่งมากขึ้น</li>
<li>สติกเกอร์ 50×30 แบบ direct thermal: Trivico ไม่มี (มีแต่แบบใช้ผ้าหมึก) ต้องหาร้านอื่นหรือสั่งจากไทย — ขนาดต้องตรงกับฉลากที่ระบบพิมพ์</li>
<li>ลิ้นชักเงิน: ถามให้แน่ใจว่าเป็น RJ11 24V เสียบกับเครื่องพิมพ์ใบเสร็จที่ซื้อได้ (ระบบสั่งเปิดลิ้นชักยังไม่ทำ รอเจ้าของตอบ PD-2)</li>
<li>คอมเครื่องหลัก: Trivico ไม่มี mini PC ตัวที่เลือกเป็น PC เคสเล็ก Windows 11 Home · ฝั่งไทยเป็น mini PC RAM 8GB ต้องเพิ่ม RAM อีก (ยังไม่รวมในราคา) — สองตัวนี้สเปกไม่เท่ากันพอดี</li>
<li>เครื่องสแกน: รุ่นในลาวไม่มีขาตั้งในกล่อง ต้องซื้อขาตั้งแยก · ลองยิงบาร์โค้ดหน้าสุดท้ายของเอกสาร "อุปกรณ์ชุดแรก"ที่ร้านก่อนจ่าย</li>
<li>เรตแลกเงินเปลี่ยนทุกวัน ตัวเลขฝั่ง "ไทยเป็นกีบ" ใช้เปรียบเทียบเท่านั้น</li></ul></div>
</section></body></html>'''
    open(path, 'w', encoding='utf-8').write(html)
    return sums


if __name__ == '__main__':
    s = build(os.path.join(ROOT, 'TK_Price_Compare_TH_LA.html'))
    print('ok', s, 'now_th_lak', to_lak(s['now_th']))
