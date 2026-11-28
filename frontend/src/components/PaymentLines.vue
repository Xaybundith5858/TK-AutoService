<script setup>
// รับชำระหลายช่องทาง/หลายสกุลในครั้งเดียว (กฎ E2) — ยอดบาทที่แสดงคิดด้วยสูตรเดียวกับ server แต่ค่าจริงคิดที่ server ด้วยเรตร้าน ณ ตอนรับ
import { computed } from 'vue';
import D from '../utils/decimal';
import MoneyInput from './MoneyInput.vue';
import AccountSelect from './AccountSelect.vue';
import { useApp } from '../stores/app';
import { thb, cur, rateLabel } from '../utils/format';
import { changePlan, payCurrency } from '../utils/changePlan';

const props = defineProps({
  modelValue: { type: Array, required: true }, // [{ method, currency, amount }]
  due: { type: Number, default: 0 }, // สตางค์
  // server ทอนเฉพาะส่วนที่เกินยอดค้างของบิล — มัดจำส่ง due = มัดจำที่แนะนำ, changeAbove = ยอดค้างทั้งบิล (เกินมัดจำแต่ไม่เกินยอดค้าง = มัดจำเพิ่ม ไม่ทอน)
  changeAbove: { type: Number, default: null },
});
const emit = defineEmits(['update:modelValue']);
const app = useApp();

const methods = computed(() => (app.meta?.methods || []).map((m) => ({ value: m, title: `method.${m}` })));
const currencies = computed(() => app.payable);
const rate = (c) => (c === 'THB' ? '1' : app.rates[c]);

const lineThb = (l) => (l.amount ? D.toBase(l.amount, l.currency, rate(l.currency)) || 0 : 0);
const received = computed(() => props.modelValue.reduce((a, l) => a + lineThb(l), 0));
const diff = computed(() => received.value - props.due);
// ทอนได้จากเงินสดเท่านั้น และปัดตามหน่วยเงินทอน (สูตรเดียวกับหน้าขาย/server) — ทอนเป็นสกุลของบรรทัดเงินสดแรก
const cashIn = computed(() => props.modelValue.filter((l) => l.method === 'cash').reduce((a, l) => a + lineThb(l), 0));
const changeCur = computed(() => payCurrency(props.modelValue)); // หน้าที่เรียกต้องส่ง change_currency = payCurrency(lines) ให้ server ตรงกัน (กฎ D40)
const over = computed(() => received.value - (props.changeAbove ?? props.due));
const plan = computed(() => (over.value > 0 ? changePlan(app, over.value, changeCur.value) : null));
const dueIn = (c) => D.dueIn(Math.max(-diff.value, 0), c, rate(c), app.stepOf(c));

// กฎ D39: บรรทัดโอน/QR ต้องติ๊ก "เงินเข้าแล้ว" — แก้วิธีจ่าย/สกุล/ยอด ต้องติ๊กใหม่ (server ตรวจซ้ำ)
const update = (i, patch) => emit('update:modelValue', props.modelValue.map((l, k) => (k === i ? { ...l, ...('received' in patch ? {} : { received: false }), ...patch } : l)));
const unconfirmed = computed(() => props.modelValue.filter((l) => l.method !== 'cash' && l.amount && !l.received).length);
const setCurrency = (i, c) => update(i, { currency: c, amount: null });
const add = () => emit('update:modelValue', [...props.modelValue, { method: 'cash', currency: 'THB', amount: diff.value < 0 ? D.fromCents(-diff.value) : null }]);
const remove = (i) => emit('update:modelValue', props.modelValue.filter((_, k) => k !== i));
defineExpose({ received, unconfirmed });
</script>

