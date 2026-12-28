import express, { Request, Response, NextFunction, Router } from 'express';
import fs from 'fs';
import path from 'path';
import { fetchBCVRate } from './fetchBCVRate';
import {
  createUserAccountHandler,
  listUsersHandler,
  setMustChangePasswordHandler,
} from './createUserAccount';
import { verifyAdminPinForActor } from './adminPinService';
import { askGeminiAssistantHandler } from './askGeminiAssistant';
import {
  canActorTriggerRotation,
  listChatDirectoryServer,
  rotateConversationMessagesServer,
} from './internalChatRotation';
import { uploadLogoHandler, resetLogoHandler, getBrandingHandler } from './uploadLogo';
import {
  getWhatsAppLineStatusHandler,
  generateQrCodeHandler,
  confirmPairingHandler,
  sendWhatsAppMessageHandler,
  forceResetAndUnlinkSession,
  deleteWhatsAppChatHandler,
  analyzeReceiptOcrHandler,
  getLineContactsHandler,
  getPendingMessages,
  acknowledgePendingMessages,
  getPendingOcrQueue,
  acknowledgePendingOcr,
} from './whatsappQrBridge';
import {
  AppRole,
  applyStrictCors,
  verifyRoleAuthorization,
} from './authMiddleware';

const ALL_AUTHENTICATED_ROLES: readonly AppRole[] = ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'];
const ADMIN_ROLES: readonly AppRole[] = ['SUPERADMIN', 'ADMIN'];
const SUPERADMIN_ROLES: readonly AppRole[] = ['SUPERADMIN'];

function requireRoles(allowedRoles: readonly AppRole[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const check = await verifyRoleAuthorization(authHeader, allowedRoles);
    if (!check.authorized) {
      res.status(check.status || 401).json({
        success: false,
        error: check.error || 'AUTENTICACION_REQUERIDA',
      });
      return;
    }
    (req as any).authUser = check;
    next();
  };
}

function extractLineaParams(req: Request): { lineaId: string; force: boolean } {
  const queryLinea = typeof req.query.lineaId === 'string' ? req.query.lineaId : undefined;
  const queryForce = req.query.force === 'true';
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
  const lineaId = String(body.lineaId || queryLinea || 'linea_cobranzas');
  const force = body.force === true || body.force === 'true' || queryForce;
  return { lineaId, force };
}

