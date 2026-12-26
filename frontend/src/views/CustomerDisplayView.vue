<script setup>
// จอลูกค้า (H4 → รอบปรับ 2026-12-07): เปิดบนจอที่ 2 ของเครื่องขาย รับสถานะจากหน้าขายผ่าน BroadcastChannel (ไม่ผ่าน server)
// แสดงอย่างเดียว ไม่มีปุ่ม ไม่มีต้นทุน/คงเหลือ · ไม่คิดเงินเอง: ยอด/เงินทอน/ยอดเทียบสกุล มาจากหน้าขาย (สูตรเดียวกับ server)
// สถานะ (phase จากหน้าขาย): idle → waiting → verifying → success · success มาหลัง server บันทึกบิลแล้วเท่านั้น จอไม่ยืนยันเงินเอง
// QR: แสดงรูป QR คงที่ที่ตั้งไว้ในบัญชีธนาคารเท่านั้น ไม่สร้าง/ไม่ใส่รูปแทน · QR คงที่ไม่มียอดเงิน → บอกลูกค้าให้ใส่ยอดเอง
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { thb, cur } from '../utils/format';
import { subscribeDisplay } from '../utils/customerDisplay';
import { LOGO, LOGO_SMALL } from '../utils/brand';

const { t } = useI18n();
const app = useApp();
const s = ref(null);
const online = ref(false);
const listEl = ref(null);
const lastKey = ref(null);
const hiddenDone = ref(null); // บิลที่จอ "ຊຳລະສຳເລັດ" หมดเวลาแล้ว → กลับหน้าต้อนรับ (กฎ D49 ค่าตั้ง display_done_seconds)
let stop = () => {};
let doneTimer = null;

onMounted(() => {
  document.title = t('cd.open');
  stop = subscribeDisplay((v) => { s.value = v; }, (v) => { online.value = v; });
});
onBeforeUnmount(() => { stop(); clearTimeout(doneTimer); });

const shop = computed(() => s.value?.shop || app.settings.shop_name || '');
const lines = computed(() => s.value?.lines || []);
// หน้าขายรุ่นก่อนไม่มี phase: คิดจากข้อมูลเดิม
const phase = computed(() => {
  const v = s.value;
  if (!v) return 'idle';
  const p = v.phase || (v.done ? 'success' : lines.value.length ? 'waiting' : 'idle');
  if (p === 'success' && (!v.done || hiddenDone.value === v.done.number)) return 'idle';
  if ((p === 'waiting' || p === 'verifying') && !lines.value.length) return 'idle';
  return p;
});
const method = computed(() => s.value?.method || 'cash');
const isTransfer = computed(() => method.value === 'transfer');
const qr = computed(() => (isTransfer.value ? s.value?.qr || null : null));
const totalText = computed(() => `฿${thb(s.value?.total || 0)}`);
/** จ่ายสกุลอื่น (กีบ/ดอลลาร์): ยอดในสกุลที่จ่ายเป็นตัวหลักรองจากบาท */
const payText = computed(() => {
  const v = s.value;
  if (!v || v.payCur === 'THB' || v.dueInCur === null || v.dueInCur === undefined) return '';
  return cur(v.dueInCur, v.payCur);
});
/** ยอดที่ลูกค้าต้องใส่ในแอปธนาคาร: สกุลของบัญชีที่โอนเข้า */
const transferAmount = computed(() => payText.value || totalText.value);
const fx = computed(() => (s.value?.fx || []).filter((x) => x.c !== s.value?.payCur));
const statusKey = computed(() => `cd.st.${phase.value}`);
const methodIcon = { cash: 'mdi-cash', transfer: 'mdi-bank-transfer', split: 'mdi-call-split' };

// รายการที่เพิ่ง เพิ่ม/เปลี่ยนจำนวน: ไฮไลต์เบา ๆ + เลื่อนให้เห็น
watch(lines, async (n, o = []) => {
  const prev = new Map(o.map((l) => [l.key, l]));
  const changed = n.filter((l) => !prev.has(l.key) || prev.get(l.key).qty !== l.qty || prev.get(l.key).total !== l.total);
  if (changed.length) lastKey.value = changed.at(-1).key;
  else if (!n.some((l) => l.key === lastKey.value)) lastKey.value = n.at(-1)?.key ?? null;
  await nextTick();
  const el = listEl.value?.querySelector(`[data-key="${lastKey.value}"]`);
  el?.scrollIntoView({ block: 'nearest' });
}, { deep: true });

