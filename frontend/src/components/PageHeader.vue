<script setup>
defineProps({ title: { type: String, required: true }, subtitle: { type: String, default: '' }, back: { type: [String, Object], default: null } });
</script>

<template>
  <div class="page-header no-print">
    <v-btn v-if="back" :to="back" icon="mdi-arrow-left" variant="text" size="small" class="mr-1" :aria-label="$t('c.back')" />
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
h1 { font-size: 24px; font-weight: 700; line-height: 1.3; margin: 0; letter-spacing: -0.01em; }
.sub { font-size: var(--fs-xs); display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; }
.actions { display: flex; gap: var(--sp-2); flex-wrap: wrap; align-items: center; }
</style>
