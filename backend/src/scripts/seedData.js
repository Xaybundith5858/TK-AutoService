// ข้อมูลตั้งต้นจากแบบสอบถาม (ข้อ 6 หมวดสินค้า, ข้อ 22 บริการ, ข้อ 15/27 ค่าใช้จ่าย)
// fmt = วิธีเขียนค่านี้ในชื่อสินค้าอัตโนมัติ ({v} = ค่า), glue = ต่อท้ายตัวก่อนหน้าโดยไม่เว้นวรรค, fmt: '' = ไม่ใส่ในชื่อ
const spec = (key, lo, th, en, unit, name = {}) => ({ key, label: lo, label_th: th, label_en: en, unit: unit || '', ...name });

const categories = [
  { name: 'ລໍ້ແມັກ', name_th: 'ล้อแม็ก', name_en: 'Alloy wheels', spec_schema: [
    spec('diameter', 'ຂະໜາດຂອບ', 'ขนาดขอบ', 'Diameter', 'inch', { fmt: '{v}' }),
    spec('width', 'ຄວາມກວ້າງ', 'ความกว้าง', 'Width', 'J', { fmt: 'x{v}', glue: true }),
    spec('pcd', 'PCD', 'PCD', 'PCD', '', { fmt: '{v}' }), spec('offset', 'Offset (ET)', 'Offset (ET)', 'Offset (ET)', '', { fmt: 'ET{v}' }),
    spec('cb', 'ຮູກາງ (CB)', 'รูกลาง (CB)', 'Center bore (CB)', 'mm', { fmt: 'CB{v}' }),
    spec('color', 'ສີ', 'สี', 'Color', '', { fmt: '{v}' })] },
  { name: 'ຢາງລົດ', name_th: 'ยางรถยนต์', name_en: 'Tires', spec_schema: [
    spec('size', 'ຂະໜາດຢາງ', 'ขนาดยาง', 'Tire size'), spec('load_index', 'ດັດຊະນີຮັບນ້ຳໜັກ', 'ดัชนีรับน้ำหนัก', 'Load index'),
    spec('speed_rating', 'ດັດຊະນີຄວາມໄວ', 'ดัชนีความเร็ว', 'Speed rating', '', { fmt: '{v}', glue: true }), spec('pattern', 'ລາຍດອກຢາງ', 'ลายดอกยาง', 'Pattern'),
    spec('dot', 'ປີຜະລິດ (DOT)', 'ปีผลิต (DOT)', 'DOT', '', { fmt: '' })] },
  { name: 'ຊຸດແຕ່ງພາຍນອກ', name_th: 'ชุดแต่งภายนอก', name_en: 'Body kits', spec_schema: [
    spec('fitment', 'ລຸ້ນລົດທີ່ໃສ່ໄດ້', 'รุ่นรถที่ใส่ได้', 'Fitment'), spec('material', 'ວັດສະດຸ', 'วัสดุ', 'Material'),
    spec('color', 'ສີ', 'สี', 'Color'), spec('position', 'ຕຳແໜ່ງ', 'ตำแหน่ง', 'Position')] },
  { name: 'ໄຟລົດ', name_th: 'ไฟรถยนต์', name_en: 'Lighting', spec_schema: [
    spec('type', 'ປະເພດໄຟ', 'ประเภทไฟ', 'Type'), spec('socket', 'ຂົ້ວ', 'ขั้ว', 'Socket'),
    spec('watt', 'ກຳລັງໄຟ', 'กำลังไฟ', 'Power', 'W', { fmt: '{v}W' }), spec('color_temp', 'ອຸນຫະພູມສີ', 'อุณหภูมิสี', 'Color temp', 'K', { fmt: '{v}K' }),
    spec('fitment', 'ລຸ້ນລົດທີ່ໃສ່ໄດ້', 'รุ่นรถที่ใส่ได้', 'Fitment')] },
  { name: 'ລະບົບຊ່ວງລຸ່ມ', name_th: 'ระบบช่วงล่าง', name_en: 'Suspension', spec_schema: [
    spec('type', 'ປະເພດ', 'ประเภท', 'Type'), spec('fitment', 'ລຸ້ນລົດທີ່ໃສ່ໄດ້', 'รุ่นรถที่ใส่ได้', 'Fitment'),
    spec('lift', 'ຍົກສູງ/ໂຫຼດຕ່ຳ', 'ยกสูง/โหลดต่ำ', 'Lift / drop', 'inch', { fmt: '{v}"' }), spec('position', 'ຕຳແໜ່ງ', 'ตำแหน่ง', 'Position')] },
  { name: 'ອາໄຫຼ່ທົ່ວໄປ', name_th: 'อะไหล่ทั่วไป', name_en: 'General parts', spec_schema: [
    spec('part_no', 'ເລກອາໄຫຼ່', 'เลขอะไหล่', 'Part no.', '', { fmt: '' }), spec('fitment', 'ລຸ້ນລົດທີ່ໃສ່ໄດ້', 'รุ่นรถที่ใส่ได้', 'Fitment')] },
  { name: 'ອຸປະກອນອອບໂຣດ', name_th: 'อุปกรณ์ออฟโรด', name_en: 'Off-road', spec_schema: [
    spec('fitment', 'ລຸ້ນລົດທີ່ໃສ່ໄດ້', 'รุ่นรถที่ใส่ได้', 'Fitment'), spec('material', 'ວັດສະດຸ', 'วัสดุ', 'Material'),
    spec('capacity', 'ຄວາມສາມາດ/ນ້ຳໜັກ', 'ความสามารถ/น้ำหนัก', 'Capacity', '', { fmt: '' })] },
  { name: 'ອຸປະກອນແຕ່ງລົດກະບະ', name_th: 'อุปกรณ์แต่งรถกระบะ', name_en: 'Pickup accessories', spec_schema: [
    spec('fitment', 'ລຸ້ນລົດທີ່ໃສ່ໄດ້', 'รุ่นรถที่ใส่ได้', 'Fitment'), spec('material', 'ວັດສະດຸ', 'วัสดุ', 'Material'),
    spec('color', 'ສີ', 'สี', 'Color')] },
  // หมวดเพิ่ม 2026-11-20 ตาม prefix SKU ที่เจ้าของกำหนด (AUD, CAM, BRK)
  { name: 'ເຄື່ອງສຽງ', name_th: 'เครื่องเสียง', name_en: 'Audio', sku_prefix: 'AUD', spec_schema: [
    spec('type', 'ປະເພດ', 'ประเภท', 'Type'), spec('watt', 'ກຳລັງໄຟ', 'กำลังไฟ', 'Power', 'W', { fmt: '{v}W' }),
    spec('size', 'ຂະໜາດ', 'ขนาด', 'Size', 'inch', { fmt: '{v}"' })] },
  { name: 'ກ້ອງໜ້າລົດ', name_th: 'กล้องหน้ารถ', name_en: 'Dash cams', sku_prefix: 'CAM', spec_schema: [
    spec('resolution', 'ຄວາມລະອຽດ', 'ความละเอียด', 'Resolution'), spec('channels', 'ຈຳນວນກ້ອງ', 'จำนวนกล้อง', 'Channels', '', { fmt: '{v}CH' })] },
  { name: 'ຜ້າເບກ', name_th: 'ผ้าเบรก', name_en: 'Brake pads', sku_prefix: 'BRK', spec_schema: [
    spec('position', 'ຕຳແໜ່ງ', 'ตำแหน่ง', 'Position'), spec('material', 'ວັດສະດຸ', 'วัสดุ', 'Material'),
    spec('fitment', 'ລຸ້ນລົດທີ່ໃສ່ໄດ້', 'รุ่นรถที่ใส่ได้', 'Fitment')] },
];
// prefix ของ SKU ต่อหมวด (เจ้าของ 2026-11-20) — ใช้ทั้งตอนสร้างฐานใหม่และ migration 011 (จับคู่จากชื่ออังกฤษ)
const SKU_PREFIX = {
  'Alloy wheels': 'WHL', Tires: 'TYR', 'Body kits': 'BDK', Lighting: 'LED', Suspension: 'SUS',
  'General parts': 'ACC', 'Off-road': 'OFR', 'Pickup accessories': 'PKP', Audio: 'AUD', 'Dash cams': 'CAM', 'Brake pads': 'BRK',
};
for (const c of categories) c.sku_prefix ||= SKU_PREFIX[c.name_en];

