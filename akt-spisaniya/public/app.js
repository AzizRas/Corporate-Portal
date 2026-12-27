const EXAMPLE_TEXT = `1) 🚀 Yangi Ariza №22060
📂 Tur: G1
👤 Mijoz: Fazilat
📞 Telefon: 932814409
📦 Tovar: Пылесос  ZIFFLER FVC-R23PG
🛠 Xizmat: Диагностика | Вызов
👨🔧 Usta: Muzaffar Xorazm
🏢 Address: Xorazm viloyati Yangi ariq tumani Gulobod qishlogi
📝 Defect: Пылелос Kuchsiz tortyapti кизип ишляпти фильтр тоза
Причина
срочно?
Бренд менеджер в курсе?
✅ Принят мастером: USTA MUZAFFAR
🕒 Vaqt: 08:10`;

const STATUS_MAP = {
  new: 'Новая',
  review: 'На проверке',
  approved: 'Одобрено',
  written_off: 'Списано',
  rejected: 'Отклонено',
};

const ROLE_MAP = {
  employee: 'Сотрудник',
  brand_manager: 'Бренд-менеджер',
  manager: 'Руководитель',
  admin: 'Админ',
};

let currentUser = null;
let meta = {
  statuses: STATUS_MAP,
  roles: ROLE_MAP,
  reasonCategories: [
    'Заводской брак',
    'Невозможность ремонта',
    'Отсутствие запчастей',
    'Экономическая нецелесообразность',
    'Механическое повреждение',
    'Повторный дефект',
    'Другое',
  ],
  masters: [],
  typeCodes: [],
  approvers: [],
};

let parsedItems = [];
let pendingFilesMap = new Map();

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    showLoginScreen();
    throw new Error('Сессия истекла, войдите снова');
  }
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

// --- Theme ---
function initTheme() {
  const savedTheme = localStorage.getItem('akt_theme') || 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);
  $('#theme-toggle').textContent = savedTheme === 'dark' ? '☀️' : '🌙';

  $('#theme-toggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('akt_theme', next);
    $('#theme-toggle').textContent = next === 'dark' ? '☀️' : '🌙';
  });
}

// --- Auth ---
function showLoginScreen() {
  $('#app').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  $('#login-error').classList.add('hidden');
}

async function showApp(user) {
  currentUser = user;
  $('#login-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#current-user-name').textContent = user.full_name;
  $('#current-user-role').textContent = ROLE_MAP[user.role] || user.role;
  $('#nav-users-tab').classList.toggle('hidden', user.role !== 'admin');

  await loadMeta();
  await loadRegistry();
  await refreshNotifications();
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').classList.add('hidden');
  try {
    const { user } = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $('#login-username').value.trim(),
        password: $('#login-password').value,
      }),
    });
    $('#login-password').value = '';
    await showApp(user);
  } catch (err) {
    $('#login-error').textContent = err.message;
    $('#login-error').classList.remove('hidden');
  }
});

$('#logout-btn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  currentUser = null;
  showLoginScreen();
});

