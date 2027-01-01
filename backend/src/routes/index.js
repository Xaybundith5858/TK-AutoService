const express = require('express');
const rateLimit = require('express-rate-limit');
const env = require('../config/env');
const { auth, need, needAll, h, upload, uploadMany, uploadDoc } = require('../middleware');
const mc = require('../controllers/masterController');
const oc = require('../controllers/operationController');

const r = express.Router();

// ----- auth -----
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: env.isTestDb ? 1000 : 20, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many login attempts, try again later' } },
});
// จำกัดความถี่รวมต่อ IP (audit LOW-6): ร้านใช้ใน LAN เครื่องละ IP — 1,200 คำขอ/นาที พอสำหรับใช้งานจริง กันสคริปต์ยิงถล่ม
r.use(rateLimit({
  windowMs: 60 * 1000, limit: env.isTestDb ? 100000 : 1200, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, slow down' } },
}));
r.post('/auth/login', loginLimiter, h(mc.login));
r.use(auth);
r.get('/auth/me', h(mc.me));
r.post('/auth/password', h(mc.changePassword));
r.get('/meta', h(mc.meta));
r.get('/dashboard', h(oc.dashboard));
r.get('/dashboard/summary', h(oc.dashboardSummary));

// ----- users / settings -----
r.get('/users', need('users.manage'), h(mc.listUsers));
r.post('/users', need('users.manage'), h(mc.createUser));
r.put('/users/:id', need('users.manage'), h(mc.updateUser));
r.get('/staff', h(mc.staff));
r.get('/audit-logs', need('users.manage'), h(mc.auditLogs));
r.get('/settings', h(mc.getSettings));
r.put('/settings', need('settings.manage'), h(mc.updateSettings));
r.get('/rates', h(mc.listRates));
r.post('/rates', need('rates.manage'), h(mc.setRate));
r.get('/currencies', h(mc.listCurrencies));
r.put('/currencies/:code', need('rates.manage'), h(mc.updateCurrency));

// ----- master data -----
function crudRoutes(path, name, readPerms, writePerms) {
  const c = mc.crud(name);
  const read = readPerms ? [need(...readPerms)] : [];
  r.get(path, ...read, h(c.list));
  r.get(`${path}/:id`, ...read, h(c.get));
  r.post(path, need(...writePerms), h(c.create));
  r.put(`${path}/:id`, need(...writePerms), h(c.update));
}
const { CUSTOMER_READ } = require('../middleware');
crudRoutes('/categories', 'categories', null, ['products.manage']);
crudRoutes('/brands', 'brands', null, ['products.manage']);
crudRoutes('/services', 'services', null, ['products.manage']);
crudRoutes('/repair-systems', 'repairSystems', null, ['products.manage']);
crudRoutes('/warehouses', 'warehouses', null, ['stock.manage']);
crudRoutes('/finance-categories', 'financeCategories', ['finance.view'], ['finance.manage']);
crudRoutes('/suppliers', 'suppliers', ['purchase.view', 'suppliers.manage'], ['suppliers.manage']);
r.get('/customers/:id', need(...CUSTOMER_READ), h(mc.getCustomer));
r.get('/customers/:id/history', need(...CUSTOMER_READ), h(mc.customerHistory));
r.get('/vehicles/value-options', need('customers.manage'), h(mc.vehicleValueOptions));
crudRoutes('/units', 'units', ['products.manage', 'purchase.view', 'stock.view'], ['products.manage']);
crudRoutes('/customers', 'customers', CUSTOMER_READ, ['customers.manage']);
crudRoutes('/vehicles', 'vehicles', [...CUSTOMER_READ, 'jobs.work'], ['customers.manage']);

