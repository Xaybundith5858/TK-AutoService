<script setup>
// เอกสารใบขอราคา (RFQ) A4 ที่ส่งให้ supplier — แบบเดียวกับเอกสารที่ supplier ส่งกลับมา (หัวบริษัท, ผู้ติดต่อ, ตารางให้กรอกราคา, เงื่อนไข, ลงนาม)
// ไม่มีราคาทุน/ราคาซื้อเดิม/กำไร · ช่องพื้นเทา = supplier กรอก · ภาษาเอกสารเลือกได้ (ไม่ขึ้นกับภาษาหน้าจอ) เช่น supplier ไทย = ไทย
// .print-area.doc = ใช้กลไกพิมพ์ / บันทึก PDF / รูป / WhatsApp เดิม (DocShare) · .keep = จุดตัดหน้า PDF ที่ปลอดภัย
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { LOGO } from '../utils/brand';

const props = defineProps({
  rfq: { type: Object, required: true },
  supplier: { type: Object, required: true }, // rfq.suppliers[].supplier
  locale: { type: String, default: 'lo' },
  terms: { type: Array, default: () => ['validity', 'payment', 'lead', 'delivery', 'vat', 'shipping'] },
});
const { t } = useI18n();
const app = useApp();
const tt = (k, named) => t(k, named || {}, { locale: props.locale });
const s = app.settings || {};
const ymd = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');

const contact = computed(() => ({
  name: props.rfq.user?.full_name || '',
  phone: props.rfq.user?.phone || s.shop_phone || '',
  email: s.shop_email || '',
}));
const rows = computed(() => props.rfq.items.map((i, k) => {
  const ref = i.supplier_refs?.[props.supplier.id] || {};
  return {
    no: k + 1, sku: i.product?.sku || '',
    code: [ref.code, i.product?.mpn && i.product.mpn !== ref.code ? i.product.mpn : null].filter(Boolean).join('\n'),
    name: i.product?.name || '', note: i.note || '',
    qty: i.qty, unit: ref.unit || i.product?.unit || '',
  };
}));
const TERM_KEYS = ['validity', 'payment', 'lead', 'delivery', 'vat', 'shipping'];
const shownTerms = computed(() => TERM_KEYS.filter((k) => props.terms.includes(k)));
const returnTo = computed(() => [contact.value.phone && `${tt('rfqd.phone')} ${contact.value.phone}`, contact.value.email && `${tt('rfqd.email')} ${contact.value.email}`].filter(Boolean).join(' · '));
</script>

