<script setup>
// ปุ่มเลือกภาษาเอกสาร ລາວ / ໄທ / English ในหน้าต่างพิมพ์ A4 (กฎ D53) — คู่กับ utils/docLang.js
import { DOC_LANGS } from '../utils/docLang';

defineProps({ modelValue: { type: String, required: true } });
defineEmits(['update:modelValue']);
</script>

<template>
  <v-btn-toggle :model-value="modelValue" mandatory density="compact" variant="outlined" divided class="doc-lang" :aria-label="$t('doc.language')" @update:model-value="$emit('update:modelValue', $event)">
    <v-btn v-for="l in DOC_LANGS" :key="l" :value="l" size="small">{{ $t(`hw.opt.receipt_language.${l}`) }}</v-btn>
  </v-btn-toggle>
</template>

<style scoped>
/* แถวปุ่มหน้าต่างพิมพ์แน่น → ไม่ให้ปุ่มภาษาถูกบีบจนปุ่มสุดท้าย (English) หายไป */
.doc-lang { flex-shrink: 0; }
</style>
