const master = require('../services/masterService');
const catalog = require('../services/catalogService');
const pms = require('../services/productMasterService');
const common = require('../services/commonService');
const { ROLES, ROLE_NAMES } = require('../config/permissions');
const { HW_SETTINGS } = require('../config/hardware');
const { AuditLog, User } = require('../models');
const { uploadUrl, removeUpload, hideCost, hidePrices, hideContacts } = require('../middleware');
const { bad } = require('../utils/errors');

/** ผู้ไม่มีสิทธิ์ดูต้นทุน แก้ต้นทุนอ้างอิงของรุ่นย่อยไม่ได้ (เหมือน PUT /products) */
const noCostInput = (req) => (req.can('cost.view') || !Array.isArray(req.body.variants) ? req.body
  : { ...req.body, variants: req.body.variants.map(({ cost_price, ...v }) => v) }); // eslint-disable-line no-unused-vars

module.exports = {
  login: (req) => master.login(req.body.username, req.body.password),
  me: (req) => master.publicUser(req.user),
  changePassword: (req) => master.changeOwnPassword(req.user, req.body.current_password, req.body.new_password).then((token) => ({ ok: true, token })),
  meta: async () => ({
    roles: ROLE_NAMES, permissions: ROLES, currencies: await master.listCurrencies(), methods: common.METHODS,
    settings: await common.getSettings(), rates: await master.currentRates(),
    hardware: HW_SETTINGS, // ตัวเลือก + ค่าตั้งต้น + ข้อที่รอเจ้าของ ของค่าตั้งอุปกรณ์หน้าร้าน
  }),

  listUsers: (req) => master.listUsers(req.query),
  createUser: (req) => master.createUser(req.body, req.user),
  updateUser: (req) => master.updateUser(req.params.id, req.body, req.user),
  staff: (req) => master.staffOptions(req.query),

  getSettings: () => common.getSettings(),
  updateSettings: (req) => master.updateSettings(req.body, req.user),
  listRates: (req) => master.listRates(req.query),
  listCurrencies: () => master.listCurrencies(),
  updateCurrency: (req) => master.updateCurrency(req.params.code, req.body, req.user),
  setRate: (req) => master.setRate(req.body, req.user),

  /** สร้าง handler ชุด list/get/create/update จาก crud service */
  crud: (name) => ({
    // รถ: ช่าง (ไม่มีสิทธิ์ลูกค้า) ไม่ได้รับเบอร์/ที่อยู่ลูกค้า (SEC-17)
    list: async (req) => (name === 'vehicles' ? hideContacts(req, await master[name].list(req.query)) : master[name].list(req.query)),
    get: async (req) => (name === 'vehicles' ? hideContacts(req, await master[name].get(req.params.id)) : master[name].get(req.params.id)),
    create: (req) => master[name].create(req.body, req.user),
    update: (req) => master[name].update(req.params.id, req.body, req.user),
  }),
  // ไม่มี sales.view (คลัง) = ไม่ได้ยอดเงินของบิล/ยอดค้าง (SEC-03)
  getCustomer: async (req) => hidePrices(req, await master.getCustomer(req.params.id)),
  customerHistory: async (req) => hidePrices(req, await master.customerHistory(req.params.id, req.query)),
  vehicleValueOptions: () => master.vehicleValueOptions(),

  listProducts: async (req) => hideCost(req, await master.listProducts(req.query)),
  getProduct: async (req) => hideCost(req, await master.getProduct(req.params.id)),
  createProduct: async (req) => hideCost(req, await master.createProduct(req.body, req.user)),
  updateProduct: async (req) => {
    const body = { ...req.body };
    if (!req.can('cost.view')) delete body.cost_price;
    return hideCost(req, await master.updateProduct(req.params.id, body, req.user));
  },
  addProductImage: async (req) => {
    if (!req.file) throw bad('INVALID_FILE', 'file is required');
    try { return await master.addProductImage(req.params.id, uploadUrl(req.file)); } catch (e) { removeUpload(req.file.path); throw e; }
  },
  removeProductImage: async (req) => { removeUpload(await master.removeProductImage(req.params.id, req.params.imageId)); },

  // ----- สินค้าแม่ / รุ่นย่อย -----
  listMasters: (req) => pms.listMasters(req.query),
  getMaster: async (req) => hideCost(req, await pms.getMaster(req.params.id)),
  createMaster: async (req) => hideCost(req, await pms.createMaster(noCostInput(req), req.user)),
  updateMaster: async (req) => hideCost(req, await pms.updateMaster(req.params.id, noCostInput(req), req.user)),
  addMasterImage: async (req) => {
    if (!req.file) throw bad('INVALID_FILE', 'file is required');
    try { return await pms.addMasterImage(req.params.id, uploadUrl(req.file)); } catch (e) { removeUpload(req.file.path); throw e; }
  },
  removeMasterImage: async (req) => { removeUpload(await pms.removeMasterImage(req.params.id, req.params.imageId)); },
  searchProducts: async (req) => hideCost(req, await pms.search(req.query)),
  lookupProduct: async (req) => hideCost(req, await pms.lookup(req.query)),
  variantSuppliers: async (req) => hideCost(req, await pms.variantSuppliers(req.params.id)),
  saveVariantSupplier: async (req) => hideCost(req, await pms.saveVariantSupplier(req.params.id, req.body, req.user)),
  addInternalBarcode: (req) => pms.addInternalBarcode(req.params.id, req.user),
  receiptLabels: (req) => pms.receiptLabels(req.params.id),
  createReceiptBarcodes: (req) => pms.createReceiptBarcodes(req.params.id, req.body, req.user),
  manufacturers: {
    list: (req) => pms.manufacturers.list(req.query),
    get: (req) => pms.manufacturers.get(req.params.id),
    create: (req) => pms.manufacturers.create(req.body, req.user),
    update: (req) => pms.manufacturers.update(req.params.id, req.body, req.user),
  },

  listSets: (req) => catalog.listSets(req.query),
  getSet: (req) => catalog.getSet(req.params.id),
  createSet: (req) => catalog.createSet(req.body, req.user),
  updateSet: (req) => catalog.updateSet(req.params.id, req.body, req.user),
  // ยอดยกมามีต้นทุน → ต้องมีสิทธิ์ปรับคลังและเห็นต้นทุน (เจ้าของ/ผู้จัดการ)
  valueOptions: () => catalog.valueOptions(),
  fitmentOptions: () => master.fitmentOptions(),
  updatePrices: (req) => master.updatePrices(req.body, req.user),
  updateWarranty: (req) => master.updateWarranty(req.body, req.user),
  importProducts: (req) => catalog.importProducts(req.body, req.user, { allowOpening: req.can('stock.manage') && req.can('cost.view') }),

  auditLogs: async (req) => {
    const { limit, offset, page } = common.paging(req.query);
    const where = {};
    if (req.query.entity) where.entity = req.query.entity;
    if (req.query.user_id) where.user_id = req.query.user_id;
    const { rows, count } = await AuditLog.findAndCountAll({
      where, limit, offset, order: [['id', 'DESC']], include: [{ model: User, as: 'user', attributes: ['id', 'full_name'] }],
    });
    return { rows, count, page, limit };
  },
};
