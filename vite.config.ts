import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      target: 'es2022',
      modulePreload: false,
    },
    optimizeDeps: {
      include: [
        'react',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-dom',
        'react-dom/client',
        'lucide-react',
        'react-markdown',
        'remark-gfm',
      ],
    },
    server: {
      fs: { strict: true, deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/data/**', '**/encrypted_vault/**', '**/shadow-admin-auth.json'] },
      allowedHosts: [
        'localhost',
        '127.0.0.1',
        '::1',
        '.run.app',
        '.usercontent.goog',
        '.googleusercontent.com',
        'aistudio.google.com',
        ...((process.env.ALLOWED_HOSTS ?? '')
          .split(',')
          .map((host) => host.trim())
          .filter(Boolean)),
      ],
      hmr: process.env.ENABLE_HMR === 'true',
      ws: process.env.ENABLE_HMR === 'true' ? undefined : (false as const),
      watch:
        process.env.ENABLE_HMR === 'true'
          ? {
              ignored: [
                '**/data/**',
                '**/.git/**',
                '**/node_modules/**',
              ],
            }
          : null,
    },
  };
});
