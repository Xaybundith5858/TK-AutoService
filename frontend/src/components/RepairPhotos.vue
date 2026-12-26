<script setup>
// รูปของงานซ่อมหนึ่งชุด (ตอนรับรถ / หลังซ่อม) — แยกการ์ดเพื่อวางตามลำดับงานจริง (C80)
import { computed } from 'vue';

const props = defineProps({
  job: { type: Object, required: true }, kind: { type: String, required: true },
  canAdd: Boolean, canRemove: Boolean, loading: Boolean,
});
defineEmits(['upload', 'remove']);
const photos = computed(() => (props.job.photos || []).filter((p) => p.kind === props.kind));
</script>

<template>
  <section class="card card-pad" :data-testid="`photos-${kind}`">
    <div class="d-flex align-center mb-2">
      <div class="section-title mb-0">{{ $t({ before: 'rp.photosBefore', during: 'rp.photosDuring', after: 'rp.photosAfter' }[kind]) }}</div><v-spacer />
      <v-btn v-if="canAdd" tag="label" variant="text" size="small" color="primary" prepend-icon="mdi-camera-plus-outline" :loading="loading">
        {{ $t('job.addPhoto') }}
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden @change="$emit('upload', $event)">
      </v-btn>
    </div>
    <div v-if="!photos.length" class="small muted">{{ $t('job.noPhoto') }}</div>
    <div v-else class="thumbs">
      <div v-for="p in photos" :key="p.id" class="thumb">
        <a :href="p.path" target="_blank" rel="noopener"><img :src="p.path" :alt="kind" loading="lazy"></a>
        <v-btn v-if="canRemove" icon="mdi-close" size="x-small" variant="flat" class="rm" :aria-label="$t('c.delete')" @click="$emit('remove', p)" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: var(--sp-2); }
.thumb { position: relative; aspect-ratio: 4 / 3; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb .rm { position: absolute; top: 4px; right: 4px; }
</style>
