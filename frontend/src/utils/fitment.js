// ข้อมูลกลางเรื่องรถที่สินค้าใส่ได้: ตัวเลือกยี่ห้อ/รุ่น (โหลดครั้งเดียวต่อหน้า) และข้อความแสดงผล
import { reactive } from 'vue';
import api from '../api';

const state = reactive({ makes: [], models: {}, chassis: [], engines: [], positions: [], fitted_makes: [], loaded: false });
let loading = null;

/** ยี่ห้อ/รุ่นที่ใช้จริง (จากสินค้าและรถลูกค้า) — reload: true หลังบันทึกสินค้า */
export function useFitmentOptions({ reload = false } = {}) {
  if ((!state.loaded || reload) && !loading) {
    loading = api.get('/products/fitment-options')
      .then((r) => Object.assign(state, r, { loaded: true }))
      .catch(() => {}) // ไม่มีตัวเลือก = พิมพ์เองได้ ไม่ขวางการทำงาน
      .finally(() => { loading = null; });
  }
  return state;
}

/** "Toyota Hilux Revo AN120 2015–2024 · ໜ້າ" */
export function fitText(f) {
  const years = f.year_from || f.year_to ? `${f.year_from || '…'}–${f.year_to || '…'}` : '';
  const head = [f.make, f.model, f.chassis, years, f.engine, f.drive].filter(Boolean).join(' ');
  return f.position ? `${head} · ${f.position}` : head;
}

/** รถที่เลือกค้น → พารามิเตอร์ API */
export const fitParams = (v) => (v?.make || v?.position
  ? { fit_make: v.make || undefined, fit_model: (v.make && v.model) || undefined, fit_year: (v.make && v.year) || undefined, fit_position: v.position || undefined }
  : {});
export const vehicleText = (v) => {
  const car = [v?.make, v?.model, v?.year].filter(Boolean).join(' ');
  return [car, v?.position].filter(Boolean).join(' · ');
};
