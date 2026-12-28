/**
 * Servicio de Mensajería Interna en Tiempo Real (Módulo Aislado)
 * - Inmutable: no expone ni ejecuta operaciones de edición ni borrado de mensajes desde cliente.
 * - Tiempo real: listeners onSnapshot sobre Firestore con cumplimiento estricto de reglas de seguridad.
 * - Offline-first sin duplicados: cola local persistente + ID de documento determinista por clientMessageId.
 * - Adjuntos seguros: validación previa Word/Excel/PowerPoint/PDF/Imagen <= 10 MB; audio y video rechazados antes de subir.
 * - @Fabi bajo demanda: solo se invoca cuando el mensaje menciona explícitamente @Fabi.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  auth,
  db,
  firebaseConfig,
  handleFirestoreError,
  OperationType,
  storage,
} from '../firebase/config';
import type { UserProfile, UserRole } from '../context/AuthContext';
import {
  CHAT_GROUP_CONVERSATION_ID,
  FABI_DISPLAY_NAME,
  FABI_SENDER_UID,
  FABI_USERNAME,
  MAX_CHAT_MESSAGES_PER_CONVERSATION,
  type ChatAttachment,
  type ChatConversation,
  type ChatDirectoryMember,
  type ChatMessage,
  type ChatNotification,
  type ChatOfflineQueueItem,
  type ChatReadState,
  type ChatRecordReference,
} from '../types/internalChat';
import {
  buildDeterministicMessageDocId,
  buildPrivateConversationId,
  buildUsernameHandle,
  canUserWriteConversation,
  computeFifoRotationPlan,
  deduplicateChatOfflineQueue,
  extractChatMentions,
  extractChatRecordReferences,
  validateChatAttachment,
} from './internalChatDomain';

const OFFLINE_QUEUE_STORAGE_KEY = 'puro_apure_internal_chat_offline_queue_v1';
const BLOB_DB_NAME = 'puro_apure_chat_blobs_v1';
const BLOB_STORE_NAME = 'pending_files';

type QueueListener = (queue: ChatOfflineQueueItem[]) => void;

const queueListeners = new Set<QueueListener>();
let isFlushingQueue = false;

function hasWindow(): boolean {
  return typeof window !== 'undefined';
}

function generateClientMessageId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `c_${Date.now()}_${rand}`;
}

export function readChatOfflineQueue(): ChatOfflineQueueItem[] {
  if (!hasWindow()) return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return deduplicateChatOfflineQueue(parsed);
  } catch {
    return [];
  }
}

function writeChatOfflineQueue(items: ChatOfflineQueueItem[]): void {
  const clean = deduplicateChatOfflineQueue(items);
  if (hasWindow()) {
    try {
      window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Ignorar cuota localStorage llena
    }
  }
  queueListeners.forEach((cb) => cb(clean));
}

export function subscribeChatOfflineQueue(listener: QueueListener): () => void {
  queueListeners.add(listener);
  listener(readChatOfflineQueue());
  return () => {
    queueListeners.delete(listener);
  };
}

// Almacén ligero en IndexedDB para preservar adjuntos pendientes mientras el dispositivo está offline
function openBlobDb(): Promise<IDBDatabase | null> {
  if (!hasWindow() || !window.indexedDB) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(BLOB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(BLOB_STORE_NAME)) {
          database.createObjectStore(BLOB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function savePendingBlob(clientMessageId: string, file: File): Promise<void> {
  const database = await openBlobDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(BLOB_STORE_NAME, 'readwrite');
      tx.objectStore(BLOB_STORE_NAME).put(file, clientMessageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadPendingBlob(clientMessageId: string): Promise<File | null> {
  const database = await openBlobDb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(BLOB_STORE_NAME, 'readonly');
      const req = tx.objectStore(BLOB_STORE_NAME).get(clientMessageId);
      req.onsuccess = () => resolve((req.result as File) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function deletePendingBlob(clientMessageId: string): Promise<void> {
  const database = await openBlobDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(BLOB_STORE_NAME, 'readwrite');
      tx.objectStore(BLOB_STORE_NAME).delete(clientMessageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function getBearerHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    if (auth?.currentUser) {
      const token = await auth.currentUser.getIdToken(forceRefresh);
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Continuar sin token si está offline
  }
  return headers;
}

export async function syncCurrentUserToChatDirectory(profile: UserProfile): Promise<void> {
  if (!db || !profile?.uid) return;
  const username = buildUsernameHandle(profile.displayName, profile.email, profile.uid);
  const payload: ChatDirectoryMember = {
    uid: profile.uid,
    displayName: (profile.displayName || username).slice(0, 120),
    username,
    role: profile.role || 'USUARIO',
    updatedAtMs: Date.now(),
  };
  try {
    await setDoc(doc(db, 'chat_directory', profile.uid), payload, { merge: true });
  } catch {
    // No bloquear sesión si está offline o reglas aún no desplegadas
  }
}

export async function fetchServerChatDirectory(): Promise<ChatDirectoryMember[]> {
  try {
    const headers = await getBearerHeaders();
    const res = await fetch('/api/chat/directory', { method: 'GET', headers });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.members) ? data.members : [];
  } catch {
    return [];
  }
}

export function subscribeChatDirectory(
  onUpdate: (members: ChatDirectoryMember[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  if (!db) {
    onUpdate([]);
    return () => {};
  }
  const dirRef = collection(db, 'chat_directory');
  return onSnapshot(
    dirRef,
    (snap) => {
      const members: ChatDirectoryMember[] = snap.docs
        .map((d) => d.data() as ChatDirectoryMember)
        .filter((m) => Boolean(m?.uid))
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'es'));
      onUpdate(members);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'chat_directory');
      } catch {
        // Error ya registrado en formato JSON estructurado
      }
    },
  );
}

export async function ensureGroupConversationExists(sender: UserProfile): Promise<ChatConversation> {
  const now = Date.now();
  const baseGroup: ChatConversation = {
    id: CHAT_GROUP_CONVERSATION_ID,
    type: 'GRUPAL',
    title: 'Chat Grupal General',
    participantUids: [],
    participants: {},
    createdAtMs: now,
    updatedAtMs: now,
    lastMessageAtMs: 0,
    lastMessagePreview: 'Canal abierto para todo el equipo de Puro Apure ERP',
    lastMessageSenderUid: sender.uid,
    lastMessageSenderName: sender.displayName || 'Sistema',
  };

  if (!db) return baseGroup;

  const groupRef = doc(db, 'chat_conversations', CHAT_GROUP_CONVERSATION_ID);
  try {
    const snap = await getDoc(groupRef);
    if (snap.exists()) {
      return snap.data() as ChatConversation;
    }
    await setDoc(groupRef, baseGroup);
    return baseGroup;
  } catch {
    return baseGroup;
  }
}

export async function getOrCreatePrivateConversation(
  currentUser: UserProfile,
  targetUser: ChatDirectoryMember,
): Promise<ChatConversation> {
  const convId = buildPrivateConversationId(currentUser.uid, targetUser.uid);
  const participantUids = [currentUser.uid, targetUser.uid].sort((a, b) => a.localeCompare(b));
  const currentUsername = buildUsernameHandle(currentUser.displayName, currentUser.email, currentUser.uid);
  const now = Date.now();

  const payload: ChatConversation = {
    id: convId,
    type: 'PRIVADO',
    title: `${currentUser.displayName || currentUsername} ↔ ${targetUser.displayName}`,
    participantUids,
    participants: {
      [currentUser.uid]: {
        uid: currentUser.uid,
        displayName: currentUser.displayName || currentUsername,
        username: currentUsername,
        role: currentUser.role,
      },
      [targetUser.uid]: {
        uid: targetUser.uid,
        displayName: targetUser.displayName,
        username: targetUser.username,
        role: String(targetUser.role || 'USUARIO'),
      },
    },
    createdAtMs: now,
    updatedAtMs: now,
    lastMessageAtMs: 0,
    lastMessagePreview: 'Conversación privada iniciada',
    lastMessageSenderUid: currentUser.uid,
    lastMessageSenderName: currentUser.displayName || currentUsername,
  };

  if (!db) return payload;

  const convRef = doc(db, 'chat_conversations', convId);
  try {
    const snap = await getDoc(convRef);
    if (snap.exists()) {
      return snap.data() as ChatConversation;
    }
    await setDoc(convRef, payload);
    return payload;
  } catch {
    return payload;
  }
}

export function subscribeUserConversations(
  userUid: string,
  userRole: UserRole,
  onUpdate: (conversations: ChatConversation[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  if (!db || !userUid) {
    onUpdate([]);
    return () => {};
  }

  // SUPERADMIN puede leer la colección completa (grupal + propios + auditoría de privados ajenos)
  if (userRole === 'SUPERADMIN') {
    return onSnapshot(
      collection(db, 'chat_conversations'),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ChatConversation)
          .sort((a, b) => {
            if (a.id === CHAT_GROUP_CONVERSATION_ID) return -1;
            if (b.id === CHAT_GROUP_CONVERSATION_ID) return 1;
            return (b.lastMessageAtMs || b.updatedAtMs || 0) - (a.lastMessageAtMs || a.updatedAtMs || 0);
          });
        onUpdate(list);
      },
      (err) => {
        if (onError) onError(err);
      },
    );
  }

  // Para ADMIN, VENDEDOR, OBRERO y USUARIO: suscripción dual estricto-cumplimiento con reglas Firestore
  let groupConv: ChatConversation | null = null;
  let privateConvs: ChatConversation[] = [];

  const emitMerged = () => {
    const map = new Map<string, ChatConversation>();
    if (groupConv) map.set(groupConv.id, groupConv);
    for (const c of privateConvs) {
      map.set(c.id, c);
    }
    const merged = Array.from(map.values()).sort((a, b) => {
      if (a.id === CHAT_GROUP_CONVERSATION_ID) return -1;
      if (b.id === CHAT_GROUP_CONVERSATION_ID) return 1;
      return (b.lastMessageAtMs || b.updatedAtMs || 0) - (a.lastMessageAtMs || a.updatedAtMs || 0);
    });
    onUpdate(merged);
  };

  const unsubGroup = onSnapshot(
    doc(db, 'chat_conversations', CHAT_GROUP_CONVERSATION_ID),
    (snap) => {
      groupConv = snap.exists() ? (snap.data() as ChatConversation) : null;
      emitMerged();
    },
    (err) => {
      if (onError) onError(err);
    },
  );

  const privQuery = query(
    collection(db, 'chat_conversations'),
    where('participantUids', 'array-contains', userUid),
  );
  const unsubPrivate = onSnapshot(
    privQuery,
    (snap) => {
      privateConvs = snap.docs.map((d) => d.data() as ChatConversation);
      emitMerged();
    },
    (err) => {
      if (onError) onError(err);
    },
  );

  return () => {
    unsubGroup();
    unsubPrivate();
  };
}

export function subscribeConversationMessages(
  conversation: Pick<ChatConversation, 'id' | 'type' | 'participantUids'>,
  userUid: string,
  userRole: UserRole,
  onUpdate: (messages: ChatMessage[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  if (!db || !conversation?.id || !userUid) {
    onUpdate([]);
    return () => {};
  }

  const messagesCol = collection(db, 'chat_messages');
  let q;

  // Consultas de campo único compatibles 100% con firestore.rules (allow list) SIN requerir índices compuestos
  // para evitar bloqueos FAILED_PRECONDITION en producción; el orden cronológico y tope FIFO de 500 se garantizan en cliente y rotación servidor.
  if (conversation.type === 'GRUPAL' || conversation.id === CHAT_GROUP_CONVERSATION_ID) {
    q = query(messagesCol, where('conversationType', '==', 'GRUPAL'));
  } else if (conversation.participantUids.includes(userUid)) {
    q = query(messagesCol, where('participantUids', 'array-contains', userUid));
  } else if (userRole === 'SUPERADMIN') {
    q = query(messagesCol, where('conversationId', '==', conversation.id));
  } else {
    onUpdate([]);
    return () => {};
  }

  const targetConversationId =
    conversation.type === 'GRUPAL' || conversation.id === CHAT_GROUP_CONVERSATION_ID
      ? CHAT_GROUP_CONVERSATION_ID
      : conversation.id;

  return onSnapshot(
    q,
    (snap) => {
      const raw = snap.docs
        .map((d) => ({
          ...(d.data() as ChatMessage),
          id: d.id,
          deliveryStatus: 'SENT' as const,
        }))
        .filter((m) => m.conversationId === targetConversationId);
      const chronological = computeFifoRotationPlan(raw, MAX_CHAT_MESSAGES_PER_CONVERSATION).kept;
      onUpdate(chronological);
    },
    (err) => {
      if (onError) onError(err);
    },
  );
}

export function subscribeUserChatNotifications(
  userUid: string,
  onUpdate: (notifications: ChatNotification[]) => void,
): Unsubscribe {
  if (!db || !userUid) {
    onUpdate([]);
    return () => {};
  }

  // Consulta de campo único (sin índice compuesto requerido) compatible con allow list de chat_notifications
  const q = query(collection(db, 'chat_notifications'), where('recipientUid', '==', userUid));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as ChatNotification), id: d.id }))
        .filter((n) => !n.read)
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
        .slice(0, 100);
      onUpdate(list);
    },
    () => {
      // Silencioso en caso de desconexión transitoria
    },
  );
}

export function subscribeUserReadStates(
  userUid: string,
  onUpdate: (states: ChatReadState[]) => void,
): Unsubscribe {
  if (!db || !userUid) {
    onUpdate([]);
    return () => {};
  }

  const q = query(collection(db, 'chat_read_states'), where('userUid', '==', userUid));

  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => ({ ...(d.data() as ChatReadState), id: d.id })));
    },
    () => {},
  );
}

export async function markConversationAsRead(
  userUid: string,
  conversationId: string,
  unreadNotifications: readonly ChatNotification[],
): Promise<void> {
  if (!db || !userUid || !conversationId) return;
  const now = Date.now();
  const stateId = `${userUid}__${conversationId}`;

  try {
    await setDoc(
      doc(db, 'chat_read_states', stateId),
      {
        id: stateId,
        userUid,
        conversationId,
        lastReadAtMs: now,
        updatedAtMs: now,
      },
      { merge: true },
    );
  } catch {
    // No bloquear si offline
  }

  const toMark = unreadNotifications.filter(
    (n) => n.recipientUid === userUid && n.conversationId === conversationId && !n.read,
  );
  await Promise.all(
    toMark.map((n) =>
      updateDoc(doc(db, 'chat_notifications', n.id), {
        read: true,
        readAtMs: now,
      }).catch(() => {}),
    ),
  );
}

async function uploadAttachmentToStorage(
  conversationId: string,
  senderUid: string,
  messageDocId: string,
  file: File,
  category: ChatAttachment['category'],
): Promise<ChatAttachment> {
  if (!storage) {
    throw new Error('Firebase Storage no está disponible en este momento.');
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  const storagePath = `chat_adjuntos/${conversationId}/${senderUid}/${messageDocId}_${safeName}`;
  const storageRef = ref(storage, storagePath);
  const contentType = file.type || 'application/octet-stream';

  await uploadBytes(storageRef, file, {
    contentType,
    customMetadata: {
      conversationId,
      senderUid,
      category,
      originalName: file.name.slice(0, 180),
    },
  });

  const downloadUrl = await getDownloadURL(storageRef);

  return {
    name: file.name.slice(0, 240),
    mimeType: contentType,
    sizeBytes: file.size,
    category,
    storagePath,
    downloadUrl,
  };
}

async function triggerServerRotation(conversationId: string): Promise<void> {
  try {
    const headers = await getBearerHeaders();
    await fetch('/api/chat/rotate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ conversationId }),
    });
  } catch {
    // Rotación best-effort; la vista cliente mantiene el tope estricto de 500
  }
}

async function postFabiReplyIfMentioned(params: {
  conversation: ChatConversation;
  triggerMessage: ChatMessage;
  recentThreadMessages: readonly ChatMessage[];
  senderProfile: UserProfile;
}): Promise<void> {
  if (!params.triggerMessage.mentionsFabi || !db) return;

  const fabiDocId = buildDeterministicMessageDocId(`fabi_${params.triggerMessage.clientMessageId}`);
  const fabiRef = doc(db, 'chat_messages', fabiDocId);

  try {
    // Idempotencia: nunca duplicar respuesta de Fabi para el mismo mensaje humano
    const existingSnap = await getDoc(fabiRef);
    if (existingSnap.exists()) return;

    const recentContext = params.recentThreadMessages
      .slice(-6)
      .map((m) => `[${m.senderName} (${m.senderRole})]: ${m.text || (m.attachment ? `Adjunto: ${m.attachment.name}` : '')}`)
      .join('\n');

    const linkedRecordsSummary =
      params.triggerMessage.recordRefs.length > 0
        ? `\nRegistros enlazados en este mensaje: ${params.triggerMessage.recordRefs
            .map((r) => `${r.entityType} ${r.code} (${r.label})`)
            .join(', ')}.`
        : '';

    const promptText = [
      `Responde dentro del hilo de Mensajería Interna (${params.conversation.type === 'GRUPAL' ? 'Chat Grupal' : 'Chat Privado'}) a la mención directa hecha por ${params.triggerMessage.senderName} (${params.triggerMessage.senderRole}).`,
      'Sé breve, concreto, basado solo en el contexto del ERP y no reemplaces el debate humano.',
      linkedRecordsSummary,
      recentContext ? `\nÚltimos mensajes del hilo:\n${recentContext}` : '',
      `\nMensaje donde te mencionaron:\n${params.triggerMessage.text}`,
    ]
      .filter(Boolean)
      .join('\n');

    const requestBody = JSON.stringify({
      userMessage: promptText,
      currentModule: 'MENSAJERIA',
      userName: params.senderProfile.displayName,
      currentActivity: `Participación bajo mención @Fabi en ${params.conversation.title}`,
    });
    const executeFabiChatFetch = async (forceRefresh: boolean) => {
      const headers = await getBearerHeaders(forceRefresh);
      return fetch('/api/askGeminiAssistant', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: requestBody,
      });
    };
    let res = await executeFabiChatFetch(false);
    if (res.status === 401 || res.status === 502 || res.status === 503 || res.status === 504) {
      res = await executeFabiChatFetch(res.status === 401);
    }

    const data = res.ok ? await res.json() : null;
    const replyText =
      typeof data?.reply === 'string' && data.reply.trim()
        ? data.reply.trim().slice(0, 3800)
        : 'Recibí tu mención @Fabi, pero no pude completar la respuesta en este momento. Intenta mencionarme nuevamente en unos segundos.';

    const now = Date.now();
    const fabiMessage: ChatMessage = {
      id: fabiDocId,
      clientMessageId: `fabi_${params.triggerMessage.clientMessageId}`,
      conversationId: params.conversation.id,
      conversationType: params.conversation.type,
      participantUids: params.conversation.participantUids,
      senderUid: FABI_SENDER_UID,
      senderName: FABI_DISPLAY_NAME,
      senderUsername: FABI_USERNAME,
      senderRole: 'ASISTENTE',
      text: replyText,
      createdAtMs: now,
      attachment: null,
      mentions: [],
      mentionedUids: [],
      mentionsFabi: false,
      recordRefs: params.triggerMessage.recordRefs,
      isFabi: true,
      triggeredByUid: params.triggerMessage.senderUid,
      replyToMessageId: params.triggerMessage.id,
    };

    await setDoc(fabiRef, fabiMessage);
    await updateDoc(doc(db, 'chat_conversations', params.conversation.id), {
      updatedAtMs: now,
      lastMessageAtMs: now,
      lastMessagePreview: `Fabi: ${replyText.slice(0, 120)}`,
      lastMessageSenderUid: FABI_SENDER_UID,
      lastMessageSenderName: FABI_DISPLAY_NAME,
    }).catch(() => {});

    void triggerServerRotation(params.conversation.id);
  } catch {
    // No interrumpir el envío humano si Fabi falla
  }
}

export interface SendChatMessageInput {
  conversation: ChatConversation;
  senderProfile: UserProfile;
  text: string;
  file?: File | null;
  directory: readonly ChatDirectoryMember[];
  recordCatalog?: readonly ChatRecordReference[];
  explicitRecordRefs?: readonly ChatRecordReference[];
  recentThreadMessages?: readonly ChatMessage[];
  clientMessageId?: string;
  createdAtMs?: number;
}

export interface SendChatMessageOutcome {
  status: 'SENT' | 'QUEUED_OFFLINE';
  messageId: string;
  clientMessageId: string;
  deduplicated?: boolean;
}

export function formatChatFirestoreError(
  err: unknown,
  operation: 'get' | 'create' | 'update' | 'list',
  docPath: string,
  databaseId: string = firebaseConfig.firestoreDatabaseId || '(default)',
): Error {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Error de Firestore');
  const code = (err as { code?: string } | null)?.code || '';
  const isPermission =
    code === 'permission-denied' || rawMessage.toLowerCase().includes('missing or insufficient permissions');

  if (isPermission) {
    const detailed = new Error(
      `Permisos insuficientes en Firestore (${docPath} · ${operation} · base ${databaseId}): ${rawMessage}. Verifica que las reglas de Mensajería Interna (Sección 14) estén publicadas en la raíz de match /databases/{database}/documents en la base ${databaseId}.`,
    );
    (detailed as any).code = code || 'permission-denied';
    (detailed as any).firestorePath = docPath;
    (detailed as any).firestoreOperation = operation;
    (detailed as any).firestoreDatabaseId = databaseId;
    return detailed;
  }

  const wrapped = new Error(`${rawMessage} [${docPath} · ${operation}]`);
  (wrapped as any).code = code;
  (wrapped as any).firestorePath = docPath;
  (wrapped as any).firestoreOperation = operation;
  return wrapped;
}

async function deliverMessageOnline(
  item: ChatOfflineQueueItem,
  conversation: ChatConversation,
  senderProfile: UserProfile,
  fileToUpload: File | null,
  recentThreadMessages: readonly ChatMessage[] = [],
  isRetry: boolean = false,
): Promise<{ messageId: string; deduplicated: boolean }> {
  if (!db) {
    throw new Error('Base de datos Firestore no inicializada.');
  }

  const activeAuthUser = auth?.currentUser || null;
  if (!activeAuthUser?.uid) {
    throw new Error(
      'Tu sesión de Firebase Auth no está activa todavía. Recarga la página o vuelve a iniciar sesión para enviar mensajes.',
    );
  }
  if (activeAuthUser.uid !== item.senderUid) {
    throw new Error(
      'La sesión activa no coincide con el remitente del mensaje. Cierra e inicia sesión nuevamente.',
    );
  }

  const messageDocId = buildDeterministicMessageDocId(item.clientMessageId);
  const msgPath = `chat_messages/${messageDocId}`;
  const msgRef = doc(db, 'chat_messages', messageDocId);

  // Garantía estricta anti-duplicado en reintentos de cola offline sin penalizar envíos nuevos
  if (isRetry) {
    try {
      const existing = await getDoc(msgRef);
      if (existing.exists()) {
        return { messageId: messageDocId, deduplicated: true };
      }
    } catch {
      // Si el pre-chequeo falla, continuar hacia setDoc (que reportará el error exacto si aplica)
    }
  }

  let uploadedAttachment: ChatAttachment | null = null;
  if (fileToUpload) {
    const validation = validateChatAttachment({
      name: fileToUpload.name,
      type: fileToUpload.type,
      size: fileToUpload.size,
    });
    if (!validation.valid || !validation.category) {
      throw new Error(validation.errorMessage || 'Archivo adjunto no permitido.');
    }
    uploadedAttachment = await uploadAttachmentToStorage(
      item.conversationId,
      item.senderUid,
      messageDocId,
      fileToUpload,
      validation.category,
    );
  }

  // Asegurar existencia de la conversación padre antes de escribir el mensaje
  const convPath = `chat_conversations/${conversation.id}`;
  const convRef = doc(db, 'chat_conversations', conversation.id);
  const previewText =
    item.text.trim()
      ? item.text.trim().slice(0, 140)
      : uploadedAttachment
      ? `Adjunto (${uploadedAttachment.category}): ${uploadedAttachment.name}`
      : 'Mensaje';

  let convExists = false;
  try {
    const convSnap = await getDoc(convRef);
    convExists = convSnap.exists();
  } catch (err) {
    throw formatChatFirestoreError(err, 'get', convPath);
  }

  if (!convExists) {
    const convCreatePayload: ChatConversation = {
      id: conversation.id,
      type: conversation.type,
      title: conversation.title || (conversation.type === 'GRUPAL' ? 'Chat Grupal General' : 'Conversación Privada'),
      participantUids: Array.isArray(conversation.participantUids) ? conversation.participantUids : [],
      participants: conversation.participants || {},
      createdAtMs: conversation.createdAtMs > 0 ? conversation.createdAtMs : item.createdAtMs,
      updatedAtMs: Math.max(conversation.updatedAtMs || 0, item.createdAtMs),
      lastMessageAtMs: item.createdAtMs,
      lastMessagePreview: previewText,
      lastMessageSenderUid: item.senderUid,
      lastMessageSenderName: item.senderName,
    };

    try {
      await setDoc(convRef, convCreatePayload);
    } catch (err) {
      // Si otro usuario creó la conversación en paralelo justo antes, continuar si ya existe
      let createdByPeer = false;
      try {
        createdByPeer = (await getDoc(convRef)).exists();
      } catch {
        createdByPeer = false;
      }
      if (!createdByPeer) {
        throw formatChatFirestoreError(err, 'create', convPath);
      }
    }
  }

  const messagePayload: ChatMessage = {
    id: messageDocId,
    clientMessageId: item.clientMessageId,
    conversationId: item.conversationId,
    conversationType: item.conversationType,
    participantUids: item.participantUids,
    senderUid: item.senderUid,
    senderName: item.senderName,
    senderUsername: item.senderUsername,
    senderRole: item.senderRole,
    text: item.text.trim().slice(0, 4000),
    createdAtMs: item.createdAtMs,
    attachment: uploadedAttachment,
    mentions: item.mentions,
    mentionedUids: item.mentionedUids,
    mentionsFabi: item.mentionsFabi,
    recordRefs: item.recordRefs,
    isFabi: false,
    triggeredByUid: null,
    replyToMessageId: null,
  };

  try {
    await setDoc(msgRef, messagePayload);
  } catch (err) {
    // Como chat_messages es inmutable (allow update: if false), un reintento sobre un ID ya creado
    // puede responder permission-denied: comprobar si el documento ya existe para deduplicar.
    try {
      const checkExisting = await getDoc(msgRef);
      if (checkExisting.exists()) {
        return { messageId: messageDocId, deduplicated: true };
      }
    } catch {
      // Ignorar y propagar el error exacto de escritura
    }
    throw formatChatFirestoreError(err, 'create', msgPath);
  }

  // Actualizar resumen de conversación
  await updateDoc(convRef, {
    updatedAtMs: Math.max(Date.now(), item.createdAtMs),
    lastMessageAtMs: Math.max(conversation.lastMessageAtMs || 0, item.createdAtMs),
    lastMessagePreview: previewText,
    lastMessageSenderUid: item.senderUid,
    lastMessageSenderName: item.senderName,
  }).catch(() => {});

  // Notificaciones de menciones y mensajes privados (IDs deterministas -> cero duplicados)
  const notifiedUids = new Set<string>();
  const notifTasks: Promise<unknown>[] = [];

  for (const targetUid of item.mentionedUids) {
    if (!targetUid || targetUid === item.senderUid || notifiedUids.has(targetUid)) continue;
    notifiedUids.add(targetUid);
    const notifId = `notif_${messageDocId}_${targetUid}`.slice(0, 120);
    const notif: ChatNotification = {
      id: notifId,
      recipientUid: targetUid,
      conversationId: item.conversationId,
      conversationType: item.conversationType,
      conversationTitle: conversation.title,
      messageId: messageDocId,
      senderUid: item.senderUid,
      senderName: item.senderName,
      senderUsername: item.senderUsername,
      type: 'MENTION',
      preview: previewText,
      createdAtMs: item.createdAtMs,
      read: false,
      readAtMs: null,
    };
    notifTasks.push(setDoc(doc(db, 'chat_notifications', notifId), notif).catch(() => {}));
  }

  if (item.conversationType === 'PRIVADO') {
    for (const participantUid of item.participantUids) {
      if (!participantUid || participantUid === item.senderUid || notifiedUids.has(participantUid)) {
        continue;
      }
      notifiedUids.add(participantUid);
      const notifId = `notif_${messageDocId}_${participantUid}`.slice(0, 120);
      const notif: ChatNotification = {
        id: notifId,
        recipientUid: participantUid,
        conversationId: item.conversationId,
        conversationType: 'PRIVADO',
        conversationTitle: conversation.title,
        messageId: messageDocId,
        senderUid: item.senderUid,
        senderName: item.senderName,
        senderUsername: item.senderUsername,
        type: 'DIRECT_MESSAGE',
        preview: previewText,
        createdAtMs: item.createdAtMs,
        read: false,
        readAtMs: null,
      };
      notifTasks.push(setDoc(doc(db, 'chat_notifications', notifId), notif).catch(() => {}));
    }
  }

  // Marcar conversación leída para el remitente
  const senderReadId = `${item.senderUid}__${item.conversationId}`;
  notifTasks.push(
    setDoc(
      doc(db, 'chat_read_states', senderReadId),
      {
        id: senderReadId,
        userUid: item.senderUid,
        conversationId: item.conversationId,
        lastReadAtMs: Math.max(Date.now(), item.createdAtMs),
        updatedAtMs: Date.now(),
      },
      { merge: true },
    ).catch(() => {}),
  );

  await Promise.all(notifTasks);

  // Rotación automática FIFO en servidor (>500 mensajes por conversación independiente)
  void triggerServerRotation(item.conversationId);

  // Participación de @Fabi exclusivamente bajo mención directa
  if (item.mentionsFabi) {
    void postFabiReplyIfMentioned({
      conversation,
      triggerMessage: messagePayload,
      recentThreadMessages,
      senderProfile,
    });
  }

  return { messageId: messageDocId, deduplicated: false };
}

export async function sendInternalChatMessage(
  input: SendChatMessageInput,
): Promise<SendChatMessageOutcome> {
  const { conversation, senderProfile, directory } = input;
  const trimmedText = String(input.text || '').trim();

  if (!canUserWriteConversation(senderProfile.uid, senderProfile.role, conversation)) {
    throw new Error(
      'Esta conversación privada está en modo auditoría de solo lectura. No puedes escribir en chats privados ajenos.',
    );
  }

  if (!trimmedText && !input.file) {
    throw new Error('Escribe un mensaje o adjunta un archivo permitido antes de enviar.');
  }

  let validatedAttachmentMeta: ChatOfflineQueueItem['localAttachmentMeta'] = null;
  if (input.file) {
    const validation = validateChatAttachment({
      name: input.file.name,
      type: input.file.type,
      size: input.file.size,
    });
    if (!validation.valid || !validation.category) {
      throw new Error(validation.errorMessage || 'Archivo adjunto no permitido.');
    }
    validatedAttachmentMeta = {
      name: input.file.name,
      mimeType: input.file.type || 'application/octet-stream',
      sizeBytes: input.file.size,
      category: validation.category,
    };
  }

  const clientMessageId = input.clientMessageId || generateClientMessageId();
  const messageId = buildDeterministicMessageDocId(clientMessageId);
  const createdAtMs = input.createdAtMs || Date.now();
  const senderUsername = buildUsernameHandle(senderProfile.displayName, senderProfile.email, senderProfile.uid);
  const { mentions, mentionedUids, mentionsFabi } = extractChatMentions(trimmedText, directory);
  const recordRefs = extractChatRecordReferences(
    trimmedText,
    input.recordCatalog || [],
    input.explicitRecordRefs || [],
  );

  const queueItem: ChatOfflineQueueItem = {
    clientMessageId,
    conversationId: conversation.id,
    conversationType: conversation.type,
    participantUids: conversation.participantUids,
    senderUid: senderProfile.uid,
    senderName: senderProfile.displayName || senderUsername,
    senderUsername,
    senderRole: senderProfile.role,
    text: trimmedText,
    createdAtMs,
    mentions,
    mentionedUids,
    mentionsFabi,
    recordRefs,
    hasLocalAttachment: Boolean(input.file),
    localAttachmentMeta: validatedAttachmentMeta,
    attempts: 0,
  };

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline || !db) {
    if (input.file) {
      await savePendingBlob(clientMessageId, input.file);
    }
    const current = readChatOfflineQueue();
    writeChatOfflineQueue([...current, queueItem]);
    return { status: 'QUEUED_OFFLINE', messageId, clientMessageId };
  }

  try {
    const delivery = await deliverMessageOnline(
      queueItem,
      conversation,
      senderProfile,
      input.file || null,
      input.recentThreadMessages || [],
    );
    return {
      status: 'SENT',
      messageId: delivery.messageId,
      clientMessageId,
      deduplicated: delivery.deduplicated,
    };
  } catch (err: any) {
    // Si falla por conectividad transitoria, encolar localmente con el mismo clientMessageId (sin duplicar)
    const msg = String(err?.message || '').toLowerCase();
    const looksLikeNetworkError =
      msg.includes('network') ||
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      msg.includes('failed to fetch') ||
      (typeof navigator !== 'undefined' && navigator.onLine === false);

    if (looksLikeNetworkError) {
      if (input.file) {
        await savePendingBlob(clientMessageId, input.file);
      }
      const current = readChatOfflineQueue();
      writeChatOfflineQueue([...current, { ...queueItem, attempts: 1 }]);
      return { status: 'QUEUED_OFFLINE', messageId, clientMessageId };
    }

    throw err;
  }
}

export interface OfflineFlushTransport {
  deliver(item: ChatOfflineQueueItem): Promise<{ delivered: boolean; deduplicated?: boolean }>;
}

/**
 * Motor idempotente de sincronización de cola offline.
 * Garantiza envío automático al reconectar con cero duplicados mediante clientMessageId determinista.
 */
