<script setup>
// ใบเสร็จ 80mm สำหรับเครื่องพิมพ์ใบเสร็จ (H3) — หน้าเต็มจอ ไม่มีเมนู เปิดจาก POS / หน้ารายละเอียดบิล
// พิมพ์จาก browser เพื่อให้ฟอนต์ลาว (Phetsarath OT) ออกถูกต้อง · ขนาดกระดาษตั้งที่ไดรเวอร์เครื่องพิมพ์ · ความกว้างหน้านี้ = พื้นที่พิมพ์จริงตามค่าตั้ง (80mm → 72mm, 58mm → 48mm)
// นับครั้งที่พิมพ์ที่ server: ครั้งที่ 2 ขึ้นไปมีคำว่า "ສຳເນົາ"
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, cur, dateTime, rateLabel } from '../utils/format';
import D from '../utils/decimal';
import { hwConfig } from '../utils/hwConfig';
import { footerText } from '../utils/docLang';
import { LOGO_RECEIPT } from '../utils/brand';
import { usePrintWindow } from '../utils/printWindow';

const props = defineProps({ id: { type: [String, Number], required: true } });
const route = useRoute();
const { t, locale } = useI18n();
const app = useApp();
const canPrint = app.can('sales.manage', 'sales.pay');
// ค่าตั้งอุปกรณ์ (หน้าตั้งค่า › ร้าน): ขนาดกระดาษ, ภาษาใบเสร็จ, แสดงยอดเทียบสกุลอื่น
const hw = computed(() => hwConfig(app.settings));
/** คำบนใบเสร็จ: ใช้ภาษาที่ตั้งไว้สำหรับใบเสร็จ (ไม่ตั้ง = ภาษาที่ใช้อยู่) · แถบปุ่มด้านบนยังเป็นภาษาของพนักงาน */
const footer = computed(() => footerText(app.settings, hw.value.receiptLocale || locale.value)); // ข้อความท้ายบิล (C61) แทนคำขอบใจที่เขียนตายตัว
const rt = (k, p = {}) => (hw.value.receiptLocale ? t(k, p, { locale: hw.value.receiptLocale }) : t(k, p));

const o = ref(null);
const error = ref('');
const busy = ref(false);
const closeWin = () => { window.close(); if (!window.closed) history.length > 1 ? history.back() : (location.href = '/'); };
const printNo = ref(null); // ครั้งที่ของใบที่กำลังพิมพ์ (จาก server)

const pay = computed(() => [...(o.value?.payments || [])].reverse().find((x) => x.status === 'posted' && ['payment', 'deposit'].includes(x.type)) || null);
const shownNo = computed(() => printNo.value ?? (o.value ? (o.value.receipt_prints || 0) + 1 : 1));
const isCopy = computed(() => shownNo.value > 1);
const cashier = computed(() => pay.value?.user?.full_name || o.value?.salesperson?.full_name || '');
const ins = computed(() => (pay.value?.lines || []).filter((l) => Number(l.amount) > 0));
const outs = computed(() => (pay.value?.lines || []).filter((l) => Number(l.amount) < 0));
// มัดจำ/รับเงินก่อนใบนี้ และเงินที่คืนลูกค้า (เช่น มัดจำงานซ่อมเกินบิล) ต้องเห็นบนใบเสร็จ ยอดจึงตรงกับที่จ่ายจริง
const posted = computed(() => (o.value?.payments || []).filter((x) => x.status === 'posted'));
const earlier = computed(() => posted.value.filter((x) => x !== pay.value && ['payment', 'deposit'].includes(x.type)));
const refundLines = computed(() => posted.value.filter((x) => x.type === 'refund').flatMap((x) => x.lines || []));
const fx = computed(() => {
  const seen = new Map((pay.value?.lines || []).filter((l) => l.currency !== 'THB').map((l) => [l.currency, l.exchange_rate]));
  return [...seen.entries()].map(([c, r]) => ({ c, r, v: D.dueIn(o.value.total_thb, c, r, app.stepOf(c)) }));
});
const qtyText = (i) => `${i.qty}${i.product?.unit ? ` ${i.product.unit}` : ''}`;

