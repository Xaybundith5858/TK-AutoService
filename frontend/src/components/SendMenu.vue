<script setup>
// ปุ่มเดียว "ສົ່ງ / ພິມ ▾" รวมการส่ง/พิมพ์ที่ไม่ได้ใช้ทุกครั้ง (WhatsApp, PDF, ดู/พิมพ์) — แทนปุ่มกระจายหลายปุ่มในหัวส่วน
// items: [{ icon, title, subtitle?, disabled?, testid?, onClick }]
defineProps({
  items: { type: Array, required: true },
  label: { type: String, default: '' },
  size: { type: String, default: 'default' },
  testid: { type: String, default: 'send-menu' },
});
</script>

<template>
  <v-menu location="bottom end">
    <template #activator="{ props: mp }">
      <v-btn v-bind="mp" variant="outlined" :size="size" prepend-icon="mdi-share-variant-outline" append-icon="mdi-menu-down" :data-testid="testid">{{ label || $t('c.sendPrint') }}</v-btn>
    </template>
    <v-list density="compact" min-width="220">
      <v-list-item
        v-for="(it, i) in items" :key="i" :prepend-icon="it.icon" :title="it.title" :subtitle="it.subtitle" :disabled="it.disabled"
        :data-testid="it.testid" @click="it.onClick()"
      />
    </v-list>
  </v-menu>
</template>
