<script setup>
// คำเตือน "ห้ามขับ" ของรถทั้งคัน (server คิด: job.unsafe) · ใช้ในหน้าช่าง หน้างาน และตอนส่งรถ/คืนรถ
defineProps({ job: { type: Object, required: true } });
</script>

<template>
  <div v-if="job.unsafe?.length" class="ub" role="alert" data-testid="unsafe-banner">
    <v-icon icon="mdi-car-off" size="28" />
    <div class="b"><b>{{ $t('urg.bannerT') }}</b><div v-for="x in job.unsafe" :key="x.note_id">{{ x.text }}<template v-if="x.reason"> — {{ x.reason }}</template></div></div>
  </div>
</template>

<style scoped>
.ub { display: flex; gap: var(--sp-3); align-items: flex-start; padding: var(--sp-3) var(--sp-4); border: 2px solid var(--c-error); border-radius: var(--r-md, var(--r-sm)); background: var(--c-surface); }
.ub .v-icon, .ub b { color: var(--c-error); }
.b { min-width: 0; overflow-wrap: anywhere; }
</style>
