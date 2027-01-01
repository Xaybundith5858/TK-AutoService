<script setup>
// ประวัติทั้งหมดของงาน (W-2): ใครทำอะไร เมื่อไร ค่าเดิม → ค่าใหม่ · โหลดเมื่อกดเปิด (ช่างไม่ได้รับยอดเงินจาก server)
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { dateTime } from '../utils/format';
import { auditAction, auditDetail } from '../utils/auditText';

const props = defineProps({ job: { type: Object, required: true } });
const app = useApp();
const { t, te } = useI18n();
const open = ref(false);
const rows = ref([]);
const error = ref('');
const loading = ref(false);
const n = ref(20);
async function load() {
  loading.value = true; error.value = '';
  try { rows.value = await api.get(`/jobs/${props.job.id}/history`); } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
watch(open, (v) => { if (v) load(); });
watch(() => props.job, () => { if (open.value) load(); });
const shown = computed(() => rows.value.slice(0, n.value));
</script>

<template>
  <section class="card card-pad" data-testid="job-history">
    <button type="button" class="hd" :aria-expanded="String(open)" @click="open = !open">
      <span class="section-title mb-0"><v-icon icon="mdi-timeline-clock-outline" size="18" class="muted" /> {{ $t('jh.title') }}</span>
      <v-icon :icon="open ? 'mdi-chevron-up' : 'mdi-chevron-down'" class="muted" />
    </button>
    <template v-if="open">
      <div v-if="error" class="small text-error mt-2">{{ error }} <v-btn variant="text" size="small" @click="load">{{ $t('c.retry') }}</v-btn></div>
      <v-skeleton-loader v-else-if="loading && !rows.length" type="list-item-two-line, list-item-two-line" />
      <ol v-else class="tl">
        <li v-for="r in shown" :key="r.id">
          <div class="t">{{ auditAction(r, t, te) }}</div>
          <div v-if="auditDetail(r, t, te)" class="small">{{ auditDetail(r, t, te) }}</div>
          <div class="small muted">{{ dateTime(r.at) }} · {{ r.user?.full_name || '–' }}<template v-if="r.user"> ({{ $t(`role.${r.user.role}`) }})</template></div>
        </li>
      </ol>
      <v-btn v-if="rows.length > n" variant="text" size="small" color="primary" @click="n += 50">{{ $t('jn.more', { n: rows.length - n }) }}</v-btn>
    </template>
  </section>
</template>

<style scoped>
.hd { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 40px; text-align: left; color: inherit; }
.hd:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; border-radius: var(--r-sm); }
.small { font-size: var(--fs-xs); overflow-wrap: anywhere; }
.tl { list-style: none; margin: var(--sp-2) 0 0; padding: 0; }
.tl li { padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.t { font-size: var(--fs-sm); font-weight: 500; }
</style>
