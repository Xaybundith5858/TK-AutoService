<script setup>
// ศูนย์ช่วยเหลือ (Help Center) — ค้นหา, เลือกตามหมวด, ก่อนหน้า/ถัดไป, ดาวน์โหลด PDF, พิมพ์ · 3 ภาษาตามภาษาที่เลือก
// เนื้อหาบทความ: src/help/content/*.js · PDF สร้างด้วย tools/docs/manuals.mjs → public/help/pdf/
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import PageHeader from '../components/PageHeader.vue';
import HelpArticle from '../components/help/HelpArticle.vue';
import { L, MODULES, ORDER, PDF_BASE, loadArticles, manualOf, moduleOf } from '../help';

const props = defineProps({ id: { type: String, default: '' } });
const router = useRouter();
const { locale } = useI18n();
const articles = ref(null);
const error = ref('');
const q = ref('');
onMounted(async () => {
  try { articles.value = await loadArticles(); } catch (e) { error.value = String(e?.message || e); }
});

const T = {
  title: { lo: 'ສູນຊ່ວຍເຫຼືອ', th: 'ศูนย์ช่วยเหลือ', en: 'Help Center' },
  sub: { lo: 'ວິທີໃຊ້ TK Auto Service ເປັນຂັ້ນຕອນ ພ້ອມຮູບໜ້າຈໍຈິງ', th: 'วิธีใช้ TK Auto Service ทีละขั้นตอน พร้อมภาพหน้าจอจริง', en: 'Step-by-step guides for TK Auto Service with real screenshots' },
  search: { lo: 'ຄົ້ນຫາວິທີໃຊ້ ເຊັ່ນ ຮັບເງິນ, ຄືນສິນຄ້າ, ປິດຍອດ', th: 'ค้นหาวิธีใช้ เช่น รับเงิน, คืนสินค้า, ปิดยอด', en: 'Search, e.g. take payment, return, daily close' },
  none: { lo: 'ບໍ່ພົບບົດຄວາມ', th: 'ไม่พบบทความ', en: 'No articles found' },
  results: { lo: 'ຜົນການຄົ້ນຫາ', th: 'ผลการค้นหา', en: 'Search results' },
  prev: { lo: 'ກ່ອນໜ້າ', th: 'ก่อนหน้า', en: 'Previous' },
  next: { lo: 'ຕໍ່ໄປ', th: 'ถัดไป', en: 'Next' },
  home: { lo: 'ທຸກຫົວຂໍ້', th: 'ทุกหัวข้อ', en: 'All topics' },
  pdf: { lo: 'ດາວໂຫລດ PDF', th: 'ดาวน์โหลด PDF', en: 'Download PDF' },
  pdfAll: { lo: 'ຄູ່ມືສະບັບເຕັມ (PDF)', th: 'คู่มือฉบับเต็ม (PDF)', en: 'Complete manual (PDF)' },
  modules: { lo: 'ໝວດ', th: 'หมวด', en: 'Sections' },
  print: { lo: 'ພິມບົດນີ້', th: 'พิมพ์บทนี้', en: 'Print this article' },
  tips: { lo: 'ກົດ (?) ຢູ່ແຖບດ້ານເທິງ ຫຼື F1 ໃນທຸກໜ້າ ເພື່ອເປີດວິທີໃຊ້ຂອງໜ້ານັ້ນ', th: 'กด (?) ที่แถบด้านบน หรือ F1 ในทุกหน้า เพื่อเปิดวิธีใช้ของหน้านั้น', en: 'Press (?) in the top bar or F1 on any page to open help for that page' },
  articles: { lo: 'ບົດຄວາມ', th: 'บทความ', en: 'articles' },
};
const tt = (k) => L(T[k], locale.value);

