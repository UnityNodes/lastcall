import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const page = (n) => resolve(import.meta.dirname, n);

export default defineConfig({
  server: { port: 5173 },
  build: {
    rollupOptions: {
      external: (id) => id === 'three' || id.startsWith('three/'),
      input: {
        index: page('index.html'),
        trade: page('trade.html'),
        perp: page('perp.html'),
        earn: page('earn.html'),
        portfolio: page('portfolio.html'),
        faucet: page('faucet.html'),
        docs: page('docs.html'),
      },
    },
  },
});
