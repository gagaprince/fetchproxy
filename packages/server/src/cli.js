import path from 'node:path';
import fs from 'node:fs';
import { createServer } from './server.js';
import { loadConfig, localIpAddresses } from './config.js';
import { createPersistentStore } from './persistent-store.js';

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return flags;
}

export async function runCli(argv = process.argv.slice(2)) {
  const [command = 'start', ...rest] = argv;
  const flags = parseFlags(rest);

  if (command === '--version' || command === '-v') {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(pkg.version);
    return;
  }

  if (command === 'start') {
    const fileConfig = flags.config ? await loadConfig(flags.config) : {};
    const server = await createServer({
      ...fileConfig,
      ...(flags.port ? { port: Number(flags.port) } : {}),
      ...(flags.host ? { host: flags.host } : {}),
      dataDir: path.resolve(flags['data-dir'] ?? fileConfig.dataDir ?? '.fetch-tools'),
    });
    const { port, host } = server.config;
    const addresses = localIpAddresses();
    console.log('');
    console.log('  FetchTools 抓包平台已启动（仅限开发 / 测试环境使用）');
    console.log(`  本机看板:  http://localhost:${port}`);
    for (const ip of addresses) console.log(`  局域网:    http://${ip}:${port}`);
    console.log(`  监听:      ${host}:${port}`);
    console.log(`  数据目录:  ${path.resolve(server.config.dataDir)}`);
    console.log('');
    const shutdown = async () => {
      const forceExit = setTimeout(() => process.exit(0), 3000);
      forceExit.unref();
      try {
        await server.close();
      } finally {
        clearTimeout(forceExit);
        process.exit(0);
      }
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  const dataDir = path.resolve(flags['data-dir'] ?? '.fetch-tools');
  const store = await createPersistentStore(dataDir);

  if (command === 'device') {
    const [sub, deviceId] = rest;
    if (sub === 'list') {
      for (const device of store.listDevices(flags)) {
        console.log(`${device.deviceId}\t${device.status}\t${device.app.platform}\t${device.name}`);
      }
    } else if (sub === 'approve' || sub === 'disable' || sub === 'remove') {
      if (sub === 'remove') {
        store.removeDevices([deviceId]);
      } else {
        store.updateDevice(deviceId, { status: sub === 'approve' ? 'active' : 'disabled' });
      }
      console.log('done');
    } else {
      console.log('usage: fetch-tools device list|approve|disable|remove [deviceId]');
    }
  } else if (command === 'qrcode') {
    const record = store.getRegisterCode();
    console.log(`register code: ${record.code}`);
    console.log(`register url:  /register?code=${record.code}（在看板「注册中心」查看二维码）`);
  } else {
    console.log('usage: fetch-tools start [--port 8200] [--host 0.0.0.0] [--config file]');
  }
  store.close();
}
