import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'public',
      filename: 'firebase-messaging-sw.js',
      injectManifest: {
        // Matches the previous generateSW globPatterns so precaching
        // coverage doesn't regress.
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        // Without this, large files (Firebase, Excel, PDF code) are left out and offline breaks.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
      registerType: 'prompt',   // never reload in the middle of a sale: the app offers an Update button
      // Only reference files that actually exist in public/ — an entry
      // here for a missing file causes vite-plugin-pwa to warn (and can
      // fail the build under some plugin versions). Add entries back in
      // as you add the actual files (favicon.ico, apple-touch-icon.png,
      // masked-icon.svg) to public/.
      includeAssets: ['logo192.png', 'logo512.png'],
      manifest: {
        name: 'RadiExpense Uganda',
        short_name: 'RadiExpense',
        description: 'Premium Expense Tracker for UGX',
        theme_color: '#1A1A1A',
        background_color: '#F8F9FA',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: 'logo2.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'logo1.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'logo1.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
  server: {
    port: 3000,
    open: true,
    // host: true is great for testing the PWA on your actual phone
    // by visiting your computer's IP address on your local Wi-Fi.
    host: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
  },
})