const article = computed(() => (props.id && articles.value ? articles.value[props.id] : null));
const titles = computed(() => Object.fromEntries(Object.values(articles.value || {}).map((a) => [a.id, a.title])));
const idx = computed(() => ORDER.indexOf(props.id));
const prevId = computed(() => (idx.value > 0 ? ORDER[idx.value - 1] : null));
const nextId = computed(() => (idx.value >= 0 && idx.value < ORDER.length - 1 ? ORDER[idx.value + 1] : null));
const currentModule = computed(() => (props.id ? moduleOf(props.id) : null));

// PDF: ลาว = คู่มือรายหมวด · ไทย/อังกฤษ = คู่มือฉบับเต็มภาษานั้น
const jumpTo = (id) => { const el = document.getElementById(`mod-${id}`); el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); el?.querySelector('.mod-item')?.focus({ preventScroll: true }); };
const fullPdf = (lc) => `${PDF_BASE}/${lc}/TK-AutoService-Manual-${lc}.pdf`;
const pdfFor = (id) => {
  if (locale.value !== 'lo') return fullPdf(locale.value);
  const m = manualOf(id);
  return m ? `${PDF_BASE}/lo/${m.id}.pdf` : fullPdf('lo');
};

// ค้นหา: ข้อความทุกส่วนของบทความ ภาษาปัจจุบัน + ลาว + อังกฤษ · ชื่อเรื่องได้คะแนนมากกว่า
function textOf(a, lc) {
  const parts = [a.title, a.summary, a.when, a.result, ...(a.steps || []), ...(a.rules || []), ...(a.mistakes || []),
    ...(a.fields || []).flatMap((f) => [f.name, f.desc]), ...(a.buttons || []).flatMap((b) => [b.name, b.desc]), ...(a.keywords ? [a.keywords] : [])];
  return parts.map((p) => L(p, lc)).join(' ').toLowerCase();
}
const index = computed(() => Object.values(articles.value || {}).map((a) => ({
  a, title: ['lo', 'th', 'en'].map((lc) => L(a.title, lc).toLowerCase()).join(' '), body: ['lo', 'th', 'en'].map((lc) => textOf(a, lc)).join(' '),
})));
const results = computed(() => {
  const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return index.value
    .map((x) => ({ a: x.a, score: words.reduce((s, w) => s + (x.title.includes(w) ? 5 : 0) + (x.body.includes(w) ? 1 : 0), 0), all: words.every((w) => x.body.includes(w) || x.title.includes(w)) }))
    .filter((x) => x.all).sort((p, n) => n.score - p.score).map((x) => x.a);
});

function open(id) { q.value = ''; router.push(`/help/${id}`); }
watch(() => props.id, () => window.scrollTo({ top: 0 }));
function print() { window.print(); }
</script>