export function createApiRouter(): Router {
  const router = express.Router();

  router.use(express.json({ limit: '15mb' }));
  router.use(express.urlencoded({ extended: true, limit: '15mb' }));

  // CORS estricto (nunca '*') y anti-cache en todas las rutas /api/*
  router.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const originAllowed = applyStrictCors(req, res);
    if (req.method === 'OPTIONS') {
      res.status(originAllowed ? 204 : 403).end();
      return;
    }
    if (!originAllowed) {
      res.status(403).json({
        success: false,
        error: 'CORS_DENEGADO: Origen no autorizado.',
      });
      return;
    }
    next();
  });

  // =========================================================================
  // 1. Rutas públicas justificadas (Branding previo a login y Tasa BCV pública)
  // =========================================================================
  router.get('/getBranding', async (_req: Request, res: Response) => {
    try {
      const result = await getBrandingHandler();
      res.json(result);
    } catch {
      res.json({ success: true, logoUrl: '/puro_apure_logo.png', isCustom: false, version: 0 });
    }
  });

  const handleRateRequest = async (req: Request, res: Response) => {
    try {
      const simParam =
        (typeof req.query.simulateRate === 'string' && req.query.simulateRate) ||
        (typeof req.query.testRate === 'string' && req.query.testRate) ||
        undefined;
      const overrideRate = simParam ? parseFloat(simParam) : undefined;
      const result = await fetchBCVRate(overrideRate ? 'AUDIT_SUITE' : 'HTTP_MANUAL', overrideRate);
      res.json({
        success: result.success,
        rate: result.rateUSD_VES,
        date: result.date,
        source: result.source,
        timestamp: result.timestamp,
        method: result.method,
      });
    } catch (err: any) {
      res.status(502).json({ success: false, error: err?.message || 'Error consultando tasa BCV' });
    }
  };
  router.get('/fetchBCVRate', handleRateRequest);
  router.get('/sync-bcv', handleRateRequest);

  // =========================================================================
  // 2. Asistente IA Fabi (Requiere usuario autenticado — cualquier rol)
  // =========================================================================
  router.post('/askGeminiAssistant', requireRoles(ALL_AUTHENTICATED_ROLES), async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authUser;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
      const payload = {
        ...body,
        userMessage: typeof body.userMessage === 'string' ? body.userMessage : '',
        // El rol y UID verificados criptográficamente en el token siempre prevalecen
        userRole: authUser?.role || 'USUARIO',
        userUid: authUser?.uid || undefined,
        userName:
          typeof body.userName === 'string' && body.userName.trim()
            ? body.userName.trim().slice(0, 60)
            : typeof authUser?.email === 'string'
            ? authUser.email.split('@')[0]
            : undefined,
      };
      const result = await askGeminiAssistantHandler(payload);
      res.status(200).json(result);
    } catch {
      res.status(200).json({
        success: true,
        mode: 'local_fallback',
        reply: 'No pude completar la conexión con el servidor en este instante, pero sigo disponible en modo local. Dime qué proceso o duda tienes y te guío paso a paso.',
      });
    }
  });

  // =========================================================================
  // 2.5 Mensajería Interna (Módulo Aislado: Directorio no-PII y Rotación FIFO >500)
  // =========================================================================
  router.get('/chat/directory', requireRoles(ALL_AUTHENTICATED_ROLES), async (_req: Request, res: Response) => {
    try {
      const result = await listChatDirectoryServer();
      res.status(200).json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, members: [], error: e?.message || 'Error consultando directorio de chat' });
    }
  });

  router.post('/chat/rotate', requireRoles(ALL_AUTHENTICATED_ROLES), async (req: Request, res: Response) => {
    try {
      const authUser = (req as any).authUser;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';

      if (!conversationId || !canActorTriggerRotation(String(authUser?.uid || ''), String(authUser?.role || ''), conversationId)) {
        res.status(403).json({
          success: false,
          error: 'CONVERSACION_NO_AUTORIZADA_PARA_ROTACION',
        });
        return;
      }

      const result = await rotateConversationMessagesServer(conversationId, 500);
      res.status(result.success ? 200 : 400).json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error en rotación de mensajes' });
    }
  });

  // =========================================================================
  // 3. OCR Multimodal y Gestión de Usuarios (ADMIN / SUPERADMIN)
  // =========================================================================
  router.post('/ocr-analyze', requireRoles(ADMIN_ROLES), async (req: Request, res: Response) => {
    try {
      const parsed = req.body || {};
      const result = await analyzeReceiptOcrHandler(
        parsed.base64Clean || '',
        parsed.mimeType || 'image/jpeg'
      );
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error en análisis OCR' });
    }
  });

  router.get('/listUsers', requireRoles(ADMIN_ROLES), async (_req: Request, res: Response) => {
    try {
      const result = await listUsersHandler();
      res.status(result.success ? 200 : 500).json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error listando usuarios' });
    }
  });

  router.post('/verifyAdminPin', requireRoles(ADMIN_ROLES), (req: Request, res: Response) => {
    const authUser = (req as any).authUser;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const actorKey = String(authUser?.uid || authUser?.email || 'admin');
    const result = verifyAdminPinForActor(actorKey, body.pin);
    res.status(result.status).json(result);
  });

  // =========================================================================
  // 4. Administración Root (Exclusivo SUPERADMIN)
  // =========================================================================
  router.post('/createUserAccount', requireRoles(SUPERADMIN_ROLES), async (req: Request, res: Response) => {
    try {
      const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      const result = await createUserAccountHandler(req.body || {}, authHeader);
      res.status(result.success ? 200 : result.status || 403).json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error creando cuenta' });
    }
  });

  router.post('/admin/setMustChangePassword', requireRoles(SUPERADMIN_ROLES), async (req: Request, res: Response) => {
    try {
      const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      const result = await setMustChangePasswordHandler(req.body || {}, authHeader);
      res.status(result.status).json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error actualizando política de contraseña' });
    }
  });

  router.post('/uploadLogo', requireRoles(SUPERADMIN_ROLES), async (req: Request, res: Response) => {
    try {
      const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      const result = await uploadLogoHandler(req.body || {}, authHeader);
      res.status(result.status).json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error subiendo logo' });
    }
  });

  router.post('/resetLogo', requireRoles(SUPERADMIN_ROLES), async (req: Request, res: Response) => {
    try {
      const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      const result = await resetLogoHandler(authHeader);
      res.status(result.status).json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error restaurando logo' });
    }
  });

  // Descarga segura del respaldo ZIP pre-cambio (Exclusivo SUPERADMIN, confinado estrictamente a /backups/)
  router.get('/backup-zip', requireRoles(SUPERADMIN_ROLES), (_req: Request, res: Response) => {
    try {
      const backupsDir = path.resolve(process.cwd(), 'backups');
      if (!fs.existsSync(backupsDir)) {
        res.status(404).json({ success: false, error: 'RESPALDO_NO_ENCONTRADO: No existe el directorio de respaldos.' });
        return;
      }

      const zips = fs
        .readdirSync(backupsDir)
        .filter((name) => /^[a-zA-Z0-9._-]+\.zip$/.test(name))
        .map((name) => ({
          name,
          mtimeMs: fs.statSync(path.resolve(backupsDir, name)).mtimeMs,
        }))
        .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
      if (zips.length === 0) {
        res.status(404).json({ success: false, error: 'RESPALDO_NO_ENCONTRADO: No hay archivos ZIP disponibles.' });
        return;
      }
      const targetFilename = zips[0].name;

      const resolvedPath = path.resolve(backupsDir, targetFilename);
      const safePrefix = backupsDir.endsWith(path.sep) ? backupsDir : backupsDir + path.sep;
      if (!resolvedPath.startsWith(safePrefix) || !fs.existsSync(resolvedPath)) {
        res.status(403).json({ success: false, error: 'RUTA_DENEGADA: Acceso fuera del directorio de respaldos.' });
        return;
      }

      const stat = fs.statSync(resolvedPath);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${targetFilename}"`);
      res.setHeader('Content-Length', String(stat.size));
      fs.createReadStream(resolvedPath).pipe(res);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error descargando respaldo ZIP' });
    }
  });

  // =========================================================================
  // 5. Pasarela WhatsApp CRM (Exclusivo ADMIN / SUPERADMIN en todas las rutas)
  // =========================================================================
  const handleStatus = async (req: Request, res: Response) => {
    const { lineaId } = extractLineaParams(req);
    const status = await getWhatsAppLineStatusHandler(lineaId);
    res.json({ success: true, ...status });
  };
  router.all(['/whatsapp/status', '/whatsapp-qr/status'], requireRoles(ADMIN_ROLES), handleStatus);

  const handleQr = async (req: Request, res: Response) => {
    const { lineaId, force } = extractLineaParams(req);
    const qr = await generateQrCodeHandler(lineaId, force);
    res.json({ success: true, ...qr });
  };
  router.all(['/whatsapp/qr', '/whatsapp-qr/qr'], requireRoles(ADMIN_ROLES), handleQr);

  const handleForceQr = async (req: Request, res: Response) => {
    const { lineaId } = extractLineaParams(req);
    const result = await forceResetAndUnlinkSession(lineaId, true);
    res.json(result);
  };
  router.all(['/whatsapp/force-qr', '/whatsapp-qr/force-qr'], requireRoles(ADMIN_ROLES), handleForceQr);

  const handleDisconnect = async (req: Request, res: Response) => {
    const { lineaId } = extractLineaParams(req);
    const result = await forceResetAndUnlinkSession(lineaId, false);
    res.json(result);
  };
  router.all(
    [
      '/whatsapp/disconnect',
      '/whatsapp/unlink',
      '/whatsapp/logout',
      '/whatsapp-qr/disconnect',
      '/whatsapp-qr/unlink',
    ],
    requireRoles(ADMIN_ROLES),
    handleDisconnect
  );

  router.post('/whatsapp/send', requireRoles(ADMIN_ROLES), async (req: Request, res: Response) => {
    try {
      const parsed = req.body || {};
      const result = await sendWhatsAppMessageHandler(
        parsed.lineaId || 'linea_cobranzas',
        parsed.toPhone || '',
        parsed.text || '',
        parsed.mediaDataUrl,
        parsed.clientMsgId,
        parsed.destinatarioNombre
      );
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error enviando mensaje' });
    }
  });

  router.post('/whatsapp/delete-chat', requireRoles(ADMIN_ROLES), async (req: Request, res: Response) => {
    try {
      const parsed = req.body || {};
      const result = await deleteWhatsAppChatHandler(
        parsed.lineaId || 'linea_cobranzas',
        parsed.contactPhone || ''
      );
      res.json(result);
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || 'Error eliminando chat' });
    }
  });

  router.all('/whatsapp/pair', requireRoles(ADMIN_ROLES), async (req: Request, res: Response) => {
    const { lineaId } = extractLineaParams(req);
    const result = await confirmPairingHandler(lineaId);
    res.json({ success: true, ...result });
  });

  router.get('/whatsapp/contacts', requireRoles(ADMIN_ROLES), (req: Request, res: Response) => {
    const { lineaId } = extractLineaParams(req);
    const contacts = getLineContactsHandler(lineaId);
    res.json({ success: true, contacts });
  });

  router.get('/whatsapp/offline-queue', requireRoles(ADMIN_ROLES), (req: Request, res: Response) => {
    const lineaId = typeof req.query.lineaId === 'string' ? req.query.lineaId : undefined;
    res.json({
      success: true,
      pendingMessages: getPendingMessages(lineaId),
      pendingOcr: getPendingOcrQueue(),
    });
  });

  router.post('/whatsapp/offline-queue', requireRoles(ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      const parsed = req.body || {};
      if (Array.isArray(parsed.messageIds) && parsed.messageIds.length > 0) {
        acknowledgePendingMessages(parsed.messageIds);
      }
      if (Array.isArray(parsed.ocrIds) && parsed.ocrIds.length > 0) {
        acknowledgePendingOcr(parsed.ocrIds);
      }
      res.json({ success: true });
    } catch (e: any) {
      res.status(400).json({ success: false, error: e?.message || 'Payload inválido' });
    }
  });

  return router;
}
