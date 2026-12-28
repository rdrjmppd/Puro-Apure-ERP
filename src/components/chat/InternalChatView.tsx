import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AtSign,
  Bot,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Hash,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  Presentation,
  RefreshCw,
  Search,
  Send,
  Shield,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import {
  CHAT_ATTACHMENT_ACCEPT_ATTR,
  CHAT_GROUP_CONVERSATION_ID,
  FABI_DISPLAY_NAME,
  FABI_SENDER_UID,
  FABI_USERNAME,
  MAX_CHAT_MESSAGES_PER_CONVERSATION,
  type ChatAttachmentCategory,
  type ChatConversation,
  type ChatDirectoryMember,
  type ChatMessage,
  type ChatNotification,
  type ChatOfflineQueueItem,
  type ChatReadState,
  type ChatRecordReference,
} from '../../types/internalChat';
import {
  buildConversationDisplayTitle,
  canUserWriteConversation,
  formatChatTimestamp,
  formatFileSizeShort,
  isSuperAdminAuditReadOnly,
  mergeChatMessagesWithOffline,
  validateChatAttachment,
} from '../../services/internalChatDomain';
import {
  ensureGroupConversationExists,
  fetchServerChatDirectory,
  flushChatOfflineQueue,
  getOrCreatePrivateConversation,
  loadLinkableRecordsForRole,
  markConversationAsRead,
  sendInternalChatMessage,
  subscribeChatDirectory,
  subscribeConversationMessages,
} from '../../services/internalChatService';

interface InternalChatViewProps {
  initialConversationId?: string | null;
  conversations: ChatConversation[];
  notifications: ChatNotification[];
  readStates: ChatReadState[];
  offlineQueue: ChatOfflineQueueItem[];
  onNavigateToModule?: (targetModule: string) => void;
}

function getAttachmentIcon(category: ChatAttachmentCategory) {
  switch (category) {
    case 'EXCEL':
      return FileSpreadsheet;
    case 'POWERPOINT':
      return Presentation;
    case 'IMAGEN':
      return ImageIcon;
    case 'WORD':
    case 'PDF':
    default:
      return FileText;
  }
}

