import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

const EXCLUDED_PRECACHE_PATTERNS = [
  'vendor-excel',
  'vendor-pdf',
  'html2canvas',
  'index.es',
  'purify.es',
];

function isExternalAssetUrl(assetPath: string): boolean {
  const lower = assetPath.toLowerCase();
  return lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('//');
}

function getPrecacheExclusionReason(assetPath: string): string | null {
  const lower = assetPath.toLowerCase();
  if (/\.gs([^a-z0-9]|$)/i.test(lower)) {
    return 'cocok dengan pola eksklusi file Google Apps Script (/.gs/)';
  }
  const matchedPattern = EXCLUDED_PRECACHE_PATTERNS.find((pattern) => lower.includes(pattern));
  if (matchedPattern) {
    return `cocok dengan EXCLUDED_PRECACHE_PATTERNS ("${matchedPattern}")`;
  }
  return null;
}

interface MissingStaticDep {
  entryChunk: string;
  dependency: string;
  importerChain: string[];
  reason: string;
}

function precacheCoreShellPlugin(): Plugin {
  let outDir = 'dist';
  let coreShellAssets: string[] = [];
  let fieldViewAssets: string[] = [];
  let requiredLocalAssets: Array<{ entryChunk: string; assetPath: string; importerChain: string[] }> = [];

  return {
    name: 'ams-precache-core-shell',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir || 'dist');
    },
    generateBundle(_options, bundle) {
      const collected = new Set<string>();
      const requiredEntries: Array<{ entryChunk: string; assetPath: string; importerChain: string[] }> = [];
      const missingDeps: MissingStaticDep[] = [];

      const entryChunks = Object.entries(bundle).filter(
        ([, item]) => item.type === 'chunk' && item.isEntry
      );
      if (entryChunks.length === 0) {
        this.error('NW-01/NW-09: Tidak ditemukan entry chunk pada bundle produksi.');
      }

      for (const [entryFileName, entryItem] of entryChunks) {
        if (entryItem.type !== 'chunk') continue;
        const visited = new Set<string>();

        const visitChunk = (fileName: string, chain: string[]) => {
          if (!fileName || isExternalAssetUrl(fileName)) return;
          if (visited.has(fileName)) return;
          const item = bundle[fileName];
          if (!item || item.type !== 'chunk') {
            missingDeps.push({
              entryChunk: entryItem.fileName,
              dependency: fileName,
              importerChain: chain,
              reason: 'static import lokal tidak ditemukan di objek bundle',
            });
            return;
          }
          visited.add(fileName);

          const chunkPath = `/${item.fileName.replace(/^\/+/, '')}`;
          const nextChain = [...chain, item.fileName];
          const exclusionReason = getPrecacheExclusionReason(chunkPath);
          if (exclusionReason) {
            missingDeps.push({
              entryChunk: entryItem.fileName,
              dependency: chunkPath,
              importerChain: nextChain,
              reason: exclusionReason,
            });
          } else {
            collected.add(chunkPath);
            requiredEntries.push({
              entryChunk: entryItem.fileName,
              assetPath: chunkPath,
              importerChain: nextChain,
            });
          }

          const importedCss = item.viteMetadata?.importedCss;
          if (importedCss) {
            for (const cssFile of importedCss) {
              if (isExternalAssetUrl(cssFile)) continue;
              const cssPath = `/${cssFile.replace(/^\/+/, '')}`;
              if (!bundle[cssFile]) {
                missingDeps.push({
                  entryChunk: entryItem.fileName,
                  dependency: cssPath,
                  importerChain: [...nextChain, cssFile],
                  reason: 'CSS yang direferensikan viteMetadata.importedCss tidak ditemukan di bundle',
                });
                continue;
              }
              const cssExclusionReason = getPrecacheExclusionReason(cssPath);
              if (cssExclusionReason) {
                missingDeps.push({
                  entryChunk: entryItem.fileName,
                  dependency: cssPath,
                  importerChain: [...nextChain, cssFile],
                  reason: cssExclusionReason,
                });
                continue;
              }
              collected.add(cssPath);
              requiredEntries.push({
                entryChunk: entryItem.fileName,
                assetPath: cssPath,
                importerChain: [...nextChain, cssFile],
              });
            }
          }

          // Hanya telusuri transitive static imports (bukan dynamicImports) agar lazy chunk berat tetap tidak masuk precache.
          for (const importedFile of item.imports) {
            visitChunk(importedFile, nextChain);
          }
        };

        visitChunk(entryFileName, []);
      }

      if (missingDeps.length > 0) {
        const details = missingDeps
          .map(
            (m) =>
              `- Entry: ${m.entryChunk}\n  Dependency: ${m.dependency}\n  Rantai impor: ${m.importerChain.join(' -> ')}\n  Alasan: ${m.reason}`
          )
          .join('\n');
        this.error(
          `[precacheCoreShellPlugin] Build digagalkan: ditemukan ${missingDeps.length} static dependency lokal entrypoint yang tidak tercakup CORE_SHELL_ASSETS:\n${details}`
        );
      }

      const FIELD_VIEW_NAMES = [
        'DashboardView',
        'InputMeterView',
        'PembayaranView',
        'DataPelangganView',
      ];
      const fieldCollected = new Set<string>();
      const visitFieldChunk = (fileName: string) => {
        if (!fileName || isExternalAssetUrl(fileName)) return;
        const item = bundle[fileName];
        if (!item || item.type !== 'chunk') return;
        const chunkPath = `/${item.fileName.replace(/^\/+/, '')}`;
        if (getPrecacheExclusionReason(chunkPath)) return;
        if (fieldCollected.has(chunkPath) || collected.has(chunkPath)) return;
        fieldCollected.add(chunkPath);
        const importedCss = item.viteMetadata?.importedCss;
        if (importedCss) {
          for (const cssFile of importedCss) {
            if (isExternalAssetUrl(cssFile)) continue;
            const cssPath = `/${cssFile.replace(/^\/+/, '')}`;
            if (bundle[cssFile] && !getPrecacheExclusionReason(cssPath) && !collected.has(cssPath)) {
              fieldCollected.add(cssPath);
            }
          }
        }
        for (const importedFile of item.imports) {
          visitFieldChunk(importedFile);
        }
      };
      for (const [chunkFile, item] of Object.entries(bundle)) {
        if (item.type !== 'chunk') continue;
        if (FIELD_VIEW_NAMES.some((name) => item.name === name || chunkFile.includes(`/${name}-`))) {
          visitFieldChunk(chunkFile);
        }
      }

      requiredLocalAssets = requiredEntries;
      coreShellAssets = Array.from(collected).sort();
      fieldViewAssets = Array.from(fieldCollected).sort();
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) {
        this.error(`[precacheCoreShellPlugin] File Service Worker tidak ditemukan di ${swPath}`);
      }

      const swSource = fs.readFileSync(swPath, 'utf8');
      const placeholder = '/*__PRECACHE_CORE__*/[]';
      if (!swSource.includes(placeholder)) {
        this.error(`[precacheCoreShellPlugin] Placeholder ${placeholder} tidak ditemukan di ${swPath}`);
      }

      const missingOnDisk = requiredLocalAssets.filter((entry) => {
        const diskPath = path.join(outDir, entry.assetPath.replace(/^\/+/, ''));
        return !fs.existsSync(diskPath);
      });
      if (missingOnDisk.length > 0) {
        const details = missingOnDisk
          .map(
            (m) =>
              `- Entry: ${m.entryChunk}\n  Dependency: ${m.assetPath}\n  Rantai impor: ${m.importerChain.join(' -> ')}\n  Alasan: file tidak ditemukan di outDir (${outDir})`
          )
          .join('\n');
        this.error(
          `[precacheCoreShellPlugin] Build digagalkan: static dependency tidak ditemukan di hasil build:\n${details}`
        );
      }

      const injectedAssets = Array.from(new Set(coreShellAssets)).sort();
      const missingInList = requiredLocalAssets.filter((e) => !injectedAssets.includes(e.assetPath));
      if (missingInList.length > 0) {
        const details = missingInList
          .map(
            (m) =>
              `- Entry: ${m.entryChunk}\n  Dependency: ${m.assetPath}\n  Rantai impor: ${m.importerChain.join(' -> ')}\n  Alasan: tidak tercantum di CORE_SHELL_ASSETS`
          )
          .join('\n');
        this.error(
          `[precacheCoreShellPlugin] Build digagalkan: daftar CORE_SHELL_ASSETS tidak lengkap:\n${details}`
        );
      }

      const fieldPlaceholder = '/*__PRECACHE_FIELD__*/[]';
      if (!swSource.includes(fieldPlaceholder)) {
        this.error(`[precacheCoreShellPlugin] Placeholder ${fieldPlaceholder} tidak ditemukan di ${swPath}`);
      }

      const injected = swSource
        .replace(placeholder, JSON.stringify(injectedAssets))
        .replace(fieldPlaceholder, JSON.stringify(Array.from(new Set(fieldViewAssets)).sort()));
      fs.writeFileSync(swPath, injected, 'utf8');
    },
  };
}

function excludeAiStudioAssetsPlugin(): Plugin {
  let outDir = 'dist';

  return {
    name: 'ams-exclude-aistudio-assets',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir || 'dist');
    },
    closeBundle() {
      const aiStudioOutDir = path.join(outDir, 'assets', 'aistudio');
      if (fs.existsSync(aiStudioOutDir)) {
        fs.rmSync(aiStudioOutDir, { recursive: true, force: true });
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), precacheCoreShellPlugin(), excludeAiStudioAssetsPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      sourcemap: false,
      target: ['es2018', 'chrome69'],
      modulePreload: false,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                // NW-09: Isolasi virtual helper preload Vite agar tidak ditempatkan di chunk lazy vendor-pdf.
                name: 'vite-preload',
                test: /vite\/preload-helper/,
                priority: 100,
              },
              {
                name: 'vendor-excel',
                test: /node_modules[\\/].*exceljs/,
                priority: 20,
              },
              {
                name: 'vendor-pdf',
                test: /node_modules[\\/].*jspdf/,
                priority: 20,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/].*lucide-react/,
                priority: 20,
              },
              {
                name: 'vendor-react',
                test: /node_modules[\\/](?:react|react-dom|scheduler)(?:[\\/]|$)/,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
