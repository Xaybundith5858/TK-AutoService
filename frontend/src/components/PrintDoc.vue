<script setup>
// แบบพิมพ์เอกสาร A4 ใช้ร่วมทุกเอกสาร (ใบเสนอราคา, ใบสั่งขาย, ใบส่งสินค้า, ใบเสร็จ, ใบกำกับภาษี, ใบมัดจำ, ใบคืนสินค้า, PO)
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { LOGO } from '../utils/brand';

const props = defineProps({
  title: { type: String, required: true },
  number: { type: String, default: '' },
  meta: { type: Array, default: () => [] }, // [[label, value]]
  party: { type: Object, default: null }, // { label, name, lines: [] }
  columns: { type: Array, default: () => [] }, // [{ key, title, align }]
  rows: { type: Array, default: () => [] },
  totals: { type: Array, default: () => [] }, // [[label, value, bold]]
  note: { type: String, default: '' },
  signatures: { type: Array, default: () => [] },
  footer: { type: String, default: '' }, // ข้อความท้ายบิลขาย (C61) เช่น ຂອບໃຈທີ່ໃຊ້ບໍລິການ
  locale: { type: String, default: '' }, // ภาษาเอกสาร (กฎ D53) ว่าง = ภาษาหน้าจอ
});
const app = useApp();
const { t } = useI18n();
const dt = (k) => (props.locale ? t(k, {}, { locale: props.locale }) : t(k));
</script>

<template>
  <div class="print-area doc">
    <div class="head">
      <div class="shop-box">
        <img :src="LOGO" class="logo" alt="" />
        <div>
        <div class="shop">{{ app.settings.shop_name }}</div>
        <div v-if="app.settings.shop_address" class="small">{{ app.settings.shop_address }}</div>
        <div v-if="app.settings.shop_phone" class="small">{{ dt('c.phone') }}: {{ app.settings.shop_phone }}</div>
        <div v-if="app.settings.shop_tax_id" class="small">{{ dt('doc.taxId') }}: {{ app.settings.shop_tax_id }}</div>
        </div>
      </div>
      <div class="right">
        <div class="title">{{ title }}</div>
        <div class="no">{{ number }}</div>
      </div>
    </div>

    <div class="info">
      <div v-if="party">
        <div class="small muted">{{ party.label }}</div>
        <div class="bold">{{ party.name }}</div>
        <div v-for="(l, i) in (party.lines || []).filter(Boolean)" :key="i" class="small">{{ l }}</div>
      </div>
      <div v-else />
      <table class="meta">
        <tr v-for="(m, i) in meta.filter((x) => x[1])" :key="i"><td class="muted">{{ m[0] }}</td><td>{{ m[1] }}</td></tr>
      </table>
    </div>

    <table v-if="columns.length" class="items">
      <thead><tr><th v-for="c in columns" :key="c.key" :class="c.align">{{ c.title }}</th></tr></thead>
      <tbody>
        <tr v-for="(r, i) in rows" :key="i"><td v-for="c in columns" :key="c.key" :class="c.align">{{ r[c.key] }}</td></tr>
      </tbody>
    </table>

    <div class="foot">
      <div class="note small"><template v-if="note">{{ dt('c.note') }}: {{ note }}</template></div>
      <table class="totals">
        <tr v-for="(x, i) in totals" :key="i" :class="{ bold: x[2] }"><td>{{ x[0] }}</td><td class="r">{{ x[1] }}</td></tr>
      </table>
    </div>

    <div v-if="signatures.length" class="signs">
      <div v-for="s in signatures" :key="s"><div class="line" />{{ s }}</div>
    </div>

    <!-- ข้อความท้ายบิล (C61) เป็นบรรทัดสุดท้าย ใต้ลายเซ็น (เจ้าของเลือก 2026-12-08) -->
    <div v-if="footer" class="doc-footer" data-testid="doc-footer">{{ footer }}</div>
  </div>
</template>

<style scoped>
.doc-footer { margin-top: 28px; break-inside: avoid; text-align: center; white-space: pre-line; overflow-wrap: anywhere; }
.doc { background: #fff; color: #111; padding: 32px; border: 1px solid var(--c-border); border-radius: var(--r-md); font-size: 13px; max-width: 820px; margin: 0 auto; }
.head { display: flex; justify-content: space-between; gap: 24px; border-bottom: 3px solid var(--brand-red); padding-bottom: 12px; } /* เส้นแดงแบรนด์ (เครื่องพิมพ์ขาวดำออกเป็นเส้นเทาเข้ม) */
.shop { font-size: 17px; font-weight: 700; }
.shop-box { display: flex; align-items: center; gap: 12px; }
.logo { width: 22mm; height: 22mm; object-fit: contain; flex-shrink: 0; }
.title { font-size: 20px; font-weight: 700; }
.right { text-align: right; }
.no { font-variant-numeric: tabular-nums; }
.small { font-size: 12px; }
.bold { font-weight: 700; }
.muted { color: #555; }
.info { display: flex; justify-content: space-between; gap: 24px; margin: 16px 0; }
.meta td { padding: 1px 0 1px 12px; font-size: 12px; }
.meta td:first-child { padding-left: 0; }
.items { width: 100%; border-collapse: collapse; }
.items th { border-bottom: 1px solid #111; border-top: 1px solid #111; padding: 6px 8px; font-size: 12px; text-align: left; }
.items td { padding: 6px 8px; border-bottom: 1px solid #ddd; vertical-align: top; white-space: pre-line; }
.r, .items .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.c { text-align: center; }
.foot { display: flex; justify-content: space-between; gap: 24px; margin-top: 12px; }
.note { max-width: 55%; white-space: pre-wrap; }
.totals td { padding: 3px 0 3px 24px; }
.totals tr.bold td { font-weight: 700; font-size: 15px; border-top: 1px solid #111; padding-top: 6px; }
.signs { display: flex; justify-content: space-around; gap: 32px; margin-top: 64px; text-align: center; font-size: 12px; }
.signs > div { flex: 1; max-width: 200px; }
.line { border-top: 1px solid #111; margin-bottom: 6px; }
/* ตัวอย่างบนโทรศัพท์ (จอเท่านั้น — ตอนพิมพ์ใช้แบบ A4 เดิม): หัวเอกสารขึ้นบรรทัดใหม่, ตารางเลื่อนข้างในกรอบ ไม่ถูกตัด */
@media screen and (max-width: 600px) {
  .doc { padding: 16px; font-size: 12px; overflow-x: auto; }
  .head, .info, .foot { flex-wrap: wrap; gap: 12px; }
  .right { text-align: left; }
  .logo { width: 14mm; height: 14mm; }
  .items th, .items td { padding: 4px 6px; }
  .note { max-width: 100%; }
  .signs { margin-top: 32px; gap: 16px; }
}
/* พิมพ์จริง (เครื่องเลเซอร์ขาวดำ Canon LBP6030, เจ้าของทดสอบ 2026-12-08): สีเทาออกเป็นเม็ดสกรีน ตัวลาวเส้นบางจาง
   → ตัวหนังสือดำสนิท, ป้ายกำกับเทาเข้ม (ยังต่างจากค่าเล็กน้อย), ตัวเล็กขยายขึ้นนิด */
@media print {
  .doc { color: #000; font-size: 14px; } /* ฟอนต์ลาวเส้นบาง: ตัวใหญ่ขึ้นพิมพ์แล้วเข้มกว่า */
  .muted { color: #262626 !important; }
  .small, .meta td, .items th, .signs { font-size: 13px; }
  .items th { color: #000; }
}
</style>