<template>
  <div class="page help-page">
    <PageHeader :title="tt('title')" :subtitle="tt('sub')" :back="props.id ? '/help' : null">
      <template v-if="article">
        <v-btn variant="tonal" prepend-icon="mdi-file-pdf-box" :href="pdfFor(article.id)" target="_blank" rel="noopener">{{ tt('pdf') }}</v-btn>
        <v-btn variant="text" prepend-icon="mdi-printer-outline" @click="print">{{ tt('print') }}</v-btn>
      </template>
      <v-btn v-else variant="tonal" prepend-icon="mdi-file-pdf-box" :href="fullPdf(locale)" target="_blank" rel="noopener">{{ tt('pdfAll') }}</v-btn>
    </PageHeader>

    <div class="help-layout">
      <aside class="help-nav card no-print">
        <div class="help-search">
          <v-text-field v-model="q" :placeholder="tt('search')" prepend-inner-icon="mdi-magnify" density="comfortable" variant="outlined" hide-details clearable :aria-label="tt('search')" />
        </div>
        <nav class="help-toc" :aria-label="tt('home')">
          <router-link to="/help" class="toc-home" :class="{ on: !props.id }"><v-icon icon="mdi-home-outline" size="18" />{{ tt('home') }}</router-link>
          <div v-for="m in MODULES" :key="m.id" class="toc-group">
            <div class="toc-title"><v-icon :icon="m.icon" size="16" />{{ L(m.title, locale) }}</div>
            <router-link v-for="id in m.articles" :key="id" :to="`/help/${id}`" class="toc-item" :class="{ on: props.id === id }">
              {{ titles[id] ? L(titles[id], locale) : id }}
            </router-link>
          </div>
        </nav>
      </aside>

      <main class="help-main">
        <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>

        <section v-if="q.trim()" class="card card-pad-lg">
          <h2 class="sec-title">{{ tt('results') }} ({{ results.length }})</h2>
          <p v-if="!results.length" class="muted">{{ tt('none') }}</p>
          <button v-for="a in results" :key="a.id" type="button" class="result" @click="open(a.id)">
            <b>{{ L(a.title, locale) }}</b>
            <span class="muted">{{ L(moduleOf(a.id)?.title, locale) }} · {{ L(a.summary, locale).replace(/\[\[[\w.]+\]\]|\*\*/g, '') }}</span>
          </button>
        </section>

        <template v-else-if="article">
          <div class="crumb muted no-print">{{ L(currentModule?.title, locale) }}</div>
          <div class="card card-pad-lg">
            <HelpArticle :article="article" :titles="titles" @open="open" />
          </div>
          <div class="pager no-print">
            <v-btn v-if="prevId" variant="outlined" prepend-icon="mdi-chevron-left" @click="open(prevId)">
              <span class="pager-txt"><small>{{ tt('prev') }}</small>{{ L(titles[prevId], locale) }}</span>
            </v-btn>
            <v-spacer />
            <v-btn v-if="nextId" variant="outlined" append-icon="mdi-chevron-right" @click="open(nextId)">
              <span class="pager-txt"><small>{{ tt('next') }}</small>{{ L(titles[nextId], locale) }}</span>
            </v-btn>
          </div>
        </template>

        <template v-else-if="articles">
          <div class="tip card">{{ tt('tips') }}</div>
          <!-- มือถือ: ไปหมวดได้ทันที (หน้ายาว 28 บทความ) — แถวเดียวเลื่อนข้าง -->
          <nav class="mod-jump no-print" :aria-label="tt('modules')">
            <button v-for="m in MODULES" :key="m.id" type="button" class="jump-chip" @click="jumpTo(m.id)"><v-icon :icon="m.icon" size="16" />{{ L(m.title, locale) }}</button>
          </nav>
          <div class="help-modules">
            <section v-for="m in MODULES" :id="`mod-${m.id}`" :key="m.id" class="card card-pad-lg mod">
              <h2 class="mod-title"><span class="mod-icon"><v-icon :icon="m.icon" size="20" /></span>{{ L(m.title, locale) }}
                <small class="muted">{{ m.articles.length }} {{ tt('articles') }}</small></h2>
              <button v-for="id in m.articles" :key="id" type="button" class="mod-item" @click="open(id)">
                <v-icon :icon="articles[id]?.icon || 'mdi-file-document-outline'" size="18" />
                <span><b>{{ L(titles[id], locale) }}</b><small class="muted">{{ L(articles[id]?.summary, locale).replace(/\[\[[\w.]+\]\]|\*\*/g, '') }}</small></span>
              </button>
            </section>
          </div>
          <div class="pdfs card card-pad-lg no-print">
            <b>{{ tt('pdfAll') }}:</b>
            <v-btn v-for="lc in ['lo', 'th', 'en']" :key="lc" size="small" variant="tonal" prepend-icon="mdi-file-pdf-box" :href="fullPdf(lc)" target="_blank" rel="noopener">
              {{ { lo: 'ລາວ', th: 'ไทย', en: 'English' }[lc] }}
            </v-btn>
          </div>
        </template>
        <v-skeleton-loader v-else type="article, article" />
      </main>
    </div>
  </div>
