import { publicApiUrl } from './api-config.js';

const API_BASE = publicApiUrl || window.EXPENSE_API_URL || 'http://localhost:8080/api';
const EXPENSE = 'EXPENSE';
const INCOME = 'INCOME';

const state = {
  currentMonth: startOfMonth(new Date()),
  selectedDate: stripTime(new Date()),
  expenses: [],
  categories: [],
  editingId: null,
  editingCategoryId: null,
  categoryFilter: EXPENSE,
  summaryMode: 'month',
  summaryAnchor: stripTime(new Date()),
  cashflowChart: null,
  cumulativeChart: null,
  trendChart: null,
  summaryData: null,
  summaryRequest: 0,
  summaryCategoryType: EXPENSE,
  expandedCategoryId: null,
  trendSelection: EXPENSE,
  customStart: null,
  customEnd: null,
  loading: false
};

const $ = selector => document.querySelector(selector);
const calendarGrid = $('#calendar-grid');
const dayPanel = $('#day-panel');
const backdrop = $('#panel-backdrop');
const form = $('#expense-form');
let toastTimer;
const ACCESS_KEY_STORAGE = 'vilich.accessKey';
let accessKey = '';

function readStoredKey() {
  try { return localStorage.getItem(ACCESS_KEY_STORAGE) || ''; } catch { return ''; }
}
function storeKey(value) {
  try {
    if (value) localStorage.setItem(ACCESS_KEY_STORAGE, value);
    else localStorage.removeItem(ACCESS_KEY_STORAGE);
  } catch { /* storage unavailable, e.g. private mode */ }
}
function lockApp() {
  accessKey = '';
  storeKey('');
  state.expenses = [];
  state.categories = [];
  renderAll();
  const dialog = $('#access-dialog');
  if (!dialog.open) dialog.showModal();
}

function stripTime(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function startOfMonth(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function endOfMonth(date) { return new Date(date.getFullYear(), date.getMonth() + 1, 0); }
function addDays(date, days) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days); }
function addMonths(date, months) { return new Date(date.getFullYear(), date.getMonth() + months, 1); }
function startOfWeek(date) { return addDays(stripTime(date), -((date.getDay() + 6) % 7)); }
function toISO(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
function parseISO(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}
function sameDay(a, b) { return toISO(a) === toISO(b); }
function formatMoney(value) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(value || 0));
}
function formatAmountInput(value) {
  const digits = String(value).replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 13);
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
function parseAmount(value) { return Number(String(value).replace(/\D/g, '')); }
function shortMoney(value) {
  const amount = Math.abs(Number(value || 0));
  if (amount >= 1_000_000_000) return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(amount / 1_000_000_000)} tỷ`;
  if (amount >= 1_000_000) return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(amount / 1_000_000)}tr`;
  if (amount >= 1_000) return `${Math.round(amount / 1_000)}k`;
  return new Intl.NumberFormat('vi-VN').format(amount);
}
function escapeHTML(value) {
  return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}
function itemType(item) { return item.type || EXPENSE; }
function totalOf(items) { return items.reduce((sum, item) => sum + Number(item.amount), 0); }
function totalsOf(items) {
  const income = totalOf(items.filter(item => itemType(item) === INCOME));
  const expense = totalOf(items.filter(item => itemType(item) === EXPENSE));
  return { income, expense, balance: income - expense };
}
function currentTransactionType() {
  return form.querySelector('input[name="transactionType"]:checked')?.value || EXPENSE;
}
function monthGridRange() {
  const first = startOfMonth(state.currentMonth);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  return [start, addDays(start, 41)];
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (publicApiUrl) {
    headers.set('Authorization', `Bearer ${accessKey}`);
    headers.set('ngrok-skip-browser-warning', 'true');
  }
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    redirect: publicApiUrl ? 'error' : 'follow',
    headers
  });
  if (publicApiUrl && response.status === 401) {
    lockApp();
    throw new Error('Mã truy cập không hợp lệ. Hãy thử lại.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.success === false) {
    throw new Error(body?.message || 'Không thể kết nối tới máy chủ');
  }
  return body?.data;
}

async function loadExpenses() {
  const [start, end] = monthGridRange();
  state.loading = true;
  $('#calendar-loading').classList.remove('hidden');
  try {
    state.expenses = await api(`/expenses?startDate=${toISO(start)}&endDate=${toISO(end)}`) || [];
    renderAll();
  } catch (error) {
    state.expenses = [];
    renderAll();
    showToast(error.message, true);
  } finally {
    state.loading = false;
    $('#calendar-loading').classList.add('hidden');
  }
}

async function loadCategories() {
  try {
    state.categories = await api('/categories') || [];
    renderCategoryOptions();
    renderCategoryManager();
  } catch (error) {
    state.categories = [];
    renderCategoryOptions();
    showToast(error.message, true);
  }
}

function categoriesFor(type) {
  return state.categories.filter(category => (category.type || EXPENSE) === type);
}

function renderCategoryOptions(selectedId) {
  const select = $('#category');
  const options = categoriesFor(currentTransactionType());
  const current = selectedId || (options.some(item => item.id === Number(select.value)) ? Number(select.value) : options[0]?.id);
  select.innerHTML = options.length
    ? options.map(category => `<option value="${category.id}">${escapeHTML(category.icon)} ${escapeHTML(category.name)}</option>`).join('')
    : '<option value="">Chưa có danh mục phù hợp</option>';
  if (current && options.some(item => item.id === Number(current))) select.value = String(current);
}

function expensesFor(date) {
  const key = typeof date === 'string' ? date : toISO(date);
  return state.expenses.filter(item => item.expenseDate === key);
}

function renderAll() {
  renderCalendar();
  renderDayPanel();
}

function renderCalendar() {
  $('#month-title').textContent = new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(state.currentMonth);
  const [start] = monthGridRange();
  const today = stripTime(new Date());
  calendarGrid.innerHTML = Array.from({ length: 42 }, (_, index) => {
    const date = addDays(start, index);
    const items = expensesFor(date);
    const totals = totalsOf(items);
    const isOutside = date.getMonth() !== state.currentMonth.getMonth();
    const isWeekend = date.getDay() === 0 || date.getDay() === 6;
    const classes = ['calendar-day', isOutside && 'outside', isWeekend && 'day-weekend', sameDay(date, today) && 'today', sameDay(date, state.selectedDate) && 'selected'].filter(Boolean).join(' ');
    const previews = items.slice(0, 2).map(item => `
      <div class="preview-item ${itemType(item).toLowerCase()}"><i class="preview-dot"></i><span class="preview-text">${escapeHTML(item.description)}</span></div>`).join('');
    const cashflow = items.length ? `
      <span class="cell-cashflow">
        ${totals.income ? `<b class="cell-income">＋${shortMoney(totals.income)}</b>` : ''}
        ${totals.expense ? `<b class="cell-expense">−${shortMoney(totals.expense)}</b>` : ''}
      </span>` : '';
    return `<button class="${classes}" type="button" data-date="${toISO(date)}" aria-label="Ngày ${date.getDate()}, vào ${formatMoney(totals.income)}, ra ${formatMoney(totals.expense)}">
      <span class="day-number">${date.getDate()}</span>
      <div class="day-preview">${previews}${items.length > 2 ? `<span class="more-count">+${items.length - 2} giao dịch</span>` : ''}</div>
      ${cashflow}
    </button>`;
  }).join('');
}

