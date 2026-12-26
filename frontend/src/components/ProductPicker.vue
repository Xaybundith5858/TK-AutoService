<script setup>
// เลือกสินค้าแบบค้นจาก server (ชื่อ / SKU / บาร์โค้ด) — emit สินค้าทั้ง object
import { ref } from 'vue';
import api from '../api';
import { useApp } from '../stores/app';

defineProps({ label: { type: String, default: '' } });
const emit = defineEmits(['pick']);
const app = useApp();
const items = ref([]);
const loading = ref(false);
const model = ref(null);
let timer;
let seq = 0; // ผลค้นหาเก่าที่มาช้า ไม่ทับผลของคำล่าสุด

function search(q) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const n = ++seq;
    loading.value = true;
    try { const { rows } = await api.get('/products', { q, active: 1, limit: 20 }); if (n === seq) items.value = rows; } catch (e) { app.fail(e); } finally { if (n === seq) loading.value = false; }
  }, 250);
}
function pick(p) {
  if (!p) return;
  emit('pick', p);
  model.value = null;
}
</script>

<template>
  <v-autocomplete
    class="pp-search" v-model="model" :items="items" :loading="loading" :item-title="(p) => `${p.sku} · ${p.name}`" return-object no-filter
    :label="label || $t('c.addProduct')" prepend-inner-icon="mdi-magnify" @update:search="search" @update:model-value="pick" @focus="!items.length && search('')"
  >
    <template #item="{ props: ip, item }">
      <v-list-item v-bind="ip" class="pp-item" :title="item.raw.name" :subtitle="`${item.raw.sku} · ${$t('sale.inStock', { n: item.raw.stock_qty })}`" />
    </template>
  </v-autocomplete>
</template>

<style>
/* รายการในเมนู (teleport ออกนอก component) — ชื่อสินค้าเต็ม ไม่ตัด … */
.pp-item .v-list-item-title { white-space: normal; overflow-wrap: anywhere; line-height: 1.4 !important; }
</style>
