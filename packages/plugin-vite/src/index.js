const VIRTUAL_ID = 'virtual:fetch-tools-init';
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

export function fetchTools(options = {}) {
  const config = { floatingBall: true, ...options };
  return {
    name: 'fetch-tools-vite-plugin',
    apply: 'serve',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      return [
        `import { createFetchTools } from '@fetch-tools/fetchproxy-sdk-web';`,
        `const fp = createFetchTools(${JSON.stringify(config)});`,
        `fp.install();`,
      ].join('\n');
    },
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          attrs: { type: 'module', src: `/@id/${VIRTUAL_ID}` },
          injectTo: 'head',
        },
      ];
    },
  };
}

export default fetchTools;