function renderDayPanel() {
  const items = expensesFor(state.selectedDate);
  const totals = totalsOf(items);
  const dateLabel = new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' }).format(state.selectedDate);
  const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'long' }).format(state.selectedDate);
  $('#selected-weekday').textContent = sameDay(state.selectedDate, new Date()) ? 'Hôm nay' : weekday;
  $('#selected-date').textContent = dateLabel;
  $('#day-balance').textContent = formatMoney(totals.balance);
  $('#day-balance').classList.toggle('negative', totals.balance < 0);
  $('#day-income').textContent = formatMoney(totals.income);
  $('#day-expense').textContent = formatMoney(totals.expense);
  $('#day-count').textContent = items.length ? `${items.length} giao dịch · tổng được cập nhật tự động` : 'Chưa có giao dịch';
  $('#expense-count-badge').textContent = items.length;

  $('#expense-list').innerHTML = items.length ? items.map(item => {
    const category = item.category || { name: 'Khác', icon: '•', color: '#F9BAD1' };
    const type = itemType(item);
    return `<article class="expense-item ${type.toLowerCase()}">
      <span class="category-icon" style="background:${escapeHTML(category.color)}1f" title="${escapeHTML(category.name)}">${escapeHTML(category.icon)}</span>
      <div class="expense-info"><strong>${escapeHTML(item.description)}</strong><small>${type === INCOME ? 'Tiền vào' : 'Tiền ra'} · ${escapeHTML(category.name)}</small></div>
      <div class="expense-actions">
        <span class="expense-amount">${type === INCOME ? '+' : '−'}${formatMoney(item.amount)}</span>
        <button class="mini-button edit-expense" type="button" data-id="${item.id}" aria-label="Sửa giao dịch"><svg viewBox="0 0 24 24"><path d="m4 20 4.3-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Zm10-12 3 3"/></svg></button>
        <button class="mini-button delete delete-expense" type="button" data-id="${item.id}" aria-label="Xóa giao dịch"><svg viewBox="0 0 24 24"><path d="M4 7h16m-10 4v5m4-5v5M9 7l1-3h4l1 3m3 0-1 13H7L6 7"/></svg></button>
      </div>
    </article>`;
  }).join('') : `<div class="empty-state"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16v12H4zM7 7V5h10v2M8 12h8"/></svg><p>Ngày này chưa có giao dịch.<br>Hãy thêm khoản đầu tiên ở phía trên.</p></div>`;
}

function selectDate(date) {
  const previousMonth = state.currentMonth.getMonth();
  const previousYear = state.currentMonth.getFullYear();
  state.selectedDate = stripTime(date);
  resetForm();
  if (date.getMonth() !== previousMonth || date.getFullYear() !== previousYear) {
    state.currentMonth = startOfMonth(date);
    loadExpenses();
  } else {
    renderAll();
  }
  if (window.innerWidth <= 820) openPanel();
}

function openPanel() {
  dayPanel.classList.add('open');
  backdrop.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}
function closePanel() {
  dayPanel.classList.remove('open');
  backdrop.classList.add('hidden');
  document.body.style.overflow = '';
}

function setTransactionType(type) {
  const radio = form.querySelector(`input[name="transactionType"][value="${type}"]`);
  if (radio) radio.checked = true;
  form.dataset.type = type;
}

function resetForm() {
  state.editingId = null;
  form.reset();
  setTransactionType(EXPENSE);
  renderCategoryOptions();
  $('#form-title').textContent = 'Thêm giao dịch';
  $('#submit-expense span').textContent = 'Lưu giao dịch';
  $('#cancel-edit').classList.add('hidden');
}

function beginEdit(id) {
  const item = state.expenses.find(expense => expense.id === id);
  if (!item) return;
  state.editingId = id;
  const type = itemType(item);
  setTransactionType(type);
  $('#description').value = item.description;
  $('#amount').value = formatAmountInput(item.amount);
  renderCategoryOptions(item.category?.id);
  $('#form-title').textContent = 'Chỉnh sửa giao dịch';
  $('#submit-expense span').textContent = 'Cập nhật giao dịch';
  $('#cancel-edit').classList.remove('hidden');
  $('#description').focus();
}