// --- Tabs ---
function switchTab(tabName) {
  $$('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  if (tabName === 'registry') loadRegistry();
  if (tabName === 'analytics') loadAnalytics();
  if (tabName === 'users') loadUsers();
}

$$('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// --- Meta & Notifications ---
async function loadMeta() {
  meta = await api('/api/meta');

  const reasonSel = $('#f-reason');
  const curReason = reasonSel.value;
  reasonSel.innerHTML = `<option value="all">Все причины</option>` +
    meta.reasonCategories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  reasonSel.value = curReason || 'all';

  const approverSel = $('#f-approver');
  const curApprover = approverSel.value;
  approverSel.innerHTML = `<option value="all">Все согласующие</option>` +
    meta.approvers.map((a) => `<option value="${a.id}">${esc(a.full_name)}</option>`).join('');
  approverSel.value = curApprover || 'all';

  const masterSel = $('#f-master');
  const curMaster = masterSel.value;
  masterSel.innerHTML = `<option value="all">Все мастера</option>` +
    meta.masters.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  masterSel.value = curMaster || 'all';

  const typeSel = $('#f-type');
  const curType = typeSel.value;
  typeSel.innerHTML = `<option value="all">Все типы (Tur)</option>` +
    meta.typeCodes.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
  typeSel.value = curType || 'all';
}

async function refreshNotifications() {
  try {
    const data = await api('/api/analytics');
    const count = Number(data.totals?.awaiting_brand_manager || 0);
    const badge = $('#notif-count');
    badge.textContent = count;
    badge.classList.toggle('hidden', count === 0);

    const list = $('#notif-list');
    if (!data.pendingNotifications.length) {
      list.innerHTML = `<div class="muted">Все активные акты уже просмотрены бренд-менеджером.</div>`;
    } else {
      list.innerHTML = data.pendingNotifications
        .map(
          (n) => `
          <div class="notif-item" data-open-id="${n.id}">
            <div style="display:flex;justify-content:space-between;gap:6px;">
              <strong>№${esc(n.ticket_no)}</strong>
              ${n.is_urgent ? '<span class="badge badge-urgent">🔥 Срочно</span>' : ''}
            </div>
            <div class="cell-sub">${esc(n.product || 'Товар не указан')}</div>
            <div class="cell-sub">Мастер: ${esc(n.master || '—')} • ${esc(n.created_at)}</div>
          </div>`
        )
        .join('');
    }
  } catch (e) {
    console.error(e);
  }
}

$('#notif-btn').addEventListener('click', () => $('#notif-popover').classList.toggle('hidden'));
$('#notif-close').addEventListener('click', () => $('#notif-popover').classList.add('hidden'));
$('#notif-list').addEventListener('click', (e) => {
  const item = e.target.closest('[data-open-id]');
  if (!item) return;
  $('#notif-popover').classList.add('hidden');
  openActModal(Number(item.dataset.openId));
});

// --- Create & Auto-Parse ---
let parseTimer = null;

async function runParse() {
  const text = $('#raw-input').value.trim();
  if (!text) {
    parsedItems = [];
    pendingFilesMap.clear();
    $('#parsed-empty').classList.remove('hidden');
    $('#parsed-container').classList.add('hidden');
    $('#parsed-summary').textContent = 'Ожидание текста...';
    return;
  }

  try {
    const data = await api('/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    parsedItems = data.items || [];
    pendingFilesMap.clear();
    renderParsedItems();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function renderApproverOptions(selectedId = '') {
  return (
    `<option value="">— Выберите согласующего —</option>` +
    meta.approvers
      .map(
        (a) =>
          `<option value="${a.id}" ${Number(selectedId) === a.id ? 'selected' : ''}>${esc(a.full_name)} (${esc(
            ROLE_MAP[a.role] || a.role
          )})</option>`
      )
      .join('')
  );
}

function renderParsedItems() {
  const container = $('#parsed-container');
  const empty = $('#parsed-empty');
  if (!parsedItems.length) {
    empty.classList.remove('hidden');
    container.classList.add('hidden');
    $('#parsed-summary').textContent = 'Ничего не распознано';
    return;
  }

  empty.classList.add('hidden');
  container.classList.remove('hidden');
  $('#parsed-summary').textContent = `Распознано заявок: ${parsedItems.length}`;

  container.innerHTML = parsedItems
    .map((item, idx) => {
      const dupHtml = item.duplicate
        ? `<div class="alert-warn">⚠️ Заявка <strong>№${esc(item.ticket_no)}</strong> уже есть в системе (статус: ${esc(STATUS_MAP[item.duplicate.status] || item.duplicate.status)}).</div>`
        : '';

      const catOpts = meta.reasonCategories
        .map((c) => `<option value="${esc(c)}">${esc(c)}</option>`)
        .join('');

      return `
        <div class="parsed-item" data-idx="${idx}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>Заявка #${idx + 1} ${item.ticket_no ? `(№${esc(item.ticket_no)})` : ''}</strong>
            <span class="muted">Время: ${esc(item.ticket_time || '—')}</span>
          </div>
          ${dupHtml}
          <div class="parsed-fields-grid">
            <div class="field-group">
              <label>№ Заявки *</label>
              <input data-field="ticket_no" value="${esc(item.ticket_no)}" />
            </div>
            <div class="field-group">
              <label>Кто одобряет (Согласующий)</label>
              <select data-field="approver_id">${renderApproverOptions()}</select>
            </div>
            <div class="field-group">
              <label>Тип (Tur)</label>
              <input data-field="type_code" value="${esc(item.type_code)}" />
            </div>
            <div class="field-group">
              <label>Клиент (Mijoz)</label>
              <input data-field="client_name" value="${esc(item.client_name)}" />
            </div>
            <div class="field-group">
              <label>Телефон</label>
              <input data-field="phone" value="${esc(item.phone)}" />
            </div>
            <div class="field-group">
              <label>Товар (Tovar)</label>
              <input data-field="product" value="${esc(item.product)}" />
            </div>
            <div class="field-group">
              <label>Услуга (Xizmat)</label>
              <input data-field="service" value="${esc(item.service)}" />
            </div>
            <div class="field-group">
              <label>Мастер (Usta)</label>
              <input data-field="master" value="${esc(item.master)}" />
            </div>
            <div class="field-group">
              <label>Принят мастером</label>
              <input data-field="accepted_by" value="${esc(item.accepted_by)}" />
            </div>
            <div class="field-group">
              <label>Время (Vaqt)</label>
              <input data-field="ticket_time" value="${esc(item.ticket_time)}" />
            </div>
            <div class="field-group full">
              <label>Адрес</label>
              <input data-field="address" value="${esc(item.address)}" />
            </div>
            <div class="field-group full">
              <label>Дефект</label>
              <textarea data-field="defect" rows="2">${esc(item.defect)}</textarea>
            </div>
            <div class="field-group">
              <label>Категория причины списания *</label>
              <select data-field="reason_category">${catOpts}</select>
            </div>
            <div class="field-group">
              <label>Имя бренд-менеджера (если уведомлён)</label>
              <input data-field="brand_manager_name" placeholder="Например: Азиз" />
            </div>
            <div class="field-group full">
              <label>Подробная причина списания</label>
              <textarea data-field="reason_text" rows="2" placeholder="Опишите причину списания...">${esc(item.reason_text)}</textarea>
            </div>
          </div>

          <div class="toggles-row">
            <label class="checkbox-pill">
              <input type="checkbox" data-field="is_urgent" ${item.is_urgent ? 'checked' : ''} />
              <span>🔥 Срочно</span>
            </label>
            <label class="checkbox-pill">
              <input type="checkbox" data-field="brand_manager_aware" ${item.brand_manager_aware ? 'checked' : ''} />
              <span>✅ Бренд-менеджер в курсе</span>
            </label>
          </div>

          <div class="dropzone" data-drop="${idx}">
            📎 Нажмите или перетащите сюда фото / видео дефекта или документы
            <input type="file" multiple accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx" class="hidden" data-file-input="${idx}" />
          </div>
          <div class="file-chips" data-chips="${idx}"></div>

          <div class="row-actions">
            <button class="btn btn-primary" data-submit-idx="${idx}">Сохранить акт списания</button>
          </div>
        </div>
      `;
    })
    .join('');

  if (parsedItems.length > 1) {
    const allBtn = document.createElement('div');
    allBtn.className = 'row-actions';
    allBtn.innerHTML = `<button class="btn btn-success" id="submit-all-btn">Сохранить все (${parsedItems.length})</button>`;
    container.appendChild(allBtn);
    $('#submit-all-btn').addEventListener('click', submitAllParsed);
  }
}

$('#parsed-container').addEventListener('click', (e) => {
  const drop = e.target.closest('[data-drop]');
  if (drop) {
    const idx = Number(drop.dataset.drop);
    $(`[data-file-input="${idx}"]`).click();
    return;
  }
  const removeBtn = e.target.closest('[data-remove-file]');
  if (removeBtn) {
    const [idx, fIdx] = removeBtn.dataset.removeFile.split(':').map(Number);
    const list = pendingFilesMap.get(idx) || [];
    list.splice(fIdx, 1);
    pendingFilesMap.set(idx, list);
    renderFileChips(idx);
    return;
  }
  const submitBtn = e.target.closest('[data-submit-idx]');
  if (submitBtn) submitSingleParsed(Number(submitBtn.dataset.submitIdx));
});

$('#parsed-container').addEventListener('change', (e) => {
  const input = e.target.closest('[data-file-input]');
  if (!input) return;
  const idx = Number(input.dataset.fileInput);
  const files = Array.from(input.files || []);
  const prev = pendingFilesMap.get(idx) || [];
  pendingFilesMap.set(idx, [...prev, ...files]);
  renderFileChips(idx);
  input.value = '';
});

$('#parsed-container').addEventListener('dragover', (e) => {
  const drop = e.target.closest('[data-drop]');
  if (drop) {
    e.preventDefault();
    drop.classList.add('dragover');
  }
});
$('#parsed-container').addEventListener('dragleave', (e) => {
  const drop = e.target.closest('[data-drop]');
  if (drop) drop.classList.remove('dragover');
});
$('#parsed-container').addEventListener('drop', (e) => {
  const drop = e.target.closest('[data-drop]');
  if (!drop) return;
  e.preventDefault();
  drop.classList.remove('dragover');
  const idx = Number(drop.dataset.drop);
  const files = Array.from(e.dataTransfer?.files || []);
  const prev = pendingFilesMap.get(idx) || [];
  pendingFilesMap.set(idx, [...prev, ...files]);
  renderFileChips(idx);
});

function renderFileChips(idx) {
  const wrap = $(`[data-chips="${idx}"]`);
  if (!wrap) return;
  const list = pendingFilesMap.get(idx) || [];
  wrap.innerHTML = list
    .map(
      (f, fIdx) =>
        `<span class="file-chip">${esc(f.name)} <button class="link-btn" data-remove-file="${idx}:${fIdx}">✕</button></span>`
    )
    .join('');
}

function collectParsedPayload(idx) {
  const card = $(`.parsed-item[data-idx="${idx}"]`);
  const payload = { raw_text: parsedItems[idx]?.raw_text || '' };
  $$('[data-field]', card).forEach((el) => {
    const key = el.dataset.field;
    payload[key] = el.type === 'checkbox' ? el.checked : el.value;
  });
  return payload;
}

async function submitSingleParsed(idx, silent = false) {
  const payload = collectParsedPayload(idx);
  if (!payload.ticket_no?.trim()) {
    toast('Укажите № заявки', 'error');
    return false;
  }
  try {
    const { act } = await api('/api/acts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const files = pendingFilesMap.get(idx) || [];
    if (files.length) {
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      await fetch(`/api/acts/${act.id}/attachments`, { method: 'POST', body: fd });
    }

    if (!silent) {
      toast(`Акт №${act.ticket_no} сохранён`, 'success');
      parsedItems.splice(idx, 1);
      pendingFilesMap.delete(idx);
      if (!parsedItems.length) $('#raw-input').value = '';
      renderParsedItems();
      loadMeta();
      loadRegistry();
      refreshNotifications();
    }
    return true;
  } catch (err) {
    toast(err.message, 'error');
    return false;
  }
}

async function submitAllParsed() {
  let ok = 0;
  for (let i = 0; i < parsedItems.length; i++) {
    if (await submitSingleParsed(i, true)) ok++;
  }
  toast(`Сохранено актов: ${ok}`, 'success');
  $('#raw-input').value = '';
  parsedItems = [];
  pendingFilesMap.clear();
  renderParsedItems();
  loadMeta();
  loadRegistry();
  refreshNotifications();
}

$('#raw-input').addEventListener('input', () => {
  clearTimeout(parseTimer);
  parseTimer = setTimeout(runParse, 250);
});
$('#parse-btn').addEventListener('click', runParse);
$('#clear-input-btn').addEventListener('click', () => {
  $('#raw-input').value = '';
  runParse();
});
$('#fill-example-btn').addEventListener('click', () => {
  $('#raw-input').value = EXAMPLE_TEXT;
  runParse();
});

// --- Registry ---
function getFilterQueryString() {
  const p = new URLSearchParams();
  const q = $('#f-q').value.trim();
  if (q) p.set('q', q);
  if ($('#f-status').value !== 'all') p.set('status', $('#f-status').value);
  if ($('#f-approver').value !== 'all') p.set('approver_id', $('#f-approver').value);
  if ($('#f-reason').value !== 'all') p.set('reason_category', $('#f-reason').value);
  if ($('#f-brand').value !== 'all') p.set('brand_aware', $('#f-brand').value);
  if ($('#f-master').value !== 'all') p.set('master', $('#f-master').value);
  if ($('#f-type').value !== 'all') p.set('type_code', $('#f-type').value);
  if ($('#f-urgent').checked) p.set('urgent', '1');
  return p.toString();
}

async function loadRegistry() {
  try {
    const qs = getFilterQueryString();
    const { items } = await api(`/api/acts${qs ? `?${qs}` : ''}`);
    $('#registry-count').textContent = items.length;

    const tbody = $('#registry-tbody');
    const empty = $('#registry-empty');
    if (!items.length) {
      tbody.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    tbody.innerHTML = items
      .map(
        (r) => `
        <tr data-act-id="${r.id}">
          <td>
            <div class="cell-title">№${esc(r.ticket_no)}</div>
            <div class="cell-sub">${esc(r.type_code || '—')} ${r.is_urgent ? '<span class="badge badge-urgent">🔥 Срочно</span>' : ''}</div>
          </td>
          <td>
            <span class="badge badge-${esc(r.status)}">${esc(STATUS_MAP[r.status] || r.status)}</span>
            <div class="cell-sub" style="margin-top:4px;">👤 ${esc(r.approver_name || 'Не назначен')}</div>
          </td>
          <td>
            <div class="cell-title">${esc(r.product || '—')}</div>
            <div class="cell-sub">${esc((r.defect || '').slice(0, 90))}${(r.defect || '').length > 90 ? '…' : ''}</div>
          </td>
          <td>
            <div class="cell-title">${esc(r.client_name || '—')} ${r.phone ? `(${esc(r.phone)})` : ''}</div>
            <div class="cell-sub">${esc(r.address || '')}</div>
          </td>
          <td>
            <div class="cell-title">${esc(r.master || '—')}</div>
            <div class="cell-sub">${esc(r.accepted_by || '')}</div>
          </td>
          <td>
            <div class="cell-title">${esc(r.reason_category)}</div>
            <div class="cell-sub">${esc((r.reason_text || '').slice(0, 70))}</div>
          </td>
          <td>
            ${
              r.brand_manager_aware
                ? `<span class="badge badge-ok">✅ В курсе</span>`
                : `<span class="badge badge-warn">⏳ Нет</span>`
            }
          </td>
          <td>${r.attachments_count ? `📎 ${r.attachments_count}` : '—'}</td>
          <td>
            <div>${esc((r.created_at || '').slice(0, 10))}</div>
            <div class="cell-sub">${esc(r.ticket_time || '')}</div>
          </td>
        </tr>`
      )
      .join('');
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('#registry-tbody').addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-act-id]');
  if (row) openActModal(Number(row.dataset.actId));
});

['#f-q', '#f-status', '#f-approver', '#f-reason', '#f-brand', '#f-master', '#f-type', '#f-urgent'].forEach((sel) => {
  $(sel).addEventListener('input', loadRegistry);
  $(sel).addEventListener('change', loadRegistry);
});

$('#reset-filters-btn').addEventListener('click', () => {
  $('#f-q').value = '';
  $('#f-status').value = 'all';
  $('#f-approver').value = 'all';
  $('#f-reason').value = 'all';
  $('#f-brand').value = 'all';
  $('#f-master').value = 'all';
  $('#f-type').value = 'all';
  $('#f-urgent').checked = false;
  loadRegistry();
});

$('#export-xlsx-btn').addEventListener('click', () => {
  const qs = getFilterQueryString();
  window.location.href = `/api/export/xlsx${qs ? `?${qs}` : ''}`;
});

// --- Act Detail Modal ---
async function openActModal(id) {
  try {
    const { act, attachments, history } = await api(`/api/acts/${id}`);
    const canDecide = Boolean(act.approver_id && currentUser && currentUser.id === act.approver_id);

    $('#modal-title-wrap').innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <strong style="font-size:17px;">Акт списания №${esc(act.ticket_no)}</strong>
        <span class="badge badge-${esc(act.status)}">${esc(STATUS_MAP[act.status] || act.status)}</span>
        ${act.is_urgent ? '<span class="badge badge-urgent">🔥 Срочно</span>' : ''}
      </div>
    `;

    const attHtml = attachments.length
      ? attachments
          .map((a) => {
            const url = `/uploads/${encodeURIComponent(a.stored_name)}`;
            let preview = `<div style="padding:24px 8px;text-align:center;">📄 Документ</div>`;
            if (a.mime_type.startsWith('image/')) {
              preview = `<button type="button" class="att-open" data-photo="${url}" title="Открыть фото"><img src="${url}" alt="${esc(a.original_name)}" /></button>`;
            } else if (a.mime_type.startsWith('video/')) {
              preview = `<video src="${url}" controls></video>`;
            }
            return `
              <div class="att-card">
                ${preview}
                <div style="word-break:break-word;">${esc(a.original_name)}</div>
                <div style="display:flex;justify-content:space-between;margin-top:4px;">
                  <a href="${url}" download="${esc(a.original_name)}">Скачать</a>
                  <button class="link-btn" data-del-att="${a.id}" title="Удалить">🗑</button>
                </div>
              </div>
            `;
          })
          .join('')
      : '<div class="muted">Вложений пока нет.</div>';

    const histHtml = history
      .map(
        (h) => `
        <div class="history-item">
          <div><strong>${esc(h.action)}</strong> — ${esc(h.actor_name)} (${esc(h.created_at)})</div>
          ${h.details ? `<div class="cell-sub">${esc(h.details)}</div>` : ''}
        </div>`
      )
      .join('');

    const approverNotice = !act.approver_id
      ? `<div class="alert-warn">⚠️ Для этого акта не выбран согласующий. Выберите его выше и нажмите «Сохранить изменения».</div>`
      : !canDecide
      ? `<div class="alert-warn">🔒 Одобрить, отклонить или списать этот акт может только выбранный согласующий: <strong>${esc(act.approver_name)}</strong>.</div>`
      : '';

    $('#modal-body').innerHTML = `
      <div class="parsed-fields-grid">
        <div class="field-group"><label>Товар</label><input id="m-product" value="${esc(act.product)}" /></div>
        <div class="field-group">
          <label>Кто одобряет (Согласующий)</label>
          <select id="m-approver">${renderApproverOptions(act.approver_id)}</select>
        </div>
        <div class="field-group"><label>Тип (Tur)</label><input id="m-type" value="${esc(act.type_code)}" /></div>
        <div class="field-group"><label>Клиент</label><input id="m-client" value="${esc(act.client_name)}" /></div>
        <div class="field-group"><label>Телефон</label><input id="m-phone" value="${esc(act.phone)}" /></div>
        <div class="field-group"><label>Мастер</label><input id="m-master" value="${esc(act.master)}" /></div>
        <div class="field-group"><label>Принят мастером</label><input id="m-accepted" value="${esc(act.accepted_by)}" /></div>
        <div class="field-group"><label>Услуга (Xizmat)</label><input id="m-service" value="${esc(act.service)}" /></div>
        <div class="field-group full"><label>Адрес</label><input id="m-address" value="${esc(act.address)}" /></div>
        <div class="field-group full"><label>Дефект</label><textarea id="m-defect" rows="2">${esc(act.defect)}</textarea></div>
        <div class="field-group">
          <label>Категория причины</label>
          <select id="m-reason-cat">
            ${meta.reasonCategories
              .map((c) => `<option value="${esc(c)}" ${c === act.reason_category ? 'selected' : ''}>${esc(c)}</option>`)
              .join('')}
          </select>
        </div>
        <div class="field-group full"><label>Подробная причина списания</label><textarea id="m-reason-text" rows="2">${esc(act.reason_text)}</textarea></div>
      </div>

      <div class="toggles-row" style="justify-content:space-between;align-items:center;">
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <label class="checkbox-pill">
            <input type="checkbox" id="m-urgent" ${act.is_urgent ? 'checked' : ''} />
            <span>🔥 Срочно</span>
          </label>
          <button class="btn ${act.brand_manager_aware ? 'btn-success' : 'btn-warning'} btn-sm" id="m-brand-btn">
            ${act.brand_manager_aware ? `✅ Бренд-менеджер в курсе (${esc(act.brand_manager_name || 'Да')})` : '🔔 Отметить: Бренд-менеджер в курсе'}
          </button>
        </div>
        <button class="btn btn-primary btn-sm" id="m-save-fields">💾 Сохранить изменения</button>
      </div>

      <hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" />

      <div>
        <strong>Согласование и статус</strong>
        ${approverNotice}
        <div class="field-group" style="margin-top:8px;">
          <label>Комментарий решения (для одобрения / отклонения / списания)</label>
          <input id="m-decision-comment" value="${esc(act.decision_comment)}" placeholder="Причина решения или номер документа списания..." />
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
          <button class="btn btn-secondary btn-sm" data-set-status="review">На проверку</button>
          <button class="btn btn-success btn-sm" data-set-status="approved" ${canDecide ? '' : 'disabled style="opacity:0.45;cursor:not-allowed;"'}>✅ Одобрить</button>
          <button class="btn btn-primary btn-sm" data-set-status="written_off" ${canDecide ? '' : 'disabled style="opacity:0.45;cursor:not-allowed;"'}>📦 Списано</button>
          <button class="btn btn-danger btn-sm" data-set-status="rejected" ${canDecide ? '' : 'disabled style="opacity:0.45;cursor:not-allowed;"'}>❌ Отклонить</button>
          <button class="btn btn-ghost btn-sm" id="m-delete-act" style="margin-left:auto;color:var(--danger);">🗑 Удалить акт</button>
        </div>
      </div>

      <hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" />

      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>Фото / видео / документы (${attachments.length})</strong>
          <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
            📎 Добавить файлы
            <input type="file" id="m-upload-files" multiple accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx" class="hidden" />
          </label>
        </div>
        <div class="attachments-grid">${attHtml}</div>
      </div>

      <hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" />

      <div>
        <strong>История изменений</strong>
        <div class="history-list">${histHtml}</div>
      </div>
    `;

    $('#m-save-fields').onclick = async () => {
      try {
        await api(`/api/acts/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            product: $('#m-product').value,
            approver_id: $('#m-approver').value || null,
            type_code: $('#m-type').value,
            client_name: $('#m-client').value,
            phone: $('#m-phone').value,
            master: $('#m-master').value,
            accepted_by: $('#m-accepted').value,
            address: $('#m-address').value,
            defect: $('#m-defect').value,
            reason_category: $('#m-reason-cat').value,
            service: $('#m-service').value,
            reason_text: $('#m-reason-text').value,
            is_urgent: $('#m-urgent').checked,
          }),
        });
        toast('Изменения сохранены', 'success');
        openActModal(id);
        loadRegistry();
        refreshNotifications();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    $('#m-brand-btn').onclick = async () => {
      try {
        await api(`/api/acts/${id}/brand-notify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ aware: !act.brand_manager_aware }),
        });
        toast(act.brand_manager_aware ? 'Отметка снята' : 'Бренд-менеджер отмечен', 'success');
        openActModal(id);
        loadRegistry();
        refreshNotifications();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    $$('[data-set-status]', $('#modal-body')).forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/api/acts/${id}/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              status: btn.dataset.setStatus,
              decision_comment: $('#m-decision-comment').value,
            }),
          });
          toast('Статус обновлён', 'success');
          openActModal(id);
          loadRegistry();
          refreshNotifications();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    $('#m-upload-files').onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      await fetch(`/api/acts/${id}/attachments`, { method: 'POST', body: fd });
      toast('Файлы загружены', 'success');
      openActModal(id);
      loadRegistry();
    };

    $$('[data-del-att]', $('#modal-body')).forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/acts/${id}/attachments/${btn.dataset.delAtt}`, { method: 'DELETE' });
        toast('Файл удалён');
        openActModal(id);
        loadRegistry();
      };
    });

    $('#m-delete-act').onclick = async () => {
      if (!confirm(`Удалить акт №${act.ticket_no}?`)) return;
      await api(`/api/acts/${id}`, { method: 'DELETE' });
      toast('Акт удалён');
      closeModal();
      loadRegistry();
      refreshNotifications();
    };

    $('#print-area').innerHTML = `
      <div class="print-doc">
        <h1>АКТ СПИСАНИЯ № ${esc(act.ticket_no)}</h1>
        <div class="print-sub">Статус: ${esc(STATUS_MAP[act.status] || act.status)} • Дата создания: ${esc(act.created_at)}</div>
        <table class="print-table">
          <tr><th>Согласующий</th><td>${esc(act.approver_name || 'Не назначен')}</td></tr>
          <tr><th>Тип заявки (Tur)</th><td>${esc(act.type_code || '—')}</td></tr>
          <tr><th>Товар</th><td>${esc(act.product || '—')}</td></tr>
          <tr><th>Клиент / Телефон</th><td>${esc(act.client_name || '—')} (${esc(act.phone || '—')})</td></tr>
          <tr><th>Адрес</th><td>${esc(act.address || '—')}</td></tr>
          <tr><th>Услуга</th><td>${esc(act.service || '—')}</td></tr>
          <tr><th>Мастер</th><td>${esc(act.master || '—')} (Принял: ${esc(act.accepted_by || '—')})</td></tr>
          <tr><th>Заявленный дефект</th><td>${esc(act.defect || '—')}</td></tr>
          <tr><th>Категория причины</th><td>${esc(act.reason_category)}</td></tr>
          <tr><th>Причина списания</th><td>${esc(act.reason_text || '—')}</td></tr>
          <tr><th>Срочность</th><td>${act.is_urgent ? 'Да (СРОЧНО)' : 'Нет'}</td></tr>
          <tr><th>Бренд-менеджер в курсе</th><td>${act.brand_manager_aware ? `Да (${esc(act.brand_manager_name || 'Подтверждено')})` : 'Нет'}</td></tr>
          <tr><th>Комментарий решения</th><td>${esc(act.decision_comment || '—')}</td></tr>
        </table>
        <div class="print-signs">
          <div>Мастер / Сотрудник: ___________________</div>
          <div>Согласующий (${esc(act.approver_name || '—')}): ___________________</div>
          <div>Бренд-менеджер: ___________________</div>
          <div>Склад: ___________________</div>
        </div>
      </div>
    `;

    $('#act-modal').classList.remove('hidden');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function closeModal() {
  $('#act-modal').classList.add('hidden');
}

$('#modal-close-btn').addEventListener('click', closeModal);
$('#act-modal').addEventListener('click', (e) => {
  if (e.target === $('#act-modal')) closeModal();
});
$('#print-act-btn').addEventListener('click', () => window.print());

// Фото вложения открывается поверх карточки акта, а не в новой вкладке
$('#modal-body').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-photo]');
  if (!btn) return;
  const view = document.createElement('dialog');
  view.className = 'photo-view no-print';
  const img = document.createElement('img');
  img.src = btn.dataset.photo;
  img.alt = btn.querySelector('img').alt;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Закрыть');
  view.append(img, close);
  view.addEventListener('click', () => view.close());
  view.addEventListener('close', () => view.remove());
  document.body.append(view);
  view.showModal();
});

