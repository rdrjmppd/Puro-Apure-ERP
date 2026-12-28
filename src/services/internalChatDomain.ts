import {
  ALLOWED_CHAT_ATTACHMENT_EXTENSIONS,
  ALLOWED_CHAT_ATTACHMENT_MIMES,
  CHAT_GROUP_CONVERSATION_ID,
  FABI_DISPLAY_NAME,
  FABI_SENDER_UID,
  FABI_USERNAME,
  FORBIDDEN_AUDIO_EXTENSIONS,
  FORBIDDEN_VIDEO_EXTENSIONS,
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_CHAT_MESSAGES_PER_CONVERSATION,
  type ChatAttachmentCategory,
  type ChatAttachmentValidationResult,
  type ChatConversation,
  type ChatDirectoryMember,
  type ChatMention,
  type ChatMessage,
  type ChatNotification,
  type ChatOfflineQueueItem,
  type ChatPendingLoginItem,
  type ChatPendingLoginSummary,
  type ChatReadState,
  type ChatRecordEntityType,
  type ChatRecordReference,
} from '../types/internalChat';

export interface FileLikeInput {
  name: string;
  type: string;
  size: number;
}

export function buildPrivateConversationId(uidA: string, uidB: string): string {
  const a = String(uidA || '').trim();
  const b = String(uidB || '').trim();
  if (!a || !b || a === b) {
    throw new Error('Se requieren dos usuarios distintos para crear una conversación privada.');
  }
  const [first, second] = [a, b].sort((x, y) => x.localeCompare(y));
  return `dm_${first}__${second}`;
}

export function buildUsernameHandle(displayName?: string | null, email?: string | null, uid?: string): string {
  const fromEmail = email && email.includes('@') ? email.split('@')[0] : '';
  const baseSource = (fromEmail || displayName || uid || 'usuario').trim();
  const normalized = baseSource
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '')
    .slice(0, 28);
  return normalized || 'usuario';
}

export function buildDeterministicMessageDocId(clientMessageId: string): string {
  const clean = String(clientMessageId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) {
    throw new Error('clientMessageId inválido');
  }
  return clean.startsWith('msg_') ? clean : `msg_${clean}`;
}

export function getFileExtension(fileName: string): string {
  const clean = String(fileName || '').trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx) : '';
}

function findCategoryByExtension(ext: string): ChatAttachmentCategory | null {
  for (const [category, extensions] of Object.entries(ALLOWED_CHAT_ATTACHMENT_EXTENSIONS) as [
    ChatAttachmentCategory,
    readonly string[],
  ][]) {
    if (extensions.includes(ext)) {
      return category;
    }
  }
  return null;
}

function findCategoryByMime(mime: string): ChatAttachmentCategory | null {
  for (const [category, mimes] of Object.entries(ALLOWED_CHAT_ATTACHMENT_MIMES) as [
    ChatAttachmentCategory,
    readonly string[],
  ][]) {
    if (mimes.includes(mime)) {
      return category;
    }
  }
  return null;
}

