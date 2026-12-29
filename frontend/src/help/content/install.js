// Help — Installation jobs. T(lo, th, en). [[dict.key]] = real UI label.
const T = (lo, th, en) => ({ lo, th, en });

export default [
  {
    id: 'install-jobs', icon: 'mdi-wrench-outline', roles: ['owner', 'manager', 'sales', 'technician', 'warehouse', 'accountant', 'auditor'], status: 'implemented',
    title: T('ໃບງານຕິດຕັ້ງ', 'ใบงานติดตั้ง', 'Installation jobs'),
    summary: T('ນັດຕິດຕັ້ງ ຈອງອາໄຫຼ່ໃຫ້ ມອບໃຫ້ຊ່າງ — ຊ່າງເລີ່ມ/ພັກ/ຕິດຕັ້ງແລ້ວ · ບໍລິການທີ່ຕ້ອງ QC ກວດກ່ອນ · ພະນັກງານຂາຍກວດເງິນແລ້ວສົ່ງມອບ · ປະກັນເລີ່ມມື້ສົ່ງມອບ.',
      'นัดติดตั้ง จองอะไหล่ให้ มอบให้ช่าง ช่างเริ่ม/พัก/ติดตั้งเสร็จ · บริการที่ต้อง QC ตรวจก่อน · ฝ่ายขายตรวจเงินแล้วส่งมอบ · ประกันเริ่มวันส่งมอบ',
      'Schedule an installation, parts are reserved, technicians start/pause/finish · services that need QC are checked · sales checks payment and hands over · warranty starts at hand-over.'),
    when: T('ລູກຄ້າຊື້ອຸປະກອນແລ້ວໃຫ້ຮ້ານຕິດຕັ້ງ (ລໍ້, ໄຟ, ຊ່ວງລຸ່ມ, ເຄື່ອງສຽງ…).', 'ลูกค้าซื้ออุปกรณ์แล้วให้ร้านติดตั้ง (ล้อ ไฟ ช่วงล่าง เครื่องเสียง…)', 'The customer buys parts and the shop installs them (wheels, lights, suspension, audio…).'),
    steps: [
      T('[[nav.jobs]] › [[sale.newJob]]: ລູກຄ້າ, ລົດ, [[job.scheduledAt]], [[job.technicians]], ບໍລິການ ແລະ ສິນຄ້າ › [[sale.saveJob]]. ອາໄຫຼ່ຖືກຈອງທັນທີ (ຍັງຢູ່ໃນສາງ) · ບໍ່ພໍ = [[ij.waiting]].', '[[nav.jobs]] › [[sale.newJob]]: ลูกค้า รถ [[job.scheduledAt]] [[job.technicians]] บริการและสินค้า › [[sale.saveJob]] อะไหล่ถูกจองทันที (ยังอยู่ในคลัง) · ไม่พอ = [[ij.waiting]]', '[[nav.jobs]] › [[sale.newJob]]: customer, vehicle, [[job.scheduledAt]], [[job.technicians]], services and products › [[sale.saveJob]]. Parts are reserved at once (still in stock) · short = [[ij.waiting]].'),
      T('ຊ່າງເປີດໃບງານຂອງຕົນ › [[ij.start]] (ກົດໄດ້ເມື່ອຈອງຄົບ) · ຕ້ອງຢຸດ → [[ij.pause]] ພ້ອມເຫດຜົນ › [[ij.resume]].', 'ช่างเปิดใบงานของตน › [[ij.start]] (กดได้เมื่อจองครบ) · ต้องหยุด → [[ij.pause]] พร้อมเหตุผล › [[ij.resume]]', 'The technician opens their job › [[ij.start]] (once all parts are reserved) · to stop → [[ij.pause]] with a reason › [[ij.resume]].'),
      T('[[job.addPhoto]] ກ່ອນ/ຫຼັງ › [[ij.finish]] › ໃສ່ຈຳນວນອາໄຫຼ່ທີ່ໃຊ້ຈິງ. ທີ່ບໍ່ໄດ້ໃຊ້ປ່ອຍຄືນສາງ.', '[[job.addPhoto]] ก่อน/หลัง › [[ij.finish]] › ใส่จำนวนอะไหล่ที่ใช้จริง ที่ไม่ได้ใช้ปล่อยคืนคลัง', '[[job.addPhoto]] before/after › [[ij.finish]] › enter how many parts were really used. Unused parts go back to stock.'),
      T('ບໍລິການທີ່ຕ້ອງ QC → [[st.qc]]: ຜູ້ຈັດການ ຫຼື ຊ່າງທີ່ບໍ່ໄດ້ເຮັດງານນີ້ກົດ [[ij.qcTitle]]. ບໍ່ຜ່ານ = ກັບໃຫ້ຊ່າງແກ້.', 'บริการที่ต้อง QC → [[st.qc]]: ผู้จัดการหรือช่างที่ไม่ได้ทำงานนี้กด [[ij.qcTitle]] ไม่ผ่าน = กลับให้ช่างแก้', 'Services needing QC → [[st.qc]]: a manager or a technician not on the job presses [[ij.qcTitle]]. Fail = back to the technician.'),
      T('[[st.ready]]: ພະນັກງານຂາຍກວດງານ ລາຍການ ເງິນ › [[ij.handover]] ພ້ອມຮັບເງິນ. ຄ້າງຈ່າຍ = ຜູ້ຈັດການ [[ij.unpaidApprove]] ກ່ອນ.', '[[st.ready]]: ฝ่ายขายตรวจงาน รายการ เงิน › [[ij.handover]] พร้อมรับเงิน ค้างจ่าย = ผู้จัดการ [[ij.unpaidApprove]] ก่อน', '[[st.ready]]: sales checks work, items and money › [[ij.handover]] and collects payment. Unpaid = a manager must [[ij.unpaidApprove]] first.'),
    ],
    shots: [{ src: 'jobs', caption: T('ລາຍການໃບງານຕິດຕັ້ງ', 'รายการใบงานติดตั้ง', 'Installation jobs list') },
      { src: 'job-new', caption: T('ໃບງານໃໝ່ — ຂັ້ນ 1: ລູກຄ້າ, ລົດ, ນັດ, ຊ່າງ', 'ใบงานใหม่ ขั้น 1: ลูกค้า รถ นัด ช่าง', 'New job — step 1: customer, vehicle, schedule, technicians') },
      { src: 'job-new-review', caption: T('ຂັ້ນ 3: ກວດກ່ອນສ້າງໃບງານ', 'ขั้น 3: ตรวจก่อนสร้างใบงาน', 'Step 3: review before creating the job'), marks: [T('ສະຫຼຸບລູກຄ້າ', 'สรุปลูกค้า', 'Customer summary'), T('ຍອດລວມ', 'ยอดรวม', 'Total')] },
      { src: 'job-detail', caption: T('ໜ້າໃບງານ: ບໍລິການ, ອາໄຫຼ່, ຮູບ, ປະກັນ', 'หน้าใบงาน: บริการ อะไหล่ รูป ประกัน', 'Job page: services, parts, photos, warranty') }],
    rules: [
      T('ລົດຄັນດຽວມີຫຼາຍໃບງານຕິດຕັ້ງໄດ້ (ຄົນລະບິນ). ຖ້າລົດມີໃບງານທີ່ຍັງບໍ່ແລ້ວ ລະບົບເຕືອນພ້ອມເລກໃບ ແລະ ຖາມກ່ອນສ້າງໃບໃໝ່ — ກວດວ່າບໍ່ແມ່ນງານດຽວກັນ.', 'รถคันเดียวมีหลายใบงานติดตั้งได้ (คนละบิล) ถ้ารถมีใบงานที่ยังไม่เสร็จ ระบบเตือนพร้อมเลขใบและถามก่อนสร้างใบใหม่ ตรวจว่าไม่ใช่งานเดียวกัน', 'One vehicle can have several installation jobs (separate bills). If it already has an unfinished one, you see a warning with its number and are asked before a new one is created — check it is not the same work.'),
      T('ເຄື່ອງທີ່ຈອງໃຫ້ໃບງານ ຂາຍໜ້າຮ້ານບໍ່ໄດ້ (ປິດໄດ້ທີ່ຕັ້ງຄ່າ › ຮ້ານ). ສາງຫຼຸດເມື່ອຊ່າງໃຊ້ຈິງ · ລາຍໄດ້/ຕົ້ນທຶນເຂົ້າເມື່ອສົ່ງມອບ.', 'ของที่จองให้ใบงาน ขายหน้าร้านไม่ได้ (ปิดได้ที่ตั้งค่า › ร้าน) คลังลดเมื่อช่างใช้จริง · รายได้/ต้นทุนเข้าเมื่อส่งมอบ', 'Reserved parts cannot be sold at the counter (can be turned off in Settings › Shop). Stock drops when the technician uses a part · revenue and cost count at hand-over.'),
      T('ເລີ່ມ/ພັກ/ຕິດຕັ້ງແລ້ວ = ຊ່າງທີ່ຮັບງານ ຫຼື ຜູ້ຈັດການ · ພະນັກງານຂາຍເຮັດແທນບໍ່ໄດ້. ແກ້ລາຍການ = ພະນັກງານຂາຍ/ຜູ້ຈັດການ · ເລີ່ມແລ້ວລົດ/ລຶບ/ປ່ຽນລາຄາ = ຜູ້ຈັດການ.', 'เริ่ม/พัก/ติดตั้งเสร็จ = ช่างที่รับงานหรือผู้จัดการ ฝ่ายขายทำแทนไม่ได้ แก้รายการ = ฝ่ายขาย/ผู้จัดการ · เริ่มแล้วลด/ลบ/เปลี่ยนราคา = ผู้จัดการ', 'Start/pause/finish = the assigned technician or a manager; sales cannot do it for them. Edit items = sales/manager · after start, lowering/removing/re-pricing = manager.'),
      T('ຍົກເລີກຕ້ອງມີເຫດຜົນ · ບິນຖືກຍົກເລີກດ້ວຍ · ອາໄຫຼ່ທີ່ໃຊ້ແລ້ວ ຜູ້ຈັດການເລືອກ ຄືນສາງ ຫຼື ຕັດເປັນເຄື່ອງເສຍ · ເງິນມັດຈຳ ຄືນ / ເກັບ / ຫັກບາງສ່ວນ.', 'ยกเลิกต้องมีเหตุผล · บิลถูกยกเลิกด้วย · อะไหล่ที่ใช้แล้ว ผู้จัดการเลือกคืนคลังหรือตัดเป็นของเสีย · มัดจำ คืน / เก็บ / หักบางส่วน', 'Cancelling needs a reason · the bill is cancelled too · used parts: a manager chooses back to stock or write off · deposit: refund / keep / keep part.'),
      T('ຊ່າງເຫັນສະເພາະໃບງານທີ່ມອບໃຫ້ຕົນ (ແລະ ງານທີ່ລໍ QC) ແລະ ບໍ່ເຫັນຕົ້ນທຶນ.', 'ช่างเห็นเฉพาะใบงานที่มอบให้ตน (และงานที่รอ QC) และไม่เห็นต้นทุน', 'Technicians only see jobs assigned to them (and jobs waiting for QC) and never see cost.'),
      T('ງານທີ່ເລີຍວັນນັດ ແລະ ຍັງບໍ່ຈົບ ຂຶ້ນສີ [[job.overdue]].', 'งานที่เลยวันนัดและยังไม่จบ ขึ้นสี [[job.overdue]]', 'Unfinished jobs past their date are flagged [[job.overdue]].'),
      T('ປະກັນເລີ່ມນັບມື້ສົ່ງມອບ ຕາມຈຳນວນວັນຂອງບໍລິການ.', 'ประกันเริ่มนับวันส่งมอบ ตามจำนวนวันของบริการ', 'Warranty starts on the hand-over day, using the days set on the service.'),
    ],
    mistakes: [
      T('[[ij.waiting]] → ກົດ [[ij.start]] ບໍ່ໄດ້. ຮັບສິນຄ້າເຂົ້າ (ລະບົບຈອງໃຫ້ເອງ) ຫຼື [[ij.editItems]].', '[[ij.waiting]] → กด [[ij.start]] ไม่ได้ รับสินค้าเข้า (ระบบจองให้เอง) หรือ [[ij.editItems]]', '[[ij.waiting]] blocks [[ij.start]] — receive the goods (reserved automatically) or [[ij.editItems]].'),
    ],
    result: T('ງານສະຖານະ "ສົ່ງແລ້ວ", ບິນສົ່ງແລ້ວ, ປະກັນຖືກອອກ ແລະ ຂຶ້ນໃນປະຫວັດລົດ.', 'งานสถานะ "ส่งแล้ว" บิลส่งแล้ว ประกันถูกออก และขึ้นในประวัติรถ', 'The job is delivered, the bill is delivered, warranties are issued and it appears in the vehicle history.'),
    related: ['customers', 'order-detail', 'reports'],
  },
];