// สินค้าแม่ + รุ่นย่อย (ฟอร์มใหม่) · ค้นหา/หาด้วยรหัส ต้องมาก่อน /products/:id
r.get('/product-masters', h(mc.listMasters));
r.get('/product-masters/:id', h(mc.getMaster));
r.post('/product-masters', need('products.manage'), h(mc.createMaster));
r.put('/product-masters/:id', need('products.manage'), h(mc.updateMaster));
r.post('/product-masters/:id/images', need('products.manage'), upload, h(mc.addMasterImage));
r.delete('/product-masters/:id/images/:imageId', need('products.manage'), h(mc.removeMasterImage));
r.get('/products/search', h(mc.searchProducts));
r.get('/products/lookup', h(mc.lookupProduct));
r.get('/variants/:id/suppliers', need('products.manage', 'purchase.view'), h(mc.variantSuppliers));
r.post('/variants/:id/suppliers', need('products.manage', 'purchase.manage'), h(mc.saveVariantSupplier));
r.post('/variants/:id/barcodes/internal', need('products.manage'), h(mc.addInternalBarcode));
{
  const c = mc.manufacturers;
  r.get('/manufacturers', h(c.list));
  r.get('/manufacturers/:id', h(c.get));
  r.post('/manufacturers', need('products.manage'), h(c.create));
  r.put('/manufacturers/:id', need('products.manage'), h(c.update));
}
r.get('/products', h(mc.listProducts));
r.get('/products/value-options', need('products.manage'), h(mc.valueOptions));
r.get('/products/fitment-options', h(mc.fitmentOptions)); // ยี่ห้อ/รุ่นรถสำหรับค้นหาสินค้าตามรถ (ทุกบทบาทที่เห็นสินค้า)
r.get('/products/:id', h(mc.getProduct));
r.post('/products', need('products.manage'), h(mc.createProduct));
r.put('/products/:id', need('products.manage'), h(mc.updateProduct));
r.post('/products/:id/images', need('products.manage'), upload, h(mc.addProductImage));
r.delete('/products/:id/images/:imageId', need('products.manage'), h(mc.removeProductImage));
r.post('/products/import', need('products.manage'), h(mc.importProducts));
r.post('/products/prices', needAll('products.manage', 'sales.price_override'), h(mc.updatePrices)); // ตั้งราคาขายหลายรายการ (C63)
r.post('/products/warranty', need('products.manage'), h(mc.updateWarranty)); // ตั้งประกันหลายรายการ (C69)
r.get('/product-sets', h(mc.listSets));
r.get('/product-sets/:id', h(mc.getSet));
r.post('/product-sets', need('products.manage'), h(mc.createSet));
r.put('/product-sets/:id', need('products.manage'), h(mc.updateSet));

// ----- stock -----
r.get('/stock/balances', need('stock.view'), h(oc.stockBalances));
r.get('/stock/movements', need('stock.view'), h(oc.stockMovements));
r.get('/stock/lots', need('stock.view'), h(oc.stockLots));
r.get('/stock/adjustments', need('stock.view'), h(oc.listAdjustments));
r.get('/stock/adjustments/:id', need('stock.view'), h(oc.getAdjustment));
r.post('/stock/adjustments', need('stock.manage'), h(oc.createAdjustment));
r.get('/stock/transfers', need('stock.view'), h(oc.listTransfers));
r.get('/stock/transfers/:id', need('stock.view'), h(oc.getTransfer));
r.post('/stock/transfers', need('stock.manage'), h(oc.createTransfer));

