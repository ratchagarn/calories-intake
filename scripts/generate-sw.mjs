import { generateSW } from 'workbox-build'

const { count, size, warnings } = await generateSW({
  swDest: 'dist/sw.js',
  globDirectory: 'dist',
  globPatterns: ['**/*.{js,css,html,png,svg,ico,woff2}'],
  globIgnores: ['sw.js', 'workbox-*.js'],
  dontCacheBustURLsMatching: /^assets\/.*\.[0-9a-f]{8}\./,
  maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
  inlineWorkboxRuntime: true,
  mode: 'production',
  skipWaiting: false,
  clientsClaim: false,
  cleanupOutdatedCaches: true,
  navigateFallback: '/index.html',
  navigateFallbackDenylist: [
    /^\/sync(\/|$)/,
    /^\/auth(\/|$)/,
    /^\/sw\.js$/,
    /\/[^/?]+\.[^/]+$/,
  ],
  // Intentionally omit runtimeCaching so cross-origin sync APIs
  // (VITE_SYNC_API_URL / personal-sync-api*.workers.dev) and
  // Google Identity Services (accounts.google.com/gsi/*) are never
  // intercepted or cached by the Service Worker.
})

if (warnings.length > 0) {
  console.warn('Workbox warnings:\n', warnings.join('\n'))
}

console.log(
  `Generated dist/sw.js precaching ${count} files (${(size / 1024).toFixed(1)} KiB).`
)
