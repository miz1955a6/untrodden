/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages ではリポジトリ名の下に置かれる(https://<user>.github.io/untrodden/)
const base = '/untrodden/';

// 地図の背景色に合わせる(F-09)。地図を入れたら見直す
const themeColor = '#f4f1ea';

export default defineConfig({
  base,
  build: {
    // MapLibre だけで約 800KB ある。ホーム画面版は Service Worker が保存するので分けない
    chunkSizeWarningLimit: 1_600,
  },
  plugins: [
    react(),
    VitePWA({
      // 新しい版は B-05 で知らせてから切り替える。記録中は知らせない(F-09)
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'untrodden',
        short_name: 'untrodden',
        description: '歩いた道を塗り、近所のまだ歩いていない道を見つける散歩アプリ',
        lang: 'ja',
        start_url: base,
        scope: base,
        display: 'standalone',
        // iOS はこの指定を無視する。横向きでも崩れない画面にする
        orientation: 'portrait',
        theme_color: themeColor,
        background_color: themeColor,
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,webmanifest}'],
        // 背景地図のタイルのキャッシュ(見た分だけ、上限あり)は地図を入れる PR で足す
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    coverage: {
      provider: 'v8',
      include: ['src/core/**', 'src/worker/**', 'src/infra/**', 'src/app/**'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/testing/**',
        // Worker の入口は Comlink で公開するだけ。結合テストは engine を直接呼ぶ
        'src/worker/engine.worker.ts',
      ],
      // core の網羅率は行の 90% 以上(テスト方針書)。画面以外の層も同じ基準で測る
      thresholds: { lines: 90 },
    },
  },
});
