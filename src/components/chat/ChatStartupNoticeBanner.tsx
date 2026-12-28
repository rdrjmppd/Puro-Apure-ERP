import React from 'react';
import { AtSign, MessageSquare, ArrowRight, X } from 'lucide-react';
import type { ChatPendingLoginSummary } from '../../types/internalChat';
import { formatChatTimestamp } from '../../services/internalChatDomain';

interface ChatStartupNoticeBannerProps {
  visible: boolean;
  summary: ChatPendingLoginSummary;
  theme: 'dark' | 'light';
  onOpenChat: (conversationId?: string) => void;
  onDismiss: () => void;
}

export const ChatStartupNoticeBanner: React.FC<ChatStartupNoticeBannerProps> = ({
  visible,
  summary,
  theme,
  onOpenChat,
  onDismiss,
}) => {
  if (!visible || !summary.hasPending) return null;

  const isDark = theme === 'dark';
  const topItems = summary.items.slice(0, 3);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-2xl border p-4 transition-colors ${
        isDark
          ? 'bg-emerald-950/35 border-emerald-500/40 text-slate-100'
          : 'bg-emerald-50 border-emerald-200 text-slate-900 shadow-sm'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isDark ? 'bg-emerald-500/20 text-emerald-300' : 'bg-emerald-600 text-white'
            }`}
          >
            {summary.unreadMentionsCount > 0 ? (
              <AtSign className="w-5 h-5" />
            ) : (
              <MessageSquare className="w-5 h-5" />
            )}
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold tracking-tight">
                Tienes actividad pendiente en Mensajería Interna
              </h3>
              {summary.unreadMentionsCount > 0 && (
                <span
                  className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-md ${
                    isDark
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-amber-100 text-amber-800 border border-amber-300'
                  }`}
                >
                  {summary.unreadMentionsCount}{' '}
                  {summary.unreadMentionsCount === 1 ? 'mención' : 'menciones'}
                </span>
              )}
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded-md ${
                  isDark
                    ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                    : 'bg-white text-emerald-700 border border-emerald-200'
                }`}
              >
                {summary.unreadConversationsCount}{' '}
                {summary.unreadConversationsCount === 1 ? 'chat pendiente' : 'chats pendientes'}
              </span>
            </div>

            <div className="space-y-1 pt-1">
              {topItems.map((item) => (
                <button
                  key={item.conversationId}
                  type="button"
                  onClick={() => onOpenChat(item.conversationId)}
                  className={`w-full text-left text-xs px-2.5 py-1.5 rounded-lg flex flex-wrap items-center justify-between gap-2 transition cursor-pointer ${
                    isDark
                      ? 'bg-slate-900/70 hover:bg-slate-800 text-slate-200 border border-slate-800'
                      : 'bg-white hover:bg-emerald-100/60 text-slate-800 border border-emerald-200/80'
                  }`}
                >
                  <span className="truncate max-w-xl">
                    <strong className="font-semibold">{item.conversationTitle}</strong>
                    {item.unreadMentions > 0 ? ' · Te mencionaron' : ''} —{' '}
                    <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>
                      {item.latestSenderName}: {item.latestPreview}
                    </span>
                  </span>
                  <span className="text-[10px] font-mono tabular-nums opacity-75 shrink-0">
                    {formatChatTimestamp(item.latestAtMs)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
          <button
            type="button"
            onClick={() => onOpenChat(topItems[0]?.conversationId)}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
          >
            <span>Abrir Mensajería</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Ocultar aviso de mensajería"
            className={`w-10 h-10 flex items-center justify-center rounded-xl border transition cursor-pointer ${
              isDark
                ? 'border-slate-700 text-slate-400 hover:text-white hover:bg-slate-800'
                : 'border-emerald-200 text-slate-500 hover:text-slate-900 hover:bg-white'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
