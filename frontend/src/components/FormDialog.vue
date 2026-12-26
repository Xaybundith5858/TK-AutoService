<script setup>
// ฟอร์มใน dialog จากรายการ field: { key, label, type, required, options, cols, hint, suffix, decimals }
// type: text | textarea | int | money | select | switch | date | password | phone (เบอร์ลาว กฎ C65)
import { ref, watch, computed } from 'vue';
import MoneyInput from './MoneyInput.vue';
import DateField from './DateField.vue';
import PhoneInput from './PhoneInput.vue';
import { isLaoPhone } from '../utils/laoPhone';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  title: { type: String, default: '' },
  fields: { type: Array, required: true },
  initial: { type: Object, default: () => ({}) },
  busy: { type: Boolean, default: false },
  width: { type: [Number, String], default: 640 },
  saveText: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue', 'save']);

const form = ref({});
const tried = ref(false);
watch(() => props.modelValue, (open) => {
  if (!open) return;
  tried.value = false;
  const f = {};
  for (const fd of props.fields) {
    const v = props.initial[fd.key] ?? fd.default ?? (fd.type === 'switch' ? false : null);
    f[fd.key] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v; // ไม่แก้ข้อมูลในตารางก่อนกดบันทึก
  }
  form.value = f;
}, { immediate: true });

const shownFields = computed(() => props.fields.filter((f) => !f.showIf || f.showIf(form.value)));
const missing = (f) => f.required && (form.value[f.key] === null || form.value[f.key] === undefined || form.value[f.key] === '');
const badPhone = (f) => f.type === 'phone' && !isLaoPhone(form.value[f.key]);
function save() {
  tried.value = true;
  if (shownFields.value.some(missing) || shownFields.value.some(badPhone)) return;
  emit('save', { ...form.value });
}
const errs = (f) => (tried.value && missing(f) ? [' '] : []);
</script>

<template>
  <v-dialog :model-value="modelValue" :max-width="width" @update:model-value="emit('update:modelValue', $event)">
    <v-card>
      <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ title }}</v-card-title>
      <v-card-text class="px-5">
        <v-form @submit.prevent="save">
          <v-row dense>
            <v-col v-for="f in shownFields" :key="f.key" cols="12" :sm="f.cols || 6">
              <slot :name="`field-${f.key}`" :form="form" :field="f">
                <v-textarea v-if="f.type === 'textarea'" v-model="form[f.key]" :label="f.label" />
                <MoneyInput
                  v-else-if="f.type === 'money' || f.type === 'int'" v-model="form[f.key]" :label="f.label + (f.required ? ' *' : '')"
                  :suffix="f.suffix || (f.type === 'money' ? 'THB' : '')" :decimals="f.decimals || 0" :satang="f.type === 'money'" :error-messages="errs(f)" :hint="f.hint" :persistent-hint="!!f.hint"
                />
                <v-select
                  v-else-if="f.type === 'select'" v-model="form[f.key]" :label="f.label + (f.required ? ' *' : '')" :items="f.options"
                  item-title="title" item-value="value" :clearable="!f.required" :error-messages="errs(f)"
                />
                <v-switch v-else-if="f.type === 'switch'" v-model="form[f.key]" :label="f.label" :hint="f.hint" :persistent-hint="!!f.hint" />
                <PhoneInput v-else-if="f.type === 'phone'" v-model="form[f.key]" :label="f.label" :required="f.required" :tried="tried" />
                <DateField v-else-if="f.type === 'date'" v-model="form[f.key]" :label="f.label + (f.required ? ' *' : '')" />
                <v-text-field
                  v-else v-model="form[f.key]" :label="f.label + (f.required ? ' *' : '')"
                  :type="f.type === 'password' ? 'password' : 'text'"
                  :autocomplete="f.type === 'password' ? 'new-password' : 'off'" :error-messages="errs(f)" :hint="f.hint" :persistent-hint="!!f.hint"
                />
              </slot>
            </v-col>
          </v-row>
          <slot name="extra" :form="form" />
          <div v-if="tried && shownFields.some(missing)" class="text-error text-caption mt-2">{{ $t('c.requiredMissing') }}</div>
          <button type="submit" hidden />
        </v-form>
      </v-card-text>
      <v-card-actions class="px-5 pb-4">
        <v-spacer />
        <v-btn variant="text" :disabled="busy" @click="emit('update:modelValue', false)">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="busy" @click="save">{{ saveText || $t('c.save') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
