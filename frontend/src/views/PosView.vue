<script setup>
// หน้าขายหน้าร้าน (POS): แตะสินค้า/ชุด → ตะกร้า → รับเงิน → พิมพ์ใบเสร็จ
// เงินฐานเป็นบาท (กฎ E1) ค่าในหน้าจอเป็นสตางค์จำนวนเต็ม ยอดที่แสดงเป็นค่าตรวจสอบก่อนส่ง ราคาและยอดจริงคิดที่ server
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import { VNavigationDrawer } from 'vuetify/components';
import { noPrice } from '../utils/zeroPrice';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, cur, locName, rateLabel, newRef } from '../utils/format';
import { changePlan as calcChange, payCurrency } from '../utils/changePlan';
import D from '../utils/decimal';
import MoneyInput from '../components/MoneyInput.vue';
import PaymentLines from '../components/PaymentLines.vue';
import AccountSelect from '../components/AccountSelect.vue';
import VehicleFilter from '../components/VehicleFilter.vue';
import CustomerQuickAdd from '../components/CustomerQuickAdd.vue';
import { fitParams, vehicleText } from '../utils/fitment';
import { listenScanner, beep } from '../utils/scanner';
import { hwConfig } from '../utils/hwConfig';
import { publishDisplay, stopDisplay, openDisplay } from '../utils/customerDisplay';

const app = useApp();
const router = useRouter();
const { t, locale } = useI18n();
const { width } = useDisplay();
const wide = computed(() => width.value >= 1100);
const canOverride = app.can('sales.price_override');
const canPay = app.can('sales.pay');
/** ฿ แบบสั้นบนการ์ดสินค้า: 5,700.00 → 5,700 */
const baht = (v) => thb(v).replace(/\.00$/, '');

// ---------- ลูกค้า ----------
const customers = ref([]);
const customer = ref(null);
const custQ = ref(''); // คำที่พิมพ์ค้นลูกค้าล่าสุด (ใช้เติมในฟอร์มลูกค้าใหม่)
const quickCust = ref(false);
const canAddCust = app.can('customers.manage');
function onCustCreated(c) { customers.value = [c, ...customers.value]; customer.value = c; }
let custTimer;
function searchCustomers(q) {
  clearTimeout(custTimer);
  custTimer = setTimeout(async () => {
    try { customers.value = (await api.get('/customers', { q, active: 1, limit: 30 })).rows; } catch (e) { app.fail(e); }
  }, 250);
}
const level = computed(() => customer.value?.price_level || 'retail');
const priceOf = (p) => p[`price_${level.value}`] || p.price_retail;
watch(customer, () => {
  for (const it of cart.value) if (it.item_type === 'product' && !it.touched) it.unit_price_thb = priceOf(it.product);
  if (!customer.value) credit.value = false;
  loadCustCars();
});
// รถของลูกค้าที่เลือก → ปุ่มลัดค้นสินค้าที่ใส่ได้
const custCars = ref([]);
async function loadCustCars() {
  const id = customer.value?.id;
  custCars.value = [];
  if (!id) return;
  try {
    const c = await api.get(`/customers/${id}`);
    if (customer.value?.id !== id) return;
    custCars.value = (c.vehicles || []).filter((v) => v.brand)
      .map((v) => ({ make: v.brand, model: v.model || '', year: v.year ? String(v.year) : '', plate: v.plate || '' }));
  } catch { custCars.value = []; } // ไม่มีรถให้เลือก ก็ยังค้นเองได้
}
const custTitle = (c) => (c ? `${c.name}${c.phone ? ` · ${c.phone}` : ''}` : '');

// ---------- แคตตาล็อก ----------
const categories = ref([]);
const services = ref([]);
const sets = ref([]);
const products = ref([]);
const loading = ref(false);
const loadError = ref(null);
const tab = ref('all'); // all | sets | services | <category id>

// ---------- แถบหมวด: แถวเดียวเสมอ หมวดที่ล้นไปอยู่ในเมนู "ເພີ່ມເຕີມ" ----------
// เช่น จอกว้าง 900px หมวด 12 อัน กว้างรวม 1,300px → โชว์เท่าที่พอ (~8) ที่เหลือ 4 อันอยู่ในเมนู · หมวดเพิ่มเป็น 50 อันก็ยังแถวเดียว
const chipItems = computed(() => [
  { key: 'all', label: t('pos.all') },
  ...(sets.value.length ? [{ key: 'sets', label: t('pos.sets'), icon: 'mdi-package-variant' }] : []),
  { key: 'services', label: t('pos.services'), icon: 'mdi-wrench-outline' },
  ...categories.value.map((c) => ({ key: c.id, label: locName(c, locale.value) })),
]);
const chipsEl = ref(null);
const measureEl = ref(null);
const fitCount = ref(99);
const moreQ = ref('');
function fitChips() {
  const box = chipsEl.value; const m = measureEl.value;
  if (!box || !m) return;
  const avail = box.clientWidth - 4; // กันเศษพิกเซลจากการปัดความกว้าง
  const widths = [...m.querySelectorAll('.chip')].map((el) => el.offsetWidth);
  const gap = 8;
  const total = widths.reduce((a, w) => a + w + gap, -gap);
  if (total <= avail) { fitCount.value = widths.length; return; }
  // ปุ่มเมนูโชว์ชื่อหมวดที่เลือกจากเมนู → กันที่ให้ชื่อนั้น (ชื่อ + ลูกศร) ไม่ให้ดันแถวล้น
  const cnt = m.querySelector('.chip-more')?.offsetWidth || 120;
  const sel = chipItems.value.findIndex((c) => c.key === tab.value);
  let used = 0; let n = 0;
  for (let i = 0; i < widths.length; i += 1) {
    const moreW = sel > i ? Math.max(cnt, widths[sel] + 24) : cnt;
    if (used + widths[i] + gap + moreW > avail) break;
    used += widths[i] + gap; n += 1;
  }
  fitCount.value = Math.max(1, n);
}
const shownChips = computed(() => chipItems.value.slice(0, fitCount.value));
const moreChips = computed(() => chipItems.value.slice(fitCount.value));
const moreActive = computed(() => moreChips.value.find((c) => c.key === tab.value) || null);
const moreFiltered = computed(() => {
  const k = moreQ.value.trim().toLowerCase();
  return k ? moreChips.value.filter((c) => c.label.toLowerCase().includes(k)) : moreChips.value;
});
let chipObs = null;
watch([chipItems, tab], () => nextTick(fitChips));
const q = ref('');
const vehicle = ref(null); // ค้นตามรถ: { make, model, year }
const searchEl = ref(null);

const words = computed(() => q.value.trim().toLowerCase().split(/\s+/).filter(Boolean));
const matchAll = (text) => words.value.every((w) => text.toLowerCase().includes(w));
const shownSets = computed(() => {
  if (!['all', 'sets'].includes(tab.value) && typeof tab.value !== 'number') return [];
  // ค้นตามรถ: แสดงชุดที่มีสินค้าอย่างน้อย 1 รายการใส่รถคันนั้นได้ (ชุดไม่มีข้อมูลรถของตัวเอง)
  const fitIds = vehicle.value ? new Set(products.value.map((p) => p.id)) : null;
  return sets.value.filter((s) => (typeof tab.value !== 'number' || s.category_id === tab.value) && matchAll(`${s.name} ${s.code}`)
    && (!fitIds || s.items.some((i) => fitIds.has(i.product_id ?? i.product?.id))));
});
const shownServices = computed(() => (['all', 'services'].includes(tab.value) && (tab.value === 'services' || words.value.length)
  ? services.value.filter((s) => matchAll(`${locName(s, locale.value)} ${s.code}`)) : []));
const showProducts = computed(() => tab.value === 'all' || typeof tab.value === 'number');

let prodTimer; let reqNo = 0;
async function loadProducts() {
  if (!showProducts.value) { products.value = []; return; }
  const my = ++reqNo;
  loading.value = true; loadError.value = null;
  try {
    const r = await api.get('/products', { active: 1, limit: 60, q: q.value.trim(), category_id: typeof tab.value === 'number' ? tab.value : undefined, ...fitParams(vehicle.value) });
    if (my === reqNo) products.value = r.rows;
  } catch (e) { if (my === reqNo) loadError.value = e; } finally { if (my === reqNo) loading.value = false; }
}
watch(q, () => { clearTimeout(prodTimer); prodTimer = setTimeout(loadProducts, 220); });
watch(tab, loadProducts);
watch(vehicle, () => { if (vehicle.value && !showProducts.value) tab.value = 'all'; else loadProducts(); });

async function loadAll() {
  try {
    const [cats, svc, st] = await Promise.all([
      api.get('/categories', { active: 1, limit: 100 }), api.get('/services', { active: 1, limit: 200 }), api.get('/product-sets', { active: 1, limit: 300 }),
    ]);
    categories.value = cats.rows.filter((c) => c.is_active !== false);
    services.value = svc.rows;
    sets.value = st.rows;
  } catch (e) { app.fail(e); }
  loadProducts();
}

/**
 * หาสินค้าจากรหัส (บาร์โค้ดทุกตัวในตาราง barcodes → SKU → เลขอะไหล่) แล้วใส่ตะกร้า · ยิงซ้ำ = เพิ่มจำนวน
 * คืน true เมื่อใส่ได้ · scan = มาจากเครื่องยิง (ไม่พบ → เสียงเตือน)
 */
