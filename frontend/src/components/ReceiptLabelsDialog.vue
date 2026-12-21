<script setup>
// พิมพ์ฉลากบาร์โค้ดของใบรับสินค้า (50×30 มม.) — จำนวนตั้งต้น = จำนวนที่รับเข้า
// ตัวที่ยังไม่มีบาร์โค้ด: ระบบสร้างบาร์โค้ดร้าน (EAN-13 ขึ้นต้น 20) ให้ก่อนพิมพ์ · ตัวที่มีบาร์โค้ดผู้ผลิตแล้ว ไม่เลือกไว้ตั้งต้น
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb } from '../utils/format';
import { printLabels } from '../utils/barcode';

const { t } = useI18n();
const app = useApp();
const canCreate = app.can('products.manage');

const show = ref(false);
const busy = ref(false);
const loading = ref(false);
const data = ref(null);
const rows = ref([]); // { ...label, pick, copies }

async function open(receipt) {
  show.value = true;
  data.value = { number: receipt.number, id: receipt.id };
  rows.value = [];
  loading.value = true;
  try {
    const res = await api.get(`/goods-receipts/${receipt.id}/labels`);
    data.value = res;
    // เลือกตั้งต้น: ยังไม่มีบาร์โค้ด หรือมีบาร์โค้ดร้าน (ต้องติดฉลาก) · บาร์โค้ดผู้ผลิตอยู่บนกล่องแล้ว ไม่เลือก
    rows.value = res.rows.map((r) => ({ ...r, pick: !r.has_barcode || r.source === 'internal', copies: r.qty }));
  } catch (e) { app.fail(e); show.value = false; } finally { loading.value = false; }
}
defineExpose({ open });

const picked = computed(() => rows.value.filter((r) => r.pick && Number(r.copies) > 0));
const total = computed(() => picked.value.reduce((a, r) => a + Number(r.copies), 0));
const needCode = computed(() => picked.value.filter((r) => !r.has_barcode));
const noPrice = computed(() => picked.value.filter((r) => !r.price_retail).length);
const blocked = computed(() => needCode.value.length > 0 && !canCreate);
const allPicked = computed({
  get: () => rows.value.length > 0 && rows.value.every((r) => r.pick),
  set: (v) => { for (const r of rows.value) r.pick = v; },
});