// ----- purchasing -----
r.get('/rfqs', need('purchase.view'), h(oc.listRfq));
r.get('/rfqs/:id', need('purchase.view'), h(oc.getRfq));
r.post('/rfqs', need('purchase.manage'), h(oc.createRfq));
r.put('/rfqs/:id', need('purchase.manage'), h(oc.updateRfq));
r.post('/rfqs/:id/quotes', needAll('purchase.manage', 'cost.view'), uploadDoc, h(oc.saveQuote));
r.post('/rfqs/:id/quotes/:quoteId/void', needAll('purchase.manage', 'cost.view'), h(oc.voidQuote));
r.put('/rfqs/:id/selection', needAll('purchase.manage', 'cost.view'), h(oc.selectRfq));
r.post('/rfqs/:id/create-po', needAll('purchase.manage', 'cost.view'), h(oc.createPOsFromRfq));
r.post('/rfqs/:id/close', need('purchase.manage'), h(oc.closeRfq));
r.post('/rfqs/:id/cancel', need('purchase.manage'), h(oc.cancelRfq));
r.get('/purchase-orders', need('purchase.view'), h(oc.listPO));
r.get('/purchase-orders/reorder/:id', need('purchase.view'), h(oc.reorderDraft));
r.get('/purchase-orders/draft', need('purchase.view'), h(oc.poDraft));
r.get('/purchase-suggestions', need('purchase.view'), h(oc.purchaseSuggestions));
r.get('/purchase-dashboard', need('purchase.view'), h(oc.purchaseDashboard));
r.get('/purchase-history', need('purchase.view'), h(oc.purchaseHistory));
r.get('/suppliers/:id/purchase-history', need('purchase.view'), h(oc.supplierHistory));
r.get('/suppliers/:id/products', need('purchase.view'), h(oc.supplierProducts));
r.post('/suppliers/:id/import', need('purchase.manage'), h(oc.importSupplierFile));
r.get('/purchase-orders/:id', need('purchase.view'), h(oc.getPO));
r.post('/purchase-orders', need('purchase.manage'), h(oc.createPO));
r.put('/purchase-orders/:id', need('purchase.manage'), h(oc.updatePO));
r.post('/purchase-orders/:id/items', need('purchase.manage'), h(oc.addPOItems));
r.post('/purchase-orders/:id/reorder', need('purchase.manage'), h(oc.reorderPO));
r.post('/purchase-orders/:id/cancel', need('purchase.manage'), h(oc.cancelPO));
r.post('/purchase-orders/:id/close-remaining', need('purchase.manage'), h(oc.closeRemainingPO));
r.post('/goods-receipts/:id/attachment', need('purchase.receive', 'purchase.manage'), uploadDoc, h(oc.receiptFile));
r.post('/purchase-orders/:id/receive', need('purchase.receive'), h(oc.receivePO));
r.post('/purchase-orders/:id/pay', need('purchase.pay'), h(oc.payPO));
r.post('/purchase-orders/:id/refund', need('purchase.pay'), h(oc.refundPO));
r.post('/purchase-orders/:id/return', need('purchase.manage', 'purchase.receive'), h(oc.returnPO));
r.post('/goods-receipts/:id/landed-costs', need('purchase.manage'), h(oc.addLandedCosts));
// ฉลากบาร์โค้ดของใบรับ: ดู (คลัง/จัดซื้อ) · สร้างบาร์โค้ดร้านให้ตัวที่ยังไม่มี (ต้องจัดการสินค้าได้)
r.get('/goods-receipts/:id/labels', need('purchase.receive', 'products.manage'), h(mc.receiptLabels));
r.post('/goods-receipts/:id/labels', need('products.manage'), h(mc.createReceiptBarcodes));
r.post('/supplier-payments/:id/void', need('purchase.pay'), h(oc.voidSupplierPayment));