async function addByCode(code, { scan = false } = {}) {
  let r;
  try { r = await api.get('/products/lookup', { code }); } catch (e) {
    if (e.status === 404 || e.code === 'NOT_FOUND') { if (scan) { beep(); app.warn(t('scan.notFound', { code })); } return false; }
    app.fail(e); return false;
  }
  if (!r.variant) { // เลขอะไหล่ตรงหลายรุ่น: ให้เลือกจากรายการค้นหา
    if (scan) beep(660, 120);
    app.warn(t('scan.many', { code, n: r.candidates.length }));
    q.value = code;
    return false;
  }
  if (r.variant.is_active === false) { beep(); app.warn(t('scan.inactive', { name: r.variant.name })); return false; }
  try {
    // ข้อมูลขาย (ราคา/คงเหลือ) มาจากรายการสินค้าเดียวกับการ์ด
    const list = await api.get('/products', { active: 1, limit: 10, q: r.variant.sku });
    const p = list.rows.find((x) => x.id === r.variant.id);
    if (!p) { beep(); app.warn(t('scan.inactive', { name: r.variant.name })); return false; }
    if (done.value) done.value = null; // ยิงสินค้าหลังจบบิล = เริ่มบิลใหม่
    return addProduct(p);
  } catch (e) { app.fail(e); return false; }
}
/** Enter ในช่องค้นหา (พิมพ์เอง): ตรงรหัส → ใส่ตะกร้า · ไม่ตรงแต่ผลค้นหามีรายการเดียว → ใส่รายการนั้น */
async function onEnter() {
  const code = q.value.trim();
  if (!code) return;
  if (await addByCode(code)) { q.value = ''; return; }
  if (q.value.trim() !== code) return;
  try {
    const r = await api.get('/products', { active: 1, limit: 5, q: code });
    if (r.rows.length === 1 && addProduct(r.rows[0])) q.value = '';
  } catch (e) { app.fail(e); }
}
/** เครื่องยิงบาร์โค้ด: ทำงานทั้งหน้า ไม่ต้องคลิกช่องค้นหา · หยุดฟังเมื่อมีหน้าต่าง (dialog) เปิดอยู่ */
const scanBusy = ref(false);
const stopScan = listenScanner(async (code) => {
  scanBusy.value = true;
  try { await addByCode(code, { scan: true }); } finally { scanBusy.value = false; }
}, { enabled: () => !document.querySelector('.v-dialog.v-overlay--active') });

// ไอคอนแทนรูปเมื่อสินค้ายังไม่มีรูป — ตามรหัสหมวด (ชื่ออังกฤษของหมวดอาจว่าง) · ช่วงล่าง = รถยกสูง (เดิมเป็น ABS ซึ่งเป็นเรื่องเบรก)
const CAT_ICON = { WHL: 'mdi-tire', TYR: 'mdi-circle-double', SUS: 'mdi-car-lifted-pickup', LED: 'mdi-car-light-high', BDK: 'mdi-car-side',
  OFR: 'mdi-terrain', PKP: 'mdi-truck-outline', ACC: 'mdi-car-cog', BMP: 'mdi-shield-car', TEN: 'mdi-tent', AWN: 'mdi-awning' };
const catIcon = (id) => CAT_ICON[categories.value.find((c) => c.id === id)?.sku_prefix] || 'mdi-package-variant-closed';
// ชื่อสินค้ามีสเปกอยู่แล้ว (ชื่อมาตรฐาน) บรรทัดรองจึงแสดง SKU + ยี่ห้อ
const specLine = (p) => p.brand?.name || '';
const setPrice = (s) => s.items.reduce((a, i) => a + priceOf(i.product) * i.qty, 0);

// ---------- ตะกร้า ----------
const cart = ref([]);
const flash = ref(null);
function bump(key) { flash.value = key; setTimeout(() => { if (flash.value === key) flash.value = null; }, 600); }

/** จำนวนในตะกร้าไม่เกินที่มีในคลัง (ขายหน้าร้าน = ส่งของทันที) */
function addProduct(p, qty = 1) {
  const stock = p.stock_qty ?? 0;
  const ex = cart.value.find((i) => i.item_type === 'product' && i.product_id === p.id);
  const have = ex ? ex.qty : 0;
  if (have + qty > stock) { app.warn(t('pos.onlyLeft', { name: p.name, n: stock })); return false; }
  if (ex) ex.qty += qty;
  else if (!(Number(priceOf(p)) > 0)) app.warn(t('pos.zeroPrice', { name: p.name }));
  if (!ex) cart.value.push({ key: `p${p.id}`, item_type: 'product', product_id: p.id, product: p, description: p.name, sku: p.sku, unit: p.unit, stock, qty, unit_price_thb: priceOf(p), discount_thb: 0, touched: false });
  bump(`p${p.id}`);
  return true;
}
function addSet(s) {
  // ตรวจทั้งชุดก่อน: ขาดตัวใดตัวหนึ่งไม่ใส่สักตัว
  const lack = s.items.find((i) => inCart(i.product_id) + i.qty > (i.product.stock_qty ?? 0));
  if (lack) { app.warn(t('pos.onlyLeft', { name: lack.product.name, n: lack.product.stock_qty ?? 0 })); return; }
  for (const i of s.items) addProduct(i.product, i.qty);
  app.ok(t('pos.setAdded', { n: s.items.length, name: s.name }));
}
function addService(s) {
  cart.value.push({ key: `s${s.id}-${Date.now()}`, item_type: 'service', service_id: s.id, description: locName(s, locale.value), qty: 1, unit_price_thb: s.price, discount_thb: 0, touched: false });
  bump(cart.value.at(-1).key);
}
const inCart = (pid) => cart.value.filter((i) => i.product_id === pid).reduce((a, i) => a + i.qty, 0);
function setQty(line, n) {
  const max = line.item_type === 'product' ? Math.max(1, line.stock) : 100000;
  if ((n || 1) > max) app.warn(t('pos.onlyLeft', { name: line.description, n: line.stock }));
  line.qty = Math.max(1, Math.min(max, n || 1));
}
const removeLine = (k) => cart.value.splice(k, 1);
async function clearCart() {
  if (cart.value.length && !(await app.confirm(t('pos.clearTitle')))) return;
  cart.value = []; discount.value = 0; customer.value = null; showDisc.value = false; resetPay();
}

const lineTotal = (i) => (i.qty || 0) * (i.unit_price_thb || 0) - (i.discount_thb || 0);
const subtotal = computed(() => cart.value.reduce((a, i) => a + lineTotal(i), 0));
const discount = ref(0);
const total = computed(() => subtotal.value - (discount.value || 0));
const vat = computed(() => (app.settings.vat_enabled ? Math.round((total.value * app.settings.vat_rate) / (100 + app.settings.vat_rate)) : 0));
const count = computed(() => cart.value.reduce((a, i) => a + (i.qty || 0), 0));
const short = computed(() => cart.value.filter((i) => i.item_type === 'product' && i.qty > i.stock));
const editing = ref(null);
const showDisc = ref(false);

const problems = computed(() => {
  const p = [];
  if (!cart.value.length) return p;
  if (cart.value.some((i) => lineTotal(i) < 0)) p.push(t('sale.badDiscount'));
  if (total.value < 0) p.push(t('sale.badDiscount'));
  if (short.value.length) p.push(t('pos.shortStock'));
  return p;
});

// ---------- รับเงิน (หน้าเดียว ไม่เปิด dialog สำหรับการขายปกติ) ----------
// จ่ายได้หลายสกุล (กฎ E2–E5): THB, LAK, USD ตามเรตที่ admin ตั้ง สกุลที่ไม่มีเรตเลือกไม่ได้
// ยอดบนจอเป็นตัวอย่างที่คิดด้วยสูตรเดียวกับ server (utils/decimal) — ยอดจริง เรตจริง เงินทอนจริง คิดที่ server (salesService.payInner)
// เงินทอน: สกุลที่เลือก ปัดลงตาม change_step ส่วนที่เหลือทอนเป็นกีบ เศษที่ทอนไม่ได้ = rounding
const METHODS = [
  { v: 'cash', icon: 'mdi-cash' }, { v: 'transfer', icon: 'mdi-qrcode-scan' }, // กฎ E15: QR คือการโอน
];
const credit = ref(false);
const method = ref('cash');
const payCur = ref('THB');
const amountIn = ref(null);
const accountId = ref(null); // บัญชีที่รับเงิน (null = บัญชีหลัก)
const changeCur = ref('THB');
const split = ref([]); // แบ่งจ่ายหลายช่องทาง/หลายสกุล (ตั้งใน dialog)
const splitDlg = ref({ show: false, lines: [] });
const qrDlg = ref(false);
const busy = ref(false);
const done = ref(null);
const cartOpen = ref(false);
const clientRef = ref(newRef()); // 1 บิล = 1 ref กดซ้ำ/เน็ตหลุดแล้วส่งใหม่ server ไม่บันทึกซ้ำ (กฎ E9)
const amountEl = ref(null);

const curs = computed(() => app.payable);
const rateOf = (c) => (c === 'THB' ? '1' : app.rates[c]);
const dueOf = (satang, c) => D.dueIn(satang, c, rateOf(c), app.stepOf(c));
const dueIn = (c) => dueOf(total.value, c);
const toBaseOf = (amt, c) => (amt ? D.toBase(amt, c, rateOf(c)) || 0 : 0);
const totalFx = computed(() => curs.value.filter((c) => c !== 'THB').map((c) => ({ c, v: dueIn(c) })));
/** สกุลที่ใช้เป็นตัวเลขหลัก: สกุลที่ลูกค้าจ่าย (แบ่งจ่าย = THB) — แสดงผลเท่านั้น ยอดจริงยังคิดจาก total (สตางค์) */
const heroCur = computed(() => (isSplit.value || payCur.value === 'THB' || !rateOf(payCur.value) ? 'THB' : payCur.value));
const heroDue = computed(() => (heroCur.value === 'THB' ? `฿${thb(total.value)}` : cur(dueIn(heroCur.value), heroCur.value)));
/** บรรทัดรอง: บาท + เรต เมื่อจ่ายสกุลอื่น / ยอดเทียบสกุลอื่นเมื่อจ่ายบาท */
const dueSub = computed(() => {
  if (heroCur.value !== 'THB') return `= ฿${thb(total.value)} · ${t('pos.rateUsed')} ${rateLabel(heroCur.value, rateOf(heroCur.value))}`;
  return totalFx.value.map((x) => `= ${cur(x.v, x.c)}`).join(' · ');
});
const noRateCurs = computed(() => app.currencies.map((c) => c.code).filter((c) => !curs.value.includes(c)));
const isSplit = computed(() => split.value.length > 0);

