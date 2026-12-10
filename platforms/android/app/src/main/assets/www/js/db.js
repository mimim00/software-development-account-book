/* ============================================================
   云大记账本 —— 存储层（IndexedDB 封装）
   库名：ynuLedger
   object store：
     bills       —— 账单 {id, money, type, category, remark, time, audioPath, imgPath}
     categories  —— 分类 {id, name, type(income/expense), budget}
     config      —— 配置 {key, value}，如 {key:'darkMode', value:false}
   全部 API 为 Promise 化，供上层直接 await 使用（ES5 写法，兼容旧 WebView）
   ============================================================ */
'use strict';

var DB = (function () {
  var DB_NAME = 'ynuLedger';
  var DB_VERSION = 1;

  var STORE_BILLS = 'bills';
  var STORE_CATEGORIES = 'categories';
  var STORE_CONFIG = 'config';

  // 首次运行写入的默认分类与默认预算（预算仅支出分类有效，0=不限制）
  var DEFAULT_CATEGORIES = [
    { name: '餐饮', type: 'expense', budget: 500 },
    { name: '交通', type: 'expense', budget: 200 },
    { name: '购物', type: 'expense', budget: 300 },
    { name: '娱乐', type: 'expense', budget: 200 },
    { name: '学习', type: 'expense', budget: 100 },
    { name: '其他', type: 'expense', budget: 0 },
    { name: '工资', type: 'income', budget: 0 },
    { name: '奖学金', type: 'income', budget: 0 },
    { name: '其他', type: 'income', budget: 0 }
  ];

  var _db = null;      // 连接缓存
  var _opening = null; // 进行中的打开请求（避免并发重复打开）

  /* ---------- 打开数据库（含版本升级策略） ---------- */
  function open() {
    if (_db) { return Promise.resolve(_db); }
    if (_opening) { return _opening; }
    _opening = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        var oldVersion = e.oldVersion;
        // 版本升级策略：按旧版本号分步迁移；当前 v1 直接建库
        if (oldVersion < 1) {
          // 账单表：按 id 自增，建时间/类型/分类索引
          if (!db.objectStoreNames.contains(STORE_BILLS)) {
            var bills = db.createObjectStore(STORE_BILLS, { keyPath: 'id', autoIncrement: true });
            bills.createIndex('time', 'time', { unique: false });
            bills.createIndex('type', 'type', { unique: false });
            bills.createIndex('category', 'category', { unique: false });
          }
          // 分类表：按 id 自增，建类型索引
          if (!db.objectStoreNames.contains(STORE_CATEGORIES)) {
            var cats = db.createObjectStore(STORE_CATEGORIES, { keyPath: 'id', autoIncrement: true });
            cats.createIndex('type', 'type', { unique: false });
          }
          // 配置表：key 为主键
          if (!db.objectStoreNames.contains(STORE_CONFIG)) {
            db.createObjectStore(STORE_CONFIG, { keyPath: 'key' });
          }
        }
        // 未来 v2 升级示例：
        // if (oldVersion < 2) { var s = e.target.transaction.objectStore(STORE_BILLS); s.createIndex('money', 'money'); }
      };
      req.onsuccess = function (e) { _db = e.target.result; _opening = null; resolve(_db); };
      req.onerror = function (e) { _opening = null; reject(e.target.error); };
    });
    return _opening;
  }

  /* ---------- 基础事务封装 ---------- */
  // 打开指定 store 的事务
  function tx(storeName, mode) {
    return open().then(function (db) {
      return db.transaction(storeName, mode).objectStore(storeName);
    });
  }
  // 把 IDBRequest Promise 化
  function asPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function (e) { reject(e.target.error); };
    });
  }
  // 取全部记录
  function getAll(storeName) {
    return tx(storeName, 'readonly').then(function (store) {
      return asPromise(store.getAll());
    });
  }

  /* ---------- 初始化：建库 + 首次运行写入种子数据 ---------- */
  function init() {
    return open().then(function () {
      return getAll(STORE_CATEGORIES);
    }).then(function (cats) {
      if (!cats || cats.length === 0) {
        // 首次运行：写入默认分类（串行保证顺序）
        var chain = Promise.resolve();
        DEFAULT_CATEGORIES.forEach(function (c) {
          chain = chain.then(function () { return putCategory(c); });
        });
        return chain;
      }
      return null;
    }).then(function () {
      // 初始化配置（仅当不存在时写入默认值）
      return getConfig('darkMode').then(function (v) {
        if (v === undefined || v === null) {
          return setConfig('darkMode', false);
        }
        return null;
      });
    });
  }

  /* ---------- 账单 CRUD ---------- */
  // 取全部账单（上层按 time 倒序排列）
  function getAllBills() { return getAll(STORE_BILLS); }
  // 取单条账单
  function getBill(id) { return tx(STORE_BILLS, 'readonly').then(function (s) { return asPromise(s.get(id)); }); }
  // 新增（无 id）或更新（带 id）
  function putBill(bill) { return tx(STORE_BILLS, 'readwrite').then(function (s) { return asPromise(s.put(bill)); }); }
  // 删除
  function deleteBill(id) { return tx(STORE_BILLS, 'readwrite').then(function (s) { return asPromise(s.delete(id)); }); }
  // 清空（恢复备份时使用）
  function clearBills() { return tx(STORE_BILLS, 'readwrite').then(function (s) { return asPromise(s.clear()); }); }

  /* ---------- 分类 CRUD ---------- */
  function getCategories() { return getAll(STORE_CATEGORIES); }
  function putCategory(cat) { return tx(STORE_CATEGORIES, 'readwrite').then(function (s) { return asPromise(s.put(cat)); }); }
  function deleteCategory(id) { return tx(STORE_CATEGORIES, 'readwrite').then(function (s) { return asPromise(s.delete(id)); }); }
  function clearCategories() { return tx(STORE_CATEGORIES, 'readwrite').then(function (s) { return asPromise(s.clear()); }); }

  /* ---------- 配置 ---------- */
  function getConfig(key) {
    return tx(STORE_CONFIG, 'readonly').then(function (s) {
      return asPromise(s.get(key)).then(function (rec) {
        return rec ? rec.value : undefined;
      });
    });
  }
  function setConfig(key, value) {
    return tx(STORE_CONFIG, 'readwrite').then(function (s) {
      return asPromise(s.put({ key: key, value: value }));
    });
  }

  /* ---------- 备份/恢复辅助 ---------- */
  // 导出全部数据（备份 JSON 用）
  function exportAll() {
    return Promise.all([getAllBills(), getCategories(), getAll(STORE_CONFIG)]).then(function (rs) {
      return {
        app: '云大记账本',
        version: 1,
        exportTime: new Date().toISOString(),
        bills: rs[0],
        categories: rs[1],
        config: rs[2]
      };
    });
  }
  // 覆盖式导入（恢复 JSON 用）
  function importAll(data) {
    return clearBills().then(function () {
      return clearCategories();
    }).then(function () {
      var chain = Promise.resolve();
      data.categories.forEach(function (c) {
        chain = chain.then(function () { return putCategory(c); });
      });
      return chain;
    }).then(function () {
      var chain = Promise.resolve();
      data.bills.forEach(function (b) {
        chain = chain.then(function () { return putBill(b); });
      });
      return chain;
    }).then(function () {
      // 恢复配置（保留 key 结构，缺 darkMode 则补默认）
      var chain = Promise.resolve();
      (data.config || []).forEach(function (c) {
        chain = chain.then(function () { return setConfig(c.key, c.value); });
      });
      return chain;
    });
  }

  return {
    init: init,
    getAllBills: getAllBills,
    getBill: getBill,
    putBill: putBill,
    deleteBill: deleteBill,
    clearBills: clearBills,
    getCategories: getCategories,
    putCategory: putCategory,
    deleteCategory: deleteCategory,
    clearCategories: clearCategories,
    getConfig: getConfig,
    setConfig: setConfig,
    exportAll: exportAll,
    importAll: importAll
  };
})();
