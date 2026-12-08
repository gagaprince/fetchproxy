const VIRTUAL_ID = 'virtual:fetchproxy-init';
const RESOLVED_ID = `\0${VIRTUAL_ID}`;

export function fetchProxy(options = {}) {
  const config = { floatingBall: true, ...options };
  return {
    name: 'fetchproxy-vite-plugin',
    apply: 'serve',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      return [
        `import { createFetchProxy } from '@fetchproxy/sdk-web';`,
        `const fp = createFetchProxy(${JSON.stringify(config)});`,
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

export default fetchProxy;
