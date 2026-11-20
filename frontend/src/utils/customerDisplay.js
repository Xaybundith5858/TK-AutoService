// จอลูกค้า (จอที่ 2 ต่อเครื่องเดียวกัน): หน้าขายส่งสถานะผ่าน BroadcastChannel → หน้า /customer-display แสดงผล
// ไม่ผ่าน server · ส่งเฉพาะข้อมูลที่ลูกค้าเห็นได้ (ไม่มีต้นทุน ไม่มีคงเหลือ)
const NAME = 'tk-customer-display';
let ch;
let last = null;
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
  channel()?.postMessage(last);
}

/** หน้าจอลูกค้าเรียก: ฟังสถานะ + ขอสถานะล่าสุด · คืนฟังก์ชันเลิกฟัง */
export function subscribeDisplay(fn) {
  if (!('BroadcastChannel' in window)) return () => {};
  const c = new BroadcastChannel(NAME);
  c.onmessage = (e) => { if (e.data?.type === 'state') fn(e.data.state); };
  c.postMessage({ type: 'hello' });
  return () => c.close();
}

/** เปิดหน้าต่างจอลูกค้า (ชื่อหน้าต่างคงที่ = กดซ้ำไม่เปิดซ้อน) · false = browser บล็อก pop-up */
export function openDisplay(href) {
  const w = window.open(href, NAME, 'popup,width=1280,height=800');
  if (!w) return false;
  w.focus();
  return true;
}
