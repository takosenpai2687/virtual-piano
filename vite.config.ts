import { pianoPacks } from './scripts/piano-packs';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'path';

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue(), pianoPacks()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  }
});
