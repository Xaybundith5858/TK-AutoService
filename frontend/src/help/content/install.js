// Help — Installation jobs. T(lo, th, en). [[dict.key]] = real UI label.
const T = (lo, th, en) => ({ lo, th, en });

export default [
  {
    id: 'install-jobs', icon: 'mdi-wrench-outline', roles: ['owner', 'manager', 'sales', 'technician', 'warehouse', 'accountant', 'auditor'], status: 'implemented',
    title: T('ໃບງານຕິດຕັ້ງ', 'ใบงานติดตั้ง', 'Installation jobs'),
    summary: T('ນັດຕິດຕັ້ງອຸປະກອນໃຫ້ລູກຄ້າ ມອບໃຫ້ຊ່າງ ຊ່າງກົດເລີ່ມ/ສຳເລັດ — ອາໄຫຼ່ຕັດສາງຕອນສຳເລັດ ແລະ ອອກປະກັນອັດຕະໂນມັດ.',
      'นัดติดตั้งอุปกรณ์ให้ลูกค้า มอบให้ช่าง ช่างกดเริ่ม/เสร็จ อะไหล่ตัดคลังตอนเสร็จ และออกประกันอัตโนมัติ',
      'Schedule an installation, assign technicians, they press start/complete — parts are deducted on completion and warranties are issued automatically.'),
    when: T('ລູກຄ້າຊື້ອຸປະກອນແລ້ວໃຫ້ຮ້ານຕິດຕັ້ງ (ລໍ້, ໄຟ, ຊ່ວງລຸ່ມ, ເຄື່ອງສຽງ…).', 'ลูกค้าซื้ออุปกรณ์แล้วให้ร้านติดตั้ง (ล้อ ไฟ ช่วงล่าง เครื่องเสียง…)', 'The customer buys parts and the shop installs them (wheels, lights, suspension, audio…).'),
    steps: [
      T('[[nav.jobs]] › [[sale.newJob]]: ເລືອກລູກຄ້າ ແລະ ລົດ, ເພີ່ມບໍລິການ (ຄ່າແຮງ) ແລະ ສິນຄ້າ.', '[[nav.jobs]] › [[sale.newJob]]: เลือกลูกค้าและรถ เพิ่มบริการ (ค่าแรง) และสินค้า', '[[nav.jobs]] › [[sale.newJob]]: pick customer and vehicle, add services (labour) and products.'),
      T('ໃສ່ [[job.scheduledAt]] ແລະ [[job.technicians]] ແລ້ວ [[sale.saveJob]]. ມັດຈຳ (ຖ້າມີ) ຮັບທີ່ໜ້າບິນຂອງໃບງານ.', 'ใส่ [[job.scheduledAt]] และ [[job.technicians]] แล้ว [[sale.saveJob]] มัดจำ (ถ้ามี) รับที่หน้าบิลของใบงาน', 'Set [[job.scheduledAt]] and [[job.technicians]], then [[sale.saveJob]]. Take any deposit on the job\'s bill page.'),
      T('ຊ່າງເປີດໃບງານຂອງຕົນ › [[job.start]] › ເຮັດວຽກ › [[job.addPhoto]] ກ່ອນ/ຫຼັງ › [[job.complete]].', 'ช่างเปิดใบงานของตน › [[job.start]] › ทำงาน › [[job.addPhoto]] ก่อน/หลัง › [[job.complete]]', 'The technician opens their job › [[job.start]] › works › [[job.addPhoto]] before/after › [[job.complete]].'),
      T('ພະນັກງານຂາຍເປີດບິນຂອງໃບງານ › ຮັບເງິນສ່ວນທີ່ເຫຼືອ.', 'พนักงานขายเปิดบิลของใบงาน › รับเงินส่วนที่เหลือ', 'Sales opens the job\'s bill › takes the remaining payment.'),
      T('ແຖບ [[job.warranties]] ສະແດງປະກັນທີ່ອອກແລ້ວ ([[job.warrantyStart]] – [[job.warrantyEnd]]).', 'แท็บ [[job.warranties]] แสดงประกันที่ออกแล้ว ([[job.warrantyStart]] – [[job.warrantyEnd]])', 'The [[job.warranties]] tab lists issued warranties ([[job.warrantyStart]] – [[job.warrantyEnd]]).'),
    ],
    shots: [{ src: 'jobs', caption: T('ລາຍການໃບງານຕິດຕັ້ງ', 'รายการใบงานติดตั้ง', 'Installation jobs list') },
      { src: 'job-detail', caption: T('ໜ້າໃບງານ: ບໍລິການ, ອາໄຫຼ່, ຮູບ, ປະກັນ', 'หน้าใบงาน: บริการ อะไหล่ รูป ประกัน', 'Job page: services, parts, photos, warranty') }],
    rules: [
      T('ອາໄຫຼ່ຕັດສາງເມື່ອກົດ [[job.complete]] ບໍ່ແມ່ນຕອນສ້າງໃບງານ.', 'อะไหล่ตัดคลังเมื่อกด [[job.complete]] ไม่ใช่ตอนสร้างใบงาน', 'Parts are deducted when [[job.complete]] is pressed, not when the job is created.'),
      T('ຊ່າງເຫັນສະເພາະໃບງານທີ່ມອບໃຫ້ຕົນ ແລະ ບໍ່ເຫັນຕົ້ນທຶນ.', 'ช่างเห็นเฉพาะใบงานที่มอบให้ตน และไม่เห็นต้นทุน', 'Technicians only see jobs assigned to them and never see cost.'),
      T('ງານທີ່ເລີຍວັນນັດ ແລະ ຍັງບໍ່ຈົບ ຂຶ້ນສີ [[job.overdue]].', 'งานที่เลยวันนัดและยังไม่จบ ขึ้นสี [[job.overdue]]', 'Unfinished jobs past their date are flagged [[job.overdue]].'),
      T('ປະກັນເລີ່ມນັບມື້ສຳເລັດງານ ຕາມຈຳນວນວັນຂອງບໍລິການ/ສິນຄ້າ.', 'ประกันเริ่มนับวันที่งานเสร็จ ตามจำนวนวันของบริการ/สินค้า', 'Warranty starts on completion, using the days set on the service/product.'),
    ],
    mistakes: [
      T('ສິນຄ້າບໍ່ພໍໃນສາງ → ກົດ [[job.complete]] ບໍ່ໄດ້. ຮັບສິນຄ້າເຂົ້າກ່ອນ.', 'สินค้าไม่พอในคลัง → กด [[job.complete]] ไม่ได้ รับสินค้าเข้าก่อน', 'Not enough stock blocks [[job.complete]] — receive the goods first.'),
    ],
    result: T('ງານສະຖານະ "ສຳເລັດ", ສາງຫຼຸດ, ປະກັນຖືກອອກ ແລະ ຂຶ້ນໃນປະຫວັດລົດ.', 'งานสถานะ "เสร็จ" คลังลด ประกันถูกออก และขึ้นในประวัติรถ', 'The job is completed, stock is reduced, warranties are issued and it appears in the vehicle history.'),
    related: ['customers', 'order-detail', 'reports'],
  },
];