async function submitExpense(event) {
  event.preventDefault();
  const description = $('#description').value.trim();
  const amount = parseAmount($('#amount').value);
  const type = currentTransactionType();
  const categoryId = Number($('#category').value);
  if (!description || !Number.isFinite(amount) || amount <= 0) {
    showToast('Vui lòng nhập nội dung và số tiền lớn hơn 0.', true);
    return;
  }
  if (!categoryId) {
    showToast(`Vui lòng tạo một danh mục ${type === INCOME ? 'tiền vào' : 'tiền ra'} trước.`, true);
    return;
  }
  const payload = { description, amount, type, categoryId, expenseDate: toISO(state.selectedDate) };
  const submitButton = $('#submit-expense');
  submitButton.disabled = true;
  try {
    if (state.editingId) {
      await api(`/expenses/${state.editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Đã cập nhật giao dịch.');
    } else {
      await api('/expenses', { method: 'POST', body: JSON.stringify(payload) });
      showToast(type === INCOME ? 'Đã thêm khoản tiền vào.' : 'Đã thêm khoản tiền ra.');
    }
    resetForm();
    await loadExpenses();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    submitButton.disabled = false;
  }
}

async function deleteExpense(id) {
  const item = state.expenses.find(expense => expense.id === id);
  if (!item || !window.confirm(`Xóa giao dịch “${item.description}”?`)) return;
  try {
    await api(`/expenses/${id}`, { method: 'DELETE' });
    if (state.editingId === id) resetForm();
    showToast('Đã xóa giao dịch.');
    await loadExpenses();
  } catch (error) {
    showToast(error.message, true);
  }
}

function setCategoryFilter(type) {
  state.categoryFilter = type;
  document.querySelectorAll('[data-category-filter]').forEach(button => {
    const active = button.dataset.categoryFilter === type;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  renderCategoryManager();
}

function renderCategoryManager() {
  const categories = categoriesFor(state.categoryFilter);
  $('#category-list').innerHTML = categories.length ? categories.map(category => `
    <article class="category-manager-item">
      <span class="category-color-icon" style="background:${escapeHTML(category.color)}1f">${escapeHTML(category.icon)}</span>
      <div class="category-manager-info"><strong>${escapeHTML(category.name)}</strong><small>${category.type === INCOME ? 'Tiền vào' : 'Tiền ra'}${category.monthlyBudget ? ` · hạn mức ${shortMoney(category.monthlyBudget)}/tháng` : ''}</small></div>
      <div class="category-manager-actions">
        <button class="mini-button edit-category" data-id="${category.id}" type="button" aria-label="Sửa danh mục"><svg viewBox="0 0 24 24"><path d="m4 20 4.3-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Zm10-12 3 3"/></svg></button>
        <button class="mini-button delete delete-category" data-id="${category.id}" type="button" aria-label="Xóa danh mục"><svg viewBox="0 0 24 24"><path d="M4 7h16m-10 4v5m4-5v5M9 7l1-3h4l1 3m3 0-1 13H7L6 7"/></svg></button>
      </div>
    </article>`).join('') : '<div class="empty-state"><p>Chưa có danh mục cho loại giao dịch này.</p></div>';
}

function syncBudgetField() {
  $('#category-budget').classList.toggle('hidden', $('#category-type').value !== EXPENSE);
}

function resetCategoryForm() {
  state.editingCategoryId = null;
  $('#category-form').reset();
  $('#category-type').value = state.categoryFilter;
  $('#category-icon').value = '✨';
  $('#category-color').value = state.categoryFilter === INCOME ? '#248a70' : '#f9bad1';
  $('#category-budget').value = '';
  syncBudgetField();
  $('#save-category').textContent = 'Thêm';
  $('#cancel-category-edit').classList.add('hidden');
}

function beginCategoryEdit(id) {
  const category = state.categories.find(item => item.id === id);
  if (!category) return;
  state.editingCategoryId = id;
  $('#category-type').value = category.type || EXPENSE;
  $('#category-name').value = category.name;
  $('#category-icon').value = category.icon;
  $('#category-color').value = category.color;
  $('#category-budget').value = category.monthlyBudget ? formatAmountInput(Math.round(Number(category.monthlyBudget))) : '';
  syncBudgetField();
  $('#save-category').textContent = 'Lưu';
  $('#cancel-category-edit').classList.remove('hidden');
  $('#category-name').focus();
}

async function submitCategory(event) {
  event.preventDefault();
  const payload = {
    type: $('#category-type').value,
    name: $('#category-name').value.trim(),
    icon: $('#category-icon').value.trim() || '•',
    color: $('#category-color').value,
    monthlyBudget: $('#category-type').value === EXPENSE ? (parseAmount($('#category-budget').value) || null) : null
  };
  if (!payload.name) return;
  try {
    if (state.editingCategoryId) {
      await api(`/categories/${state.editingCategoryId}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Đã cập nhật danh mục.');
    } else {
      await api('/categories', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Đã thêm danh mục.');
    }
    setCategoryFilter(payload.type);
    resetCategoryForm();
    await loadCategories();
    await loadExpenses();
  } catch (error) {
    showToast(error.message, true);
  }
}

async function deleteCategory(id) {
  const category = state.categories.find(item => item.id === id);
  if (!category || !window.confirm(`Xóa danh mục “${category.name}”? Các giao dịch cũ vẫn được giữ lại.`)) return;
  try {
    await api(`/categories/${id}`, { method: 'DELETE' });
    if (state.editingCategoryId === id) resetCategoryForm();
    showToast('Đã xóa danh mục.');
    await loadCategories();
  } catch (error) {
    showToast(error.message, true);
  }
}

function renderChart(buckets) {
  if (state.cashflowChart) {
    state.cashflowChart.destroy();
    state.cashflowChart = null;
  }
  const wrap = $('.chart-wrap');
  const fallback = $('#chart-fallback');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const chartSummary = buckets.map(bucket => `${bucket.label}: vào ${formatMoney(bucket.income)}, ra ${formatMoney(bucket.expense)}`).join('; ');
  $('#cashflow-chart').setAttribute('aria-label', `Biểu đồ dòng tiền. ${chartSummary}`);

  if (window.Chart) {
    wrap.classList.remove('hidden');
    fallback.classList.add('hidden');
    state.cashflowChart = new window.Chart($('#cashflow-chart'), {
      type: 'bar',
      data: {
        labels: buckets.map(bucket => bucket.label),
        datasets: [
          { label: 'Tiền vào', data: buckets.map(bucket => bucket.income), backgroundColor: '#248A70', borderRadius: 6, maxBarThickness: 34 },
          { label: 'Tiền ra', data: buckets.map(bucket => bucket.expense), backgroundColor: '#C94F7C', borderRadius: 6, maxBarThickness: 34 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: reducedMotion ? false : { duration: 280 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: context => `${context.dataset.label}: ${formatMoney(context.raw)}` } }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#6E7B73', maxRotation: 0 } },
          y: { beginAtZero: true, grid: { color: '#F2E7EB' }, ticks: { color: '#6E7B73', callback: value => shortMoney(value) } }
        }
      }
    });
    return;
  }

  wrap.classList.add('hidden');
  fallback.classList.remove('hidden');
  fallback.innerHTML = buckets.map(bucket => `
    <div class="fallback-row"><strong>${escapeHTML(bucket.label)}</strong><span class="fallback-income">Vào ${shortMoney(bucket.income)}</span><span class="fallback-expense">Ra ${shortMoney(bucket.expense)}</span></div>
  `).join('');
}

function buildCumulativePoints(items) {
  const orderedItems = [...items].sort((first, second) => {
    const dateOrder = first.expenseDate.localeCompare(second.expenseDate);
    if (dateOrder) return dateOrder;
    const createdOrder = String(first.createdAt || '').localeCompare(String(second.createdAt || ''));
    return createdOrder || Number(first.id) - Number(second.id);
  });
  let cumulative = 0;
  const points = [{
    label: 'Bắt đầu',
    dateLabel: 'Bắt đầu kỳ',
    description: 'Mốc bắt đầu',
    delta: 0,
    value: 0,
    type: null
  }];

  orderedItems.forEach(item => {
    const type = itemType(item);
    const delta = (type === INCOME ? 1 : -1) * Number(item.amount);
    cumulative += delta;
    const date = parseISO(item.expenseDate);
    points.push({
      label: `${date.getDate()}/${date.getMonth() + 1}`,
      dateLabel: new Intl.DateTimeFormat('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' }).format(date),
      description: item.description,
      delta,
      value: cumulative,
      type
    });
  });
  return points;
}

function renderCumulativeChart(items) {
  if (state.cumulativeChart) {
    state.cumulativeChart.destroy();
    state.cumulativeChart = null;
  }
  const points = buildCumulativePoints(items);
  const values = points.map(point => point.value);
  const finalValue = values.at(-1) || 0;
  const highValue = Math.max(...values);
  const lowValue = Math.min(...values);
  const largestDrop = points
    .filter(point => point.delta < 0)
    .sort((first, second) => first.delta - second.delta)[0];

  $('#cumulative-final').textContent = formatMoney(finalValue);
  $('#cumulative-final').classList.toggle('negative', finalValue < 0);
  $('#cumulative-high').textContent = formatMoney(highValue);
  $('#cumulative-low').textContent = formatMoney(lowValue);
  $('#cumulative-low').classList.toggle('negative', lowValue < 0);
  $('#largest-drop').textContent = largestDrop ? `−${shortMoney(Math.abs(largestDrop.delta))}` : '—';
  $('#largest-drop').title = largestDrop ? `${largestDrop.description} · ${largestDrop.dateLabel}` : '';

  const accessibleSummary = `Dòng tiền lũy kế bắt đầu từ 0 đồng, kết thúc ${formatMoney(finalValue)}, cao nhất ${formatMoney(highValue)}, thấp nhất ${formatMoney(lowValue)}.`;
  $('#cumulative-chart').setAttribute('aria-label', accessibleSummary);
  const wrap = $('.cumulative-chart-wrap');
  const fallback = $('#cumulative-fallback');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (window.Chart) {
    wrap.classList.remove('hidden');
    fallback.classList.add('hidden');
    state.cumulativeChart = new window.Chart($('#cumulative-chart'), {
      type: 'line',
      data: {
        labels: points.map(point => point.label),
        datasets: [{
          label: 'Dòng tiền lũy kế',
          data: values,
          borderColor: '#248A70',
          borderWidth: 2.5,
          stepped: 'after',
          tension: 0,
          fill: false,
          pointRadius: points.length > 60 ? 1.5 : 3,
          pointHoverRadius: 5,
          pointBorderWidth: 2,
          pointBorderColor: '#FFFFFF',
          pointBackgroundColor: points.map(point => point.delta < 0 ? '#C94F7C' : point.delta > 0 ? '#248A70' : '#7B8790'),
          segment: {
            borderColor: context => points[context.p1DataIndex]?.delta < 0 ? '#C94F7C' : '#248A70'
          }
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        normalized: true,
        animation: reducedMotion ? false : { duration: 300 },
        interaction: { mode: 'nearest', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: contexts => {
                const point = points[contexts[0]?.dataIndex];
                return point ? `${point.dateLabel} · ${point.description}` : '';
              },
              label: context => `Lũy kế: ${formatMoney(context.raw)}`,
              afterLabel: context => {
                const point = points[context.dataIndex];
                if (!point?.delta) return 'Mốc 0 ₫';
                return `${point.type === INCOME ? 'Tiền vào' : 'Tiền ra'}: ${point.delta > 0 ? '+' : '−'}${formatMoney(Math.abs(point.delta))}`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#6E7B73', maxRotation: 0, autoSkip: true, maxTicksLimit: 12 }
          },
          y: {
            grid: {
              color: context => Number(context.tick.value) === 0 ? '#9B657A' : '#F2E7EB',
              lineWidth: context => Number(context.tick.value) === 0 ? 1.5 : 1
            },
            ticks: { color: '#6E7B73', callback: value => shortMoney(value) }
          }
        }
      }
    });
    return;
  }

  wrap.classList.add('hidden');
  fallback.classList.remove('hidden');
  fallback.innerHTML = points.map(point => `
    <div class="cumulative-fallback-row">
      <strong>${escapeHTML(point.label)}</strong>
      <span>${escapeHTML(point.description)}</span>
      <b class="${point.delta < 0 ? 'fallback-expense' : 'fallback-income'}">${formatMoney(point.value)}</b>
    </div>
  `).join('');
}

const DAY_MS = 86400000;
const PERIOD_NAMES = { week: 'tuần trước', month: 'tháng trước', year: 'năm trước', custom: 'kỳ trước' };

function daysBetween(start, end) { return Math.round((stripTime(end) - stripTime(start)) / DAY_MS) + 1; }
function within(item, start, end) { return item.expenseDate >= toISO(start) && item.expenseDate <= toISO(end); }
function shortDate(date) { return `${date.getDate()}/${date.getMonth() + 1}`; }
function fullDate(date) { return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`; }
function categoryOf(item) { return item.category || { id: 0, name: 'Khác', icon: '•', color: '#C94F7C' }; }
function categoryById(id) { return state.categories.find(category => category.id === Number(id)); }

function summaryRange() {
  if (state.summaryMode === 'week') {
    const start = startOfWeek(state.summaryAnchor);
    return [start, addDays(start, 6)];
  }
  if (state.summaryMode === 'year') {
    return [new Date(state.summaryAnchor.getFullYear(), 0, 1), new Date(state.summaryAnchor.getFullYear(), 11, 31)];
  }
  if (state.summaryMode === 'custom') return [state.customStart, state.customEnd];
  return [startOfMonth(state.summaryAnchor), endOfMonth(state.summaryAnchor)];
}

function previousRange(start, end) {
  if (state.summaryMode === 'week') return [addDays(start, -7), addDays(start, -1)];
  if (state.summaryMode === 'year') return [new Date(start.getFullYear() - 1, 0, 1), new Date(start.getFullYear() - 1, 11, 31)];
  if (state.summaryMode === 'month') {
    const previous = addMonths(start, -1);
    return [previous, endOfMonth(previous)];
  }
  const length = daysBetween(start, end);
  return [addDays(start, -length), addDays(start, -1)];
}

function summaryPeriodLabel(start, end) {
  if (state.summaryMode === 'week' || state.summaryMode === 'custom') return `${fullDate(start)} – ${fullDate(end)}`;
  if (state.summaryMode === 'year') return `Năm ${start.getFullYear()}`;
  return new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric' }).format(start);
}

// Budgets are stored per month; other periods get the share for their number of days.
function periodBudget(monthly, start, end) {
  if (!monthly) return 0;
  if (state.summaryMode === 'month') return Number(monthly);
  return Number(monthly) * daysBetween(start, end) * 12 / 365;
}

function chartUnit(start, end) {
  if (state.summaryMode === 'week') return 'day';
  if (state.summaryMode === 'month') return 'week';
  if (state.summaryMode === 'year') return 'month';
  const days = daysBetween(start, end);
  return days <= 14 ? 'day' : days <= 92 ? 'week' : 'month';
}

function buildChartSeries(items, start, end) {
  const unit = chartUnit(start, end);
  let buckets;
  let keyOf;
  if (unit === 'day') {
    buckets = Array.from({ length: daysBetween(start, end) }, (_, index) => {
      const date = addDays(start, index);
      const label = state.summaryMode === 'week' ? new Intl.DateTimeFormat('vi-VN', { weekday: 'short' }).format(date) : shortDate(date);
      return { key: toISO(date), label, income: 0, expense: 0 };
    });
    keyOf = item => item.expenseDate;
  } else if (unit === 'week') {
    const days = daysBetween(start, end);
    buckets = Array.from({ length: Math.ceil(days / 7) }, (_, index) => {
      const from = addDays(start, index * 7);
      const to = addDays(start, Math.min(index * 7 + 6, days - 1));
      const label = state.summaryMode === 'month' ? `${from.getDate()}–${to.getDate()}` : `${shortDate(from)}–${shortDate(to)}`;
      return { key: index, label, income: 0, expense: 0 };
    });
    keyOf = item => Math.floor((daysBetween(start, parseISO(item.expenseDate)) - 1) / 7);
  } else {
    buckets = [];
    const spansYears = start.getFullYear() !== end.getFullYear();
    for (let month = startOfMonth(start); month <= end; month = addMonths(month, 1)) {
      const label = `T${month.getMonth() + 1}${spansYears ? `/${String(month.getFullYear()).slice(2)}` : ''}`;
      buckets.push({ key: `${month.getFullYear()}-${month.getMonth()}`, label, income: 0, expense: 0 });
    }
    keyOf = item => {
      const date = parseISO(item.expenseDate);
      return `${date.getFullYear()}-${date.getMonth()}`;
    };
  }
  items.forEach(item => {
    const bucket = buckets.find(entry => entry.key === keyOf(item));
    if (bucket) bucket[itemType(item) === INCOME ? 'income' : 'expense'] += Number(item.amount);
  });
  return buckets;
}

function setDelta(selector, current, previous, upIsGood, asMoney = false) {
  const element = $(selector);
  const label = PERIOD_NAMES[state.summaryMode];
  element.className = 'delta';
  if (!current && !previous) {
    element.textContent = '';
    return;
  }
  const diff = current - previous;
  if (diff === 0) {
    element.textContent = `= bằng ${label}`;
    return;
  }
  const arrow = diff > 0 ? '▲' : '▼';
  const amount = asMoney || !previous
    ? `${diff > 0 ? '+' : '−'}${shortMoney(Math.abs(diff))}`
    : `${Math.round(Math.abs(diff) / Math.abs(previous) * 100)}%`;
  element.textContent = `${arrow} ${amount} so với ${label}`;
  element.classList.add((diff > 0) === upIsGood ? 'good' : 'bad');
}

function setInsight(name, value, note = '', tone = '') {
  $(`#insight-${name}`).textContent = value;
  $(`#insight-${name}`).className = tone;
  $(`#insight-${name}-note`).textContent = note;
}

function elapsedDays(start, end) {
  const today = stripTime(new Date());
  if (today < start) return 0;
  if (today > end) return daysBetween(start, end);
  return daysBetween(start, today);
}

function renderInsights(items, previous, start, end) {
  const totals = totalsOf(items);
  const expenseItems = items.filter(item => itemType(item) === EXPENSE);
  const totalDays = daysBetween(start, end);
  const elapsed = elapsedDays(start, end);

  if (totals.income > 0) {
    const rate = Math.round(totals.balance / totals.income * 100);
    if (rate < -100) {
      const times = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(totals.expense / totals.income);
      setInsight('savings', `Chi gấp ${times} lần thu`, `Thiếu ${shortMoney(Math.abs(totals.balance))} so với tiền vào`, 'bad');
    } else {
      setInsight('savings', `${rate}%`, rate >= 0 ? 'Phần thu nhập còn giữ lại' : 'Chi đang vượt thu', rate >= 20 ? 'good' : rate < 0 ? 'bad' : '');
    }
  } else {
    setInsight('savings', '—', 'Chưa có tiền vào trong kỳ');
  }

  if (elapsed) setInsight('daily', formatMoney(Math.round(totals.expense / elapsed)), `Tính trên ${elapsed} ngày đã qua`);
  else setInsight('daily', '—', 'Kỳ này chưa bắt đầu');

  const budgetTotal = state.categories
    .filter(category => (category.type || EXPENSE) === EXPENSE && category.monthlyBudget)
    .reduce((sum, category) => sum + periodBudget(category.monthlyBudget, start, end), 0);
  $('#insight-forecast-label').textContent = elapsed === totalDays ? 'Tổng chi cả kỳ' : 'Dự kiến chi cả kỳ';
  if (elapsed && elapsed < totalDays) {
    const forecast = Math.round(totals.expense / elapsed * totalDays);
    const over = budgetTotal && forecast > budgetTotal;
    const note = budgetTotal
      ? `${over ? 'Vượt' : 'Trong'} tổng hạn mức ${shortMoney(budgetTotal)}`
      : `Theo tốc độ ${elapsed}/${totalDays} ngày`;
    setInsight('forecast', `~${formatMoney(forecast)}`, note, over ? 'bad' : '');
  } else if (elapsed === totalDays) {
    const over = budgetTotal && totals.expense > budgetTotal;
    setInsight('forecast', formatMoney(totals.expense), budgetTotal ? `${over ? 'Đã vượt' : 'Trong'} hạn mức ${shortMoney(budgetTotal)}` : 'Kỳ đã kết thúc', over ? 'bad' : '');
  } else {
    setInsight('forecast', '—', 'Kỳ này chưa bắt đầu');
  }

  const byDay = new Map();
  expenseItems.forEach(item => byDay.set(item.expenseDate, (byDay.get(item.expenseDate) || 0) + Number(item.amount)));
  const topDay = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topDay) {
    const date = parseISO(topDay[0]);
    setInsight('top-day', formatMoney(topDay[1]), `${new Intl.DateTimeFormat('vi-VN', { weekday: 'long' }).format(date)}, ${fullDate(date)}`);
  } else {
    setInsight('top-day', '—', 'Chưa có khoản chi');
  }

  const topItem = [...expenseItems].sort((a, b) => Number(b.amount) - Number(a.amount))[0];
  if (topItem) setInsight('top-item', formatMoney(topItem.amount), `${topItem.description} · ${shortDate(parseISO(topItem.expenseDate))}`);
  else setInsight('top-item', '—', 'Chưa có khoản chi');

  // Average spend per weekday, counting every elapsed day so quiet days lower the average.
  if (elapsed >= 7) {
    const sums = Array(7).fill(0);
    const counts = Array(7).fill(0);
    for (let index = 0; index < elapsed; index += 1) counts[(addDays(start, index).getDay() + 6) % 7] += 1;
    expenseItems.forEach(item => { sums[(parseISO(item.expenseDate).getDay() + 6) % 7] += Number(item.amount); });
    const averages = sums.map((sum, index) => counts[index] ? sum / counts[index] : 0);
    const best = averages.indexOf(Math.max(...averages));
    const names = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
    if (averages[best] > 0) setInsight('weekday', names[best], `Trung bình ${shortMoney(Math.round(averages[best]))}/ngày`);
    else setInsight('weekday', '—', 'Chưa có khoản chi');
  } else {
    setInsight('weekday', '—', 'Cần ít nhất 7 ngày dữ liệu');
  }
}

function groupByCategory(items, type) {
  const groups = new Map();
  items.filter(item => itemType(item) === type).forEach(item => {
    const category = categoryOf(item);
    const group = groups.get(category.id) || { category, amount: 0, items: [] };
    group.amount += Number(item.amount);
    group.items.push(item);
    groups.set(category.id, group);
  });
  return groups;
}

function renderCategorySection(items, previous, start, end) {
  const type = state.summaryCategoryType;
  const label = PERIOD_NAMES[state.summaryMode];
  document.querySelectorAll('[data-summary-type]').forEach(button => {
    const active = button.dataset.summaryType === type;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $('#category-summary-title').textContent = type === INCOME ? 'Tiền vào theo danh mục' : 'Tiền ra theo danh mục';

  const groups = groupByCategory(items, type);
  const previousGroups = groupByCategory(previous, type);
  if (type === EXPENSE) {
    // Show budgeted categories even before anything is spent, so the limit is visible.
    state.categories
      .filter(category => (category.type || EXPENSE) === EXPENSE && category.monthlyBudget && !groups.has(category.id))
      .forEach(category => groups.set(category.id, { category, amount: 0, items: [] }));
  }
  const rows = [...groups.values()].sort((a, b) => b.amount - a.amount);
  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  const changes = rows
    .map(row => ({ row, diff: row.amount - (previousGroups.get(row.category.id)?.amount || 0) }))
    .filter(change => change.diff > 0)
    .sort((a, b) => b.diff - a.diff);
  $('#category-change-note').textContent = changes[0]
    ? `Tăng mạnh nhất: ${changes[0].row.category.icon} ${changes[0].row.category.name} +${shortMoney(changes[0].diff)} so với ${label}`
    : 'Bấm vào một danh mục để xem các giao dịch';

  if (!rows.length) {
    $('#category-bars').innerHTML = `<div class="empty-state"><p>Chưa có ${type === INCOME ? 'tiền vào' : 'tiền ra'} trong kỳ này.</p></div>`;
    return;
  }
  $('#category-bars').innerHTML = rows.map(({ category, amount, items: categoryItems }) => {
    const share = total ? (amount / total) * 100 : 0;
    const previousAmount = previousGroups.get(category.id)?.amount || 0;
    let change = '';
    if (previousAmount) {
      const percent = Math.round((amount - previousAmount) / previousAmount * 100);
      change = percent === 0 ? ` · bằng ${label}` : ` · <b class="${(percent > 0) === (type === INCOME) ? 'good' : 'bad'}">${percent > 0 ? '▲' : '▼'} ${Math.abs(percent)}%</b> so với ${label}`;
    } else if (amount) {
      change = ` · mới so với ${label}`;
    }
    const monthly = type === EXPENSE ? categoryById(category.id)?.monthlyBudget : null;
    let budget = '';
    if (monthly) {
      const limit = periodBudget(monthly, start, end);
      const used = limit ? amount / limit * 100 : 0;
      const tone = used > 100 ? 'over' : used >= 80 ? 'warn' : '';
      budget = `<div class="budget-line ${tone}">
        <div class="budget-track"><div class="budget-fill" style="width:${Math.min(used, 100)}%"></div></div>
        <span>${Math.round(used)}% hạn mức ${shortMoney(Math.round(limit))}${used > 100 ? ` · vượt ${shortMoney(Math.round(amount - limit))}` : ` · còn ${shortMoney(Math.round(limit - amount))}`}</span>
      </div>`;
    }
    const expanded = state.expandedCategoryId === category.id;
    const list = expanded ? `<ul class="category-items">${[...categoryItems]
      .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || Number(b.amount) - Number(a.amount))
      .map(item => `<li><span>${shortDate(parseISO(item.expenseDate))}</span><span>${escapeHTML(item.description)}</span><b>${formatMoney(item.amount)}</b></li>`)
      .join('') || '<li class="empty"><span></span><span>Chưa có giao dịch</span></li>'}</ul>` : '';
    return `<div class="category-block${expanded ? ' expanded' : ''}">
      <button class="category-row" type="button" data-category-id="${category.id}" aria-expanded="${expanded}">
        <span title="${escapeHTML(category.name)}">${escapeHTML(category.icon)} ${escapeHTML(category.name)}</span>
        <div class="bar-track" role="img" aria-label="${escapeHTML(category.name)}: ${formatMoney(amount)}, ${Math.round(share)} phần trăm"><div class="bar-fill" style="width:${share}%;background:${escapeHTML(category.color)}"></div></div>
        <strong>${shortMoney(amount)}</strong>
      </button>
      <div class="category-meta">${Math.round(share)}% tổng${change}</div>
      ${budget}${list}
    </div>`;
  }).join('');
}

function renderHeatmap(items, start, end) {
  const totals = new Map();
  items.filter(item => itemType(item) === EXPENSE)
    .forEach(item => totals.set(item.expenseDate, (totals.get(item.expenseDate) || 0) + Number(item.amount)));
  const max = Math.max(0, ...totals.values());
  const today = stripTime(new Date());
  const offset = (start.getDay() + 6) % 7;
  const days = daysBetween(start, end);
  const columns = Math.ceil((offset + days) / 7);
  const cells = Array.from({ length: offset }, () => '<i class="blank"></i>');
  for (let index = 0; index < days; index += 1) {
    const date = addDays(start, index);
    const amount = totals.get(toISO(date)) || 0;
    // Square-root scale keeps one very large day from washing out the rest.
    const level = amount ? Math.max(1, Math.ceil(Math.sqrt(amount / max) * 4)) : 0;
    const future = date > today ? ' future' : '';
    cells.push(`<i class="l${level}${future}" title="${fullDate(date)}: ${amount ? formatMoney(amount) : 'không chi'}"></i>`);
  }
  const heatmap = $('#heatmap');
  heatmap.style.setProperty('--cell', columns <= 6 ? '30px' : columns <= 16 ? '20px' : '11px');
  heatmap.innerHTML = `<div class="heatmap-days" aria-hidden="true"><span>T2</span><span></span><span>T4</span><span></span><span>T6</span><span></span><span>CN</span></div>
    <div class="heatmap-grid" role="img" aria-label="Bản đồ chi tiêu ${days} ngày, ngày cao nhất ${formatMoney(max)}">${cells.join('')}</div>`;
}

function renderTrendOptions() {
  const select = $('#trend-category');
  const group = (type, title) => {
    const options = categoriesFor(type).map(category => `<option value="${category.id}">${escapeHTML(category.icon)} ${escapeHTML(category.name)}</option>`).join('');
    return options ? `<optgroup label="${title}">${options}</optgroup>` : '';
  };
  select.innerHTML = `<option value="EXPENSE">Tổng tiền ra</option><option value="INCOME">Tổng tiền vào</option>${group(EXPENSE, 'Danh mục tiền ra')}${group(INCOME, 'Danh mục tiền vào')}`;
  if (![...select.options].some(option => option.value === state.trendSelection)) state.trendSelection = EXPENSE;
  select.value = state.trendSelection;
}

function renderTrend() {
  const data = state.summaryData;
  if (!data) return;
  renderTrendOptions();
  if (state.trendChart) {
    state.trendChart.destroy();
    state.trendChart = null;
  }
  const selection = state.trendSelection;
  const category = selection === EXPENSE || selection === INCOME ? null : categoryById(selection);
  const matches = item => category ? categoryOf(item).id === category.id : itemType(item) === selection;
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = addMonths(data.trendStart, index);
    return { month, label: `T${month.getMonth() + 1}/${String(month.getFullYear()).slice(2)}`, amount: 0 };
  });
  data.all.filter(item => within(item, data.trendStart, data.trendEnd) && matches(item)).forEach(item => {
    const date = parseISO(item.expenseDate);
    const bucket = months.find(entry => entry.month.getFullYear() === date.getFullYear() && entry.month.getMonth() === date.getMonth());
    if (bucket) bucket.amount += Number(item.amount);
  });
  const active = months.filter(entry => entry.amount > 0);
  const average = active.length ? months.reduce((sum, entry) => sum + entry.amount, 0) / active.length : 0;
  const peak = [...months].sort((a, b) => b.amount - a.amount)[0];
  const isIncome = category ? category.type === INCOME : selection === INCOME;
  $('#trend-note').textContent = active.length
    ? `Trung bình ${shortMoney(Math.round(average))}/tháng có phát sinh · cao nhất ${peak.label} (${shortMoney(peak.amount)})`
    : 'Chưa có dữ liệu trong 12 tháng này';
  const color = category?.color || (isIncome ? '#248A70' : '#C94F7C');
  const budget = category?.monthlyBudget ? Number(category.monthlyBudget) : 0;
  $('#trend-chart').setAttribute('aria-label', `Xu hướng 12 tháng. ${months.map(entry => `${entry.label}: ${formatMoney(entry.amount)}`).join('; ')}`);

  const wrap = $('#trend-wrap');
  const fallback = $('#trend-fallback');
  if (!window.Chart) {
    wrap.classList.add('hidden');
    fallback.classList.remove('hidden');
    fallback.innerHTML = months.map(entry => `<div class="fallback-row"><strong>${entry.label}</strong><span class="${isIncome ? 'fallback-income' : 'fallback-expense'}">${shortMoney(entry.amount)}</span><span></span></div>`).join('');
    return;
  }
  wrap.classList.remove('hidden');
  fallback.classList.add('hidden');
  const datasets = [{ type: 'bar', label: category ? category.name : (isIncome ? 'Tiền vào' : 'Tiền ra'), data: months.map(entry => entry.amount), backgroundColor: color, borderRadius: 6, maxBarThickness: 30 }];
  if (budget) datasets.push({ type: 'line', label: 'Hạn mức', data: months.map(() => budget), borderColor: '#8F294F', borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0 });
  state.trendChart = new window.Chart($('#trend-chart'), {
    data: { labels: months.map(entry => entry.label), datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 280 },
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => `${context.dataset.label}: ${formatMoney(context.raw)}` } } },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#6E7B73', maxRotation: 0, autoSkip: true } },
        y: { beginAtZero: true, grid: { color: '#F2E7EB' }, ticks: { color: '#6E7B73', callback: value => shortMoney(value) } }
      }
    }
  });
}

