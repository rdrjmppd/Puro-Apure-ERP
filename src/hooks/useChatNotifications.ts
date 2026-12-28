import { useEffect, useMemo, useRef, useState } from 'react';
import type { UserProfile, UserRole } from '../context/AuthContext';
import type {
  ChatConversation,
  ChatNotification,
  ChatOfflineQueueItem,
  ChatPendingLoginSummary,
  ChatReadState,
} from '../types/internalChat';
import { buildPendingLoginChatAlert } from '../services/internalChatDomain';
import {
  flushChatOfflineQueue,
  subscribeChatOfflineQueue,
  subscribeUserChatNotifications,
  subscribeUserConversations,
  subscribeUserReadStates,
  syncCurrentUserToChatDirectory,
} from '../services/internalChatService';

interface UseChatNotificationsParams {
  userProfile: UserProfile | null;
  role: UserRole;
}

export function useChatNotifications({ userProfile, role }: UseChatNotificationsParams) {
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [notifications, setNotifications] = useState<ChatNotification[]>([]);
  const [readStates, setReadStates] = useState<ChatReadState[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<ChatOfflineQueueItem[]>([]);
  const [loginNoticeDismissed, setLoginNoticeDismissed] = useState(false);
  const [loginNoticeVisible, setLoginNoticeVisible] = useState(false);
  const shownForSessionUidRef = useRef<string | null>(null);
  const conversationsRef = useRef<ChatConversation[]>([]);
  conversationsRef.current = conversations;

  const userUid = userProfile?.uid || '';

  // Sincronizar perfil no-PII del usuario en chat_directory al abrir sesión
  useEffect(() => {
    if (!userProfile?.uid) {
      setConversations([]);
      setNotifications([]);
      setReadStates([]);
      setLoginNoticeVisible(false);
      setLoginNoticeDismissed(false);
      shownForSessionUidRef.current = null;
      return;
    }

    void syncCurrentUserToChatDirectory(userProfile);

    const unsubConvs = subscribeUserConversations(userProfile.uid, role, setConversations);
    const unsubNotifs = subscribeUserChatNotifications(userProfile.uid, setNotifications);
    const unsubReadStates = subscribeUserReadStates(userProfile.uid, setReadStates);
    const unsubQueue = subscribeChatOfflineQueue(setOfflineQueue);

    return () => {
      unsubConvs();
      unsubNotifs();
      unsubReadStates();
      unsubQueue();
    };
  }, [userProfile, role]);

  // Auto-envío de cola offline al recuperar conexión (sin duplicados)
  useEffect(() => {
    if (!userProfile?.uid || typeof window === 'undefined') return;

    const triggerFlush = () => {
      if (navigator.onLine) {
        void flushChatOfflineQueue(userProfile, conversationsRef.current);
      }
    };

    // Intentar vaciar cola pendiente al iniciar sesión si ya hay red
    triggerFlush();

    window.addEventListener('online', triggerFlush);
    return () => {
      window.removeEventListener('online', triggerFlush);
    };
  }, [userProfile]);

  const pendingSummary: ChatPendingLoginSummary = useMemo(
    () => buildPendingLoginChatAlert(userUid, conversations, notifications, readStates),
    [userUid, conversations, notifications, readStates],
  );

  // Al abrir sesión, mostrar aviso automático si el usuario tiene mensajes o menciones pendientes
  useEffect(() => {
    if (!userUid) return;
    if (
      pendingSummary.hasPending &&
      !loginNoticeDismissed &&
      shownForSessionUidRef.current !== userUid
    ) {
      shownForSessionUidRef.current = userUid;
      setLoginNoticeVisible(true);
    } else if (!pendingSummary.hasPending && loginNoticeVisible) {
      setLoginNoticeVisible(false);
    }
  }, [userUid, pendingSummary.hasPending, loginNoticeDismissed, loginNoticeVisible]);

  const dismissLoginNotice = () => {
    setLoginNoticeDismissed(true);
    setLoginNoticeVisible(false);
  };

  return {
    conversations,
    notifications,
    readStates,
    offlineQueue,
    pendingSummary,
    loginNoticeVisible,
    dismissLoginNotice,
  };
}
