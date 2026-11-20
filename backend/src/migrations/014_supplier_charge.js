// 2026-11-20: ค่าใช้จ่ายอื่นจาก supplier ในใบสั่งซื้อ (เช่น ยอดที่ใบเสนอราคาเขียนว่า VAT แต่ไม่เท่า 7%) — กฎ D34
// - purchase_orders.supplier_charge_amount / _note: รวมใน total_amount (ยอดที่ต้องจ่าย supplier) และกระจายเข้าต้นทุนตามมูลค่าเหมือนค่าขนส่งใน PO
// - goods_receipts.charge_amount / charge_thb: ส่วนของยอดนั้นที่ตกกับใบรับนี้
// - goods_receipts.goods_amount: มูลค่าสินค้าที่รับ สกุล PO หลังส่วนลด + VAT ต่อรายการ (เดิมรายงานใช้ ราคา×จำนวน ก่อนส่วนลด ทำให้ยอดเจ้าหนี้สูงเกิน)
// รันซ้ำได้ · ไม่ลบข้อมูล · เติม goods_amount ของใบรับเดิมโดยไล่ตามลำดับใบรับของแต่ละรายการ PO
const { DataTypes: T } = require('sequelize');
const Decimal = require('decimal.js');

const dec0 = { type: T.DECIMAL(18, 2), allowNull: false, defaultValue: 0 };
const r2 = (d) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const lineValue = (lineTotal, qty, k) => (k >= qty ? new Decimal(lineTotal) : r2(new Decimal(lineTotal).mul(k).div(qty)));

module.exports = {
  name: '014_supplier_charge',
  async up(sequelize, t) {
    const qi = sequelize.getQueryInterface();
    const tables = (await qi.showAllTables()).map((x) => (typeof x === 'string' ? x : x.tableName));
    const addCols = async (table, cols) => {
      if (!tables.includes(table)) return;
      const have = await qi.describeTable(table);
      for (const [name, spec] of Object.entries(cols)) if (!have[name]) await qi.addColumn(table, name, spec);
    };
    await addCols('purchase_orders', { supplier_charge_amount: dec0, supplier_charge_note: { type: T.STRING(200), allowNull: true } });
    const grCols = tables.includes('goods_receipts') ? await qi.describeTable('goods_receipts') : {};
    const needBackfill = tables.includes('goods_receipts') && !grCols.goods_amount;
    await addCols('goods_receipts', { charge_amount: dec0, charge_thb: dec0, goods_amount: dec0 });
    if (!needBackfill) return;

    const [rows] = await sequelize.query(`
      SELECT gi.id, gi.receipt_id, gi.po_item_id, gi.qty, pi.qty AS po_qty, pi.line_total
      FROM goods_receipt_items gi JOIN purchase_order_items pi ON pi.id = gi.po_item_id ORDER BY gi.po_item_id, gi.id`, { transaction: t });
    const done = new Map(); // po_item_id → จำนวนที่รับไปแล้ว
    const byReceipt = new Map();
    for (const r of rows) {
      const before = done.get(r.po_item_id) || 0;
      const v = lineValue(r.line_total, r.po_qty, before + r.qty).minus(lineValue(r.line_total, r.po_qty, before));
      done.set(r.po_item_id, before + r.qty);
      byReceipt.set(r.receipt_id, (byReceipt.get(r.receipt_id) || new Decimal(0)).add(v));
    }
    for (const [id, v] of byReceipt) {
      await sequelize.query('UPDATE goods_receipts SET goods_amount = ? WHERE id = ?', { replacements: [v.toFixed(2), id], transaction: t });
    }
  },
};
