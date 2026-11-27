const crypto = require('crypto');

/** ลายเซ็นสั้นของรหัสผ่านปัจจุบัน ใส่ใน JWT — เปลี่ยนรหัสแล้วค่านี้เปลี่ยน token เก่าจึงใช้ไม่ได้ (ไม่เปิดเผย hash) */
const passwordVersion = (hash) => crypto.createHash('sha256').update(String(hash || '')).digest('base64url').slice(0, 12);

module.exports = { passwordVersion };
