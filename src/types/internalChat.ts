import type { UserRole } from '../context/AuthContext';

export const CHAT_GROUP_CONVERSATION_ID = 'chat_grupal_general';
export const MAX_CHAT_MESSAGES_PER_CONVERSATION = 500;
export const MAX_CHAT_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB exacto

export const FABI_SENDER_UID = 'fabi_assistant';
export const FABI_DISPLAY_NAME = 'Fabi (Asistente IA)';
export const FABI_USERNAME = 'Fabi';

export type ChatConversationType = 'GRUPAL' | 'PRIVADO';

export type ChatAttachmentCategory = 'WORD' | 'EXCEL' | 'POWERPOINT' | 'PDF' | 'IMAGEN';

export type ChatRecordEntityType = 'LOTE' | 'VENTA' | 'COBRO' | 'COMPRA';

export interface ChatDirectoryMember {
  uid: string;
  displayName: string;
  username: string;
  role: UserRole | string;
  updatedAtMs?: number;
}

export interface ChatParticipantSummary {
  uid: string;
  displayName: string;
  username: string;
  role: string;
}

export interface ChatConversation {
  id: string;
  type: ChatConversationType;
  title: string;
  participantUids: string[];
  participants: Record<string, ChatParticipantSummary>;
  createdAtMs: number;
  updatedAtMs: number;
  lastMessageAtMs: number;
  lastMessagePreview: string;
  lastMessageSenderUid: string;
  lastMessageSenderName: string;
  messageCountEstimate?: number;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  sizeBytes: number;
  category: ChatAttachmentCategory;
  storagePath: string;
  downloadUrl: string;
}

export interface ChatMention {
  uid: string;
  username: string;
  displayName: string;
  isFabi: boolean;
}

export interface ChatRecordReference {
  entityType: ChatRecordEntityType;
  recordId: string;
  code: string;
  label: string;
  subtitle?: string;
  targetModule: 'INVENTARIOS' | 'VENTAS_COBRANZA' | 'PROVEEDORES_COMPRAS';
}

export interface ChatMessage {
  id: string;
  clientMessageId: string;
  conversationId: string;
  conversationType: ChatConversationType;
  participantUids: string[];
  senderUid: string;
  senderName: string;
  senderUsername: string;
  senderRole: string;
  text: string;
  createdAtMs: number;
  attachment?: ChatAttachment | null;
  mentions: ChatMention[];
  mentionedUids: string[];
  mentionsFabi: boolean;
  recordRefs: ChatRecordReference[];
  isFabi: boolean;
  triggeredByUid?: string | null;
  replyToMessageId?: string | null;
  deliveryStatus?: 'SENT' | 'PENDING_OFFLINE' | 'SYNCING' | 'FAILED';
  pendingLocalFileName?: string;
}

export interface ChatNotification {
  id: string;
  recipientUid: string;
  conversationId: string;
  conversationType: ChatConversationType;
  conversationTitle: string;
  messageId: string;
  senderUid: string;
  senderName: string;
  senderUsername: string;
  type: 'MENTION' | 'DIRECT_MESSAGE' | 'GROUP_MESSAGE' | 'FABI_REPLY';
  preview: string;
  createdAtMs: number;
  read: boolean;
  readAtMs?: number | null;
}

export interface ChatReadState {
  id: string;
  userUid: string;
  conversationId: string;
  lastReadAtMs: number;
  updatedAtMs: number;
}

export interface ChatOfflineQueueItem {
  clientMessageId: string;
  conversationId: string;
  conversationType: ChatConversationType;
  participantUids: string[];
  senderUid: string;
  senderName: string;
  senderUsername: string;
  senderRole: string;
  text: string;
  createdAtMs: number;
  mentions: ChatMention[];
  mentionedUids: string[];
  mentionsFabi: boolean;
  recordRefs: ChatRecordReference[];
  hasLocalAttachment: boolean;
  localAttachmentMeta?: {
    name: string;
    mimeType: string;
    sizeBytes: number;
    category: ChatAttachmentCategory;
  } | null;
  attempts: number;
  lastError?: string;
}

export interface ChatAttachmentValidationResult {
  valid: boolean;
  category?: ChatAttachmentCategory;
  reasonCode?: 'EMPTY_FILE' | 'TOO_LARGE' | 'AUDIO_FORBIDDEN' | 'VIDEO_FORBIDDEN' | 'UNSUPPORTED_TYPE';
  errorMessage?: string;
}

export interface ChatPendingLoginItem {
  conversationId: string;
  conversationTitle: string;
  conversationType: ChatConversationType;
  unreadMentions: number;
  hasUnreadMessages: boolean;
  latestPreview: string;
  latestSenderName: string;
  latestAtMs: number;
}

export interface ChatPendingLoginSummary {
  hasPending: boolean;
  unreadMentionsCount: number;
  unreadConversationsCount: number;
  totalBadgeCount: number;
  items: ChatPendingLoginItem[];
}

export const ALLOWED_CHAT_ATTACHMENT_EXTENSIONS: Record<ChatAttachmentCategory, readonly string[]> = {
  WORD: ['.doc', '.docx'],
  EXCEL: ['.xls', '.xlsx', '.csv'],
  POWERPOINT: ['.ppt', '.pptx'],
  PDF: ['.pdf'],
  IMAGEN: ['.jpg', '.jpeg', '.png', '.webp', '.gif'],
};

export const ALLOWED_CHAT_ATTACHMENT_MIMES: Record<ChatAttachmentCategory, readonly string[]> = {
  WORD: [
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  EXCEL: [
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'application/csv',
  ],
  POWERPOINT: [
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
  PDF: ['application/pdf'],
  IMAGEN: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'],
};

export const FORBIDDEN_AUDIO_EXTENSIONS: readonly string[] = [
  '.mp3',
  '.wav',
  '.ogg',
  '.oga',
  '.m4a',
  '.aac',
  '.flac',
  '.opus',
  '.wma',
  '.amr',
  '.aiff',
  '.mid',
  '.midi',
];

export const FORBIDDEN_VIDEO_EXTENSIONS: readonly string[] = [
  '.mp4',
  '.mov',
  '.avi',
  '.mkv',
  '.wmv',
  '.flv',
  '.m4v',
  '.3gp',
  '.3g2',
  '.webm',
  '.mpeg',
  '.mpg',
  '.ts',
  '.ogv',
];

export const CHAT_ATTACHMENT_ACCEPT_ATTR = [
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.csv',
  '.ppt',
  '.pptx',
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
].join(',');
