import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5173, strictPort: false, host: '127.0.0.1' },
  build: {
    // The browsers the game has always been built for (Vite 5's old default, 'modules').
    // Vite 8 defaults to a newer set (Chrome 111, Safari 16.4) and would then write the
    // phone-width media queries in range syntax, which Safari before 16.4 cannot read.
    // https://vite.dev/config/build-options#build-target
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    chunkSizeWarningLimit: 1500,
  },
});