export async function flushChatOfflineQueueWithTransport(
  queue: readonly ChatOfflineQueueItem[],
  transport: OfflineFlushTransport,
): Promise<{
  sentCount: number;
  deduplicatedCount: number;
  remainingQueue: ChatOfflineQueueItem[];
}> {
  const uniqueQueue = deduplicateChatOfflineQueue(queue);
  const remaining: ChatOfflineQueueItem[] = [];
  let sentCount = 0;
  let deduplicatedCount = 0;

  for (const item of uniqueQueue) {
    try {
      const res = await transport.deliver(item);
      if (res.delivered) {
        if (res.deduplicated) deduplicatedCount += 1;
        else sentCount += 1;
      } else {
        remaining.push({ ...item, attempts: item.attempts + 1 });
      }
    } catch (err: any) {
      remaining.push({
        ...item,
        attempts: item.attempts + 1,
        lastError: err?.message || 'Error de red pendiente de reintento',
      });
    }
  }

  return {
    sentCount,
    deduplicatedCount,
    remainingQueue: remaining,
  };
}

export async function flushChatOfflineQueue(
  senderProfile: UserProfile,
  conversations: readonly ChatConversation[],
): Promise<{ sentCount: number; deduplicatedCount: number; remainingCount: number }> {
  if (isFlushingQueue) {
    const q = readChatOfflineQueue();
    return { sentCount: 0, deduplicatedCount: 0, remainingCount: q.length };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const q = readChatOfflineQueue();
    return { sentCount: 0, deduplicatedCount: 0, remainingCount: q.length };
  }

  const currentQueue = readChatOfflineQueue();
  if (currentQueue.length === 0) {
    return { sentCount: 0, deduplicatedCount: 0, remainingCount: 0 };
  }

  isFlushingQueue = true;
  try {
    const convById = new Map(conversations.map((c) => [c.id, c]));

    const result = await flushChatOfflineQueueWithTransport(currentQueue, {
      async deliver(item) {
        if (item.senderUid !== senderProfile.uid) {
          // No tocar mensajes encolados de otra sesión distinta
          return { delivered: false };
        }
        const conv =
          convById.get(item.conversationId) ||
          ({
            id: item.conversationId,
            type: item.conversationType,
            title: item.conversationType === 'GRUPAL' ? 'Chat Grupal General' : 'Conversación Privada',
            participantUids: item.participantUids,
            participants: {},
            createdAtMs: item.createdAtMs,
            updatedAtMs: item.createdAtMs,
            lastMessageAtMs: item.createdAtMs,
            lastMessagePreview: item.text.slice(0, 120),
            lastMessageSenderUid: item.senderUid,
            lastMessageSenderName: item.senderName,
          } as ChatConversation);

        const blobFile = item.hasLocalAttachment ? await loadPendingBlob(item.clientMessageId) : null;
        const delivery = await deliverMessageOnline(item, conv, senderProfile, blobFile, [], true);
        if (item.hasLocalAttachment) {
          await deletePendingBlob(item.clientMessageId);
        }
        return { delivered: true, deduplicated: delivery.deduplicated };
      },
    });

    writeChatOfflineQueue(result.remainingQueue);
    return {
      sentCount: result.sentCount,
      deduplicatedCount: result.deduplicatedCount,
      remainingCount: result.remainingQueue.length,
    };
  } finally {
    isFlushingQueue = false;
  }
}

