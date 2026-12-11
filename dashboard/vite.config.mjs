// لوحة المشرف: تطبيق Node/Vite مستقل. يُبنى إلى app/dashboard كي يخدمه نفس العامل الثابت.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/dashboard/',
  build: {
    outDir: fileURLToPath(new URL('../app/dashboard', import.meta.url)),
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false
  }
});
