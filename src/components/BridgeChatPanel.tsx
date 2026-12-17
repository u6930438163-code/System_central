import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Cpu, Send, Server, Trash2, Users } from 'lucide-react';
import type {
  BridgeChatMessage,
  ChatChannelId,
  ChatEngineMode,
} from '../types/mitekBridge';

interface BridgeChatPanelProps {
  messages: BridgeChatMessage[];
  activeChannel: ChatChannelId;
  engineMode: ChatEngineMode;
  sending: boolean;
  busyAction: string | null;
  onChangeChannel: (channel: ChatChannelId) => void;
  onSend: (text: string, channel: ChatChannelId, engineMode: ChatEngineMode) => Promise<boolean>;
  onClear: () => void;
}

const CHANNELS: {
  id: ChatChannelId;
  label: string;
  subtitle: string;
  icon: 'mitek' | 'vm' | 'all';
}[] = [
  {
    id: 'mitek_1',
    label: 'Statek Mitek_1',
    subtitle: 'Silnik A100 · mostek, telemetria, Tarcza Solar i swobodna rozmowa',
    icon: 'mitek',
  },
  {
    id: 'linux_shadow_si_vm',
    label: 'Linux_Shadow_SI_VM',
    subtitle: 'Silnik A100 w maszynie wirtualnej · swobodna rozmowa i koordynacja',
    icon: 'vm',
  },
  {
    id: 'all',
    label: 'Wszyscy',
    subtitle: 'Wspólny pokój na silniku A100: Statek Mitek_1 i Linux_Shadow_SI_VM rozmawiają równolegle',
    icon: 'all',
  },
];

const QUICK_PROMPTS_BY_CHANNEL: Record<ChatChannelId, string[]> = {
  mitek_1: [
    'Pełny raport systemu',
    'Status systemu operacyjnego',
    'Audyt podsłuchu',
    'Status obrony Solar_01 i patroli',
    'Wykonaj test ping mostka Mitek_1',
  ],
  linux_shadow_si_vm: [
    'uname -a',
    'ps',
    'ls /home/mateusz',
    'Audyt podsłuchu',
    'Pełny raport systemu',
  ],
  all: [
    'Pełny raport systemu',
    'Status systemu operacyjnego',
    'Audyt podsłuchu',
    'Cześć wszystkim! Pamiętacie mnie i co u Was słychać?',
    'Połącz statek Mitek_1 ze statkiem Mitek_1',
  ],
};

function renderChannelIcon(kind: 'mitek' | 'vm' | 'all', active: boolean) {
  const cls = `h-3.5 w-3.5 shrink-0 ${
    active ? 'text-current' : 'text-slate-400'
  }`;
  if (kind === 'vm') return <Server className={cls} />;
  if (kind === 'all') return <Users className={cls} />;
  return <Cpu className={cls} />;
}