// --- Analytics ---
function renderBars(containerId, items) {
  const el = $(containerId);
  if (!items || !items.length) {
    el.innerHTML = `<div class="muted">Нет данных</div>`;
    return;
  }
  const max = Math.max(...items.map((i) => i.count), 1);
  el.innerHTML = items
    .map(
      (i) => `
      <div class="bar-row">
        <div class="bar-meta">
          <span>${esc(i.label)}</span>
          <strong>${i.count}</strong>
        </div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${Math.round((i.count / max) * 100)}%"></div>
        </div>
      </div>`
    )
    .join('');
}

async function loadAnalytics() {
  try {
    const data = await api('/api/analytics');
    const t = data.totals || {};
    $('#kpi-grid').innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Всего актов</div><div class="kpi-value">${t.total || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">Активных срочных 🔥</div><div class="kpi-value" style="color:var(--danger)">${t.active_urgent || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">Ждут бренд-менеджера</div><div class="kpi-value" style="color:var(--warning)">${t.awaiting_brand_manager || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">Одобрено</div><div class="kpi-value" style="color:var(--success)">${t.status_approved || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">Списано</div><div class="kpi-value" style="color:var(--purple)">${t.status_written_off || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">Отклонено</div><div class="kpi-value" style="color:var(--muted)">${t.status_rejected || 0}</div></div>
    `;

    renderBars('#chart-reasons', data.byReason);
    renderBars('#chart-statuses', [
      { label: 'Новая', count: t.status_new || 0 },
      { label: 'На проверке', count: t.status_review || 0 },
      { label: 'Одобрено', count: t.status_approved || 0 },
      { label: 'Списано', count: t.status_written_off || 0 },
      { label: 'Отклонено', count: t.status_rejected || 0 },
    ]);
    renderBars('#chart-masters', data.byMaster);
    renderBars('#chart-products', data.byProduct);
  } catch (err) {
    toast(err.message, 'error');
  }
}

// --- Users Admin ---
async function loadUsers() {
  try {
    const { users } = await api('/api/users');
    $('#users-tbody').innerHTML = users
      .map(
        (u) => `
        <tr data-user-id="${u.id}">
          <td>
            <div class="cell-title">${esc(u.full_name)}</div>
            <div class="cell-sub">@${esc(u.username)}</div>
          </td>
          <td>${esc(ROLE_MAP[u.role] || u.role)}</td>
          <td>
            <input type="checkbox" data-u-approve="${u.id}" ${u.can_approve ? 'checked' : ''} />
          </td>
          <td>
            <input type="checkbox" data-u-active="${u.id}" ${u.is_active ? 'checked' : ''} />
          </td>
          <td>
            <button class="btn btn-secondary btn-sm" data-u-pw="${u.id}">Сменить пароль</button>
          </td>
        </tr>`
      )
      .join('');
  } catch (err) {
    toast(err.message, 'error');
  }
}

$('#create-user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $('#u-username').value.trim(),
        full_name: $('#u-fullname').value.trim(),
        role: $('#u-role').value,
        password: $('#u-password').value,
        can_approve: $('#u-can-approve').checked,
      }),
    });
    toast('Пользователь создан', 'success');
    e.target.reset();
    await loadUsers();
    await loadMeta();
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#users-tbody').addEventListener('change', async (e) => {
  const approveCb = e.target.closest('[data-u-approve]');
  if (approveCb) {
    await api(`/api/users/${approveCb.dataset.uApprove}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ can_approve: approveCb.checked }),
    });
    toast('Право одобрения обновлено', 'success');
    await loadMeta();
  }
  const activeCb = e.target.closest('[data-u-active]');
  if (activeCb) {
    await api(`/api/users/${activeCb.dataset.uActive}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: activeCb.checked }),
    });
    toast('Статус пользователя обновлён', 'success');
    await loadMeta();
  }
});

$('#users-tbody').addEventListener('click', async (e) => {
  const pwBtn = e.target.closest('[data-u-pw]');
  if (!pwBtn) return;
  const newPw = prompt('Введите новый пароль (минимум 4 символа):');
  if (!newPw || newPw.length < 4) return;
  await api(`/api/users/${pwBtn.dataset.uPw}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: newPw }),
  });
  toast('Пароль обновлён', 'success');
});

// --- Init ---
initTheme();
try {
  const { user } = await api('/api/auth/me');
  await showApp(user);
} catch {
  showLoginScreen();
}
