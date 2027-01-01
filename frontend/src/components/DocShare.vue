<script setup>
// ปุ่มในหน้าต่างเอกสาร A4: บันทึก PDF · บันทึกรูป · ส่ง WhatsApp (ไฟล์ PDF + รูป + เปิดแชทลูกค้าพร้อมข้อความ)
// มือถือ/แท็บเล็ตที่แชร์ไฟล์ได้ → เปิดหน้าแชร์ของเครื่อง (เลือก WhatsApp แล้วไฟล์แนบไปเลย)
// คอมพิวเตอร์ → บันทึก 2 ไฟล์ลง Downloads แล้วเปิด WhatsApp ไปที่เบอร์ลูกค้า ให้ลากไฟล์ใส่แชท (WhatsApp ไม่ให้แนบไฟล์ผ่านลิงก์)
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { docToCanvas, canvasToPng, canvasToPdf, downloadBlob, fileBase, waPhone } from '../utils/docExport';

const props = defineProps({
  doc: { type: Object, default: null }, // props ของ PrintDoc (title, number, …)
  phone: { type: String, default: '' }, // เบอร์ลูกค้า/ผู้ขาย (ว่าง = ไม่มีปุ่ม WhatsApp)
  to: { type: String, default: '' }, // ชื่อผู้รับ (ลูกค้า หรือผู้ขายในใบสั่งซื้อ/ใบขอราคา) แสดงในเมนู WhatsApp
  text: { type: String, default: '' }, // ข้อความในแชท (ว่าง = ชื่อร้าน + ชื่อเอกสาร + เลขที่)
});
const app = useApp();
const { t } = useI18n();
const root = ref(null);
const busy = ref('');
const phone = computed(() => waPhone(props.phone));
const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

function target() {
  const el = root.value?.closest?.('.v-card')?.querySelector('.print-area');
  if (!el) throw new Error(t('share.noDoc'));
  return el;
}
async function build(kinds) {
  const canvas = await docToCanvas(target());
  const base = fileBase(props.doc);
  const out = {};
  if (kinds.includes('pdf')) out.pdf = new File([await canvasToPdf(canvas)], `${base}.pdf`, { type: 'application/pdf' });
  if (kinds.includes('png')) out.png = new File([await canvasToPng(canvas)], `${base}.png`, { type: 'image/png' });
  return out;
}
async function run(kind, fn) {
  busy.value = kind;
  try { await fn(); } catch (e) { app.fail(e); } finally { busy.value = ''; }
}
const savePdf = () => run('pdf', async () => { const f = await build(['pdf']); downloadBlob(f.pdf, f.pdf.name); app.ok(t('share.saved', { n: f.pdf.name })); });
const savePng = () => run('png', async () => { const f = await build(['png']); downloadBlob(f.png, f.png.name); app.ok(t('share.saved', { n: f.png.name })); });
const message = computed(() => props.text || [app.settings?.shop_name, [props.doc?.title, props.doc?.number].filter(Boolean).join(' ')].filter(Boolean).join('\n'));
const sendWa = () => run('wa', async () => {
  const f = await build(['pdf', 'png']);
  const files = [f.png, f.pdf];
  if (touch && navigator.canShare?.({ files })) {
    try { await navigator.share({ files, text: message.value }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  downloadBlob(f.pdf, f.pdf.name);
  downloadBlob(f.png, f.png.name);
  window.open(`https://wa.me/${phone.value}?text=${encodeURIComponent(message.value)}`, '_blank', 'noopener');
  app.ok(t('share.waHint', { a: f.pdf.name, b: f.png.name }));
});
</script>

<template>
  <!-- ปุ่มเดียว "ສົ່ງ / ບັນທຶກ" ▾ → WhatsApp (มีเบอร์) / PDF / รูป — ท้ายหน้าต่างพิมพ์ไม่รก ปุ่มหลักคือ "ພິມ" (2026-12-20) -->
  <span ref="root" class="d-inline-flex">
  <v-menu location="top end">
    <template #activator="{ props: mp }">
      <v-btn
        v-bind="mp" variant="text" prepend-icon="mdi-share-variant-outline" append-icon="mdi-menu-down"
        :loading="!!busy" :disabled="!!busy || !doc" data-testid="doc-share"
      >{{ $t('share.menu') }}</v-btn>
    </template>
    <v-list density="compact">
      <v-list-item v-if="phone" prepend-icon="mdi-whatsapp" :title="$t('share.wa')" :subtitle="to ? $t('share.waTo', { n: to }) : $t('share.waTitle')" data-testid="doc-share-wa" @click="sendWa" />
      <v-list-item prepend-icon="mdi-file-pdf-box" :title="$t('share.pdf')" data-testid="doc-share-pdf" @click="savePdf" />
      <v-list-item prepend-icon="mdi-image-outline" :title="$t('share.png')" data-testid="doc-share-png" @click="savePng" />
    </v-list>
  </v-menu>
  </span>
</template>
