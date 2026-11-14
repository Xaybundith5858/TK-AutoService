<script setup>
import { computed } from 'vue';

const props = defineProps({ status: { type: String, default: '' } });
const COLORS = {
  open: 'info', ordered: 'info', scheduled: 'info', partial: 'warning', in_progress: 'warning',
  delivered: 'success', received: 'success', completed: 'success', converted: 'success', posted: 'success',
  cancelled: undefined, void: undefined,
  deposit: 'info', payment: 'success', refund: 'warning',
};
const color = computed(() => COLORS[props.status]);
</script>

<template>
  <v-chip v-if="status" :color="color">{{ $t(`st.${status}`) }}</v-chip>
</template>
