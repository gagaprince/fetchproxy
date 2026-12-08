import { matchUrl } from '@fetchproxy/shared';

export class MockEngine {
  constructor(store) {
    this.store = store;
  }

  match(device, envelope) {
    const rules = this.store.listMockRules().filter((rule) => rule.enabled);
    const scoped = rules.filter((rule) => {
      if (rule.scope === 'device') return rule.deviceId === device.deviceId;
      if (rule.scope === 'app') return rule.appName === device.app.name;
      return true;
    });
    const order = { device: 0, app: 1, global: 2 };
    scoped.sort((a, b) => order[a.scope] - order[b.scope] || b.updatedAt - a.updatedAt);

    for (const rule of scoped) {
      const methodMatch = !rule.match.method || rule.match.method.toUpperCase() === envelope.method.toUpperCase();
      const urlMatch = matchUrl(rule.match.urlPattern, envelope.url);
      if (methodMatch && urlMatch) return rule;
    }
    return null;
  }

  recordHit(rule) {
    this.store.updateMockRule(rule.id, {
      hitCount: rule.hitCount + 1,
      lastHitAt: Date.now(),
    });
  }
}
