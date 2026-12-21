<script setup>
// ช่องวันที่รูปแบบ dd/mm/yyyy ทุกภาษา (ช่อง type=date ของเบราว์เซอร์แสดงตามภาษาเครื่อง เช่น mm/dd/yyyy)
// ค่าใน v-model เป็น 'YYYY-MM-DD' เหมือนเดิม · prop time → 'YYYY-MM-DDTHH:mm' (แทน datetime-local)
import { computed, ref, watch } from 'vue';

const props = defineProps({
  modelValue: { type: String, default: '' },
  label: { type: String, default: '' },
  time: { type: Boolean, default: false },
  clearable: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'change']);
defineOptions({ inheritAttrs: false });

const datePart = computed(() => (props.modelValue || '').slice(0, 10));
const timePart = computed(() => (props.modelValue || '').slice(11, 16));
const show = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const text = ref(show(datePart.value));
const timeText = ref(timePart.value);
const menu = ref(false);
const bad = ref(false);
watch(() => props.modelValue, () => { text.value = show(datePart.value); timeText.value = timePart.value; bad.value = false; });

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function parse(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 ? isoOf(d) : null;
}
function put(dateIso, t = timeText.value) {
  const v = !dateIso ? '' : props.time ? `${dateIso}T${/^\d{2}:\d{2}$/.test(t || '') ? t : '09:00'}` : dateIso;
  if (v === props.modelValue) return;
  emit('update:modelValue', v);
  emit('change', v);
}
function commitText() {
  if (!text.value) { bad.value = false; put(''); return; }
  const iso = parse(text.value);
  bad.value = !iso;
  if (iso) put(iso);
}
function commitTime() {
  const m = String(timeText.value || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) { timeText.value = timePart.value; return; }
  timeText.value = `${pad(m[1])}:${m[2]}`;
  if (datePart.value) put(datePart.value, timeText.value);
}
const pickerValue = computed(() => {
  if (!datePart.value) return null;
  const [y, m, d] = datePart.value.split('-').map(Number);
  return new Date(y, m - 1, d);
});
function pick(d) {
  if (!d) return;
  menu.value = false;
  put(isoOf(new Date(d)));
}
</script>

<template>
  <div class="date-field" :class="{ 'with-time': time }" v-bind="$attrs">
    <v-text-field
      v-model="text" :label="label" placeholder="dd/mm/yyyy" :error="bad" :clearable="clearable" inputmode="numeric"
      autocomplete="off" @blur="commitText" @keydown.enter="commitText" @click:clear="put('')"
    >
      <template #append-inner>
        <v-menu v-model="menu" :close-on-content-click="false" location="bottom end">
          <template #activator="{ props: mp }">
            <!-- ปุ่มจริง 32px กด Tab ถึง (เดิมเป็นไอคอน 18px ใช้เมาส์อย่างเดียว) -->
            <v-btn v-bind="mp" icon="mdi-calendar-blank-outline" variant="text" size="32" density="comfortable" class="cal" :aria-label="$t('c.pickDate', { f: label || '' })" />
          </template>
          <v-date-picker :model-value="pickerValue" color="primary" show-adjacent-months hide-header @update:model-value="pick" />
        </v-menu>
      </template>
    </v-text-field>
    <v-text-field v-if="time" v-model="timeText" placeholder="HH:mm" class="time" :aria-label="$t('c.time')" inputmode="numeric" autocomplete="off" @blur="commitTime" @keydown.enter="commitTime" />
  </div>
</template>

<style scoped>
.date-field { display: flex; gap: var(--sp-2); min-width: 150px; }
.date-field > :first-child { flex: 1; min-width: 0; }
.time { flex: 0 0 92px; }
.cal { color: var(--c-muted); margin-inline-end: -6px; }
.cal:hover, .cal:focus-visible { color: var(--c-text); }
.cal :deep(.v-icon) { font-size: 18px; }
/* โทรศัพท์: ปุ่มปฏิทินเป็นทางเดียวที่เปิดปฏิทิน — เป้ากด 40px (เดิม 26×32) ไม่ทำให้ช่องสูงขึ้น */
@media (max-width: 700px) { .cal { flex: none; width: 40px !important; min-width: 40px; height: 40px !important; margin-block: -8px; margin-inline-end: -10px; } }
</style>
