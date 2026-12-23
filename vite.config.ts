import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import {defineConfig, type Plugin, type ResolvedConfig} from 'vite';

function formatUtcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

function stampSwCacheName(): Plugin {
  let rootDir = process.cwd();
  let outDir = 'dist';

  return {
    name: 'stamp-sw-cache-name',
    apply: 'build',
    configResolved(resolvedConfig: ResolvedConfig) {
      rootDir = resolvedConfig.root || process.cwd();
      outDir = resolvedConfig.build?.outDir || 'dist';
    },
    closeBundle() {
      const swPath = path.resolve(rootDir, outDir, 'sw.js');
      if (!fs.existsSync(swPath)) {
        throw new Error(`[stampSwCacheName] Built service worker not found at: ${swPath}`);
      }

      const original = fs.readFileSync(swPath, 'utf8');
      const cacheNameRegex = /^(\s*const\s+CACHE_NAME\s*=\s*)(['"])[^'"]+\2(\s*;?)/m;
      if (!cacheNameRegex.test(original)) {
        throw new Error(`[stampSwCacheName] CACHE_NAME definition not found in: ${swPath}`);
      }

      const stampedName = `preplingo-ticari-${formatUtcStamp(new Date())}`;
      const updated = original.replace(cacheNameRegex, `$1'${stampedName}'$3`);
      fs.writeFileSync(swPath, updated, 'utf8');
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), stampSwCacheName()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
