<script setup>
import { LOGO } from '../utils/brand';
import { ref } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { setLocale, LOCALES } from '../i18n';

const app = useApp();
const router = useRouter();
const route = useRoute();
const { locale, t } = useI18n();

const username = ref('');
const password = ref('');
const show = ref(false);
const busy = ref(false);
const error = ref('');

async function submit() {
  if (!username.value || !password.value) return;
  busy.value = true;
  error.value = '';
  try {
    await app.login(username.value.trim(), password.value);
    router.push(typeof route.query.next === 'string' ? route.query.next : '/');
  } catch (e) {
    error.value = e.code === 'INVALID_LOGIN' ? t('err.INVALID_LOGIN') : app.errText(e);
  } finally { busy.value = false; }
}
</script>

<template>
  <div class="wrap">
    <div class="panel">
      <div class="head">
        <span class="tk-logo mark"><img :src="LOGO" alt="TK Offroad" width="120" height="120" /></span>
        <div class="name">TK <span class="r">OFFROAD</span></div>
        <div class="sub">{{ $t('auth.tagline') }}</div>
      </div>

      <div class="body">
        <v-form class="d-flex flex-column ga-4" @submit.prevent="submit">
          <v-text-field v-model="username" :label="$t('auth.username')" autocomplete="username" autofocus prepend-inner-icon="mdi-account-outline" />
          <v-text-field
            v-model="password" :label="$t('auth.password')" :type="show ? 'text' : 'password'" autocomplete="current-password"
            prepend-inner-icon="mdi-lock-outline" :append-inner-icon="show ? 'mdi-eye-off-outline' : 'mdi-eye-outline'" @click:append-inner="show = !show"
          />
          <v-alert v-if="error" type="error" variant="tonal" density="compact" :text="error" />
          <v-btn variant="flat" type="submit" color="primary" size="large" block :loading="busy" :disabled="!username || !password">{{ $t('auth.login') }}</v-btn>
        </v-form>

        <div class="langs">
          <button v-for="l in LOCALES" :key="l.code" type="button" :class="{ on: l.code === locale }" @click="setLocale(l.code)">{{ l.name }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wrap { min-height: 100vh; display: grid; place-items: center; padding: var(--sp-4); background: var(--c-bg); }
.panel { width: 100%; max-width: 410px; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r-md); overflow: hidden; box-shadow: var(--shadow-overlay); }
/* หัวคาร์บอนทั้งสองธีม: โลโก้เด่นเสมอ + เส้นแดงบางเป็นเอกลักษณ์ */
.head { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--sp-1); padding: var(--sp-6) var(--sp-6) var(--sp-5); background: var(--brand-carbon); border-bottom: 3px solid var(--c-primary-fill); }
.mark { width: 120px; height: 120px; background: transparent; margin-bottom: var(--sp-2); }
.name { font-size: 22px; font-weight: 800; line-height: 1.2; color: var(--c-side-text); }
.name .r { color: var(--c-side-accent); }
.sub { font-size: var(--fs-xs); color: var(--c-side-muted); }
.body { padding: var(--sp-6); }
.langs { display: flex; justify-content: center; gap: var(--sp-4); margin-top: var(--sp-5); }
.langs button { font-size: var(--fs-xs); color: var(--c-muted); padding: var(--sp-1) var(--sp-2); border-radius: var(--r-sm); }
.langs button:hover, .langs button:focus-visible { color: var(--c-text); background: var(--c-hover); }
.langs button.on { color: var(--c-primary-text); font-weight: 700; }
@media (max-width: 480px) { .body { padding: var(--sp-5); } .mark { width: 96px; height: 96px; } }
</style>
