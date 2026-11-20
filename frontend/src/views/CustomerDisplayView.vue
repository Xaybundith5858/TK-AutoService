<script setup>
// จอลูกค้า (H4): เปิดบนจอที่ 2 ของเครื่องขาย รับสถานะจากหน้าขายผ่าน BroadcastChannel (ไม่ผ่าน server)
// แสดงอย่างเดียว ไม่มีปุ่ม ไม่มีต้นทุน/คงเหลือ
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { thb, cur } from '../utils/format';
import { subscribeDisplay } from '../utils/customerDisplay';
import { LOGO, LOGO_SMALL } from '../utils/brand';

const { t } = useI18n();
const app = useApp();
const s = ref(null);
const listEl = ref(null);
let stop = () => {};

onMounted(() => {
  document.title = t('cd.open');
  stop = subscribeDisplay((v) => { s.value = v; });
});
onBeforeUnmount(() => stop());

const shop = computed(() => s.value?.shop || app.settings.shop_name || '');
const lines = computed(() => s.value?.lines || []);
const mode = computed(() => {
  if (!s.value) return 'waiting';
  if (s.value.done) return 'done';
  return lines.value.length ? 'cart' : 'idle';
});
const payText = computed(() => {
  const v = s.value;
  if (!v || v.payCur === 'THB' || v.dueInCur === null) return '';
  return cur(v.dueInCur, v.payCur);
});
// รายการใหม่อยู่ล่างสุด: เลื่อนตามให้ลูกค้าเห็นตัวที่เพิ่งยิง
watch(() => lines.value.length, async () => { await nextTick(); listEl.value?.scrollTo({ top: listEl.value.scrollHeight, behavior: 'smooth' }); });
</script>

<template>
  <div class="cd">
    <header class="cd-head">
      <img :src="LOGO_SMALL" class="cd-logo" alt="" />
      <span class="cd-shop">{{ shop }}</span>
    </header>

    <!-- ยังไม่มีหน้าขายส่งข้อมูลมา -->
    <div v-if="mode === 'waiting' || mode === 'idle'" class="cd-idle">
      <img :src="LOGO" class="cd-logo-big" alt="TK Offroad" />
      <div class="cd-welcome">{{ $t('cd.welcome') }}</div>
      <div class="cd-shop-big">{{ shop }}</div>
      <div v-if="mode === 'waiting'" class="muted small mt-4">{{ $t('cd.waiting') }}</div>
    </div>

    <!-- ชำระแล้ว -->
    <div v-else-if="mode === 'done'" class="cd-idle">
      <v-icon icon="mdi-check-circle" size="96" color="success" />
      <div class="cd-welcome">{{ $t('cd.paid') }}</div>
      <div class="muted">{{ s.done.number }}</div>
      <div class="cd-done-grid">
        <span class="muted">{{ $t('c.total') }}</span><span class="num">฿{{ thb(s.done.total) }}</span>
        <template v-if="s.done.received.length"><span class="muted">{{ $t('rc.received') }}</span><span class="num">{{ s.done.received.join(' + ') }}</span></template>
      </div>
      <div v-if="s.done.change" class="cd-change">
        <div class="small">{{ $t('rc.change') }}</div>
        <div class="num">{{ s.done.change }}</div>
      </div>
    </div>

    <!-- ตะกร้า -->
    <div v-else class="cd-body">
      <section ref="listEl" class="cd-list">
        <div v-for="(l, k) in lines" :key="l.key" class="cd-line" :class="{ last: k === lines.length - 1 }">
          <div class="cd-name">
            <div>{{ l.name }}</div>
            <div class="muted small">{{ l.qty }}{{ l.unit ? ` ${l.unit}` : '' }} × {{ thb(l.price) }}<template v-if="l.discount"> · {{ $t('c.discount') }} -{{ thb(l.discount) }}</template></div>
          </div>
          <div class="num cd-amt">{{ thb(l.total) }}</div>
        </div>
      </section>

      <aside class="cd-sum">
        <div class="muted">{{ $t('cd.items', { n: s.count }) }}</div>
        <template v-if="s.discount">
          <div class="kv"><span class="muted">{{ $t('c.subtotal') }}</span><span class="num">{{ thb(s.subtotal) }}</span></div>
          <div class="kv"><span class="muted">{{ $t('c.discount') }}</span><span class="num">-{{ thb(s.discount) }}</span></div>
        </template>
        <div class="cd-total-label">{{ $t('cd.toPay') }}</div>
        <div class="cd-total num">฿{{ thb(s.total) }}</div>
        <div v-if="payText" class="cd-fx num">{{ $t('cd.payIn') }} {{ payText }}</div>
        <div v-else-if="s.fx.length" class="cd-fx-list">
          <span v-for="x in s.fx" :key="x.c" class="num">{{ cur(x.v, x.c) }}</span>
        </div>
        <div v-if="s.vat" class="muted small">{{ $t('rc.vatIncl', { r: s.vatRate }) }} {{ thb(s.vat) }}</div>

        <div v-if="s.qr" class="cd-qr">
          <div class="small muted">{{ $t('cd.transferTo') }}</div>
          <div class="cd-qr-name">{{ s.qr.bank }}</div>
          <div class="num cd-qr-no">{{ s.qr.no }}</div>
          <div>{{ s.qr.name }}</div>
        </div>

        <template v-if="s.received">
          <div class="kv mt-4"><span class="muted">{{ $t('rc.received') }}</span><span class="num">{{ s.receivedText }}</span></div>
          <div v-if="s.change" class="cd-change">
            <div class="small">{{ $t('rc.change') }}</div>
            <div class="num">{{ s.change }}</div>
          </div>
        </template>
      </aside>
    </div>
  </div>
