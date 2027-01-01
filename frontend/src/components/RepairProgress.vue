<script setup>
// ความคืบหน้างานซ่อม (T-1/T-3) สำหรับทุกบทบาท: รายการไหนแล้ว ใครกำลังทำ ใช้กี่ชั่วโมง + ผลทดสอบล่าสุดของช่าง · ดูอย่างเดียว
import { computed } from 'vue';
import { dateTime } from '../utils/format';
import { tasksOf, hoursOf, runningOn } from '../utils/repair';

const props = defineProps({ job: { type: Object, required: true } });
const tasks = computed(() => tasksOf(props.job));
const doneN = computed(() => tasks.value.filter((l) => l.work_done_at).length);
const test = computed(() => (props.job.checks || []).filter((c) => c.kind === 'test').at(-1) || null);
</script>

<template>
  <section v-if="job.started_at && (tasks.length || test)" class="card card-pad" data-testid="repair-progress">
    <div class="d-flex align-center ga-2 mb-2">
      <div class="section-title mb-0"><v-icon icon="mdi-progress-wrench" size="18" class="muted" /> {{ $t('tw.progress') }}</div>
      <span v-if="tasks.length" class="sub muted">{{ $t('tw.doneOf', { n: doneN, m: tasks.length }) }}</span>
    </div>
    <div v-for="l in tasks" :key="l.id" class="row">
      <v-icon :icon="l.work_done_at ? 'mdi-check-circle' : runningOn(job, l.id).length ? 'mdi-timer-play-outline' : 'mdi-circle-outline'" size="20" :class="l.work_done_at ? 'text-success' : runningOn(job, l.id).length ? 'text-info' : 'muted'" />
      <div class="min0">{{ l.description }}<div v-if="runningOn(job, l.id).length" class="sub text-info">{{ $t('tw.working') }}: {{ runningOn(job, l.id).map((x) => x.user?.full_name).join(', ') }}</div></div>
      <span class="sub muted tn">{{ hoursOf(job, l.id) ? `${hoursOf(job, l.id)} ${$t('est.h')}` : '' }}</span>
    </div>
    <div v-if="test" class="row">
      <v-icon icon="mdi-car-cog" size="20" class="muted" />
      <div class="min0">{{ $t('tw.testRound', { n: test.round }) }}: <b :class="test.result === 'pass' ? 'text-success' : 'text-error'">{{ $t(`ck.st.${test.result}`) }}</b>
        <div v-for="r in test.results.filter((x) => x.status === 'fail')" :key="r.id" class="sub">{{ r.name }} — {{ r.note }}<a v-if="r.photo_path" :href="r.photo_path" target="_blank" rel="noopener" class="ml-1" :aria-label="$t('tw.photo')"><v-icon icon="mdi-image-outline" size="16" /></a></div>
        <div class="sub muted">{{ test.inspector?.full_name }} · {{ dateTime(test.done_at) }}</div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--sp-3); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); font-size: var(--fs-sm); }
.min0 { min-width: 0; overflow-wrap: anywhere; }
.sub { font-size: var(--fs-xs); }
.tn { font-variant-numeric: tabular-nums; }
</style>
