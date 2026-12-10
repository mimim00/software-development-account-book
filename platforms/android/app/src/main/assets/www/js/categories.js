/* ============================================================
   云大记账本 —— 分类管理页（categories.js）
   职责：收支分类的增删改、支出分类月度预算设置。
   删除使用 Bootstrap Modal 确认；删除分类不影响已有账单。
   依赖：app.js（showConfirm、loadCategories、全局 APP）
   ============================================================ */
'use strict';

var Categories = (function () {
  var _editingCatId = null; // 正在编辑的分类 id

  /* ---------- 刷新入口（进入分类页时由 showView 调用） ---------- */
  function refresh() {
    renderGroup('expense', 'cat-list-expense');
    renderGroup('income', 'cat-list-income');
  }

  // 渲染某类型分类列表
  function renderGroup(type, boxId) {
    var box = document.getElementById(boxId);
    box.innerHTML = '';
    var cats = APP.categories.filter(function (c) { return c.type === type; });
    cats.forEach(function (c) {
      var row = document.createElement('div');
      row.className = 'cat-row';
      row.innerHTML =
        '<span class="cat-row-icon">' + getIcon(c.name) + '</span>' +
        '<span class="cat-row-name">' + c.name + '</span>' +
        '<span class="cat-row-budget">' +
          (type === 'expense' && c.budget > 0 ? '月预算 ' + fmtMoney(c.budget) : '') +
        '</span>';
      // 编辑按钮
      var editBtn = document.createElement('button');
      editBtn.className = 'btn btn-sm btn-outline-primary';
      editBtn.innerHTML = '<i class="bi bi-pencil"></i>';
      editBtn.setAttribute('aria-label', '编辑分类');
      editBtn.addEventListener('click', function () { openEditModal(c); });
      // 删除按钮
      var delBtn = document.createElement('button');
      delBtn.className = 'btn btn-sm btn-outline-danger ms-1';
      delBtn.innerHTML = '<i class="bi bi-trash"></i>';
      delBtn.setAttribute('aria-label', '删除分类');
      delBtn.addEventListener('click', function () { confirmDeleteCat(c); });
      row.appendChild(editBtn);
      row.appendChild(delBtn);
      box.appendChild(row);
    });
  }

  /* ---------- 新增分类 ---------- */
  function addCategory() {
    var type = document.getElementById('new-cat-type').value;
    var name = document.getElementById('new-cat-name').value.trim();
    var budget = parseFloat(document.getElementById('new-cat-budget').value) || 0;
    if (!name) { Plugins.toast('请输入分类名称'); return; }
    // 同类型下名称唯一
    var dup = APP.categories.some(function (c) { return c.type === type && c.name === name; });
    if (dup) { Plugins.toast('该分类已存在'); return; }
    DB.putCategory({ name: name, type: type, budget: budget }).then(function () {
      document.getElementById('new-cat-name').value = '';
      document.getElementById('new-cat-budget').value = '';
      return loadCategories();
    }).then(function () {
      refresh();
      Plugins.toast('分类已添加');
    }).catch(function (err) { console.error('添加分类失败', err); });
  }

  /* ---------- 编辑分类（Modal） ---------- */
  function openEditModal(cat) {
    _editingCatId = cat.id;
    document.getElementById('modal-cat-name').value = cat.name;
    document.getElementById('modal-cat-budget').value = cat.budget || 0;
    // 预算仅支出分类显示
    var isExpense = cat.type === 'expense';
    document.getElementById('modal-cat-budget').classList.toggle('d-none', !isExpense);
    document.getElementById('modal-cat-budget-label').classList.toggle('d-none', !isExpense);
    new bootstrap.Modal(document.getElementById('modal-cat')).show();
  }

  function saveEditCat() {
    var name = document.getElementById('modal-cat-name').value.trim();
    var budget = parseFloat(document.getElementById('modal-cat-budget').value) || 0;
    if (!name) { Plugins.toast('分类名称不能为空'); return; }
    // 同类型下名称唯一（排除自身）
    var dup = APP.categories.some(function (c) {
      return c.id !== _editingCatId && c.type === _currentEditType() && c.name === name;
    });
    if (dup) { Plugins.toast('该分类已存在'); return; }
    // 找到原分类，保留 type
    var orig = null;
    APP.categories.forEach(function (c) { if (c.id === _editingCatId) { orig = c; } });
    if (!orig) { return; }
    DB.putCategory({ id: orig.id, name: name, type: orig.type, budget: budget }).then(function () {
      bootstrap.Modal.getInstance(document.getElementById('modal-cat')).hide();
      return loadCategories();
    }).then(function () {
      refresh();
      Plugins.toast('分类已更新');
    }).catch(function (err) { console.error('更新分类失败', err); });
  }
  function _currentEditType() {
    var orig = null;
    APP.categories.forEach(function (c) { if (c.id === _editingCatId) { orig = c; } });
    return orig ? orig.type : '';
  }

  /* ---------- 删除分类（Modal 确认） ---------- */
  function confirmDeleteCat(cat) {
    showConfirm('删除分类',
      '确定删除分类「' + cat.name + '」吗？已有账单中的该分类名称会保留，不受影响。',
      function () {
        DB.deleteCategory(cat.id).then(function () {
          return loadCategories();
        }).then(function () {
          refresh();
          Plugins.toast('分类已删除');
        }).catch(function (err) { console.error('删除分类失败', err); });
      });
  }

  /* ---------- 事件绑定（DOM 已就绪，直接绑定） ---------- */
  function bind() {
    document.getElementById('btn-add-cat').addEventListener('click', addCategory);
    document.getElementById('modal-cat-ok').addEventListener('click', saveEditCat);
  }
  bind();

  return { refresh: refresh };
})();
