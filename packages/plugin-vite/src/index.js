export function fetchProxy(options) {
  const config = { floatingBall: true, ...options };
  return {
    name: 'fetchproxy-vite-plugin',
    apply: 'serve',
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          attrs: { type: 'module' },
          children: `
            import { createFetchProxy } from '@fetchproxy/sdk-web';
            const fp = createFetchProxy(${JSON.stringify(config)});
            fp.install();
          `,
        },
      ];
    },
  };
}

export default fetchProxy;