// ----- sales -----
r.get('/quotations', need('sales.view'), h(oc.listQuotations));
r.get('/quotations/:id', need('sales.view'), h(oc.getQuotation));
r.post('/quotations', need('sales.manage'), h(oc.createQuotation));
r.post('/quotations/:id/cancel', need('sales.manage'), h(oc.cancelQuotation));
r.post('/quotations/:id/convert', need('sales.manage'), h(oc.convertQuotation));
r.get('/sales-orders', need('sales.view'), h(oc.listOrders));
r.get('/sales-orders/:id', need('sales.view'), h(oc.getOrder));
r.post('/sales-orders', need('sales.manage'), h(oc.createOrder));
r.post('/sales-orders/:id/deliver', need('sales.manage'), h(oc.deliverOrder));
r.post('/sales-orders/:id/pay', need('sales.pay'), h(oc.payOrder));
r.post('/sales-orders/:id/return', need('sales.manage'), h(oc.returnOrder));
r.post('/sales-orders/:id/cancel', need('sales.manage'), h(oc.cancelOrder));
r.post('/sales-orders/:id/contacts', need('sales.manage'), h(oc.addOrderContact));
r.post('/sales-orders/:id/receipt-print', need('sales.manage', 'sales.pay'), h(oc.markReceiptPrinted));
r.put('/sales-orders/:id/pickup-deadline', need('sales.manage'), h(oc.setPickupDeadline));
r.put('/sales-order-items/:id/serials', need('sales.manage'), h(oc.setItemSerials)); // เลข serial ต่อชิ้น (C62)
r.get('/serials', need('sales.view'), h(oc.searchSerials));
r.get('/payments/:id', need('sales.view'), h(oc.getPayment));
r.post('/payments/:id/void', need('finance.manage'), h(oc.voidPayment));

