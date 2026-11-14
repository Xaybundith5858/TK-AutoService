<script setup>
import { useApp } from './stores/app';

const app = useApp();
</script>

<template>
  <v-app>
    <router-view />

    <v-snackbar v-model="app.snack.show" :color="app.snack.color" :timeout="app.snack.color === 'error' ? 7000 : 2500" location="bottom right">
      {{ app.snack.text }}
      <template #actions>
        <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.close')" @click="app.snack.show = false" />
      </template>
    </v-snackbar>

    <v-dialog :model-value="app.confirmState.show" max-width="420" persistent @keydown.esc="app.answer(false)">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4">{{ app.confirmState.title }}</v-card-title>
        <v-card-text v-if="app.confirmState.text" class="muted">{{ app.confirmState.text }}</v-card-text>
        <v-card-actions class="px-4 pb-4">
          <v-spacer />
          <v-btn variant="text" @click="app.answer(false)">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" :color="app.confirmState.danger ? 'error' : 'primary'" @click="app.answer(true)">{{ $t('c.confirm') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-app>
</template>
