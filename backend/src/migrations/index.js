// Migration ของฐานที่มีข้อมูลอยู่แล้ว (ฐานใหม่: sequelize.sync สร้างครบ แล้วรันไฟล์เหล่านี้ซึ่งตรวจก่อนทำทุกขั้น)
// กฎ: ทุก migration ต้องรันซ้ำได้ (ตรวจว่ามี column/ค่าแล้วหรือยัง) และห้ามลบข้อมูล
// เพิ่มไฟล์ใหม่ต่อท้ายรายการเท่านั้น ห้ามแก้ไฟล์ที่ถูกใช้กับฐานจริงไปแล้ว
module.exports = [
  require('./001_po_shipping_and_specs'),
  require('./002_thb_prices_and_change'),
  require('./003_thb_base'),
  require('./004_financial_accounts'),
  require('./005_units'),
  require('./006_fitment_mpn_warranty'),
  require('./007_lot_code'),
  require('./008_cash_counts'),
  require('./009_preorder_pickup'),
  require('./010_auditor_role'),
  require('./011_product_master'),
  require('./012_last_price_source'),
  require('./013_count_units'),
  require('./014_supplier_charge'),
  require('./015_receipt_prints'),
  require('./016_repair_jobs'),
  require('./017_repair_estimates'),
  require('./018_repair_close'),
  require('./019_technician_commission'),
  require('./020_repair_checks'),
  require('./021_repair_return_diagnosis_rework'),
  require('./022_order_client_ref'),
  require('./023_supplier_refund'),
  require('./024_payment_client_ref'),
];
