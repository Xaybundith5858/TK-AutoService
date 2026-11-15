<script setup>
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
    error.value = e.code === 'INVALID_LOGIN' ? t('err.INVALID_LOGIN') : e.code === 'NETWORK' ? t('err.NETWORK') : e.message;
  } finally { busy.value = false; }
}
</script>

<template>
  <div class="wrap">
    <div class="panel">
      <div class="brand">
        <div class="mark">TK</div>
        <div>
          <div class="name">TK Auto Service</div>
          <div class="muted sub">{{ $t('auth.tagline') }}</div>
        </div>
      </div>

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
</template>

<style scoped>
.wrap { min-height: 100vh; display: grid; place-items: center; padding: var(--sp-4); background: radial-gradient(1200px 600px at 50% -10%, rgba(240, 122, 51, 0.10), transparent 60%), var(--c-bg); }
.panel { width: 100%; max-width: 400px; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: 16px; padding: var(--sp-8); box-shadow: var(--shadow-overlay); }
.brand { display: flex; align-items: center; gap: var(--sp-3); margin-bottom: var(--sp-6); }
.mark {
  width: 44px; height: 44px; border-radius: var(--r-sm); background: var(--c-primary); color: #fff; display: grid; place-items: center;
  font-weight: 700; font-size: var(--fs-md); border-radius: 12px;
}
.name { font-size: var(--fs-lg); font-weight: 700; line-height: 1.2; }
.sub { font-size: var(--fs-xs); }
.langs { display: flex; justify-content: center; gap: var(--sp-4); margin-top: var(--sp-6); }
.langs button { font-size: var(--fs-xs); color: var(--c-muted); padding: var(--sp-1) var(--sp-2); border-radius: var(--r-sm); }
.langs button:hover, .langs button:focus-visible { color: var(--c-text); background: var(--c-bg); }
.langs button.on { color: var(--c-primary); font-weight: 600; }
</style>