/**
 * Carga registros reales enlazables (#LOTE, #VENTA, #COBRO, #COMPRA) filtrados estrictamente por rol RBAC.
 */
export async function loadLinkableRecordsForRole(
  role: UserRole,
  userUid: string,
): Promise<ChatRecordReference[]> {
  if (!db || !userUid) return [];

  const refs: ChatRecordReference[] = [];
  const tasks: Promise<void>[] = [];

  // 1. LOTES (OBRERO, ADMIN, SUPERADMIN)
  if (role === 'OBRERO' || role === 'ADMIN' || role === 'SUPERADMIN') {
    tasks.push(
      getDocs(query(collection(db, 'batches'), limit(35)))
        .then((snap) => {
          snap.docs.forEach((d) => {
            const data = d.data() as Record<string, any>;
            const id = String(data.id || d.id);
            refs.push({
              entityType: 'LOTE',
              recordId: id,
              code: `LOTE-${id}`,
              label: `Lote ${id} (${data.species || 'Biomasa'})`,
              subtitle: `Estado: ${data.status || 'ACTIVO'} • Animales: ${data.currentCount ?? data.initialCount ?? 0}`,
              targetModule: 'INVENTARIOS',
            });
          });
        })
        .catch(() => {}),
    );
  }

  // 2. VENTAS COMERCIALES (VENDEDOR solo propias; ADMIN/SUPERADMIN todas)
  if (role === 'VENDEDOR' || role === 'ADMIN' || role === 'SUPERADMIN') {
    const qVentas =
      role === 'VENDEDOR'
        ? query(collection(db, 'ventas_comerciales'), where('vendedorUid', '==', userUid), limit(35))
        : query(collection(db, 'ventas_comerciales'), limit(35));

    tasks.push(
      getDocs(qVentas)
        .then((snap) => {
          snap.docs.forEach((d) => {
            const data = d.data() as Record<string, any>;
            const id = String(data.id || d.id);
            refs.push({
              entityType: 'VENTA',
              recordId: id,
              code: `VENTA-${id}`,
              label: `Venta ${id} • ${data.clienteNombre || 'Cliente'}`,
              subtitle: `$${Number(data.montoTotalUSD || 0).toFixed(2)} • ${data.estadoCobranza || 'PENDIENTE'}`,
              targetModule: 'VENTAS_COBRANZA',
            });
          });
        })
        .catch(() => {}),
    );

    // 3. COBROS COMERCIALES (VENDEDOR solo propios; ADMIN/SUPERADMIN todos)
    const qCobros =
      role === 'VENDEDOR'
        ? query(collection(db, 'cobros_comerciales'), where('vendedorUid', '==', userUid), limit(35))
        : query(collection(db, 'cobros_comerciales'), limit(35));

    tasks.push(
      getDocs(qCobros)
        .then((snap) => {
          snap.docs.forEach((d) => {
            const data = d.data() as Record<string, any>;
            const id = String(data.id || d.id);
            refs.push({
              entityType: 'COBRO',
              recordId: id,
              code: `COBRO-${id}`,
              label: `Cobro ${id} • ${data.clienteNombre || 'Cliente'}`,
              subtitle: `$${Number(data.montoCobradoUSD || 0).toFixed(2)} • ${data.fechaCobro || ''}`,
              targetModule: 'VENTAS_COBRANZA',
            });
          });
        })
        .catch(() => {}),
    );
  }

  // 4. COMPRAS / PROVEEDORES (ADMIN, SUPERADMIN)
  if (role === 'ADMIN' || role === 'SUPERADMIN') {
    tasks.push(
      getDocs(query(collection(db, 'purchase_invoices'), limit(35)))
        .then((snap) => {
          snap.docs.forEach((d) => {
            const data = d.data() as Record<string, any>;
            const id = String(data.id || d.id);
            const num = String(data.numeroFactura || id);
            refs.push({
              entityType: 'COMPRA',
              recordId: id,
              code: `COMPRA-${num}`,
              label: `Compra ${num} • ${data.proveedorNombre || 'Proveedor'}`,
              subtitle: `$${Number(data.montoTotalUSD || 0).toFixed(2)} • ${data.estadoPago || 'PENDIENTE'}`,
              targetModule: 'PROVEEDORES_COMPRAS',
            });
          });
        })
        .catch(() => {}),
    );
  }

  await Promise.all(tasks);
  return refs;
}
