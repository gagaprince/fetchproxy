const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const api = async (url, options = {}) => {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? response.statusText);
  return data;
};

const state = { devices: [], rules: [], sessions: [], currentTab: 'register', livePaused: false };

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    state.currentTab = tab.dataset.tab;
    $$('.tab').forEach((item) => item.classList.toggle('active', item === tab));
    $$('.page').forEach((page) => page.classList.add('hidden'));
    $(`#page-${state.currentTab}`).classList.remove('hidden');
    refreshAll();
  });
});

function fmtTime(ts) {
  if (!ts) return '-';
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

async function loadRegisterCode() {
  const data = await api('/api/devices/register-code');
  $('#qr-img').src = data.qrDataUrl;
  $('#reg-code').textContent = data.code;
  $('#reg-url').textContent = data.registerUrl;
}

$('#btn-regen-code').addEventListener('click', async () => {
  if (!confirm('重新生成后旧注册码立即作废，确定？')) return;
  await api('/api/devices/register-code', { method: 'POST' });
  await loadRegisterCode();
});
$('#btn-copy-url').addEventListener('click', () => {
  navigator.clipboard.writeText($('#reg-url').textContent);
});

async function loadDevices() {
  const { list } = await api('/api/devices');
  state.devices = list;
  renderDevices();
  renderPending();
  renderDeviceSelects();
}

function renderPending() {
  const pending = state.devices.filter((device) => device.status === 'pending');
  $('#pending-tbody').innerHTML = pending.length ? pending.map((device) => `
    <tr>
      <td>${escapeHtml(device.name)}</td>
      <td>${escapeHtml(device.app.name)}</td>
      <td>${escapeHtml(device.app.platform)}</td>
      <td>${fmtTime(device.registeredAt)}</td>
      <td><button class="btn small primary" data-approve="${device.deviceId}">审批通过</button></td>
    </tr>`).join('') : '<tr><td colspan="5" style="color:#64748b">暂无待确认设备</td></tr>';
}

function renderDevices() {
  $('#devices-tbody').innerHTML = state.devices.map((device) => `
    <tr>
      <td><input type="checkbox" class="device-check" value="${device.deviceId}" /></td>
      <td><span class="dot ${device.online ? 'online' : 'offline'}"></span><span class="badge ${device.status}">${device.status}</span></td>
      <td><span title="${escapeHtml(device.deviceId)}">${escapeHtml(device.name)}</span></td>
      <td>${escapeHtml(device.app.name)} <small style="color:#64748b">${escapeHtml(device.app.version ?? '')}</small></td>
      <td>${escapeHtml(device.app.platform)} · ${escapeHtml(device.fingerprint.deviceModel ?? '')}</td>
      <td>${escapeHtml(device.registerSource)}</td>
      <td>${device.sessionCount ?? 0}</td>
      <td>${fmtTime(device.lastSeenAt)}</td>
      <td>
        <button class="btn small" data-rename="${device.deviceId}" data-name="${escapeHtml(device.name)}">改名</button>
        ${device.status === 'disabled'
          ? `<button class="btn small primary" data-status="${device.deviceId}" data-value="active">启用</button>`
          : `<button class="btn small warn" data-status="${device.deviceId}" data-value="disabled">禁用</button>`}
        <button class="btn small danger" data-delete="${device.deviceId}">删除</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="9" style="color:#64748b">暂无设备，去「注册中心」扫码或在 SDK 面板手动注册</td></tr>';
}

function renderDeviceSelects() {
  const options = state.devices.map((device) => `<option value="${device.deviceId}">${escapeHtml(device.name)}（${device.deviceId}）</option>`).join('');
  $('#filter-device').innerHTML = `<option value="">全部设备</option>${options}`;
  $('#mock-device-id').innerHTML = `<option value="">请选择设备</option>${options}`;
}

document.addEventListener('click', async (event) => {
  const target = event.target;
  const attrs = target.dataset;
  if (attrs.approve) {
    await api(`/api/devices/${attrs.approve}`, { method: 'PATCH', body: { status: 'active' } });
    await loadDevices();
  } else if (attrs.status) {
    await api(`/api/devices/${attrs.status}`, { method: 'PATCH', body: { status: attrs.value } });
    await loadDevices();
  } else if (attrs.delete) {
    if (!confirm('确定删除该设备？')) return;
    await api(`/api/devices/${attrs.delete}`, { method: 'DELETE' });
    await loadDevices();
  } else if (attrs.rename) {
    const name = prompt('设备名称', attrs.name);
    if (name) await api(`/api/devices/${attrs.rename}`, { method: 'PATCH', body: { name } });
    await loadDevices();
  }
});

$('#device-check-all').addEventListener('change', (event) => {
  $$('.device-check').forEach((box) => { box.checked = event.target.checked; });
});
$('#btn-batch-delete').addEventListener('click', async () => {
  const ids = $$('.device-check:checked').map((box) => box.value);
  if (!ids.length || !confirm(`确定删除选中的 ${ids.length} 台设备？`)) return;
  await api('/api/devices/batch-delete', { method: 'POST', body: { ids } });
  await loadDevices();
});
$('#btn-clear-devices').addEventListener('click', async () => {
  if (!confirm('确定一键清空所有设备？此操作不可恢复。')) return;
  await api('/api/devices/clear', { method: 'POST' });
  await loadDevices();
});

async function loadRules() {
  const { list } = await api('/api/mock-rules');
  state.rules = list;
  $('#mock-tbody').innerHTML = list.map((rule) => `
    <tr>
      <td><button class="btn small ${rule.enabled ? 'primary' : ''}" data-toggle="${rule.id}">${rule.enabled ? '启用中' : '已停用'}</button></td>
      <td>${escapeHtml(rule.name)}</td>
      <td><span class="badge mock">${rule.scope}</span>${rule.deviceId ? `<br><small>${escapeHtml(rule.deviceId)}</small>` : ''}${rule.appName ? `<br><small>${escapeHtml(rule.appName)}</small>` : ''}</td>
      <td>${rule.match.method || 'ANY'} ${escapeHtml(rule.match.urlPattern)}</td>
      <td>${rule.response.status}</td>
      <td>${rule.hitCount}${rule.lastHitAt ? `<br><small>${fmtTime(rule.lastHitAt)}</small>` : ''}</td>
      <td><button class="btn small" data-edit='${escapeHtml(JSON.stringify(rule))}'>编辑</button>
          <button class="btn small danger" data-rule-delete="${rule.id}">删除</button></td>
    </tr>`).join('') || '<tr><td colspan="7" style="color:#64748b">暂无 Mock 规则</td></tr>';
}

$('#mock-scope').addEventListener('change', () => {
  const scope = $('#mock-scope').value;
  $('#mock-app-wrap').classList.toggle('hidden', scope !== 'app');
  $('#mock-device-wrap').classList.toggle('hidden', scope !== 'device');
});

$('#mock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = $('#mock-id').value;
  const payload = {
    name: $('#mock-name').value,
    scope: $('#mock-scope').value,
    appName: $('#mock-app-name').value || undefined,
    deviceId: $('#mock-device-id').value || undefined,
    match: { method: $('#mock-method').value, urlPattern: $('#mock-url').value },
    response: {
      status: Number($('#mock-status').value),
      headers: JSON.parse($('#mock-headers').value || '{}'),
      body: $('#mock-body').value,
      delayMs: Number($('#mock-delay').value || 0),
    },
  };
  if (id) {
    await api(`/api/mock-rules/${id}`, { method: 'PATCH', body: payload });
  } else {
    await api('/api/mock-rules', { method: 'POST', body: { ...payload, enabled: true } });
  }
  resetMockForm();
  await loadRules();
});

$('#mock-reset').addEventListener('click', resetMockForm);

function resetMockForm() {
  $('#mock-form').reset();
  $('#mock-id').value = '';
  $('#mock-status').value = '200';
  $('#mock-headers').value = '{"content-type":"application/json"}';
  $('#mock-body').value = '{"code":0,"data":{"mocked":true}}';
  $('#mock-app-wrap').classList.add('hidden');
  $('#mock-device-wrap').classList.add('hidden');
  $('#mock-form-title').textContent = '新建规则';
}

document.addEventListener('click', async (event) => {
  const { toggle, ruleDelete, edit } = event.target.dataset;
  if (toggle) {
    await api(`/api/mock-rules/${toggle}/toggle`, { method: 'POST' });
    await loadRules();
  } else if (ruleDelete) {
    if (!confirm('确定删除该 Mock 规则？')) return;
    await api(`/api/mock-rules/${ruleDelete}`, { method: 'DELETE' });
    await loadRules();
  } else if (edit) {
    const rule = JSON.parse(edit);
    $('#mock-id').value = rule.id;
    $('#mock-name').value = rule.name;
    $('#mock-scope').value = rule.scope;
    $('#mock-scope').dispatchEvent(new Event('change'));
    $('#mock-app-name').value = rule.appName ?? '';
    $('#mock-device-id').value = rule.deviceId ?? '';
    $('#mock-method').value = rule.match.method ?? '';
    $('#mock-url').value = rule.match.urlPattern;
    $('#mock-status').value = rule.response.status;
    $('#mock-headers').value = JSON.stringify(rule.response.headers ?? {}, null, 0);
    $('#mock-body').value = rule.response.body ?? '';
    $('#mock-delay').value = rule.response.delayMs ?? 0;
    $('#mock-form-title').textContent = '编辑规则';
  }
});

async function loadSessions() {
  const params = new URLSearchParams();
  const deviceId = $('#filter-device').value;
  const method = $('#filter-method').value;
  const status = $('#filter-status').value;
  const keyword = $('#filter-keyword').value;
  const mockedOnly = $('#filter-mocked').checked;
  if (deviceId) params.set('deviceId', deviceId);
  if (method) params.set('method', method);
  if (status) params.set('status', status);
  if (keyword) params.set('keyword', keyword);
  if (mockedOnly) params.set('mocked', 'true');
  const { list } = await api(`/api/sessions?${params}`);
  state.sessions = list;
  $('#sessions-tbody').innerHTML = list.map((session) => {
    const statusClass = session.status === null ? 'status-error' : `status-${String(session.status)[0]}`;
    return `
    <tr data-session="${session.id}" style="cursor:pointer">
      <td>${fmtTime(session.createdAt)}</td>
      <td>${escapeHtml(session.deviceName ?? session.deviceId)}</td>
      <td><span class="method ${session.method}">${session.method}</span></td>
      <td class="${statusClass}">${session.status ?? session.errorCode ?? 'ERR'}</td>
      <td title="${escapeHtml(session.url)}">${session.mocked ? '<span class="badge mock">MOCK</span> ' : ''}${escapeHtml(session.url)}</td>
      <td>${session.mocked ? '是' : ''}</td>
      <td>${session.timing.durationMs}ms</td>
      <td>${formatBytes(session.responseSize)}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="8" style="color:#64748b">暂无会话</td></tr>';
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(1)} ${units[index]}`;
}

$('#sessions-tbody').addEventListener('click', async (event) => {
  const row = event.target.closest('[data-session]');
  if (!row) return;
  const session = await api(`/api/sessions/${row.dataset.session}`);
  $('#modal-title').textContent = `${session.method} ${session.url}`;
  const renderBody = (body) => {
    if (!body || body.type === 'none') return '<em style="color:#64748b">无 body</em>';
    if (body.text) return `<pre>${escapeHtml(body.text)}</pre>`;
    if (body.base64) return `<pre>${escapeHtml(body.base64.slice(0, 2000))}${body.base64.length > 2000 ? '\n...(截断)' : ''}</pre>`;
    return '<em style="color:#64748b">无 body</em>';
  };
  $('#modal-body').innerHTML = `
    <div class="detail-section"><h4>归属设备</h4><pre>${escapeHtml(session.deviceName ?? session.deviceId)}${session.mocked ? `\nMock 规则：${session.mockRuleId}` : ''}${session.errorCode ? `\n错误：${session.errorCode} ${session.errorMessage ?? ''}` : ''}</pre></div>
    <div class="detail-section"><h4>请求头</h4><pre>${escapeHtml(JSON.stringify(session.requestHeaders, null, 2))}</pre></div>
    <div class="detail-section"><h4>请求体（${session.requestBody.type}${session.requestBody.truncated ? '，已截断' : ''}）</h4>${renderBody(session.requestBody)}</div>
    <div class="detail-section"><h4>响应头</h4><pre>${escapeHtml(JSON.stringify(session.responseHeaders, null, 2))}</pre></div>
    <div class="detail-section"><h4>响应体（${session.responseBody.type}${session.responseBody.truncated ? '，已截断' : ''}）</h4>${renderBody(session.responseBody)}</div>
    <div class="detail-section"><h4>耗时</h4><pre>TTFB ${session.timing.ttfbMs}ms · 总耗时 ${session.timing.durationMs}ms · 请求 ${formatBytes(session.requestSize)} · 响应 ${formatBytes(session.responseSize)}</pre></div>`;
  $('#modal').classList.remove('hidden');
});
$('#modal-close').addEventListener('click', () => $('#modal').classList.add('hidden'));
$('#modal').addEventListener('click', (event) => {
  if (event.target.id === 'modal') $('#modal').classList.add('hidden');
});

['filter-device', 'filter-method', 'filter-status', 'filter-keyword', 'filter-mocked'].forEach((id) => {
  $('#' + id).addEventListener('change', loadSessions);
});
$('#filter-keyword').addEventListener('input', debounce(loadSessions, 300));
$('#btn-refresh').addEventListener('click', loadSessions);
$('#btn-clear-sessions').addEventListener('click', async () => {
  if (!confirm('清空当前内存中的全部会话？')) return;
  await api('/api/sessions', { method: 'DELETE' });
  await loadSessions();
});
$('#live-pause').addEventListener('change', (event) => { state.livePaused = event.target.checked; });

function debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

async function refreshAll() {
  const jobs = [loadRegisterCode(), loadDevices()];
  if (state.currentTab === 'mock') jobs.push(loadRules());
  if (state.currentTab === 'sessions') jobs.push(loadSessions());
  await Promise.allSettled(jobs);
}

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => { $('#ws-status').textContent = 'WS 已连接'; $('#ws-status').className = 'ws-on'; };
  ws.onclose = () => {
    $('#ws-status').textContent = 'WS 未连接';
    $('#ws-status').className = 'ws-off';
    setTimeout(connectWs, 2000);
  };
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type.startsWith('device')) loadDevices();
    if (message.type === 'mock-rule.updated') loadRules();
    if (message.type.startsWith('session') && state.currentTab === 'sessions' && !state.livePaused) loadSessions();
  };
}

refreshAll();
connectWs();
setInterval(() => {
  if (state.currentTab === 'sessions' && !state.livePaused) loadSessions();
  if (state.currentTab === 'devices') loadDevices();
}, 5000);