// จอ "ຊຳລະສຳເລັດ" ค้างตามค่าตั้ง แล้วกลับหน้าต้อนรับเอง (ไม่ทิ้งข้อมูลลูกค้าคนก่อนบนจอ)
watch(() => [s.value?.phase, s.value?.done?.number, s.value?.doneSeconds], () => {
  clearTimeout(doneTimer);
  const d = s.value?.done;
  if (!d || s.value.phase !== 'success') { hiddenDone.value = null; return; }
  const sec = s.value.doneSeconds ?? 20;
  if (sec > 0) doneTimer = setTimeout(() => { hiddenDone.value = d.number; }, sec * 1000);
});
</script>

<template>
  <div class="cd" :data-phase="phase" :data-method="method">
    <header class="cd-head">
      <img :src="LOGO_SMALL" class="cd-logo" alt="" />
      <span class="cd-shop">{{ shop }}</span>
      <v-spacer />
      <span v-if="phase !== 'idle'" class="cd-pill" :class="phase" data-testid="cd-status">
        <v-icon :icon="phase === 'success' ? 'mdi-check-circle' : phase === 'verifying' ? 'mdi-shield-search' : 'mdi-timer-sand'" size="20" />
        {{ $t(statusKey) }}
      </span>
    </header>

    <!-- D: หน้าต้อนรับ — ไม่มีข้อมูลลูกค้าคนก่อน -->
    <main v-if="phase === 'idle'" class="cd-idle" data-testid="cd-idle">
      <img :src="LOGO" class="cd-logo-big" alt="TK Offroad" />
      <h1 class="cd-welcome">{{ $t('cd.welcome') }}</h1>
      <div class="cd-shop-big">{{ shop }}</div>
      <div v-if="!online" class="cd-offline" data-testid="cd-offline"><v-icon icon="mdi-lan-disconnect" size="18" /> {{ $t('cd.waiting') }}</div>
    </main>

    <!-- C: ຊຳລະສຳເລັດ (หลังพนักงานยืนยันและบันทึกบิลแล้วเท่านั้น) -->
    <main v-else-if="phase === 'success'" class="cd-done" data-testid="cd-success">
      <div class="cd-check"><v-icon icon="mdi-check-bold" size="72" /></div>
      <h1 class="cd-done-title">{{ $t('cd.st.success') }}</h1>
      <div class="cd-done-amt num">฿{{ thb(s.done.total) }}</div>
      <div v-if="s.done.received.length" class="cd-done-rcv">
        <span v-for="(r, k) in s.done.received" :key="k" class="cd-rcv-chip">
          <v-icon :icon="methodIcon[r.m] || 'mdi-cash'" size="18" />{{ $t(`cd.m.${r.m}`) }} · <span class="num">{{ r.text }}</span>
        </span>
      </div>
      <div v-if="s.done.change" class="cd-change big" data-testid="cd-done-change">
        <div>{{ $t('rc.change') }}</div>
        <div class="num">{{ s.done.change }}</div>
      </div>
      <div v-if="Number(s.done.balance) > 0" class="cd-remain">{{ $t('cd.balance') }} <span class="num">฿{{ thb(s.done.balance) }}</span></div>
      <div class="cd-thanks">{{ $t('rc.thanks') }}</div>
      <div class="cd-billno">{{ $t('cd.billNo') }} {{ s.done.number }}</div>
    </main>

    <!-- A/B: ຕະກ້າ + ລໍຖ້າຊຳລະ / ກຳລັງກວດສອບ -->
    <main v-else class="cd-body" :class="{ wide: isTransfer }">
      <section class="cd-list-wrap">
        <div class="cd-list-head">
          <span>{{ $t('cd.yourItems') }}</span>
          <span class="cd-count" data-testid="cd-count">{{ $t('cd.items', { n: s.count }) }}</span>
        </div>
        <div ref="listEl" class="cd-list" data-testid="cd-list">
          <div v-for="l in lines" :key="l.key" :data-key="l.key" class="cd-line" :class="{ last: l.key === lastKey }">
            <div class="cd-name">
              <div class="cd-name-t">{{ l.name }}</div>
              <div class="cd-sub num">{{ l.qty }}{{ l.unit ? ` ${l.unit}` : '' }} × ฿{{ thb(l.price) }}<template v-if="l.discount"> · {{ $t('c.discount') }} −฿{{ thb(l.discount) }}</template></div>
            </div>
            <div class="num cd-amt">฿{{ thb(l.total) }}</div>
          </div>
        </div>
        <div v-if="s.discount || s.vat" class="cd-list-foot">
          <template v-if="s.discount">
            <div class="kv"><span>{{ $t('c.subtotal') }}</span><span class="num">฿{{ thb(s.subtotal) }}</span></div>
            <div class="kv"><span>{{ $t('c.discount') }}</span><span class="num">−฿{{ thb(s.discount) }}</span></div>
          </template>
          <div v-if="s.vat" class="kv"><span>{{ $t('rc.vatIncl', { r: s.vatRate }) }}</span><span class="num">฿{{ thb(s.vat) }}</span></div>
        </div>
      </section>

      <aside class="cd-sum">
        <div class="cd-badge" :class="method" data-testid="cd-method">
          <v-icon :icon="methodIcon[method]" size="22" />{{ $t(`cd.m.${method}`) }}
        </div>

        <h1 class="cd-total-label">{{ $t('cd.toPay') }}</h1>
        <div class="cd-total num" data-testid="cd-total">{{ totalText }}</div>
        <div v-if="payText" class="cd-paycur num" data-testid="cd-paycur">{{ $t('cd.payIn') }} {{ payText }}</div>
        <div v-if="fx.length" class="cd-fx" data-testid="cd-fx">
          <span v-for="x in fx" :key="x.c" class="num">≈ {{ cur(x.v, x.c) }}</span>
        </div>

        <!-- โอน: บัญชีจริงที่ตั้งไว้ + รูป QR ที่อัปโหลดไว้ (ถ้ามี) -->
        <section v-if="isTransfer" class="cd-transfer" data-testid="cd-transfer">
          <div v-if="qr" class="cd-acct">
            <img v-if="qr.image && phase === 'waiting'" :src="qr.image" class="cd-qr" :alt="$t('cd.qrAlt', { bank: qr.bank || qr.name })" data-testid="cd-qr" />
            <div class="cd-acct-info">
              <div v-if="qr.bank" class="cd-bank">{{ qr.bank }}</div>
              <div class="cd-acct-name">{{ qr.name }}</div>
              <div v-if="qr.no" class="cd-acct-no num">{{ qr.no }}</div>
            </div>
          </div>
          <ol v-if="phase === 'waiting'" class="cd-steps">
            <li v-if="qr?.image">{{ $t('cd.scan1') }}</li>
            <li v-else-if="qr?.no">{{ $t('cd.scan1NoQr') }}</li>
            <li>{{ $t('cd.scan2') }} <b class="num">{{ transferAmount }}</b></li>
            <li>{{ $t('cd.scan3') }}</li>
          </ol>
          <div v-if="phase === 'waiting' && qr?.image" class="cd-note">{{ $t('cd.qrNoAmount') }}</div>
        </section>

        <!-- แบ่งจ่าย: ช่องทางที่พนักงานตั้งไว้ -->
        <section v-else-if="method === 'split' && s.split?.length" class="cd-split">
          <div v-for="(l, k) in s.split" :key="k" class="kv"><span><v-icon :icon="methodIcon[l.m]" size="18" /> {{ $t(`cd.m.${l.m}`) }}</span><span class="num">{{ l.text }}</span></div>
        </section>

        <!-- เงินสด: รับมา / เงินทอน (เมื่อพนักงานใส่ยอด) -->
        <template v-if="!isTransfer && s.received">
          <div class="kv cd-rcv" data-testid="cd-received"><span>{{ $t('rc.received') }}</span><span class="num">{{ s.receivedText }}</span></div>
          <div v-if="s.remaining" class="cd-remain" data-testid="cd-remaining">{{ $t('pay.remaining') }} <span class="num">{{ s.remaining }}</span></div>
          <div v-if="s.change" class="cd-change" data-testid="cd-change">
            <div>{{ $t('rc.change') }}</div>
            <div class="num">{{ s.change }}</div>
          </div>
        </template>

        <div class="cd-state" :class="phase" data-testid="cd-state">
          <v-icon :icon="phase === 'verifying' ? 'mdi-shield-search' : isTransfer ? 'mdi-account-check-outline' : 'mdi-hand-coin-outline'" size="22" />
          <span>{{ phase === 'verifying' ? $t('cd.verifyingText') : isTransfer ? $t('cd.waitCashier') : $t('cd.cashWait') }}</span>
        </div>
      </aside>
    </main>
  </div>
