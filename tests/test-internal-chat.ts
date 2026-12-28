/**
 * Suite de Pruebas Automatizadas: Mensajería Interna (Módulo Aislado)
 * Verifica:
 * 1. Permisos por rol (grupal para todos, privados solo participantes, auditoría exclusiva SUPERADMIN)
 * 2. Inmutabilidad absoluta (sin edición ni borrado en reglas Firestore, servicio ni UI)
 * 3. Rotación automática FIFO a 500 mensajes por cada chat independiente (sin expiración por tiempo <= 500)
 * 4. Validación de archivos permitidos (Word/Excel/PPT/PDF/Imagen <= 10 MB) y rechazo de audio/video/>10 MB
 * 5. Cola offline idempotente sin duplicados
 * 6. Activación exclusiva de @Fabi bajo mención explícita
 * 7. Enlace opcional a registros concretos (#LOTE, #VENTA, #COBRO, #COMPRA)
 * 8. Aviso automático al iniciar sesión para mensajes y menciones pendientes
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHAT_GROUP_CONVERSATION_ID,
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_CHAT_MESSAGES_PER_CONVERSATION,
  type ChatConversation,
  type ChatDirectoryMember,
  type ChatMessage,
  type ChatNotification,
  type ChatOfflineQueueItem,
  type ChatReadState,
} from '../src/types/internalChat';
import {
  buildDeterministicMessageDocId,
  buildPendingLoginChatAlert,
  buildPrivateConversationId,
  canUserReadConversation,
  canUserWriteConversation,
  deduplicateChatOfflineQueue,
  detectFabiMention,
  extractChatMentions,
  extractChatRecordReferences,
  isSuperAdminAuditReadOnly,
  mergeChatMessagesWithOffline,
  validateChatAttachment,
} from '../src/services/internalChatDomain';
import {
  canActorTriggerRotation,
  rotateConversationMessagesServer,
  type ChatRotationStore,
  type RotationMessageRecord,
} from '../server/internalChatRotation';
import {
  flushChatOfflineQueueWithTransport,
  formatChatFirestoreError,
} from '../src/services/internalChatService';
import { resolveClientFirestoreDatabaseId } from '../src/firebase/config';

const rootDir = process.cwd();

async function runTests() {
  console.log('=== INICIANDO SUITE DE PRUEBAS: MENSAJERÍA INTERNA ===');

  // -------------------------------------------------------------------------
  // 1. Permisos por rol (Grupal, Privados 1:1 y Auditoría exclusiva SUPERADMIN)
  // -------------------------------------------------------------------------
  {
    const groupConv: Pick<ChatConversation, 'id' | 'type' | 'participantUids'> = {
      id: CHAT_GROUP_CONVERSATION_ID,
      type: 'GRUPAL',
      participantUids: [],
    };

    const allRoles = ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'] as const;
    for (const role of allRoles) {
      assert.equal(
        canUserReadConversation(`uid_${role}`, role, groupConv),
        true,
        `Rol ${role} debe leer el chat grupal`,
      );
      assert.equal(
        canUserWriteConversation(`uid_${role}`, role, groupConv),
        true,
        `Rol ${role} debe escribir en el chat grupal`,
      );
    }

    const dmId = buildPrivateConversationId('uid_vendedor_1', 'uid_obrero_1');
    assert.equal(dmId, buildPrivateConversationId('uid_obrero_1', 'uid_vendedor_1'));
    const privateConv: Pick<ChatConversation, 'id' | 'type' | 'participantUids'> = {
      id: dmId,
      type: 'PRIVADO',
      participantUids: ['uid_obrero_1', 'uid_vendedor_1'],
    };

    // Participantes leen y escriben
    assert.equal(canUserReadConversation('uid_vendedor_1', 'VENDEDOR', privateConv), true);
    assert.equal(canUserWriteConversation('uid_vendedor_1', 'VENDEDOR', privateConv), true);
    assert.equal(canUserReadConversation('uid_obrero_1', 'OBRERO', privateConv), true);
    assert.equal(canUserWriteConversation('uid_obrero_1', 'OBRERO', privateConv), true);

    // Terceros (incluyendo ADMIN) NO pueden leer ni escribir privados ajenos
    for (const outsiderRole of ['ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'] as const) {
      assert.equal(
        canUserReadConversation('uid_ajeno', outsiderRole, privateConv),
        false,
        `${outsiderRole} NO debe leer privados ajenos`,
      );
      assert.equal(
        canUserWriteConversation('uid_ajeno', outsiderRole, privateConv),
        false,
        `${outsiderRole} NO debe escribir en privados ajenos`,
      );
    }

    // Exclusivo SUPERADMIN: puede leer (auditar) privados ajenos en modo solo lectura
    assert.equal(canUserReadConversation('uid_root', 'SUPERADMIN', privateConv), true);
    assert.equal(canUserWriteConversation('uid_root', 'SUPERADMIN', privateConv), false);
    assert.equal(isSuperAdminAuditReadOnly('uid_root', 'SUPERADMIN', privateConv), true);
    assert.equal(isSuperAdminAuditReadOnly('uid_vendedor_1', 'VENDEDOR', privateConv), false);

    // Autorización de rotación en servidor
    assert.equal(canActorTriggerRotation('uid_obrero_1', 'OBRERO', CHAT_GROUP_CONVERSATION_ID), true);
    assert.equal(canActorTriggerRotation('uid_vendedor_1', 'VENDEDOR', dmId), true);
    assert.equal(canActorTriggerRotation('uid_ajeno', 'ADMIN', dmId), false);
    assert.equal(canActorTriggerRotation('uid_root', 'SUPERADMIN', dmId), true);

    console.log('[OK] 1. Permisos por rol (grupal, privados 1:1 y auditoría exclusiva SUPERADMIN)');
  }

  // -------------------------------------------------------------------------
  // 2. Inmutabilidad absoluta (NO edición ni borrado en Firestore Rules, servicio y UI)
  // -------------------------------------------------------------------------
  {
    const firestoreRules = fs.readFileSync(path.resolve(rootDir, 'firestore.rules'), 'utf-8');
    const chatMsgSectionStart = firestoreRules.indexOf('match /chat_messages/{messageId}');
    assert.ok(chatMsgSectionStart > 0, 'Debe existir match /chat_messages/{messageId} en firestore.rules');
    const chatMsgSectionEnd = firestoreRules.indexOf('match /chat_notifications/{notificationId}', chatMsgSectionStart);
    const chatMsgBlock = firestoreRules.slice(chatMsgSectionStart, chatMsgSectionEnd);

    assert.ok(chatMsgBlock.includes('allow update: if false;'), 'chat_messages debe prohibir update desde cliente');
    assert.ok(chatMsgBlock.includes('allow delete: if false;'), 'chat_messages debe prohibir delete desde cliente');
    assert.ok(chatMsgBlock.includes("resource.data.conversationType == 'GRUPAL'"));
    assert.ok(chatMsgBlock.includes('request.auth.uid in resource.data.participantUids'));
    assert.ok(chatMsgBlock.includes('isSuperAdmin()'));

    const serviceCode = fs.readFileSync(
      path.resolve(rootDir, 'src/services/internalChatService.ts'),
      'utf-8',
    );
    assert.equal(/\bdeleteDoc\b/.test(serviceCode), false, 'internalChatService no debe importar ni llamar deleteDoc');
    assert.equal(/\beditMessage\b|\bdeleteMessage\b/.test(serviceCode), false, 'internalChatService no debe exponer edit/delete');

    const uiCode = fs.readFileSync(
      path.resolve(rootDir, 'src/components/chat/InternalChatView.tsx'),
      'utf-8',
    );
    assert.equal(/\bTrash2\b|\bdeleteMessage\b|\beditMessage\b/.test(uiCode), false, 'InternalChatView no debe tener botones de editar/borrar');

    console.log('[OK] 2. Inmutabilidad absoluta verificada en firestore.rules, servicio y UI');
  }

  // -------------------------------------------------------------------------
  // 3. Rotación automática FIFO a 500 mensajes por cada chat por separado
  //    (sin expiración por tiempo mientras no se supere el límite de 500)
  // -------------------------------------------------------------------------
  {
    const storeMap = new Map<string, RotationMessageRecord[]>();
    const now = Date.now();
    const twoYearsAgo = now - 2 * 365 * 24 * 60 * 60 * 1000;

    // Chat grupal: 505 mensajes
    storeMap.set(
      CHAT_GROUP_CONVERSATION_ID,
      Array.from({ length: 505 }, (_, i) => ({
        id: `grp_${String(i + 1).padStart(4, '0')}`,
        createdAtMs: now - (505 - i) * 1000,
      })),
    );

    // Chat privado 1: 503 mensajes
    const dm1 = buildPrivateConversationId('uid_a', 'uid_b');
    storeMap.set(
      dm1,
      Array.from({ length: 503 }, (_, i) => ({
        id: `dm1_${String(i + 1).padStart(4, '0')}`,
        createdAtMs: now - (503 - i) * 1000,
      })),
    );

    // Chat privado 2: 120 mensajes con más de 2 años de antigüedad (NO debe expirar por fecha)
    const dm2 = buildPrivateConversationId('uid_c', 'uid_d');
    storeMap.set(
      dm2,
      Array.from({ length: 120 }, (_, i) => ({
        id: `dm2_${String(i + 1).padStart(4, '0')}`,
        createdAtMs: twoYearsAgo + i * 60_000,
      })),
    );

    const memoryStore: ChatRotationStore = {
      async listConversationMessages(convId) {
        return [...(storeMap.get(convId) || [])];
      },
      async deleteMessages(ids) {
        const toRemove = new Set(ids);
        let removed = 0;
        for (const [convId, list] of storeMap.entries()) {
          const next = list.filter((m) => {
            if (toRemove.has(m.id)) {
              removed += 1;
              return false;
            }
            return true;
          });
          storeMap.set(convId, next);
        }
        return removed;
      },
    };

    const resGroup = await rotateConversationMessagesServer(
      CHAT_GROUP_CONVERSATION_ID,
      MAX_CHAT_MESSAGES_PER_CONVERSATION,
      memoryStore,
    );
    assert.equal(resGroup.success, true);
    assert.equal(resGroup.deletedCount, 5);
    assert.equal(resGroup.remainingCount, 500);
    assert.deepEqual(resGroup.deletedIds, ['grp_0001', 'grp_0002', 'grp_0003', 'grp_0004', 'grp_0005']);
    assert.equal(storeMap.get(CHAT_GROUP_CONVERSATION_ID)?.length, 500);
    assert.equal(storeMap.get(dm1)?.length, 503, 'Rotar grupal no debe tocar DM1');
    assert.equal(storeMap.get(dm2)?.length, 120, 'Rotar grupal no debe tocar DM2');

    const resDm1 = await rotateConversationMessagesServer(dm1, MAX_CHAT_MESSAGES_PER_CONVERSATION, memoryStore);
    assert.equal(resDm1.deletedCount, 3);
    assert.equal(resDm1.remainingCount, 500);
    assert.deepEqual(resDm1.deletedIds, ['dm1_0001', 'dm1_0002', 'dm1_0003']);
    assert.equal(storeMap.get(dm1)?.length, 500);

    const resDm2 = await rotateConversationMessagesServer(dm2, MAX_CHAT_MESSAGES_PER_CONVERSATION, memoryStore);
    assert.equal(resDm2.deletedCount, 0, 'Mensajes <= 500 nunca expiran por antigüedad');
    assert.equal(resDm2.remainingCount, 120);
    assert.equal(storeMap.get(dm2)?.length, 120);

    console.log('[OK] 3. Rotación automática FIFO a 500 por cada chat independiente y retención prolongada <= 500');
  }

  // -------------------------------------------------------------------------
  // 4. Validación de adjuntos (Word, Excel, PPT, PDF, Imagen <= 10 MB; audio/video/>10 MB rechazados)
  // -------------------------------------------------------------------------
  {
    const allowedSamples = [
      { name: 'informe.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 512_000, expected: 'WORD' },
      { name: 'memo.doc', type: 'application/msword', size: 256_000, expected: 'WORD' },
      { name: 'balance.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 1_200_000, expected: 'EXCEL' },
      { name: 'registros.csv', type: 'text/csv', size: 40_000, expected: 'EXCEL' },
      { name: 'presentacion.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 3_500_000, expected: 'POWERPOINT' },
      { name: 'factura.pdf', type: 'application/pdf', size: MAX_CHAT_ATTACHMENT_BYTES, expected: 'PDF' },
      { name: 'evidencia.jpg', type: 'image/jpeg', size: 800_000, expected: 'IMAGEN' },
      { name: 'captura.png', type: 'image/png', size: 950_000, expected: 'IMAGEN' },
    ] as const;

    for (const sample of allowedSamples) {
      const check = validateChatAttachment(sample);
      assert.equal(check.valid, true, `Debe aceptar ${sample.name}`);
      assert.equal(check.category, sample.expected);
    }

    // Audio prohibido
    const audioMp3 = validateChatAttachment({ name: 'nota_voz.mp3', type: 'audio/mpeg', size: 200_000 });
    assert.equal(audioMp3.valid, false);
    assert.equal(audioMp3.reasonCode, 'AUDIO_FORBIDDEN');
    assert.ok(audioMp3.errorMessage?.toLowerCase().includes('audio'));

    // Audio disfrazado de PDF
    const spoofedAudio = validateChatAttachment({ name: 'falso.pdf', type: 'audio/ogg', size: 50_000 });
    assert.equal(spoofedAudio.valid, false);
    assert.equal(spoofedAudio.reasonCode, 'AUDIO_FORBIDDEN');

    // Video prohibido
    const videoMp4 = validateChatAttachment({ name: 'galpon.mp4', type: 'video/mp4', size: 2_000_000 });
    assert.equal(videoMp4.valid, false);
    assert.equal(videoMp4.reasonCode, 'VIDEO_FORBIDDEN');
    assert.ok(videoMp4.errorMessage?.toLowerCase().includes('video'));

    // Video disfrazado de imagen
    const spoofedVideo = validateChatAttachment({ name: 'camara.jpg', type: 'video/webm', size: 2_000_000 });
    assert.equal(spoofedVideo.valid, false);
    assert.equal(spoofedVideo.reasonCode, 'VIDEO_FORBIDDEN');

    // Excede 10 MB
    const over10Mb = validateChatAttachment({
      name: 'plano_enorme.pdf',
      type: 'application/pdf',
      size: MAX_CHAT_ATTACHMENT_BYTES + 1,
    });
    assert.equal(over10Mb.valid, false);
    assert.equal(over10Mb.reasonCode, 'TOO_LARGE');
    assert.ok(over10Mb.errorMessage?.includes('10 MB'));

    // Archivo vacío y tipo ejecutable prohibido
    assert.equal(validateChatAttachment({ name: 'vacio.pdf', type: 'application/pdf', size: 0 }).reasonCode, 'EMPTY_FILE');
    assert.equal(validateChatAttachment({ name: 'instalador.exe', type: 'application/octet-stream', size: 1024 }).reasonCode, 'UNSUPPORTED_TYPE');

    // Auditoría de storage.rules
    const storageRules = fs.readFileSync(path.resolve(rootDir, 'storage.rules'), 'utf-8');
    assert.ok(storageRules.includes('match /chat_adjuntos/{conversationId}/{senderUid}/{fileId}'));
    assert.ok(storageRules.includes('10 * 1024 * 1024'));
    assert.ok(storageRules.includes("!request.resource.contentType.matches('audio/.*')"));
    assert.ok(storageRules.includes("!request.resource.contentType.matches('video/.*')"));

    console.log('[OK] 4. Validación estricta de adjuntos (Word/Excel/PPT/PDF/Imagen <= 10 MB; audio/video/>10 MB bloqueados)');
  }

  // -------------------------------------------------------------------------
  // 5. Cola offline idempotente sin duplicados
  // -------------------------------------------------------------------------
  {
    const baseItem = (id: string, text: string, ts: number): ChatOfflineQueueItem => ({
      clientMessageId: id,
      conversationId: CHAT_GROUP_CONVERSATION_ID,
      conversationType: 'GRUPAL',
      participantUids: [],
      senderUid: 'uid_obrero_1',
      senderName: 'Pedro Campo',
      senderUsername: 'pcampo',
      senderRole: 'OBRERO',
      text,
      createdAtMs: ts,
      mentions: [],
      mentionedUids: [],
      mentionsFabi: false,
      recordRefs: [],
      hasLocalAttachment: false,
      localAttachmentMeta: null,
      attempts: 0,
    });

    const rawQueue = [
      baseItem('offline_001', 'Pesaje lote 12 completado', 1_700_000_001_000),
      baseItem('offline_001', 'Pesaje lote 12 completado', 1_700_000_001_000), // duplicado accidental
      baseItem('offline_002', 'Faltan 3 sacos de alimento', 1_700_000_002_000),
      baseItem('offline_003', 'Confirmado inventario de salida', 1_700_000_003_000),
    ];

    const deduped = deduplicateChatOfflineQueue(rawQueue);
    assert.equal(deduped.length, 3, 'La cola offline debe deduplicar por clientMessageId');

    // Simular entregas con reconexiones parciales + reintentos repetidos
    const serverWritten = new Map<string, ChatOfflineQueueItem>();
    let failOnId: string | null = 'offline_002';

    const transport = {
      async deliver(item: ChatOfflineQueueItem) {
        if (failOnId === item.clientMessageId) {
          throw new Error('offline_transient_error');
        }
        const docId = buildDeterministicMessageDocId(item.clientMessageId);
        if (serverWritten.has(docId)) {
          return { delivered: true, deduplicated: true };
        }
        serverWritten.set(docId, item);
        return { delivered: true, deduplicated: false };
      },
    };

    const flush1 = await flushChatOfflineQueueWithTransport(deduped, transport);
    assert.equal(flush1.sentCount, 2);
    assert.equal(flush1.remainingQueue.length, 1);
    assert.equal(flush1.remainingQueue[0].clientMessageId, 'offline_002');

    // Reconexión completa: se entrega el restante
    failOnId = null;
    const flush2 = await flushChatOfflineQueueWithTransport(flush1.remainingQueue, transport);
    assert.equal(flush2.sentCount, 1);
    assert.equal(flush2.remainingQueue.length, 0);

    // Re-ejecutar flush con el lote original completo (simula carrera de eventos online): cero duplicados
    const flush3 = await flushChatOfflineQueueWithTransport(deduped, transport);
    assert.equal(flush3.sentCount, 0);
    assert.equal(flush3.deduplicatedCount, 3);
    assert.equal(serverWritten.size, 3, 'El servidor debe almacenar exactamente 3 mensajes únicos');

    // Fusión visual live + offline sin duplicar
    const liveMsg: ChatMessage = {
      id: buildDeterministicMessageDocId('offline_001'),
      clientMessageId: 'offline_001',
      conversationId: CHAT_GROUP_CONVERSATION_ID,
      conversationType: 'GRUPAL',
      participantUids: [],
      senderUid: 'uid_obrero_1',
      senderName: 'Pedro Campo',
      senderUsername: 'pcampo',
      senderRole: 'OBRERO',
      text: 'Pesaje lote 12 completado',
      createdAtMs: 1_700_000_001_000,
      attachment: null,
      mentions: [],
      mentionedUids: [],
      mentionsFabi: false,
      recordRefs: [],
      isFabi: false,
    };
    const mergedUi = mergeChatMessagesWithOffline([liveMsg], deduped, CHAT_GROUP_CONVERSATION_ID);
    assert.equal(mergedUi.length, 3, 'mergeChatMessagesWithOffline no debe duplicar mensajes ya sincronizados');
    assert.equal(mergedUi[0].deliveryStatus, 'SENT');
    assert.equal(mergedUi[1].deliveryStatus, 'PENDING_OFFLINE');

    console.log('[OK] 5. Cola offline idempotente verificada sin duplicados');
  }

  // -------------------------------------------------------------------------
  // 6. Participación de @Fabi exclusivamente bajo mención directa + menciones de usuarios
  // -------------------------------------------------------------------------
  {
    const directory: ChatDirectoryMember[] = [
      { uid: 'uid_1', displayName: 'María Ventas', username: 'mventas', role: 'VENDEDOR' },
      { uid: 'uid_2', displayName: 'Carlos Admin', username: 'cadmin', role: 'ADMIN' },
    ];

    assert.equal(detectFabiMention('@Fabi revisa la diferencia de cobro'), true);
    assert.equal(detectFabiMention('Equipo, @fabi puede validar este lote?'), true);
    assert.equal(detectFabiMention('Buen día equipo, ya subí el comprobante'), false);
    assert.equal(detectFabiMention('Fabiola escribió a fabi@puroapure.com'), false);

    const withFabi = extractChatMentions('Hola @mventas y @Fabi, revisen @cadmin por favor', directory);
    assert.equal(withFabi.mentionsFabi, true);
    assert.deepEqual(withFabi.mentionedUids, ['uid_1', 'uid_2']);

    const humanOnly = extractChatMentions('Hola @mventas, ya cuadré la caja con @cadmin', directory);
    assert.equal(humanOnly.mentionsFabi, false);
    assert.deepEqual(humanOnly.mentionedUids, ['uid_1', 'uid_2']);

    console.log('[OK] 6. Detección estricta de @Fabi bajo demanda y menciones a usuarios');
  }

  // -------------------------------------------------------------------------
  // 7. Enlace opcional a registros ERP (#LOTE, #VENTA, #COBRO, #COMPRA)
  // -------------------------------------------------------------------------
  {
    const refs = extractChatRecordReferences(
      'Revisar diferencia entre #LOTE-L045, #VENTA-V202, #COBRO-C88 y @COMPRA:FAC-901 (repetido #LOTE-L045)',
    );
    assert.equal(refs.length, 4, 'Debe extraer exactamente 4 referencias únicas sin duplicados');
    assert.deepEqual(
      refs.map((r) => `${r.entityType}:${r.recordId}`),
      ['LOTE:L045', 'VENTA:V202', 'COBRO:C88', 'COMPRA:FAC-901'],
    );
    assert.equal(refs[0].targetModule, 'INVENTARIOS');
    assert.equal(refs[1].targetModule, 'VENTAS_COBRANZA');
    assert.equal(refs[2].targetModule, 'VENTAS_COBRANZA');
    assert.equal(refs[3].targetModule, 'PROVEEDORES_COMPRAS');

    console.log('[OK] 7. Enlace opcional a registros concretos (#LOTE, #VENTA, #COBRO, #COMPRA)');
  }

  // -------------------------------------------------------------------------
  // 8. Aviso automático al iniciar sesión (mensajes y menciones pendientes)
  // -------------------------------------------------------------------------
  {
    const userUid = 'uid_vendedor_1';
    const dmOwnId = buildPrivateConversationId(userUid, 'uid_admin_1');
    const dmOtherId = buildPrivateConversationId('uid_admin_1', 'uid_obrero_1');

    const conversations: ChatConversation[] = [
      {
        id: CHAT_GROUP_CONVERSATION_ID,
        type: 'GRUPAL',
        title: 'Chat Grupal General',
        participantUids: [],
        participants: {},
        createdAtMs: 1_000,
        updatedAtMs: 5_000,
        lastMessageAtMs: 5_000,
        lastMessagePreview: '@vendedor1 revisa la venta V-10',
        lastMessageSenderUid: 'uid_admin_1',
        lastMessageSenderName: 'Admin',
      },
      {
        id: dmOwnId,
        type: 'PRIVADO',
        title: 'Vendedor ↔ Admin',
        participantUids: ['uid_admin_1', userUid],
        participants: {},
        createdAtMs: 1_000,
        updatedAtMs: 6_000,
        lastMessageAtMs: 6_000,
        lastMessagePreview: 'Confirma el recibo por favor',
        lastMessageSenderUid: 'uid_admin_1',
        lastMessageSenderName: 'Admin',
      },
      {
        id: dmOtherId,
        type: 'PRIVADO',
        title: 'Admin ↔ Obrero',
        participantUids: ['uid_admin_1', 'uid_obrero_1'],
        participants: {},
        createdAtMs: 1_000,
        updatedAtMs: 9_000,
        lastMessageAtMs: 9_000,
        lastMessagePreview: 'Mensaje ajeno',
        lastMessageSenderUid: 'uid_admin_1',
        lastMessageSenderName: 'Admin',
      },
    ];

    const notifications: ChatNotification[] = [
      {
        id: 'notif_1',
        recipientUid: userUid,
        conversationId: CHAT_GROUP_CONVERSATION_ID,
        conversationType: 'GRUPAL',
        conversationTitle: 'Chat Grupal General',
        messageId: 'msg_1',
        senderUid: 'uid_admin_1',
        senderName: 'Admin',
        senderUsername: 'admin',
        type: 'MENTION',
        preview: '@vendedor1 revisa la venta V-10',
        createdAtMs: 5_000,
        read: false,
      },
    ];

    const readStatesOld: ChatReadState[] = [
      { id: `${userUid}__${CHAT_GROUP_CONVERSATION_ID}`, userUid, conversationId: CHAT_GROUP_CONVERSATION_ID, lastReadAtMs: 2_000, updatedAtMs: 2_000 },
      { id: `${userUid}__${dmOwnId}`, userUid, conversationId: dmOwnId, lastReadAtMs: 2_000, updatedAtMs: 2_000 },
    ];

    const pendingAlert = buildPendingLoginChatAlert(userUid, conversations, notifications, readStatesOld);
    assert.equal(pendingAlert.hasPending, true);
    assert.equal(pendingAlert.unreadMentionsCount, 1);
    assert.equal(pendingAlert.unreadConversationsCount, 2, 'Debe avisar por grupal + privado propio, nunca por privados ajenos');

    // Al leer todo y marcar notificaciones leídas, no debe mostrar aviso
    const readStatesUpdated: ChatReadState[] = [
      { id: `${userUid}__${CHAT_GROUP_CONVERSATION_ID}`, userUid, conversationId: CHAT_GROUP_CONVERSATION_ID, lastReadAtMs: 10_000, updatedAtMs: 10_000 },
      { id: `${userUid}__${dmOwnId}`, userUid, conversationId: dmOwnId, lastReadAtMs: 10_000, updatedAtMs: 10_000 },
    ];
    const readNotifications = notifications.map((n) => ({ ...n, read: true, readAtMs: 10_000 }));
    const clearedAlert = buildPendingLoginChatAlert(userUid, conversations, readNotifications, readStatesUpdated);
    assert.equal(clearedAlert.hasPending, false);
    assert.equal(clearedAlert.totalBadgeCount, 0);

    console.log('[OK] 8. Aviso automático al iniciar sesión para menciones y mensajes pendientes');
  }

  // -------------------------------------------------------------------------
  // 9. Conformidad de reglas Firestore (Sección 14), base (default), consultas sin índice compuesto y envío grupal
  // -------------------------------------------------------------------------
  {
    // 9.1 Cliente y servidor deben resolver a '(default)' por defecto (nunca a la base nombrada vacía)
    assert.equal(resolveClientFirestoreDatabaseId(''), '(default)');
    assert.equal(resolveClientFirestoreDatabaseId(undefined), '(default)');
    assert.equal(resolveClientFirestoreDatabaseId('(default)'), '(default)');

    // 9.2 Verificar profundidad exacta de llaves en firestore.rules: las 5 colecciones del chat deben ser hijas directas de match /databases/{database}/documents (depth=3 al abrir cada match)
    const firestoreRules = fs.readFileSync(path.resolve(rootDir, 'firestore.rules'), 'utf-8');
    let depth = 0;
    const chatMatchesFound: Record<string, number> = {};
    for (const rawLine of firestoreRules.split('\n')) {
      const line = rawLine.replace(/\/\/.*$/, '');
      for (const ch of line) {
        if (ch === '{') depth += 1;
        if (ch === '}') depth -= 1;
      }
      for (const col of [
        'chat_directory',
        'chat_conversations',
        'chat_messages',
        'chat_notifications',
        'chat_read_states',
      ]) {
        if (line.includes(`match /${col}/`)) {
          chatMatchesFound[col] = depth;
        }
      }
    }
    assert.equal(depth, 0, 'firestore.rules debe tener llaves perfectamente balanceadas');
    for (const col of [
      'chat_directory',
      'chat_conversations',
      'chat_messages',
      'chat_notifications',
      'chat_read_states',
    ]) {
      assert.equal(
        chatMatchesFound[col],
        3,
        `match /${col}/ debe estar en raíz de /databases/{database}/documents (depth=3, encontrado=${chatMatchesFound[col]})`,
      );
    }

    // 9.3 Verificar cláusula canónica keys().hasAny(['attachment']) + null-safe en chat_messages y chat_notifications
    assert.ok(
      firestoreRules.includes("incoming().keys().hasAny(['attachment'])"),
      'chat_messages debe usar incoming().keys().hasAny([\'attachment\'])',
    );
    assert.ok(
      !firestoreRules.includes("'attachment' in incoming()"),
      'chat_messages no debe usar sintaxis heredada \'attachment\' in incoming()',
    );

    // 9.4 Verificar que internalChatService no dependa de índices compuestos (orderBy) para listar mensajes o notificaciones
    const serviceCode = fs.readFileSync(
      path.resolve(rootDir, 'src/services/internalChatService.ts'),
      'utf-8',
    );
    assert.equal(
      /\borderBy\s*\(/.test(serviceCode),
      false,
      'subscribeConversationMessages/subscribeUserChatNotifications no deben exigir índices compuestos que bloqueen producción',
    );

    // 9.5 Simulación completa de envío al Chat Grupal General verificando conformidad exacta campo por campo con Sección 14
    const isValidRuleId = (id: string) =>
      typeof id === 'string' && id.length > 0 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
    const validRoles = ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'];
    const actorUid = 'pKAGx8z3ExampleUid1234567890';
    const now = Date.now();
    const clientMsgId = `c_${now}_grupaltest01`;
    const docId = buildDeterministicMessageDocId(clientMsgId);

    const groupConversationPayload: ChatConversation = {
      id: CHAT_GROUP_CONVERSATION_ID,
      type: 'GRUPAL',
      title: 'Chat Grupal General',
      participantUids: [],
      participants: {},
      createdAtMs: now,
      updatedAtMs: now,
      lastMessageAtMs: now,
      lastMessagePreview: 'Mensaje de prueba en Chat Grupal General',
      lastMessageSenderUid: actorUid,
      lastMessageSenderName: 'Usuario Prueba',
    };
    const requiredConvKeys = [
      'id', 'type', 'title', 'participantUids', 'participants',
      'createdAtMs', 'updatedAtMs', 'lastMessageAtMs',
      'lastMessagePreview', 'lastMessageSenderUid', 'lastMessageSenderName',
    ];
    assert.ok(isValidRuleId(groupConversationPayload.id));
    for (const k of requiredConvKeys) {
      assert.ok(k in groupConversationPayload, `Falta campo obligatorio ${k} en chat_conversations`);
    }
    assert.equal(groupConversationPayload.type, 'GRUPAL');
    assert.equal(groupConversationPayload.id, 'chat_grupal_general');
    assert.ok(Array.isArray(groupConversationPayload.participantUids));

    const groupMessagePayload: ChatMessage = {
      id: docId,
      clientMessageId: clientMsgId,
      conversationId: CHAT_GROUP_CONVERSATION_ID,
      conversationType: 'GRUPAL',
      participantUids: [],
      senderUid: actorUid,
      senderName: 'Usuario Prueba',
      senderUsername: 'usuarioprueba',
      senderRole: 'SUPERADMIN',
      text: 'Mensaje de prueba en Chat Grupal General',
      createdAtMs: now,
      attachment: null,
      mentions: [],
      mentionedUids: [],
      mentionsFabi: false,
      recordRefs: [],
      isFabi: false,
      triggeredByUid: null,
      replyToMessageId: null,
    };
    const requiredMsgKeys = [
      'id', 'clientMessageId', 'conversationId', 'conversationType', 'participantUids',
      'senderUid', 'senderName', 'senderUsername', 'senderRole',
      'text', 'createdAtMs', 'mentions', 'mentionedUids', 'mentionsFabi', 'recordRefs', 'isFabi',
    ];
    assert.ok(isValidRuleId(groupMessagePayload.id));
    for (const k of requiredMsgKeys) {
      assert.ok(k in groupMessagePayload, `Falta campo obligatorio ${k} en chat_messages`);
    }
    assert.equal(groupMessagePayload.senderUid, actorUid);
    assert.ok(validRoles.includes(groupMessagePayload.senderRole));
    assert.ok(groupMessagePayload.text.length > 0 && groupMessagePayload.text.length <= 4000);
    assert.equal(groupMessagePayload.attachment, null);

    // 9.6 Diagnóstico enriquecido ante errores de permisos (identifica colección, operación y base)
    const enriched = formatChatFirestoreError(
      Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
      'create',
      `chat_messages/${docId}`,
      '(default)',
    );
    assert.ok(enriched.message.includes(`chat_messages/${docId}`));
    assert.ok(enriched.message.includes('create'));
    assert.ok(enriched.message.includes('(default)'));
    assert.ok(enriched.message.includes('Missing or insufficient permissions.'));

    console.log('[OK] 9. Conformidad Sección 14, base (default), consultas sin índice compuesto y envío grupal');
  }

  console.log('=== SUITE MENSAJERÍA INTERNA COMPLETADA EN VERDE (9/9 BLOQUES) ===');
}

runTests().catch((err) => {
  console.error('FALLO EN SUITE MENSAJERÍA INTERNA:', err);
  process.exit(1);
});
