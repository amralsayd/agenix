import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';
import { translateTexts } from './i18n-plugin.js';

export default defineConfig({
  plugins: [translateTexts(), react()],
  resolve: { alias: { '@domain': path.resolve(import.meta.dirname, '../project/src/domain') } },
  build: { target: 'es2022' },
});
