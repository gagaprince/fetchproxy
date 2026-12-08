'use strict';

const sdkEntry = require.resolve('@fetch-tools/fetchproxy-sdk-web');

module.exports = function fetchToolsVirtualLoader() {
  const options = this.getOptions();
  const config = options.config || {};
  return [
    `import { createFetchTools } from ${JSON.stringify(sdkEntry)};`,
    `const fp = createFetchTools(${JSON.stringify(config)});`,
    'fp.install();',
    'export default fp;',
    '',
  ].join('\n');
};