<template>
  <div class="print-area doc rfq-doc" :lang="locale" tabindex="0" role="region" :aria-label="tt('rfqd.title')">
    <div class="head keep">
      <div class="shop-box">
        <img :src="LOGO" class="logo" alt="" />
        <div>
          <div class="shop">{{ s.shop_name }}</div>
          <div v-if="s.shop_address" class="small">{{ s.shop_address }}</div>
          <div v-if="s.shop_phone || s.shop_email" class="small">
            <template v-if="s.shop_phone">{{ tt('rfqd.phone') }} {{ s.shop_phone }}</template>
            <template v-if="s.shop_phone && s.shop_email"> · </template>
            <template v-if="s.shop_email">{{ tt('rfqd.email') }} {{ s.shop_email }}</template>
          </div>
          <div v-if="s.shop_tax_id" class="small">{{ tt('doc.taxId') }}: {{ s.shop_tax_id }}</div>
        </div>
      </div>
      <div class="right">
        <div class="title">{{ tt('rfqd.title') }}</div>
        <div v-if="locale !== 'en'" class="sub">Request for Quotation</div>
        <table class="meta">
          <tr><td>{{ tt('rfqd.no') }}</td><td class="num">{{ rfq.number }}</td></tr>
          <tr><td>{{ tt('rfqd.date') }}</td><td class="num">{{ ymd(rfq.rfq_date) }}</td></tr>
          <tr v-if="rfq.needed_by"><td>{{ tt('rfqd.deliverBy') }}</td><td class="num">{{ ymd(rfq.needed_by) }}</td></tr>
          <tr><td>{{ tt('rfqd.currency') }}</td><td>{{ supplier.currency || 'THB' }}</td></tr>
        </table>
      </div>
    </div>

    <div class="parties keep">
      <div class="box">
        <div class="lbl">{{ tt('rfqd.to') }}</div>
        <div class="bold">{{ supplier.name }}</div>
        <div v-if="supplier.address" class="small">{{ supplier.address }}</div>
        <div v-if="supplier.contact_name" class="small">{{ tt('rfqd.attn') }}: {{ supplier.contact_name }}</div>
        <div v-if="supplier.phone || supplier.email" class="small">
          <template v-if="supplier.phone">{{ tt('rfqd.phone') }} {{ supplier.phone }}</template>
          <template v-if="supplier.phone && supplier.email"> · </template>
          <template v-if="supplier.email">{{ tt('rfqd.email') }} {{ supplier.email }}</template>
        </div>
      </div>
      <div class="box">
        <div class="lbl">{{ tt('rfqd.from') }}</div>
        <div class="bold">{{ s.shop_name }}</div>
        <div v-if="contact.name" class="small">{{ tt('rfqd.contact') }}: {{ contact.name }}</div>
        <div v-if="contact.phone" class="small">{{ tt('rfqd.phone') }} {{ contact.phone }}</div>
        <div v-if="contact.email" class="small">{{ tt('rfqd.email') }} {{ contact.email }}</div>
      </div>
    </div>

    <div class="intro keep">
      <div>{{ tt('rfqd.intro') }}</div>
      <div class="notpo">{{ tt('rfqd.notPo') }}</div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th class="c w-no">#</th><th class="w-sku">{{ tt('rfqd.col.sku') }}</th><th class="w-code">{{ tt('rfqd.col.code') }}</th><th>{{ tt('rfqd.col.desc') }}</th>
          <th class="r w-qty">{{ tt('rfqd.col.qty') }}</th><th class="w-unit">{{ tt('rfqd.col.unit') }}</th>
          <th class="r w-money">{{ tt('rfqd.col.price') }}</th><th class="r w-disc">{{ tt('rfqd.col.disc') }}</th><th class="r w-money">{{ tt('rfqd.col.amount') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.no">
          <td class="c">{{ r.no }}</td><td class="sku">{{ r.sku }}</td><td class="sku">{{ r.code }}</td>
          <td>{{ r.name }}<div v-if="r.note" class="small muted">{{ r.note }}</div></td>
          <td class="r">{{ r.qty }}</td><td>{{ r.unit }}</td>
          <td class="fill" /><td class="fill" /><td class="fill" />
        </tr>
      </tbody>
    </table>
    <div class="fill-hint small muted">{{ tt('rfqd.fillHint') }}</div>

    <div class="foot keep">
      <div class="terms">
        <template v-if="shownTerms.length">
          <div class="lbl">{{ tt('rfqd.terms') }}</div>
          <div v-for="k in shownTerms" :key="k" class="term">
            <span class="tl">{{ tt(`rfqd.t.${k}`) }}</span>
            <span v-if="k === 'vat'" class="tv"><span class="cb" /> {{ tt('rfqd.vatIn') }} &nbsp; <span class="cb" /> {{ tt('rfqd.vatEx') }} &nbsp; ……… %</span>
            <span v-else class="tv blank" />
          </div>
        </template>
      </div>
      <table class="totals">
        <tr><td>{{ tt('rfqd.subtotal') }}</td><td class="fill" /></tr>
        <tr><td>{{ tt('rfqd.discount') }}</td><td class="fill" /></tr>
        <tr><td>VAT ……… %</td><td class="fill" /></tr>
        <tr><td>{{ tt('rfqd.shipping') }}</td><td class="fill" /></tr>
        <tr class="bold"><td>{{ tt('rfqd.total') }} ({{ supplier.currency || 'THB' }})</td><td class="fill" /></tr>
      </table>
    </div>

    <div v-if="rfq.note" class="block keep">
      <div class="lbl">{{ tt('rfqd.instructions') }}</div>
      <div class="pre">{{ rfq.note }}</div>
    </div>
    <div class="block keep">
      <div class="lbl">{{ tt('rfqd.supRemarks') }}</div>
      <div class="lines"><div /><div /></div>
    </div>

    <div class="signs keep">
      <div>
        <div class="space" />
        <div class="line" />
        <div>{{ tt('rfqd.signReq') }}</div>
        <div class="small">{{ contact.name }}</div>
        <div class="small muted">{{ tt('rfqd.date') }} {{ ymd(rfq.rfq_date) }}</div>
      </div>
      <div>
        <div class="space" />
        <div class="line" />
        <div>{{ tt('rfqd.signSup') }}</div>
        <div class="small">{{ tt('rfqd.name') }} ………………………………</div>
        <div class="small muted">{{ tt('rfqd.date') }} ……/……/………</div>
      </div>
    </div>

    <div v-if="returnTo" class="return keep small">{{ tt('rfqd.returnTo') }}: <b>{{ returnTo }}</b> · {{ tt('rfqd.quoteRef', { n: rfq.number }) }}</div>
  </div>
</template>

<style scoped>
.doc { background: #fff; color: #111; padding: 28px 30px; border: 1px solid var(--c-border); border-radius: var(--r-md); font-size: 12.5px; max-width: 820px; margin: 0 auto; }
.head { display: flex; justify-content: space-between; gap: 20px; border-bottom: 3px solid var(--brand-red); padding-bottom: 12px; }
.shop-box { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }
.logo { width: 20mm; height: 20mm; object-fit: contain; flex-shrink: 0; }
.shop { font-size: 16px; font-weight: 700; }
.right { text-align: right; flex-shrink: 0; }
.title { font-size: 20px; font-weight: 700; line-height: 1.25; }
.sub { font-size: 11px; color: #555; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 6px; }
.meta { margin-left: auto; font-size: 12px; border-collapse: collapse; }
.meta td { padding: 1px 0 1px 12px; text-align: left; }
.meta td:first-child { color: #555; padding-left: 0; }
.small { font-size: 11.5px; }
.muted { color: #555; }
.bold { font-weight: 700; }
.num { font-variant-numeric: tabular-nums; }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 14px 0 10px; }
.box { border: 1px solid #c9ced6; border-radius: 6px; padding: 8px 10px; min-width: 0; }
.lbl { font-size: 11px; color: #555; font-weight: 600; margin-bottom: 2px; }
.intro { margin: 6px 0 10px; }
.notpo { font-weight: 700; font-size: 12px; margin-top: 2px; }
.items { width: 100%; border-collapse: collapse; table-layout: fixed; }
.items thead { display: table-header-group; } /* พิมพ์หลายหน้า: หัวตารางซ้ำทุกหน้า */
.items tr { break-inside: avoid; page-break-inside: avoid; }
.items th { border-top: 1px solid #111; border-bottom: 1px solid #111; padding: 6px 5px; font-size: 11px; text-align: left; vertical-align: bottom; }
.items td { padding: 6px 5px; border-bottom: 1px solid #d6d9de; vertical-align: top; word-break: break-word; }
.items .sku { font-size: 11px; white-space: pre-line; }
.w-no { width: 26px; } .w-sku { width: 88px; } .w-code { width: 96px; } .w-qty { width: 44px; } .w-unit { width: 46px; } .w-money { width: 76px; } .w-disc { width: 56px; }
.r { text-align: right; } .c { text-align: center; }
.fill { background: #f1f3f5; border-left: 2px solid #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.fill-hint { margin-top: 4px; }
.foot { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; margin-top: 12px; }
.terms { flex: 1; min-width: 0; }
.term { display: flex; align-items: flex-end; gap: 8px; padding: 5px 0; }
.tl { white-space: nowrap; }
.tv { flex: 1; }
.tv.blank { border-bottom: 1px dotted #777; min-height: 16px; }
.cb { display: inline-block; width: 11px; height: 11px; border: 1px solid #333; vertical-align: -1px; }
.totals { border-collapse: collapse; flex-shrink: 0; }
.totals td { padding: 5px 8px; }
.totals td:first-child { text-align: right; white-space: nowrap; }
.totals td.fill { width: 120px; }
.totals tr.bold td { font-weight: 700; border-top: 1px solid #111; }
.block { margin-top: 12px; }
.pre { white-space: pre-wrap; }
.lines > div { border-bottom: 1px dotted #777; height: 22px; }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 22px; text-align: center; font-size: 12px; }
.space { height: 36px; }
.line { border-top: 1px solid #111; margin: 0 16px 6px; }
.foot, .block, .signs { break-inside: avoid; page-break-inside: avoid; }
.return { margin-top: 16px; padding-top: 8px; border-top: 1px solid #d6d9de; text-align: center; }
@media screen and (max-width: 600px) {
  .doc { padding: 14px; overflow-x: auto; }
  .doc > * { min-width: 680px; } /* ตัวอย่างบนมือถือ: คงรูป A4 แล้วเลื่อนข้าง ไม่บีบตาราง */
}
/* พิมพ์จริง (เครื่องเลเซอร์ขาวดำ Canon LBP6030, เจ้าของทดสอบ 2026-12-08): สีเทาออกเป็นเม็ดสกรีน ตัวลาวเส้นบางจาง
   → ตัวหนังสือดำสนิท, ป้ายกำกับเทาเข้ม (ยังต่างจากค่าเล็กน้อย), ตัวเล็กขยายขึ้นนิด */
@media print {
  .doc { color: #000; }
  .muted { color: #262626 !important; }
  .small, .meta td { font-size: 12.5px; }
  .items th { color: #000; }
  .sub, .lbl, .meta td:first-child { color: #262626 !important; }
}
</style>
