<script setup>
// ปุ่มค้นสินค้าตามรถ (ยี่ห้อ + รุ่น + ปี) และ/หรือ ตำแหน่งติดตั้ง ใช้ในหน้าขายและหน้าสินค้า · quick = รถของลูกค้าที่เลือก (กดแล้วค้นทันที)
import { ref, watch } from 'vue';
import { useFitmentOptions, vehicleText } from '../utils/fitment';

const props = defineProps({ modelValue: { type: Object, default: null }, quick: { type: Array, default: () => [] }, block: Boolean });
const emit = defineEmits(['update:modelValue']);
const opts = useFitmentOptions();
const open = ref(false);
// ช่องว่างต้องเป็น null ไม่ใช่ '' — combobox นับ '' เป็นค่า ทำให้ป้ายชื่อลอยขึ้นและมีปุ่มล้างทั้งที่ยังไม่ได้เลือก
const blank = (x) => (x === '' || x == null ? null : x);
const draft = ref({ make: null, model: null, year: '', position: null });
watch(open, (v) => {
  if (!v) return;
  const m = props.modelValue || {};
  draft.value = { make: blank(m.make), model: blank(m.model), year: m.year || '', position: blank(m.position) };
});

const yearOk = (y) => !y || (/^\d{4}$/.test(String(y)) && Number(y) >= 1950 && Number(y) <= 2100);
const canApply = (v) => (String(v.make || '').trim() || String(v.position || '').trim()) && yearOk(v.year);
function apply(v = draft.value) {
  if (!canApply(v)) return;
  emit('update:modelValue', {
    make: String(v.make || '').trim(), model: String(v.model || '').trim(), year: v.year ? String(v.year) : '', position: String(v.position || '').trim(),
  });
  open.value = false;
}
const clear = () => { emit('update:modelValue', null); open.value = false; };
</script>

<template>
  <v-menu v-model="open" :close-on-content-click="false" location="bottom end" max-width="420">
    <template #activator="{ props: act }">
      <v-btn v-bind="act" :variant="modelValue ? 'tonal' : 'outlined'" :color="modelValue ? 'primary' : undefined" prepend-icon="mdi-car-search-outline" :block="block" class="vf-btn">
        <span class="vf-label">{{ modelValue ? vehicleText(modelValue) : $t('fit.search') }}</span>
        <template v-if="modelValue" #append>
          <v-icon icon="mdi-close" size="16" :aria-label="$t('c.clear')" @click.stop="clear" />
        </template>
      </v-btn>
    </template>
    <v-card class="pa-4 vf-card">
      <div class="font-weight-bold mb-3">{{ $t('fit.search') }}</div>
      <div v-if="quick.length" class="mb-3">
        <div class="small muted mb-1">{{ $t('fit.custCars') }}</div>
        <div class="d-flex flex-wrap ga-2">
          <v-chip v-for="(q, k) in quick" :key="k" variant="outlined" prepend-icon="mdi-car" @click="apply(q)">{{ vehicleText(q) }}<span v-if="q.plate" class="muted ml-1">· {{ q.plate }}</span></v-chip>
        </div>
      </div>
      <div class="vf-fields">
      <v-combobox v-model="draft.make" :items="opts.fitted_makes.length ? opts.fitted_makes : opts.makes" :label="$t('fit.make')" :return-object="false" hide-no-data autofocus @update:model-value="draft.model = null" />
      <v-combobox v-model="draft.model" :items="opts.models[draft.make] || []" :label="$t('fit.model')" :placeholder="$t('fit.modelAll')" persistent-placeholder :return-object="false" hide-no-data />
      <v-text-field v-model="draft.year" :label="$t('fit.year')" inputmode="numeric" maxlength="4" :error-messages="yearOk(draft.year) ? [] : [' ']" @keydown.enter="apply()" />
      <v-combobox v-model="draft.position" :items="opts.positions" :label="$t('fit.position')" :return-object="false" hide-no-data clearable />
      </div>
      <div class="small muted mt-2">{{ $t('fit.posHint') }}</div>
      <div class="d-flex ga-2 justify-end mt-3">
        <v-btn v-if="modelValue" variant="text" @click="clear">{{ $t('c.clear') }}</v-btn>
        <v-btn variant="flat" color="primary" :disabled="!canApply(draft)" @click="apply()">{{ $t('fit.apply') }}</v-btn>
      </div>
    </v-card>
  </v-menu>
</template>

<style scoped>
.vf-btn { height: 40px; text-transform: none; }
.vf-label { max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
.small { font-size: var(--fs-xs); }
/* ช่องต่อกันต้องมีระยะ ไม่งั้นป้ายชื่อช่องล่างทับขอบช่องบน (ไม่ได้อยู่ใน v-card-text จึงไม่โดนกฎระยะกลาง) */
.vf-card { width: 360px; max-width: calc(100vw - 32px); }
.vf-fields { display: flex; flex-direction: column; gap: var(--sp-3); }
</style>
