<script setup>
// เลือกบัญชีเงิน (ลิ้นชัก/ธนาคาร) ของช่องทาง+สกุลนี้ — แสดงเฉพาะเมื่อมีให้เลือกมากกว่า 1 บัญชี
// ไม่เลือก (null) = server ใช้บัญชีตั้งต้นของประเภทและสกุลนั้น
import { computed, watch } from 'vue';
import { useApp } from '../stores/app';

const props = defineProps({
  modelValue: { type: [Number, null], default: null },
  method: { type: String, default: 'cash' },
  currency: { type: String, default: 'THB' },
  label: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);
const app = useApp();

const options = computed(() => app.accountsFor(props.method, props.currency));
const items = computed(() => options.value.map((a) => ({ value: a.id, title: `${a.name}${a.account_no ? ` · ${a.account_no}` : ''}`, def: a.is_default })));
const defaultName = computed(() => options.value.find((a) => a.is_default)?.name || '');
// เปลี่ยนช่องทาง/สกุลแล้วบัญชีเดิมใช้ไม่ได้ → กลับไปใช้บัญชีตั้งต้น
watch(options, (list) => { if (props.modelValue && !list.some((a) => a.id === props.modelValue)) emit('update:modelValue', null); });
</script>

<template>
  <v-select
    v-if="options.length > 1" :model-value="modelValue" :items="items" item-title="title" item-value="value"
    :label="label || $t('acc.account')" :placeholder="defaultName" persistent-placeholder clearable
    :hint="modelValue ? '' : $t('acc.usesDefault')" persistent-hint
    @update:model-value="emit('update:modelValue', $event ?? null)"
  >
    <template #item="{ props: p, item }">
      <v-list-item v-bind="p">
        <template #append><v-icon v-if="item.raw.def" icon="mdi-star" size="16" color="primary" /></template>
      </v-list-item>
    </template>
  </v-select>
</template>
