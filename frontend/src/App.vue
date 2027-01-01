<script setup>
import { ref, watch, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { useApp } from './stores/app';
import { LOGO_SMALL } from './utils/brand';

const app = useApp();
const router = useRouter();
const retrying = ref(false);
let timer = null;

async function retry() {
  if (retrying.value) return;
  retrying.value = true;
  try {
    // ต่อได้แล้ว → เข้าหน้าเดิมอีกครั้งให้ guard ตรวจสิทธิ์และหน้าโหลดข้อมูลใหม่
    if (await app.reconnect()) await router.replace(router.currentRoute.value.fullPath);
  } finally { retrying.value = false; }
}
watch(() => app.offline, (on) => {
  clearInterval(timer);
  if (on) timer = setInterval(retry, 5000);
}, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <v-app>
    <!-- server ไม่ตอบตอนเปิดหน้า (เช่น เพิ่งเปิด backend): รอแล้วลองเองทุก 5 วินาที ไม่ทำให้หลุดออกจากระบบ -->
    <div v-if="app.offline" class="tk-offline">
      <span class="tk-logo off-logo"><img :src="LOGO_SMALL" alt="TK Offroad" width="72" height="72" /></span>
      <v-icon icon="mdi-lan-disconnect" size="28" class="muted" />
      <div class="text-h6 font-weight-bold">{{ $t('err.SERVER_DOWN') }}</div>
      <div class="muted">{{ $t('c.autoRetry') }}</div>
      <v-btn variant="flat" color="primary" :loading="retrying" prepend-icon="mdi-refresh" @click="retry">{{ $t('c.retry') }}</v-btn>
    </div>
    <router-view v-else />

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
        <v-card-text v-if="app.confirmState.text" class="muted" style="white-space: pre-line">{{ app.confirmState.text }}</v-card-text>
        <v-card-actions class="px-4 pb-4">
          <v-spacer />
          <v-btn variant="text" data-testid="confirm-no" @click="app.answer(false)">{{ app.confirmState.cancelText || $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" :color="app.confirmState.danger ? 'error' : 'primary'" data-testid="confirm-yes" @click="app.answer(true)">{{ app.confirmState.okText || $t('c.confirm') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-app>
</template>

<style scoped>
.tk-offline {
  min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; padding: 24px; text-align: center; background: rgb(var(--v-theme-background));
}
.off-logo { width: 80px; height: 80px; padding: 4px; margin-bottom: 8px; }
</style>
