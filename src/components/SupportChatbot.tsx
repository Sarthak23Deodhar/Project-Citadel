import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { MessageCircle, X, Send, Cpu, Trash2, Sparkles } from 'lucide-react';
import { NeuButton } from './NeuButton';
import { NeuCard } from './NeuCard';
import { processSupportChat, getActiveEngineSummary } from '@/src/services/aiService';
import { subscribeOfflineEngine } from '@/src/services/offlineAiService';
import Markdown from 'react-markdown';

interface SupportChatbotProps {
  onOpenAIEngine?: () => void;
}

interface ChatEntry {
  role: 'user' | 'model';
  content: string;
  modelLabel?: string;
}

const INITIAL_MESSAGE: ChatEntry = {
  role: 'model',
  content:
    'Hello! I am the **Citadel Support Assistant**. Ask me about SOS triage, running **Local Gemma offline**, responder dispatch, or disaster protocols.',
  modelLabel: 'Citadel AI',
};

export function SupportChatbot({ onOpenAIEngine }: SupportChatbotProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([INITIAL_MESSAGE]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [engineBadge, setEngineBadge] = useState(() => getActiveEngineSummary().label);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return subscribeOfflineEngine(() => {
      setEngineBadge(getActiveEngineSummary().label);
    });
  }, []);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  const handleSend = async () => {
    const userMsg = input.trim();
    if (!userMsg || isTyping) return;

    setInput('');
    const priorHistory = messages.map(({ role, content }) => ({ role, content }));
    const withUser: ChatEntry[] = [...messages, { role: 'user', content: userMsg }];
    setMessages([...withUser, { role: 'model', content: '' }]);
    setIsTyping(true);

    try {
      const response = await processSupportChat(userMsg, priorHistory, (streamed) => {
        setMessages([...withUser, { role: 'model', content: streamed }]);
      });
      setMessages([
        ...withUser,
        { role: 'model', content: response.reply, modelLabel: response.modelLabel },
      ]);
      setEngineBadge(getActiveEngineSummary().label);
    } catch {
      setMessages([
        ...withUser,
        {
          role: 'model',
          content: 'Support AI is temporarily unavailable. If this is an emergency, press **SOS** immediately.',
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <>
      <div className="fixed bottom-5 right-5 z-[8500]">
        <NeuButton
          variant="primary"
          onClick={() => setIsOpen((v) => !v)}
          aria-label={isOpen ? 'Close Citadel Support Chat' : 'Open Citadel Support Chat'}
          className="w-13 h-13 rounded-full p-0 shadow-xl"
        >
          {isOpen ? <X className="w-5 h-5" /> : <MessageCircle className="w-5 h-5" />}
        </NeuButton>
      </div>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            className="fixed bottom-22 right-5 z-[8600] w-[360px] max-w-[calc(100vw-2.5rem)] h-[500px] max-h-[calc(100dvh-7.5rem)] flex flex-col"
          >
            <NeuCard className="flex flex-col h-full !p-0 overflow-hidden border-accent/35 shadow-2xl bg-surface-elevated">
              <div className="bg-accent/10 px-4 py-3 border-b border-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-accent text-accent-fg flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="font-display font-bold text-sm text-text leading-tight">Citadel Support</h2>
                    <p className="text-[10px] font-mono text-text-muted truncate">{engineBadge}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {onOpenAIEngine && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        onOpenAIEngine();
                      }}
                      title="Configure Local Gemma / AI Engine"
                      aria-label="Configure Local Gemma and AI Engine"
                      className="p-1.5 rounded-lg text-text-muted hover:text-accent hover:bg-surface-inset transition-colors cursor-pointer"
                    >
                      <Cpu className="w-4 h-4" />
                    </button>
                  )}
                  {messages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setMessages([INITIAL_MESSAGE])}
                      title="Reset conversation"
                      aria-label="Reset conversation"
                      className="p-1.5 rounded-lg text-text-muted hover:text-red-500 hover:bg-surface-inset transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    aria-label="Close support chat"
                    className="p-1.5 rounded-lg text-text-muted hover:text-text hover:bg-surface-inset transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3">
                {messages.map((msg, idx) => (
                  <div key={idx} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[88%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-accent text-accent-fg rounded-br-sm font-medium'
                          : 'bg-surface border border-border text-text rounded-bl-sm prose prose-sm dark:prose-invert max-w-none prose-p:my-1 prose-ul:my-1 prose-li:my-0'
                      }`}
                    >
                      {msg.role === 'user' ? (
                        msg.content
                      ) : msg.content ? (
                        <Markdown>{msg.content}</Markdown>
                      ) : (
                        <div className="flex gap-1.5 items-center py-1">
                          <span className="w-1.5 h-1.5 bg-accent rounded-full animate-bounce" />
                          <span className="w-1.5 h-1.5 bg-accent rounded-full animate-bounce [animation-delay:150ms]" />
                          <span className="w-1.5 h-1.5 bg-accent rounded-full animate-bounce [animation-delay:300ms]" />
                        </div>
                      )}
                    </div>
                    {msg.role === 'model' && msg.modelLabel && msg.content && (
                      <span className="text-[9px] font-mono text-text-muted mt-1 px-1">
                        {msg.modelLabel}
                      </span>
                    )}
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              <div className="p-3 bg-surface border-t border-border">
                <div className="relative flex items-center">
                  <label htmlFor="support-chat-input" className="sr-only">
                    Ask Citadel Support a question
                  </label>
                  <input
                    id="support-chat-input"
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Ask about SOS, Local Gemma, dispatch..."
                    className="w-full glass-input rounded-full pl-4 pr-11 py-2.5 text-sm"
                    disabled={isTyping}
                  />
                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={!input.trim() || isTyping}
                    aria-label="Send message"
                    className="absolute right-1.5 w-8 h-8 flex items-center justify-center bg-accent text-accent-fg rounded-full hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed transition-all cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </NeuCard>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
