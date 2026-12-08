export class MemorySessionStore {
  constructor(maxSessions = 5000) {
    this.maxSessions = maxSessions;
    this.sessions = [];
  }

  create(session) {
    this.sessions.push(session);
    if (this.sessions.length > this.maxSessions) {
      this.sessions.splice(0, this.sessions.length - this.maxSessions);
    }
  }

  update(id, patch) {
    const index = this.sessions.findIndex((session) => session.id === id);
    if (index === -1) return null;
    this.sessions[index] = { ...this.sessions[index], ...patch, updatedAt: Date.now() };
    return this.sessions[index];
  }

  get(id) {
    return this.sessions.find((session) => session.id === id) ?? null;
  }

  query(filter = {}, page = {}) {
    const pageSize = Math.min(page.pageSize ?? 50, 200);
    const pageIndex = page.page ?? 1;
    let list = [...this.sessions];
    if (filter.deviceId) list = list.filter((session) => session.deviceId === filter.deviceId);
    if (filter.method) list = list.filter((session) => session.method === filter.method.toUpperCase());
    if (filter.host) list = list.filter((session) => session.host.includes(filter.host));
    if (filter.status !== undefined && filter.status !== '') {
      if (filter.status === 'error') {
        list = list.filter((session) => session.status === null);
      } else {
        list = list.filter((session) => String(session.status).startsWith(String(filter.status)));
      }
    }
    if (filter.keyword) {
      const keyword = filter.keyword.toLowerCase();
      list = list.filter((session) => session.url.toLowerCase().includes(keyword));
    }
    if (filter.mocked !== undefined) list = list.filter((session) => Boolean(session.mocked) === Boolean(filter.mocked));
    if (filter.from) list = list.filter((session) => session.createdAt >= Number(filter.from));
    if (filter.to) list = list.filter((session) => session.createdAt <= Number(filter.to));
    list.sort((a, b) => b.createdAt - a.createdAt);
    const total = list.length;
    const start = (pageIndex - 1) * pageSize;
    return { list: list.slice(start, start + pageSize), total };
  }

  clear(deviceId) {
    if (deviceId) {
      this.sessions = this.sessions.filter((session) => session.deviceId !== deviceId);
    } else {
      this.sessions = [];
    }
  }
}
