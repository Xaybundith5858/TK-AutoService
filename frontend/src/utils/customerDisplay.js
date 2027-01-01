// จอลูกค้า (จอที่ 2 ต่อเครื่องเดียวกัน): หน้าขายส่งสถานะผ่าน BroadcastChannel → หน้า /customer-display แสดงผล
// ไม่ผ่าน server · ส่งเฉพาะข้อมูลที่ลูกค้าเห็นได้ (ไม่มีต้นทุน ไม่มีคงเหลือ)
// ข้อความ: state (สถานะเต็ม) · ping (หน้าขายยังเปิดอยู่ ทุก 5 วินาที) · bye (หน้าขายปิด/ออกจากหน้า → จอกลับหน้าต้อนรับ)
//          hello (จอเพิ่งเปิด/หลุดแล้วกลับมา → หน้าขายส่งสถานะล่าสุดให้)
const NAME = 'tk-customer-display';
export const PING_MS = 5000;
export const STALE_MS = 15000; // ไม่ได้ยินหน้าขายเกินนี้ = หลุด → จอล้างข้อมูลลูกค้า
let ch;
let last = null;
let timer = null;
const channel = () => {
  if (!('BroadcastChannel' in window)) return null;
  if (!ch) {
    ch = new BroadcastChannel(NAME);
    ch.onmessage = (e) => { if (e.data?.type === 'hello' && last) ch.postMessage(last); }; // จอเพิ่งเปิด → ส่งสถานะล่าสุดให้
  }
  return ch;
};

/** หน้าขายเรียกทุกครั้งที่ตะกร้า/การรับเงินเปลี่ยน */
export function publishDisplay(state) {
  last = { type: 'state', at: Date.now(), state: JSON.parse(JSON.stringify(state)) };
  const c = channel();
  c?.postMessage(last);
  if (c && !timer) timer = setInterval(() => c.postMessage({ type: 'ping', at: Date.now() }), PING_MS);
}

/** หน้าขายปิด/ออกจากหน้า: บอกจอให้กลับหน้าต้อนรับ (ไม่ทิ้งบิลค้างบนจอ) */
export function stopDisplay() {
  clearInterval(timer); timer = null; last = null;
  ch?.postMessage({ type: 'bye', at: Date.now() });
}

/**
 * หน้าจอลูกค้าเรียก: ฟังสถานะ + ขอสถานะล่าสุด · คืนฟังก์ชันเลิกฟัง
 * onState(state) · onLink(online:boolean) — false เมื่อหน้าขายปิดหรือเงียบเกิน STALE_MS
 */
export function subscribeDisplay(onState, onLink = () => {}) {
  if (!('BroadcastChannel' in window)) return () => {};
  const c = new BroadcastChannel(NAME);
  let seen = 0;
  let online = false;
  const setOnline = (v) => { if (v !== online) { online = v; onLink(v); } };
  c.onmessage = (e) => {
    const d = e.data || {};
    if (d.type === 'bye') { seen = 0; setOnline(false); onState(null); return; }
    if (d.type !== 'state' && d.type !== 'ping') return;
    seen = Date.now();
    if (d.type === 'state') onState(d.state);
    else if (!online) c.postMessage({ type: 'hello' }); // ได้ยิน ping หลังหลุด → ขอสถานะเต็มใหม่
    setOnline(true);
  };
  c.postMessage({ type: 'hello' });
  const watch = setInterval(() => {
    if (online && Date.now() - seen > STALE_MS) { setOnline(false); onState(null); }
    if (!online) c.postMessage({ type: 'hello' }); // ลองเรียกหน้าขายซ้ำจนกว่าจะตอบ
  }, PING_MS);
  return () => { clearInterval(watch); c.close(); };
}

/** เปิดหน้าต่างจอลูกค้า (ชื่อหน้าต่างคงที่ = กดซ้ำไม่เปิดซ้อน) · false = browser บล็อก pop-up */
export function openDisplay(href) {
  const w = window.open(href, NAME, 'popup,width=1280,height=800');
  if (!w) return false;
  w.focus();
  return true;
}
