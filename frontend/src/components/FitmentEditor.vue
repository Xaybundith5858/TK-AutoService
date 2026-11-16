<script setup>
// รายการรถที่สินค้าใส่ได้ (แก้ในฟอร์มสินค้า) · ยี่ห้อบังคับ · รุ่นว่าง = ทุกรุ่น · ปีว่าง = ไม่จำกัด
import { computed } from 'vue';
import { useFitmentOptions } from '../utils/fitment';

const props = defineProps({ modelValue: { type: Array, default: () => [] }, tried: Boolean });
const emit = defineEmits(['update:modelValue']);
const opts = useFitmentOptions();

const list = computed(() => props.modelValue);
const blank = () => ({ make: '', model: '', chassis: '', year_from: null, year_to: null, engine: '', drive: '', position: '' });
const add = () => emit('update:modelValue', [...list.value, blank()]);
const remove = (k) => emit('update:modelValue', list.value.filter((_, i) => i !== k));
const yearBad = (f) => f.year_from && f.year_to && Number(f.year_from) > Number(f.year_to);
const yearRule = (v) => !v || (/^\d{4}$/.test(String(v)) && Number(v) >= 1950 && Number(v) <= 2100);
</script>

<template>
  <div>
    <div v-if="!list.length" class="empty">
      <v-icon icon="mdi-car-outline" size="20" />
      <span>{{ $t('prod.fitHint') }}</span>
    </div>
    <div v-for="(f, k) in list" :key="k" class="fit">
      <v-row dense>
        <v-col cols="12" sm="3">
          <v-combobox v-model="f.make" :items="opts.makes" :label="$t('fit.make') + ' *'" :return-object="false" hide-no-data
            :error-messages="tried && !String(f.make || '').trim() ? [' '] : []" />
        </v-col>
        <v-col cols="12" sm="3">
          <v-combobox v-model="f.model" :items="opts.models[f.make] || []" :label="$t('fit.model')" :placeholder="$t('fit.modelAll')" persistent-placeholder :return-object="false" hide-no-data />
        </v-col>
        <v-col cols="6" sm="3">
          <v-text-field v-model="f.year_from" :label="$t('fit.yearFrom')" :placeholder="$t('fit.yearOpen')" persistent-placeholder inputmode="numeric" maxlength="4" :rules="[yearRule]" />
        </v-col>
        <v-col cols="6" sm="3">
          <v-text-field v-model="f.year_to" :label="$t('fit.yearTo')" :placeholder="$t('fit.yearOpen')" persistent-placeholder inputmode="numeric" maxlength="4" :rules="[yearRule]"
            :error-messages="yearBad(f) ? [$t('fit.invalidYear')] : []" />
        </v-col>
        <v-col cols="12" sm="3"><v-combobox v-model="f.chassis" :items="opts.chassis" :label="$t('fit.chassis')" :return-object="false" hide-no-data /></v-col>
        <v-col cols="12" sm="3"><v-combobox v-model="f.engine" :items="opts.engines" :label="$t('fit.engine')" :return-object="false" hide-no-data /></v-col>
        <v-col cols="6" sm="3"><v-combobox v-model="f.drive" :items="['4x2', '4x4', 'AWD']" :label="$t('fit.drive')" :return-object="false" hide-no-data /></v-col>
        <v-col cols="6" sm="3" class="d-flex ga-1 align-start">
          <v-combobox v-model="f.position" :items="opts.positions" :label="$t('fit.position')" :return-object="false" hide-no-data />
          <v-btn icon="mdi-delete-outline" variant="text" class="mt-1" :aria-label="$t('c.remove')" @click="remove(k)" />
        </v-col>
      </v-row>
    </div>
    <v-btn variant="tonal" prepend-icon="mdi-car-cog" class="mt-2" @click="add">{{ $t('fit.add') }}</v-btn>
  </div>
</template>

<style scoped>
.fit { border: 1px solid var(--c-border); border-radius: var(--r-sm); padding: var(--sp-3) var(--sp-3) 0; margin-bottom: var(--sp-2); }
.empty { display: flex; align-items: center; gap: var(--sp-2); color: var(--c-muted); font-size: var(--fs-sm); padding: var(--sp-2) 0; }
</style>
