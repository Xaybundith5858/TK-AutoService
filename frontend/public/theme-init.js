// ตั้งธีมก่อนหน้าจอวาดครั้งแรก (กันจอมืดแวบก่อนเปลี่ยนเป็นสว่าง) — ไฟล์แยกเพราะ CSP `script-src 'self'` บล็อกสคริปต์ฝังใน index.html
try { if (localStorage.getItem('tk_theme') === 'light') document.documentElement.setAttribute('data-theme', 'light'); } catch (e) { /* localStorage ใช้ไม่ได้ → ธีมมืดค่าตั้งต้น */ }
