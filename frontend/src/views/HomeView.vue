<script setup>
// หน้าแรกตามบทบาท (ข้อ 10, เจ้าของอนุมัติ 2026-11-28)
// ช่าง → งานของฉัน · ฝ่ายขาย → หน้าร้านวันนี้ · บทบาทอื่น → Dashboard เดิม
// ?view=overview เปิด Dashboard เดิมได้ทุกบทบาท (ลิงก์ "ดูภาพรวม" ในหน้าแรก)
import { computed, defineAsyncComponent } from 'vue';
import { useRoute } from 'vue-router';
import { useApp } from '../stores/app';

const app = useApp();
const route = useRoute();
const Dashboard = defineAsyncComponent(() => import('./DashboardView.vue'));
const TechHome = defineAsyncComponent(() => import('./home/TechHome.vue'));
const SalesHome = defineAsyncComponent(() => import('./home/SalesHome.vue'));
const view = computed(() => {
  if (route.query.view === 'overview') return Dashboard;
  if (app.user?.role === 'technician') return TechHome;
  if (app.user?.role === 'sales') return SalesHome;
  return Dashboard;
});
</script>

<template>
  <component :is="view" />
</template>
