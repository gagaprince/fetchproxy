'use strict';

const path = require('node:path');

const PLUGIN_NAME = 'FetchProxyWebpackPlugin';
const VIRTUAL_REQUEST = '@fetchproxy/virtual-entry';

const here = __dirname;
const ENTRY_RESOURCE = path.join(here, 'virtual-entry.js');
const LOADER_PATH = path.join(here, 'loader.cjs');

class FetchProxyWebpackPlugin {
  constructor(options = {}) {
    this.options = { floatingBall: true, ...options };
  }

  apply(compiler) {
    // 与 Vite 插件一致，只在开发模式注入，生产构建零残留
    if (compiler.options.mode === 'production') return;

    const webpack = compiler.webpack;
    new webpack.EntryPlugin(
      compiler.options.context,
      VIRTUAL_REQUEST,
      { name: 'fetchproxy-init' },
    ).apply(compiler);

    compiler.hooks.normalModuleFactory.tap(PLUGIN_NAME, (factory) => {
      factory.hooks.beforeResolve.tap(PLUGIN_NAME, (resolveData) => {
        if (resolveData.request === VIRTUAL_REQUEST) {
          resolveData.request = ENTRY_RESOURCE;
        }
      });

      factory.hooks.afterResolve.tap(PLUGIN_NAME, (resolveData) => {
        if (resolveData.createData && resolveData.createData.resource === ENTRY_RESOURCE) {
          resolveData.createData.loaders = [
            ...(resolveData.createData.loaders || []),
            { loader: LOADER_PATH, options: { config: this.options } },
          ];
        }
      });
    });
  }
}

module.exports = FetchProxyWebpackPlugin;
module.exports.FetchProxyWebpackPlugin = FetchProxyWebpackPlugin;
module.exports.default = FetchProxyWebpackPlugin;
