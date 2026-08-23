/**
 * Single-file build.
 *
 * Emits the entire application — markup, styles, app bundle and the inlined
 * simulation worker — as one self-contained `dist-single/index.html` with no
 * external requests at all. That makes it publishable anywhere a lone HTML file
 * can be served, including hosts with a strict content-security policy, so the
 * tool can be handed to someone who cannot run a dev server.
 *
 *   npx vite build --config vite.config.singlefile.ts
 */

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    target: 'es2022',
    outDir: 'dist-single',
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    reportCompressedSize: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