// ----- service jobs -----
const JOB_READ = ['jobs.view', 'jobs.work'];
const JOB_WORK = ['jobs.manage', 'jobs.work'];
r.get('/jobs', need(...JOB_READ), h(oc.listJobs));
r.get('/jobs/:id', need(...JOB_READ), h(oc.getJob));
r.post('/jobs', need('jobs.manage'), h(oc.createJob));
r.put('/jobs/:id', need('jobs.manage'), h(oc.updateJob));
r.post('/jobs/:id/start', need(...JOB_WORK), h(oc.startJob));
r.post('/jobs/:id/complete', need(...JOB_WORK), h(oc.completeJob));
r.post('/jobs/:id/cancel', need('jobs.manage'), h(oc.cancelJob));
// ใบงานติดตั้ง (C98–C107): ช่างในงาน/ผู้จัดการ = เริ่ม พัก ใช้อะไหล่ ติดตั้งเสร็จ · ฝ่ายขาย/ผู้จัดการ = แก้รายการ ส่งกลับ ส่งมอบ · ผู้จัดการ = อนุญาตค้างจ่าย
r.post('/jobs/:id/pause', need('jobs.work', 'jobs.approve'), h(oc.installPause));
r.post('/jobs/:id/resume', need('jobs.work', 'jobs.approve'), h(oc.installResume));
r.put('/jobs/:id/install-use', need('jobs.work', 'jobs.approve', 'stock.manage'), h(oc.installUse));
r.post('/jobs/:id/reserve', need(...JOB_WORK), h(oc.installReserve));
r.put('/jobs/:id/install-items', need('jobs.manage'), h(oc.installItems));
r.post('/jobs/:id/install-qc', need('jobs.work', 'jobs.approve'), h(oc.installQcStart));
r.post('/jobs/:id/install-qc/finish', need('jobs.work', 'jobs.approve'), h(oc.installQcFinish));
r.post('/jobs/:id/send-back', need('jobs.manage'), h(oc.installSendBack));
r.post('/jobs/:id/unpaid-approval', need('jobs.approve'), h(oc.installUnpaid));
r.post('/jobs/:id/install-handover', need('jobs.manage', 'sales.manage'), h(oc.installHandover));
r.post('/repairs', need('jobs.manage'), h(oc.createRepair));
r.post('/jobs/:id/repair-status', need(...JOB_WORK), h(oc.setRepairStatus));
// ใบประเมินงานซ่อม (R-2): แก้บรรทัด/บันทึกคำตอบลูกค้า = ผู้จัดการใบงาน · อนุญาตเริ่มซ่อมโดยมัดจำไม่ครบ = jobs.approve (RQ-1)
r.post('/jobs/:id/estimate-lines', need('jobs.manage'), h(oc.addEstimateLine));
r.put('/jobs/:id/estimate-lines/:lineId', need('jobs.manage'), h(oc.updateEstimateLine));
r.post('/jobs/:id/estimate-lines/:lineId/manager-approve', need('jobs.approve'), h(oc.managerApproveEstimateLine)); // C113
r.delete('/jobs/:id/estimate-lines/:lineId', need('jobs.manage'), h(oc.removeEstimateLine));
r.post('/jobs/:id/estimate-approvals', need('jobs.manage'), upload, h(oc.approveEstimate));
r.put('/jobs/:id/technician-shares', need('jobs.approve'), h(oc.setTechnicianShares));
r.post('/jobs/:id/deposit-waiver', need('jobs.approve'), h(oc.waiveDeposit));
// R-3: เบิกอะไหล่ = ช่างที่ได้รับงาน/คลัง/ผู้จัดการ (RQ-10) · ปิดบิล = ผู้จัดการใบงาน · ส่งรถ+รับเงิน = ผู้จัดการใบงานหรือฝ่ายขาย
r.put('/jobs/:id/serials', need('jobs.approve', 'jobs.work', 'stock.manage'), h(oc.setLineSerials));
r.post('/jobs/:id/part-issues', need('jobs.approve', 'jobs.work', 'stock.manage'), h(oc.issueParts));
r.post('/jobs/:id/repair-close', need('jobs.manage'), h(oc.closeRepair));
r.post('/jobs/:id/handover', need('jobs.manage', 'sales.manage'), h(oc.handover));
r.post('/jobs/:id/return', need('jobs.manage', 'sales.manage'), h(oc.returnCar)); // A / RQ-28 ส่งรถคืนไม่ซ่อม
// C95 ใบทดสอบหัวฉีด (ช่างในงาน/ผู้จัดการ) · C97 รถห้ามขับ: ขอ → ผู้จัดการตัดสิน → ลูกค้ารับทราบ
r.put('/jobs/:id/injectors', need('jobs.work', 'jobs.approve'), h(oc.saveInjectors));
r.post('/jobs/:id/handover-request', need('jobs.manage', 'sales.manage'), h(oc.requestHandover));
r.post('/jobs/:id/handover-decision', need('jobs.approve'), h(oc.decideHandover));
r.post('/jobs/:id/risk-ack', need('jobs.manage', 'sales.manage'), upload, h(oc.acknowledgeRisk));
crudRoutes('/deposit-rules', 'depositRules', ['jobs.view', 'products.manage'], ['settings.manage']);
// R-5: ใบตรวจรถ (ผู้จัดการใบงาน/ช่างในงาน) + QC (RQ-19 ตรวจสิทธิ์ละเอียดใน checkService) · เพิ่มเข้าใบประเมิน = ผู้จัดการใบงาน
r.post('/jobs/:id/checks', need('jobs.manage', 'jobs.work', 'jobs.approve'), h(oc.startCheck));
r.put('/job-checks/:id', need('jobs.manage', 'jobs.work', 'jobs.approve'), h(oc.saveCheck));
r.post('/job-checks/:id/finish', need('jobs.manage', 'jobs.work', 'jobs.approve'), h(oc.finishCheck));
r.post('/job-checks/:id/rework-done', need('jobs.work', 'jobs.approve'), h(oc.qcReworkDone)); // F / RQ-30 ช่างที่ต้องแก้ หรือผู้จัดการ
r.post('/job-check-results/:id/photo', need('jobs.manage', 'jobs.work', 'jobs.approve'), upload, h(oc.checkResultPhoto));
r.post('/job-check-results/:id/estimate', need('jobs.manage'), h(oc.checkResultToEstimate));
// W-1…W-3 (docs/auto-repair/WORKFLOW_AUDIT_2026-12.md): สิทธิ์ละเอียด (ช่างในงาน) ตรวจใน service
r.post('/jobs/:id/qc-request', need('jobs.work', 'jobs.approve'), h(oc.requestQc));
r.get('/jobs/:id/history', need(...JOB_READ), h(oc.jobHistory));
r.post('/jobs/:id/notes', need('jobs.work', 'jobs.approve'), uploadMany, h(oc.addJobNote));
r.post('/jobs/:id/work', need('jobs.work', 'jobs.approve'), h(oc.jobWork)); // T-1 เริ่ม/พัก/แล้ว
r.post('/jobs/:id/test', need('jobs.work', 'jobs.approve'), h(oc.jobTest)); // T-3 ทดสอบหลังซ่อม
r.post('/job-notes/:id/urgency', need('jobs.work', 'jobs.approve'), h(oc.setNoteUrgency));
r.post('/job-notes/:id/void', need('jobs.work', 'jobs.approve'), h(oc.voidJobNote));
r.post('/job-notes/:id/estimate', need('jobs.manage'), h(oc.jobNoteToEstimate));
r.get('/part-requests', need('stock.manage', 'jobs.approve'), h(oc.partRequestQueue));
r.post('/jobs/:id/part-requests', need('jobs.work', 'jobs.approve'), h(oc.createPartRequest));
r.post('/part-requests/:id/issue', need('stock.manage', 'jobs.approve'), h(oc.issuePartRequest));
r.post('/part-requests/:id/decline', need('jobs.work', 'stock.manage', 'jobs.approve'), h(oc.declinePartRequest));
// เฉพาะบทบาทที่ลงมือในงานซ่อม (ผู้ตรวจสอบ/บัญชีไม่มีแจ้งเตือน — auditor ต้องเขียนอะไรไม่ได้เลย)
const NOTIFIED = ['jobs.work', 'jobs.manage', 'jobs.approve', 'stock.manage'];
r.get('/notifications', need(...NOTIFIED), h(oc.listNotifications));
r.post('/notifications/read', need(...NOTIFIED), h(oc.readNotifications));
crudRoutes('/repair-problems', 'repairProblems', ['jobs.view', 'jobs.work', 'products.manage'], ['products.manage', 'settings.manage']);
crudRoutes('/check-items', 'checkItems', ['jobs.view', 'jobs.work', 'products.manage'], ['products.manage', 'settings.manage']);
r.post('/jobs/:id/photos', need(...JOB_WORK), upload, h(oc.addJobPhoto));
r.delete('/jobs/:id/photos/:photoId', need(...JOB_WORK), h(oc.removeJobPhoto));
r.get('/warranties', need(...JOB_READ), h(oc.listWarranties));
r.put('/warranties/:id', need('jobs.approve'), h(oc.updateWarranty)); // SEC-06: ยืดประกัน = เคลมฟรีได้ → เจ้าของ/ผู้จัดการ

