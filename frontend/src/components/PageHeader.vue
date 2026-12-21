<script setup>
import { computed } from 'vue';
import { useRouter } from 'vue-router';

const props = defineProps({ title: { type: String, required: true }, subtitle: { type: String, default: '' }, back: { type: [String, Object], default: null } });
const router = useRouter();
// UX B: มาจากรายการเดียวกัน (เช่น บิลขาย?status=open) → ย้อนกลับในประวัติ ตัวกรอง/หน้าที่เลือกไว้ยังอยู่ · มาจากที่อื่น → ไปหน้ารายการตามปกติ
const prev = window.history.state?.back || '';
const viaHistory = computed(() => {
  if (!props.back || !prev) return false;
  const target = router.resolve(props.back).path;
  return prev.split(/[?#]/)[0] === target;
});
</script>

<template>
  <div class="page-header no-print">
    <v-btn v-if="back && viaHistory" icon="mdi-arrow-left" variant="text" size="small" class="mr-1" :aria-label="$t('c.back')" @click="router.back()" />
    <v-btn v-else-if="back" :to="back" icon="mdi-arrow-left" variant="text" size="small" class="mr-1" :aria-label="$t('c.back')" />
    <div class="titles">
      <h1>{{ title }}</h1>
      <div v-if="subtitle || $slots.subtitle" class="muted sub"><slot name="subtitle">{{ subtitle }}</slot></div>
    </div>
    <v-spacer />
    <div class="actions"><slot /></div>
  </div>
</template>

<style scoped>
.page-header { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-5); flex-wrap: wrap; min-height: 44px; }
h1 { font-size: 24px; font-weight: 700; line-height: 1.3; margin: 0; }
.sub { font-size: var(--fs-xs); display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; }
.actions { display: flex; gap: var(--sp-2); flex-wrap: wrap; align-items: center; }
/* โทรศัพท์ + ปุ่ม ≥2: ปุ่มหลัก (แดง) ขึ้นก่อนเต็มแถว นิ้วโป้งกดง่าย, ปุ่มอื่นแบ่งแถวเดียวกันข้างล่าง (เดิมปุ่มแดงตกไปอยู่แถวสองคนเดียว) */
@media (max-width: 600px) {
  .actions:has(> .v-btn:nth-child(2)) { width: 100%; }
  .actions:has(> .v-btn:nth-child(2)) > :deep(.v-btn.bg-primary) { order: -1; flex: 1 1 100%; min-height: 44px; }
  .actions:has(> .v-btn:nth-child(2)) { align-items: stretch; }
  /* ปุ่มรองหลายปุ่มแบ่งแถว: ข้อความยาว (อังกฤษ) ขึ้นบรรทัดใหม่ในปุ่ม ไม่ล้นทับกัน */
  .actions:has(> .v-btn:nth-child(2)) > :deep(.v-btn:not(.bg-primary)) { flex: 1 1 0; min-width: 0; height: auto !important; min-height: 40px; padding-inline: 8px; }
  .actions:has(> .v-btn:nth-child(2)) > :deep(.v-btn:not(.bg-primary) .v-btn__content) { white-space: normal; line-height: 1.2; text-align: center; }
  .actions:has(> .v-btn:nth-child(2)) > :deep(.v-btn:not(.bg-primary) .v-btn__prepend) { margin-inline-end: 4px; }
}
</style>