</template>

<style scoped>
.help-layout { display: grid; grid-template-columns: 290px minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.help-nav { position: sticky; top: 76px; max-height: calc(100vh - 92px); overflow: auto; padding: var(--sp-3); }
.help-search { margin-bottom: var(--sp-3); }
.help-toc { display: flex; flex-direction: column; gap: 2px; font-size: var(--fs-sm); }
.toc-home, .toc-item { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: var(--r-sm); color: var(--c-text); text-decoration: none; line-height: 1.55; }
.toc-item { padding-left: 32px; }
.toc-home:hover, .toc-item:hover { background: var(--c-hover); }
.toc-home.on, .toc-item.on { background: var(--c-primary-soft); color: var(--c-primary-text); font-weight: 600; }
.toc-group { margin-top: var(--sp-2); }
.toc-title { display: flex; align-items: center; gap: 8px; padding: 4px 10px; font-weight: 700; font-size: var(--fs-xs); color: var(--c-muted); }
.help-main { min-width: 0; display: flex; flex-direction: column; gap: var(--sp-4); }
.crumb { font-size: var(--fs-xs); }
.tip { padding: var(--sp-3) var(--sp-4); background: var(--c-info-soft); border-color: transparent; font-size: var(--fs-sm); }
.help-modules { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: var(--sp-4); align-items: start; } /* การ์ดสูงตามเนื้อหา ไม่ยืดเป็นกล่องว่าง */
.mod { scroll-margin-top: 76px; }
.mod-jump { display: none; }
.mod-title { display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 700; margin: 0 0 var(--sp-2); }
.mod-title small { margin-left: auto; font-weight: 400; font-size: var(--fs-xs); }
.mod-icon { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: var(--c-steel-soft); color: var(--c-text); }
.mod-item, .result { display: flex; gap: 10px; width: 100%; text-align: left; padding: 8px 6px; border-radius: var(--r-sm); color: var(--c-text); align-items: flex-start; line-height: 1.6; }
.mod-item .v-icon { margin-top: 3px; color: var(--c-steel); }
.mod-item span, .result { flex-direction: column; display: flex; }
.mod-item small, .result .muted { font-size: var(--fs-xs); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mod-item:hover, .result:hover { background: var(--c-hover); }
.result { border-bottom: 1px solid var(--c-border); }
.sec-title { font-size: 17px; margin: 0 0 var(--sp-3); }
.pager { display: flex; gap: var(--sp-3); }
.pager .v-btn { height: auto !important; padding-top: 8px; padding-bottom: 8px; max-width: 48%; }
.pager-txt { display: flex; flex-direction: column; align-items: flex-start; white-space: normal; text-align: left; line-height: 1.5; text-transform: none; letter-spacing: 0; }
.pager-txt small { color: var(--c-muted); }
.pdfs { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
@media (max-width: 960px) {
  .help-layout { grid-template-columns: 1fr; }
  .help-nav { position: static; max-height: none; }
  .help-toc { display: none; }
  .help-modules { grid-template-columns: 1fr; }
  .mod-jump { display: flex; gap: var(--sp-2); overflow-x: auto; scrollbar-width: none; -webkit-mask-image: linear-gradient(90deg, #000 85%, transparent); mask-image: linear-gradient(90deg, #000 85%, transparent); padding-right: var(--sp-6); }
  .mod-jump::-webkit-scrollbar { display: none; }
  .jump-chip { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 var(--sp-3); border: 1px solid var(--c-border); border-radius: 999px; background: var(--c-surface); color: var(--c-text); font-size: var(--fs-sm); white-space: nowrap; }
  .jump-chip:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
  .pdfs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .pdfs > b { grid-column: 1 / -1; }
  .pdfs .v-btn { min-height: 40px; }
}
@media print {
  .help-layout { display: block; }
  .card { border: none !important; box-shadow: none !important; padding: 0 !important; }
}
</style>
