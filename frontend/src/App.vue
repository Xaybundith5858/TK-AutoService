<script setup>
import { useApp } from './stores/app';

const app = useApp();
</script>

<template>
  <v-app>
    <router-view />

    <!-- แจ้งเตือนกลางบน ตัวใหญ่ มีไอคอน: พนักงานต้องเห็นทันที (ข้อผิดพลาดค้างนานกว่า) -->
    <v-snackbar
      v-model="app.snack.show" :color="app.snack.color" :timeout="app.snack.color === 'success' ? 3000 : 8000"
      location="top" class="tk-snack" min-width="360" max-width="640"
    >
      <div class="d-flex align-center ga-3">
        <v-icon :icon="{ success: 'mdi-check-circle', warning: 'mdi-alert', error: 'mdi-alert-octagon' }[app.snack.color] || 'mdi-information'" size="24" />
        <span>{{ app.snack.text }}</span>
      </div>
      <template #actions>
        <v-btn icon="mdi-close" variant="text" size="small" :aria-label="$t('c.close')" @click="app.snack.show = false" />
      </template>
    </v-snackbar>

    <v-dialog :model-value="app.confirmState.show" max-width="460" persistent class="dlg-view" @keydown.esc="app.answer(false)">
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