export const InternalChatView: React.FC<InternalChatViewProps> = ({
  initialConversationId,
  conversations,
  notifications,
  readStates,
  offlineQueue,
  onNavigateToModule,
}) => {
  const { userProfile, role, isSuperAdmin } = useAuth();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [sidebarTab, setSidebarTab] = useState<'MIS_CHATS' | 'AUDITORIA'>('MIS_CHATS');
  const [selectedConversationId, setSelectedConversationId] = useState<string>(
    initialConversationId || CHAT_GROUP_CONVERSATION_ID,
  );
  const [directory, setDirectory] = useState<ChatDirectoryMember[]>([]);
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([]);
  const [messageText, setMessageText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileCategory, setSelectedFileCategory] = useState<ChatAttachmentCategory | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  const [listenerError, setListenerError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);

  // Selector de nuevo chat privado
  const [showNewDmPicker, setShowNewDmPicker] = useState(false);
  const [dmSearch, setDmSearch] = useState('');

  // Selector de menciones (@) y enlaces a registros (#)
  const [showMentionPicker, setShowMentionPicker] = useState(false);
  const [showRecordPicker, setShowRecordPicker] = useState(false);
  const [recordSearch, setRecordSearch] = useState('');
  const [recordCatalog, setRecordCatalog] = useState<ChatRecordReference[]>([]);
  const [selectedRecordRefs, setSelectedRecordRefs] = useState<ChatRecordReference[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const userUid = userProfile?.uid || '';

  // Asegurar que la conversación grupal existe
  useEffect(() => {
    if (!userProfile?.uid) return;
    void ensureGroupConversationExists(userProfile);
  }, [userProfile]);

  // Aplicar conversación solicitada desde el banner de inicio
  useEffect(() => {
    if (initialConversationId) {
      setSelectedConversationId(initialConversationId);
    }
  }, [initialConversationId]);

  // Estado de red en vivo
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Directorio combinado (Firestore chat_directory + endpoint servidor /api/chat/directory sin PII)
  useEffect(() => {
    if (!userUid) return;
    let firestoreMembers: ChatDirectoryMember[] = [];
    let serverMembers: ChatDirectoryMember[] = [];

    const mergeMembers = () => {
      const byUid = new Map<string, ChatDirectoryMember>();
      for (const m of serverMembers) byUid.set(m.uid, m);
      for (const m of firestoreMembers) byUid.set(m.uid, m);
      setDirectory(
        Array.from(byUid.values()).sort((a, b) => a.displayName.localeCompare(b.displayName, 'es')),
      );
    };

    const unsub = subscribeChatDirectory((members) => {
      firestoreMembers = members;
      mergeMembers();
    });

    void fetchServerChatDirectory().then((members) => {
      serverMembers = members;
      mergeMembers();
    });

    return () => unsub();
  }, [userUid]);

  // Cargar registros reales enlazables según rol RBAC
  useEffect(() => {
    if (!userUid) return;
    void loadLinkableRecordsForRole(role, userUid).then(setRecordCatalog);
  }, [role, userUid]);

  // Fallback sintético del chat grupal si aún no llega snapshot inicial
  const effectiveConversations = useMemo<ChatConversation[]>(() => {
    const hasGroup = conversations.some((c) => c.id === CHAT_GROUP_CONVERSATION_ID);
    if (hasGroup) return conversations;
    const fallbackGroup: ChatConversation = {
      id: CHAT_GROUP_CONVERSATION_ID,
      type: 'GRUPAL',
      title: 'Chat Grupal General',
      participantUids: [],
      participants: {},
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      lastMessageAtMs: 0,
      lastMessagePreview: 'Todos los usuarios de Puro Apure ERP participan aquí',
      lastMessageSenderUid: '',
      lastMessageSenderName: '',
    };
    return [fallbackGroup, ...conversations];
  }, [conversations]);

  const ownConversations = useMemo(
    () =>
      effectiveConversations.filter(
        (c) =>
          c.type === 'GRUPAL' ||
          c.id === CHAT_GROUP_CONVERSATION_ID ||
          c.participantUids.includes(userUid),
      ),
    [effectiveConversations, userUid],
  );

  // Solo SUPERADMIN puede ver chats privados ajenos (auditoría de solo lectura)
  const auditConversations = useMemo(() => {
    if (!isSuperAdmin) return [];
    return effectiveConversations.filter(
      (c) => c.type === 'PRIVADO' && !c.participantUids.includes(userUid),
    );
  }, [effectiveConversations, isSuperAdmin, userUid]);

  const activeConversation = useMemo<ChatConversation>(() => {
    return (
      effectiveConversations.find((c) => c.id === selectedConversationId) || ownConversations[0]
    );
  }, [effectiveConversations, ownConversations, selectedConversationId]);

  const isAuditReadOnly = useMemo(
    () => isSuperAdminAuditReadOnly(userUid, role, activeConversation),
    [userUid, role, activeConversation],
  );

  const canWriteActive = useMemo(
    () => canUserWriteConversation(userUid, role, activeConversation),
    [userUid, role, activeConversation],
  );

  // Suscripción en tiempo real a los mensajes de la conversación activa (tope 500)
  useEffect(() => {
    if (!userUid || !activeConversation?.id) return;
    setListenerError(null);
    const unsub = subscribeConversationMessages(
      activeConversation,
      userUid,
      role,
      (msgs) => {
        setListenerError(null);
        setLiveMessages(msgs);
      },
      (err: any) => {
        const msg = err?.message || 'Error al sincronizar mensajes en tiempo real.';
        setListenerError(
          `No se pudo leer el historial en tiempo real (${activeConversation.id}): ${msg}`,
        );
      },
    );
    return () => unsub();
  }, [activeConversation, userUid, role]);

  // Marcar conversación como leída al abrirla o recibir mensajes (no aplica en auditoría ajena)
  useEffect(() => {
    if (!userUid || !activeConversation?.id || isAuditReadOnly) return;
    void markConversationAsRead(userUid, activeConversation.id, notifications);
  }, [userUid, activeConversation?.id, isAuditReadOnly, liveMessages.length, notifications]);

  const displayedMessages = useMemo(
    () =>
      mergeChatMessagesWithOffline(
        liveMessages,
        offlineQueue,
        activeConversation.id,
        MAX_CHAT_MESSAGES_PER_CONVERSATION,
      ),
    [liveMessages, offlineQueue, activeConversation.id],
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [displayedMessages.length, activeConversation.id]);

  const unreadByConversation = useMemo(() => {
    const readMap = new Map(readStates.map((s) => [s.conversationId, s.lastReadAtMs]));
    const counts = new Map<string, { unread: boolean; mentions: number }>();

    for (const conv of ownConversations) {
      const lastRead = readMap.get(conv.id) ?? 0;
      const convNotifs = notifications.filter((n) => n.conversationId === conv.id && !n.read);
      const mentions = convNotifs.filter((n) => n.type === 'MENTION').length;
      const unread =
        convNotifs.length > 0 ||
        (conv.lastMessageAtMs > lastRead &&
          conv.lastMessageSenderUid !== userUid &&
          conv.lastMessageAtMs > 0);
      counts.set(conv.id, { unread, mentions });
    }
    return counts;
  }, [ownConversations, readStates, notifications, userUid]);

  const pendingOfflineForActive = useMemo(
    () => offlineQueue.filter((q) => q.conversationId === activeConversation.id).length,
    [offlineQueue, activeConversation.id],
  );

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    setComposerError(null);
    setComposerNotice(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const check = validateChatAttachment({
      name: file.name,
      type: file.type,
      size: file.size,
    });

    if (!check.valid || !check.category) {
      setSelectedFile(null);
      setSelectedFileCategory(null);
      setComposerError(check.errorMessage || 'Archivo rechazado por política de seguridad.');
      return;
    }

    setSelectedFile(file);
    setSelectedFileCategory(check.category);
  };

  const insertMentionToken = (username: string) => {
    const token = `@${username} `;
    setMessageText((prev) => (prev && !prev.endsWith(' ') ? `${prev} ${token}` : `${prev}${token}`));
    setShowMentionPicker(false);
    textareaRef.current?.focus();
  };

  const addRecordRef = (refItem: ChatRecordReference) => {
    setSelectedRecordRefs((prev) => {
      if (prev.some((r) => r.entityType === refItem.entityType && r.recordId === refItem.recordId)) {
        return prev;
      }
      return [...prev, refItem];
    });
    setShowRecordPicker(false);
    textareaRef.current?.focus();
  };

  const handleStartPrivateChat = async (target: ChatDirectoryMember) => {
    if (!userProfile) return;
    setComposerError(null);
    try {
      const conv = await getOrCreatePrivateConversation(userProfile, target);
      setSidebarTab('MIS_CHATS');
      setSelectedConversationId(conv.id);
      setShowNewDmPicker(false);
      setDmSearch('');
    } catch (err: any) {
      setComposerError(err?.message || 'No se pudo abrir la conversación privada.');
    }
  };

  const handleManualSyncOffline = async () => {
    if (!userProfile) return;
    setIsSyncingOffline(true);
    setComposerError(null);
    try {
      const res = await flushChatOfflineQueue(userProfile, effectiveConversations);
      if (res.sentCount > 0 || res.deduplicatedCount > 0) {
        setComposerNotice(
          `Cola offline sincronizada: ${res.sentCount} enviados${
            res.deduplicatedCount > 0 ? `, ${res.deduplicatedCount} ya entregados (sin duplicados)` : ''
          }.`,
        );
      } else if (res.remainingCount > 0) {
        setComposerNotice(`Aún hay ${res.remainingCount} mensajes esperando conexión estable.`);
      }
    } finally {
      setIsSyncingOffline(false);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!userProfile || !canWriteActive || isSending) return;

    setComposerError(null);
    setComposerNotice(null);

    if (!messageText.trim() && !selectedFile) {
      return;
    }

    setIsSending(true);
    try {
      const outcome = await sendInternalChatMessage({
        conversation: activeConversation,
        senderProfile: userProfile,
        text: messageText,
        file: selectedFile,
        directory,
        recordCatalog,
        explicitRecordRefs: selectedRecordRefs,
        recentThreadMessages: displayedMessages,
      });

      setMessageText('');
      setSelectedFile(null);
      setSelectedFileCategory(null);
      setSelectedRecordRefs([]);
      setShowMentionPicker(false);
      setShowRecordPicker(false);

      if (outcome.status === 'QUEUED_OFFLINE') {
        setComposerNotice(
          'Sin conexión: el mensaje quedó guardado en este dispositivo y se enviará automáticamente al reconectar sin duplicarse.',
        );
      }
    } catch (err: any) {
      setComposerError(err?.message || 'No se pudo enviar el mensaje.');
    } finally {
      setIsSending(false);
    }
  };

  const filteredDirectoryForDm = useMemo(() => {
    const q = dmSearch.trim().toLowerCase();
    return directory.filter((m) => {
      if (m.uid === userUid) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.username.toLowerCase().includes(q) ||
        String(m.role).toLowerCase().includes(q)
      );
    });
  }, [directory, dmSearch, userUid]);

  const filteredRecords = useMemo(() => {
    const q = recordSearch.trim().toLowerCase();
    return recordCatalog
      .filter((r) => {
        if (!q) return true;
        return (
          r.code.toLowerCase().includes(q) ||
          r.label.toLowerCase().includes(q) ||
          (r.subtitle || '').toLowerCase().includes(q) ||
          r.entityType.toLowerCase().includes(q)
        );
      })
      .slice(0, 20);
  }, [recordCatalog, recordSearch]);

  const visibleSidebarConversations =
    sidebarTab === 'AUDITORIA' && isSuperAdmin ? auditConversations : ownConversations;

  const canNavigateToRecordModule = (targetModule: ChatRecordReference['targetModule']) => {
    if (role === 'SUPERADMIN' || role === 'ADMIN') return true;
    if (role === 'VENDEDOR') return targetModule === 'VENTAS_COBRANZA';
    if (role === 'OBRERO') return targetModule === 'INVENTARIOS';
    return false;
  };

  const handleRecordChipClick = (refItem: ChatRecordReference) => {
    if (!onNavigateToModule || !canNavigateToRecordModule(refItem.targetModule)) return;
    if (refItem.targetModule === 'PROVEEDORES_COMPRAS') {
      onNavigateToModule('FINANZAS');
      return;
    }
    onNavigateToModule(refItem.targetModule);
  };

  return (
    <section
      className={`rounded-2xl border overflow-hidden flex flex-col lg:flex-row min-h-[640px] h-[calc(100vh-230px)] max-h-[820px] ${
        isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-sm'
      }`}
    >
      {/* Panel izquierdo: Canales, Privados y (solo SUPERADMIN) Auditoría Privados */}
      <aside
        className={`w-full lg:w-80 xl:w-96 border-b lg:border-b-0 lg:border-r flex flex-col shrink-0 max-h-[280px] lg:max-h-none ${
          isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50/70'
        }`}
      >
        <div
          className={`p-4 border-b flex items-center justify-between gap-2 ${
            isDark ? 'border-slate-800' : 'border-slate-200'
          }`}
        >
          <div>
            <h2 className="text-sm font-bold tracking-tight flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-emerald-500" />
              <span>Mensajería Interna</span>
            </h2>
            <p className={`text-[11px] mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Trazabilidad inmutable • Máx. 500 msgs/chat
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewDmPicker((v) => !v)}
            className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 transition cursor-pointer"
            title="Iniciar chat privado 1 a 1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Privado</span>
          </button>
        </div>

        {/* Selector de Nuevo Chat Privado */}
        {showNewDmPicker && (
          <div
            className={`p-3 border-b space-y-2 ${
              isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Nuevo mensaje privado</span>
              <button
                type="button"
                onClick={() => setShowNewDmPicker(false)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={dmSearch}
                onChange={(e) => setDmSearch(e.target.value)}
                placeholder="Buscar usuario o rol..."
                className={`w-full pl-8 pr-3 py-1.5 rounded-lg border text-xs outline-none ${
                  isDark
                    ? 'bg-slate-950 border-slate-700 text-slate-100 focus:border-emerald-500'
                    : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-emerald-500'
                }`}
              />
            </div>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {filteredDirectoryForDm.length === 0 ? (
                <p className="text-[11px] text-slate-400 py-2 text-center">
                  No se encontraron otros usuarios registrados aún.
                </p>
              ) : (
                filteredDirectoryForDm.map((member) => (
                  <button
                    key={member.uid}
                    type="button"
                    onClick={() => void handleStartPrivateChat(member)}
                    className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
                      isDark ? 'hover:bg-slate-800 text-slate-200' : 'hover:bg-slate-100 text-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{member.displayName}</div>
                      <div className="text-[10px] font-mono text-slate-400 truncate">
                        @{member.username}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 shrink-0">
                      {member.role}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Pestañas de Sidebar (Auditoría exclusiva SUPERADMIN) */}
        {isSuperAdmin && (
          <div
            className={`grid grid-cols-2 p-2 gap-1 border-b ${
              isDark ? 'border-slate-800' : 'border-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={() => setSidebarTab('MIS_CHATS')}
              className={`py-1.5 px-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                sidebarTab === 'MIS_CHATS'
                  ? 'bg-emerald-600 text-white'
                  : isDark
                  ? 'text-slate-400 hover:bg-slate-800'
                  : 'text-slate-600 hover:bg-slate-200'
              }`}
            >
              Mis Chats ({ownConversations.length})
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('AUDITORIA')}
              className={`py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition cursor-pointer ${
                sidebarTab === 'AUDITORIA'
                  ? 'bg-amber-600 text-white'
                  : isDark
                  ? 'text-amber-400 hover:bg-slate-800'
                  : 'text-amber-700 hover:bg-amber-100'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Auditoría ({auditConversations.length})</span>
            </button>
          </div>
        )}

        {/* Lista de Conversaciones */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {visibleSidebarConversations.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400">
              {sidebarTab === 'AUDITORIA'
                ? 'No hay conversaciones privadas entre terceros registradas todavía.'
                : 'No hay conversaciones activas.'}
            </div>
          ) : (
            visibleSidebarConversations.map((conv) => {
              const isSelected = conv.id === activeConversation.id;
              const status = unreadByConversation.get(conv.id);
              const title = buildConversationDisplayTitle(conv, userUid);
              const isGroup = conv.type === 'GRUPAL' || conv.id === CHAT_GROUP_CONVERSATION_ID;
              const queuedCount = offlineQueue.filter((q) => q.conversationId === conv.id).length;

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedConversationId(conv.id)}
                  className={`w-full p-3 rounded-xl text-left transition flex items-start gap-2.5 cursor-pointer border ${
                    isSelected
                      ? isDark
                        ? 'bg-emerald-950/50 border-emerald-500/50 text-white'
                        : 'bg-emerald-50 border-emerald-300 text-slate-900'
                      : isDark
                      ? 'bg-transparent border-transparent hover:bg-slate-800/70 text-slate-300'
                      : 'bg-transparent border-transparent hover:bg-white text-slate-700'
                  }`}
                >
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isGroup
                        ? 'bg-emerald-600/20 text-emerald-500'
                        : sidebarTab === 'AUDITORIA'
                        ? 'bg-amber-500/20 text-amber-500'
                        : isDark
                        ? 'bg-slate-800 text-slate-300'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isGroup ? (
                      <Users className="w-4 h-4" />
                    ) : sidebarTab === 'AUDITORIA' ? (
                      <Eye className="w-4 h-4" />
                    ) : (
                      <Lock className="w-4 h-4" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold truncate">{title}</span>
                      {status?.mentions ? (
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 shrink-0">
                          @{status.mentions}
                        </span>
                      ) : status?.unread ? (
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                      ) : null}
                    </div>
                    <p
                      className={`text-[11px] truncate mt-0.5 ${
                        isDark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {conv.lastMessageSenderName ? `${conv.lastMessageSenderName}: ` : ''}
                      {conv.lastMessagePreview || 'Sin mensajes todavía'}
                    </p>
                    <div className="flex items-center justify-between mt-1">
                      <span className="text-[10px] font-mono tabular-nums text-slate-400">
                        {conv.lastMessageAtMs > 0 ? formatChatTimestamp(conv.lastMessageAtMs) : 'Nuevo'}
                      </span>
                      {queuedCount > 0 && (
                        <span className="text-[10px] font-mono text-amber-500">
                          {queuedCount} offline
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Panel derecho: Hilo en Tiempo Real y Compositor */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Cabecera del Hilo */}
        <header
          className={`px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2 ${
            isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold truncate">
                {buildConversationDisplayTitle(activeConversation, userUid)}
              </h3>
              <span
                className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded font-semibold ${
                  activeConversation.type === 'GRUPAL'
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : isAuditReadOnly
                    ? 'bg-amber-500/20 text-amber-500'
                    : 'bg-slate-500/15 text-slate-400'
                }`}
              >
                {activeConversation.type === 'GRUPAL'
                  ? 'Chat Grupal'
                  : isAuditReadOnly
                  ? 'Auditoría SUPERADMIN'
                  : 'Privado 1:1'}
              </span>
            </div>
            <p className={`text-[11px] mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Registro inmutable (sin edición ni borrado; correcciones como mensaje nuevo) ·{' '}
              <span className="font-mono tabular-nums">
                {displayedMessages.length}/{MAX_CHAT_MESSAGES_PER_CONVERSATION}
              </span>{' '}
              mensajes
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-500 border border-amber-500/30">
                <WifiOff className="w-3.5 h-3.5" />
                <span>Modo Offline</span>
              </span>
            )}
            {offlineQueue.length > 0 && (
              <button
                type="button"
                onClick={() => void handleManualSyncOffline()}
                disabled={isSyncingOffline || !isOnline}
                className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-lg bg-amber-600/20 text-amber-400 border border-amber-500/40 hover:bg-amber-600/30 disabled:opacity-50 cursor-pointer"
                title="Sincronizar mensajes guardados en cola offline"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingOffline ? 'animate-spin' : ''}`} />
                <span>
                  {offlineQueue.length} en cola{pendingOfflineForActive > 0 ? ` (${pendingOfflineForActive} aquí)` : ''}
                </span>
              </button>
            )}
          </div>
        </header>

        {/* Aviso de Auditoría Solo Lectura para SUPERADMIN en Privados Ajenos */}
        {isAuditReadOnly && (
          <div
            className={`px-4 py-2.5 border-b text-xs flex items-center gap-2 ${
              isDark
                ? 'bg-amber-950/40 border-amber-700/40 text-amber-200'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <Shield className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              Vista de auditoría exclusiva de <strong>SUPERADMIN</strong> (solo lectura). Solo los participantes de este chat privado pueden escribir en él.
            </span>
          </div>
        )}

        {/* Alerta visible si el listener de Firestore reporta error de permisos o lectura */}
        {listenerError && (
          <div
            role="alert"
            className={`px-4 py-2.5 border-b text-xs flex items-start justify-between gap-2 ${
              isDark
                ? 'bg-red-950/50 border-red-800/60 text-red-200'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{listenerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setListenerError(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Línea de Tiempo de Mensajes (Inmutable: CERO botones de editar o borrar) */}
        <div
          className={`flex-1 overflow-y-auto p-4 space-y-3 ${
            isDark ? 'bg-slate-950/50' : 'bg-slate-50/60'
          }`}
        >
          {displayedMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400">
              <MessageSquare className="w-8 h-8 mb-2 opacity-50" />
              <p className="text-sm font-semibold">No hay mensajes en esta conversación todavía</p>
              <p className="text-xs max-w-md mt-1">
                Escribe para dejar trazabilidad del trabajo, menciona a un compañero con{' '}
                <code className="font-mono">@usuario</code>, consulta a{' '}
                <code className="font-mono">@Fabi</code> cuando lo necesites o enlaza un registro con{' '}
                <code className="font-mono">#LOTE-</code> / <code className="font-mono">#VENTA-</code>.
              </p>
            </div>
          ) : (
            displayedMessages.map((msg) => {
              const isOwn = msg.senderUid === userUid && !msg.isFabi;
              const isFabiMsg = msg.isFabi || msg.senderUid === FABI_SENDER_UID;
              const isPendingOffline =
                msg.deliveryStatus === 'PENDING_OFFLINE' || msg.deliveryStatus === 'FAILED';

              return (
                <article
                  key={msg.id}
                  className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[78%] rounded-2xl border px-3.5 py-2.5 space-y-1.5 ${
                      isFabiMsg
                        ? isDark
                          ? 'bg-cyan-950/40 border-cyan-700/50 text-slate-100'
                          : 'bg-cyan-50 border-cyan-200 text-slate-900'
                        : isOwn
                        ? isDark
                          ? 'bg-emerald-950/55 border-emerald-700/50 text-slate-100'
                          : 'bg-emerald-50 border-emerald-200 text-slate-900'
                        : isDark
                        ? 'bg-slate-900 border-slate-800 text-slate-100'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    {/* Cabecera de autoría y fecha/hora obligatoria */}
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isFabiMsg && <Bot className="w-3.5 h-3.5 text-cyan-500 shrink-0" />}
                        <span className="font-bold truncate">{msg.senderName}</span>
                        <span className="font-mono text-[10px] opacity-70">
                          @{msg.senderUsername}
                        </span>
                        <span
                          className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded font-semibold ${
                            isFabiMsg
                              ? 'bg-cyan-500/20 text-cyan-400'
                              : isDark
                              ? 'bg-slate-800 text-slate-300'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {msg.senderRole}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums opacity-75 shrink-0">
                        <span>{formatChatTimestamp(msg.createdAtMs)}</span>
                        {isPendingOffline ? (
                          <span
                            className="inline-flex items-center gap-1 text-amber-500 font-semibold"
                            title="Guardado offline, pendiente de envío automático"
                          >
                            <Clock className="w-3 h-3" />
                            <span>Cola offline</span>
                          </span>
                        ) : (
                          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                        )}
                      </div>
                    </div>

                    {/* Cuerpo de texto */}
                    {msg.text && (
                      <p className="text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                        {msg.text}
                      </p>
                    )}

                    {/* Archivo pendiente offline */}
                    {isPendingOffline && msg.pendingLocalFileName && !msg.attachment && (
                      <div
                        className={`text-[11px] font-mono px-2.5 py-1.5 rounded-lg border flex items-center gap-2 ${
                          isDark
                            ? 'bg-amber-950/30 border-amber-700/40 text-amber-300'
                            : 'bg-amber-50 border-amber-200 text-amber-800'
                        }`}
                      >
                        <Paperclip className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          Adjunto pendiente de subida: {msg.pendingLocalFileName}
                        </span>
                      </div>
                    )}

                    {/* Adjunto entregado */}
                    {msg.attachment && (
                      <div
                        className={`rounded-xl border p-2.5 space-y-2 ${
                          isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        {msg.attachment.category === 'IMAGEN' && (
                          <a
                            href={msg.attachment.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block overflow-hidden rounded-lg border border-slate-700/40"
                          >
                            <img
                              src={msg.attachment.downloadUrl}
                              alt={msg.attachment.name}
                              className="max-h-64 w-auto object-contain rounded-lg"
                              loading="lazy"
                            />
                          </a>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {(() => {
                              const AttIcon = getAttachmentIcon(msg.attachment.category);
                              return <AttIcon className="w-4 h-4 text-emerald-500 shrink-0" />;
                            })()}
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">
                                {msg.attachment.name}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400">
                                {msg.attachment.category} ·{' '}
                                {formatFileSizeShort(msg.attachment.sizeBytes)}
                              </div>
                            </div>
                          </div>
                          <a
                            href={msg.attachment.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 transition ${
                              isDark
                                ? 'bg-slate-800 hover:bg-slate-700 text-emerald-300'
                                : 'bg-white hover:bg-emerald-50 text-emerald-700 border border-slate-200'
                            }`}
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Abrir</span>
                          </a>
                        </div>
                      </div>
                    )}

                    {/* Referencias enlazadas a registros ERP (#LOTE, #VENTA, #COBRO, #COMPRA) */}
                    {msg.recordRefs && msg.recordRefs.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {msg.recordRefs.map((refItem) => {
                          const navigable = canNavigateToRecordModule(refItem.targetModule);
                          return (
                            <button
                              key={`${refItem.entityType}:${refItem.recordId}`}
                              type="button"
                              onClick={() => handleRecordChipClick(refItem)}
                              disabled={!navigable}
                              title={
                                navigable
                                  ? `Abrir módulo asociado (${refItem.label})`
                                  : `${refItem.label} (acceso restringido por rol)`
                              }
                              className={`inline-flex items-center gap-1 text-[11px] font-mono px-2 py-1 rounded-lg border transition ${
                                navigable ? 'cursor-pointer hover:border-emerald-500' : 'opacity-75 cursor-default'
                              } ${
                                isDark
                                  ? 'bg-slate-950 border-slate-700 text-emerald-300'
                                  : 'bg-white border-emerald-200 text-emerald-800'
                              }`}
                            >
                              <Hash className="w-3 h-3 shrink-0" />
                              <span className="font-bold">{refItem.code}</span>
                              {refItem.subtitle && (
                                <span className="opacity-75 hidden sm:inline">
                                  · {refItem.subtitle}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </article>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Compositor (Oculto en auditoría solo lectura) */}
        {canWriteActive && (
          <form
            onSubmit={handleSend}
            className={`p-3 border-t space-y-2 relative ${
              isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
            }`}
          >
            {/* Error claro (ej. rechazo de audio/video o archivo > 10 MB) */}
            {composerError && (
              <div
                role="alert"
                className={`px-3 py-2 rounded-xl border text-xs flex items-start justify-between gap-2 ${
                  isDark
                    ? 'bg-red-950/60 border-red-700/60 text-red-200'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <span>{composerError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setComposerError(null)}
                  className="text-red-400 hover:text-red-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Aviso informativo (ej. encolado offline) */}
            {composerNotice && (
              <div
                className={`px-3 py-2 rounded-xl border text-xs flex items-start justify-between gap-2 ${
                  isDark
                    ? 'bg-amber-950/40 border-amber-700/50 text-amber-200'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                <span>{composerNotice}</span>
                <button
                  type="button"
                  onClick={() => setComposerNotice(null)}
                  className="opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Popover de menciones (@usuario y @Fabi) */}
            {showMentionPicker && (
              <div
                className={`rounded-xl border p-2 max-h-48 overflow-y-auto space-y-1 ${
                  isDark ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between px-1.5 py-1 text-[11px] font-semibold text-slate-400">
                  <span>Mencionar usuario o a @Fabi</span>
                  <button
                    type="button"
                    onClick={() => setShowMentionPicker(false)}
                    className="cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => insertMentionToken(FABI_USERNAME)}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between cursor-pointer ${
                    isDark ? 'hover:bg-cyan-950/60 text-cyan-300' : 'hover:bg-cyan-100 text-cyan-800'
                  }`}
                >
                  <span className="flex items-center gap-2 font-bold">
                    <Bot className="w-3.5 h-3.5" />
                    @{FABI_USERNAME} ({FABI_DISPLAY_NAME})
                  </span>
                  <span className="text-[10px] font-mono">Solo responde si se le menciona</span>
                </button>
                {directory
                  .filter((m) => m.uid !== userUid)
                  .map((member) => (
                    <button
                      key={member.uid}
                      type="button"
                      onClick={() => insertMentionToken(member.username)}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between cursor-pointer ${
                        isDark ? 'hover:bg-slate-800 text-slate-200' : 'hover:bg-white text-slate-800'
                      }`}
                    >
                      <span>
                        <strong>{member.displayName}</strong>{' '}
                        <span className="font-mono text-[10px] opacity-70">@{member.username}</span>
                      </span>
                      <span className="text-[10px] font-mono uppercase opacity-70">{member.role}</span>
                    </button>
                  ))}
              </div>
            )}

            {/* Popover de enlace opcional a registro ERP */}
            {showRecordPicker && (
              <div
                className={`rounded-xl border p-2.5 space-y-2 ${
                  isDark ? 'bg-slate-950 border-slate-700' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                  <span>Enlazar registro concreto (Lote, Venta, Cobro o Compra)</span>
                  <button
                    type="button"
                    onClick={() => setShowRecordPicker(false)}
                    className="cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <input
                  type="text"
                  value={recordSearch}
                  onChange={(e) => setRecordSearch(e.target.value)}
                  placeholder="Filtrar por código, cliente, proveedor o lote..."
                  className={`w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {filteredRecords.length === 0 ? (
                    <p className="text-[11px] text-slate-400 py-2 text-center">
                      No hay registros disponibles para tu rol. También puedes escribir{' '}
                      <code className="font-mono">#LOTE-CODIGO</code> o{' '}
                      <code className="font-mono">#VENTA-CODIGO</code> directamente en el texto.
                    </p>
                  ) : (
                    filteredRecords.map((rec) => (
                      <button
                        key={`${rec.entityType}:${rec.recordId}`}
                        type="button"
                        onClick={() => addRecordRef(rec)}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                          isDark ? 'hover:bg-slate-800 text-slate-200' : 'hover:bg-white text-slate-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{rec.label}</div>
                          {rec.subtitle && (
                            <div className="text-[10px] text-slate-400 truncate">{rec.subtitle}</div>
                          )}
                        </div>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 shrink-0">
                          #{rec.code}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Chips de adjunto y registros seleccionados */}
            {(selectedFile || selectedRecordRefs.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedFile && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-emerald-300'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    }`}
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[200px]">{selectedFile.name}</span>
                    <span className="text-[10px] font-mono opacity-75">
                      ({selectedFileCategory} · {formatFileSizeShort(selectedFile.size)})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFile(null);
                        setSelectedFileCategory(null);
                      }}
                      className="hover:text-red-400 cursor-pointer"
                      aria-label="Quitar adjunto"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                )}
                {selectedRecordRefs.map((refItem) => (
                  <span
                    key={`${refItem.entityType}:${refItem.recordId}`}
                    className={`inline-flex items-center gap-1 text-xs font-mono px-2 py-1 rounded-lg border ${
                      isDark
                        ? 'bg-slate-800 border-slate-700 text-cyan-300'
                        : 'bg-cyan-50 border-cyan-200 text-cyan-800'
                    }`}
                  >
                    <Hash className="w-3 h-3" />
                    <span>{refItem.code}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedRecordRefs((prev) =>
                          prev.filter(
                            (r) =>
                              !(r.entityType === refItem.entityType && r.recordId === refItem.recordId),
                          ),
                        )
                      }
                      className="hover:text-red-400 cursor-pointer"
                      aria-label={`Quitar enlace ${refItem.code}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Barra de acciones y caja de texto */}
            <div className="flex items-end gap-2">
              <div className="flex items-center gap-1 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={CHAT_ATTACHMENT_ACCEPT_ATTR}
                  onChange={handleFileSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Adjuntar Word, Excel, PowerPoint, PDF o Imagen (máx. 10 MB; sin audio ni video)"
                  aria-label="Adjuntar archivo permitido"
                  className={`w-10 h-10 flex items-center justify-center rounded-xl border transition cursor-pointer ${
                    isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-emerald-400 hover:bg-slate-700'
                      : 'bg-slate-100 border-slate-300 text-slate-700 hover:text-emerald-700 hover:bg-slate-200'
                  }`}
                >
                  <Paperclip className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMentionPicker((v) => !v);
                    setShowRecordPicker(false);
                  }}
                  title="Mencionar usuario o a @Fabi"
                  aria-label="Insertar mención"
                  className={`w-10 h-10 flex items-center justify-center rounded-xl border transition cursor-pointer ${
                    showMentionPicker
                      ? 'bg-emerald-600 border-emerald-500 text-white'
                      : isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-emerald-400 hover:bg-slate-700'
                      : 'bg-slate-100 border-slate-300 text-slate-700 hover:text-emerald-700 hover:bg-slate-200'
                  }`}
                >
                  <AtSign className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowRecordPicker((v) => !v);
                    setShowMentionPicker(false);
                  }}
                  title="Enlazar un lote, venta, cobro o compra concreto"
                  aria-label="Enlazar registro ERP"
                  className={`w-10 h-10 flex items-center justify-center rounded-xl border transition cursor-pointer ${
                    showRecordPicker
                      ? 'bg-emerald-600 border-emerald-500 text-white'
                      : isDark
                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-emerald-400 hover:bg-slate-700'
                      : 'bg-slate-100 border-slate-300 text-slate-700 hover:text-emerald-700 hover:bg-slate-200'
                  }`}
                >
                  <Hash className="w-4 h-4" />
                </button>
              </div>

              <textarea
                ref={textareaRef}
                rows={1}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder="Escribe un mensaje... Usa @usuario, @Fabi o #LOTE-..."
                maxLength={4000}
                className={`flex-1 min-h-[40px] max-h-32 resize-y px-3 py-2 rounded-xl border text-xs sm:text-sm outline-none transition ${
                  isDark
                    ? 'bg-slate-950 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-emerald-500'
                    : 'bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-emerald-500'
                }`}
              />

              <button
                type="submit"
                disabled={isSending || (!messageText.trim() && !selectedFile)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold flex items-center gap-1.5 transition shrink-0 cursor-pointer"
              >
                {isSending ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">Enviar</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
};