export function validateChatAttachment(file: FileLikeInput): ChatAttachmentValidationResult {
  const name = String(file?.name || '').trim();
  const mime = String(file?.type || '').trim().toLowerCase();
  const size = Number(file?.size ?? 0);
  const ext = getFileExtension(name);

  if (mime.startsWith('audio/') || FORBIDDEN_AUDIO_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      reasonCode: 'AUDIO_FORBIDDEN',
      errorMessage:
        'Los archivos de audio están prohibidos en la mensajería interna. Solo se permiten Word, Excel, PowerPoint, PDF e imágenes (máximo 10 MB).',
    };
  }

  if (mime.startsWith('video/') || FORBIDDEN_VIDEO_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      reasonCode: 'VIDEO_FORBIDDEN',
      errorMessage:
        'Los archivos de video están prohibidos en la mensajería interna. Solo se permiten Word, Excel, PowerPoint, PDF e imágenes (máximo 10 MB).',
    };
  }

  if (!Number.isFinite(size) || size <= 0) {
    return {
      valid: false,
      reasonCode: 'EMPTY_FILE',
      errorMessage: 'El archivo está vacío y no se puede enviar.',
    };
  }

  if (size > MAX_CHAT_ATTACHMENT_BYTES) {
    return {
      valid: false,
      reasonCode: 'TOO_LARGE',
      errorMessage: `El archivo supera el límite máximo permitido de 10 MB (${(size / (1024 * 1024)).toFixed(2)} MB).`,
    };
  }

  const extCategory = findCategoryByExtension(ext);
  const mimeCategory = mime ? findCategoryByMime(mime) : null;

  if (!extCategory) {
    return {
      valid: false,
      reasonCode: 'UNSUPPORTED_TYPE',
      errorMessage:
        'Tipo de archivo no permitido. Solo se aceptan Word (.doc, .docx), Excel (.xls, .xlsx, .csv), PowerPoint (.ppt, .pptx), PDF (.pdf) e imágenes (.jpg, .png, .webp, .gif).',
    };
  }

  // Si el navegador reporta un MIME distinto a vacío y distinto a octet-stream genérico, debe coincidir con una categoría permitida compatible.
  if (mime && mime !== 'application/octet-stream' && !mimeCategory) {
    return {
      valid: false,
      reasonCode: 'UNSUPPORTED_TYPE',
      errorMessage:
        'El contenido del archivo no coincide con un formato autorizado (Word, Excel, PowerPoint, PDF o imagen).',
    };
  }

  if (mimeCategory && mimeCategory !== extCategory) {
    // Excepción benigna: algunos navegadores etiquetan .csv como text/plain o Excel viejo; si ambos son categorías distintas (ej. imagen renombrada a .pdf), rechazar.
    return {
      valid: false,
      reasonCode: 'UNSUPPORTED_TYPE',
      errorMessage:
        'La extensión del archivo no coincide con su tipo real. Sube un archivo válido de Word, Excel, PowerPoint, PDF o imagen.',
    };
  }

  return {
    valid: true,
    category: extCategory,
  };
}

