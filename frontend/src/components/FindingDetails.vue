<script setup>
// รายละเอียดหนึ่งปัญหาที่ช่างแจ้ง: ความด่วน / คำแนะนำ / ตำแหน่ง / รูป + เปลี่ยนความด่วนและดูประวัติ (C87) · ใช้ในหน้าช่างและบันทึกของช่าง
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { dateTime } from '../utils/format';
import { urgencyOf, reasonOf } from '../utils/repair';
import UrgencyPick from './UrgencyPick.vue';

const props = defineProps({ note: { type: Object, required: true }, canChange: { type: Boolean, default: false } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t } = useI18n();
const photos = computed(() => (props.note.photos?.length ? props.note.photos : props.note.photo_path ? [props.note.photo_path] : []));
const meta = computed(() => [
  props.note.advice && `${t('fd.advice')}: ${t(`adv.${props.note.advice}`)}`,
  props.note.locations?.length && `${t('fd.location')}: ${props.note.locations.map((x) => t(`loc.${x}`)).join(', ')}`,
].filter(Boolean));
const parts = computed(() => props.note.parts || []);
const allParts = ref(false);
const show = ref(false);
const busy = ref(false);
const u = ref({});
const why = ref('');
const reasons = ref([]);
const log = computed(() => [...(props.note.urgency_log || [])].reverse());
const lowering = computed(() => props.note.severity === 'critical' && u.value.severity !== 'critical');
const reason = computed(() => (u.value.severity === 'critical' ? reasonOf(u.value, reasons.value) : why.value.trim()));
const changed = computed(() => u.value.severity && (u.value.severity !== props.note.severity || (u.value.severity === 'critical' && !!reason.value && reason.value !== props.note.severity_reason)));
const ok = computed(() => changed.value && (!!reason.value || (u.value.severity !== 'critical' && !lowering.value)));
async function open() {
  u.value = { severity: props.note.severity, picks: [], text: '' }; why.value = ''; show.value = true;
  if (props.canChange && !reasons.value.length) try { reasons.value = (await api.get('/repair-problems', { active: 1, limit: 500 })).rows.filter((x) => x.kind === 'unsafe' && x.is_active); } catch (e) { app.fail(e); }
}
async function save() {
  if (!ok.value || busy.value) return;
  busy.value = true;
  try { emit('changed', await api.post(`/job-notes/${props.note.id}/urgency`, { severity: u.value.severity, severity_reason: reason.value || undefined })); show.value = false; app.ok(t('urg.saved')); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <div class="fi">
    <button v-if="note.severity || canChange" type="button" class="sv" :class="`tone-${urgencyOf(note.severity)?.tone || 'neutral'}`" data-testid="finding-urgency" :aria-label="`${$t('tw.severity')}: ${note.severity ? $t(`urg.${note.severity}`) : '–'}`" @click="open"><v-icon :icon="urgencyOf(note.severity)?.icon || 'mdi-help-circle-outline'" size="16" /> {{ note.severity ? $t(`urg.${note.severity}`) : $t('urg.set') }}<v-icon icon="mdi-chevron-right" size="16" /></button>
    <div v-if="note.stage" class="small muted" data-testid="finding-stage"><v-icon icon="mdi-map-marker-outline" size="14" /> {{ $t(`fd.stage.${note.stage}`) }}</div>
    <div v-if="note.severity_reason" class="small text-error">{{ note.severity_reason }}</div>
    <div v-if="note.observed && note.observed !== note.text" class="small">{{ $t('fd.observed') }}: {{ note.observed }}</div>
    <div v-for="m in meta" :key="m" class="small muted">{{ m }}</div>
    <div v-if="parts.length" class="small" data-testid="finding-part-list">
      <div class="muted">{{ $t('tw.suggestPart') }} ({{ parts.length }})</div>
      <div v-for="p in allParts ? parts : parts.slice(0, 3)" :key="p.id">• {{ p.product?.name || '–' }} × {{ p.qty }}</div>
      <v-btn v-if="parts.length > 3" variant="text" height="40" class="px-2" @click="allParts = !allParts">{{ allParts ? $t('jn.less') : $t('jn.more', { n: parts.length - 3 }) }}</v-btn>
    </div>
    <div v-if="photos.length" class="ph"><a v-for="(p, i) in photos" :key="p" :href="p" target="_blank" rel="noopener"><img :src="p" :alt="`${$t('fd.photo')} ${i + 1}`" loading="lazy"></a></div>

    <v-dialog v-model="show" max-width="560" :fullscreen="$vuetify.display.xs" scrollable>
      <v-card data-testid="urgency-dlg">
        <v-card-title class="h">{{ $t('tw.severity') }}<div class="muted small">{{ note.text }}</div></v-card-title>
        <v-card-text class="bd">
          <template v-if="canChange">
            <UrgencyPick v-model="u" :reasons="reasons" />
            <v-text-field v-if="u.severity && u.severity !== 'critical' && u.severity !== note.severity" v-model="why" :label="lowering ? `${$t('urg.whySafe')} *` : $t('urg.whyChange')" maxlength="200" hide-details data-testid="urg-why" />
          </template>
          <div>
            <div class="lb">{{ $t('urg.history') }}</div>
            <div v-if="!log.length" class="small muted">{{ $t('urg.noHistory') }}</div>
            <div v-for="h in log" :key="h.id" class="hs" data-testid="urg-log"><b>{{ h.from_level ? `${$t(`urg.${h.from_level}`)} → ` : '' }}{{ $t(`urg.${h.to_level}`) }}</b><div v-if="h.reason" class="small">{{ h.reason }}</div><div class="small muted">{{ h.user?.full_name || '–' }} · {{ dateTime(h.created_at || h.createdAt) }}</div></div>
          </div>
        </v-card-text>
        <v-card-actions class="f"><v-spacer /><v-btn variant="text" height="48" @click="show = false">{{ $t('c.close') }}</v-btn><v-btn v-if="canChange" variant="flat" color="primary" height="48" :disabled="!ok" :loading="busy" data-testid="urg-save" @click="save">{{ $t('c.save') }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.fi { display: grid; gap: 4px; justify-items: start; margin-top: 4px; min-width: 0; overflow-wrap: anywhere; }
.small { font-size: var(--fs-xs); font-weight: 400; }
.sv { min-height: 40px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; gap: 4px; }
.sv:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.ph { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.ph img { width: 72px; height: 56px; object-fit: cover; border-radius: var(--r-sm); display: block; }
.h { white-space: normal; padding: var(--sp-4) var(--sp-4) var(--sp-2); font-size: var(--fs-lg); }
.bd { display: flex; flex-direction: column; gap: var(--sp-4); padding: var(--sp-2) var(--sp-4) var(--sp-4) !important; }
.lb { font-weight: 700; margin-bottom: var(--sp-1); }
.hs { padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.f { padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--c-border); }
</style>
