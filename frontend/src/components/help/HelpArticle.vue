<script setup>
// One help article — used by the (?) drawer (compact) and the Help Center page.
// Text markup (content files): [[dict.key]] = the real UI label in the current language (bold), **bold**, `code`.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { L, SCREEN_BASE } from '../../help';

const props = defineProps({ article: { type: Object, required: true }, compact: { type: Boolean, default: false }, titles: { type: Object, default: () => ({}) } });
const emit = defineEmits(['open']);
const { t, te, locale } = useI18n();

// ป้ายที่มีช่องแทนค่า เช่น "ขั้นต่อไป: {s}" → "ขั้นต่อไป: …" (เหมือน tools/docs/manuals.mjs)
const LABEL_ARGS = { n: '…', s: '…', mm: '80' };
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function rich(v) {
  return esc(L(v, locale.value))
    .replace(/\[\[([\w.]+)\]\]/g, (_, k) => `<b class="ui">${esc(te(k) ? t(k, LABEL_ARGS) : k)}</b>`)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}
const a = computed(() => props.article);
const label = (x) => (x.k ? (te(x.k) ? t(x.k) : x.k) : L(x.name, locale.value));
const H = {
  when: { lo: 'ໃຊ້ເມື່ອໃດ', th: 'ใช้เมื่อไร', en: 'When to use' },
  who: { lo: 'ໃຜໃຊ້ໄດ້', th: 'ใครใช้ได้', en: 'Who can use it' },
  steps: { lo: 'ຂັ້ນຕອນ', th: 'ขั้นตอน', en: 'Steps' },
  shots: { lo: 'ໜ້າຈໍຕົວຢ່າງ', th: 'ภาพหน้าจอ', en: 'Screen' },
  fields: { lo: 'ຊ່ອງຂໍ້ມູນ', th: 'ช่องข้อมูล', en: 'Fields' },
  buttons: { lo: 'ປຸ່ມ', th: 'ปุ่ม', en: 'Buttons' },
  result: { lo: 'ຜົນທີ່ໄດ້', th: 'ผลที่ได้', en: 'Expected result' },
  rules: { lo: 'ກົດຂອງຮ້ານ ແລະ ຂໍ້ຄວນລະວັງ', th: 'กฎของร้านและข้อควรระวัง', en: 'Business rules & warnings' },
  mistakes: { lo: 'ຂໍ້ຜິດພາດທີ່ພົບເລື້ອຍ', th: 'ข้อผิดพลาดที่พบบ่อย', en: 'Common mistakes' },
  related: { lo: 'ບົດຄວາມທີ່ກ່ຽວຂ້ອງ', th: 'บทความที่เกี่ยวข้อง', en: 'Related articles' },
  name: { lo: 'ຊື່', th: 'ชื่อ', en: 'Name' },
  desc: { lo: 'ຄວາມໝາຍ', th: 'ความหมาย', en: 'Meaning' },
};
const h = (k) => L(H[k], locale.value);
</script>

<template>
  <article class="help-article" :class="{ compact }">
    <header class="ha-head">
      <h2 :id="`ha-${a.id}`">{{ L(a.title, locale) }}</h2>
      <p class="ha-summary" v-html="rich(a.summary)" />
      <div v-if="a.roles?.length" class="ha-roles" :aria-label="h('who')">
        <span class="muted">{{ h('who') }}:</span>
        <span v-for="r in a.roles" :key="r" class="ha-chip">{{ $t(`role.${r}`) }}</span>
      </div>
    </header>

    <section v-if="a.when" class="ha-sec">
      <h3><v-icon icon="mdi-clock-outline" size="18" />{{ h('when') }}</h3>
      <p v-html="rich(a.when)" />
    </section>

    <section v-if="a.steps?.length" class="ha-sec">
      <h3><v-icon icon="mdi-format-list-numbered" size="18" />{{ h('steps') }}</h3>
      <ol class="ha-steps"><li v-for="(s, i) in a.steps" :key="i" v-html="rich(s)" /></ol>
    </section>

    <section v-for="s in a.shots || []" :key="s.src" class="ha-sec ha-shot">
      <figure>
        <a :href="`${SCREEN_BASE}/${s.src}.jpg`" target="_blank" rel="noopener">
          <img :src="`${SCREEN_BASE}/${s.src}.jpg`" :alt="L(s.caption, locale)" loading="lazy">
        </a>
        <figcaption>{{ L(s.caption, locale) }}</figcaption>
      </figure>
      <ol v-if="s.marks?.length" class="ha-marks">
        <li v-for="(m, i) in s.marks" :key="i"><span class="ha-dot">{{ i + 1 }}</span><span v-html="rich(m)" /></li>
      </ol>
    </section>

    <section v-if="a.fields?.length" class="ha-sec">
      <h3><v-icon icon="mdi-form-textbox" size="18" />{{ h('fields') }}</h3>
      <table class="ha-table">
        <thead><tr><th>{{ h('name') }}</th><th>{{ h('desc') }}</th></tr></thead>
        <tbody><tr v-for="(f, i) in a.fields" :key="i"><td><b>{{ label(f) }}</b></td><td v-html="rich(f.desc)" /></tr></tbody>
      </table>
    </section>

    <section v-if="a.buttons?.length" class="ha-sec">
      <h3><v-icon icon="mdi-gesture-tap-button" size="18" />{{ h('buttons') }}</h3>
      <table class="ha-table">
        <thead><tr><th>{{ h('name') }}</th><th>{{ h('desc') }}</th></tr></thead>
        <tbody><tr v-for="(b, i) in a.buttons" :key="i"><td><b>{{ label(b) }}</b></td><td v-html="rich(b.desc)" /></tr></tbody>
      </table>
    </section>

    <section v-if="a.result" class="ha-sec">
      <h3><v-icon icon="mdi-check-circle-outline" size="18" />{{ h('result') }}</h3>
      <p class="ha-result" v-html="rich(a.result)" />
    </section>

    <section v-if="a.rules?.length" class="ha-sec">
      <h3><v-icon icon="mdi-alert-outline" size="18" />{{ h('rules') }}</h3>
      <ul class="ha-callout warn"><li v-for="(r, i) in a.rules" :key="i" v-html="rich(r)" /></ul>
    </section>

    <section v-if="a.mistakes?.length" class="ha-sec">
      <h3><v-icon icon="mdi-lightbulb-on-outline" size="18" />{{ h('mistakes') }}</h3>
      <ul class="ha-callout tip"><li v-for="(m, i) in a.mistakes" :key="i" v-html="rich(m)" /></ul>
    </section>

    <section v-if="a.related?.length" class="ha-sec no-print">
      <h3><v-icon icon="mdi-link-variant" size="18" />{{ h('related') }}</h3>
      <div class="ha-related">
        <button v-for="r in a.related" :key="r" type="button" class="ha-link" @click="emit('open', r)">
          <v-icon icon="mdi-file-document-outline" size="16" />{{ titles[r] ? L(titles[r], locale) : r }}
        </button>
      </div>
    </section>
  </article>
