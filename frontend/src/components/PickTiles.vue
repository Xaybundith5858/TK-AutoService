<script setup>
// ปุ่มเลือกที่ไม่รกเมื่อรายการเพิ่ม: โชว์ไม่เกิน max ปุ่มขนาดเท่ากัน ที่เหลืออยู่ในหน้าต่างรายการทั้งหมด (มีช่องค้น)
// v-model = รายการ id ที่เลือก · ตัวที่เลือกจากรายการทั้งหมดขึ้นมาเป็นปุ่มให้เห็นเสมอ
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { locName } from '../utils/format';

const props = defineProps({
  items: { type: Array, default: () => [] }, modelValue: { type: Array, default: () => [] },
  label: { type: String, required: true }, max: { type: Number, default: 6 }, groupOf: { type: Function, default: null },
});
const emit = defineEmits(['update:modelValue', 'pick']);
const { locale } = useI18n();
const show = ref(false);
const q = ref('');
const on = (id) => props.modelValue.includes(id);
function toggle(x) {
  emit('pick', x); // ก่อนส่งค่าใหม่ (ผู้ใช้อาจต้องตั้งกลุ่มตามรายการแรกที่เลือก)
  emit('update:modelValue', on(x.id) ? props.modelValue.filter((i) => i !== x.id) : [...props.modelValue, x.id]);
}
// ชุดปุ่มคงที่ระหว่างแตะ (ไม่สลับที่ใต้นิ้ว) · จัดใหม่เมื่อรายการเปลี่ยนหรือปิดหน้าต่าง
const shelf = ref([]);
function arrange() {
  const first = props.items.slice(0, props.max);
  const extra = props.items.filter((x) => on(x.id) && !first.includes(x));
  shelf.value = [...extra, ...first.filter((x) => on(x.id)), ...first.filter((x) => !on(x.id))].slice(0, Math.max(props.max, props.modelValue.length));
}
watch(() => props.items, arrange, { immediate: true });
watch(show, (v) => { if (!v) arrange(); else q.value = ''; });
const found = computed(() => {
  const s = q.value.trim().toLowerCase();
  return s ? props.items.filter((x) => [x.name, x.name_th, x.name_en, props.groupOf?.(x)].some((v) => (v || '').toLowerCase().includes(s))) : props.items;
});
</script>

<template>
  <div role="group" :aria-label="label">
    <div class="pt-grid">
      <button v-for="x in shelf" :key="x.id" type="button" class="pt" :class="{ on: on(x.id) }" :aria-pressed="on(x.id)" @click="toggle(x)">
        <v-icon :icon="on(x.id) ? 'mdi-check-circle' : 'mdi-circle-outline'" size="20" /><span>{{ locName(x, locale) }}</span>
      </button>
    </div>
    <v-btn v-if="items.length > max" variant="text" height="44" prepend-icon="mdi-magnify" class="pt-all" data-testid="pick-all" @click="show = true">{{ $t('fd.all', { n: items.length }) }}</v-btn>

    <v-dialog v-model="show" max-width="560" :fullscreen="$vuetify.display.smAndDown" scrollable>
      <v-card data-testid="pick-list">
        <div class="pt-h"><b>{{ label }}</b><v-text-field v-model="q" :label="$t('c.search')" prepend-inner-icon="mdi-magnify" clearable hide-details data-testid="pick-search" /></div>
        <v-card-text class="pt-b">
          <template v-for="(x, i) in found" :key="x.id">
            <div v-if="groupOf && (!i || groupOf(found[i - 1]) !== groupOf(x))" class="pt-g">{{ groupOf(x) }}</div>
            <button type="button" class="pt-row" :class="{ on: on(x.id) }" :aria-pressed="on(x.id)" @click="toggle(x)"><v-icon :icon="on(x.id) ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline'" /><span>{{ locName(x, locale) }}</span></button>
          </template>
          <div v-if="!found.length" class="muted pt-none">{{ $t('fd.notFound') }}</div>
        </v-card-text>
        <v-card-actions class="pt-f"><v-btn block variant="flat" color="primary" height="48" data-testid="pick-done" @click="show = false">{{ $t('fd.pickDone', { n: modelValue.length }) }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.pt-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); gap: var(--sp-2); }
.pt, .pt-row { display: flex; align-items: center; gap: var(--sp-2); text-align: left; }
.pt { min-height: 48px; padding: 6px 12px; border-radius: var(--r-sm); background: var(--c-surface-3); border: 1px solid transparent; line-height: 1.4; }
.pt span, .pt-row span { min-width: 0; overflow-wrap: anywhere; }
.pt span { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pt.on { background: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.pt:focus-visible, .pt-row:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.pt-all { margin-top: var(--sp-1); }
.pt-h { padding: var(--sp-4); display: grid; gap: var(--sp-3); border-bottom: 1px solid var(--c-border); }
.pt-b { padding: 0 var(--sp-4) var(--sp-3) !important; }
.pt-g { font-size: var(--fs-xs); font-weight: 700; color: var(--c-muted); padding: var(--sp-3) 0 var(--sp-1); }
.pt-row { width: 100%; min-height: 48px; padding: 4px var(--sp-2); border-bottom: 1px solid var(--c-border); }
.pt-row.on { font-weight: 700; background: var(--c-surface-3); }
.pt-none { padding: var(--sp-6) 0; text-align: center; }
.pt-f { padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--c-border); }
</style>
