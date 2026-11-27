<script setup>
// (?) in the top bar: opens the article for the current page in a side drawer (F1 too). No article → opens the Help Center.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import HelpArticle from './HelpArticle.vue';
import { articleIdFor, loadArticles, L } from '../../help';

const route = useRoute();
const router = useRouter();
const { locale } = useI18n();
const { smAndDown } = useDisplay();
const open = ref(false);
const articles = ref(null);
const currentId = ref(null);
const pageId = computed(() => articleIdFor(route));
const article = computed(() => articles.value?.[currentId.value] || null);
const titles = computed(() => Object.fromEntries(Object.values(articles.value || {}).map((a) => [a.id, a.title])));
const T = {
  help: { lo: 'ວິທີໃຊ້ໜ້ານີ້', th: 'วิธีใช้หน้านี้', en: 'Help for this page' },
  center: { lo: 'ເປີດສູນຊ່ວຍເຫຼືອ', th: 'เปิดศูนย์ช่วยเหลือ', en: 'Open Help Center' },
  close: { lo: 'ປິດ', th: 'ปิด', en: 'Close' },
};

async function show() {
  if (!pageId.value) { router.push('/help'); return; }
  articles.value = await loadArticles();
  currentId.value = pageId.value;
  open.value = true;
}
function openFull() { open.value = false; router.push(`/help/${currentId.value}`); }
watch(() => route.fullPath, () => { open.value = false; });
const onKey = (e) => { if (e.key === 'F1') { e.preventDefault(); show(); } };
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <v-btn
    data-help-btn icon="mdi-help-circle-outline" variant="text" size="small"
    :aria-label="L(T.help, locale)" :title="`${L(T.help, locale)} (F1)`" @click="show"
  />
  <!-- outside the top bar: its backdrop/transform makes it the containing block, which squashed this fixed drawer to 0px -->
  <Teleport to=".v-application">
  <v-navigation-drawer
    v-model="open" location="right" temporary :width="smAndDown ? 360 : 560" class="help-drawer"
    :aria-label="L(T.help, locale)"
  >
    <div class="hd-bar">
      <v-icon icon="mdi-help-circle-outline" color="primary" />
      <b>{{ L(T.help, locale) }}</b>
      <v-spacer />
      <v-btn size="small" variant="tonal" prepend-icon="mdi-open-in-new" @click="openFull">{{ L(T.center, locale) }}</v-btn>
      <v-btn size="small" variant="text" icon="mdi-close" :aria-label="L(T.close, locale)" @click="open = false" />
    </div>
    <div v-if="article" class="hd-body">
      <HelpArticle :article="article" :titles="titles" compact @open="(id) => (currentId = id)" />
    </div>
  </v-navigation-drawer>
  </Teleport>
</template>

<style scoped>
.hd-bar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4); border-bottom: 1px solid var(--c-border); background: var(--c-surface); }
.hd-body { padding: var(--sp-4) var(--sp-5) var(--sp-8); }
</style>