</template>

<style scoped>
/* ลูกค้าดูจากระยะ 1–2 เมตร: ตัวใหญ่กว่าหน้าจอพนักงาน (คูณจาก token) */
.cd { height: 100vh; display: flex; flex-direction: column; background: var(--c-bg); color: var(--c-text); overflow: hidden; }
.cd-head { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-6); border-bottom: 1px solid var(--c-border); background: var(--c-surface); }
.cd-shop { font-size: var(--fs-lg); font-weight: 700; }
.cd-idle { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--sp-3); text-align: center; padding: var(--sp-6); }
.cd-logo { width: 44px; height: 44px; object-fit: contain; }
.cd-logo-big { width: min(42vh, 360px); height: min(42vh, 360px); object-fit: contain; }
.cd-welcome { font-size: calc(var(--fs-xl) * 1.6); font-weight: 700; line-height: 1.4; }
.cd-shop-big { font-size: var(--fs-xl); color: var(--c-muted); }
.cd-done-grid { display: grid; grid-template-columns: auto auto; gap: var(--sp-2) var(--sp-6); font-size: var(--fs-lg); margin-top: var(--sp-4); }
.cd-done-grid .num { text-align: right; }
.cd-body { flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 38%); min-height: 0; }
.cd-list { overflow-y: auto; padding: var(--sp-4) var(--sp-6); }
.cd-line { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--sp-4); padding: var(--sp-3) 0; border-bottom: 1px solid var(--c-border); font-size: var(--fs-lg); line-height: 1.5; }
.cd-line.last { color: var(--c-primary-text); }
.cd-name { min-width: 0; overflow-wrap: anywhere; }
.cd-amt { white-space: nowrap; font-weight: 600; }
.cd-sum { background: var(--c-surface); border-left: 1px solid var(--c-border); padding: var(--sp-6); display: flex; flex-direction: column; gap: var(--sp-2); overflow-y: auto; }
.kv { display: flex; justify-content: space-between; gap: var(--sp-3); font-size: var(--fs-md); }
.cd-total-label { margin-top: var(--sp-4); color: var(--c-muted); font-size: var(--fs-md); }
.cd-total { font-size: calc(var(--fs-xl) * 2); font-weight: 800; line-height: 1.15; color: var(--c-primary-text); overflow-wrap: anywhere; }
.cd-fx { font-size: var(--fs-xl); font-weight: 700; }
.cd-fx-list { display: flex; flex-direction: column; font-size: var(--fs-lg); color: var(--c-muted); }
.cd-qr { margin-top: var(--sp-4); padding: var(--sp-4); border-radius: var(--r-md); background: var(--c-info-soft); }
.cd-qr-name { font-weight: 700; font-size: var(--fs-lg); }
.cd-qr-no { font-size: var(--fs-xl); font-weight: 700; letter-spacing: 0; }
.cd-change { margin-top: var(--sp-4); padding: var(--sp-4); border-radius: var(--r-md); background: var(--c-success-soft); color: var(--c-success); text-align: center; }
.cd-change .num { font-size: calc(var(--fs-xl) * 1.5); font-weight: 800; }
.num { font-variant-numeric: tabular-nums; }
@media (max-width: 760px) {
  .cd-body { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) auto; }
  .cd-sum { border-left: 0; border-top: 1px solid var(--c-border); }
}
</style>
