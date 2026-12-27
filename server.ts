import 'dotenv/config';
import express, { Request, Response } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { initBCVCronJob } from './server/fetchBCVRate';
import { ensureBrandingIntegrity } from './server/uploadLogo';
import { autoRestoreExistingSessions } from './server/whatsappQrBridge';
import { createApiRouter } from './server/apiRouter';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const IS_PRODUCTION =
  process.env.NODE_ENV === 'production' ||
  (typeof import.meta.url === 'string' && import.meta.url.endsWith('/dist/server.mjs'));

export async function createServerApp(options?: {
  production?: boolean;
  skipBackgroundJobs?: boolean;
  httpServer?: http.Server;
}) {
  const isProd = options?.production ?? IS_PRODUCTION;
  const app = express();
  app.set('trust proxy', 1);

  if (!options?.skipBackgroundJobs) {
    initBCVCronJob((res) => {
      console.log(`[Cron 17:00] Tasa oficial BCV actualizada a: ${res.rateUSD_VES} VES/USD`);
    });
    ensureBrandingIntegrity().catch(() => {});
    autoRestoreExistingSessions().catch((err: any) => {
      console.warn('[Server] Aviso al auto-restaurar sesiones de WhatsApp:', err?.message || err);
    });
  }

  // Rutas API autenticadas con CORS estricto
  app.use('/api', createApiRouter());

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');

    app.use(express.static(distDir, { index: 'index.html' }));

    // SPA fallback para rutas de navegación cliente (excluyendo /api)
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api')) {
        res.status(404).json({ success: false, error: 'Ruta API no encontrada' });
        return;
      }
      if (!fs.existsSync(indexHtml)) {
        res.status(503).send('Build de producción no encontrado. Ejecute npm run build.');
        return;
      }
      res.sendFile(indexHtml);
    });
  } else {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: disableHmr
          ? false
          : options?.httpServer
            ? { server: options.httpServer }
            : false,
        hmr: !disableHmr,
        watch: disableHmr ? null : undefined,
      },
      appType: 'spa',
    });

    // En Vite 8 con ws:false/DISABLE_HMR=true, /@vite/client aún intenta abrir WebSocket al puerto 24678.
    // Interceptamos /@vite/client con una implementación sin WebSocket que conserva estilos CSS y hot context.
    if (disableHmr) {
      const noWsViteClient = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const search = url.slice(pathname.length);
  return pathname + (search ? search + '&' + queryToInject : '?' + queryToInject);
}
export class ErrorOverlay extends HTMLElement {}
`;
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(noWsViteClient);
      });
    }

    app.use(vite.middlewares);
  }

  return app;
}

async function startServer() {
  const httpServer = http.createServer();
  const app = await createServerApp({ httpServer });
  httpServer.on('request', app);

  httpServer.listen(PORT, HOST, () => {
    console.log(
      `[Puro Apure ERP] Servidor Express activo en http://${HOST}:${PORT} (modo=${
        IS_PRODUCTION ? 'production' : 'development'
      })`
    );
  });
}

if (process.env.SKIP_SERVER_LISTEN !== 'true') {
  startServer().catch((err) => {
    console.error('[Puro Apure ERP] Error fatal iniciando servidor:', err);
    process.exit(1);
  });
}
