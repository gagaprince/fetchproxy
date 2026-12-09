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

const state = { devices: [], rules: [], sessions: [], currentTab: 'register', livePaused: false, selectedId: null, detailTab: 'request', currentDetail: null };

const TAB_ROUTES = { register: '/', devices: '/devices', mock: '/mocks', sessions: '/sessions' };
const ROUTE_TABS = Object.fromEntries(Object.entries(TAB_ROUTES).map(([tab, route]) => [route, tab]));

function activateTab(tab, { push = true } = {}) {
  state.currentTab = tab;
  $$('.tab').forEach((item) => item.classList.toggle('active', item.dataset.tab === tab));
  $$('.page').forEach((page) => page.classList.add('hidden'));
  $(`#page-${tab}`).classList.remove('hidden');
  if (push && TAB_ROUTES[tab] !== location.pathname) {
    history.pushState({ tab }, '', TAB_ROUTES[tab]);
  }
  refreshAll();
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => activateTab(tab.dataset.tab));
});
window.addEventListener('popstate', () => {
  activateTab(ROUTE_TABS[location.pathname] ?? 'register', { push: false });
});
const initialTab = ROUTE_TABS[location.pathname] ?? 'register';
state.currentTab = initialTab;
$$('.tab').forEach((item) => item.classList.toggle('active', item.dataset.tab === initialTab));
$$('.page').forEach((page) => page.classList.add('hidden'));
$(`#page-${initialTab}`).classList.remove('hidden');

function fmtTime(ts) {
  if (!ts) return '-';
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function prettyJson(text) {
  if (text === undefined || text === null || text === '') return '';
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return String(text);
  }
}

function splitUrl(url) {
  try {
    const parsed = new URL(url);
    return { host: parsed.host, path: `${parsed.pathname}${parsed.search}` };
  } catch {
    return { host: '', path: String(url ?? '') };
  }
}

const copyStore = new Map();
let copySeq = 0;
function registerCopy(text) {
  const key = `copy-${++copySeq}`;
  copyStore.set(key, String(text ?? ''));
  return key;
}

function renderPrimitive(value) {
  if (value === null) return '<span class="json-null">null</span>';
  if (typeof value === 'string') return `<span class="json-string">"${escapeHtml(value)}"</span>`;
  if (typeof value === 'number') return `<span class="json-number">${value}</span>`;
  if (typeof value === 'boolean') return `<span class="json-boolean">${value}</span>`;
  return escapeHtml(String(value));
}

function renderJsonTree(value) {
  let nodeSeq = 0;
  const walk = (val, keyText, depth) => {
    const keyPrefix = keyText === '' ? '' : `<span class="json-key">"${escapeHtml(keyText)}"</span>: `;
    if (val === null || typeof val !== 'object') {
      return `<div class="json-node json-leaf">${keyPrefix}${renderPrimitive(val)}</div>`;
    }
    const isArray = Array.isArray(val);
    const entries = isArray ? val.map((item, index) => [index, item]) : Object.entries(val);
    const [open, close] = isArray ? ['[', ']'] : ['{', '}'];
    const collapsed = depth >= 2;
    const summary = entries.length ? `${entries.length} ${isArray ? '项' : '个字段'}` : '';
    return `<div class="json-node ${collapsed ? 'collapsed' : ''}">
      <span class="json-toggle" data-jtoggle>${collapsed ? '▸' : '▾'}</span>${keyPrefix}
      <span class="json-brace">${open}</span><span class="json-count">${summary}</span><span class="json-ellipsis">...</span><span class="json-brace json-end">${close}</span>
      <div class="json-children">${entries.map(([key, item]) => walk(item, String(key), depth + 1)).join('')}</div>
    </div>`;
  };
  return `<div class="json-tree">${walk(value, '', 0)}</div>`;
}

let treeSeq = 0;
function wrappedJsonTree(value) {
  const rootId = `json-root-${++treeSeq}`;
  return { html: `<div id="${rootId}">${renderJsonTree(value)}</div>`, rootId };
}

function tryParseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// 详情分区：统一加复制按钮，JSON 内容额外提供折叠树与展开/收起
function detailSection(title, bodyHtml, rawText, { jsonRootId = null } = {}) {
  const copyKey = rawText === undefined || rawText === null ? null : registerCopy(rawText);
  return `<div class="detail-section">
    <div class="section-head">
      <h4>${title}</h4>
      <div class="actions">
        ${jsonRootId ? `<button class="btn small" data-tree-expand="${jsonRootId}">展开全部</button>
          <button class="btn small" data-tree-collapse="${jsonRootId}">收起全部</button>` : ''}
        ${copyKey ? `<button class="btn small" data-copy="${copyKey}">复制</button>` : ''}
      </div>
    </div>${bodyHtml}
  </div>`;
}

function renderJsonOrTextBlock(body) {
  if (!body || body.type === 'none') return { html: '<em style="color:#64748b">无 body</em>' };
  if (body.base64 !== undefined) {
    const preview = body.base64.slice(0, 2000);
    return {
      html: `<pre>${escapeHtml(preview)}${body.base64.length > 2000 ? '\n...(截断)' : ''}</pre>`,
      raw: body.base64,
    };
  }
  const text = body.text ?? '';
  const parsed = tryParseJson(text);
  const suffix = body.truncated ? '\n（已截断）' : '';
  if (parsed !== null) {
    const wrapped = wrappedJsonTree(parsed);
    return { html: wrapped.html, raw: `${prettyJson(text)}${suffix}`, jsonRootId: wrapped.rootId };
  }
  return { html: `<pre>${escapeHtml(text)}${escapeHtml(suffix)}</pre>`, raw: `${text}${suffix}` };
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(1)} ${units[index]}`;
}

function matchUrl(pattern, url) {
  if (!pattern) return true;
  if (!pattern.includes('*')) return url.includes(pattern);
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '::DSS::')
    .replace(/\*\*/g, '::DS::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DSS::/g, '(.*/)?')
    .replace(/::DS::/g, '.*');
  return new RegExp(`^${source}$`).test(url);
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // fall through to legacy path (non-secure context such as http://192.168.x.x)
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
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
$('#btn-copy-url').addEventListener('click', () => copyText($('#reg-url').textContent));

async function loadDevices() {
  const { list } = await api('/api/devices');
  state.devices = list;
  renderDevices();
  renderPending();
  renderRegisteredDevices();
  renderDeviceSelects();
}

function renderRegisteredDevices() {
  const tbody = $('#registered-tbody');
  if (!tbody) return;
  tbody.innerHTML = state.devices.map((device) => `
    <tr>
      <td><span class="dot ${device.online ? 'online' : 'offline'}"></span><span class="badge ${device.status}">${device.status}</span></td>
      <td>${escapeHtml(device.name)} <small style="color:#64748b">${escapeHtml(device.deviceId)}</small></td>
      <td>${escapeHtml(device.app.name)} ${escapeHtml(device.app.version ?? '')}</td>
      <td>${escapeHtml(device.app.platform)} · ${escapeHtml(device.fingerprint.deviceModel ?? '')}</td>
      <td>${escapeHtml(device.registerSource)}</td>
      <td>${fmtTime(device.lastSeenAt)}</td>
      <td>
        ${device.status === 'pending' ? `<button class="btn small primary" data-approve="${device.deviceId}">审批</button>` : ''}
        ${device.status === 'disabled'
          ? `<button class="btn small primary" data-status="${device.deviceId}" data-value="active">启用</button>`
          : `<button class="btn small warn" data-status="${device.deviceId}" data-value="disabled">禁用</button>`}
        <button class="btn small danger" data-delete="${device.deviceId}">删除</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="7" style="color:#64748b">暂无已注册设备</td></tr>';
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
  const attrs = event.target.dataset;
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

