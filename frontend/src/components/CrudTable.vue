<script setup>
// ตาราง + ฟอร์มเพิ่ม/แก้ไข สำหรับข้อมูลหลัก
import { ref } from 'vue';
import api from '../api';
import { useApp } from '../stores/app';
import ListTable from './ListTable.vue';
import FormDialog from './FormDialog.vue';

const props = defineProps({
  endpoint: { type: String, required: true },
  headers: { type: Array, required: true },
  fields: { type: Array, required: true },
  canWrite: { type: Boolean, default: false },
  addText: { type: String, default: '' },
  mobile: { type: Object, default: null }, // ส่งต่อให้ ListTable (การ์ดมือถือ)
  entity: { type: String, default: '' }, // ชื่อสิ่งที่แก้ (หัวฟอร์ม: ເພີ່ມ · ໝວດສິນຄ້າ) — ไม่ตั้ง = หัวเดิม
  params: { type: Object, default: () => ({}) },
  defaults: { type: Object, default: () => ({}) },
  width: { type: [Number, String], default: 640 },
  transform: { type: Function, default: (x) => x }, // แปลงค่าก่อนส่ง
  open: { type: Function, default: null }, // คลิกแถว = เปิดหน้ารายละเอียด (แทนเปิดฟอร์มแก้) · แก้ผ่าน ref.edit(row)
});
const emit = defineEmits(['saved']);
const app = useApp();
const table = ref(null);
const dlg = ref({ show: false, row: null, busy: false });

const add = () => { dlg.value = { show: true, row: null, busy: false }; };
const edit = (row) => { if (props.canWrite) dlg.value = { show: true, row, busy: false }; };
async function save(form) {
  dlg.value.busy = true;
  try {
    const body = props.transform({ ...form }, dlg.value.row);
    const saved = dlg.value.row ? await api.put(`${props.endpoint}/${dlg.value.row.id}`, body) : await api.post(props.endpoint, body);
    dlg.value.show = false;
    app.ok();
    emit('saved', saved);
    table.value.reload();
  } catch (e) { app.fail(e); } finally { dlg.value.busy = false; }
}
const onRow = (row) => (props.open ? props.open(row) : edit(row));
defineExpose({ reload: () => table.value.reload(), add, edit });
</script>

<template>
  <ListTable ref="table" :endpoint="endpoint" :headers="headers" :params="params" :mobile="mobile" :clickable="canWrite || !!open" @row="onRow">
    <template #filters>
      <slot name="filters" />
    </template>
    <template v-if="canWrite" #actions>
      <v-btn variant="flat" color="primary" prepend-icon="mdi-plus" @click="add">{{ addText || $t('c.add') }}</v-btn>
    </template>
    <template v-for="(_, name) in $slots" #[name]="slot"><slot :name="name" v-bind="slot || {}" /></template>
    <template #item.is_active="{ item }">
      <v-chip :color="item.is_active ? 'success' : undefined">{{ item.is_active ? $t('c.active') : $t('c.inactive') }}</v-chip>
    </template>
  </ListTable>
  <FormDialog
    v-model="dlg.show" :title="entity ? `${dlg.row ? $t('c.edit') : $t('c.add')} · ${entity}` : (dlg.row ? $t('c.edit') : (addText || $t('c.add')))" :fields="fields" :initial="dlg.row || defaults" :busy="dlg.busy" :width="width" @save="save"
  >
    <template v-for="(_, name) in $slots" #[name]="slot"><slot :name="name" v-bind="{ ...(slot || {}), row: dlg.row }" /></template>
  </FormDialog>
</template>