async function doPrint() {
  if (!picked.value.length || blocked.value) return;
  busy.value = true;
  try {
    const made = needCode.value.length;
    if (made) {
      const res = await api.post(`/goods-receipts/${data.value.receipt_id}/labels`, { product_ids: needCode.value.map((r) => r.product_id) });
      const byId = new Map(res.rows.map((r) => [r.product_id, r]));
      for (const r of rows.value) Object.assign(r, { ...byId.get(r.product_id), pick: r.pick, copies: r.copies });
      app.ok(t('lbl.made', { n: made }));
    }
    const ok = printLabels(picked.value.map((r) => ({
      name: r.name, sku: r.sku, price: r.price_retail ? `${thb(r.price_retail)} ฿` : '', code: r.code, copies: Number(r.copies),
    })), { title: data.value.number });
    if (!ok) app.warn(t('pm.popupBlocked'));
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <v-dialog v-model="show" max-width="860" scrollable>
    <v-card class="rl">
      <v-card-title class="d-flex align-center ga-2">
        <v-icon icon="mdi-barcode" size="20" />
        <span>{{ $t('lbl.title') }} · {{ data?.number }}</span>
        <v-spacer />
        <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.close')" @click="show = false" />
      </v-card-title>
      <v-card-text class="pt-0">
        <p class="small muted mb-3">{{ $t('lbl.hint') }}</p>
        <v-progress-linear v-if="loading" indeterminate color="primary" />
        <div v-else class="rl-list">
          <div class="rl-row rl-head">
            <div class="rl-c"><v-checkbox-btn v-model="allPicked" density="compact" :aria-label="$t('lbl.all')" /></div>
            <span class="rl-name">{{ $t('c.item') }}</span><span class="rl-code">{{ $t('lbl.barcode') }}</span><span class="r rl-p">{{ $t('lbl.price') }}</span><span class="r rl-q">{{ $t('lbl.copies') }}</span>
          </div>
          <div v-for="r in rows" :key="r.product_id" class="rl-row" :class="{ off: !r.pick }">
            <div class="rl-c"><v-checkbox-btn v-model="r.pick" density="compact" :aria-label="r.sku" /></div>
            <div class="rl-name"><div class="text-truncate-2">{{ r.name }}</div><div class="small muted">{{ r.sku }}</div></div>
            <div class="rl-code">
              <template v-if="r.has_barcode">
                <span class="mono">{{ r.code }}</span>
                <div class="small muted">{{ r.source === 'internal' ? $t('pm.internal') : $t('lbl.mfg') }}</div>
              </template>
              <span v-else class="small text-warning">{{ $t('lbl.willCreate') }}</span>
            </div>
            <div class="r num rl-p" :class="{ 'text-warning': !r.price_retail }">{{ r.price_retail ? thb(r.price_retail) : $t('lbl.noPrice') }}</div>
            <div class="r rl-q"><v-text-field v-model.number="r.copies" type="number" min="0" max="500" density="compact" hide-details :disabled="!r.pick" class="rl-copies" :aria-label="$t('lbl.copies')" /></div>
          </div>
        </div>
        <div v-if="noPrice" class="small text-warning mt-3">{{ $t('lbl.noPriceWarn', { n: noPrice }) }}</div>
        <div v-if="blocked" class="small text-error mt-2">{{ $t('lbl.needManage') }}</div>
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <span class="small muted">{{ $t('lbl.summary', { n: picked.length, total }) }}</span>
        <v-spacer />
        <v-btn variant="text" @click="show = false">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" :loading="busy" :disabled="!total || blocked" @click="doPrint">{{ $t('lbl.print', { total }) }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.rl-list { border: 1px solid var(--c-border); border-radius: var(--r-md, 8px); overflow: hidden; }
.rl-row { display: grid; grid-template-columns: 40px minmax(0, 1fr) 170px 110px 90px; align-items: center; gap: var(--sp-3); padding: var(--sp-2) var(--sp-3); border-top: 1px solid var(--c-border); }
.rl-row:first-child { border-top: 0; }
.rl-head { font-size: var(--fs-xs, 12px); color: var(--c-muted); background: var(--c-surface-2, transparent); }
.rl-row.off .rl-name, .rl-row.off .rl-code { opacity: .55; }
.rl-name { min-width: 0; }
.rl-c { display: flex; align-items: center; }
/* ชื่อเต็ม ไม่ตัด … — ซ้าย/ขวา ต่างกันท้ายชื่อ ต้องรู้ว่าตั้งจำนวนป้ายให้ตัวไหน */
.text-truncate-2 { line-height: 1.45; overflow-wrap: anywhere; }
.rl-code { min-width: 0; overflow-wrap: anywhere; }
.mono { font-family: ui-monospace, monospace; font-size: var(--fs-sm, 13px); }
.r { text-align: right; justify-self: end; }
.rl-copies { width: 80px; }
.rl-copies :deep(input) { text-align: right; }
@media (max-width: 760px) {
  .rl-row { grid-template-columns: 32px minmax(0, 1fr) 84px; grid-template-areas: 'c n n' 'c b q' 'c p q'; row-gap: var(--sp-1); }
  .rl-c { grid-area: c; } .rl-name { grid-area: n; } .rl-code { grid-area: b; } .rl-p { grid-area: p; } .rl-q { grid-area: q; }
  .rl-head .rl-code, .rl-head .rl-p { display: none; }
  .rl-copies { width: 72px; }
}
</style>
