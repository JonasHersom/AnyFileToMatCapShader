import { defineConfig } from 'vite';

// './' makes every url in dist/ relative, so the site works from any sub-folder of the server
// (e.g. https://server/~username/project/) without changing this file.
const BASE_PATH = './';

// The converter (ffmpeg and friends, see src/imageSource/convertAdapter.js) works best when the
// page is cross-origin isolated. Everything the app loads is same-origin, so this costs nothing.
// A production server should send the same two headers (see README).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  base: BASE_PATH,
  root: '.',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // public/ (models, matcaps, lib, convert) is copied to dist/ as it is
    rollupOptions: {
      input: 'index.html',
    },
  },
  server: {
    port: 3000,
    open: true,
    headers: isolationHeaders,
    // src/convert/ is a separate project with its own node_modules, it is built by
    // scripts/build-convert.mjs and loaded from public/convert/, never by this dev server
    watch: { ignored: ['**/src/convert/**'] },
  },
  preview: { headers: isolationHeaders },
});