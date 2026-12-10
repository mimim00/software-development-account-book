/* ============================================================
   云大记账本 —— 统计页（stats.js）
   职责：按月汇总收支（收入/支出/结余数字卡）、
        ECharts 饼图展示各类支出/收入占比（含文本降级）。
   依赖：app.js（工具函数、全局 APP）、db.js
   ============================================================ */
'use strict';

var Stats = (function () {
  var _chart = null;      // ECharts 实例
  var _pieType = 'expense'; // 当前饼图类型：expense / income

  // 当前统计月份（取 input#stats-month 的值）
  function curMonth() {
    var m = document.getElementById('stats-month');
    return m.value || monthStr();
  }

  /* ---------- 刷新入口（进入统计页时由 showView 调用） ---------- */
  function refresh() {
    var m = document.getElementById('stats-month');
    if (!m.value) { m.value = monthStr(); }
    loadTotals();
    loadPie();
  }

  /* ---------- 本月收入/支出/结余数字卡 ---------- */
  function loadTotals() {
    var prefix = curMonth();
    return DB.getAllBills().then(function (bills) {
      var income = 0, expense = 0;
      bills.forEach(function (b) {
        if (b.time.indexOf(prefix) !== 0) { return; }
        if (b.type === 'income') { income += Number(b.money); }
        else { expense += Number(b.money); }
      });
      var balance = income - expense;
      document.getElementById('stats-income').textContent = fmtMoney(income);
      document.getElementById('stats-expense').textContent = fmtMoney(expense);
      var balEl = document.getElementById('stats-balance');
      balEl.textContent = fmtMoney(balance);
      balEl.className = 'summary-value ' + (balance >= 0 ? 'text-income' : 'text-expense');
    }).catch(function (err) { console.error('统计失败', err); });
  }

  /* ---------- 分类占比 ---------- */
  // 汇总某月某类型的各分类金额
  function categorySum(prefix, type) {
    return DB.getAllBills().then(function (bills) {
      var map = {};
      bills.forEach(function (b) {
        if (b.type !== type || b.time.indexOf(prefix) !== 0) { return; }
        map[b.category] = (map[b.category] || 0) + Number(b.money);
      });
      var arr = [];
      Object.keys(map).forEach(function (k) {
        arr.push({ name: k, value: Math.round(map[k] * 100) / 100 });
      });
      arr.sort(function (a, b) { return b.value - a.value; });
      return arr;
    });
  }

  // 加载并绘制饼图（ECharts 不可用时降级为文本明细）
  function loadPie() {
    var prefix = curMonth();
    return categorySum(prefix, _pieType).then(function (data) {
      var fallback = document.getElementById('stats-detail-fallback');
      var chartBox = document.getElementById('pie-chart');
      fallback.innerHTML = '';

      if (data.length === 0) {
        chartBox.innerHTML = '<div class="pie-empty">本月暂无' +
          (_pieType === 'expense' ? '支出' : '收入') + '数据</div>';
        return;
      }
      if (window.echarts) {
        chartBox.innerHTML = '';
        drawChart(data);
      } else {
        // 降级：文本明细
        chartBox.innerHTML = '';
        var total = 0;
        data.forEach(function (d) { total += d.value; });
        data.forEach(function (d) {
          var row = document.createElement('div');
          row.className = 'd-flex justify-content-between align-items-center border-bottom py-2';
          row.innerHTML = '<span>' + getIcon(d.name) + ' ' + d.name + '</span>' +
            '<span class="text-muted">' + fmtMoney(d.value) + ' · ' +
            (total > 0 ? Math.round(d.value / total * 100) : 0) + '%</span>';
          fallback.appendChild(row);
        });
      }
    }).catch(function (err) { console.error('饼图数据失败', err); });
  }

  // ECharts 饼图绘制
  function drawChart(data) {
    var dark = document.body.classList.contains('dark');
    if (!_chart) {
      // 用 SVG 渲染器：某些 WebView（如 Android 15 模拟器自带版本）中
      // canvas 渲染器无法创建画布，SVG 渲染稳定且饼图效果一致
      _chart = echarts.init(document.getElementById('pie-chart'), null, { renderer: 'svg' });
    }
    _chart.setOption({
      backgroundColor: 'transparent',
      textStyle: { color: dark ? '#e8eaf0' : '#2c3e50' },
      tooltip: { trigger: 'item', formatter: '{b}: ¥{c} ({d}%)' },
      legend: { bottom: 0, textStyle: { color: dark ? '#e8eaf0' : '#2c3e50' } },
      series: [{
        name: _pieType === 'expense' ? '支出占比' : '收入占比',
        type: 'pie',
        radius: ['38%', '65%'],
        center: ['50%', '45%'],
        avoidLabelOverlap: true,
        itemStyle: { borderRadius: 6, borderColor: dark ? '#2a2d33' : '#fff', borderWidth: 2 },
        label: { color: dark ? '#e8eaf0' : '#2c3e50', formatter: '{b}\n{d}%' },
        data: data
      }]
    }, true);
  }

  // 主题切换后重绘（settings.js 调用）
  function onThemeChange() {
    if (_chart) { _chart.dispose(); _chart = null; }
    loadPie();
  }

  /* ---------- 事件绑定（DOM 已就绪，直接绑定） ---------- */
  function bind() {
    document.getElementById('stats-month').addEventListener('change', function () {
      loadTotals(); loadPie();
    });
    document.getElementById('pie-type-expense').addEventListener('click', function () {
      _pieType = 'expense';
      document.getElementById('pie-type-expense').classList.add('active');
      document.getElementById('pie-type-income').classList.remove('active');
      loadPie();
    });
    document.getElementById('pie-type-income').addEventListener('click', function () {
      _pieType = 'income';
      document.getElementById('pie-type-income').classList.add('active');
      document.getElementById('pie-type-expense').classList.remove('active');
      loadPie();
    });
    window.addEventListener('resize', function () {
      if (_chart) { _chart.resize(); }
    });
  }
  bind();

  return { refresh: refresh, onThemeChange: onThemeChange };
})();