// ----- finance -----
r.get('/finance/entries', need('finance.view'), h(oc.listEntries));
r.post('/finance/entries', need('finance.manage'), h(oc.createEntry));
r.post('/finance/entries/:id/void', need('finance.manage'), h(oc.voidEntry));
r.get('/finance/cash', need('finance.view'), h(oc.cashLedger));
r.get('/finance/cash-summary', need('finance.view'), h(oc.cashSummary));
r.get('/finance/receivables', need('finance.view'), h(oc.receivables));
r.get('/finance/payables', need('finance.view'), h(oc.payables));
r.get('/finance/deposits', need('finance.view'), h(oc.deposits));
// บัญชีเงินสด/ธนาคาร: รายชื่อบัญชี (ไม่มียอด) สำหรับทุกบทบาทที่รับ/จ่ายเงิน · ยอดและการโอนเฉพาะการเงิน
r.get('/finance/accounts/options', need('finance.view', 'sales.pay', 'purchase.pay', 'purchase.receive'), h(oc.accountOptions));
r.get('/finance/accounts', need('finance.view'), h(oc.listAccounts));
r.post('/finance/accounts', need('finance.manage'), h(oc.createAccount));
r.put('/finance/accounts/:id', need('finance.manage'), h(oc.updateAccount));
r.post('/finance/accounts/:id/qr', need('finance.manage'), upload, h(oc.setAccountQr));
r.delete('/finance/accounts/:id/qr', need('finance.manage'), h(oc.removeAccountQr));
r.get('/finance/accounts/:id/statement', need('finance.view'), h(oc.accountStatement));
r.get('/finance/transfers', need('finance.view'), h(oc.listAccountTransfers));
r.post('/finance/transfers', need('finance.manage'), h(oc.createAccountTransfer));
r.post('/finance/transfers/:id/void', need('finance.manage'), h(oc.voidAccountTransfer));

