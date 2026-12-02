import { defineConfig } from 'astro/config';

// HTML estático. Nada se incrusta en línea (ni estilos ni scripts) para poder usar una
// CSP estricta: todo sale como archivo propio con hash y caché de un año.
export default defineConfig({
  site: 'https://voidarcadecy.com',
  srcDir: './web',
  publicDir: './public',
  outDir: './dist',
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'never', assets: 'assets' },
  vite: { build: { assetsInlineLimit: 0 } },
});
