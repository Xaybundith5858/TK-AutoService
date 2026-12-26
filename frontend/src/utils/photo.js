// ย่อรูปจากกล้องมือถือก่อนส่ง (รูปจริงมัก 4–12MB เกินเพดาน 5MB และส่งช้า) → ด้านยาวไม่เกิน 1920px JPEG
// ย่อไม่ได้ (เบราว์เซอร์เปิดไฟล์ไม่ได้) = ส่งไฟล์เดิม ให้ server ตรวจตามปกติ
const MAX = 1920;
export async function shrinkPhoto(file) {
  if (file.size < 600 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise((r) => { c.toBlob(r, 'image/jpeg', 0.85); });
    return blob && blob.size < file.size ? new File([blob], `${file.name.replace(/\.\w+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
