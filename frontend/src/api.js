// เรียก backend: โยน ApiError ที่มี code เพื่อให้หน้าจอแปลเป็นข้อความได้
export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };
export const getToken = () => localStorage.getItem('tk_token');
export const setToken = (t) => (t ? localStorage.setItem('tk_token', t) : localStorage.removeItem('tk_token'));

// server ยังไม่พร้อม (เพิ่งเปิด backend / Vite proxy ต่อไม่ติด) → GET ลองซ้ำเองสักพักก่อนแจ้ง error
// ไม่ลองซ้ำ POST/PUT/DELETE เพราะอาจทำรายการซ้ำ
const RETRY_WAIT = [500, 1000, 1500, 2000, 3000, 4000, 4000, 4000]; // รวม ~20 วินาที (backend เปิดใหม่ใช้ ~10 วินาที)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const notReady = (e) => e.status === 0 || e.code === 'SERVER_DOWN';

async function request(method, url, body, isForm) {
  if (method !== 'GET') return send(method, url, body, isForm);
  for (let i = 0; ; i += 1) {
    try { return await send(method, url, body, isForm); } catch (e) {
      if (!notReady(e) || i >= RETRY_WAIT.length) throw e;
      await sleep(RETRY_WAIT[i]);
    }
  }
}

async function send(method, url, body, isForm) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !isForm) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`/api${url}`, { method, headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach server');
  }
  let data = null;
  try { data = await res.json(); } catch { /* ไม่มี body */ }
  if (!res.ok) {
    // backend ตอบ error เป็น JSON เสมอ · 5xx ที่ไม่มี JSON = proxy ต่อ backend ไม่ได้ (ยังไม่เปิด/กำลังเริ่ม)
    if (res.status >= 500 && !data) throw new ApiError(res.status, 'SERVER_DOWN', 'Server is not ready');
    if (res.status === 401 && !url.startsWith('/auth/login')) onUnauthorized();
    const e = data?.error || {};
    throw new ApiError(res.status, e.code || 'SERVER_ERROR', e.message || res.statusText, e.details);
  }
  // บันทึกเรื่องงานซ่อม/บิลแล้ว → เลขที่เมนูและกระดิ่งนับใหม่ทันที ไม่ต้องรอรอบ 30 วินาที
  if (method !== 'GET' && /^\/(jobs|job-|repairs|part-requests|sales-orders)/.test(url)) window.dispatchEvent(new Event('tk:job-saved'));
  return data;
}

const qs = (params) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') p.append(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export default {
  get: (url, params) => request('GET', url + qs(params)),
  post: (url, body) => request('POST', url, body || {}),
  put: (url, body) => request('PUT', url, body || {}),
  del: (url) => request('DELETE', url),
  upload: (url, file, fields = {}) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    for (const f of [].concat(file)) fd.append('file', f); // ไฟล์เดียวหรือหลายไฟล์
    return request('POST', url, fd, true);
  },
};
