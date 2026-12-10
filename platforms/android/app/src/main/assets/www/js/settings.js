/* ============================================================
   云大记账本 —— 设置页（settings.js）
   职责：深色模式切换（持久化）、CSV 导出、JSON 备份与恢复、关于。
   导出链路：先经 file 插件写一份到 dataDirectory 留底，
            再调 cordova.plugins.ynuToast.downloadToPublic 写入
            系统公共"下载"目录（可在电脑上打开）。
   依赖：app.js（showConfirm、applyTheme、refreshBills、loadCategories）
   ============================================================ */
'use strict';

var Settings = (function () {

  /* ---------- 刷新入口（进入设置页时由 showView 调用） ---------- */
  function refresh() {
    // 同步深色模式开关状态
    DB.getConfig('darkMode').then(function (v) {
      document.getElementById('switch-dark').checked = !!v;
    }).catch(function (err) { console.error(err); });
  }

  /* ---------- 深色模式 ---------- */
  function toggleDark() {
    var checked = document.getElementById('switch-dark').checked;
    document.body.classList.toggle('dark', checked);
    DB.setConfig('darkMode', checked).then(function () {
      // 主题变化后重绘统计图表配色
      Stats.onThemeChange();
    }).catch(function (err) { console.error('保存主题失败', err); });
  }

  /* ---------- CSV 导出 ---------- */
  // CSV 字段转义：含逗号/引号/换行时用双引号包裹，内部引号加倍
  function csvEscape(v) {
    var s = String(v === null || v === undefined ? '' : v);
    if (/[",\r\n]/.test(s)) {
      s = '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  // 生成 CSV 文本（带 BOM，Excel 打开中文不乱码）
  function buildCsv(bills) {
    var rows = [['类型', '分类', '金额', '备注', '时间']];
    bills.forEach(function (b) {
      rows.push([
        b.type === 'income' ? '收入' : '支出',
        b.category,
        b.money,
        b.remark || '',
        b.time
      ]);
    });
    var lines = rows.map(function (r) {
      return r.map(csvEscape).join(',');
    });
    // BOM + CRLF 换行（Excel 兼容）
    return '\uFEFF' + lines.join('\r\n');
  }

  // 日期串 yyyyMMdd（文件名用）
  function ymd() {
    return todayStr().replace(/-/g, '');
  }

  function exportCsv() {
    DB.getAllBills().then(function (bills) {
      if (bills.length === 0) { Plugins.toast('暂无账单可导出'); return; }
      var csv = buildCsv(bills);
      var fileName = '记账本导出-' + ymd() + '.csv';
      // 1) file 插件写一份到应用数据目录留底（不可用时跳过）
      var p1 = Plugins.writeTextFile('exports/' + fileName, csv).catch(function () { return null; });
      // 2) 写入系统公共下载目录
      var p2 = Plugins.downloadToPublic(fileName, csv, 'text/csv');
      return Promise.all([p1, p2]);
    }).then(function () {
      Plugins.toast('CSV 已导出到下载目录');
    }).catch(function (err) {
      Plugins.toast('导出失败：' + (err && err.message ? err.message : err));
    });
  }

  /* ---------- JSON 备份 / 恢复 ---------- */
  function backup() {
    DB.exportAll().then(function (data) {
      var json = JSON.stringify(data, null, 2);
      var fileName = '记账本备份-' + ymd() + '.json';
      var p1 = Plugins.writeTextFile('exports/' + fileName, json).catch(function () { return null; });
      var p2 = Plugins.downloadToPublic(fileName, json, 'application/json');
      return Promise.all([p1, p2]);
    }).then(function () {
      Plugins.toast('备份已导出到下载目录');
    }).catch(function (err) {
      Plugins.toast('备份失败：' + (err && err.message ? err.message : err));
    });
  }

  // 用户选择备份文件后读取并校验
  function onRestoreFilePicked(e) {
    var file = e.target.files && e.target.files[0];
    if (!file) { return; }
    var reader = new FileReader();
    reader.onload = function () {
      var data = null;
      try { data = JSON.parse(reader.result); } catch (err) {
        Plugins.toast('文件解析失败：不是有效的 JSON'); return;
      }
      // 基本校验：必须包含账单数组
      if (!data || !Array.isArray(data.bills)) {
        Plugins.toast('备份文件格式不正确'); return;
      }
      var bills = data.bills.length;
      var cats = (data.categories || []).length;
      showConfirm('恢复数据',
        '将用备份覆盖当前数据（账单 ' + bills + ' 条、分类 ' + cats + ' 个），确定继续？',
        function () {
          DB.importAll(data).then(function () {
            return loadCategories();
          }).then(function () {
            return applyTheme();
          }).then(function () {
            refreshBills();
            Plugins.toast('恢复成功');
          }).catch(function (err) {
            console.error('恢复失败', err);
            Plugins.toast('恢复失败');
          });
        });
    };
    reader.onerror = function () { Plugins.toast('读取文件失败'); };
    reader.readAsText(file, 'utf-8');
    // 允许重复选择同一文件
    e.target.value = '';
  }

  /* ---------- 事件绑定（DOM 已就绪，直接绑定） ---------- */
  function bind() {
    document.getElementById('switch-dark').addEventListener('change', toggleDark);
    document.getElementById('btn-export-csv').addEventListener('click', exportCsv);
    document.getElementById('btn-backup').addEventListener('click', backup);
    document.getElementById('input-restore').addEventListener('change', onRestoreFilePicked);
  }
  bind();

  return { refresh: refresh };
})();
