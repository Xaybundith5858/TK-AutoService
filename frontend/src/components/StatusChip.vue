<script setup>
import { computed } from 'vue';

const props = defineProps({ status: { type: String, default: '' } });
const TONES = {
  open: 'info', ordered: 'info', scheduled: 'info', partial: 'warning', in_progress: 'warning',
  delivered: 'success', received: 'success', closed: 'success', completed: 'success', converted: 'success', posted: 'success',
  cancelled: 'neutral', void: 'neutral', draft: 'neutral', expired: 'neutral',
  paused: 'warning', qc: 'info', ready: 'success', // ใบงานติดตั้ง (C98)
  deposit: 'info', payment: 'success', refund: 'warning',
};
const tone = computed(() => TONES[props.status] || 'neutral');
</script>

<template>
  <span v-if="status" class="status" :class="`tone-${tone}`"><i class="dot" />{{ $t(`st.${status}`) }}</span>
</template>

<style scoped>
.status { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; line-height: 1; }
.dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex-shrink: 0; }
</style>
