<script setup>
// คู่มือการใช้งาน (Phase 8) — เนื้อหาภาษาลาว (ภาษาหลักของร้าน) · ทุกบทบาทเปิดได้ · ปุ่มพิมพ์ใช้ CSS พิมพ์ของระบบ
import { ref } from 'vue';
import PageHeader from '../components/PageHeader.vue';

const sections = [
  { id: 'start', icon: 'mdi-login', title: 'ເລີ່ມໃຊ້ງານ' },
  { id: 'sell', icon: 'mdi-cash-register', title: 'ຂາຍສິນຄ້າໜ້າຮ້ານ' },
  { id: 'order', icon: 'mdi-clipboard-clock-outline', title: 'ສັ່ງຈອງ ແລະ ມັດຈຳ' },
  { id: 'install', icon: 'mdi-wrench-outline', title: 'ໃບງານຕິດຕັ້ງ' },
  { id: 'repair', icon: 'mdi-car-wrench', title: 'ບໍລິການສ້ອມແປງ' },
  { id: 'purchase', icon: 'mdi-truck-delivery-outline', title: 'ສັ່ງຊື້ ແລະ ຮັບສິນຄ້າ' },
  { id: 'stock', icon: 'mdi-warehouse', title: 'ສິນຄ້າ ແລະ ສາງ' },
  { id: 'finance', icon: 'mdi-bank-outline', title: 'ການເງິນ ແລະ ປິດຍອດ' },
  { id: 'reports', icon: 'mdi-chart-box-outline', title: 'ລາຍງານ' },
  { id: 'settings', icon: 'mdi-cog-outline', title: 'ຕັ້ງຄ່າ ແລະ ຜູ້ໃຊ້' },
  { id: 'backup', icon: 'mdi-backup-restore', title: 'ສຳຮອງຂໍ້ມູນ' },
];
const active = ref('start');
function go(id) {
  active.value = id;
  document.getElementById(`m-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function print() { window.print(); }
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.manual')" subtitle="TK Auto Service — ວິທີໃຊ້ແຕ່ລະວຽກ ເປັນຂັ້ນຕອນ">
      <v-btn variant="tonal" prepend-icon="mdi-printer-outline" @click="print">ພິມ</v-btn>
    </PageHeader>

    <div class="manual">
      <nav class="toc card no-print" aria-label="ສາລະບານ">
        <button v-for="s in sections" :key="s.id" type="button" class="toc-item" :class="{ on: active === s.id }" @click="go(s.id)">
          <v-icon :icon="s.icon" size="18" /><span>{{ s.title }}</span>
        </button>
      </nav>

      <div class="body">
        <section id="m-start" class="card card-pad-lg">
          <h2>1. ເລີ່ມໃຊ້ງານ</h2>
          <ol>
            <li>ເປີດເບຣົາເຊີ (Chrome / Edge) ໄປທີ່ທີ່ຢູ່ຂອງລະບົບ ເຊັ່ນ <code>http://192.168.1.20:4100</code> ແລ້ວບັນທຶກເປັນ bookmark.</li>
            <li>ໃສ່ຊື່ຜູ້ໃຊ້ ແລະ ລະຫັດຜ່ານທີ່ເຈົ້າຂອງຮ້ານໃຫ້. ຄັ້ງທຳອິດໃຫ້ປ່ຽນລະຫັດຜ່ານ: ກົດຊື່ຂອງທ່ານມຸມຂວາເທິງ › <b>ປ່ຽນລະຫັດຜ່ານ</b>.</li>
            <li>ເມນູດ້ານຊ້າຍສະແດງສະເພາະວຽກທີ່ທ່ານມີສິດ. ຊອກຫາໄວ: ກົດ <kbd>Ctrl</kbd> + <kbd>K</kbd>.</li>
            <li>ປ່ຽນພາສາ (ລາວ / ໄທ / English) ແລະ ປ່ຽນໜ້າຈໍມືດ / ແຈ້ງ ໄດ້ທີ່ແຖບດ້ານເທິງ.</li>
          </ol>
          <div class="tip">ກ່ອນເລີ່ມຂາຍວັນທຳອິດ ເຈົ້າຂອງຕ້ອງຕັ້ງ: ເລດເງິນກີບ/ໂດລາ, ຍອດຍົກມາຂອງທຸກບັນຊີເງິນ, ລາຄາຂາຍສິນຄ້າ.</div>
        </section>

        <section id="m-sell" class="card card-pad-lg">
          <h2>2. ຂາຍສິນຄ້າໜ້າຮ້ານ</h2>
          <p class="muted">ເມນູ: ຂາຍສິນຄ້າ › ຂາຍສິນຄ້າ</p>
          <ol>
            <li>ຍິງບາໂຄດ ຫຼື ພິມຊື່/ລະຫັດສິນຄ້າໃນຊ່ອງຊອກຫາ (ພິມຫຼາຍຄຳໄດ້). ຊອກຕາມລົດ: ກົດປຸ່ມ <b>ລົດ</b> ເລືອກຍີ່ຫໍ້/ລຸ້ນ.</li>
            <li>ປັບຈຳນວນ ຫຼື ສ່ວນຫຼຸດໃນກະຕ່າ. ເລືອກລູກຄ້າ (ເພີ່ມລູກຄ້າໃໝ່ໄດ້ທັນທີ).</li>
            <li>ກົດ <b>ຮັບເງິນ</b> ແລ້ວເລືອກວິທີ: <b>ເງິນສົດ</b> ຫຼື <b>ໂອນ / QR</b>. ຮັບໄດ້ຫຼາຍສະກຸນ (ບາດ / ກີບ / ໂດລາ) ແລະ ແບ່ງຈ່າຍໄດ້.</li>
            <li>ລະບົບຄິດເງິນທອນໃຫ້ (ເສດຕ່ຳກວ່າ 500 ກີບ ບໍ່ທອນ). ຢືນຢັນແລ້ວພິມໃບບິນ 80mm. ພິມຄັ້ງທີ 2 ຂຶ້ນໄປຈະຂຽນວ່າ "ສຳເນົາ".</li>
          </ol>
          <div class="tip">ຈໍລູກຄ້າ: ເປີດ <code>/customer-display</code> ຢູ່ຈໍທີສອງຂອງເຄື່ອງດຽວກັນ. ຍົກເລີກບິນ: ບິນຂາຍທັງໝົດ › ເປີດບິນ › ຍົກເລີກ (ຕ້ອງໃສ່ເຫດຜົນ ລະບົບບໍ່ລຶບບິນ).</div>
        </section>

        <section id="m-order" class="card card-pad-lg">
          <h2>3. ສັ່ງຈອງ ແລະ ມັດຈຳ</h2>
          <ol>
            <li>ສິນຄ້າບໍ່ມີໃນສາງ: ສ້າງບິນສັ່ງຈອງ ຕ້ອງມີເບີໂທລູກຄ້າ. ຮັບມັດຈຳເປັນ % ຫຼື ຈຳນວນເງິນ.</li>
            <li>ເມື່ອຂອງມາ ບິນຈະຂຶ້ນໃນ "ຂອງພ້ອມ ລໍຖ້າມາຮັບ" ຢູ່ໜ້າຫຼັກ. ບັນທຶກການໂທແຈ້ງລູກຄ້າໄດ້.</li>
            <li>ລູກຄ້າມາຮັບ: ເປີດບິນ › ຮັບເງິນສ່ວນທີ່ເຫຼືອ › ສົ່ງສິນຄ້າ.</li>
            <li>ລູກຄ້າຍົກເລີກ: ມັດຈຳຖືກຮິບເປັນລາຍຮັບ (ເລືອກຄືນເງິນໄດ້). ລະບົບບໍ່ຍົກເລີກເອງ. ຄືນເງິນ: ເລືອກ 1 ຊ່ອງທາງ (ເງິນສົດ ຫຼື ໂອນ) ຄືນເຕັມຈຳນວນ — ຖ້າຮັບມາທັງສອງທາງ ແລ້ວຄືນເປັນເງິນສົດທັງໝົດ ເງິນສົດໃນລິ້ນຊັກຈະຫຼຸດຫຼາຍກວ່າທີ່ຮັບ, ຈື່ໄວ້ຕອນນັບເງິນປິດຍອດ.</li>
          </ol>
        </section>

        <section id="m-install" class="card card-pad-lg">
          <h2>4. ໃບງານຕິດຕັ້ງ</h2>
          <p class="muted">ເມນູ: ຕິດຕັ້ງ ແລະ ຕົກແຕ່ງ › ໃບງານຕິດຕັ້ງ</p>
          <ol>
            <li>ສ້າງໃບງານ: ເລືອກລູກຄ້າ, ລົດ, ສິນຄ້າ ແລະ ຄ່າແຮງ, ວັນນັດ.</li>
            <li>ມອບໃຫ້ຊ່າງ. ຊ່າງເຫັນວຽກຂອງຕົນ ແຕ່ບໍ່ເຫັນລາຄາຕົ້ນທຶນ.</li>
            <li>ຊ່າງກົດເລີ່ມ / ສຳເລັດ. ພະນັກງານຂາຍຮັບເງິນ ແລະ ສົ່ງລົດ. ງານທີ່ເກີນກຳນົດຈະເປັນສີເຕືອນ.</li>
          </ol>
        </section>

        <section id="m-repair" class="card card-pad-lg">
          <h2>5. ບໍລິການສ້ອມແປງ</h2>
          <div class="flow">
            <span>ຮັບລົດ / ກວດ</span><v-icon icon="mdi-chevron-right" size="16" />
            <span>ລໍຖ້າລູກຄ້າອະນຸມັດ</span><v-icon icon="mdi-chevron-right" size="16" />
            <span>ລໍຖ້າອາໄຫຼ່</span><v-icon icon="mdi-chevron-right" size="16" />
            <span>ກຳລັງສ້ອມ</span><v-icon icon="mdi-chevron-right" size="16" />
            <span>ສ້ອມແລ້ວ ລໍຖ້າຮັບ</span><v-icon icon="mdi-chevron-right" size="16" />
            <span>ສົ່ງລົດແລ້ວ</span>
          </div>
          <ol>
            <li><b>ຮັບລົດເຂົ້າສ້ອມ</b>: ທະບຽນ, ເລກໄມລ໌, ອາການ, ຮູບລົດ, ລະບົບທີ່ຈະກວດ.</li>
            <li><b>ໃບກວດລົດ (ຟຣີ)</b>: ກົດ "ເລີ່ມກວດລົດ" ແລ້ວກົດ ດີ / ເຝົ້າເບິ່ງ / ອັນຕະລາຍ ທີລະຂໍ້. ຂໍ້ທີ່ບໍ່ໄດ້ກົດ = "ບໍ່ໄດ້ກວດ". ຂໍ້ທີ່ພົບບັນຫາ ກົດ "ເພີ່ມເຂົ້າໃບປະເມີນ" ແລ້ວໃສ່ລາຄາ. ພິມ ຫຼື ສົ່ງ WhatsApp ໃຫ້ລູກຄ້າໄດ້. ບໍ່ເກັບເງິນ ບໍ່ບັງຄັບ.</li>
            <li><b>ໃບປະເມີນ</b>: ເພີ່ມຄ່າແຮງ (ເໝົາ ຫຼື ຊົ່ວໂມງ), ອາໄຫຼ່ຮ້ານ, ອາໄຫຼ່ລູກຄ້າເອົາມາເອງ.</li>
            <li><b>ຄ່າກວດວິເຄາະ</b>: ອາການທີ່ຕ້ອງໃຊ້ເວລາຫາສາເຫດ ກົດ "ເພີ່ມຄ່າກວດວິເຄາະ" ໃສ່ຂອບເຂດ ແລະ ເວລາທີ່ຄາດ. ລູກຄ້າອະນຸມັດແລ້ວ ຊ່າງກົດ "ເລີ່ມກວດວິເຄາະ" ບັນທຶກສິ່ງທີ່ພົບ ແລະ ລາຍການທີ່ແນະນຳ → "ເພີ່ມເຂົ້າໃບສະເໜີລາຄາ". ຄ່າກວດວິເຄາະຄິດແຍກ ບໍ່ຫັກຈາກຄ່າສ້ອມ. ລູກຄ້າບໍ່ສ້ອມຕໍ່ = ປິດບິນເກັບຄ່າກວດວິເຄາະຢ່າງດຽວ (ບໍ່ຕ້ອງ QC).</li>
            <li><b>ສົ່ງລົດຄືນ (ບໍ່ສ້ອມ)</b>: ລູກຄ້າບໍ່ຕ້ອງການສ້ອມ ຫຼື ບໍ່ອະນຸມັດ ແລະ ຍັງບໍ່ມີບິນ ກົດປຸ່ມນີ້ ເລືອກເຫດຜົນ ໃສ່ເລກໄມລ໌. ບໍ່ມີເງິນ ແລະ ນັບແຍກຈາກການຍົກເລີກໃນລາຍງານ.</li>
            <li><b>ລູກຄ້າອະນຸມັດ</b>: ບັນທຶກຄຳຕອບ ໜ້າຮ້ານ / WhatsApp (ແນບຮູບ) ເລືອກລາຍການທີ່ອະນຸມັດ. ຮັບມັດຈຳຕາມກົດຂອງຮ້ານ.</li>
            <li><b>ເບີກອາໄຫຼ່</b>: ຕັດສາງຕອນເບີກ. ໃຊ້ບໍ່ໝົດໃຫ້ຄືນເຂົ້າສາງ.</li>
            <li><b>QC ກ່ອນປິດບິນ</b>: ສ້ອມແລ້ວ ໃຫ້ຜູ້ຈັດການ ຫຼື ຊ່າງຄົນອື່ນ (ບໍ່ແມ່ນຊ່າງທີ່ສ້ອມ) ກົດ "ກວດ QC" ຕອບ ຜ່ານ / ບໍ່ຜ່ານ / ບໍ່ກ່ຽວ ໃຫ້ຄົບ. ບໍ່ຜ່ານ = ເລືອກລາຍການງານ, ຊ່າງທີ່ຕ້ອງແກ້ ແລະ ວິທີແກ້ (ບໍ່ບັງຄັບ). ຊ່າງແກ້ແລ້ວກົດ "ແກ້ແລ້ວ ສົ່ງ QC" ເພື່ອແຈ້ງ ແລ້ວກວດຮອບໃໝ່ (ຂໍ້ທີ່ຜ່ານແລ້ວຄັດລອກມາ). ຖ້າເບີກອາໄຫຼ່ເພີ່ມຫຼັງ QC ຜ່ານ ຕ້ອງກວດໃໝ່. ຕັ້ງຄ່າໄດ້ທີ່ ຕັ້ງຄ່າ › ງານສ້ອມ.</li>
            <li><b>ປິດບິນ</b>: ໃສ່ຊົ່ວໂມງຈິງ (ບໍ່ເກີນທີ່ອະນຸມັດ) ແລະ ສັດສ່ວນຂອງຊ່າງແຕ່ລະຄົນ.</li>
            <li><b>ສົ່ງລົດ</b>: ໃສ່ເລກໄມລ໌ອອກ, ຮັບເງິນສ່ວນທີ່ເຫຼືອ, ພິມໃບແຈ້ງໜີ້ / ໃບບິນ. ປະກັນເລີ່ມນັບມື້ສົ່ງລົດ.</li>
            <li><b>ເຄມປະກັນ</b>: ລົດກັບມາສ້ອມລາຍການເດີມໃນປະກັນ ໃຫ້ໝາຍເປັນເຄມ (ລາຄາ 0).</li>
          </ol>
        </section>

        <section id="m-purchase" class="card card-pad-lg">
          <h2>6. ສັ່ງຊື້ ແລະ ຮັບສິນຄ້າ</h2>
          <p class="muted">ເມນູ: ສິນຄ້າ ແລະ ສາງ › ສັ່ງຊື້</p>
          <ol>
            <li>ສ້າງໃບສັ່ງຊື້: ເລືອກຜູ້ສະໜອງ, ສະກຸນເງິນ, ລາຍການ (ນຳເຂົ້າຈາກໄຟລ໌ Excel ຂອງຜູ້ສະໜອງໄດ້), ສ່ວນຫຼຸດ, VAT, ຄ່າໃຊ້ຈ່າຍອື່ນ.</li>
            <li><b>ຮັບສິນຄ້າເຂົ້າສາງ</b>: ໃສ່ຈຳນວນທີ່ໄດ້ຮັບຈິງ, ຄ່າຂົນສົ່ງ, DOT/ລັອດ. ຕົ້ນທຶນລັອດ = ລາຄາຊື້ + ຄ່າໃຊ້ຈ່າຍທີ່ກະຈາຍແລ້ວ.</li>
            <li>ພິມສະຕິກເກີບາໂຄດຈາກໃບຮັບໄດ້ທັນທີ (ຈຳນວນ = ຈຳນວນທີ່ຮັບ).</li>
            <li>ຈ່າຍເງິນຜູ້ສະໜອງ: ເປີດໃບສັ່ງຊື້ › ຈ່າຍເງິນ ເລືອກບັນຊີເງິນທີ່ຈ່າຍ.</li>
          </ol>
        </section>

        <section id="m-stock" class="card card-pad-lg">
          <h2>7. ສິນຄ້າ ແລະ ສາງ</h2>
          <ul>
            <li><b>ສິນຄ້າ</b>: ສ້າງສິນຄ້າຫຼັກ ແລະ ລຸ້ນຍ່ອຍ (ສີ / ຂະໜາດ). SKU ສ້າງໃຫ້ອັດຕະໂນມັດ. ໃສ່ລົດທີ່ໃສ່ໄດ້, ຕຳແໜ່ງຕິດຕັ້ງ, ປະກັນ.</li>
            <li><b>ສາງສິນຄ້າ</b>: ເບິ່ງຍອດຄົງເຫຼືອ, ໝົດ / ໃກ້ໝົດ, ປັບຍອດ (ຕ້ອງໃສ່ເຫດຜົນ). ສາງປ່ຽນໄດ້ຜ່ານເອກະສານເທົ່ານັ້ນ.</li>
            <li><b>ຂໍ້ມູນຫຼັກ</b>: ໝວດ, ຍີ່ຫໍ້, ໜ່ວຍນັບ, ຜູ້ສະໜອງ, ລະບົບງານສ້ອມ.</li>
          </ul>
        </section>

        <section id="m-finance" class="card card-pad-lg">
          <h2>8. ການເງິນ ແລະ ປິດຍອດ</h2>
          <ul>
            <li><b>ບັນຊີເງິນ</b>: ເງິນສົດ ແລະ ທະນາຄານແຍກຕາມສະກຸນ. ໂອນ / ຝາກ / ຖອນ / ແລກເງິນລະຫວ່າງບັນຊີ. ຍອດບັນຊີຕິດລົບບໍ່ໄດ້.</li>
            <li><b>ລາຍຈ່າຍ</b>: ບັນທຶກຄ່າໃຊ້ຈ່າຍຮ້ານພ້ອມບັນຊີທີ່ຈ່າຍ.</li>
            <li><b>ປິດຍອດປະຈຳວັນ</b> (ລາຍງານ): ນັບເງິນສົດຈິງແລ້ວໃສ່ ລະບົບສະແດງສ່ວນຕ່າງ ຂາດ / ເກີນ (ບໍ່ປັບຍອດບັນຊີເອງ).</li>
            <li><b>ຊຸດຂໍ້ມູນບັນຊີ</b>: ດາວໂຫລດ Excel ສົ່ງນັກບັນຊີ ເລືອກປີ / ເດືອນ.</li>
          </ul>
        </section>

        <section id="m-reports" class="card card-pad-lg">
          <h2>9. ລາຍງານ</h2>
          <p>ເລືອກແທັບ ແລະ ຊ່ວງວັນທີ. ທຸກລາຍງານມີປຸ່ມ Excel. ລາຍງານຫຼັກ: ຍອດຂາຍ, ກຳໄລ-ຂາດທຶນ, ກຳໄລຕໍ່ບິນ, ສ່ວນລົດ, ອາຍຸສາງ, ລາຄາຊື້, ຄ່າຄອມຊ່າງ, ສ່ວນງານ 3 ສ່ວນ, ງານສ້ອມ ແລະ ເຄມ, ລາຍການຍົກເລີກ.</p>
          <div class="tip">ກົດບັດຕົວເລກໃນໜ້າຫຼັກເພື່ອໄປຫາລາຍງານທີ່ກ່ຽວຂ້ອງໂດຍກົງ.</div>
        </section>

        <section id="m-settings" class="card card-pad-lg">
          <h2>10. ຕັ້ງຄ່າ ແລະ ຜູ້ໃຊ້</h2>
          <ul>
            <li><b>ເລດເງິນ</b>: ກີບຕໍ່ 1 ບາດ, ບາດຕໍ່ 1 ໂດລາ. ເພີ່ມເລດໃໝ່ທຸກຄັ້ງທີ່ປ່ຽນ (ລະບົບເກັບປະຫວັດ).</li>
            <li><b>ຜູ້ໃຊ້</b>: ເພີ່ມພະນັກງານ ເລືອກບົດບາດ (ເຈົ້າຂອງ, ຜູ້ຈັດການ, ຂາຍ, ສາງ, ຊ່າງ, ບັນຊີ, ຜູ້ກວດບັນຊີ). ຕັ້ງ % ຄ່າຄອມຂອງຊ່າງ. ພະນັກງານອອກ: ປິດບັນຊີ ບໍ່ຕ້ອງລຶບ.</li>
            <li><b>ຮ້ານ</b>: ຂະໜາດເຈ້ຍໃບບິນ, ພິມອັດຕະໂນມັດ, ພາສາໃບບິນ. <b>ງານສ້ອມ</b>: ກົດມັດຈຳ, ຈຳນວນມື້ລໍຖ້າຮັບ.</li>
          </ul>
        </section>

        <section id="m-backup" class="card card-pad-lg">
          <h2>11. ສຳຮອງຂໍ້ມູນ</h2>
          <ul>
            <li>ລະບົບສຳຮອງຖານຂໍ້ມູນ ແລະ ຮູບທຸກມື້ (ຕາມເວລາທີ່ຕັ້ງໃນເຄື່ອງແມ່) ເກັບ 30 ຊຸດລ່າສຸດ.</li>
            <li>ທຸກອາທິດ: ສຳເນົາໄຟລ໌ສຳຮອງລ່າສຸດໄປໄວ້ USB ຫຼື ນອກຮ້ານ — ຖ້າຮາດດິດເສຍ ຂໍ້ມູນຈະບໍ່ຫາຍ.</li>
            <li>ຫ້າມປິດໜ້າຕ່າງໂປຣແກຣມຮ້ານ (start-shop) ໃນເຄື່ອງແມ່ ລະຫວ່າງເປີດຮ້ານ.</li>
            <li>ຄືນຂໍ້ມູນ: ໃຫ້ຜູ້ດູແລລະບົບເຮັດຕາມ <code>docs/DEPLOY.md</code> ຫົວຂໍ້ 6.</li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.manual { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.toc { position: sticky; top: 76px; padding: var(--sp-2); display: flex; flex-direction: column; gap: 2px; }
.toc-item { display: flex; align-items: center; gap: var(--sp-2); padding: 8px 10px; border-radius: var(--r-sm); text-align: left; color: var(--c-text); font-size: var(--fs-sm); line-height: 1.6; }
.toc-item:hover { background: var(--c-hover); }
.toc-item.on { background: var(--c-primary-soft); color: var(--c-primary-text); font-weight: 600; }
.body { display: flex; flex-direction: column; gap: var(--sp-4); min-width: 0; }
section { scroll-margin-top: 76px; line-height: 1.85; }
h2 { font-size: 18px; font-weight: 700; margin: 0 0 var(--sp-3); }
ol, ul { padding-left: 1.4em; margin: 0 0 var(--sp-2); }
li { margin-bottom: 6px; }
p { margin: 0 0 var(--sp-2); }
code, kbd { font-family: ui-monospace, Consolas, monospace; font-size: .88em; padding: 1px 6px; border-radius: 4px; background: var(--c-surface-2); }
.tip { margin-top: var(--sp-3); padding: var(--sp-3) var(--sp-4); border-left: 3px solid var(--c-primary); background: var(--c-primary-soft); border-radius: var(--r-sm); font-size: var(--fs-sm); }
.flow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: var(--sp-3); font-size: var(--fs-sm); }
.flow span { padding: 3px 10px; border: 1px solid var(--c-border); border-radius: 999px; white-space: nowrap; }
@media (max-width: 900px) {
  .manual { grid-template-columns: 1fr; }
  .toc { position: static; flex-direction: row; overflow-x: auto; }
  .toc-item { white-space: nowrap; }
}
@media print {
  .manual { display: block; }
  section { break-inside: avoid; border: none; padding: 0 0 12px; }
}
</style>
