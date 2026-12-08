import { defineConfig } from 'vite';
import { fetchProxy } from '@fetchproxy/plugin-vite';

export default defineConfig({
  plugins: [
    fetchProxy({
      platform: 'http://localhost:8200',
      app: { name: 'web-demo', platform: 'web', version: '0.1.0' },
      include: ['**/jsonplaceholder.typicode.com/**', '**/localhost:9100/**'],
    }),
  ],
});
