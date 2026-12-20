<script setup>
// ช่องเบอร์โทรลาว (กฎ C65): +856 อยู่หน้าช่อง พนักงานพิมพ์แค่ 20xxxxxxxx หรือ 30xxxxxxx
// วาง 020…/+856… ได้ ระบบตัดให้ · ตัวเลขเท่านั้น · จำกัดความยาวตามตัวนำ · v-model = ค่าที่เก็บ (020…/030…) หรือข้อความดิบเมื่อยังไม่ครบ
import { ref, watch, computed, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { laoPhoneDigits, laoPhoneLen, normalizeLaoPhone, groupLaoPhone } from '../utils/laoPhone';

const props = defineProps({
  modelValue: { type: String, default: null },
  label: { type: String, default: '' },
  required: { type: Boolean, default: false },
  tried: { type: Boolean, default: false }, // กดบันทึกแล้ว → แสดง error แม้ยังไม่ออกจากช่อง
  hint: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);
const { t } = useI18n();
const text = ref('');
const left = ref(false);

watch(() => props.modelValue, (v) => {
  const d = laoPhoneDigits(v);
  if (d !== laoPhoneDigits(text.value)) text.value = groupLaoPhone(d);
}, { immediate: true });

async function onInput(v) {
  let d = laoPhoneDigits(v);
  d = d.slice(0, laoPhoneLen(d));
  const shown = groupLaoPhone(d);
  // ค่าที่จัดแล้วเท่าเดิม (พิมพ์เกิน/พิมพ์ตัวอักษร) → Vue ไม่วาดใหม่ ช่องค้างตัวที่พิมพ์ → ตั้งค่าดิบก่อนแล้วค่อยตั้งค่าที่จัดแล้ว
  if (shown === text.value && v !== shown) { text.value = v; await nextTick(); }
  text.value = shown;
  const ok = normalizeLaoPhone(d);
  emit('update:modelValue', d ? (ok || d) : null);
}
const error = computed(() => {
  const d = laoPhoneDigits(text.value);
  if (!d) return props.required && (props.tried || left.value) ? t('phone.required') : '';
  if (normalizeLaoPhone(d)) return '';
  if (!(props.tried || left.value)) return '';
  return t('phone.invalid');
});
</script>

<template>
  <v-text-field
    :model-value="text" :label="label + (required ? ' *' : '')" prefix="+856" inputmode="tel" autocomplete="off"
    :placeholder="'20 5588 7789'" :hint="hint || $t('phone.hint')" persistent-hint
    :error-messages="error ? [error] : []" data-testid="phone-input"
    @update:model-value="onInput" @blur="left = true"
  />
</template>