export function detectFabiMention(text: string): boolean {
  const source = String(text || '');
  if (!source) return false;
  // Coincide con @Fabi precedido por inicio de texto o separador (no correo electrónico) y no seguido de dominio o letra.
  return /(?:^|[\s([{"',;:])@fabi(?=$|[\s.,;:!?)\]}"'])/i.test(source);
}

export function extractChatMentions(
  text: string,
  directory: readonly ChatDirectoryMember[],
): { mentions: ChatMention[]; mentionedUids: string[]; mentionsFabi: boolean } {
  const source = String(text || '');
  const mentionsFabi = detectFabiMention(source);
  const mentions: ChatMention[] = [];
  const seenUids = new Set<string>();

  if (mentionsFabi) {
    mentions.push({
      uid: FABI_SENDER_UID,
      username: FABI_USERNAME,
      displayName: FABI_DISPLAY_NAME,
      isFabi: true,
    });
    seenUids.add(FABI_SENDER_UID);
  }

  const tokenRegex = /(?:^|[\s([{"',;:])@([a-zA-Z0-9._-]{2,32})(?=$|[\s.,;:!?)\]}"'])/g;
  const byUsername = new Map<string, ChatDirectoryMember>();
  const byFirstName = new Map<string, ChatDirectoryMember>();

  for (const member of directory) {
    const uname = String(member.username || '').trim().toLowerCase();
    if (uname) byUsername.set(uname, member);
    const firstToken = buildUsernameHandle(member.displayName, null, member.uid);
    if (firstToken && !byFirstName.has(firstToken)) {
      byFirstName.set(firstToken, member);
    }
  }

  let match: RegExpExecArray | null = null;
  while ((match = tokenRegex.exec(source)) !== null) {
    const handle = match[1].toLowerCase();
    if (handle === 'fabi') continue;
    const found = byUsername.get(handle) || byFirstName.get(handle);
    if (found && !seenUids.has(found.uid)) {
      seenUids.add(found.uid);
      mentions.push({
        uid: found.uid,
        username: found.username,
        displayName: found.displayName,
        isFabi: false,
      });
    }
  }

  const mentionedUids = mentions.filter((m) => !m.isFabi).map((m) => m.uid);
  return { mentions, mentionedUids, mentionsFabi };
}

function getTargetModuleForEntity(entityType: ChatRecordEntityType): ChatRecordReference['targetModule'] {
  switch (entityType) {
    case 'LOTE':
      return 'INVENTARIOS';
    case 'VENTA':
    case 'COBRO':
      return 'VENTAS_COBRANZA';
    case 'COMPRA':
      return 'PROVEEDORES_COMPRAS';
  }
}

export function extractChatRecordReferences(
  text: string,
  catalog: readonly ChatRecordReference[] = [],
  explicitSelections: readonly ChatRecordReference[] = [],
): ChatRecordReference[] {
  const result: ChatRecordReference[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (ref: ChatRecordReference) => {
    const key = `${ref.entityType}:${ref.recordId.toUpperCase()}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      result.push(ref);
    }
  };

  for (const selected of explicitSelections) {
    pushUnique(selected);
  }

  const source = String(text || '');
  // Soporta #LOTE-123, #VENTA-V001, #COBRO-C12, #COMPRA-P90, @LOTE:123, @VENTA-V001, etc.
  const tagRegex = /(?:^|[\s([{"',;:])([#@])(LOTE|VENTA|COBRO|COMPRA)[:\-_]([a-zA-Z0-9._-]{1,48})/gi;
  let match: RegExpExecArray | null = null;
  while ((match = tagRegex.exec(source)) !== null) {
    const entityType = match[2].toUpperCase() as ChatRecordEntityType;
    const rawCode = match[3].trim();
    const matchedCatalog = catalog.find(
      (item) =>
        item.entityType === entityType &&
        (item.recordId.toLowerCase() === rawCode.toLowerCase() ||
          item.code.toLowerCase() === rawCode.toLowerCase()),
    );
    if (matchedCatalog) {
      pushUnique(matchedCatalog);
    } else {
      pushUnique({
        entityType,
        recordId: rawCode,
        code: `${entityType}-${rawCode}`,
        label: `${entityType} ${rawCode}`,
        targetModule: getTargetModuleForEntity(entityType),
      });
    }
  }

  return result;
}

export interface FifoRotationCandidate {
  id: string;
  createdAtMs: number;
}

export interface FifoRotationPlan<T extends FifoRotationCandidate> {
  kept: T[];
  toDelete: T[];
  excessCount: number;
}

/**
 * Política estricta de retención:
 * - Hasta `maxLimit` (500) mensajes por conversación, se conservan indefinidamente sin caducidad por fecha.
 * - Solo al superar `maxLimit`, se identifican exactamente los `length - maxLimit` mensajes más antiguos (FIFO) para rotación automática.
 */
export function computeFifoRotationPlan<T extends FifoRotationCandidate>(
  messages: readonly T[],
  maxLimit: number = MAX_CHAT_MESSAGES_PER_CONVERSATION,
): FifoRotationPlan<T> {
  const safeLimit = Math.max(1, Math.floor(maxLimit));
  const sorted = [...messages].sort((a, b) => {
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.id.localeCompare(b.id);
  });

  if (sorted.length <= safeLimit) {
    return {
      kept: sorted,
      toDelete: [],
      excessCount: 0,
    };
  }

  const excessCount = sorted.length - safeLimit;
  return {
    toDelete: sorted.slice(0, excessCount),
    kept: sorted.slice(excessCount),
    excessCount,
  };
}

export function canUserReadConversation(
  userUid: string | null | undefined,
  userRole: string | null | undefined,
  conversation: Pick<ChatConversation, 'id' | 'type' | 'participantUids'>,
): boolean {
  if (!userUid) return false;
  if (conversation.type === 'GRUPAL' || conversation.id === CHAT_GROUP_CONVERSATION_ID) {
    return true;
  }
  if (conversation.participantUids.includes(userUid)) {
    return true;
  }
  return String(userRole || '').toUpperCase() === 'SUPERADMIN';
}

export function canUserWriteConversation(
  userUid: string | null | undefined,
  _userRole: string | null | undefined,
  conversation: Pick<ChatConversation, 'id' | 'type' | 'participantUids'>,
): boolean {
  if (!userUid) return false;
  if (conversation.type === 'GRUPAL' || conversation.id === CHAT_GROUP_CONVERSATION_ID) {
    return true;
  }
  return conversation.participantUids.includes(userUid);
}

export function isSuperAdminAuditReadOnly(
  userUid: string | null | undefined,
  userRole: string | null | undefined,
  conversation: Pick<ChatConversation, 'type' | 'participantUids'>,
): boolean {
  if (!userUid) return false;
  return (
    conversation.type === 'PRIVADO' &&
    String(userRole || '').toUpperCase() === 'SUPERADMIN' &&
    !conversation.participantUids.includes(userUid)
  );
}

export function deduplicateChatOfflineQueue(items: readonly ChatOfflineQueueItem[]): ChatOfflineQueueItem[] {
  const byClientId = new Map<string, ChatOfflineQueueItem>();
  for (const item of items) {
    const key = String(item.clientMessageId || '').trim();
    if (!key) continue;
    const existing = byClientId.get(key);
    if (!existing) {
      byClientId.set(key, item);
    } else if (item.attempts > existing.attempts) {
      byClientId.set(key, item);
    }
  }
  return Array.from(byClientId.values()).sort((a, b) => {
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.clientMessageId.localeCompare(b.clientMessageId);
  });
}

export function mergeChatMessagesWithOffline(
  liveMessages: readonly ChatMessage[],
  offlineQueue: readonly ChatOfflineQueueItem[],
  conversationId: string,
  maxLimit: number = MAX_CHAT_MESSAGES_PER_CONVERSATION,
): ChatMessage[] {
  const byClientKey = new Map<string, ChatMessage>();

  for (const live of liveMessages) {
    if (live.conversationId !== conversationId) continue;
    const key = live.clientMessageId || live.id;
    byClientKey.set(key, { ...live, deliveryStatus: 'SENT' });
  }

  for (const queued of deduplicateChatOfflineQueue(offlineQueue)) {
    if (queued.conversationId !== conversationId) continue;
    const expectedDocId = buildDeterministicMessageDocId(queued.clientMessageId);
    if (byClientKey.has(queued.clientMessageId) || byClientKey.has(expectedDocId)) {
      continue;
    }
    const alreadyInLiveById = liveMessages.some(
      (m) => m.id === expectedDocId || m.clientMessageId === queued.clientMessageId,
    );
    if (alreadyInLiveById) continue;

    byClientKey.set(queued.clientMessageId, {
      id: expectedDocId,
      clientMessageId: queued.clientMessageId,
      conversationId: queued.conversationId,
      conversationType: queued.conversationType,
      participantUids: queued.participantUids,
      senderUid: queued.senderUid,
      senderName: queued.senderName,
      senderUsername: queued.senderUsername,
      senderRole: queued.senderRole,
      text: queued.text,
      createdAtMs: queued.createdAtMs,
      attachment: null,
      mentions: queued.mentions,
      mentionedUids: queued.mentionedUids,
      mentionsFabi: queued.mentionsFabi,
      recordRefs: queued.recordRefs,
      isFabi: false,
      deliveryStatus: queued.lastError ? 'FAILED' : 'PENDING_OFFLINE',
      pendingLocalFileName: queued.localAttachmentMeta?.name,
    });
  }

  const merged = Array.from(byClientKey.values());
  return computeFifoRotationPlan(merged, maxLimit).kept;
}

export function buildPendingLoginChatAlert(
  userUid: string,
  conversations: readonly ChatConversation[],
  notifications: readonly ChatNotification[],
  readStates: readonly ChatReadState[],
): ChatPendingLoginSummary {
  if (!userUid) {
    return {
      hasPending: false,
      unreadMentionsCount: 0,
      unreadConversationsCount: 0,
      totalBadgeCount: 0,
      items: [],
    };
  }

  const readMap = new Map<string, number>();
  for (const st of readStates) {
    if (st.userUid === userUid) {
      readMap.set(st.conversationId, st.lastReadAtMs);
    }
  }

  const unreadNotifs = notifications.filter((n) => n.recipientUid === userUid && !n.read);
  const mentionsByConv = new Map<string, ChatNotification[]>();
  let unreadMentionsCount = 0;

  for (const notif of unreadNotifs) {
    if (notif.type === 'MENTION') {
      unreadMentionsCount += 1;
    }
    const list = mentionsByConv.get(notif.conversationId) || [];
    list.push(notif);
    mentionsByConv.set(notif.conversationId, list);
  }

  const itemMap = new Map<string, ChatPendingLoginItem>();

  // Evaluar conversaciones propias donde hay mensajes posteriores al último leído
  for (const conv of conversations) {
    const isOwnConv =
      conv.type === 'GRUPAL' || conv.id === CHAT_GROUP_CONVERSATION_ID || conv.participantUids.includes(userUid);
    if (!isOwnConv) continue; // No generar alertas de login por chats privados ajenos en modo auditoría SUPERADMIN

    const lastReadAt = readMap.get(conv.id) ?? 0;
    const convNotifs = mentionsByConv.get(conv.id) || [];
    const convMentions = convNotifs.filter((n) => n.type === 'MENTION').length;
    const hasUnreadByTimestamp =
      conv.lastMessageAtMs > 0 &&
      conv.lastMessageAtMs > lastReadAt &&
      conv.lastMessageSenderUid !== userUid;

    if (hasUnreadByTimestamp || convNotifs.length > 0) {
      const latestNotif = [...convNotifs].sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
      const latestAtMs = Math.max(conv.lastMessageAtMs || 0, latestNotif?.createdAtMs || 0);
      itemMap.set(conv.id, {
        conversationId: conv.id,
        conversationTitle: conv.title,
        conversationType: conv.type,
        unreadMentions: convMentions,
        hasUnreadMessages: hasUnreadByTimestamp || convNotifs.some((n) => n.type !== 'MENTION'),
        latestPreview: conv.lastMessagePreview || latestNotif?.preview || 'Nuevo mensaje',
        latestSenderName: conv.lastMessageSenderName || latestNotif?.senderName || 'Usuario',
        latestAtMs,
      });
    }
  }

  // Incluir notificaciones pendientes de conversaciones aún no cargadas en memoria
  for (const [convId, convNotifs] of mentionsByConv.entries()) {
    if (itemMap.has(convId)) continue;
    const sorted = [...convNotifs].sort((a, b) => b.createdAtMs - a.createdAtMs);
    const latest = sorted[0];
    itemMap.set(convId, {
      conversationId: convId,
      conversationTitle: latest.conversationTitle || (latest.conversationType === 'GRUPAL' ? 'Chat Grupal General' : 'Mensaje Privado'),
      conversationType: latest.conversationType,
      unreadMentions: convNotifs.filter((n) => n.type === 'MENTION').length,
      hasUnreadMessages: true,
      latestPreview: latest.preview,
      latestSenderName: latest.senderName,
      latestAtMs: latest.createdAtMs,
    });
  }

  const items = Array.from(itemMap.values()).sort((a, b) => b.latestAtMs - a.latestAtMs);
  const unreadConversationsCount = items.length;
  const totalBadgeCount = Math.max(unreadNotifs.length, unreadConversationsCount);

  return {
    hasPending: items.length > 0,
    unreadMentionsCount,
    unreadConversationsCount,
    totalBadgeCount,
    items,
  };
}

export function formatChatTimestamp(epochMs: number): string {
  const date = new Date(Number.isFinite(epochMs) && epochMs > 0 ? epochMs : Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatFileSizeShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildConversationDisplayTitle(
  conv: ChatConversation,
  currentUserUid: string,
): string {
  if (conv.type === 'GRUPAL' || conv.id === CHAT_GROUP_CONVERSATION_ID) {
    return conv.title || 'Chat Grupal General';
  }
  const participantList = Object.values(conv.participants || {});
  if (conv.participantUids.includes(currentUserUid)) {
    const other = participantList.find((p) => p.uid !== currentUserUid);
    if (other) return `${other.displayName} (@${other.username})`;
  }
  if (participantList.length >= 2) {
    return `${participantList[0].displayName} ↔ ${participantList[1].displayName}`;
  }
  return conv.title || 'Conversación Privada';
}
