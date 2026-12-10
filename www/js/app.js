/* ============================================================
   云大记账本 —— 主逻辑（app.js）
   职责：应用启动、视图切换、账单增删改查与列表渲染、
        时间范围筛选与关键词搜索、记账表单（含语音/图片）、
        预算预警检查。
   依赖：db.js（存储层）、plugins.js（设备能力层）
   ============================================================ */
'use strict';

/* ---------- 分类图标映射（默认分类；自定义分类用 📄） ---------- */
var CAT_ICONS = {
  餐饮: '🍜', 交通: '🚌', 购物: '🛍️', 娱乐: '🎮', 学习: '📚',
  工资: '💰', 奖学金: '🎓', 其他: '📦'
};
function getIcon(name) { return CAT_ICONS[name] || '📄'; }

/* ---------- 全局状态 ---------- */
var APP = {
  categories: [],      // 分类缓存（[{id,name,type,budget}]）
  editingBillId: null, // 正在编辑的账单 id（null=新增）
  formType: 'expense', // 表单当前类型
  formCategory: '餐饮', // 表单当前分类
  formAudioPath: null, // 表单当前录音相对路径（audio/xxx.m4a）
  formImgPath: null    // 表单当前图片相对路径（img/xxx.jpg）
};

/* ---------- 主视图列表（显示底部导航） ---------- */
var MAIN_VIEWS = ['view-bills', 'view-stats', 'view-categories', 'view-settings'];