document.addEventListener('click', async (event) => {
  const copyButton = event.target.closest('[data-copy]');
  if (copyButton) {
    await copyText(copyStore.get(copyButton.dataset.copy) ?? '');
    const original = copyButton.textContent;
    copyButton.textContent = '已复制 ✓';
    setTimeout(() => { copyButton.textContent = original; }, 1200);
    return;
  }
  const toggle = event.target.closest('[data-jtoggle]');
  if (toggle) {
    const node = toggle.closest('.json-node');
    const collapsed = node.classList.toggle('collapsed');
    toggle.textContent = collapsed ? '▸' : '▾';
    return;
  }
  const expandButton = event.target.closest('[data-tree-expand]');
  if (expandButton) {
    $$(`#${expandButton.dataset.treeExpand} .json-node`).forEach((node) => {
      node.classList.remove('collapsed');
      const arrow = node.querySelector(':scope > .json-toggle');
      if (arrow) arrow.textContent = '▾';
    });
    return;
  }
  const collapseButton = event.target.closest('[data-tree-collapse]');
  if (collapseButton) {
    $$(`#${collapseButton.dataset.treeCollapse} .json-node`).forEach((node) => {
      node.classList.add('collapsed');
      const arrow = node.querySelector(':scope > .json-toggle');
      if (arrow) arrow.textContent = '▸';
    });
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
  if (state.currentTab === 'mock') renderRulesTable();
  if (state.currentTab === 'sessions' && state.currentDetail) renderDetail(state.currentDetail);
}

function renderRulesTable() {
  $('#mock-tbody').innerHTML = state.rules.map((rule) => `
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
    $('#mock-headers').value = JSON.stringify(rule.response.headers ?? {});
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
    const pending = session.status === null && !session.errorCode;
    const statusClass = pending ? 'status-pending' : session.status === null ? 'status-error' : `status-${String(session.status)[0]}`;
    const statusText = pending ? '…' : session.status ?? session.errorCode ?? 'ERR';
    const selected = session.id === state.selectedId ? 'row-selected' : '';
    const { host, path: pathPart } = splitUrl(session.url);
    return `
    <tr class="session-row ${selected}" data-session="${session.id}">
      <td>${fmtTime(session.createdAt)}</td>
      <td>${escapeHtml(session.deviceName ?? session.deviceId)}</td>
      <td><span class="method ${session.method}">${session.method}</span></td>
      <td class="${statusClass}" title="${pending ? '请求进行中' : ''}">${statusText}</td>
      <td class="cell-ellipsis col-host" title="${escapeHtml(host)}">${escapeHtml(host)}</td>
      <td class="cell-ellipsis col-path" title="${escapeHtml(pathPart)}">${session.mocked ? '<span class="badge mock">MOCK</span> ' : ''}${escapeHtml(pathPart)}</td>
      <td>${session.timing.durationMs}ms</td>
      <td>${session.mocked && session.mockRuleId
        ? `<button class="btn small warn" data-stop-mock="${session.mockRuleId}" data-session-id="${session.id}">停止 Mock</button>`
        : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="8" style="color:#64748b">暂无会话</td></tr>';
  if (state.selectedId) {
    const fresh = list.find((session) => session.id === state.selectedId);
    if (fresh && fresh.updatedAt !== state.currentDetail?.updatedAt) {
      selectSession(state.selectedId, true);
    }
  }
}

$('#sessions-tbody').addEventListener('click', async (event) => {
  const stopButton = event.target.closest('[data-stop-mock]');
  if (stopButton) {
    event.stopPropagation();
    await api(`/api/mock-rules/${stopButton.dataset.stopMock}/toggle`, { method: 'POST', body: {} });
    await loadRules();
    await loadSessions();
    return;
  }
  const row = event.target.closest('[data-session]');
  if (row) await selectSession(row.dataset.session);
});

async function selectSession(id, silent = false) {
  state.selectedId = id;
  const session = await api(`/api/sessions/${id}`);
  state.currentDetail = session;
  if (!silent) state.detailTab = 'request';
  renderDetail(session);
  $$('.session-row').forEach((row) => row.classList.toggle('row-selected', row.dataset.session === id));
}

function toCurl(session) {
  const parts = [`curl -X ${session.method} '${session.url}'`];
  for (const [name, value] of Object.entries(session.requestHeaders ?? {})) {
    parts.push(`  -H '${name}: ${Array.isArray(value) ? value.join(', ') : value}'`);
  }
  const bodyText = session.requestBody?.text;
  if (bodyText) parts.push(`  --data-raw '${bodyText.replace(/'/g, `'\\''`)}'`);
  return parts.join(' \\\n');
}

function renderDetail(session) {
  const paneHidden = (name) => (state.detailTab === name ? '' : 'hidden');
  const queryRows = Object.entries(session.query ?? {}).map(([key, value]) =>
    `<tr><td>${escapeHtml(key)}</td><td>${escapeHtml(Array.isArray(value) ? value.join(', ') : value)}</td></tr>`).join('');
  const requestBodyBlock = renderJsonOrTextBlock(session.requestBody);
  const responseBodyBlock = renderJsonOrTextBlock(session.responseBody);
  const requestHeadersTree = wrappedJsonTree(session.requestHeaders ?? {});
  const responseHeadersTree = wrappedJsonTree(session.responseHeaders ?? {});
  $('#session-detail').innerHTML = `
    <div class="detail-head">
      <div><span class="method ${session.method}">${session.method}</span>
        ${session.mocked ? '<span class="badge mock">MOCK</span>' : ''}
        ${session.errorCode ? `<span class="badge disabled">${escapeHtml(session.errorCode)}</span>` : ''}
      </div>
      <div class="detail-url" title="${escapeHtml(session.url)}">${escapeHtml(session.url)}</div>
      <div class="detail-sub">${escapeHtml(session.deviceName ?? session.deviceId)} · TTFB ${session.timing.ttfbMs}ms · 总耗时 ${session.timing.durationMs}ms · 请求 ${formatBytes(session.requestSize)} · 响应 ${formatBytes(session.responseSize)}</div>
    </div>
    <div class="detail-tabs">
      <button class="dtab ${state.detailTab === 'request' ? 'active' : ''}" data-dtab="request">Request</button>
      <button class="dtab ${state.detailTab === 'response' ? 'active' : ''}" data-dtab="response">Response</button>
      <button class="dtab ${state.detailTab === 'mock' ? 'active' : ''}" data-dtab="mock">Mock</button>
    </div>
    <div class="dtab-pane ${paneHidden('request')}" id="dtab-request">
      <div class="detail-section">
        <div class="section-head">
          <h4>请求链接</h4>
          <div class="actions">
            <button class="btn small" data-copy="${registerCopy(session.url)}">复制 URL</button>
            <button class="btn small" id="btn-copy-curl">复制 cURL</button>
          </div>
        </div>
        <pre>${escapeHtml(session.url)}</pre>
      </div>
      ${detailSection('Query 参数',
        `<table class="data-table">${queryRows || '<tr><td style="color:#64748b">无 query 参数</td></tr>'}</table>`,
        JSON.stringify(session.query ?? {}, null, 2))}
      ${detailSection('请求头', requestHeadersTree.html, JSON.stringify(session.requestHeaders ?? {}, null, 2), { jsonRootId: requestHeadersTree.rootId })}
      ${detailSection(`请求体（${session.requestBody?.type ?? 'none'}${session.requestBody?.truncated ? '，已截断' : ''}）`,
        requestBodyBlock.html, requestBodyBlock.raw, { jsonRootId: requestBodyBlock.jsonRootId })}
    </div>
    <div class="dtab-pane ${paneHidden('response')}" id="dtab-response">
      ${detailSection('响应码', `<pre>${escapeHtml(String(session.status ?? '-'))} ${escapeHtml(session.errorMessage ?? '')}</pre>`,
        `${session.status ?? '-'} ${session.errorMessage ?? ''}`.trim())}
      ${detailSection('响应头', responseHeadersTree.html, JSON.stringify(session.responseHeaders ?? {}, null, 2), { jsonRootId: responseHeadersTree.rootId })}
      ${detailSection(`响应体（${session.responseBody?.type ?? 'none'}${session.responseBody?.truncated ? '，已截断' : ''}）`,
        responseBodyBlock.html, responseBodyBlock.raw, { jsonRootId: responseBodyBlock.jsonRootId })}
    </div>
    <div class="dtab-pane ${paneHidden('mock')}" id="dtab-mock">
      <div class="actions between">
        <h4 style="margin:0">与当前请求相关的 Mock 规则（最多一条启用）</h4>
        <button class="btn primary" id="btn-add-mock">+ 添加 Mock</button>
      </div>
      <table class="data-table" style="margin-top:10px">
        <thead><tr><th>启用</th><th>名称</th><th>范围</th><th>匹配</th><th>命中</th><th>操作</th></tr></thead>
        <tbody id="related-mock-tbody"></tbody>
      </table>
    </div>`;

  $('#btn-copy-curl').addEventListener('click', async () => {
    await copyText(toCurl(session));
    $('#btn-copy-curl').textContent = '已复制 ✓';
    setTimeout(() => { $('#btn-copy-curl').textContent = '复制 cURL'; }, 1500);
  });
  $('#btn-add-mock').addEventListener('click', () => openAddMockDialog(session));
  renderRelatedRules(session);
  $$('.dtab').forEach((button) => button.addEventListener('click', () => {
    state.detailTab = button.dataset.dtab;
    $$('.dtab').forEach((item) => item.classList.toggle('active', item === button));
    $$('.dtab-pane').forEach((pane) => pane.classList.add('hidden'));
    $(`#dtab-${state.detailTab}`).classList.remove('hidden');
  }));
  $(`#dtab-${state.detailTab}`).classList.remove('hidden');
}

function renderRelatedRules(session) {
  const related = state.rules.filter((rule) => {
    const methodOk = !rule.match.method || rule.match.method === session.method;
    return methodOk && matchUrl(rule.match.urlPattern, session.url);
  });
  $('#related-mock-tbody').innerHTML = related.map((rule) => `
    <tr>
      <td><button class="btn small ${rule.enabled ? 'primary' : ''}" data-related-toggle="${rule.id}">${rule.enabled ? '启用中' : '已停用'}</button></td>
      <td>${escapeHtml(rule.name)}</td>
      <td><span class="badge mock">${rule.scope}</span></td>
      <td>${rule.match.method || 'ANY'} ${escapeHtml(rule.match.urlPattern)}</td>
      <td>${rule.hitCount}</td>
      <td><button class="btn small" data-related-edit='${escapeHtml(JSON.stringify(rule))}'>编辑</button></td>
    </tr>`).join('');
  if (!related.length) {
    $('#related-mock-tbody').innerHTML = '<tr><td colspan="6" style="color:#64748b">暂无相关规则，点右上角「添加 Mock」创建</td></tr>';
  }

  $$('[data-related-toggle]').forEach((button) => button.addEventListener('click', async () => {
    const rule = state.rules.find((item) => item.id === button.dataset.relatedToggle);
    if (!rule.enabled && related.some((item) => item.enabled)) {
      if (!confirm('同一请求最多启用一条 Mock，启用后将自动停用当前已启用的规则，是否继续？')) return;
    }
    await api(`/api/mock-rules/${rule.id}/toggle`, {
      method: 'POST',
      body: { context: { url: session.url, method: session.method } },
    });
    await loadRules();
    await loadSessions();
  }));
  $$('[data-related-edit]').forEach((button) => button.addEventListener('click', () => {
    openEditRuleDialog(JSON.parse(button.dataset.relatedEdit), session);
  }));
}

function openAddMockDialog(session) {
  $('#mock-modal-title').textContent = '从会话添加 Mock 规则';
  $('#dlg-rule-id').value = '';
  const sourceHeaders = { ...(session.responseHeaders ?? {}) };
  for (const name of ['content-encoding', 'content-length', 'transfer-encoding', 'cache-control', 'expires', 'etag', 'age', 'last-modified', 'pragma']) {
    delete sourceHeaders[name];
  }
  if (!Object.keys(sourceHeaders).length) sourceHeaders['content-type'] = 'application/json';
  $('#dlg-name').value = `Mock · ${session.method} ${session.path}`;
  $('#dlg-scope').value = 'device';
  $('#dlg-app-name').value = '';
  $('#dlg-app-wrap').classList.add('hidden');
  $('#dlg-method').value = session.method;
  $('#dlg-url').value = session.url;
  $('#dlg-status').value = session.status ?? 200;
  $('#dlg-headers').value = JSON.stringify(sourceHeaders, null, 2);
  $('#dlg-body').value = prettyJson(session.responseBody?.text ?? '') || session.responseBody?.base64 || '';
  $('#dlg-delay').value = 0;
  $('#mock-modal').classList.remove('hidden');
}

function openEditRuleDialog(rule, session) {
  $('#mock-modal-title').textContent = '编辑 Mock 规则';
  $('#dlg-rule-id').value = rule.id;
  $('#dlg-name').value = rule.name;
  $('#dlg-scope').value = rule.scope;
  $('#dlg-app-name').value = rule.appName ?? '';
  $('#dlg-app-wrap').classList.toggle('hidden', rule.scope !== 'app');
  $('#dlg-method').value = rule.match.method ?? session.method;
  $('#dlg-url').value = rule.match.urlPattern;
  $('#dlg-status').value = rule.response.status;
  const headers = { ...(rule.response.headers ?? {}) };
  for (const name of ['content-encoding', 'content-length', 'transfer-encoding', 'cache-control', 'expires', 'etag', 'age', 'last-modified', 'pragma']) {
    delete headers[name];
  }
  $('#dlg-headers').value = JSON.stringify(headers, null, 2);
  $('#dlg-body').value = rule.response.body ?? '';
  $('#dlg-delay').value = rule.response.delayMs ?? 0;
  $('#mock-modal').classList.remove('hidden');
}

$('#dlg-scope').addEventListener('change', () => {
  $('#dlg-app-wrap').classList.toggle('hidden', $('#dlg-scope').value !== 'app');
});

$('#mock-modal-close').addEventListener('click', () => $('#mock-modal').classList.add('hidden'));
$('#mock-modal-cancel').addEventListener('click', () => $('#mock-modal').classList.add('hidden'));
$('#mock-modal').addEventListener('click', (event) => {
  if (event.target.id === 'mock-modal') $('#mock-modal').classList.add('hidden');
});

$('#mock-modal-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const session = state.currentDetail;
  const scope = $('#dlg-scope').value;
  const payload = {
    name: $('#dlg-name').value,
    scope,
    appName: scope === 'app' ? $('#dlg-app-name').value : undefined,
    deviceId: scope === 'device' ? session.deviceId : undefined,
    match: { method: $('#dlg-method').value, urlPattern: $('#dlg-url').value },
    response: {
      status: Number($('#dlg-status').value),
      headers: JSON.parse($('#dlg-headers').value || '{}'),
      body: $('#dlg-body').value,
      delayMs: Number($('#dlg-delay').value || 0),
    },
  };
  const ruleId = $('#dlg-rule-id').value;
  if (ruleId) {
    await api(`/api/mock-rules/${ruleId}`, { method: 'PATCH', body: payload });
  } else {
    await api('/api/mock-rules', { method: 'POST', body: { ...payload, enabled: true } });
  }
  $('#mock-modal').classList.add('hidden');
  await loadRules();
  await loadSessions();
});

['filter-device', 'filter-method', 'filter-status', 'filter-keyword', 'filter-mocked'].forEach((id) => {
  $('#' + id).addEventListener('change', loadSessions);
});
$('#filter-keyword').addEventListener('input', debounce(loadSessions, 300));
$('#btn-refresh').addEventListener('click', loadSessions);
$('#btn-clear-sessions').addEventListener('click', async () => {
  if (!confirm('清空当前内存中的全部会话？')) return;
  await api('/api/sessions', { method: 'DELETE' });
  state.selectedId = null;
  state.currentDetail = null;
  $('#session-detail').innerHTML = '<div class="empty-tip">点击左侧会话查看详情</div>';
  await loadSessions();
});
$('#live-pause').addEventListener('change', (event) => { state.livePaused = event.target.checked; });

function debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

async function refreshAll() {
  const jobs = [loadDevices(), loadRules()];
  if (state.currentTab === 'register') jobs.unshift(loadRegisterCode());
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
