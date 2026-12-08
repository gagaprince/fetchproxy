import { matchUrl } from '@fetch-tools/fetchproxy-shared';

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

  relatedRules(rules, url, method) {
    const upperMethod = (method ?? '').toUpperCase();
    return rules.filter((rule) => {
      const methodMatch = !rule.match.method || rule.match.method.toUpperCase() === upperMethod;
      return methodMatch && matchUrl(rule.match.urlPattern, url);
    });
  }

  disableOthers(keepRule, context) {
    if (!context?.url) return [];
    const disabled = [];
    const candidates = this.store.listMockRules().filter((rule) => rule.enabled && rule.id !== keepRule.id);
    for (const rule of this.relatedRules(candidates, context.url, context.method)) {
      this.store.updateMockRule(rule.id, { enabled: false });
      disabled.push(rule.id);
    }
    return disabled;
  }
}
