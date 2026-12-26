<script setup>
// ความด่วน 4 ระดับ (C85) · "ห้ามขับ" ขึ้นคำเตือนและต้องบอกเหตุผล (C86)
// v-model = { severity, picks: [id เหตุผล], text } · เหตุผลรวมใช้ reasonOf()
import PickTiles from './PickTiles.vue';
import { URGENCY } from '../utils/repair';

const v = defineModel({ type: Object, required: true });
defineProps({ reasons: { type: Array, default: () => [] } });
</script>

<template>
  <div class="up" role="group" :aria-label="$t('tw.severity')">
    <button v-for="u in URGENCY" :key="u.key" type="button" class="u" :class="[`tone-${u.tone}`, { on: v.severity === u.key }]" :aria-pressed="v.severity === u.key" :data-testid="`urg-${u.key}`" @click="v.severity = u.key">
      <v-icon :icon="v.severity === u.key ? 'mdi-check-circle' : u.icon" size="22" /><span><b>{{ $t(`urg.${u.key}`) }}</b><small>{{ $t(`urg.hint.${u.key}`) }}</small></span>
    </button>
  </div>
  <div v-if="v.severity === 'critical'" class="warn" role="alert" data-testid="urg-warning">
    <div class="w-t"><v-icon icon="mdi-car-off" size="24" /> {{ $t('urg.warnT') }}</div>
    <div class="w-l">{{ $t('urg.whyUnsafe') }} *</div>
    <PickTiles v-model="v.picks" :items="reasons" :label="$t('urg.whyUnsafe')" :max="6" />
    <v-text-field v-model="v.text" :label="$t('urg.otherReason')" maxlength="150" hide-details class="mt-2" data-testid="urg-reason" />
  </div>
</template>

<style scoped>
.up { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }
.u { min-height: 72px; padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); border: 2px solid transparent; display: flex; align-items: center; gap: var(--sp-2); text-align: left; }
.u span { min-width: 0; overflow-wrap: anywhere; line-height: 1.4; }
.u small { display: block; font-size: 12px; color: var(--c-text); }
.u.on { border-color: currentColor; }
.u:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.warn { margin-top: var(--sp-3); padding: var(--sp-3); border: 2px solid var(--c-error); border-radius: var(--r-sm); }
.w-t { color: var(--c-error); font-weight: 700; display: flex; align-items: center; gap: var(--sp-2); }
.w-l { font-weight: 700; margin: var(--sp-2) 0; }
</style>
