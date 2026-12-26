import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { createHash } from 'node:crypto'
import { fileURLToPath, URL } from 'node:url'

/**
 * A rule in the built page for what may run and load in it. Scripts: only
 * Kultr's own files and the ones written in index.html itself (by their
 * hashes), so text from a server or a file can never become a script. Pictures,
 * music and answers may come from anywhere, because your server can be
 * anywhere; styles may be inline, which the interface and custom CSS need.
 */
const contentPolicy = (): Plugin => ({
  name: 'kultr-content-policy',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
        ([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`,
      )
      const policy = [
        "default-src 'self'",
        `script-src 'self' ${inline.join(' ')}`,
        "worker-src 'self' blob:",
        "style-src 'self' 'unsafe-inline' https: http:",
        'img-src * data: blob:',
        'font-src * data: blob:',
        'media-src * data: blob:',
        'connect-src * ws: wss: data: blob:',
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
      return html.replace(/(<meta charset="[^"]*"\s*\/?>)/i, `$1\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
    },
  },
})

/**
 * Kultr build configuration.
 *
 * Three env vars matter for deployment:
 *   KULTR_BASE           - public path the app is served from ("/" for a normal
 *                          host, "/Kultr/" for GitHub Pages project sites).
 *   KULTR_PROXY_TARGET   - during `npm run dev`, requests to /rest and /share
 *                          are proxied to this Navidrome instance so the browser
 *                          never sees a cross-origin request.
 *   KULTR_MESSENGER      - the messenger Konnekt goes through, when you
 *                          run your own (relay/README.md).
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['KULTR_', 'VITE_'])
  const base = env.KULTR_BASE ?? '/'
  const proxyTarget = env.KULTR_PROXY_TARGET ?? ''

  return {
    base,
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    define: {
      __KULTR_VERSION__: JSON.stringify(process.env.npm_package_version ?? '1.13.0'),
      __KULTR_BUILD_DATE__: JSON.stringify(new Date().toISOString()),
      __KULTR_MESSENGER__: JSON.stringify((env.KULTR_MESSENGER || 'wss://kultr-messenger.evropiani.workers.dev').replace(/\/+$/, '')),
    },
    server: {
      host: true,
      port: 5173,
      proxy: proxyTarget
        ? {
            '/rest': { target: proxyTarget, changeOrigin: true, secure: false },
            '/share': { target: proxyTarget, changeOrigin: true, secure: false },
          }
        : undefined,
    },
    build: {
      target: 'es2020',
      sourcemap: false,
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks: (id: string) => {
            if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react';
            if (id.includes('node_modules/lucide-react/')) return 'icons';
            return undefined;
          },
        },
      },
    },
    plugins: [
      react(),
      contentPolicy(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['favicon.png', 'logo.png', 'apple-touch-icon.png'],
        manifest: {
          name: 'Kultr',
          short_name: 'Kultr',
          description: 'A modern, minimalist client for your Navidrome server.',
          // Cream, the colour of the icon, so the splash and the icon are one.
          theme_color: '#f6f0e5',
          background_color: '#f6f0e5',
          display: 'standalone',
          orientation: 'any',
          start_url: base,
          scope: base,
          categories: ['music', 'entertainment'],
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // Music that comes straight from another device (Konnekt).
          importScripts: ['konnekt-sw.js'],
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          // Never let the service worker intercept the Subsonic API or audio
          // streams — Kultr manages those caches itself.
          navigateFallbackDenylist: [/^\/rest/, /^\/share/],
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.includes('/rest/getCoverArt'),
              handler: 'CacheFirst',
              options: {
                // Up to 1.18 this was "kultr-cover-art", kept under addresses
                // with the sign-in in them; src/main.tsx deletes that one.
                cacheName: 'kultr-covers',
                plugins: [
                  {
                    // The sign-in in a cover's address is new every session:
                    // kept under it, no cover would ever be found again, and
                    // the sign-in would lie in the browser's storage.
                    cacheKeyWillBeUsed: async ({ request }) => {
                      const url = new URL(request.url)
                      for (const name of ['u', 't', 's', 'p', 'v', 'c', 'f']) url.searchParams.delete(name)
                      return url.href
                    },
                    // An error the server sends in a cover's place is not one.
                    cacheWillUpdate: async ({ response }) =>
                      response.type === 'opaque' || (response.headers.get('content-type') ?? '').startsWith('image/') ? response : null,
                  },
                ],
                expiration: { maxEntries: 3000, maxAgeSeconds: 60 * 60 * 24 * 60 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
  }
})
