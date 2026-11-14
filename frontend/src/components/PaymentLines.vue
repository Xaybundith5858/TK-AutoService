<script setup>
// รับชำระหลายช่องทาง/หลายสกุลในครั้งเดียว — ยอด LAK ที่แสดงเป็นค่าประมาณ ระบบคำนวณจริงที่ server ด้วยเรตร้าน
import { computed } from 'vue';
import Decimal from '../utils/decimal';
import MoneyInput from './MoneyInput.vue';
import { useApp } from '../stores/app';
import { lak } from '../utils/format';

const props = defineProps({
  modelValue: { type: Array, required: true }, // [{ method, currency, amount }]
  due: { type: Number, default: 0 },
});
const emit = defineEmits(['update:modelValue']);
const app = useApp();

const methods = computed(() => (app.meta?.methods || []).map((m) => ({ value: m, title: `method.${m}` })));
const currencies = computed(() => (app.meta?.currencies || ['LAK']).filter((c) => c === 'LAK' || app.rates[c]));

const lineLak = (l) => (l.amount ? Decimal.toLak(l.amount, l.currency === 'LAK' ? 1 : app.rates[l.currency] || 0) : 0);
const received = computed(() => props.modelValue.reduce((a, l) => a + lineLak(l), 0));
const diff = computed(() => received.value - props.due);

const update = (i, patch) => emit('update:modelValue', props.modelValue.map((l, k) => (k === i ? { ...l, ...patch } : l)));
const add = () => emit('update:modelValue', [...props.modelValue, { method: 'cash', currency: 'LAK', amount: diff.value < 0 ? -diff.value : null }]);
const remove = (i) => emit('update:modelValue', props.modelValue.filter((_, k) => k !== i));
defineExpose({ received });
</script>

<template>
  <div>
    <div v-for="(l, i) in modelValue" :key="i" class="line">
      <v-select
        :model-value="l.method" :items="methods" :item-title="(m) => $t(m.title)" item-value="value" :label="$t('pay.method')"
        class="method" @update:model-value="update(i, { method: $event })"
      />
      <v-select :model-value="l.currency" :items="currencies" :label="$t('c.currency')" class="cur" @update:model-value="update(i, { currency: $event, amount: null })" />
      <MoneyInput :model-value="l.amount" :decimals="l.currency === 'LAK' ? 0 : 2" :label="$t('c.amount')" class="amt" @update:model-value="update(i, { amount: $event })" />
      <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.remove')" @click="remove(i)" />
      <div v-if="l.currency !== 'LAK' && l.amount" class="conv muted">≈ {{ lak(lineLak(l)) }} LAK ({{ $t('pay.rate') }} {{ lak(app.rates[l.currency]) }})</div>
    </div>
    <v-btn variant="text" color="primary" size="small" prepend-icon="mdi-plus" @click="add">{{ $t('pay.addLine') }}</v-btn>

    <div class="sum">
      <div><span class="muted">{{ $t('pay.due') }}</span><span class="num">{{ lak(due) }}</span></div>
      <div><span class="muted">{{ $t('pay.received') }}</span><span class="num">{{ lak(received) }}</span></div>
      <div v-if="diff > 0" class="change"><span>{{ $t('pay.change') }}</span><span class="num">{{ lak(diff) }}</span></div>
      <div v-else-if="diff < 0"><span class="muted">{{ $t('pay.remaining') }}</span><span class="num">{{ lak(-diff) }}</span></div>
    </div>
  </div>
</template>

<style scoped>
.line { display: grid; grid-template-columns: 1.2fr 0.8fr 1.4fr 36px; gap: var(--sp-2); margin-bottom: var(--sp-2); align-items: start; }
.conv { grid-column: 1 / -1; font-size: var(--fs-xs); text-align: right; padding-right: 44px; margin-top: -4px; }
.sum { margin-top: var(--sp-3); border-top: 1px solid var(--c-border); padding-top: var(--sp-3); display: grid; gap: var(--sp-1); }
.sum > div { display: flex; justify-content: space-between; }
.change { font-weight: 600; color: var(--c-success); }
@media (max-width: 600px) { .line { grid-template-columns: 1fr 1fr 36px; } .amt { grid-column: 1 / 3; grid-row: 2; } }
</style>