/** ปุ่มเงินด่วน: ปัดขึ้นเป็นแบงก์ที่ใช้บ่อย (หน่วยย่อย: สตางค์/เซนต์/กีบ) */
const roundUp = (v, step) => Math.ceil(v / step) * step;
const quick = computed(() => {
  const c = payCur.value;
  const due = dueIn(c);
  if (due === null || !cart.value.length) return [];
  if (c === 'LAK') {
    const d = Number(due);
    return [...new Set([d, ...[50000, 100000, 500000, 1000000].map((st) => roundUp(d, st))])].slice(0, 4);
  }
  const d = D.cents(due);
  const steps = c === 'THB' ? [10000, 50000, 100000, 500000, 1000000] : [100, 1000, 5000, 10000];
  return [...new Set([d, ...steps.map((st) => roundUp(d, st))])].slice(0, 4).map((x) => D.fromCents(x));
});
const quickLabel = (v) => (String(v) === String(dueIn(payCur.value)) ? t('pos.exact') : cur(v, payCur.value).replace(` ${payCur.value}`, '').replace(/\.00$/, ''));

/** กฎ D39 (เจ้าของเลือกแบบ ข 2026-11-25): ไม่มีการรับเงินแบบเงียบ
 *  เงินสด: ช่องว่าง = ยังไม่รับ · F9/Enter/ปุ่มหลัก ครั้งแรกใส่ยอดพอดี ครั้งที่สองปิดบิล
 *  โอน/QR: ใส่ยอดเต็มให้อัตโนมัติ แต่ต้องกด "ເງິນເຂົ້າແລ້ວ" ก่อนจึงปิดบิลได้ (server ตรวจซ้ำ: TRANSFER_NOT_CONFIRMED) */
const isTransfer = computed(() => method.value !== 'cash');
const needFill = computed(() => cart.value.length > 0 && !isSplit.value && !credit.value && !amountIn.value);
function fillExact() { amountIn.value = dueIn(payCur.value); focusAmount(); }
// การยืนยันผูกกับ วิธีจ่าย+สกุล+ยอด: เปลี่ยนอย่างใดอย่างหนึ่ง (รวมยอดบิลเปลี่ยน) ต้องยืนยันใหม่
const payKey = computed(() => `${method.value}|${payCur.value}|${amountIn.value}`);
const confirmedKey = ref(null);
const transferOk = computed(() => confirmedKey.value === payKey.value);
const needConfirm = computed(() => cart.value.length > 0 && !isSplit.value && isTransfer.value && !!amountIn.value && !transferOk.value);
function confirmTransfer() { confirmedKey.value = payKey.value; }
/** ยอดที่ระบบใส่ให้เอง (รับพอดี / โอนเต็มยอด): เศษจากการปัดสกุลเป็นเรื่องปกติ ไม่ต้องแจ้ง */
const autoAmount = computed(() => !isSplit.value && String(amountIn.value) === String(dueIn(payCur.value)));
const payments = computed(() => {
  if (isSplit.value) return split.value.filter((l) => l.amount);
  const amount = amountIn.value || null;
  return amount ? [{ method: method.value, currency: payCur.value, amount, account_id: accountId.value, ...(isTransfer.value ? { received: transferOk.value } : {}) }] : [];
});
const received = computed(() => payments.value.reduce((a, l) => a + toBaseOf(l.amount, l.currency), 0));
const cashIn = computed(() => payments.value.filter((l) => l.method === 'cash').reduce((a, l) => a + toBaseOf(l.amount, l.currency), 0));
const over = computed(() => Math.max(0, received.value - total.value));
const shortBy = computed(() => Math.max(0, total.value - received.value));
/** สถานะการชำระของบิลนี้: ยังไม่จ่าย / จ่ายบางส่วน / จ่ายครบ */
// นับเฉพาะยอดที่กรอกจริง (ช่องว่างที่จะรับพอดียังถือว่ายังไม่จ่าย)
const payState = computed(() => {
  if (!cart.value.length) return null;
  if (received.value <= 0) return 'unpaid';
  if (needConfirm.value) return 'waiting';
  return received.value < total.value ? 'partial' : 'paid';
});

/** แผนทอนเงิน: utils/changePlan.js (สูตรเดียวกับ server และหน้าต่างแบ่งจ่าย) */
const changePlan = (overSatang, c) => calcChange(app, overSatang, c);
const changeOptions = computed(() => (over.value <= 0 ? [] : curs.value
  .map((c) => ({ c, plan: changePlan(over.value, c) }))
  .filter((o) => o.plan.outs.some((x) => x.c === o.c))));
const plan = computed(() => changePlan(over.value, changeCur.value));
const remainingText = computed(() => {
  const c = isSplit.value ? 'THB' : payCur.value;
  return c === 'THB' ? `฿${thb(shortBy.value)}` : `${cur(dueOf(shortBy.value, c), c)} · ฿${thb(shortBy.value)}`;
});

const payProblem = computed(() => {
  if (!cart.value.length) return null;
  if (!canPay) return t('pos.noPayPerm');
  if (problems.value.length) return problems.value[0];
  if (!credit.value && shortBy.value > 0) return t('pos.shortIn', { a: remainingText.value });
  if (plan.value.change > cashIn.value) return t('pos.transferOver');
  if (isSplit.value && split.value.some((l) => l.method !== 'cash' && l.amount && !l.received)) return t('pos.confirmTransfer');
  return null;
});
const canCredit = computed(() => !!customer.value && !!app.settings.credit_enabled); // กฎ D16: ปิดขายติดหนี้ = ไม่มีสวิตช์ติดหนี้
const canSubmit = computed(() => cart.value.length > 0 && !payProblem.value && !needConfirm.value && !busy.value);
const confirmLabel = computed(() => {
  if (credit.value) return received.value > 0 ? t('pos.confirmPartial') : t('pos.confirmCredit');
  if (needFill.value) return t('pos.fillExact');
  if (needConfirm.value) return t('pos.markReceived');
  return t('pos.confirmPay');
});

/** ปุ่มหลัก / F9 / Enter: ช่องว่าง → ใส่ยอดพอดี · โอนยังไม่ยืนยัน → เงินเข้าแล้ว · พร้อม → ปิดบิล */
const primaryDisabled = computed(() => ((needFill.value || needConfirm.value) ? (!canPay || busy.value || problems.value.length > 0) : !canSubmit.value));
function primary() {
  if (needFill.value || needConfirm.value) { if (primaryDisabled.value) return; if (needFill.value) fillExact(); else confirmTransfer(); return; }
  submit(false);
}
/** ปุ่มในหน้าต่าง QR: ดูยอด/สลิปแล้ว → ยืนยันเงินเข้าและปิดบิลในครั้งเดียว */
function qrReceived() { if (needFill.value) fillExact(); confirmTransfer(); submit(false); }
function resetPay() {
  credit.value = false; method.value = 'cash'; payCur.value = 'THB'; amountIn.value = null; accountId.value = null;
  changeCur.value = 'THB'; split.value = []; clientRef.value = newRef(); confirmedKey.value = null;
}
function focusAmount() { nextTick(() => amountEl.value?.$el?.querySelector('input')?.focus()); }
function setCur(c) { payCur.value = c; amountIn.value = isTransfer.value && !credit.value ? dueIn(c) : null; focusAmount(); }
function setMethod(m) {
  method.value = m; amountIn.value = m !== 'cash' && !credit.value ? dueIn(payCur.value) : null;
  focusAmount();
}
// ยอดเปลี่ยนหลังใส่ยอดพอดีแล้ว → ยอดพอดีตามยอดใหม่ (ยอดที่พิมพ์เองไม่แตะ)
watch(total, (n, o) => { if (!isSplit.value && amountIn.value && String(amountIn.value) === String(dueOf(o, payCur.value))) amountIn.value = cart.value.length ? dueOf(n, payCur.value) : null; });
watch(credit, (v) => { amountIn.value = !v && isTransfer.value ? dueIn(payCur.value) : null; });
watch(changeOptions, (opts) => { if (opts.length && !opts.some((o) => o.c === changeCur.value)) changeCur.value = opts[0].c; });
watch(payCur, (c) => { changeCur.value = c; }); // ลูกค้าจ่ายสกุลไหน เริ่มต้นทอนสกุลนั้น
watch(() => cart.value.length, (n) => { if (n && done.value) done.value = null; if (!n) { split.value = []; amountIn.value = null; } });

function openSplit() {
  if (!cart.value.length) return;
  const first = payments.value[0] || { method: method.value, currency: payCur.value, amount: null, account_id: accountId.value };
  splitDlg.value = { show: true, lines: isSplit.value ? split.value.map((l) => ({ ...l })) : [{ ...first }] };
}
function applySplit() {
  split.value = splitDlg.value.lines.filter((l) => l.amount);
  changeCur.value = payCurrency(split.value); // ทอนตั้งต้นเป็นสกุลที่ลูกค้าจ่ายเงินสด (D40) เปลี่ยนได้ที่แผง
  splitDlg.value.show = false;
}
const qrAccount = computed(() => {
  const list = app.accountsFor('qr', payCur.value);
  return list.find((a) => a.id === accountId.value) || list.find((a) => a.is_default) || list[0] || null;
});