</template>

<style scoped>
/* ลูกค้าดูจากระยะ 1–2 เมตร: ตัวใหญ่กว่าหน้าจอพนักงาน · สีตามสถานะ: รอ = info, ตรวจ = warning, สำเร็จ = success (token ทั้ง 2 ธีม) */
.cd { height: 100vh; display: flex; flex-direction: column; background: var(--c-bg); color: var(--c-text); overflow: hidden; }
.cd-head { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-6); border-bottom: 1px solid var(--c-border); background: var(--c-surface); min-height: 68px; }
.cd-logo { width: 44px; height: 44px; object-fit: contain; }
.cd-shop { font-size: var(--fs-lg); font-weight: 700; }
.cd-pill { display: inline-flex; align-items: center; gap: var(--sp-2); padding: 6px 16px; border-radius: 999px; font-weight: 700; font-size: var(--fs-md); background: var(--c-info-soft); color: var(--c-info); }
.cd-pill.verifying { background: var(--c-warning-soft); color: var(--c-warning); }
.cd-pill.success { background: var(--c-success-soft); color: var(--c-success); }

/* ----- idle ----- */
.cd-idle { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--sp-3); text-align: center; padding: var(--sp-6); }
.cd-logo-big { width: min(40vh, 340px); height: min(40vh, 340px); object-fit: contain; }
.cd-welcome { font-size: clamp(36px, 4.4vw, 64px); font-weight: 700; line-height: 1.4; margin: 0; }
.cd-shop-big { font-size: var(--fs-xl); color: var(--c-muted); }
.cd-offline { display: inline-flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-4); color: var(--c-muted); font-size: var(--fs-md); }