// ----- reports -----
r.get('/reports/sales', need('reports.sales'), h(oc.reportSales));
r.get('/reports/top-products', need('reports.sales'), h(oc.reportTopProducts));
r.get('/reports/staff', need('reports.sales'), h(oc.reportStaff));
r.get('/reports/breakdown', need('reports.sales'), h(oc.reportBreakdown));
r.get('/reports/ar-aging', need('finance.view'), h(oc.reportArAging));
r.get('/reports/profit', needAll('reports.finance', 'cost.view'), h(oc.reportProfit));
r.get('/reports/purchases', needAll('reports.finance', 'cost.view'), h(oc.reportPurchases));
r.get('/reports/stock', need('stock.view'), h(oc.reportStock));
r.get('/reports/low-stock', need('stock.view'), h(oc.reportLowStock));
r.get('/reports/slow-moving', need('stock.view'), h(oc.reportSlowMoving));
r.get('/reports/stock-aging', need('stock.view'), h(oc.reportStockAging));
r.get('/reports/purchase-prices', needAll('reports.finance', 'cost.view'), h(oc.reportPurchasePrices));
// จัดซื้อ P5: PO ค้างรับ / ใบรับ (จำนวนเห็นได้ตามสิทธิ์จัดซื้อ เงินต้องดูต้นทุนได้) · จ่าย supplier / เจ้าหนี้ (การเงิน) · เทียบราคา supplier (การเงิน+ต้นทุน)
r.get('/reports/po-outstanding', need('purchase.view'), h(oc.reportPoOutstanding));
r.get('/reports/goods-receipts', need('purchase.view'), h(oc.reportGoodsReceipts));
r.get('/reports/supplier-payments', need('reports.finance'), h(oc.reportSupplierPayments));
r.get('/reports/payables', need('reports.finance'), h(oc.reportPayables));
r.get('/reports/supplier-compare', needAll('reports.finance', 'cost.view'), h(oc.reportSupplierCompare));
r.get('/reports/daily-close', need('finance.view'), h(oc.reportDailyClose));
r.post('/finance/cash-counts', need('finance.manage'), h(oc.createCashCount));
r.get('/reports/discounts', need('reports.sales'), h(oc.reportDiscounts));
r.get('/reports/bill-profit', needAll('reports.finance', 'cost.view'), h(oc.reportBillProfit));
r.get('/reports/job-parts', need('reports.sales'), h(oc.reportJobParts));
r.get('/reports/voids', need('reports.finance'), h(oc.reportVoids));
r.get('/reports/commissions', need('reports.finance'), h(oc.reportCommissions));
r.get('/reports/repairs', need('reports.sales'), h(oc.reportRepairs));
// ชุดข้อมูลบัญชี (อ่านอย่างเดียว) — ต้นทุน + การเงิน เหมือนรายงานกำไร
r.get('/reports/accountant-pack', needAll('reports.finance', 'cost.view'), h(oc.accountantPack));

module.exports = r;
