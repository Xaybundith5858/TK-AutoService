// controllers ของเอกสารธุรกรรม: คลัง, จัดซื้อ, ขาย, ใบงาน, การเงิน, รายงาน
const stock = require('../services/stockService');
const purchase = require('../services/purchaseService');
const ph = require('../services/purchaseHistoryService');
const rfq = require('../services/rfqService');
const psug = require('../services/purchaseSuggestService');
const sales = require('../services/salesService');
const jobs = require('../services/jobService');
const installJobs = require('../services/installJobService');
const estimate = require('../services/repairEstimateService');
const repairClose = require('../services/repairCloseService');
const checks = require('../services/checkService');
const flow = require('../services/repairFlowService');
const techWork = require('../services/technicianWorkService');
const partRequests = require('../services/partRequestService');
const injectors = require('../services/injectorService');
const leave = require('../services/handoverService');
const notifications = require('../services/notificationService');
const finance = require('../services/financeService');
const accounts = require('../services/accountService');
const reports = require('../services/reportService');
const prep = require('../services/purchaseReportService');
const { hideCost, hideJob, hideContacts, uploadUrl, removeUpload } = require('../middleware');
const { bad, forbidden } = require('../utils/errors');

const id = (req) => req.params.id;

module.exports = {
  // ----- stock -----
  stockBalances: async (req) => hideCost(req, await stock.balances({ ...req.query, low_only: req.query.low === '1', in_stock_only: req.query.in_stock === '1' })),
  stockMovements: async (req) => hideCost(req, await stock.movements(req.query)),
  stockLots: async (req) => hideCost(req, await stock.lots(req.query)),
  listAdjustments: (req) => stock.listAdjustments(req.query),
  getAdjustment: async (req) => hideCost(req, await stock.getAdjustment(id(req))),
  createAdjustment: async (req) => hideCost(req, await stock.getAdjustment(await stock.createAdjustment(req.body, req.user))),
  listTransfers: (req) => stock.listTransfers(req.query),
  getTransfer: async (req) => hideCost(req, await stock.getTransfer(id(req))),
  createTransfer: async (req) => hideCost(req, await stock.getTransfer(await stock.createTransfer(req.body, req.user))),

  // ----- purchasing -----
  // ใบขอราคา + ใบเสนอราคา (P2) — ราคาเสนอซ่อนเหมือนราคาใน PO สำหรับผู้ไม่มี cost.view
  listRfq: (req) => rfq.list(req.query),
  getRfq: async (req) => hideCost(req, await rfq.get(id(req)), true),
  createRfq: async (req) => hideCost(req, await rfq.get(await rfq.create(req.body, req.user)), true),
  updateRfq: async (req) => hideCost(req, await rfq.get(await rfq.update(id(req), req.body, req.user)), true),
  saveQuote: async (req) => {
    // multipart: ช่อง data = JSON ของใบเสนอ + file = รูป/PDF (ไม่บังคับ) · JSON ล้วนก็ได้
    let data = req.body;
    if (typeof req.body.data === 'string') {
      try { data = JSON.parse(req.body.data); } catch { if (req.file) removeUpload(req.file.path); throw bad('INVALID_VALUE', 'data must be JSON'); }
    }
    let out;
    try { out = await rfq.saveQuote(id(req), data, req.file ? uploadUrl(req.file) : null, req.file?.displayName, req.user); } catch (e) { if (req.file) removeUpload(req.file.path); throw e; }
    if (out.oldFile) removeUpload(out.oldFile);
    return rfq.get(out.id);
  },
  voidQuote: async (req) => rfq.get(await rfq.voidQuote(id(req), Number(req.params.quoteId), req.user)),
  selectRfq: async (req) => rfq.get(await rfq.select(id(req), req.body, req.user)),
  createPOsFromRfq: async (req) => ({ purchase_order_ids: await rfq.createPOs(id(req), req.body, req.user), rfq: await rfq.get(id(req)) }),
  closeRfq: async (req) => rfq.get(await rfq.setStatus(id(req), 'closed', req.user)),
  cancelRfq: async (req) => rfq.get(await rfq.setStatus(id(req), 'cancelled', req.user)),
  listPO: async (req) => hideCost(req, await purchase.listPO(req.query), true),
  getPO: async (req) => hideCost(req, await purchase.getPO(id(req)), true),
  createPO: async (req) => purchase.getPO(await purchase.createPO(req.body, req.user)),
  addPOItems: async (req) => purchase.getPO(await purchase.addItems(id(req), req.body, req.user)),
  purchaseSuggestions: async (req) => hideCost(req, await psug.suggestions(req.query), true),
  poDraft: async (req) => hideCost(req, await psug.draft(req.query), true),
  reorderDraft: async (req) => hideCost(req, await ph.reorderDraft(id(req)), true),
  reorderPO: async (req) => purchase.getPO(await ph.reorder(id(req), req.body, req.user)),
  purchaseHistory: async (req) => hideCost(req, await ph.history(req.query), true),
  supplierHistory: async (req) => hideCost(req, req.query.frequent === '1' ? await ph.frequent(id(req), req.query) : await ph.history({ ...req.query, supplier_id: id(req) }), true),
  supplierProducts: async (req) => hideCost(req, await ph.supplierProducts(id(req), req.query), true),
  importSupplierFile: (req) => ph.importSupplierFile(id(req), req.body, req.user, { canCreate: req.can('products.manage') }),
  updatePO: async (req) => purchase.getPO(await purchase.updatePO(id(req), req.body, req.user)),
  cancelPO: async (req) => purchase.getPO(await purchase.cancelPO(id(req), req.user)),
  closeRemainingPO: async (req) => hideCost(req, await purchase.getPO(await purchase.closeRemaining(id(req), req.body, req.user)), true),
  receiptFile: async (req) => {
    if (!req.file) throw bad('NO_FILE', 'Choose a PDF or image file');
    let out;
    try { out = await purchase.setReceiptFile(id(req), uploadUrl(req.file), req.file.displayName, req.user); } catch (e) { removeUpload(req.file.path); throw e; }
    if (out.old) removeUpload(out.old);
    return hideCost(req, await purchase.getPO(out.po_id), true);
  },
  receivePO: async (req) => {
    const body = { ...req.body };
    if (!req.can('purchase.manage')) { delete body.landed_costs; delete body.exchange_rate; } // คลังรับของได้ แต่ไม่กรอกเงิน
    await purchase.receive(id(req), body, req.user);
    return hideCost(req, await purchase.getPO(id(req)), true);
  },
  addLandedCosts: async (req) => { const r = await purchase.addLandedCosts(id(req), req.body, req.user); return { receipt_id: r }; },
  payPO: async (req) => { await purchase.pay(id(req), req.body, req.user); return purchase.getPO(id(req)); },
  refundPO: async (req) => { await purchase.refund(id(req), req.body, req.user); return purchase.getPO(id(req)); },
  voidSupplierPayment: async (req) => ({ id: await purchase.voidPayment(id(req), req.user) }),
  returnPO: async (req) => { await purchase.returnToSupplier(id(req), req.body, req.user); return hideCost(req, await purchase.getPO(id(req)), true); },

  // ----- sales -----
  listQuotations: (req) => sales.listQuotations(req.query),
  getQuotation: (req) => sales.getQuotation(id(req)),
  createQuotation: async (req) => sales.getQuotation(await sales.createQuotation(req.body, req.user)),
  cancelQuotation: async (req) => sales.getQuotation(await sales.cancelQuotation(id(req), req.user)),
  convertQuotation: async (req) => hideCost(req, await sales.getOrder(await sales.convertQuotation(id(req), req.body, req.user))),

  listOrders: (req) => sales.listOrders(req.query),
  getOrder: async (req) => {
    const r = await sales.getOrder(id(req));
    const o = typeof r?.toJSON === 'function' ? r.toJSON() : { ...r };
    o.po_links = await psug.linksForOrder(o.id); // P3: PO ที่ซื้อให้บิลนี้ (ไม่มีราคา)
    return hideCost(req, o);
  },
  createOrder: async (req) => {
    if (Array.isArray(req.body.payments) && req.body.payments.length && !req.can('sales.pay')) throw forbidden('FORBIDDEN', 'Requires sales.pay');
    return hideCost(req, await sales.getOrder(await sales.createOrder(req.body, req.user)));
  },
  deliverOrder: async (req) => { await sales.deliver(id(req), req.body, req.user); return hideCost(req, await sales.getOrder(id(req))); },
  payOrder: async (req) => {
    const paymentId = await sales.pay(id(req), req.body, req.user);
    return { payment_id: paymentId, order: hideCost(req, await sales.getOrder(id(req))) };
  },
  returnOrder: async (req) => { await sales.returnItems(id(req), req.body, req.user); return hideCost(req, await sales.getOrder(id(req))); },
  cancelOrder: async (req) => hideCost(req, await sales.getOrder(await sales.cancelOrder(id(req), req.body, req.user))),
  addOrderContact: async (req) => hideCost(req, await sales.getOrder(await sales.addContact(id(req), req.body, req.user))),
  markReceiptPrinted: (req) => sales.markReceiptPrinted(id(req), req.user),
  setPickupDeadline: async (req) => hideCost(req, await sales.getOrder(await sales.setPickupDeadline(id(req), req.body, req.user))),
  setItemSerials: async (req) => hideCost(req, await sales.getOrder(await sales.setSerials(id(req), req.body, req.user))),
  searchSerials: (req) => sales.searchSerials(req.query),
  getPayment: (req) => sales.getPayment(id(req)),
  voidPayment: async (req) => ({ id: await sales.voidPayment(id(req), req.body, req.user) }),

  // ----- jobs -----
  listJobs: async (req) => hideJob(req, await jobs.list(req.query, req.user)),
  getJob: async (req) => hideJob(req, await jobs.get(id(req), req.user)),
  createJob: async (req) => hideJob(req, await jobs.get(await jobs.create(req.body, req.user), req.user)),
  updateJob: async (req) => hideJob(req, await jobs.get(await jobs.update(id(req), req.body, req.user), req.user)),
  startJob: async (req) => hideJob(req, await jobs.get(await jobs.start(id(req), req.user), req.user)),
  completeJob: async (req) => hideJob(req, await jobs.get(await jobs.complete(id(req), req.body, req.user), req.user)),
  cancelJob: async (req) => hideJob(req, await jobs.get(await jobs.cancel(id(req), req.body, req.user), req.user)),
  // ใบงานติดตั้ง C98–C107
  installPause: async (req) => hideJob(req, await jobs.get(await installJobs.pause(id(req), req.body, req.user), req.user)),
  installResume: async (req) => hideJob(req, await jobs.get(await installJobs.resume(id(req), req.user), req.user)),
  installUse: async (req) => hideJob(req, await jobs.get(await installJobs.setUse(id(req), req.body, req.user), req.user)),
  installReserve: async (req) => hideJob(req, await jobs.get(await installJobs.reserveAgain(id(req), req.user), req.user)),
  installItems: async (req) => hideJob(req, await jobs.get(await installJobs.editItems(id(req), req.body, req.user), req.user)),
  installQcStart: async (req) => hideJob(req, await jobs.get(await installJobs.startQc(id(req), req.user), req.user)),
  // QC ไม่ผ่าน → งานกลับไปหาช่างในงาน ช่างผู้ตรวจอาจเปิดงานไม่ได้แล้ว: ตอบสถานะสั้น ๆ แทน
  installQcFinish: async (req) => {
    const jobId = await installJobs.finishQc(id(req), req.body, req.user);
    try { return hideJob(req, await jobs.get(jobId, req.user)); } catch (e) {
      if (e.status !== 403) throw e;
      const j = await jobs.peek(jobId);
      return { id: j.id, number: j.number, install_status: j.install_status };
    }
  },
  installSendBack: async (req) => hideJob(req, await jobs.get(await installJobs.sendBack(id(req), req.body, req.user), req.user)),
  installUnpaid: async (req) => hideJob(req, await jobs.get(await installJobs.approveUnpaid(id(req), req.body, req.user), req.user)),
  installHandover: async (req) => hideJob(req, await jobs.get(await installJobs.handover(id(req), req.body, req.user), req.user)),
  // ----- ใบประเมินงานซ่อม (R-2) -----
  addEstimateLine: async (req) => hideJob(req, await jobs.get(await estimate.addLine(id(req), req.body, req.user), req.user)),
  updateEstimateLine: async (req) => hideJob(req, await jobs.get(await estimate.updateLine(id(req), req.params.lineId, req.body, req.user), req.user)),
  managerApproveEstimateLine: async (req) => hideJob(req, await jobs.get(await estimate.managerApprove(id(req), req.params.lineId, req.user), req.user)),
  removeEstimateLine: async (req) => hideJob(req, await jobs.get(await estimate.removeLine(id(req), req.params.lineId, req.user), req.user)),
  approveEstimate: async (req) => {
    // multipart: ช่อง data = JSON ของคำตอบ + file = ภาพหน้าจอ (WhatsApp) ไม่บังคับสำหรับหน้าร้าน
    let data = req.body;
    if (typeof req.body.data === 'string') {
      try { data = JSON.parse(req.body.data); } catch { if (req.file) removeUpload(req.file.path); throw bad('INVALID_VALUE', 'data must be JSON'); }
    }
    try {
      return hideJob(req, await jobs.get(await estimate.approve(id(req), data, req.file ? uploadUrl(req.file) : null, req.user), req.user));
    } catch (e) { if (req.file) removeUpload(req.file.path); throw e; }
  },
  saveInjectors: async (req) => hideJob(req, await jobs.get(await injectors.save(id(req), req.body, req.user), req.user)),
  requestHandover: async (req) => hideJob(req, await jobs.get(await leave.request(id(req), req.body, req.user), req.user)),
  decideHandover: async (req) => hideJob(req, await jobs.get(await leave.decide(id(req), req.body, req.user), req.user)),
  acknowledgeRisk: async (req) => {
    try {
      return hideJob(req, await jobs.get(await leave.acknowledge(id(req), req.body, req.file ? uploadUrl(req.file) : null, req.user), req.user));
    } catch (e) { if (req.file) removeUpload(req.file.path); throw e; }
  },
  waiveDeposit: async (req) => hideJob(req, await jobs.get(await estimate.waiveDeposit(id(req), req.body, req.user), req.user)),
  // R-3: เบิก/คืนอะไหล่ · ปิดงาน/ออกบิล · ส่งรถ/รับเงิน
  setLineSerials: async (req) => hideJob(req, await jobs.get(await repairClose.setLineSerials(id(req), req.body, req.user), req.user)),
  issueParts: async (req) => hideJob(req, await jobs.get(await repairClose.issueParts(id(req), req.body, req.user), req.user)),
  closeRepair: async (req) => hideJob(req, await jobs.get(await repairClose.close(id(req), req.body, req.user), req.user)),
  returnCar: async (req) => hideJob(req, await jobs.get(await jobs.returnCar(id(req), req.body, req.user), req.user)),
  handover: async (req) => hideJob(req, await jobs.get(await repairClose.handover(id(req), req.body, req.user), req.user)),
  createRepair: async (req) => hideJob(req, await jobs.get(await jobs.createRepair(req.body, req.user), req.user)),
  setRepairStatus: async (req) => hideJob(req, await jobs.get(await jobs.setRepairStatus(id(req), req.body, req.user), req.user)),
  addJobPhoto: async (req) => {
    if (!req.file) throw bad('INVALID_FILE', 'file is required');
    try { return await jobs.addPhoto(id(req), req.body.kind, uploadUrl(req.file), req.user); } catch (e) { removeUpload(req.file.path); throw e; }
  },
  removeJobPhoto: async (req) => { removeUpload(await jobs.removePhoto(id(req), req.params.photoId, req.user)); },
  // R-5: ใบตรวจรถ + QC (ทุกคำสั่งคืนใบงานทั้งใบ หน้าจอหาใบร่างจาก job.checks)
  startCheck: async (req) => { await checks.start(id(req), req.body, req.user); return hideJob(req, await jobs.get(id(req), req.user)); },
  saveCheck: async (req) => hideJob(req, await jobs.get(await checks.save(id(req), req.body, req.user), req.user)),
  qcReworkDone: async (req) => hideJob(req, await jobs.get(await checks.reworkDone(id(req), req.user), req.user)),
  finishCheck: async (req) => hideJob(req, await jobs.get(await checks.finish(id(req), req.body, req.user), req.user)),
  checkResultPhoto: async (req) => {
    if (!req.file) throw bad('INVALID_FILE', 'file is required');
    let out;
    try { out = await checks.setPhoto(id(req), uploadUrl(req.file), req.user); } catch (e) { removeUpload(req.file.path); throw e; }
    if (out.old) removeUpload(out.old);
    return hideJob(req, await jobs.get(out.job_id, req.user));
  },
  // W-1…W-3: ส่ง QC, บันทึกของช่าง, ประวัติ, ขอเบิก/จ่าย
  requestQc: async (req) => hideJob(req, await jobs.get(await flow.requestQc(id(req), req.user), req.user)),
  addJobNote: async (req) => {
    // มีรูป = multipart: ช่อง data เป็น JSON + file ได้หลายรูป (T-2, C88)
    let data = req.body;
    let saved;
    const files = req.files || [];
    const drop = () => files.forEach((f) => removeUpload(f.path));
    try {
      if (typeof req.body.data === 'string') { try { data = JSON.parse(req.body.data); } catch { throw bad('INVALID_VALUE', 'data must be JSON'); } }
      const out = await flow.addNote(id(req), data, req.user, files.map(uploadUrl));
      if (out.duplicate) drop(); // ส่งซ้ำ: ใช้รูปชุดแรก
      saved = out.job_id;
    } catch (e) { drop(); throw e; }
    return hideJob(req, await jobs.get(saved, req.user)); // บันทึกแล้ว: อ่านพลาดก็ไม่ลบรูป
  },
  setNoteUrgency: async (req) => hideJob(req, await jobs.get(await flow.setUrgency(id(req), req.body, req.user), req.user)),
  jobWork: async (req) => hideJob(req, await jobs.get(await techWork.work(id(req), req.body, req.user), req.user)),
  jobTest: async (req) => hideJob(req, await jobs.get(await techWork.test(id(req), req.body, req.user), req.user)),
  voidJobNote: async (req) => hideJob(req, await jobs.get(await flow.voidNote(id(req), req.user), req.user)),
  jobNoteToEstimate: async (req) => hideJob(req, await jobs.get(await flow.noteToEstimate(id(req), req.user), req.user)),
  jobHistory: async (req) => hideJob(req, await flow.history(id(req), req.user)),
  createPartRequest: async (req) => hideJob(req, await jobs.get(await partRequests.create(id(req), req.body, req.user), req.user)),
  issuePartRequest: async (req) => hideJob(req, await jobs.get(await partRequests.issue(id(req), req.body, req.user), req.user)),
  declinePartRequest: async (req) => hideJob(req, await jobs.get(await partRequests.decline(id(req), req.body, req.user), req.user)),
  partRequestQueue: () => partRequests.queue(),
  listNotifications: (req) => notifications.list(req.user),
  readNotifications: (req) => notifications.read(req.body, req.user),
  checkResultToEstimate: async (req) => hideJob(req, await jobs.get(await checks.addToEstimate(id(req), req.user), req.user)),
  listWarranties: async (req) => hideContacts(req, await jobs.warranties(req.query)),
  setTechnicianShares: async (req) => hideJob(req, await jobs.get(await jobs.setShares(id(req), req.body, req.user), req.user)),
  updateWarranty: (req) => jobs.updateWarranty(id(req), req.body, req.user),

  // ----- finance -----
  listEntries: (req) => finance.listEntries(req.query),
  createEntry: async (req) => ({ id: await finance.createEntry(req.body, req.user) }),
  voidEntry: async (req) => ({ id: await finance.voidEntry(id(req), req.user) }),
  cashLedger: (req) => finance.cashLedger(req.query),
  cashSummary: (req) => finance.cashSummary(req.query),
  receivables: () => finance.receivables(),
  payables: () => finance.payables(),
  deposits: () => finance.deposits(),
  accountOptions: () => accounts.options(),
  listAccounts: (req) => accounts.list(req.query),
  createAccount: async (req) => ({ id: await accounts.create(req.body, req.user) }),
  updateAccount: async (req) => ({ id: await accounts.update(id(req), req.body, req.user) }),
  setAccountQr: async (req) => {
    if (!req.file) throw bad('INVALID_FILE', 'file is required');
    const url = uploadUrl(req.file);
    try { const old = await accounts.setQr(id(req), url, req.user); if (old) removeUpload(old); return { qr_image: url }; } catch (e) { removeUpload(req.file.path); throw e; }
  },
  removeAccountQr: async (req) => { const old = await accounts.setQr(id(req), null, req.user); if (old) removeUpload(old); return { qr_image: null }; },
  accountStatement: (req) => accounts.statement(id(req), req.query),
  listAccountTransfers: (req) => accounts.listTransfers(req.query),
  createAccountTransfer: async (req) => ({ id: await accounts.createTransfer(req.body, req.user) }),
  voidAccountTransfer: async (req) => ({ id: await accounts.voidTransfer(id(req), req.body, req.user) }),

  // ----- reports -----
  reportSales: async (req) => hideCost(req, await reports.sales(req.query)),
  reportProfit: (req) => reports.profit(req.query),
  reportTopProducts: async (req) => hideCost(req, await reports.topProducts(req.query)),
  reportSlowMoving: async (req) => hideCost(req, await reports.slowMoving(req.query)),
  reportStock: async (req) => hideCost(req, await reports.stockOnHand(req.query)),
  reportLowStock: async (req) => hideCost(req, await reports.lowStock(req.query)),
  reportPurchases: (req) => reports.purchases(req.query),
  // จัดซื้อ P5 (อ่านอย่างเดียว) · เงินเฉพาะผู้มีสิทธิ์ดูต้นทุน
  purchaseDashboard: (req) => prep.dashboard(req.can),
  reportPoOutstanding: (req) => prep.poOutstanding(req.query, req.can('cost.view')),
  reportGoodsReceipts: (req) => prep.goodsReceipts(req.query, req.can('cost.view')),
  reportSupplierPayments: (req) => prep.supplierPayments(req.query),
  reportPayables: (req) => prep.payables(req.query),
  reportSupplierCompare: (req) => prep.supplierCompare(req.query),
  reportStaff: async (req) => hideCost(req, await reports.staff(req.query)),
  reportBreakdown: async (req) => hideCost(req, await reports.breakdown(req.query)),
  reportArAging: (req) => reports.arAging(req.query),
  reportStockAging: async (req) => hideCost(req, await reports.stockAging(req.query)),
  reportPurchasePrices: (req) => reports.purchasePrices(req.query),
  reportDailyClose: (req) => accounts.dailyClose(req.query),
  createCashCount: (req) => accounts.createCount(req.body, req.user),
  reportDiscounts: (req) => reports.discounts(req.query),
  reportBillProfit: (req) => reports.billProfit(req.query),
  reportJobParts: async (req) => hideCost(req, await reports.jobParts(req.query)),
  reportVoids: (req) => reports.voids(req.query),
  reportCommissions: (req) => reports.commissions(req.query),
  reportRepairs: (req) => reports.repairs(req.query),
  accountantPack: (req) => require('../services/accountantPackService').pack(req.query),
  dashboard: (req) => reports.dashboard(req.user, req.can),
  dashboardSummary: (req) => require('../services/dashboardService').summary(req.query, req.user, req.can),
};