function renderSummary() {
  const { current: items, previous, start, end } = state.summaryData;
  const incomeItems = items.filter(item => itemType(item) === INCOME);
  const expenseItems = items.filter(item => itemType(item) === EXPENSE);
  const totals = totalsOf(items);
  const previousTotals = totalsOf(previous);
  $('#summary-period').textContent = summaryPeriodLabel(start, end);
  $('#summary-income').textContent = formatMoney(totals.income);
  $('#summary-expense').textContent = formatMoney(totals.expense);
  $('#summary-balance').textContent = formatMoney(totals.balance);
  $('#summary-balance').classList.toggle('negative', totals.balance < 0);
  $('#income-count').textContent = `${incomeItems.length} giao dịch`;
  $('#expense-count').textContent = `${expenseItems.length} giao dịch`;
  $('#balance-note').textContent = totals.balance >= 0 ? 'Thu đang cao hơn chi' : 'Chi đang cao hơn thu';
  setDelta('#income-delta', totals.income, previousTotals.income, true);
  setDelta('#expense-delta', totals.expense, previousTotals.expense, false);
  setDelta('#balance-delta', totals.balance, previousTotals.balance, true, true);

  document.querySelectorAll('[data-summary-mode]').forEach(button => {
    const active = button.dataset.summaryMode === state.summaryMode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $('#custom-range').classList.toggle('hidden', state.summaryMode !== 'custom');

  renderInsights(items, previous, start, end);
  renderChart(buildChartSeries(items, start, end));
  renderCumulativeChart(items);
  const unit = chartUnit(start, end);
  $('#chart-description').textContent = unit === 'day' ? 'Theo từng ngày' : unit === 'week' ? 'Theo từng nhóm 7 ngày' : 'Theo từng tháng';
  renderCategorySection(items, previous, start, end);
  renderHeatmap(items, start, end);
  renderTrend();
}

async function loadSummary(openDialog = false) {
  const dialog = $('#summary-dialog');
  if (openDialog && !dialog.open) dialog.showModal();
  const [start, end] = summaryRange();
  const [previousStart, previousEnd] = previousRange(start, end);
  const trendStart = addMonths(startOfMonth(end), -11);
  const trendEnd = endOfMonth(end);
  const fetchStart = previousStart < trendStart ? previousStart : trendStart;
  const fetchEnd = end > trendEnd ? end : trendEnd;
  const request = ++state.summaryRequest;
  $('#summary-loading').classList.remove('hidden');
  $('#summary-content').classList.add('summary-dimmed');
  try {
    const all = await api(`/expenses?startDate=${toISO(fetchStart)}&endDate=${toISO(fetchEnd)}`) || [];
    if (request !== state.summaryRequest) return;
    state.summaryData = {
      all, start, end, trendStart, trendEnd,
      current: all.filter(item => within(item, start, end)),
      previous: all.filter(item => within(item, previousStart, previousEnd))
    };
    renderSummary();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    if (request === state.summaryRequest) {
      $('#summary-loading').classList.add('hidden');
      $('#summary-content').classList.remove('summary-dimmed');
    }
  }
}

function openSummary() {
  state.summaryAnchor = stripTime(state.selectedDate);
  loadSummary(true);
}

function shiftSummaryPeriod(offset) {
  if (state.summaryMode === 'week') state.summaryAnchor = addDays(state.summaryAnchor, offset * 7);
  else if (state.summaryMode === 'year') state.summaryAnchor = new Date(state.summaryAnchor.getFullYear() + offset, 0, 1);
  else if (state.summaryMode === 'custom') {
    const length = daysBetween(state.customStart, state.customEnd);
    state.customStart = addDays(state.customStart, offset * length);
    state.customEnd = addDays(state.customEnd, offset * length);
    $('#custom-start').value = toISO(state.customStart);
    $('#custom-end').value = toISO(state.customEnd);
  } else state.summaryAnchor = addMonths(state.summaryAnchor, offset);
  loadSummary(false);
}

function setSummaryMode(mode) {
  if (mode === 'custom' && !state.customStart) {
    const [start, end] = summaryRange();
    state.customStart = start;
    state.customEnd = end;
    $('#custom-start').value = toISO(start);
    $('#custom-end').value = toISO(end);
  }
  state.summaryMode = mode;
  state.expandedCategoryId = null;
  loadSummary(false);
}

function applyCustomRange(event) {
  event.preventDefault();
  const start = parseISO($('#custom-start').value);
  const end = parseISO($('#custom-end').value);
  if (!(start <= end)) {
    showToast('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.', true);
    return;
  }
  if (daysBetween(start, end) > 366 * 3) {
    showToast('Chọn tối đa 3 năm mỗi lần.', true);
    return;
  }
  state.customStart = start;
  state.customEnd = end;
  loadSummary(false);
}

// --- Export: a real .xlsx built in the browser (stored zip, no library) ---
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(files) {
  const encoder = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  files.forEach(({ name, content }) => {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    [[0, 0x04034B50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, 0, 2], [12, 0x21, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, nameBytes.length, 2], [28, 0, 2]]
      .forEach(([at, value, size]) => size === 4 ? local.setUint32(at, value, true) : local.setUint16(at, value, true));
    const entry = new DataView(new ArrayBuffer(46));
    [[0, 0x02014B50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, 0, 2], [14, 0x21, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, nameBytes.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]]
      .forEach(([at, value, size]) => size === 4 ? entry.setUint32(at, value, true) : entry.setUint16(at, value, true));
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  });
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054B50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, centralSize, 4], [16, offset, 4], [20, 0, 2]]
    .forEach(([at, value, size]) => size === 4 ? end.setUint32(at, value, true) : end.setUint16(at, value, true));
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function xmlEscape(value) {
  return String(value).replace(/[<>&"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[char]));
}
function sheetXML(rows, widths) {
  const columnName = index => String.fromCharCode(65 + index);
  const body = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => {
    const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
    const bold = rowIndex === 0 ? ' s="1"' : '';
    return typeof value === 'number'
      ? `<c r="${ref}" s="${rowIndex === 0 ? 1 : 2}"><v>${value}</v></c>`
      : `<c r="${ref}" t="inlineStr"${bold}><is><t xml:space="preserve">${xmlEscape(value ?? '')}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}
function buildWorkbook(sheets) {
  const ns = 'http://schemas.openxmlformats.org/';
  return zipStore([
    { name: '[Content_Types].xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${ns}officeDocument/2006/relationships"><sheets>${sheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${ns}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${ns}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${ns}spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, content: sheetXML(sheet.rows, sheet.widths) }))
  ]);
}

function exportWorkbook() {
  const data = state.summaryData;
  if (!data) return;
  const { current: items, start, end } = data;
  const totals = totalsOf(items);
  const ordered = [...items].sort((a, b) => a.expenseDate.localeCompare(b.expenseDate));
  const transactions = [['Ngày', 'Loại', 'Danh mục', 'Nội dung', 'Số tiền (₫)'],
    ...ordered.map(item => [fullDate(parseISO(item.expenseDate)), itemType(item) === INCOME ? 'Tiền vào' : 'Tiền ra', categoryOf(item).name, item.description, Number(item.amount)])];
  const byCategory = type => [...groupByCategory(items, type).values()].sort((a, b) => b.amount - a.amount)
    .map(({ category, amount, items: list }) => [category.name, type === INCOME ? 'Tiền vào' : 'Tiền ra', list.length, amount]);
  const overview = [['Chỉ số', 'Giá trị'],
    ['Kỳ', summaryPeriodLabel(start, end)],
    ['Tiền vào', totals.income],
    ['Tiền ra', totals.expense],
    ['Chênh lệch', totals.balance],
    ['Số giao dịch', items.length]];
  const blob = buildWorkbook([
    { name: 'Tổng quan', rows: overview, widths: [18, 28] },
    { name: 'Theo danh mục', rows: [['Danh mục', 'Loại', 'Số giao dịch', 'Tổng (₫)'], ...byCategory(EXPENSE), ...byCategory(INCOME)], widths: [22, 12, 14, 16] },
    { name: 'Giao dịch', rows: transactions, widths: [12, 10, 18, 40, 16] }
  ]);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `vi-lich_${toISO(start)}_${toISO(end)}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function navigateMonth(offset) {
  state.currentMonth = addMonths(state.currentMonth, offset);
  state.selectedDate = startOfMonth(state.currentMonth);
  resetForm();
  loadExpenses();
}

function showToast(message, isError = false) {
  const toast = $('#toast');
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('show');
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

calendarGrid.addEventListener('click', event => {
  const day = event.target.closest('.calendar-day');
  if (day) selectDate(parseISO(day.dataset.date));
});
$('#expense-list').addEventListener('click', event => {
  const edit = event.target.closest('.edit-expense');
  const remove = event.target.closest('.delete-expense');
  if (edit) beginEdit(Number(edit.dataset.id));
  if (remove) deleteExpense(Number(remove.dataset.id));
});
form.addEventListener('submit', submitExpense);
form.querySelectorAll('input[name="transactionType"]').forEach(radio => {
  radio.addEventListener('change', () => {
    form.dataset.type = currentTransactionType();
    renderCategoryOptions();
  });
});
$('#amount').addEventListener('input', event => { event.target.value = formatAmountInput(event.target.value); });
$('#cancel-edit').addEventListener('click', resetForm);
$('.previous-month').addEventListener('click', () => navigateMonth(-1));
$('.next-month').addEventListener('click', () => navigateMonth(1));
$('.today-button').addEventListener('click', () => {
  state.currentMonth = startOfMonth(new Date());
  state.selectedDate = stripTime(new Date());
  resetForm();
  loadExpenses();
});
$('.summary-button').addEventListener('click', openSummary);
document.querySelectorAll('[data-summary-mode]').forEach(button => {
  button.addEventListener('click', () => setSummaryMode(button.dataset.summaryMode));
});
$('#custom-range').addEventListener('submit', applyCustomRange);
document.querySelectorAll('[data-summary-type]').forEach(button => {
  button.addEventListener('click', () => {
    state.summaryCategoryType = button.dataset.summaryType;
    state.expandedCategoryId = null;
    if (state.summaryData) renderCategorySection(state.summaryData.current, state.summaryData.previous, state.summaryData.start, state.summaryData.end);
  });
});
$('#category-bars').addEventListener('click', event => {
  const row = event.target.closest('.category-row');
  if (!row || !state.summaryData) return;
  const id = Number(row.dataset.categoryId);
  state.expandedCategoryId = state.expandedCategoryId === id ? null : id;
  renderCategorySection(state.summaryData.current, state.summaryData.previous, state.summaryData.start, state.summaryData.end);
});
$('#trend-category').addEventListener('change', event => {
  state.trendSelection = event.target.value;
  renderTrend();
});
$('#export-csv').addEventListener('click', exportWorkbook);
$('#print-report').addEventListener('click', () => window.print());
$('#previous-period').addEventListener('click', () => shiftSummaryPeriod(-1));
$('#next-period').addEventListener('click', () => shiftSummaryPeriod(1));
$('.dialog-close').addEventListener('click', () => $('#summary-dialog').close());
$('#manage-categories').addEventListener('click', () => {
  setCategoryFilter(currentTransactionType());
  resetCategoryForm();
  $('#category-dialog').showModal();
});
$('.category-dialog-close').addEventListener('click', () => $('#category-dialog').close());
$('#category-form').addEventListener('submit', submitCategory);
$('#category-type').addEventListener('change', syncBudgetField);
$('#category-budget').addEventListener('input', event => { event.target.value = formatAmountInput(event.target.value); });
$('#cancel-category-edit').addEventListener('click', resetCategoryForm);
document.querySelectorAll('[data-category-filter]').forEach(button => {
  button.addEventListener('click', () => {
    setCategoryFilter(button.dataset.categoryFilter);
    resetCategoryForm();
  });
});
$('#category-list').addEventListener('click', event => {
  const edit = event.target.closest('.edit-category');
  const remove = event.target.closest('.delete-category');
  if (edit) beginCategoryEdit(Number(edit.dataset.id));
  if (remove) deleteCategory(Number(remove.dataset.id));
});
$('.close-panel').addEventListener('click', closePanel);
backdrop.addEventListener('click', closePanel);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && dayPanel.classList.contains('open')) closePanel();
});

setTransactionType(EXPENSE);
renderAll();
if (publicApiUrl) {
  const dialog = $('#access-dialog');
  const accessForm = $('#access-form');
  const input = $('#access-key');
  const errorMessage = $('#access-error');
  const submit = accessForm.querySelector('button');
  dialog.addEventListener('cancel', event => event.preventDefault());
  accessForm.addEventListener('submit', async event => {
    event.preventDefault();
    errorMessage.textContent = '';
    accessKey = input.value.trim();
    submit.disabled = true;
    try {
      await api('/categories');
      storeKey($('#remember-key').checked ? accessKey : '');
      accessForm.reset();
      dialog.close();
      await loadCategories();
      await loadExpenses();
    } catch (error) {
      accessKey = '';
      errorMessage.textContent = error instanceof TypeError ? 'Không kết nối được tới laptop. Hãy thử lại.' : error.message;
      input.focus();
    } finally {
      submit.disabled = false;
    }
  });
  const lockButton = $('#lock-app');
  lockButton.classList.remove('hidden');
  lockButton.addEventListener('click', lockApp);
  accessKey = readStoredKey();
  if (accessKey) loadCategories().then(loadExpenses);
  else dialog.showModal();
} else {
  loadCategories().then(loadExpenses);
}

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
