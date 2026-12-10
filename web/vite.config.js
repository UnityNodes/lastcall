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
        spot: page('spot.html'),
        perps: page('perps.html'),
        earn: page('earn.html'),
        portfolio: page('portfolio.html'),
        faucet: page('faucet.html'),
        docs: page('docs.html'),
        demo: page('demo.html'),
      },
    },
  },
});