/* ----- success ----- */
.cd-done { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--sp-3); text-align: center; padding: var(--sp-6); overflow-y: auto; }
.cd-check { width: 128px; height: 128px; border-radius: 50%; display: grid; place-items: center; background: var(--c-success-soft); color: var(--c-success); }
.cd-done-title { font-size: clamp(32px, 3.6vw, 52px); font-weight: 700; margin: 0; line-height: 1.4; color: var(--c-success); }
.cd-done-amt { font-size: clamp(48px, 6vw, 88px); font-weight: 800; line-height: 1.1; overflow-wrap: anywhere; }
.cd-done-rcv { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--sp-2); }
.cd-rcv-chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; border-radius: 999px; background: var(--c-surface-2); font-size: var(--fs-md); }
.cd-thanks { font-size: var(--fs-xl); font-weight: 600; margin-top: var(--sp-2); }
.cd-billno { color: var(--c-muted); font-size: var(--fs-md); }

/* ----- cart + payment ----- */
.cd-body { flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) minmax(360px, 40%); min-height: 0; }
.cd-body.wide { grid-template-columns: minmax(0, 1fr) minmax(420px, 46%); }
.cd-list-wrap { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
.cd-list-head { display: flex; justify-content: space-between; align-items: baseline; padding: var(--sp-4) var(--sp-6) var(--sp-2); color: var(--c-muted); font-size: var(--fs-md); }
.cd-count { font-weight: 700; color: var(--c-text); }
.cd-list { flex: 1; overflow-y: auto; padding: 0 var(--sp-6) var(--sp-4); min-height: 0; }
.cd-line { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--sp-4); padding: var(--sp-3) var(--sp-3); margin: 0 calc(var(--sp-3) * -1); border-bottom: 1px solid var(--c-border); border-radius: var(--r-sm); font-size: var(--fs-lg); line-height: 1.5; transition: background-color .4s; }
/* รายการล่าสุด: พื้นเงินโลหะอ่อน + ขีดซ้าย ไม่ใช้แดง */
.cd-line.last { background: var(--c-steel-soft); box-shadow: inset 4px 0 0 var(--c-steel); }
.cd-name { min-width: 0; overflow-wrap: anywhere; }
.cd-name-t { font-weight: 600; }
.cd-sub { color: var(--c-muted); font-size: var(--fs-md); }
.cd-amt { white-space: nowrap; font-weight: 700; }
.cd-list-foot { padding: var(--sp-3) var(--sp-6); border-top: 1px solid var(--c-border); color: var(--c-muted); display: flex; flex-direction: column; gap: 2px; }