// ขนาดกระดาษใบเสร็จใช้เฉพาะหน้านี้ (แบบพิมพ์ A4 ของระบบตั้ง @page A4 ไว้ทั้งแอป)
const printWin = usePrintWindow();
let pageStyle;
onMounted(async () => {
  pageStyle = document.createElement('style');
  pageStyle.textContent = '@page { size: auto; margin: 0; }';
  document.head.appendChild(pageStyle);
  document.title = t('rc.title');
  try {
    o.value = await api.get(`/sales-orders/${props.id}`);
    if (o.value.status === 'cancelled') error.value = t('rc.cancelled');
  } catch (e) { error.value = app.errText(e); return; }
  if (route.query.auto && canPrint && !error.value) { printWin.enable(); doPrint(); } // เปิดจากปุ่มพิมพ์ → พิมพ์เสร็จแล้วปิดหน้าต่างเอง
});
onBeforeUnmount(() => pageStyle?.remove());

async function doPrint() {
  if (busy.value || error.value) return;
  if (!canPrint) { app.warn(t('rc.noPerm')); return; }
  busy.value = true;
  try {
    const r = await api.post(`/sales-orders/${props.id}/receipt-print`);
    printNo.value = r.receipt_prints;
    o.value.receipt_prints = r.receipt_prints;
    await nextTick();
    window.print();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <div class="rc-page">
    <div class="rc-tools no-print">
      <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" :loading="busy" :disabled="!o || !!error || !canPrint" @click="doPrint">{{ $t('rc.printBtn', { mm: hw.paperMm }) }}</v-btn>
      <v-btn v-if="o" variant="text" :href="`/orders/${o.id}?print=receipt`" target="_blank">{{ $t('rc.a4') }}</v-btn>
      <v-btn variant="text" prepend-icon="mdi-close" @click="closeWin">{{ $t('c.close') }}</v-btn>
      <span v-if="o && o.receipt_prints" class="small muted">{{ $t('rc.printed', { n: o.receipt_prints }) }}</span>
    </div>

    <v-alert v-if="error" type="error" variant="tonal" class="no-print rc-err">{{ error }}</v-alert>
    <v-progress-linear v-else-if="!o" indeterminate color="primary" class="no-print rc-err" />

    <div v-if="o && !error" class="print-area rc" :class="{ copy: isCopy }" :style="{ '--rc-w': `${hw.printWidthMm}mm` }">
      <img :src="LOGO_RECEIPT" class="logo" alt="" />
      <div class="c shop">{{ app.settings.shop_name }}</div>
      <div v-if="app.settings.shop_address" class="c">{{ app.settings.shop_address }}</div>
      <div v-if="app.settings.shop_phone" class="c">{{ rt('rc.phone') }} {{ app.settings.shop_phone }}</div>
      <div v-if="app.settings.shop_tax_id" class="c">{{ rt('rc.taxId') }} {{ app.settings.shop_tax_id }}</div>

      <div class="c title">{{ rt('rc.title') }}</div>
      <div v-if="isCopy" class="c copy-mark">*** {{ rt('rc.copy') }} · {{ rt('rc.printNo', { n: shownNo }) }} ***</div>

      <div class="hr" />
      <div class="kv"><span>{{ rt('rc.no') }}</span><span>{{ o.number }}</span></div>
      <div class="kv"><span>{{ rt('c.date') }}</span><span>{{ dateTime(pay?.createdAt || o.createdAt) }}</span></div>
      <div v-if="cashier" class="kv"><span>{{ rt('rc.cashier') }}</span><span>{{ cashier }}</span></div>
      <div v-if="o.customer" class="kv"><span>{{ rt('c.customer') }}</span><span>{{ o.customer.name }}</span></div>
      <div class="hr" />

      <div v-for="i in o.items" :key="i.id" class="item">
        <div class="name">{{ i.description }}</div>
        <div v-if="i.product?.sku" class="sku">{{ i.product.sku }}</div>
        <div v-if="(i.serials || []).some((x) => x.status === 'sold')" class="sku" data-testid="rc-sn">S/N: {{ i.serials.filter((x) => x.status === 'sold').map((x) => x.serial).join(', ') }}</div>
        <div class="kv"><span>{{ qtyText(i) }} × {{ thb(i.unit_price_thb) }}</span><span>{{ thb(i.line_total_thb) }}</span></div>
        <div v-if="Number(i.discount_thb)" class="kv sub"><span>{{ rt('c.discount') }}</span><span>-{{ thb(i.discount_thb) }}</span></div>
      </div>

      <div class="hr" />
      <template v-if="Number(o.discount_thb)">
        <div class="kv"><span>{{ rt('c.subtotal') }}</span><span>{{ thb(o.subtotal_thb) }}</span></div>
        <div class="kv"><span>{{ rt('c.discount') }}</span><span>-{{ thb(o.discount_thb) }}</span></div>
      </template>
      <div class="kv total"><span>{{ rt('c.total') }}</span><span>฿{{ thb(o.total_thb) }}</span></div>
      <div v-if="Number(o.vat_thb)" class="kv sub"><span>{{ rt('rc.vatIncl', { r: app.settings.vat_rate }) }}</span><span>{{ thb(o.vat_thb) }}</span></div>
      <div v-for="x in (hw.showFx ? fx : [])" :key="x.c" class="kv sub"><span>{{ rt('rc.inLak') }} ({{ rateLabel(x.c, x.r) }})</span><span>{{ cur(x.v, x.c) }}</span></div>

      <template v-if="pay">
        <div class="hr" />
        <div v-for="x in earlier" :key="`e${x.id}`" class="kv"><span>{{ rt('rc.paidBefore') }} · {{ x.number }}</span><span>{{ thb(x.total_thb) }}</span></div>
        <div v-for="l in ins" :key="l.id" class="kv">
          <span>{{ rt('rc.received') }} · {{ rt(`method.${l.method}`) }}</span><span>{{ cur(l.amount, l.currency) }}</span>
        </div>
        <div v-for="l in outs" :key="l.id" class="kv"><span>{{ rt('rc.change') }}</span><span>{{ cur(String(l.amount).replace('-', ''), l.currency) }}</span></div>
        <div v-if="Number(pay.rounding_thb)" class="kv sub"><span>{{ rt('rc.rounding') }}</span><span>{{ thb(pay.rounding_thb) }}</span></div>
        <div v-for="l in refundLines" :key="`r${l.id}`" class="kv"><span>{{ rt('rc.refunded') }} · {{ rt(`method.${l.method}`) }}</span><span>-{{ cur(String(l.amount).replace('-', ''), l.currency) }}</span></div>
      </template>
      <div v-if="Number(o.balance_thb)" class="kv"><span>{{ rt('rc.balance') }}</span><span>{{ thb(o.balance_thb) }}</span></div>

      <template v-if="footer">
        <div class="hr" />
        <div class="c thanks" data-testid="rc-footer">{{ footer }}</div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.rc-page { min-height: 100vh; background: var(--c-bg); padding: var(--sp-4) var(--sp-4) var(--sp-8, 32px); }
.rc-tools { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: var(--sp-2); margin-bottom: var(--sp-4); }
.rc-err { max-width: 420px; margin: 0 auto; }
/* กระดาษใบเสร็จ: ขาว-ดำเสมอ ไม่ตามธีมมืด (เครื่องพิมพ์ความร้อนพิมพ์สีดำอย่างเดียว) */
.rc {
  width: var(--rc-w, 72mm); margin: 0 auto; padding: 4mm 3mm; background: #fff; color: #000;
  font-size: 12px; line-height: 1.5; box-shadow: 0 1px 4px rgba(0, 0, 0, .25);
}
.rc .c { text-align: center; }
.rc .logo { display: block; width: 26mm; height: 26mm; object-fit: contain; margin: 0 auto 1mm; }
.rc .shop { font-size: 15px; font-weight: 700; }
.rc .title { font-size: 14px; font-weight: 700; margin-top: 2mm; }
.rc .copy-mark { font-weight: 700; margin-top: 1mm; }
.rc .hr { border-top: 1px dashed #000; margin: 2mm 0; }
.rc .kv { display: flex; justify-content: space-between; gap: 2mm; }
.rc .kv > span:last-child { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rc .kv > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.rc .sub { font-size: 11px; }
.rc .item + .item { margin-top: 1.5mm; }
.rc .name { font-weight: 600; overflow-wrap: anywhere; }
.rc .sku { font-size: 10px; }
.rc .total { font-size: 15px; font-weight: 700; }
.rc .thanks { margin-top: 1mm; white-space: pre-line; overflow-wrap: anywhere; }
@media print {
  .rc-page { padding: 0; background: #fff; min-height: 0; }
  .no-print { display: none !important; }
  .rc { box-shadow: none; padding: 0 2mm; position: static !important; width: var(--rc-w, 72mm) !important; }
}
</style>
