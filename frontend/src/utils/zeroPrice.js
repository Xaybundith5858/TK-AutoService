// C93: ค่าบริการราคา 0 (ยังไม่ตั้งราคา) ต้องยืนยันก่อนออกใบเสนอราคา/บิล · server เป็นคนตรวจ หน้าจอแค่ถามแล้วส่งซ้ำ
/** send(extra) = เรียก API โดยรวม extra เข้า body · คืน null = ผู้ใช้กลับไปใส่ราคา */
export async function withZeroConfirm(app, t, send) {
  try { return await send({}); } catch (e) {
    if (e.code !== 'ZERO_PRICE_SERVICE') throw e;
    if (!(await askZero(app, t, e.details?.names || []))) return null;
    return send({ confirm_zero: true });
  }
}
export const askZero = (app, t, names) => app.confirm(t('zp.title'), `${names.join(', ')}\n${t('zp.text')}`, true, { ok: t('zp.free'), cancel: t('zp.back') });
/** บริการที่ยังไม่ได้ตั้งราคา (รายชั่วโมงใช้อัตราร้านได้) */
export const noPrice = (s) => s.pricing !== 'hourly' && !(Number(s.price) > 0);
