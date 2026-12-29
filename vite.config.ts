import { defineConfig } from 'vite'

export default defineConfig({
  root: '.',
  base: '',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    sourcemap: false,
    minify: 'esbuild',
    target: 'es2020',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: 'index.html',
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
  },
  optimizeDeps: {
    include: [
      'codemirror',
      '@codemirror/basic-setup',
      '@codemirror/lang-markdown',
      '@codemirror/view',
      '@codemirror/state',
      '@codemirror/commands',
      '@codemirror/search',
      'markdown-it',
      'dompurify',
    ],
  },
})
