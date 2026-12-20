<script setup>
// เพิ่มลูกค้าใหม่โดยไม่ต้องออกจากหน้าขาย/สั่งจอง/ใบงาน/ใบเสนอราคา (FORM_FLOW_AUDIT H2)
// พิมพ์ค้นแล้วไม่เจอ → "+ ລູກຄ້າໃໝ່" → ชื่อ + เบอร์ (นำคำที่พิมพ์ค้นมาใส่ให้: ตัวเลขล้วน = เบอร์, อื่น ๆ = ชื่อ) → บันทึกแล้วเลือกให้ทันที
// ใช้ API เดิม POST /customers · ประเภท/ระดับราคาเป็นค่าเริ่มต้น (ทั่วไป/ขายปลีก) แก้ภายหลังได้ที่หน้าลูกค้า
import { ref, watch } from 'vue';
import api from '../api';
import PhoneInput from './PhoneInput.vue';
import CarFields from './CarFields.vue';
import { isLaoPhone, normalizeLaoPhone } from '../utils/laoPhone';
import { useApp } from '../stores/app';

const props = defineProps({ modelValue: { type: Boolean, default: false }, seed: { type: String, default: '' }, phoneRequired: { type: Boolean, default: false }, hint: { type: String, default: '' }, withCar: { type: Boolean, default: false } });
const emit = defineEmits(['update:modelValue', 'created']);
const app = useApp();
const f = ref({ name: '', phone: '', car: null });
const busy = ref(false);
const tried = ref(false);

watch(() => props.modelValue, (open) => {
  if (!open) return;
  const s = (props.seed || '').trim();
  const isPhone = /^[+\d][\d\s-]{5,}$/.test(s);
  f.value = { name: isPhone ? '' : s, phone: isPhone ? (normalizeLaoPhone(s) || s.replace(/\D/g, '')) : '', car: null };
  tried.value = false;
});

async function save() {
  tried.value = true;
  if (!f.value.name.trim() || (props.phoneRequired && !f.value.phone) || !isLaoPhone(f.value.phone)) return;
  busy.value = true;
  let c = null;
  try {
    c = await api.post('/customers', { name: f.value.name.trim(), phone: f.value.phone || null, type: 'general', price_level: 'retail', is_active: true });
    // รถ (ไม่บังคับ): กรอกทะเบียน = สร้างรถให้ลูกค้าคนนี้ · ไม่สำเร็จ = ลูกค้ายังบันทึกแล้ว เพิ่มรถภายหลังได้
    const car = f.value.car;
    if (props.withCar && car?.plate?.trim()) {
      await api.post('/vehicles', { customer_id: c.id, plate: car.plate.trim(), brand: car.brand || null, model: car.model || null });
    }
    app.ok();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
  if (c) { emit('created', c); emit('update:modelValue', false); }
}
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="560" @update:model-value="emit('update:modelValue', $event)">
    <v-card>
      <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('cust.quickAdd') }}</v-card-title>
      <v-card-text class="px-5 d-flex flex-column ga-3">
        <v-text-field v-model="f.name" :label="$t('c.name') + ' *'" :error-messages="tried && !f.name.trim() ? [' '] : []" autocomplete="off" />
        <PhoneInput v-model="f.phone" :label="$t('c.phone')" :required="phoneRequired" :tried="tried" :hint="hint" />
        <CarFields v-if="withCar" v-model="f.car" />
      </v-card-text>
      <v-card-actions class="px-5 pb-4">
        <v-spacer />
        <v-btn variant="text" :disabled="busy" @click="emit('update:modelValue', false)">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="busy" @click="save">{{ $t('cust.addSelect') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