async function submit(approve = false) {
  if (busy.value || (!approve && !canSubmit.value)) return;
  // รายการราคา 0 มักเกิดจากยังไม่ได้ตั้งราคาสินค้า: ถามก่อนปิดบิล
  const free = cart.value.filter((i) => !(Number(i.unit_price_thb) > 0));
  if (free.length && !(await app.confirm(t('pos.zeroPriceTitle'), free.map((i) => i.description).join(', ')))) return;
  busy.value = true;
  try {
    const body = {
      customer_id: customer.value?.id || null, channel: 'store', payment_term: credit.value ? 'credit' : 'cash', discount_thb: discount.value || 0, deliver_now: true,
      items: cart.value.map((i) => ({
        item_type: i.item_type, product_id: i.product_id, service_id: i.service_id, description: i.description, qty: i.qty,
        ...(i.touched ? { unit_price_thb: i.unit_price_thb || 0 } : {}), discount_thb: i.discount_thb || 0,
      })),
      ...(free.length ? { confirm_zero: true } : {}), // C93 ถามแล้วด้านบน
      payments: payments.value, change_currency: changeCur.value, approve_credit: approve, client_ref: clientRef.value,
    };
    const o = await api.post('/sales-orders', body);
    qrDlg.value = false;
    // สรุปจากผลของ server: รับเงินแต่ละสกุล (เรตที่ใช้จริง), เงินทอน, เศษไม่ทอน, ยอดค้าง
    const pay = (o.payments || []).at(-1);
    const pl = pay?.lines || [];
    done.value = {
      id: o.id, number: o.number, total: o.total_thb, balance: o.balance_thb, rounding: pay?.rounding_thb || 0, customer: customer.value?.name || null,
      received: pl.filter((l) => Number(l.amount) > 0).map((l) => ({
        text: cur(l.amount, l.currency), m: l.method, method: t(`method.${l.method}`), rate: l.currency === 'THB' ? '' : rateLabel(l.currency, l.exchange_rate),
      })),
      change: pl.filter((l) => Number(l.amount) < 0).map((l) => cur(String(l.amount).replace('-', ''), l.currency)).join(' + '),
    };
    cart.value = []; discount.value = 0; customer.value = null; showDisc.value = false;
    resetPay();
    if (hwConfig(app.settings).autoPrint) printReceipt(); // ค่าตั้ง "พิมพ์ทันทีหลังรับเงิน" (กฎ D52 ค่าตั้งต้น = กดปุ่มเอง)
    loadAll(); // ยอดคงเหลือใหม่
    app.loadMeta().catch(() => {}); // เรตล่าสุดสำหรับบิลถัดไป
  } catch (e) {
    if (e.code === 'CREDIT_LIMIT_EXCEEDED' && app.can('sales.approve_credit') && !approve) {
      busy.value = false;
      const d = e.details || {};
      if (await app.confirm(t('sale.creditOverTitle'), t('sale.creditOverText', { a: thb(d.exposure), b: thb(d.credit_limit) }))) return submit(true);
      return;
    }
    app.fail(e);
  } finally { busy.value = false; }
}
function newSale() { done.value = null; cartOpen.value = false; nextTick(() => searchEl.value?.focus()); }
/** ใบเสร็จ 80mm เปิดในหน้าต่างใหม่แล้วสั่งพิมพ์ทันที — หน้า POS อยู่ที่เดิมพร้อมขายบิลต่อไป (A4 ยังพิมพ์ได้จากหน้ารายละเอียดบิล) */
function printReceipt() {
  // กฎ D51: ร้านพิมพ์ A4 → เปิดใบเสร็จ A4 ของบิล (หน้ารายละเอียดบิล ภาษาตามกฎ D53) · 80/58 มม. → ใบเสร็จม้วน
  const a4 = hwConfig(app.settings).a4;
  const href = a4
    ? router.resolve({ name: 'order', params: { id: done.value.id }, query: { print: 'receipt' } }).href
    : router.resolve({ name: 'receipt', params: { id: done.value.id }, query: { auto: 1 } }).href;
  if (!window.open(href, `receipt-${done.value.id}`, a4 ? 'popup,width=1000,height=900' : 'popup,width=420,height=760')) app.warn(t('cd.blocked'));
}

// ---------- จอลูกค้า (H4): ส่งสถานะผ่าน BroadcastChannel ทุกครั้งที่ตะกร้า/การรับเงินเปลี่ยน ----------
function openCustomerDisplay() {
  if (!openDisplay(router.resolve({ name: 'customer-display' }).href)) app.warn(t('cd.blocked'));
}
// สถานะจอ: idle (ไม่มีตะกร้า) · waiting (รอชำระ) · verifying (พนักงานกำลังตรวจสลิป/ยืนยันแล้ว/กำลังบันทึก) · success (server บันทึกบิลแล้วเท่านั้น)
// จอไม่ยืนยันเงินเอง: success มาจาก done (ผลของ POST /sales-orders) เท่านั้น
const displayPhase = computed(() => {
  if (done.value) return 'success';
  if (!cart.value.length) return 'idle';
  if (busy.value) return 'verifying';
  if (!isSplit.value && isTransfer.value && (qrDlg.value || transferOk.value)) return 'verifying';
  return 'waiting';
});
const displayState = computed(() => {
  const hw = hwConfig(app.settings);
  const acct = method.value === 'transfer' && !isSplit.value && hw.showAccount ? qrAccount.value : null; // กฎ D48 (ค่าตั้ง display_show_account) · บัญชี = กฎ D50
  const paid = payState.value && payState.value !== 'unpaid';
  return {
    phase: displayPhase.value,
    doneSeconds: hw.doneSeconds, // กฎ D49
    shop: app.settings.shop_name || '',
    lines: cart.value.map((i) => ({ key: i.key, name: i.description, qty: i.qty, unit: i.unit || '', price: i.unit_price_thb || 0, discount: i.discount_thb || 0, total: lineTotal(i) })),
    count: count.value, subtotal: subtotal.value, discount: discount.value || 0, total: total.value,
    vat: vat.value, vatRate: app.settings.vat_enabled ? app.settings.vat_rate : 0,
    fx: totalFx.value.filter((x) => x.v !== null), // ยอดเทียบ LAK/USD ด้วยเรตร้าน + ขั้นปัดเดียวกับหน้าขาย
    method: isSplit.value ? 'split' : method.value,
    payCur: isSplit.value ? 'THB' : payCur.value,
    dueInCur: isSplit.value ? null : dueIn(payCur.value),
    split: isSplit.value ? split.value.map((l) => ({ m: l.method, text: cur(l.amount, l.currency) })) : [],
    received: paid ? received.value : 0,
    receivedText: paid ? payments.value.map((l) => cur(l.amount, l.currency)).join(' + ') : '',
    remaining: paid && shortBy.value > 0 ? remainingText.value : '',
    change: plan.value.change > 0 ? plan.value.text : '',
    // บัญชีรับโอน = บัญชีที่พนักงานเลือกในหน้าขาย (ไม่เลือก = บัญชีหลักของสกุลนั้น) · รูป QR = รูปที่ตั้งไว้ในการเงิน › บัญชีเงิน เท่านั้น ไม่สร้างเอง
    qr: acct ? { name: acct.name, bank: acct.bank_name || '', no: acct.account_no || '', image: acct.qr_image || null } : null,
    done: done.value ? {
      number: done.value.number, total: done.value.total, change: done.value.change, balance: done.value.balance,
      received: done.value.received.map((r) => ({ m: r.m, text: r.text })),
    } : null,
  };
});
watch(displayState, (v) => publishDisplay(v), { deep: true, immediate: true });

// ---------- คีย์ลัด: F2 ค้นหา, F4 ช่องรับเงิน, F8 แบ่งจ่าย, F9 ยืนยัน/บิลใหม่ ----------
function onKey(e) {
  const dlgOpen = splitDlg.value.show || qrDlg.value;
  if (e.key === 'F2') { e.preventDefault(); searchEl.value?.focus(); }
  if (e.key === 'F4') { e.preventDefault(); if (!wide.value) cartOpen.value = true; focusAmount(); }
  if (e.key === 'F8') { e.preventDefault(); if (!dlgOpen) openSplit(); }
  if (e.key === 'F9') {
    e.preventDefault();
    if (done.value) newSale();
    else if (!dlgOpen) primary();
  }
}
let rateTimer;
onMounted(() => {
  loadAll(); searchCustomers(''); window.addEventListener('keydown', onKey); window.addEventListener('pagehide', stopDisplay);
  app.loadMeta().catch(() => {}); // เรตอาจถูกแก้หลังเข้าระบบ
  rateTimer = setInterval(() => { if (!busy.value) app.loadMeta().catch(() => {}); }, 5 * 60 * 1000);
});
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); window.removeEventListener('pagehide', stopDisplay); clearInterval(rateTimer); chipObs?.disconnect(); stopScan(); stopDisplay(); });

// ---------- ร่างตะกร้า (FORM_FLOW_AUDIT H3) ----------
// ออกจากหน้า/รีเฟรช/ไฟดับ แล้วกลับมา → ตะกร้าเดิมคืนมา (เก็บในเครื่องนี้ แยกตามผู้ใช้ ไม่เกิน 12 ชั่วโมง)
// ราคา/สต็อกตรวจซ้ำที่ server ตอนรับเงินเหมือนเดิม · ขายเสร็จหรือกดล้าง = ลบร่าง
const DRAFT_KEY = `tk_pos_draft_${app.user?.id || 0}`;
const DRAFT_TTL = 12 * 3600e3;
function saveDraft() {
  try {
    if (!cart.value.length) { localStorage.removeItem(DRAFT_KEY); return; }
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), cart: cart.value, customer: customer.value, discount: discount.value }));
  } catch { /* เครื่องไม่ให้เก็บ → ไม่มีร่าง */ }
}
watch([cart, customer, discount], saveDraft, { deep: true });
onMounted(() => {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!d || !Array.isArray(d.cart) || !d.cart.length || Date.now() - d.at > DRAFT_TTL) { localStorage.removeItem(DRAFT_KEY); return; }
    if (cart.value.length) return;
    cart.value = d.cart; discount.value = d.discount || 0; showDisc.value = !!d.discount;
    if (d.customer) { customer.value = d.customer; customers.value = [d.customer, ...customers.value.filter((c) => c.id !== d.customer.id)]; }
    app.ok(t('pos.draftRestored', { n: d.cart.length }));
  } catch { /* ร่างเสีย → ข้าม */ }
});
// OD-2: มาจากหน้าลูกค้า (router state { customer }) → เลือกลูกค้าให้ หลังคืนร่าง ให้ลูกค้าที่กดมาเป็นตัวจริง
// ใช้ history.state ไม่ใช้ query เพราะ router-view ผูก key กับ fullPath (ลบ query = หน้าโหลดใหม่) · ใช้แล้วลบทิ้ง กดย้อน/รีเฟรชไม่เลือกซ้ำ
onMounted(async () => {
  const id = Number(window.history.state?.customer);
  if (!id) return;
  window.history.replaceState({ ...window.history.state, customer: null }, '');
  try {
    const c = await api.get(`/customers/${id}`);
    customers.value = [c, ...customers.value.filter((x) => x.id !== c.id)];
    customer.value = c;
  } catch (e) { app.fail(e); }
});
onMounted(() => {
  nextTick(fitChips);
  if (window.ResizeObserver && chipsEl.value) { chipObs = new ResizeObserver(() => fitChips()); chipObs.observe(chipsEl.value); }
  document.fonts?.ready?.then(fitChips);
});
</script>