<template>
  <div>
    <div v-for="(l, i) in modelValue" :key="i" class="line">
      <v-select
        :model-value="l.method" :items="methods" :item-title="(m) => $t(m.title)" item-value="value" :label="$t('pay.method')"
        class="method" @update:model-value="update(i, { method: $event })"
      />
      <v-select :model-value="l.currency" :items="currencies" :label="$t('c.currency')" class="cur" @update:model-value="setCurrency(i, $event)" />
      <MoneyInput :model-value="l.amount" :decimals="l.currency === 'LAK' ? 0 : 2" :label="$t('c.amount')" class="amt" @update:model-value="update(i, { amount: $event })" />
      <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="remove(i)" />
      <AccountSelect :model-value="l.account_id ?? null" :method="l.method" :currency="l.currency" class="acct" @update:model-value="update(i, { account_id: $event, received: l.received })" />
      <v-checkbox
        v-if="l.method !== 'cash'" :model-value="!!l.received" :label="$t('pos.markReceived')" color="success" class="recv"
        :disabled="!l.amount" @update:model-value="update(i, { received: !!$event })"
      />
      <div v-if="l.currency !== 'THB' && l.amount" class="conv muted">= ฿{{ thb(lineThb(l)) }} · {{ rateLabel(l.currency, rate(l.currency)) }}</div>
    </div>
    <v-btn variant="text" color="primary" size="small" prepend-icon="mdi-plus" @click="add">{{ $t('pay.addLine') }}</v-btn>

    <div v-if="unconfirmed" class="warn mb-1">{{ $t('pos.confirmTransfer') }}</div>
    <div class="sum">
      <div><span class="muted">{{ $t('pay.due') }}</span><span class="num">฿{{ thb(due) }}</span></div>
      <div><span class="muted">{{ $t('pay.received') }}</span><span class="num">฿{{ thb(received) }}</span></div>
      <template v-if="plan">
        <div v-if="plan.change > cashIn" class="warn">{{ $t('pos.transferOver') }}</div>
        <template v-else>
          <div v-if="plan.change > 0" class="change"><span>{{ $t('pay.change') }}</span><span class="num">{{ plan.text }}</span></div>
          <div v-if="plan.rounding > 0" class="muted small">{{ $t('pos.roundingNote', { a: `฿${thb(plan.rounding)}` }) }}</div>
        </template>
      </template>
      <div v-else-if="diff > 0" class="muted small">{{ $t('pay.depositOver') }}</div>
      <template v-else-if="diff < 0">
        <div class="remain"><span>{{ $t('pay.remaining') }}</span><span class="num">฿{{ thb(-diff) }}</span></div>
        <div class="muted small eq">
          <span v-for="c in currencies.filter((x) => x !== 'THB')" :key="c">= {{ cur(dueIn(c), c) }}</span>
        </div>
      </template>
      <div v-else-if="due > 0" class="exact"><span><v-icon icon="mdi-check-circle" size="16" /> {{ $t('pay.exact') }}</span></div>
    </div>
  </div>
</template>

<style scoped>
.line { display: grid; grid-template-columns: 1.2fr 0.8fr 1.4fr 36px; gap: var(--sp-2); margin-bottom: var(--sp-2); align-items: start; }
.acct { grid-column: 1 / -1; }
.recv { grid-column: 1 / -1; margin-top: -8px; }
.conv { grid-column: 1 / -1; font-size: var(--fs-xs); text-align: right; padding-right: 44px; margin-top: -4px; }
.sum { margin-top: var(--sp-3); border-top: 1px solid var(--c-border); padding-top: var(--sp-3); display: grid; gap: var(--sp-1); }
.sum > div { display: flex; justify-content: space-between; }
.eq { justify-content: flex-end !important; gap: var(--sp-3); }
.change, .exact { font-weight: 600; color: var(--c-success); }
.exact span { display: inline-flex; align-items: center; gap: var(--sp-1); }
.remain { font-weight: 600; color: var(--c-warning); }
.warn { color: var(--c-warning); font-size: var(--fs-xs); }
.small { font-size: var(--fs-xs); }
@media (max-width: 600px) { .line { grid-template-columns: 1fr 1fr 36px; } .amt { grid-column: 1 / 3; grid-row: 2; } }
</style>