const services = [
  { code: 'SV-WHEEL', name: 'ຕິດຕັ້ງລໍ້ແມັກ ແລະ ຢາງ', name_th: 'ติดตั้งล้อแม็กและยาง', name_en: 'Wheel & tire installation' },
  { code: 'SV-BODY', name: 'ຕິດຕັ້ງຊຸດແຕ່ງລົດ', name_th: 'ติดตั้งชุดแต่งรถยนต์', name_en: 'Body kit installation' },
  { code: 'SV-LIGHT', name: 'ຕິດຕັ້ງໄຟລົດ', name_th: 'ติดตั้งไฟรถยนต์', name_en: 'Lighting installation' },
  { code: 'SV-AUDIO', name: 'ຕິດຕັ້ງເຄື່ອງສຽງ', name_th: 'ติดตั้งเครื่องเสียง', name_en: 'Audio installation' },
  { code: 'SV-INTERIOR', name: 'ຕິດຕັ້ງອຸປະກອນຕົກແຕ່ງພາຍໃນ', name_th: 'ติดตั้งอุปกรณ์ตกแต่งภายใน', name_en: 'Interior accessory installation' },
  { code: 'SV-SUSP', name: 'ຕິດຕັ້ງອຸປະກອນຊ່ວງລຸ່ມ', name_th: 'ติดตั้งอุปกรณ์ช่วงล่าง', name_en: 'Suspension installation' },
  { code: 'SV-MAINT', name: 'ບໍລິການສ້ອມບຳລຸງ', name_th: 'บริการซ่อมบำรุง', name_en: 'Maintenance service' },
  { code: 'SV-OTHER', name: 'ບໍລິການອື່ນໆ', name_th: 'บริการอื่น ๆ', name_en: 'Other service' },
];

const financeCategories = [
  { kind: 'expense', name: 'ຄ່າເຊົ່າ', name_th: 'ค่าเช่า', name_en: 'Rent' },
  { kind: 'expense', name: 'ເງິນເດືອນ', name_th: 'เงินเดือน', name_en: 'Salaries' },
  { kind: 'expense', name: 'ຄ່ານ້ຳ ຄ່າໄຟ', name_th: 'ค่าน้ำ ค่าไฟ', name_en: 'Utilities' },
  { kind: 'expense', name: 'ຄ່າຂົນສົ່ງ', name_th: 'ค่าขนส่ง', name_en: 'Transport' },
  { kind: 'expense', name: 'ຄ່າໃຊ້ຈ່າຍອື່ນໆ', name_th: 'ค่าใช้จ่ายอื่น ๆ', name_en: 'Other expenses' },
  { kind: 'income', name: 'ລາຍຮັບອື່ນໆ', name_th: 'รายรับอื่น ๆ', name_en: 'Other income' },
];

const settings = {
  shop_name: 'TK Design Individual Enterprise',
  shop_address: '', shop_phone: '', shop_tax_id: '',
  vat_enabled: 'false', vat_rate: '10',
};

module.exports = { categories, services, financeCategories, settings, SKU_PREFIX };
