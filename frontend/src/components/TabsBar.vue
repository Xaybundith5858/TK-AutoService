<script setup>
// แถบแท็บของหน้า (UX A5): จอกว้าง = v-tabs ปกติ · โทรศัพท์ (<600) ที่แท็บมากกว่า `fit` = ปุ่มบอกหน้าที่อยู่ + เมนูเลือก
// (เดิมแท็บเลื่อนด้วยลูกศร เห็นทีละ 2 แท็บ ที่เหลือซ่อน — ผิดกฎ "ฟีเจอร์ต้องมองเห็น")
import { computed, ref } from 'vue';
import { useDisplay } from 'vuetify';

const props = defineProps({
  modelValue: { type: [String, Number], default: null },
  items: { type: Array, required: true }, // [{ value, label, icon?, group? }] — group = หัวข้อในเมนูมือถือ
  label: { type: String, default: '' }, // ชื่อกลุ่ม สำหรับ screen reader
  fit: { type: Number, default: 3 },
});
const emit = defineEmits(['update:modelValue']);
const { xs } = useDisplay();
const open = ref(false);
const idx = computed(() => props.items.findIndex((i) => i.value === props.modelValue));
const cur = computed(() => props.items[idx.value] || props.items[0]);
const set = (v) => { emit('update:modelValue', v); open.value = false; };
</script>

<template>
  <v-menu v-if="xs && items.length > fit" v-model="open" location="bottom start">
    <template #activator="{ props: mp }">
      <button v-bind="mp" type="button" class="tb-pick card mb-4">
        <span class="vh">{{ label }}:</span>
        <v-icon v-if="cur?.icon" :icon="cur.icon" size="20" />
        <span class="font-weight-bold tb-cur">{{ cur?.label }}</span>
        <span class="small muted ml-auto" aria-hidden="true">{{ idx + 1 }} / {{ items.length }}</span>
        <v-icon icon="mdi-chevron-down" />
      </button>
    </template>
    <v-list density="comfortable" min-width="260" :aria-label="label">
      <template v-for="(i, k) in items" :key="i.value">
        <v-list-subheader v-if="i.group && i.group !== items[k - 1]?.group" class="tb-group">{{ i.group }}</v-list-subheader>
        <v-list-item :active="i.value === modelValue" :prepend-icon="i.icon" :title="i.label" @click="set(i.value)" />
      </template>
    </v-list>
  </v-menu>
  <v-tabs v-else :model-value="modelValue" class="mb-4" show-arrows @update:model-value="set">
    <v-tab v-for="i in items" :key="i.value" :value="i.value" :prepend-icon="i.icon">{{ i.label }}</v-tab>
  </v-tabs>
</template>

<style scoped>
.tb-pick { display: flex; align-items: center; gap: var(--sp-3); width: 100%; min-height: 52px; padding: var(--sp-2) var(--sp-4); text-align: left; color: var(--c-text); }
.tb-cur { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tb-group { font-weight: 700; min-height: 36px; }
.tb-pick:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
</style>
