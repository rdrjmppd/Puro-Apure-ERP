/**
 * Backend aislado para Mensajería Interna:
 * 1. Rotación automática FIFO a 500 mensajes por conversación independiente (grupal y cada privado).
 *    - Los clientes nunca pueden borrar ni editar mensajes (firestore.rules: allow update/delete: if false).
 *    - Solo el servidor ejecuta la poda exacta del excedente más antiguo cuando una conversación supera 500 mensajes.
 *    - Sin caducidad por tiempo mientras el total sea <= 500.
 * 2. Directorio no-PII de usuarios registrados ({ uid, displayName, username, role }) para menciones y DMs.
 */

import { adminDb, isPermissionDeniedError } from './firebaseAdmin';
import {
  CHAT_GROUP_CONVERSATION_ID,
  MAX_CHAT_MESSAGES_PER_CONVERSATION,
  type ChatDirectoryMember,
} from '../src/types/internalChat';
import {
  buildUsernameHandle,
  computeFifoRotationPlan,
  type FifoRotationCandidate,
} from '../src/services/internalChatDomain';

export interface RotationMessageRecord extends FifoRotationCandidate {
  storagePath?: string | null;
}

export interface ChatRotationStore {
  listConversationMessages(conversationId: string): Promise<RotationMessageRecord[]>;
  deleteMessages(ids: string[]): Promise<number>;
}

export interface ChatRotationResult {
  success: boolean;
  conversationId: string;
  limit: number;
  beforeCount: number;
  deletedCount: number;
  remainingCount: number;
  deletedIds: string[];
  degraded?: boolean;
  reason?: string;
}

const VALID_CONVERSATION_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function createFirestoreRotationStore(): ChatRotationStore {
  return {
    async listConversationMessages(conversationId: string): Promise<RotationMessageRecord[]> {
      const snap = await adminDb
        .collection('chat_messages')
        .where('conversationId', '==', conversationId)
        .select('createdAtMs', 'attachment')
        .get();

      return snap.docs.map((d) => {
        const data = d.data() as Record<string, any>;
        return {
          id: d.id,
          createdAtMs: typeof data.createdAtMs === 'number' ? data.createdAtMs : 0,
          storagePath: data.attachment?.storagePath || null,
        };
      });
    },

    async deleteMessages(ids: string[]): Promise<number> {
      let deleted = 0;
      const chunkSize = 400;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const batch = adminDb.batch();
        for (const id of chunk) {
          batch.delete(adminDb.collection('chat_messages').doc(id));
        }
        await batch.commit();
        deleted += chunk.length;
      }
      return deleted;
    },
  };
}

export function canActorTriggerRotation(
  actorUid: string,
  actorRole: string,
  conversationId: string,
): boolean {
  if (!actorUid || !VALID_CONVERSATION_ID_REGEX.test(conversationId)) {
    return false;
  }
  if (conversationId === CHAT_GROUP_CONVERSATION_ID) {
    return true;
  }
  if (String(actorRole || '').toUpperCase() === 'SUPERADMIN') {
    return true;
  }
  if (conversationId.startsWith('dm_')) {
    const body = conversationId.slice(3);
    const parts = body.split('__');
    return parts.length === 2 && parts.includes(actorUid);
  }
  return false;
}

export async function rotateConversationMessagesServer(
  conversationId: string,
  maxLimit: number = MAX_CHAT_MESSAGES_PER_CONVERSATION,
  customStore?: ChatRotationStore,
): Promise<ChatRotationResult> {
  const cleanId = String(conversationId || '').trim();
  const safeLimit = Math.max(1, Math.min(500, Math.floor(maxLimit || MAX_CHAT_MESSAGES_PER_CONVERSATION)));

  if (!VALID_CONVERSATION_ID_REGEX.test(cleanId)) {
    return {
      success: false,
      conversationId: cleanId,
      limit: safeLimit,
      beforeCount: 0,
      deletedCount: 0,
      remainingCount: 0,
      deletedIds: [],
      reason: 'CONVERSATION_ID_INVALIDO',
    };
  }

  const store = customStore || createFirestoreRotationStore();

  try {
    const records = await store.listConversationMessages(cleanId);
    const plan = computeFifoRotationPlan(records, safeLimit);

    if (plan.excessCount === 0) {
      return {
        success: true,
        conversationId: cleanId,
        limit: safeLimit,
        beforeCount: records.length,
        deletedCount: 0,
        remainingCount: records.length,
        deletedIds: [],
      };
    }

    const idsToDelete = plan.toDelete.map((r) => r.id);
    const deletedCount = await store.deleteMessages(idsToDelete);

    return {
      success: true,
      conversationId: cleanId,
      limit: safeLimit,
      beforeCount: records.length,
      deletedCount,
      remainingCount: plan.kept.length,
      deletedIds: idsToDelete,
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return {
        success: true,
        conversationId: cleanId,
        limit: safeLimit,
        beforeCount: 0,
        deletedCount: 0,
        remainingCount: 0,
        deletedIds: [],
        degraded: true,
        reason: 'IAM_UNAVAILABLE',
      };
    }
    throw err;
  }
}

export async function listChatDirectoryServer(): Promise<{
  success: boolean;
  members: ChatDirectoryMember[];
  degraded?: boolean;
}> {
  try {
    const byUid = new Map<string, ChatDirectoryMember>();

    const [dirSnap, usersSnap] = await Promise.all([
      adminDb.collection('chat_directory').get().catch(() => null),
      adminDb.collection('users').get().catch(() => null),
    ]);

    if (usersSnap) {
      for (const docSnap of usersSnap.docs) {
        const data = docSnap.data() as Record<string, any>;
        const uid = String(data.uid || docSnap.id || '').trim();
        if (!uid) continue;
        const displayName = String(data.displayName || '').trim() || buildUsernameHandle(null, data.email, uid);
        const username = buildUsernameHandle(displayName, data.email, uid);
        const role = String(data.role || 'USUARIO').toUpperCase();
        byUid.set(uid, {
          uid,
          displayName,
          username,
          role,
        });
      }
    }

    if (dirSnap) {
      for (const docSnap of dirSnap.docs) {
        const data = docSnap.data() as Record<string, any>;
        const uid = String(data.uid || docSnap.id || '').trim();
        if (!uid) continue;
        byUid.set(uid, {
          uid,
          displayName: String(data.displayName || byUid.get(uid)?.displayName || 'Usuario'),
          username: String(data.username || byUid.get(uid)?.username || buildUsernameHandle(data.displayName, null, uid)),
          role: String(data.role || byUid.get(uid)?.role || 'USUARIO').toUpperCase(),
          updatedAtMs: typeof data.updatedAtMs === 'number' ? data.updatedAtMs : undefined,
        });
      }
    }

    const members = Array.from(byUid.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'es'),
    );

    return { success: true, members };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      return { success: true, members: [], degraded: true };
    }
    return { success: false, members: [] };
  }
}
