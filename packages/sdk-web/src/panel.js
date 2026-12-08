const STORAGE_KEY = 'fetchproxy:identity';

export function loadIdentity() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

export function saveIdentity(identity) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
}

export function clearIdentity() {
  localStorage.removeItem(STORAGE_KEY);
}

export function mountPanel(controller) {
  const host = document.createElement('div');
  host.id = 'fetchproxy-host';
  host.style.all = 'initial';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif; }
      .ball { position: fixed; right: 18px; bottom: 90px; width: 44px; height: 44px; border-radius: 50%;
        background: #2563eb; color: #fff; display: flex; align-items: center; justify-content: center;
        cursor: pointer; z-index: 2147483646; box-shadow: 0 4px 14px rgba(0,0,0,.3); font-size: 18px; }
      .panel { position: fixed; right: 18px; bottom: 144px; width: 330px; max-height: 70vh; overflow: auto;
        background: #1e293b; color: #e2e8f0; border: 1px solid #475569; border-radius: 10px; padding: 16px;
        z-index: 2147483647; font-size: 12px; display: none; }
      .panel.open { display: block; }
      h4 { margin: 0 0 10px; font-size: 13px; }
      label { display: block; margin: 8px 0; color: #94a3b8; }
      input, textarea, select { width: 100%; margin-top: 4px; background: #0f172a; border: 1px solid #475569;
        color: #e2e8f0; border-radius: 6px; padding: 7px; font-size: 12px; }
      .row { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
      button { background: #2563eb; color: #fff; border: none; border-radius: 6px; padding: 7px 12px; cursor: pointer; font-size: 12px; }
      button.ghost { background: #334155; }
      .status { padding: 8px 10px; border-radius: 6px; margin-bottom: 10px; line-height: 1.5; }
      .s-idle { background: #334155; } .s-connecting { background: #713f12; color: #fde047; }
      .s-active { background: #14532d; color: #86efac; } .s-pending { background: #713f12; color: #fde047; }
      .s-error { background: #7f1d1d; color: #fca5a5; }
      code { color: #7dd3fc; word-break: break-all; }
    </style>
    <div class="ball" id="fp-ball">⚡</div>
    <div class="panel" id="fp-panel">
      <h4>FetchProxy 抓包配置</h4>
      <div class="status s-idle" id="fp-status">未配置</div>
      <label>平台地址<input id="fp-platform" placeholder="192.168.1.20:8200" /></label>
      <label>注册码（可选，扫码获得）<input id="fp-code" placeholder="rc_xxx，留空则手动注册待审批" /></label>
      <div class="row">
        <button id="fp-connect">连接并注册</button>
        <button class="ghost" id="fp-reregister">重新注册</button>
        <button class="ghost" id="fp-dashboard">打开看板</button>
      </div>
      <label>抓包总开关<select id="fp-enabled"><option value="true">开启</option><option value="false">关闭</option></select></label>
      <label>include（每行一个通配符）<textarea id="fp-include" rows="2" placeholder="**/api/**"></textarea></label>
      <label>exclude（每行一个通配符）<textarea id="fp-exclude" rows="2" placeholder="**/ping"></textarea></label>
      <div id="fp-meta" style="margin-top:8px;color:#64748b"></div>
    </div>`;
  document.documentElement.appendChild(host);

  const $ = (id) => shadow.getElementById(id);
  const ball = $('fp-ball');
  const panel = $('fp-panel');
  ball.addEventListener('click', () => panel.classList.toggle('open'));

  const render = (state) => {
    const map = {
      idle: ['s-idle', '未配置'],
      registering: ['s-connecting', '注册中...'],
      active: ['s-active', `已连接：${state.name ?? ''}（${state.deviceId ?? ''}）`],
      pending: ['s-pending', '待审批：请在平台看板「注册中心」审批，期间请求直连'],
      disabled: ['s-error', '设备已被禁用，请在看板处理'],
      error: ['s-error', `连接失败，业务请求直连（降级 ${state.failoverCount ?? 0} 次）`],
    };
    const [className, text] = map[state.status] ?? map.idle;
    const status = $('fp-status');
    status.className = `status ${className}`;
    status.textContent = text;
    $('fp-meta').innerHTML = state.deviceId ? `deviceId：<code>${state.deviceId}</code><br>平台：<code>${state.platform ?? ''}</code>` : '';
    $('fp-enabled').value = String(state.enabled ?? true);
    $('fp-include').value = (state.include ?? []).join('\n');
    $('fp-exclude').value = (state.exclude ?? []).join('\n');
  };

  $('fp-connect').addEventListener('click', () => controller.connect(normalizePlatform($('fp-platform').value), $('fp-code').value || undefined));
  $('fp-reregister').addEventListener('click', () => controller.reregister());
  $('fp-dashboard').addEventListener('click', () => {
    const platform = controller.getState().platform;
    if (platform) window.open(platform, '_blank');
  });
  $('fp-enabled').addEventListener('change', (event) => controller.setEnabled(event.target.value === 'true'));
  $('fp-include').addEventListener('change', (event) => controller.setRules('include', event.target.value.split('\n').map((s) => s.trim()).filter(Boolean)));
  $('fp-exclude').addEventListener('change', (event) => controller.setRules('exclude', event.target.value.split('\n').map((s) => s.trim()).filter(Boolean)));

  const identity = controller.getState();
  if (identity.platform) $('fp-platform').value = identity.platform;
  render(identity);
  controller.onStateChange(render);
  return { render };
}

function normalizePlatform(input) {
  const value = input.trim();
  if (!value) return '';
  if (/^https?:\/\//.test(value)) return value.replace(/\/$/, '');
  return `http://${value}`.replace(/\/$/, '');
}