<template>
  <div class="pos" :class="{ wide }">
    <!-- ===== ซ้าย: สินค้า ===== -->
    <section class="catalog">
      <div class="bar">
        <v-text-field
          ref="searchEl" v-model="q" :placeholder="$t('pos.search')" prepend-inner-icon="mdi-barcode-scan" clearable autofocus hide-details
          :aria-label="$t('pos.search')" :title="$t('scan.hint')" :loading="scanBusy" class="search" @keydown.enter.prevent="onEnter"
        >
          <template #append-inner><kbd class="kbd">F2</kbd></template>
        </v-text-field>
        <VehicleFilter v-model="vehicle" :quick="custCars" />
        <v-btn v-if="app.feat('customer_display')" variant="outlined" icon="mdi-monitor-account" class="cd-btn" :title="`${$t('cd.open')} — ${$t('cd.openHint')}`" :aria-label="$t('cd.open')" @click="openCustomerDisplay" />
        <v-btn variant="outlined" prepend-icon="mdi-calendar-clock" :to="{ name: 'sell-order' }" class="more" :title="$t(app.settings.credit_enabled ? 'sale.orderWhen' : 'sale.preorderWhen')">{{ $t(app.settings.credit_enabled ? 'pos.fullForm' : 'pos.preorder') }}</v-btn>
      </div>

      <div ref="chipsEl" class="chips" role="group" :aria-label="$t('prod.category')">
        <button v-for="c in shownChips" :key="c.key" type="button" class="chip" :class="{ on: tab === c.key }" :aria-pressed="tab === c.key" @click="tab = c.key">
          <v-icon v-if="c.icon" size="16" :icon="c.icon" />{{ c.label }}
        </button>
        <v-menu v-if="moreChips.length" location="bottom end" :close-on-content-click="false" @update:model-value="(v) => { if (!v) moreQ = '' }">
          <template #activator="{ props: mp, isActive }">
            <button v-bind="mp" type="button" class="chip chip-more" :class="{ on: moreActive, open: isActive }">
              <template v-if="moreActive">{{ moreActive.label }}</template>
              <template v-else>{{ $t('pos.moreCats') }} <span class="more-n">{{ moreChips.length }}</span></template>
              <v-icon size="18" icon="mdi-chevron-down" />
            </button>
          </template>
          <template #default="{ isActive }">
            <v-card class="more-card">
              <div v-if="moreChips.length > 8" class="pa-2 pb-0">
                <v-text-field v-model="moreQ" density="compact" hide-details autofocus prepend-inner-icon="mdi-magnify" :placeholder="$t('pos.findCat')" />
              </div>
              <v-list density="compact" class="more-list">
                <v-list-item v-for="c in moreFiltered" :key="c.key" :active="tab === c.key" color="primary" :prepend-icon="c.icon" @click="tab = c.key; isActive.value = false">
                  <v-list-item-title>{{ c.label }}</v-list-item-title>
                </v-list-item>
                <v-list-item v-if="!moreFiltered.length" disabled><v-list-item-title class="muted">{{ $t('pos.noMatch', { q: moreQ }) }}</v-list-item-title></v-list-item>
              </v-list>
            </v-card>
          </template>
        </v-menu>
      </div>
      <!-- วัดความกว้างหมวดทั้งหมด (มองไม่เห็น) เพื่อคำนวณว่าแถวเดียวใส่ได้กี่อัน -->
      <div ref="measureEl" class="chips chips-measure" aria-hidden="true">
        <span v-for="c in chipItems" :key="c.key" class="chip"><v-icon v-if="c.icon" size="16" :icon="c.icon" />{{ c.label }}</span>
        <span class="chip chip-more">{{ $t('pos.moreCats') }} <span class="more-n">{{ chipItems.length }}</span><v-icon size="18" icon="mdi-chevron-down" /></span>
      </div>

      <div class="grid-wrap">
        <v-progress-linear v-if="loading" indeterminate color="primary" height="2" class="loader" />
        <div v-if="loadError" class="state">
          <v-icon icon="mdi-alert-circle-outline" color="error" size="32" />
          <div>{{ loadError.message }}</div>
          <v-btn variant="outlined" size="small" @click="loadProducts">{{ $t('c.retry') }}</v-btn>
        </div>
        <div v-else class="grid">
          <!-- ชุดสินค้า -->
          <button
            v-for="s in shownSets" :key="`set${s.id}`" type="button" class="tile set" :disabled="s.available < 1"
            :aria-label="`${s.name} ฿${baht(setPrice(s))}`" @click="addSet(s)"
          >
            <div class="thumb set-thumb">
              <img v-if="s.items[0]?.product.images?.[0]" :src="s.items[0].product.images[0].path" alt="" loading="lazy">
              <v-icon v-else icon="mdi-package-variant" size="34" />
              <span class="badge">{{ $t('pos.setBadge', { n: s.items.reduce((a, i) => a + i.qty, 0) }) }}</span>
            </div>
            <div class="name">{{ s.name }}</div>
            <div class="meta set-items">{{ s.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ''}${i.product.name}`).join(' + ') }}</div>
            <div class="foot">
              <span class="price">฿{{ baht(setPrice(s)) }}</span>
              <span class="stock" :class="{ out: s.available < 1 }">{{ s.available < 1 ? $t('pos.out') : $t('pos.setsLeft', { n: s.available }) }}</span>
            </div>
          </button>

          <!-- สินค้า -->
          <template v-if="showProducts">
            <button
              v-for="p in products" :key="p.id" type="button" class="tile" :class="{ flash: flash === `p${p.id}` }"
              :disabled="p.stock_qty < 1" @click="addProduct(p)"
            >
              <div class="thumb">
                <img v-if="p.images?.[0]" :src="p.images[0].path" alt="" loading="lazy">
                <v-icon v-else :icon="catIcon(p.category_id)" size="34" />
                <span v-if="inCart(p.id)" class="in-cart">{{ inCart(p.id) }}</span>
              </div>
              <div class="name">{{ p.name }}</div>
              <div class="meta">{{ p.sku }}<template v-if="specLine(p)"> · {{ specLine(p) }}</template></div>
              <div class="foot">
                <span class="price">฿{{ baht(priceOf(p)) }}</span>
                <span class="stock" :class="{ out: p.stock_qty < 1, low: p.stock_qty > 0 && p.stock_qty <= (p.min_stock || 0) }">
                  {{ p.stock_qty < 1 ? $t('pos.out') : $t('pos.left', { n: p.stock_qty, u: p.unit || '' }) }}
                </span>
              </div>
            </button>
          </template>

          <!-- บริการ -->
          <button v-for="s in shownServices" :key="`svc${s.id}`" type="button" class="tile svc" @click="addService(s)">
            <div class="thumb"><v-icon icon="mdi-wrench-outline" size="34" /></div>
            <div class="name">{{ locName(s, locale) }}</div>
            <div class="meta">{{ s.code }}</div>
            <div class="foot"><span v-if="noPrice(s)" class="stock text-warning">{{ $t('zp.none') }}</span><span v-else class="price">฿{{ baht(s.price) }}</span><span class="stock">{{ $t(s.is_diagnosis ? 'sv.diag' : 'c.service') }}</span></div>
          </button>
        </div>
        <div v-if="!loadError && !loading && !shownSets.length && !shownServices.length && (!showProducts || !products.length)" class="state">
          <v-icon icon="mdi-magnify" size="32" class="muted" />
          <div class="muted">{{ vehicle ? $t('fit.none', { v: vehicleText(vehicle) }) : q ? $t('pos.noMatch', { q }) : $t('c.empty') }}</div>
        </div>
      </div>
    </section>

    <!-- ===== ขวา: บิล + รับเงิน (หน้าเดียว) ===== -->
    <component :is="wide ? 'aside' : VNavigationDrawer" v-bind="wide ? {} : { modelValue: cartOpen, location: 'right', temporary: true, width: 440 }" class="cart" @update:model-value="cartOpen = $event">
      <div class="cart-inner">
        <!-- ขายสำเร็จ: แสดงในแผงเดิม ไม่เปิด dialog -->
        <div v-if="done" class="done" role="status" aria-live="polite">
          <div class="done-head">
            <v-icon icon="mdi-check-circle" color="success" size="44" />
            <div>
              <div class="done-title">{{ $t('pos.doneTitle') }}</div>
              <div class="muted small">{{ done.number }}<template v-if="done.customer"> · {{ done.customer }}</template></div>
            </div>
            <v-spacer />
            <v-btn v-if="!wide" icon="mdi-close" variant="text" size="small" :aria-label="$t('c.close')" @click="newSale" />
          </div>
          <div v-if="done.change" class="done-change">
            <div class="small">{{ $t('pay.change') }}</div>
            <div class="num">{{ done.change }}</div>
          </div>
          <div class="done-grid">
            <span class="muted">{{ $t('c.grandTotal') }}</span><span class="num">฿{{ thb(done.total) }}</span>
            <template v-for="(r, k) in done.received" :key="k">
              <span class="muted">{{ k === 0 ? $t('pay.received') : '' }}</span>
              <span class="num">{{ r.text }} <span class="muted small">· {{ r.method }}<template v-if="r.rate"> · {{ r.rate }}</template></span></span>
            </template>
            <template v-if="done.rounding"><span class="muted">{{ $t('pay.rounding') }}</span><span class="num muted">฿{{ thb(done.rounding) }}</span></template>
            <template v-if="done.balance"><span class="muted">{{ $t('pos.stateCredit') }}</span><span class="num text-warning">฿{{ thb(done.balance) }}</span></template>
          </div>
          <div class="done-actions">
            <v-btn variant="flat" color="primary" size="large" block prepend-icon="mdi-cart-plus" @click="newSale">{{ $t('pos.newSale') }} <kbd class="kbd on-dark ml-2">F9</kbd></v-btn>
            <div class="d-flex ga-2">
              <v-btn variant="outlined" class="flex-grow-1" prepend-icon="mdi-printer-outline" @click="printReceipt">{{ $t('pos.printReceipt') }}</v-btn>
              <v-btn variant="text" :to="{ name: 'order', params: { id: done.id } }">{{ $t('pos.viewBill') }}</v-btn>
            </div>
          </div>
        </div>

        <template v-else>
          <div class="cart-head">
            <v-autocomplete
              v-model="customer" :items="customers" :item-title="custTitle" return-object clearable no-filter hide-details :label="$t('c.customer')" density="compact"
              :placeholder="$t('c.walkIn')" persistent-placeholder prepend-inner-icon="mdi-account-outline" @update:search="(v) => { custQ = v || ''; searchCustomers(v); }"
            >
              <template v-if="canAddCust" #append-item>
                <v-divider />
                <v-list-item prepend-icon="mdi-account-plus-outline" class="text-primary" @click="quickCust = true">
                  <v-list-item-title>{{ custQ ? $t('cust.addNamed', { q: custQ }) : $t('cust.quickAdd') }}</v-list-item-title>
                </v-list-item>
              </template>
              <template v-if="canAddCust" #no-data>
                <v-list-item prepend-icon="mdi-account-plus-outline" class="text-primary" @click="quickCust = true">
                  <v-list-item-title>{{ custQ ? $t('cust.addNamed', { q: custQ }) : $t('cust.quickAdd') }}</v-list-item-title>
                </v-list-item>
              </template>
            </v-autocomplete>
            <CustomerQuickAdd v-model="quickCust" :seed="custQ" @created="onCustCreated" />
            <div class="cust-meta">
              <span class="level" :class="level">{{ $t(`level.${level}`) }}</span>
              <span v-if="app.settings.credit_enabled && customer?.credit_limit" class="muted">{{ $t('sale.creditInfo', { a: thb(customer.credit_limit), d: customer.credit_days }) }}</span>
              <v-spacer />
              <v-btn v-if="cart.length" variant="text" size="small" prepend-icon="mdi-delete-outline" @click="clearCart">{{ $t('pos.clear') }}</v-btn>
              <v-btn v-if="!wide" icon="mdi-close" variant="text" size="small" :aria-label="$t('c.close')" @click="cartOpen = false" />
            </div>
          </div>

          <div class="lines">
            <div v-if="!cart.length" class="empty">
              <v-icon icon="mdi-cart-outline" size="36" />
              <div>{{ $t('pos.emptyCart') }}</div>
              <div class="small">{{ $t('pos.emptyHint') }}</div>
            </div>
            <div v-for="(i, k) in cart" :key="i.key" class="line" :class="{ flash: flash === i.key, warn: i.item_type === 'product' && i.qty > i.stock }">
              <button type="button" class="line-name" :aria-expanded="editing === i.key" @click="editing = editing === i.key ? null : i.key">
                <div class="ln">{{ i.description }}</div>
                <div class="small muted">
                  <template v-if="i.item_type === 'product'">{{ i.sku }} · ฿{{ thb(i.unit_price_thb) }}</template>
                  <template v-else>{{ $t('c.service') }} · ฿{{ thb(i.unit_price_thb) }}</template>
                  <template v-if="i.discount_thb"> − {{ thb(i.discount_thb) }}</template>
                </div>
                <div v-if="i.item_type === 'product' && i.qty > i.stock" class="small text-warning">{{ $t('pos.onlyLeft', { n: i.stock }) }}</div>
              </button>
              <div class="stepper">
                <button type="button" :aria-label="$t('pos.less')" :disabled="i.qty <= 1" @click="setQty(i, i.qty - 1)"><v-icon icon="mdi-minus" size="16" /></button>
                <input :value="i.qty" inputmode="numeric" :aria-label="$t('c.qty')" @change="setQty(i, parseInt($event.target.value.replace(/\D/g, ''), 10))">
                <button type="button" :aria-label="$t('pos.more')" :disabled="i.item_type === 'product' && i.qty >= i.stock" @click="setQty(i, i.qty + 1)"><v-icon icon="mdi-plus" size="16" /></button>
              </div>
              <div class="line-total num">{{ thb(lineTotal(i)) }}</div>
              <v-btn icon="mdi-close" variant="text" size="x-small" class="line-x" :aria-label="$t('c.remove')" @click="removeLine(k)" />
              <div v-if="editing === i.key && (canOverride || i.item_type === 'service')" class="line-edit">
                <MoneyInput v-model="i.unit_price_thb" satang :label="$t('c.unitPrice')" suffix="THB" hide-details @update:model-value="i.touched = true" />
                <MoneyInput v-if="canOverride" v-model="i.discount_thb" satang :label="$t('c.discount')" suffix="THB" hide-details />
              </div>
            </div>
          </div>

          <!-- ===== รับเงิน ===== -->
          <div class="checkout">
            <div v-if="cart.length && (canOverride || subtotal !== total)" class="sums">
              <span class="muted">{{ $t('pos.items', { n: count }) }} · <span class="num">{{ thb(subtotal) }}</span></span>
              <template v-if="canOverride && cart.length">
                <MoneyInput v-if="showDisc || discount" v-model="discount" satang hide-details density="compact" class="disc" :label="$t('sale.billDiscount')" />
                <v-btn v-else variant="text" size="x-small" color="primary" prepend-icon="mdi-tag-outline" @click="showDisc = true">{{ $t('sale.billDiscount') }}</v-btn>
              </template>
            </div>
            <div v-if="vat" class="small muted">{{ $t('sale.vatIncluded', { r: app.settings.vat_rate }) }} ฿{{ thb(vat) }}</div>

            <!-- ยอดที่ต้องรับ: แสดงเป็นสกุลที่ลูกค้าจ่ายจริง (ตัวใหญ่) บาทเป็นบรรทัดรอง -->
            <div class="due-row">
              <div class="min-w-0">
                <div class="small muted">{{ $t('pay.due') }} · {{ heroCur }}<template v-if="cart.length"> · {{ $t('pos.items', { n: count }) }}</template></div>
                <div class="due-amt num">{{ heroDue }}</div>
                <div v-if="cart.length && dueSub" class="due-sub small muted num">{{ dueSub }}</div>
              </div>
              <div class="due-side">
                <span v-if="payState" class="state-chip" :class="payState">{{ $t(`pos.state_${payState}`) }}</span>
                <v-btn v-if="cart.length" variant="text" size="small" color="primary" class="px-1" prepend-icon="mdi-cash-multiple" @click="openSplit">
                  {{ $t('pos.splitShort') }} <kbd class="kbd ml-1">F8</kbd>
                </v-btn>
              </div>
            </div>
            <div v-if="noRateCurs.length" class="small muted">{{ $t('pos.noRateFor', { c: noRateCurs.join(', ') }) }}</div>

            <template v-if="!isSplit && cart.length">
              <div class="pay-grid">
                <div class="seg" role="radiogroup" :aria-label="$t('pay.method')">
                  <button v-for="m in METHODS" :key="m.v" type="button" role="radio" :aria-checked="method === m.v" class="seg-btn" :class="{ on: method === m.v }" @click="setMethod(m.v)">
                    <v-icon :icon="m.icon" size="18" /><span>{{ $t(`method.${m.v}`) }}</span>
                  </button>
                </div>
                <div class="seg" role="radiogroup" :aria-label="$t('c.currency')">
                  <button v-for="c in curs" :key="c" type="button" role="radio" :aria-checked="payCur === c" class="seg-btn cur" :class="{ on: payCur === c }" @click="setCur(c)">{{ c }}</button>
                </div>
              </div>
              <div class="amount-row">
                <MoneyInput
                  ref="amountEl" v-model="amountIn" :decimals="D.DECIMALS[payCur]" :suffix="payCur" class="cash-in" hide-details
                  :label="credit ? $t('pos.payNow') : $t('pay.received')" :placeholder="needFill ? $t('pos.exactPlaceholder') : ''" persistent-placeholder
                  @keydown.enter.prevent="primary" @keydown.esc="amountIn = null"
                />
              </div>
              <div v-if="!credit && method === 'cash' && quick.length" class="quick">
                <button v-for="v in quick" :key="v" type="button" class="qbtn" @click="amountIn = v; focusAmount()">{{ quickLabel(v) }}</button>
              </div>
              <div v-if="payCur !== 'THB' && amountIn && plan.change <= 0" class="rate-line small muted">
                <span>{{ $t('pay.received') }} = ฿{{ thb(received) }}</span>
              </div>
              <AccountSelect v-model="accountId" :method="method" :currency="payCur" class="mt-2" />
              <div v-if="method !== 'cash'" class="small muted mt-1">
                {{ $t('pos.nonCashHint') }}
                <a v-if="method === 'transfer'" href="#" class="link" @click.prevent="qrDlg = true">{{ $t('pos.qrDetails') }}</a>
              </div>
            </template>

            <!-- แบ่งจ่าย: สรุปบรรทัดที่ตั้งไว้ -->
            <div v-else-if="isSplit" class="split-box">
              <div v-for="(l, k) in split" :key="k" class="row">
                <span>{{ $t(`method.${l.method}`) }} · {{ l.currency }}</span>
                <span class="num">{{ cur(l.amount, l.currency) }}<span v-if="l.currency !== 'THB'" class="muted small"> = ฿{{ thb(toBaseOf(l.amount, l.currency)) }}</span></span>
              </div>
              <div class="d-flex ga-2 mt-1">
                <v-btn variant="text" size="small" color="primary" class="px-1" prepend-icon="mdi-pencil-outline" @click="openSplit">{{ $t('c.edit') }}</v-btn>
                <v-btn variant="text" size="small" class="px-1" prepend-icon="mdi-close" @click="split = []">{{ $t('pos.simplePay') }}</v-btn>
              </div>
            </div>

            <!-- ผลการรับเงิน: ยังขาด / เงินทอน -->
            <div v-if="cart.length && received > 0 && shortBy > 0" class="result short">
              <span>{{ credit ? $t('pos.stateCredit') : $t('pay.remaining') }}</span><span class="num">{{ remainingText }}</span>
            </div>
            <div v-if="over > 0 && plan.change <= 0 && !autoAmount" class="small muted mt-1">{{ $t('pos.roundingNote', { a: `฿${thb(plan.rounding)}` }) }}</div>
            <div v-if="plan.change > 0" class="result change">
              <div class="d-flex align-center justify-space-between ga-2">
                <div class="min-w-0">
                  <div class="small">{{ $t('pay.change') }}</div>
                  <div class="change-amt num">{{ plan.text }}</div>
                </div>
                <div v-if="changeOptions.length > 1" class="seg small-seg" role="radiogroup" :aria-label="$t('pos.changeIn')">
                  <button v-for="o in changeOptions" :key="o.c" type="button" role="radio" :aria-checked="changeCur === o.c" class="seg-btn cur" :class="{ on: changeCur === o.c }" @click="changeCur = o.c">{{ o.c }}</button>
                </div>
              </div>
              <div v-if="plan.rounding > 0" class="small">{{ $t('pos.roundingNote', { a: `฿${thb(plan.rounding)}` }) }}</div>
            </div>

            <div v-if="canCredit" class="opts">
              <v-spacer />
              <v-switch v-model="credit" :label="$t('pos.creditSwitch')" color="warning" hide-details density="compact" inset />
            </div>
            <div v-if="credit" class="small text-warning">{{ $t('pos.creditHint') }}</div>
            <div v-if="payProblem && (received > 0 || problems.length || !canPay)" class="problem">{{ payProblem }}</div>

            <v-btn
              variant="flat" color="primary" size="x-large" block class="pay-btn" :loading="busy" :disabled="primaryDisabled" @click="primary"
            >
              <span class="pay-row">
                <span>{{ confirmLabel }}<kbd v-if="wide" class="kbd on-dark ml-2">F9</kbd></span>
                <span class="num">{{ heroDue }}</span>
              </span>
            </v-btn>
            <div class="hint muted"><kbd class="kbd">F9</kbd> {{ $t('pos.keyConfirm') }} · <kbd class="kbd">F4</kbd> {{ $t('pos.keyAmount') }} · <kbd class="kbd">F2</kbd> {{ $t('pos.keySearch') }}</div>
          </div>
        </template>
      </div>
    </component>

    <!-- แถบล่างบนแท็บเล็ต/มือถือ -->
    <div v-if="!wide" class="mobile-bar">
      <v-btn variant="flat" color="primary" class="flex-grow-1" size="large" :disabled="!cart.length && !done" @click="cartOpen = true">
        <span class="pay-row"><span><v-icon icon="mdi-cart-outline" size="18" /> {{ $t('pos.cart') }} · {{ count }}</span><span class="num">฿{{ thb(total) }}</span></span>
      </v-btn>
    </div>

    <!-- ===== แบ่งจ่ายหลายช่องทาง / หลายสกุล ===== -->
    <v-dialog v-model="splitDlg.show" max-width="640">
      <v-card>
        <v-card-title class="pt-5 px-6">{{ $t('pos.multiPay') }}</v-card-title>
        <v-card-text class="px-6">
          <PaymentLines v-model="splitDlg.lines" :due="total" />
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-btn variant="text" @click="splitDlg.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-spacer />
          <v-btn variant="flat" color="primary" prepend-icon="mdi-check" @click="applySplit">{{ $t('pos.useSplit') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- ===== QR: ยอดและบัญชีปลายทาง ===== -->
    <v-dialog v-model="qrDlg" max-width="460">
      <v-card class="text-center">
        <v-card-title class="pt-5 px-6">{{ $t('pos.qrTitle') }}</v-card-title>
        <v-card-text class="px-6">
          <div class="qr-amt num">{{ cur(amountIn || dueIn(payCur), payCur) }}</div>
          <div v-if="payCur !== 'THB'" class="small muted">= ฿{{ thb(total) }} · {{ rateLabel(payCur, rateOf(payCur)) }}</div>
          <div v-if="qrAccount" class="qr-acct">
            <div class="font-weight-medium">{{ qrAccount.name }}</div>
            <div v-if="qrAccount.bank_name || qrAccount.account_no" class="muted">{{ [qrAccount.bank_name, qrAccount.account_no].filter(Boolean).join(' · ') }}</div>
          </div>
          <div v-else class="small text-warning mt-3">{{ $t('pos.qrNoAccount', { c: payCur }) }}</div>
          <div class="small muted mt-3">{{ $t('pos.qrRef') }}: <b>{{ clientRef.slice(-8).toUpperCase() }}</b></div>
          <div class="small muted mt-1">{{ $t('pos.qrHint') }}</div>
        </v-card-text>
        <v-card-actions class="px-6 pb-5">
          <v-btn variant="text" @click="qrDlg = false">{{ $t('c.close') }}</v-btn>
          <v-spacer />
          <v-btn variant="flat" color="primary" prepend-icon="mdi-check" :loading="busy" :disabled="primaryDisabled" @click="qrReceived">{{ $t('pos.qrReceived') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.pos { display: grid; grid-template-columns: minmax(0, 1fr); height: calc(100dvh - 64px); background: var(--c-bg); }
.pos.wide { grid-template-columns: minmax(0, 1fr) 420px; }
@media (min-width: 1440px) { .pos.wide { grid-template-columns: minmax(0, 1fr) 460px; } }
.catalog { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: var(--sp-4) var(--sp-4) 0; }
.bar { display: flex; gap: var(--sp-3); align-items: center; }
.search { flex: 1; }
.search :deep(.v-field) { background: var(--c-surface); }
.kbd { font: 600 12px/1 var(--font); color: var(--c-muted); border: 1px solid var(--c-border); border-radius: 4px; padding: 3px 5px; }
.cd-btn { flex: none; border-radius: var(--r-sm); height: 40px; width: 40px; border-color: var(--c-border-strong); }
@media (min-width: 601px) and (max-width: 700px) { .more { display: none; } }
/* โทรศัพท์: ช่องสแกน/ค้นหาเต็มแถว (เดิมเหลือ ~8 ตัวอักษร), ปุ่มสั่งจองกลับมาให้เห็น (ฟีเจอร์ต้องมองเห็น), ไม่มีคีย์บอร์ด = ไม่แสดง F2 */
@media (max-width: 600px) {
  .bar { flex-wrap: wrap; gap: var(--sp-2); }
  .search { flex: 1 1 100%; }
  .search :deep(.kbd) { display: none; }
  .bar > :deep(.v-btn), .bar > :deep(.vf-btn) { flex: 1 1 0; min-width: 0; }
  .bar > .cd-btn { flex: 0 0 auto; }
  /* ข้อความปุ่มยาว (EN "Pre-order / deposit") ตัดคำในปุ่ม ไม่ดันหน้ากว้างเกินจอ (เดิม 382px) */
  .bar > :deep(.v-btn) .v-btn__content { white-space: normal; line-height: 1.15; min-width: 0; }
  .bar > :deep(.v-btn) { height: auto !important; min-height: 40px; }
}

.chips { display: flex; flex-wrap: nowrap; gap: var(--sp-2); padding: var(--sp-3) 0; min-width: 0; overflow: hidden; } /* แถวเดียวเสมอ ที่ล้นอยู่ในเมนู ເພີ່ມເຕີມ */
.chips-measure { position: absolute; visibility: hidden; pointer-events: none; height: 0; padding: 0; left: -9999px; top: 0; }
.chip { flex: none; }
.chip-more { gap: 4px; padding-right: var(--sp-2); }
.chip-more.open:not(.on) { border-color: var(--c-primary); }
.more-n { display: inline-grid; place-items: center; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; background: var(--c-surface-2); color: var(--c-muted); font-size: 12px; font-weight: 600; }
.more-card { min-width: 240px; max-width: 320px; }
.more-list { max-height: 360px; overflow-y: auto; }
.chip {
  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; height: 34px; padding: 0 var(--sp-3); border-radius: 999px;
  border: 1px solid var(--c-border); background: var(--c-surface); color: var(--c-text); font-size: var(--fs-sm);
}
.chip:hover { border-color: var(--c-border-strong); }
.chip.on { background: var(--c-select-bg); border-color: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.chip:focus-visible, .tile:focus-visible, .qbtn:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.chip.on:focus-visible { outline-color: var(--c-text); }

.grid-wrap { position: relative; flex: 1; overflow-y: auto; padding-bottom: var(--sp-4); }
.loader { position: sticky; top: 0; z-index: 1; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(176px, 1fr)); gap: var(--sp-3); }
/* มือถือ: 2 คอลัมน์ เห็นสินค้าพร้อมกันหลายตัว (เดิม 1 ใบเต็มจอ ต้องเลื่อนมาก) */
@media (max-width: 600px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); } .thumb { aspect-ratio: 16 / 10; } }
.tile {
  display: flex; flex-direction: column; text-align: left; background: var(--c-surface); border: 1px solid var(--c-border); border-radius: var(--r-md);
  padding: var(--sp-2); gap: 2px; transition: border-color 0.12s, transform 0.08s; min-width: 0;
}
.tile:hover:not(:disabled) { border-color: var(--c-primary); }
.tile:active:not(:disabled) { transform: scale(0.98); }
.tile:disabled { cursor: not-allowed; }
/* ของหมด: จางเฉพาะรูปและราคา ชื่อยังอ่านได้ */
.tile:disabled .thumb, .tile:disabled .price { opacity: 0.45; }
.tile:disabled .name { color: var(--c-muted); }
.tile.flash { border-color: var(--c-primary); box-shadow: 0 0 0 2px var(--c-primary-soft); }
.thumb {
  position: relative; aspect-ratio: 4 / 3; border-radius: var(--r-sm); background: var(--c-surface-2); display: grid; place-items: center; color: var(--c-faint);
  overflow: hidden; margin-bottom: var(--sp-1);
}
.thumb img { width: 100%; height: 100%; object-fit: cover; }
.set-thumb { background: var(--c-steel-soft); color: var(--c-steel); }
.badge { position: absolute; left: 6px; top: 6px; background: var(--c-primary-fill); color: var(--c-on-primary); font-size: 12px; padding: 1px 8px; border-radius: 999px; }
.in-cart { position: absolute; right: 6px; top: 6px; min-width: 24px; height: 24px; border-radius: 12px; background: var(--c-primary-fill); color: var(--c-on-primary); font-size: 13px; font-weight: 600; display: grid; place-items: center; padding: 0 6px; }
/* ชื่อสินค้าเต็มเสมอ ไม่ตัด … — รุ่นย่อยต่างกันแค่ท้ายชื่อ (ซ้าย/ขวา, หน้า/หลัง, ปี) ถ้าตัดจะหยิบผิด */
.name { font-weight: 600; font-size: var(--fs-sm); line-height: 1.45; min-height: 2.9em; overflow-wrap: anywhere; }
.meta { font-size: 12px; color: var(--c-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* ของในชุด: เห็นเต็ม (ซ้าย/ขวา ต่างกันท้ายชื่อ) */
.meta.set-items { white-space: normal; overflow-wrap: anywhere; }
.foot { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-2); margin-top: auto; padding-top: var(--sp-1); }
.price { font-size: var(--fs-md); font-weight: 800; font-variant-numeric: tabular-nums; color: var(--c-text); }
.stock { font-size: 12px; color: var(--c-muted); white-space: nowrap; }
.stock.low { color: var(--c-warning); }
.stock.out { color: var(--c-error); }
.state { display: flex; flex-direction: column; align-items: center; gap: var(--sp-2); padding: var(--sp-8) 0; text-align: center; }

.cart { background: var(--c-surface); border-left: 1px solid var(--c-border); min-height: 0; }
aside.cart { display: flex; flex-direction: column; }
.cart-inner { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.cart-head { padding: var(--sp-3) var(--sp-4) var(--sp-1); border-bottom: 1px solid var(--c-border); }
.cust-meta { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-1); font-size: var(--fs-xs); min-height: 28px; }
.level { padding: 1px 8px; border-radius: 999px; background: var(--c-surface-2); color: var(--c-text); font-weight: 600; white-space: nowrap; flex-shrink: 0; }
.cust-meta > .muted { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.level.wholesale { background: var(--c-success-soft); color: var(--c-success); }
.level.dealer { background: var(--c-primary-soft); color: var(--c-primary-text); }
.lines { flex: 1; min-height: 96px; overflow-y: auto; padding: 0 var(--sp-4); container-type: inline-size; }
/* ตะกร้าแคบ (มือถือ): ชื่อสินค้าเต็มแถวของตัวเอง ไม่บีบเหลือคอลัมน์แคบจนตัดกลางคำ · จำนวน/ยอด/ลบ อยู่แถวล่าง */
@container (max-width: 400px) {
  .line { row-gap: 4px; }
  .line-name { grid-column: 1 / -1; }
  .line .stepper { justify-self: start; }
}
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-1); color: var(--c-muted); padding: var(--sp-6) var(--sp-4); text-align: center; }
.small { font-size: var(--fs-xs); }
/* แถวสินค้าแบบกะทัดรัด: ชื่อ | จำนวน | ยอด | ลบ */
.line { display: grid; grid-template-columns: minmax(0, 1fr) auto 84px 28px; gap: var(--sp-2); align-items: center; padding: var(--sp-2) 0; border-bottom: 1px solid var(--c-border); transition: background 0.3s; }
.line.flash { background: var(--c-primary-soft); }
.line-name { text-align: left; min-width: 0; }
.ln { font-weight: 600; font-size: var(--fs-sm); line-height: 1.4; overflow-wrap: anywhere; }
.line-total { font-weight: 600; text-align: right; font-size: var(--fs-sm); }
.stepper { display: inline-flex; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.stepper button { width: 28px; height: 30px; display: grid; place-items: center; }
.stepper button:hover:not(:disabled) { background: var(--c-primary-soft); }
.stepper button:disabled { opacity: 0.35; }
.stepper input { width: 36px; text-align: center; font-variant-numeric: tabular-nums; border-left: 1px solid var(--c-border); border-right: 1px solid var(--c-border); outline: none; font-size: var(--fs-sm); }
.line-edit { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); }

.checkout { border-top: 1px solid var(--c-border); padding: var(--sp-2) var(--sp-4) var(--sp-3); background: var(--c-surface); box-shadow: 0 -6px 16px -12px rgba(0, 0, 0, 0.5); }
.sums { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); min-height: 30px; font-size: var(--fs-sm); }
.disc { max-width: 170px; }
.min-w-0 { min-width: 0; }
.due-row > .min-w-0 { flex: 1; }
.due-row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--sp-2); }
.due-amt { font-size: 30px; font-weight: 800; color: var(--c-text); line-height: 1.2; overflow-wrap: anywhere; text-align: left; }
.due-side { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex: none; }
.due-sub { margin-top: 2px; text-align: left; }
.state-chip { font-size: 12px; font-weight: 600; padding: 2px 10px; border-radius: 999px; white-space: nowrap; }
.state-chip.unpaid { background: var(--c-surface-2); color: var(--c-muted); }
.state-chip.partial, .state-chip.waiting { background: var(--c-warning-soft); color: var(--c-warning); }
.state-chip.paid { background: var(--c-success-soft); color: var(--c-success); }
.pay-grid { display: grid; grid-template-columns: 1fr auto; gap: var(--sp-2); margin-top: var(--sp-2); }
.seg { display: flex; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.seg-btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 38px; padding: 0 var(--sp-2); font-size: var(--fs-sm); border-left: 1px solid var(--c-border); white-space: nowrap; }
.seg-btn:first-child { border-left: 0; }
.seg-btn.cur { font-weight: 600; min-width: 48px; }
.seg-btn:hover:not(.on) { background: var(--c-bg); }
.seg-btn.on { background: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.seg-btn:focus-visible { outline: 2px solid var(--c-focus); outline-offset: -2px; }
.seg-btn.on:focus-visible { outline-color: var(--c-focus); outline-offset: -4px; }
.small-seg .seg-btn { height: 28px; min-width: 44px; font-size: 12px; }
.amount-row { margin-top: var(--sp-2); }
.cash-in :deep(input) { font-size: 20px; font-weight: 600; }
.quick { display: flex; gap: var(--sp-1); margin-top: var(--sp-1); }
.qbtn { flex: 1 1 0; min-width: 0; height: 34px; border: 1px solid var(--c-border); border-radius: var(--r-sm); font-variant-numeric: tabular-nums; font-weight: 600; font-size: var(--fs-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qbtn:hover { border-color: var(--c-primary); background: var(--c-primary-soft); }
.qbtn:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.rate-line { display: flex; justify-content: flex-end; gap: var(--sp-2); margin-top: var(--sp-1); }
.rate-line span { display: inline-flex; align-items: center; gap: 2px; }
.split-box { margin-top: var(--sp-2); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--c-border); border-radius: var(--r-sm); }
.split-box .row { display: flex; justify-content: space-between; gap: var(--sp-2); font-size: var(--fs-sm); padding: 2px 0; }
.result { margin-top: var(--sp-2); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); font-weight: 600; }
.result.short { display: flex; justify-content: space-between; gap: var(--sp-2); background: var(--c-warning-soft); color: var(--c-warning); }
.result.change { background: var(--c-success-soft); color: var(--c-success); }
.change-amt { font-size: 22px; font-weight: 700; line-height: 1.25; }
@media (max-height: 860px) {
  .hint { display: none; }
  .pay-btn { height: 50px !important; }
  .due-amt { font-size: 24px; }
  .seg-btn { height: 34px; }
  .qbtn { height: 30px; }
  .change-amt { font-size: 19px; }
  .result { padding: 6px var(--sp-3); }
}
@media (max-width: 1099px), (pointer: coarse) {
  .stepper button { width: 40px; height: 40px; }
  .stepper input { width: 44px; }
  .line { grid-template-columns: minmax(0, 1fr) auto 84px 40px; }
  .line-x { width: 40px !important; height: 40px !important; }
  .seg-btn { height: 44px; }
  .small-seg .seg-btn { height: 36px; }
  .qbtn { height: 44px; }
  .hint { display: none; }
}
.opts { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-1); min-height: 36px; }
.problem { font-size: var(--fs-xs); color: var(--c-warning); padding: 2px 0; }
.pay-btn { margin-top: var(--sp-2); height: 56px !important; font-size: var(--fs-md); font-weight: 600; }
.pay-btn :deep(.v-btn__content), .mobile-bar :deep(.v-btn__content) { width: 100%; }
.pay-row { display: flex; width: 100%; justify-content: space-between; align-items: center; gap: var(--sp-3); }
/* ข้อความปุ่มยาว (EN "Confirm payment · complete") ขึ้น 2 บรรทัด ยอดเงินไม่ถูกตัด */
.pay-row > span:first-child { flex: 1 1 auto; min-width: 0; white-space: normal; text-align: left; line-height: 1.2; }
.pay-row > .num { flex: none; }
.hint { font-size: 12px; text-align: center; margin-top: var(--sp-1); }
.kbd.on-dark { color: var(--c-on-primary); border-color: currentColor; opacity: 0.85; }
.link { color: var(--c-primary-text); }

.done { display: flex; flex-direction: column; gap: var(--sp-3); padding: var(--sp-4); height: 100%; overflow-y: auto; }
.done-head { display: flex; align-items: center; gap: var(--sp-3); }
.done-title { font-size: var(--fs-lg); font-weight: 700; }
.done-change { padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); background: var(--c-success-soft); color: var(--c-success); }
.done-change .num { font-size: 32px; font-weight: 700; line-height: 1.25; }
.done-grid { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-1) var(--sp-4); padding: var(--sp-3) var(--sp-4); background: var(--c-bg); border-radius: var(--r-sm); }
.done-grid > :nth-child(even) { text-align: right; }
.done-actions { display: flex; flex-direction: column; gap: var(--sp-2); margin-top: auto; }

.qr-amt { font-size: 32px; font-weight: 800; color: var(--c-text); margin-top: var(--sp-2); }
.qr-acct { margin-top: var(--sp-3); padding: var(--sp-3); border-radius: var(--r-sm); background: var(--c-bg); }

.mobile-bar {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4);
  background: var(--c-surface); border-top: 1px solid var(--c-border);
}
.pos:not(.wide) .catalog { padding-bottom: 72px; }
</style>