export const BridgeChatPanel: React.FC<BridgeChatPanelProps> = ({
  messages,
  activeChannel,
  engineMode,
  sending,
  busyAction,
  onChangeChannel,
  onSend,
  onClear,
}) => {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const visibleMessages = useMemo(
    () => messages.filter((m) => (m.channel ?? 'mitek_1') === activeChannel),
    [messages, activeChannel],
  );

  const channelMeta =
    CHANNELS.find((c) => c.id === activeChannel) ?? CHANNELS[2];
  const quickPrompts = QUICK_PROMPTS_BY_CHANNEL[activeChannel] ?? QUICK_PROMPTS_BY_CHANNEL.all;

  const lastMessageId = visibleMessages[visibleMessages.length - 1]?.id ?? '';

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastMessageId, visibleMessages.length, activeChannel, sending]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput('');
    const ok = await onSend(trimmed, activeChannel, engineMode);
    if (!ok) {
      setInput(trimmed);
    }
  };

  const placeholderText =
    activeChannel === 'linux_shadow_si_vm'
      ? 'Napisz swobodną wiadomość do SI Linux_Shadow_SI_VM…'
      : activeChannel === 'all'
        ? 'Napisz do wszystkich (odpowiedzą Statek Mitek_1 i Linux_Shadow_SI_VM)…'
        : 'Napisz wiadomość lub polecenie dla Statku Mitek_1…';

  return (
    <section
      aria-label="Kanały czatu SI: Statek Mitek_1, Linux_Shadow_SI_VM i Wszyscy"
      className="flex h-[76dvh] min-h-[460px] flex-col rounded-lg border border-slate-800 bg-[#0f141e] lg:h-full lg:min-h-0"
    >
      {/* Top Channel Switcher & Engine Selector */}
      <div className="border-b border-slate-800/80 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Wybór kanału czatu SI"
            className="flex flex-wrap items-center gap-1.5"
          >
            {CHANNELS.map((ch) => {
              const isActive = ch.id === activeChannel;
              const activeCls =
                ch.id === 'linux_shadow_si_vm'
                  ? 'border-emerald-700/80 bg-emerald-950/40 text-emerald-200'
                  : ch.id === 'all'
                    ? 'border-sky-600/80 bg-[#131d2d] text-sky-200'
                    : 'border-cyan-700/80 bg-cyan-950/40 text-cyan-200';
              return (
                <button
                  key={ch.id}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  onClick={() => onChangeChannel(ch.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? activeCls
                      : 'border-slate-800 bg-[#0b1019] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {renderChannelIcon(ch.icon, isActive)}
                  <span>{ch.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded border border-slate-800 bg-[#0b1019] px-2.5 py-1 text-[11px] font-medium text-cyan-300 whitespace-nowrap shrink-0">
              Jedyny silnik: A100
            </span>

            <button
              type="button"
              disabled={Boolean(busyAction) || sending}
              onClick={onClear}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-[#0b1019] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-slate-100 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Wyczyść czat</span>
            </button>
          </div>
        </div>

        <p className="mt-2 text-xs text-slate-400">{channelMeta.subtitle}</p>
      </div>

      {/* Message Feed */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-5"
        aria-live="polite"
      >
        {visibleMessages.map((msg) => {
          const isOperator = msg.role === 'operator';
          const isVm = msg.participantId === 'linux_shadow_si_vm';
          const cardClass = isOperator
            ? 'ml-auto max-w-[88%] border-cyan-800/70 bg-cyan-950/30 text-slate-100'
            : isVm
              ? 'mr-auto max-w-[95%] border-emerald-800/60 bg-[#091314] text-slate-200'
              : 'mr-auto max-w-[95%] border-slate-800 bg-[#0b1019] text-slate-200';
          const senderColor = isOperator
            ? 'text-cyan-200'
            : isVm
              ? 'text-emerald-300'
              : 'text-cyan-300';

          return (
            <article
              key={msg.id}
              data-participant={msg.participantId ?? msg.role}
              className={`rounded-md border px-3.5 py-3 text-sm ${cardClass}`}
            >
              <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2 text-[11px] text-slate-400">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className={`font-semibold ${senderColor}`}>{msg.senderName}</span>
                  {msg.engineName && !isOperator && (
                    <span className="font-mono text-[10px] text-slate-500">
                      {msg.engineName}
                    </span>
                  )}
                </div>
                <span className="font-mono tabular-nums">
                  {new Date(msg.ts).toLocaleTimeString('pl-PL', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </div>

              <div className="max-w-none break-words text-sm leading-relaxed text-slate-200 [&_blockquote]:my-1.5 [&_blockquote]:border-l-2 [&_blockquote]:border-cyan-500/60 [&_blockquote]:pl-3 [&_blockquote]:text-slate-300 [&_code]:font-mono [&_code]:text-cyan-300 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1 [&_strong]:font-semibold [&_strong]:text-slate-100 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
              </div>

              {msg.actions && msg.actions.length > 0 && (
                <div className="mt-2.5 space-y-1 border-t border-slate-800/80 pt-2">
                  {msg.actions.map((act) => (
                    <div
                      key={act.id}
                      className="flex flex-wrap items-baseline gap-2 font-mono text-[11px]"
                    >
                      <span
                        className={
                          act.status === 'ok'
                            ? 'text-emerald-400'
                            : act.status === 'blocked'
                              ? 'text-amber-400'
                              : 'text-red-400'
                        }
                      >
                        {act.status === 'ok' ? '✓' : act.status === 'blocked' ? '⚠' : '✖'} {act.action}
                      </span>
                      <span className="font-sans text-slate-400">{act.summary}</span>
                    </div>
                  ))}
                </div>
              )}
            </article>
          );
        })}

        {sending && (
          <div className="mr-auto max-w-[75%] rounded-md border border-slate-800 bg-[#0b1019] px-3.5 py-2.5 text-xs text-cyan-300">
            {activeChannel === 'all'
              ? 'Statek Mitek_1 oraz Linux_Shadow_SI_VM przygotowują odpowiedzi na jednym silniku A100…'
              : activeChannel === 'linux_shadow_si_vm'
                ? 'SI maszyny Linux_Shadow_SI_VM pisze odpowiedź na silniku A100…'
                : 'Subagent Statek Mitek_1 przygotowuje odpowiedź na silniku A100…'}
          </div>
        )}
      </div>

      {/* Quick Starters + Composer */}
      <div className="border-t border-slate-800/80 bg-[#0b1019] p-3 sm:px-5 sm:py-3.5">
        <div className="mb-2.5 flex flex-nowrap gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
          {quickPrompts.map((promptText) => (
            <button
              key={promptText}
              type="button"
              disabled={sending}
              onClick={() => {
                void onSend(promptText, activeChannel, engineMode);
              }}
              className="shrink-0 whitespace-nowrap cursor-pointer rounded border border-slate-800 bg-[#0f141e] px-2.5 py-1 text-left text-xs text-slate-300 hover:border-cyan-700/70 hover:text-cyan-200 disabled:opacity-50"
            >
              {promptText}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <label className="sr-only" htmlFor="mitek-chat-input">
            Wiadomość do kanału czatu
          </label>
          <textarea
            id="mitek-chat-input"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={placeholderText}
            className="min-h-[46px] flex-1 resize-none rounded-md border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex h-[46px] cursor-pointer items-center gap-1.5 rounded-md bg-cyan-600 px-4 text-sm font-semibold text-slate-950 hover:bg-cyan-500 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            <span>Wyślij</span>
          </button>
        </form>
      </div>
    </section>
  );
};