.cd-sum { background: var(--c-surface); border-left: 1px solid var(--c-border); padding: var(--sp-5) var(--sp-6); display: flex; flex-direction: column; gap: var(--sp-2); overflow-y: auto; min-width: 0; }
.cd-badge { align-self: flex-start; display: inline-flex; align-items: center; gap: var(--sp-2); padding: 6px 16px; border-radius: var(--r-sm); font-weight: 800; font-size: var(--fs-md); letter-spacing: 0; background: var(--c-success-soft); color: var(--c-success); }
.cd-badge.transfer { background: var(--c-info-soft); color: var(--c-info); }
.cd-badge.split { background: var(--c-surface-2); color: var(--c-text); }
.cd-total-label { margin: var(--sp-2) 0 0; color: var(--c-muted); font-size: var(--fs-md); font-weight: 500; line-height: 1.5; }
.cd-total { font-size: clamp(48px, 5.6vw, 96px); font-weight: 800; line-height: 1.1; overflow-wrap: anywhere; }
.cd-paycur { font-size: clamp(24px, 2.4vw, 40px); font-weight: 700; overflow-wrap: anywhere; }
.cd-fx { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-4); font-size: var(--fs-lg); color: var(--c-muted); }
.kv { display: flex; justify-content: space-between; gap: var(--sp-3); font-size: var(--fs-md); }
.cd-rcv { margin-top: var(--sp-3); font-size: var(--fs-lg); }
.cd-remain { padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); background: var(--c-warning-soft); color: var(--c-warning); font-size: var(--fs-lg); font-weight: 700; display: flex; justify-content: space-between; gap: var(--sp-3); }
.cd-change { margin-top: var(--sp-2); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); background: var(--c-success-soft); color: var(--c-success); text-align: center; font-size: var(--fs-md); font-weight: 600; }
.cd-change .num { font-size: clamp(30px, 3vw, 52px); font-weight: 800; line-height: 1.2; overflow-wrap: anywhere; }
.cd-change.big { min-width: min(480px, 90%); }
.cd-split { display: flex; flex-direction: column; gap: var(--sp-1); margin-top: var(--sp-2); padding: var(--sp-3); border-radius: var(--r-sm); background: var(--c-surface-2); }

.cd-transfer { margin-top: var(--sp-2); display: flex; flex-direction: column; gap: var(--sp-2); }
.cd-acct { display: flex; gap: var(--sp-4); align-items: center; padding: var(--sp-3); border-radius: var(--r-md); border: 1px solid var(--c-border); background: var(--c-bg); }
/* QR ต้องอยู่บนพื้นขาวเสมอ (ทั้ง 2 ธีม) ให้แอปสแกนได้ */
.cd-qr { width: clamp(160px, 19vw, 300px); height: clamp(160px, 19vw, 300px); object-fit: contain; background: #fff; border-radius: var(--r-sm); padding: 8px; flex: none; }
.cd-acct-info { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.cd-bank { font-weight: 800; font-size: var(--fs-lg); }
.cd-acct-name { font-size: var(--fs-md); overflow-wrap: anywhere; }
.cd-acct-no { font-size: clamp(22px, 2vw, 32px); font-weight: 700; overflow-wrap: anywhere; }
.cd-steps { margin: 0; padding-left: 1.4em; font-size: var(--fs-md); line-height: 1.7; }
.cd-note { font-size: var(--fs-sm); color: var(--c-muted); }

.cd-state { margin-top: auto; display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); font-weight: 700; font-size: var(--fs-md); background: var(--c-info-soft); color: var(--c-info); }
.cd-state.verifying { background: var(--c-warning-soft); color: var(--c-warning); }
.num { font-variant-numeric: tabular-nums; }

/* จอเตี้ย (1280×800 / 1366×768): ลดขนาด QR และช่องว่าง */
@media (max-height: 820px) {
  .cd-head { min-height: 56px; padding: var(--sp-2) var(--sp-6); }
  .cd-sum { padding: var(--sp-4) var(--sp-5); }
  .cd-qr { width: clamp(150px, 17vw, 210px); height: clamp(150px, 17vw, 210px); }
  .cd-total { font-size: clamp(44px, 5vw, 72px); }
  .cd-check { width: 104px; height: 104px; }
}
@media (max-width: 900px) {
  .cd-body, .cd-body.wide { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) auto; }
  .cd-sum { border-left: 0; border-top: 1px solid var(--c-border); }
}
</style>
