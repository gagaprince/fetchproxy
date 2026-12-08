'use strict';

const sdkEntry = require.resolve('@fetchproxy/sdk-web');

module.exports = function fetchProxyVirtualLoader() {
  const options = this.getOptions();
  const config = options.config || {};
  return [
    `import { createFetchProxy } from ${JSON.stringify(sdkEntry)};`,
    `const fp = createFetchProxy(${JSON.stringify(config)});`,
    'fp.install();',
    'export default fp;',
    '',
  ].join('\n');
};