</template>

<style scoped>
.help-article { line-height: 1.8; color: var(--c-text); }
.ha-head h2 { font-size: 22px; font-weight: 700; margin: 0 0 var(--sp-2); line-height: 1.4; }
.compact .ha-head h2 { font-size: 19px; }
.ha-summary { margin: 0 0 var(--sp-3); color: var(--c-text-2, var(--c-text)); }
.ha-roles { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: var(--fs-sm); }
.ha-chip { padding: 1px 10px; border-radius: 999px; background: var(--c-surface-2); border: 1px solid var(--c-border); font-size: var(--fs-xs); }
.ha-sec { margin-top: var(--sp-5); }
.ha-sec h3 { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 700; margin: 0 0 var(--sp-2); }
.ha-sec h3 .v-icon { color: var(--c-primary); }
.ha-sec p { margin: 0; }
.ha-steps { padding-left: 1.5em; margin: 0; }
.ha-steps li { margin-bottom: 6px; padding-left: 2px; }
.ha-steps li::marker { font-weight: 700; color: var(--c-primary-text, var(--c-primary)); }
figure { margin: 0; border: 1px solid var(--c-border); border-radius: var(--r-md, 10px); overflow: hidden; background: var(--c-surface-2); }
figure img { display: block; width: 100%; height: auto; }
figcaption { padding: 6px 12px; font-size: var(--fs-xs); color: var(--c-muted, inherit); border-top: 1px solid var(--c-border); background: var(--c-surface); }
.ha-marks { list-style: none; padding: 0; margin: var(--sp-2) 0 0; display: grid; gap: 4px; font-size: var(--fs-sm); }
.ha-marks li { display: flex; gap: 8px; align-items: flex-start; }
.ha-dot { flex: 0 0 22px; height: 22px; border-radius: 50%; background: var(--c-primary-fill); color: var(--c-on-primary); font: 700 12px/22px Arial, sans-serif; text-align: center; margin-top: 3px; }
.ha-table { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); }
.ha-table th, .ha-table td { text-align: left; vertical-align: top; padding: 7px 10px; border-bottom: 1px solid var(--c-border); }
.ha-table th { font-weight: 600; background: var(--c-surface-2); }
.ha-table td:first-child { width: 34%; }
.ha-result { padding: var(--sp-3) var(--sp-4); border-radius: var(--r-sm); background: var(--c-success-soft, var(--c-surface-2)); }
.ha-callout { margin: 0; padding: var(--sp-3) var(--sp-4) var(--sp-3) calc(var(--sp-4) + 1.2em); border-radius: var(--r-sm); border: 1px solid var(--c-border); font-size: var(--fs-sm); }
.ha-callout li { margin-bottom: 4px; }
.ha-callout.warn { background: var(--c-warning-soft, var(--c-surface-2)); }
.ha-callout.tip { background: var(--c-info-soft); }
.ha-related { display: flex; flex-wrap: wrap; gap: 8px; }
.ha-link { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 1px solid var(--c-border); border-radius: 999px; font-size: var(--fs-sm); color: var(--c-primary-text, var(--c-primary)); background: var(--c-surface); }
.ha-link:hover { background: var(--c-hover); }
:deep(b.ui) { color: var(--c-primary-text, var(--c-primary)); }
:deep(code) { font-family: ui-monospace, Consolas, monospace; font-size: .88em; padding: 1px 6px; border-radius: 4px; background: var(--c-surface-2); }
@media print {
  .ha-sec { break-inside: avoid; }
  figure { break-inside: avoid; }
}
</style>