/* ---------- 工具函数 ---------- */
// 金额格式化
function fmtMoney(n) { return '¥' + Number(n).toFixed(2); }
// 当前时间 yyyy-MM-dd HH:mm（账单 time 字段）
function nowStr() {
  var d = new Date();
  var p = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
// 今天日期 yyyy-MM-dd
function todayStr() {
  var d = new Date();
  var p = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
// 当前月份 yyyy-MM
function monthStr() { return todayStr().slice(0, 7); }
// 本月第一天 yyyy-MM-dd
function monthFirstDay() { return monthStr() + '-01'; }

/* ============================================================
   启动流程
   ============================================================ */
document.addEventListener('deviceready', initApp, false);
// 浏览器调试 fallback：无 cordova 时 DOM 就绪即启动
window.addEventListener('DOMContentLoaded', function () {
  if (!window.cordova) { initApp(); }
});
var _started = false;

function initApp() {
  if (_started) { return; }
  _started = true;

  DB.init().then(function () {
    return applyTheme();        // 应用深色模式配置
  }).then(function () {
    Plugins.requestNotifyPermission(); // 申请通知权限（Android 13+）
    bindEvents();               // 绑定界面事件
    loadCategories();           // 加载分类缓存
    // 默认进入账单列表（首页）
    document.getElementById('filter-start').value = monthFirstDay();
    document.getElementById('filter-end').value = todayStr();
    showView('view-bills');
  }).catch(function (err) {
    console.error('初始化失败', err);
    Plugins.htmlToast('初始化失败，请重启应用');
  });
}

// 加载分类到缓存
function loadCategories() {
  return DB.getCategories().then(function (cats) {
    APP.categories = cats || [];
    return cats;
  });
}
// 读取并应用深色模式配置（settings.js 也用）
function applyTheme() {
  return DB.getConfig('darkMode').then(function (v) {
    document.body.classList.toggle('dark', !!v);
  });
}

/* ============================================================
   视图切换
   ============================================================ */
function showView(id) {
  // 隐藏所有视图
  var views = document.querySelectorAll('.view');
  for (var i = 0; i < views.length; i++) { views[i].classList.add('d-none'); }
  // 显示目标视图
  var target = document.getElementById(id);
  if (target) { target.classList.remove('d-none'); }

  // 底部导航：仅主视图显示并高亮；记账表单全屏无导航
  var nav = document.getElementById('bottom-nav');
  if (MAIN_VIEWS.indexOf(id) >= 0) {
    nav.classList.remove('d-none');
    var items = nav.querySelectorAll('.nav-item');
    for (var j = 0; j < items.length; j++) {
      items[j].classList.toggle('active', items[j].getAttribute('data-view') === id);
    }
  } else {
    nav.classList.add('d-none');
  }

  // 进入视图时刷新数据
  if (id === 'view-bills') { refreshBills(); }
  if (id === 'view-stats') { Stats.refresh(); }
  if (id === 'view-categories') { Categories.refresh(); }
  if (id === 'view-settings') { Settings.refresh(); }
}

/* ============================================================
   事件绑定
   ============================================================ */
function bindEvents() {
  // 底部导航
  var items = document.querySelectorAll('.nav-item');
  for (var i = 0; i < items.length; i++) {
    items[i].addEventListener('click', function () {
      showView(this.getAttribute('data-view'));
    });
  }

  // 悬浮新增按钮 → 打开空表单
  document.getElementById('fab-add').addEventListener('click', function () { openForm(null); });

  // 筛选与搜索
  document.getElementById('filter-start').addEventListener('change', refreshBills);
  document.getElementById('filter-end').addEventListener('change', refreshBills);
  document.getElementById('search-input').addEventListener('input', refreshBills);
  document.getElementById('btn-filter-reset').addEventListener('click', function () {
    document.getElementById('filter-start').value = '';
    document.getElementById('filter-end').value = '';
    document.getElementById('search-input').value = '';
    refreshBills();
  });

  // 记账表单
  document.getElementById('btn-form-back').addEventListener('click', function () { showView('view-bills'); });
  document.getElementById('type-expense').addEventListener('click', function () { setFormType('expense'); });
  document.getElementById('type-income').addEventListener('click', function () { setFormType('income'); });
  document.getElementById('btn-save').addEventListener('click', saveBill);

  // 语音备注按钮
  document.getElementById('btn-record').addEventListener('click', onRecordClick);
  document.getElementById('btn-play-audio').addEventListener('click', onPlayClick);
  document.getElementById('btn-del-audio').addEventListener('click', onDelAudioClick);

  // 图片凭证按钮
  document.getElementById('btn-camera').addEventListener('click', function () { onPickImage(true); });
  document.getElementById('btn-gallery').addEventListener('click', function () { onPickImage(false); });
  document.getElementById('btn-del-img').addEventListener('click', onDelImgClick);

  // Modal 确认按钮
  document.getElementById('modal-confirm-ok').addEventListener('click', function () {
    if (_confirmOk) { _confirmOk(); }
    _confirmOk = null;
    var m = bootstrap.Modal.getInstance(document.getElementById('modal-confirm'));
    if (m) { m.hide(); }
  });
}

/* ============================================================
   通用确认框（Bootstrap Modal）
   ============================================================ */
var _confirmOk = null;
function showConfirm(title, body, onOk) {
  document.getElementById('modal-confirm-title').textContent = title;
  document.getElementById('modal-confirm-body').textContent = body;
  _confirmOk = onOk;
  new bootstrap.Modal(document.getElementById('modal-confirm')).show();
}

/* ============================================================
   账单列表
   ============================================================ */

// 读取筛选条件（日期范围 + 关键词）
function getFilter() {
  var start = document.getElementById('filter-start').value; // yyyy-MM-dd 或空
  var end = document.getElementById('filter-end').value;
  var kw = document.getElementById('search-input').value.trim().toLowerCase();
  return { start: start, end: end, kw: kw };
}

// 刷新列表 + 本月汇总
function refreshBills() {
  loadSummary();
  loadBills();
}

// 加载账单：按时间倒序，应用日期范围与关键词筛选
function loadBills() {
  var f = getFilter();
  return DB.getAllBills().then(function (bills) {
    bills.sort(function (a, b) {
      return a.time < b.time ? 1 : (a.time > b.time ? -1 : (b.id - a.id));
    });
    var list = [];
    bills.forEach(function (b) {
      // 日期范围筛选（含边界）
      var day = b.time.slice(0, 10);
      if (f.start && day < f.start) { return; }
      if (f.end && day > f.end) { return; }
      // 关键词搜索：备注 / 金额 / 时间
      if (f.kw) {
        var hay = (b.remark || '') + ' ' + String(b.money) + ' ' + b.time;
        if (hay.toLowerCase().indexOf(f.kw) < 0) { return; }
      }
      list.push(b);
    });
    renderBills(list);
  }).catch(function (err) { console.error('加载账单失败', err); });
}

// 渲染账单列表
function renderBills(bills) {
  var box = document.getElementById('bill-list');
  box.innerHTML = '';
  if (bills.length === 0) {
    var tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.innerHTML = '<i class="bi bi-journal-plus"></i>暂无账单，点击右下角按钮记一笔';
    box.appendChild(tip);
    return;
  }
  bills.forEach(function (b) {
    box.appendChild(buildBillCard(b));
  });
}

// 构造单条账单卡片
function buildBillCard(b) {
  var isIncome = b.type === 'income';
  var card = document.createElement('div');
  card.className = 'bill-card';

  // 图标
  var icon = document.createElement('div');
  icon.className = 'bill-icon';
  icon.textContent = getIcon(b.category);

  // 中间信息
  var main = document.createElement('div');
  main.className = 'bill-main';
  var cat = document.createElement('div');
  cat.className = 'bill-category';
  cat.textContent = b.category;
  main.appendChild(cat);
  var meta = document.createElement('div');
  meta.className = 'bill-meta';
  meta.innerHTML = '<span>' + b.time + '</span>' +
    (b.audioPath ? '<span class="bill-badge"><i class="bi bi-mic-fill"></i> 录音</span>' : '') +
    (b.imgPath ? '<span class="bill-badge"><i class="bi bi-camera-fill"></i> 凭证</span>' : '');
  main.appendChild(meta);
  if (b.remark) {
    var remark = document.createElement('div');
    remark.className = 'bill-remark';
    remark.textContent = b.remark;
    main.appendChild(remark);
  }

  // 金额（收入绿 + / 支出红 -）
  var amount = document.createElement('div');
  amount.className = 'bill-amount ' + (isIncome ? 'text-income' : 'text-expense');
  amount.textContent = (isIncome ? '+' : '-') + fmtMoney(b.money);

  // 操作按钮（编辑 / 删除）
  var ops = document.createElement('div');
  ops.className = 'bill-ops';
  var editBtn = document.createElement('button');
  editBtn.className = 'btn btn-sm btn-outline-primary';
  editBtn.innerHTML = '<i class="bi bi-pencil"></i>';
  editBtn.setAttribute('aria-label', '编辑');
  editBtn.addEventListener('click', function (e) { e.stopPropagation(); openForm(b.id); });
  var delBtn = document.createElement('button');
  delBtn.className = 'btn btn-sm btn-outline-danger';
  delBtn.innerHTML = '<i class="bi bi-trash"></i>';
  delBtn.setAttribute('aria-label', '删除');
  delBtn.addEventListener('click', function (e) { e.stopPropagation(); confirmDeleteBill(b); });
  ops.appendChild(editBtn);
  ops.appendChild(delBtn);

  card.appendChild(icon);
  card.appendChild(main);
  card.appendChild(amount);
  card.appendChild(ops);

  // 点击卡片 → 编辑回显
  card.addEventListener('click', function () { openForm(b.id); });
  return card;
}

// 本月收支汇总（顶部卡片）
function loadSummary() {
  var prefix = monthStr();
  return DB.getAllBills().then(function (bills) {
    var income = 0, expense = 0;
    bills.forEach(function (b) {
      if (b.time.indexOf(prefix) !== 0) { return; }
      if (b.type === 'income') { income += Number(b.money); }
      else { expense += Number(b.money); }
    });
    var balance = income - expense;
    document.getElementById('sum-income').textContent = fmtMoney(income);
    document.getElementById('sum-expense').textContent = fmtMoney(expense);
    var balEl = document.getElementById('sum-balance');
    balEl.textContent = fmtMoney(balance);
    balEl.className = 'summary-value ' + (balance >= 0 ? 'text-income' : 'text-expense');
  }).catch(function (err) { console.error('汇总失败', err); });
}

/* ============================================================
   记账表单（新增 / 编辑）
   ============================================================ */

// 打开表单：id 为 null 新增；否则编辑回显
function openForm(id) {
  APP.editingBillId = id;
  APP.formAudioPath = null;
  APP.formImgPath = null;
  Plugins.resetAudio();
  document.getElementById('form-error').textContent = '';
  document.getElementById('form-title').textContent = (id === null) ? '记一笔' : '编辑账单';
  document.getElementById('input-money').value = '';
  document.getElementById('input-remark').value = '';
  setAudioUI();  // 重置语音区 UI
  setImgUI();    // 重置图片区 UI

  if (id === null) {
    // 新增：默认支出 + 第一个支出分类
    setFormType('expense');
  } else {
    // 编辑：查库回显
    DB.getBill(id).then(function (b) {
      if (!b) { showView('view-bills'); return; }
      setFormType(b.type, b.category);
      document.getElementById('input-money').value = b.money;
      document.getElementById('input-remark').value = b.remark || '';
      APP.formAudioPath = b.audioPath || null;
      APP.formImgPath = b.imgPath || null;
      setAudioUI();
      setImgUI();
    }).catch(function (err) { console.error('回显失败', err); });
  }
  showView('view-form');
}

// 切换收支类型，联动分类宫格
function setFormType(type, category) {
  APP.formType = type;
  document.getElementById('type-expense').classList.toggle('active', type === 'expense');
  document.getElementById('type-income').classList.toggle('active', type === 'income');
  var cats = APP.categories.filter(function (c) { return c.type === type; });
  if (category && cats.some(function (c) { return c.name === category; })) {
    APP.formCategory = category;
  } else {
    APP.formCategory = cats.length > 0 ? cats[0].name : '';
  }
  renderCategoryGrid(cats);
}

// 渲染分类宫格
function renderCategoryGrid(cats) {
  var grid = document.getElementById('category-grid');
  grid.innerHTML = '';
  cats.forEach(function (c) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn cat-item' + (c.name === APP.formCategory ? ' active' : '');
    btn.innerHTML = '<span class="cat-icon">' + getIcon(c.name) + '</span>' + c.name;
    btn.addEventListener('click', function () {
      APP.formCategory = c.name;
      renderCategoryGrid(cats);
    });
    grid.appendChild(btn);
  });
}

/* ---------- 语音备注交互 ---------- */
function setAudioUI() {
  var recording = Plugins.isRecording();
  var hasAudio = !!APP.formAudioPath;
  document.getElementById('btn-record').classList.toggle('btn-danger', recording);
  document.getElementById('btn-record').classList.toggle('btn-outline-primary', !recording);
  document.getElementById('btn-record').innerHTML = recording
    ? '<i class="bi bi-stop-fill"></i> 停止录音'
    : '<i class="bi bi-mic-fill"></i> 开始录音';
  document.getElementById('btn-play-audio').classList.toggle('d-none', !hasAudio || recording);
  document.getElementById('btn-del-audio').classList.toggle('d-none', !hasAudio);
  var status = document.getElementById('audio-status');
  if (recording) { status.textContent = '录音中…'; status.className = 'media-status recording'; }
  else if (hasAudio) { status.textContent = '已录音'; status.className = 'media-status'; }
  else { status.textContent = '未录音'; status.className = 'media-status'; }
}

// 录音按钮：开始 / 停止
function onRecordClick() {
  if (Plugins.isRecording()) {
    // 停止录音
    Plugins.stopRecord().then(function () {
      APP.formAudioPath = Plugins.currentAudioPath() || APP.formAudioPath;
      setAudioUI();
      Plugins.toast('录音完成');
    });
    return;
  }
  // 开始录音（新文件）
  var rel = Plugins.newAudioPath();
  Plugins.startRecord(rel, setAudioUI).then(function () {
    setAudioUI();
  }).catch(function (err) {
    Plugins.toast(err.message || '录音不可用');
  });
}

// 播放按钮
function onPlayClick() {
  if (!APP.formAudioPath) { return; }
  if (Plugins.isPlaying()) { Plugins.stopPlay(); setAudioUI(); return; }
  Plugins.playAudio(APP.formAudioPath, setAudioUI).then(function () {
    setAudioUI();
  }).catch(function (err) {
    Plugins.toast(err.message || '播放失败');
  });
}

// 删除录音（表单内）
function onDelAudioClick() {
  if (Plugins.isRecording()) { Plugins.stopRecord(); }
  Plugins.stopPlay();
  var old = APP.formAudioPath;
  APP.formAudioPath = null;
  Plugins.resetAudio();
  setAudioUI();
  // 若录音文件已存在于数据目录（编辑场景），删除之
  if (old) { Plugins.removeFile(old); }
}

/* ---------- 图片凭证交互 ---------- */
function setImgUI() {
  var hasImg = !!APP.formImgPath;
  document.getElementById('btn-del-img').classList.toggle('d-none', !hasImg);
  var box = document.getElementById('img-preview-box');
  var img = document.getElementById('img-preview');
  if (hasImg && Plugins.hasCordova() && window.cordova.file) {
    box.classList.remove('d-none');
    img.src = '';
    Plugins.readFileAsDataURL(APP.formImgPath).then(function (dataUrl) {
      img.src = dataUrl;
    }).catch(function () {
      img.src = '';
    });
  } else if (hasImg) {
    // 浏览器降级：无路径预览
    box.classList.remove('d-none');
    img.src = '';
  } else {
    box.classList.add('d-none');
    img.src = '';
  }
}

// 拍照（camera=true）或相册
function onPickImage(camera) {
  var src = camera ? navigator.camera.PictureSourceType.CAMERA
                   : navigator.camera.PictureSourceType.PHOTOLIBRARY;
  Plugins.pickImage(src).then(function (relPath) {
    // 替换旧图片（旧文件删除）
    var old = APP.formImgPath;
    APP.formImgPath = relPath;
    setImgUI();
    if (old && old !== relPath) { Plugins.removeFile(old); }
    Plugins.toast('图片已添加');
  }).catch(function (err) {
    Plugins.toast(err.message || '拍照不可用');
  });
}

// 删除图片（表单内）
function onDelImgClick() {
  var old = APP.formImgPath;
  APP.formImgPath = null;
  setImgUI();
  if (old) { Plugins.removeFile(old); }
}

/* ---------- 保存账单 ---------- */
function saveBill() {
  var errEl = document.getElementById('form-error');
  errEl.textContent = '';

  var moneyStr = document.getElementById('input-money').value.trim();
  var remark = document.getElementById('input-remark').value.trim();
  var money = parseFloat(moneyStr);

  // 表单校验：金额为数字且 > 0；分类必填
  if (!moneyStr || isNaN(money)) { errEl.textContent = '请输入有效金额（数字）'; return; }
  if (money <= 0) { errEl.textContent = '金额必须大于 0'; return; }
  if (!APP.formCategory) { errEl.textContent = '请选择分类'; return; }

  // 若仍在录音，先停止
  if (Plugins.isRecording()) {
    Plugins.stopRecord().then(function () {
      APP.formAudioPath = Plugins.currentAudioPath() || APP.formAudioPath;
      doSave(money, remark);
    });
  } else {
    doSave(money, remark);
  }
}

function doSave(money, remark) {
  var bill = {
    money: money,
    type: APP.formType,
    category: APP.formCategory,
    remark: remark,
    time: nowStr(),            // 新增自动取当前时间
    audioPath: APP.formAudioPath || null,
    imgPath: APP.formImgPath || null
  };

  var isNew = (APP.editingBillId === null);
  var p;
  if (isNew) {
    p = DB.putBill(bill);
  } else {
    // 编辑：保留原记账时间
    p = DB.getBill(APP.editingBillId).then(function (old) {
      bill.time = old ? old.time : bill.time;
      // 若替换/删除了旧附件，清理旧文件
      if (old) {
        if (old.audioPath && old.audioPath !== bill.audioPath) { Plugins.removeFile(old.audioPath); }
        if (old.imgPath && old.imgPath !== bill.imgPath) { Plugins.removeFile(old.imgPath); }
      }
      bill.id = APP.editingBillId;
      return DB.putBill(bill);
    });
  }

  p.then(function () {
    Plugins.toast(isNew ? '保存成功' : '修改成功');
    Plugins.vibrate();
    // 预算预警：保存支出后检查该分类本月支出是否超预算
    if (bill.type === 'expense') { checkBudget(bill.category); }
    showView('view-bills');
  }).catch(function (err) {
    console.error('保存失败', err);
    document.getElementById('form-error').textContent = '保存失败，请重试';
  });
}

/* ---------- 预算预警 ---------- */
// 统计某分类本月支出，超过预算即发本地通知
function checkBudget(category) {
  var cat = null;
  APP.categories.forEach(function (c) {
    if (c.type === 'expense' && c.name === category) { cat = c; }
  });
  if (!cat || !cat.budget || Number(cat.budget) <= 0) { return; } // 未设预算

  var prefix = monthStr();
  DB.getAllBills().then(function (bills) {
    var sum = 0;
    bills.forEach(function (b) {
      if (b.type === 'expense' && b.category === category && b.time.indexOf(prefix) === 0) {
        sum += Number(b.money);
      }
    });
    if (sum > Number(cat.budget)) {
      Plugins.sendNotify(
        '预算提醒',
        '分类「' + category + '」本月已支出 ' + fmtMoney(sum) +
        '，超过预算 ' + fmtMoney(cat.budget)
      );
    }
  }).catch(function (err) { console.error('预算检查失败', err); });
}

/* ---------- 删除账单（Modal 确认） ---------- */
function confirmDeleteBill(bill) {
  showConfirm('删除账单', '确定删除「' + bill.category + ' ' + fmtMoney(bill.money) + '」这条账单吗？删除后不可恢复。',
    function () {
      DB.deleteBill(bill.id).then(function () {
        // 同步清理关联的录音/图片文件
        if (bill.audioPath) { Plugins.removeFile(bill.audioPath); }
        if (bill.imgPath) { Plugins.removeFile(bill.imgPath); }
        Plugins.toast('删除成功');
        Plugins.vibrate();
        refreshBills();
      }).catch(function (err) { console.error('删除失败', err); });
    });
}
