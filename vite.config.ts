import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function readRawBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const LOCAL_API_ROUTES: Record<string, string> = {
  '/api/triage': '/api/triage.ts',
  '/api/chat': '/api/chat.ts',
  '/api/sms-webhook': '/api/sms-webhook.ts',
  '/api/cap-feed': '/api/cap-feed.ts',
};

function citadelLocalApiPlugin(mode: string): Plugin {
  return {
    name: 'citadel-local-api',
    configureServer(server) {
      const env = loadEnv(mode, process.cwd(), '');
      if (env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY) {
        process.env.GEMINI_API_KEY = env.GEMINI_API_KEY;
      }

      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const pathOnly = req.url?.split('?')[0] || '';
        const modulePath = LOCAL_API_ROUTES[pathOnly];
        if (!modulePath) {
          return next();
        }

        try {
          const rawBody = await readRawBody(req);
          const mod = await server.ssrLoadModule(modulePath);
          const handler = mod.default;

          let statusCode = 200;
          const apiRes = {
            status(code: number) {
              statusCode = code;
              res.statusCode = code;
              return apiRes;
            },
            setHeader(name: string, value: string) {
              res.setHeader(name, value);
            },
            json(payload: unknown) {
              if (!res.headersSent) {
                res.statusCode = statusCode;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
              }
              res.end(JSON.stringify(payload));
            },
            send(body: string) {
              if (!res.headersSent) {
                res.statusCode = statusCode;
              }
              res.end(body);
            },
          };

          await handler(
            {
              method: req.method,
              url: req.url,
              body: rawBody,
              headers: req.headers,
              socket: req.socket,
            },
            apiRes
          );
        } catch (err) {
          console.error('[citadel-local-api] handler error:', err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: 'Local API handler error.' }));
          }
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      citadelLocalApiPlugin(mode),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
        manifest: {
          name: 'Project Citadel — Crisis Command & AI Triage',
          short_name: 'Citadel',
          description: 'Offline-first disaster triage and crisis coordination platform powered by local Gemma and Gemini.',
          theme_color: '#090D16',
          background_color: '#090D16',
          display: 'standalone',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any maskable',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 12000000,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      target: 'esnext',
      rollupOptions: {
        output: {
          manualChunks: {
            'firebase-vendor': ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/storage'],
            'maps-vendor': ['leaflet', 'react-leaflet', 'react-leaflet-cluster'],
            'ui-vendor': ['motion', 'lucide-react', 'react-markdown'],
          },
        },
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
