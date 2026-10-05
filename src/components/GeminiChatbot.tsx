import React, { useState, useRef, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Bot,
  User,
  Send,
  Sparkles,
  Globe,
  Trash2,
  Copy,
  Check,
  ExternalLink,
  Search,
  Zap,
  Cpu,
  Brain,
  MessageSquare,
  AlertCircle,
  Database,
  ArrowDown,
} from 'lucide-react';
import { CHAT_ROLES, ChatRoleConfig, ChatMessage } from '../services/geminiChatService';

interface GeminiChatbotProps {
  discoveryStats?: any;
  selectedCreator?: any;
  onSelectKeyword?: (keyword: string) => void;
  className?: string;
  isFloating?: boolean;
  onClose?: () => void;
}

const STARTER_PROMPTS = [
  {
    roleId: 'outreach_strategist',
    label: 'Draft Cold Outreach Pitch',
    prompt: 'Draft a personalized, high-converting cold outreach email to a 50,000-subscriber creator offering high-retention video editing services. Reference specific pacing and retention hooks.',
    useSearch: false,
    model: 'gemini-3.5-flash',
  },
  {
    roleId: 'web_intel',
    label: 'Latest 2026 YouTube Trends (Web Search)',
    prompt: 'What are the latest YouTube algorithm updates and trending video formats in 2026? Search the web and cite recent sources.',
    useSearch: true,
    model: 'gemini-3.5-flash',
  },
  {
    roleId: 'due_diligence',
    label: 'Channel Valuation & CPM Audit',
    prompt: 'Perform an in-depth due diligence audit on a US-based tech channel with 100k subscribers averaging 25k views per video. Calculate estimated CPM, monthly ad revenue, and sponsorship value.',
    useSearch: false,
    model: 'gemini-3.1-pro-preview',
  },
  {
    roleId: 'keyword_hook',
    label: 'Instant 15 Viral Search Keywords',
    prompt: 'Generate 15 high-volume, low-competition YouTube search keywords for "Travel Vlog Germany" organized by intent tiers.',
    useSearch: false,
    model: 'gemini-3.1-flash-lite',
  },
];

export const GeminiChatbot: React.FC<GeminiChatbotProps> = ({
  discoveryStats,
  selectedCreator,
  className = '',
  isFloating = false,
  onClose,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    return [
      {
        id: 'welcome_msg',
        role: 'model',
        text: `### Welcome to the Gemini Creator Intelligence Copilot 👋\n\nI am powered by **Gemini** to assist you with channel evaluation, automated cold outreach, viral keyword discovery, and live market intelligence.\n\n- 🌐 **Google Search Grounding** is available via \`gemini-3.5-flash\` for real-time web verification.\n- 🧠 **Deep Reasoning** is available via \`gemini-3.1-pro-preview\` for channel due diligence and CPM benchmarks.\n- ⚡ **Ultra-Fast Generation** is available via \`gemini-3.1-flash-lite\` for instant search hooks.\n\nSelect a specialist persona below or try one of the starter prompts to get started!`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        modelUsed: 'gemini-3.5-flash',
        roleId: 'outreach_strategist',
      },
    ];
  });

  const [inputMessage, setInputMessage] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState<string>('outreach_strategist');
  const [selectedModel, setSelectedModel] = useState<string>('gemini-3.5-flash');
  const [enableSearchGrounding, setEnableSearchGrounding] = useState<boolean>(false);
  const [attachDiscoveryContext, setAttachDiscoveryContext] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const activeRole = CHAT_ROLES.find((r) => r.id === selectedRoleId) || CHAT_ROLES[0];

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  // Sync default model and search settings when role changes
  const handleRoleChange = (roleId: string) => {
    setSelectedRoleId(roleId);
    const role = CHAT_ROLES.find((r) => r.id === roleId);
    if (role) {
      setSelectedModel(role.defaultModel);
      if (role.id === 'web_intel') {
        setEnableSearchGrounding(true);
      }
    }
  };

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputMessage).trim();
    if (!text || isLoading) return;

    setErrorText(null);
    setInputMessage('');

    const userMessageId = `user_${Date.now()}`;
    const newUserMessage: ChatMessage = {
      id: userMessageId,
      role: 'user',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const updatedMessages = [...messages, newUserMessage];
    setMessages(updatedMessages);
    setIsLoading(true);

    try {
      // Build lightweight conversation history for the server
      const historyPayload = updatedMessages
        .filter((m) => m.id !== 'welcome_msg' && m.id !== userMessageId)
        .slice(-10) // Keep last 10 messages for context window efficiency
        .map((m) => ({
          role: m.role,
          text: m.text,
        }));

      // Build context data if attached
      let contextData: any = null;
      if (attachDiscoveryContext && discoveryStats) {
        contextData = {
          channelsDiscovered: discoveryStats.channelsDiscovered,
          qualifiedLeads: discoveryStats.qualifiedLeads,
          queuedKeywords: discoveryStats.queuedKeywords,
          completedKeywords: discoveryStats.completedKeywords,
          activeWorkers: discoveryStats.activeWorkers,
          browserMode: discoveryStats.browserMode,
          lastCycleAt: discoveryStats.lastCycleAt,
        };
      }
      if (selectedCreator) {
        contextData = {
          ...contextData,
          selectedCreator: {
            channelName: selectedCreator.channelName,
            channelUrl: selectedCreator.channelUrl,
            subscriberCount: selectedCreator.subscriberCount,
            averageViews: selectedCreator.averageViews,
            country: selectedCreator.country,
            publicBusinessEmail: selectedCreator.publicBusinessEmail,
          },
        };
      }

      const res = await fetch('/api/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: historyPayload,
          roleId: selectedRoleId,
          model: enableSearchGrounding ? 'gemini-3.5-flash' : selectedModel,
          useSearch: enableSearchGrounding,
          contextData,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || `Server responded with status ${res.status}`);
      }

      const botMessageId = `bot_${Date.now()}`;
      const botMessage: ChatMessage = {
        id: botMessageId,
        role: 'model',
        text: data.text || 'No response text received from Gemini.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        groundingSources: data.groundingSources,
        searchQueries: data.searchQueries,
        modelUsed: data.modelUsed || selectedModel,
        roleId: selectedRoleId,
        isFallback: data.isFallback,
      };

      setMessages((prev) => [...prev, botMessage]);
    } catch (err: any) {
      console.warn('Chat request notice:', err?.message || err);
      let userNotice = err?.message || 'Failed to communicate with Gemini API';
      if (typeof userNotice === 'string' && (userNotice.includes('API key') || userNotice.includes('API_KEY_INVALID'))) {
        userNotice = 'Gemini API key is unconfigured or invalid. Please configure a valid Gemini API key in Settings > Secrets.';
      }
      setErrorText(userNotice);
    } finally {
      setIsLoading(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  };

  const handleCopyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedMessageId(id);
    setTimeout(() => setCopiedMessageId(null), 2000);
  };

  const handleClearChat = () => {
    if (window.confirm('Clear current chat conversation history?')) {
      setMessages([
        {
          id: 'welcome_reset',
          role: 'model',
          text: `Chat cleared. Ready for your next query!`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          modelUsed: selectedModel,
        },
      ]);
      setErrorText(null);
    }
  };

  return (
    <div
      className={`flex flex-col bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden ${
        isFloating ? 'w-full max-w-2xl h-[700px] z-50' : 'h-full w-full'
      } ${className}`}
    >
      {/* Top Header Bar */}
      <div className="px-4 py-3 bg-zinc-900/90 border-b border-zinc-800 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-cyan-600 to-blue-600 flex items-center justify-center text-white shadow-md shadow-blue-500/20">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-black text-white tracking-wide">Gemini Creator Copilot</h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                {enableSearchGrounding ? 'gemini-3.5-flash (Search Grounded)' : selectedModel}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 line-clamp-1">{activeRole.description}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={handleClearChat}
            title="Clear Chat History"
            className="p-1.5 text-zinc-400 hover:text-rose-400 hover:bg-zinc-800/80 rounded-lg transition-all"
          >
            <Trash2 className="w-4 h-4" />
          </button>
          {isFloating && onClose && (
            <button
              onClick={onClose}
              className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-all"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Role & Model Control Bar */}
      <div className="px-4 py-2.5 bg-zinc-900/50 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-2.5 shrink-0 text-xs">
        {/* Role Selector Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto py-0.5 no-scrollbar">
          {CHAT_ROLES.map((role) => {
            const isActive = selectedRoleId === role.id;
            return (
              <button
                key={role.id}
                onClick={() => handleRoleChange(role.id)}
                className={`px-2.5 py-1 rounded-lg font-bold text-xs transition-all whitespace-nowrap flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/30'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60'
                }`}
              >
                {role.id === 'outreach_strategist' && <MessageSquare className="w-3.5 h-3.5" />}
                {role.id === 'due_diligence' && <Brain className="w-3.5 h-3.5" />}
                {role.id === 'keyword_hook' && <Zap className="w-3.5 h-3.5" />}
                {role.id === 'web_intel' && <Globe className="w-3.5 h-3.5" />}
                <span>{role.name}</span>
              </button>
            );
          })}
        </div>

        {/* Model & Search Grounding Controls */}
        <div className="flex items-center gap-2">
          {/* Model Switcher */}
          <select
            value={enableSearchGrounding ? 'gemini-3.5-flash' : selectedModel}
            disabled={enableSearchGrounding}
            onChange={(e) => setSelectedModel(e.target.value)}
            className={`bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-[11px] font-mono text-zinc-300 focus:outline-none focus:border-blue-500 transition-all ${
              enableSearchGrounding ? 'opacity-50 cursor-not-allowed' : ''
            }`}
          >
            <option value="gemini-3.5-flash">gemini-3.5-flash (General)</option>
            <option value="gemini-3.1-pro-preview">gemini-3.1-pro-preview (Complex)</option>
            <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Fast)</option>
          </select>

          {/* Google Search Grounding Toggle Button */}
          <button
            onClick={() => {
              const nextVal = !enableSearchGrounding;
              setEnableSearchGrounding(nextVal);
              if (nextVal) {
                setSelectedModel('gemini-3.5-flash');
              }
            }}
            title="Enable Google Search Grounding to verify up-to-date facts from the web"
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all border ${
              enableSearchGrounding
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-sm shadow-emerald-500/20'
                : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
            }`}
          >
            <Globe className={`w-3.5 h-3.5 ${enableSearchGrounding ? 'animate-pulse text-emerald-400' : ''}`} />
            <span>Search Grounding</span>
          </button>
        </div>
      </div>

      {/* Messages Scrollable Thread */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm scroll-smooth">
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              {!isUser && (
                <div className="w-8 h-8 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-cyan-400 shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-2xl p-4 transition-all shadow-md ${
                  isUser
                    ? 'bg-blue-600 text-white rounded-tr-none'
                    : 'bg-zinc-900/90 border border-zinc-800/80 text-zinc-100 rounded-tl-none'
                }`}
              >
                {/* Meta info header */}
                <div className="flex items-center justify-between gap-3 mb-1 text-[11px] opacity-70">
                  <span className="font-semibold">{isUser ? 'You' : 'Gemini'}</span>
                  <div className="flex items-center gap-1.5">
                    {msg.isFallback && !isUser && (
                      <span className="font-sans text-[10px] px-1.5 py-0.5 bg-amber-500/10 text-amber-300 rounded border border-amber-500/30 font-medium">
                        Resilient Mode
                      </span>
                    )}
                    {msg.modelUsed && !isUser && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 bg-zinc-800 rounded border border-zinc-700/50">
                        {msg.modelUsed}
                      </span>
                    )}
                    <span>{msg.timestamp}</span>
                  </div>
                </div>

                {/* Message Body with Markdown */}
                <div className={`prose prose-invert prose-sm max-w-none break-words leading-relaxed text-zinc-200 ${isUser ? 'text-white' : ''}`}>
                  <ReactMarkdown>{msg.text}</ReactMarkdown>
                </div>

                {/* Google Search Grounding Citations */}
                {msg.groundingSources && msg.groundingSources.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-zinc-800/80">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-400 mb-2">
                      <Search className="w-3.5 h-3.5" />
                      <span>Google Search Grounding Sources ({msg.groundingSources.length})</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {msg.groundingSources.map((source, sIdx) => (
                        <a
                          key={sIdx}
                          href={source.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-950/80 hover:bg-zinc-800 border border-emerald-500/30 text-emerald-300 text-[11px] transition-all max-w-[280px] truncate"
                        >
                          <Globe className="w-3 h-3 shrink-0" />
                          <span className="truncate">{source.title}</span>
                          <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Copy Button */}
                {!isUser && (
                  <div className="mt-2.5 pt-2 border-t border-zinc-800/50 flex justify-end">
                    <button
                      onClick={() => handleCopyText(msg.text, msg.id)}
                      className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1 transition-all"
                    >
                      {copiedMessageId === msg.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span className="text-emerald-400 font-bold">Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {isUser && (
                <div className="w-8 h-8 rounded-xl bg-blue-700 flex items-center justify-center text-white shrink-0 mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          );
        })}

        {/* In-Flight Thinking Indicator */}
        {isLoading && (
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-cyan-400 shrink-0">
              <Bot className="w-4 h-4 animate-spin" />
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl rounded-tl-none p-3 text-xs text-zinc-400 flex items-center gap-2 shadow-md">
              <Sparkles className="w-4 h-4 text-blue-400 animate-pulse" />
              <span>
                Gemini is reasoning with{' '}
                <strong className="text-zinc-200 font-mono">{enableSearchGrounding ? 'gemini-3.5-flash + Google Search' : selectedModel}</strong>...
              </span>
            </div>
          </div>
        )}

        {/* Error Notification */}
        {errorText && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/40 rounded-xl text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{errorText}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompt Starter Chips */}
      {messages.length <= 3 && (
        <div className="px-4 py-2 bg-zinc-900/30 border-t border-zinc-850 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
          <span className="text-[10px] uppercase font-mono font-bold text-zinc-500 shrink-0">Quick Starters:</span>
          {STARTER_PROMPTS.map((starter, sIdx) => (
            <button
              key={sIdx}
              onClick={() => {
                handleRoleChange(starter.roleId);
                setSelectedModel(starter.model);
                setEnableSearchGrounding(starter.useSearch);
                handleSendMessage(starter.prompt);
              }}
              className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white font-medium whitespace-nowrap transition-all flex items-center gap-1.5"
            >
              {starter.useSearch ? <Globe className="w-3 h-3 text-emerald-400" /> : <Sparkles className="w-3 h-3 text-blue-400" />}
              <span>{starter.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Input Area */}
      <div className="p-3 bg-zinc-900/90 border-t border-zinc-800 shrink-0">
        {/* Context Attachment Options */}
        <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-zinc-400">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer hover:text-zinc-200 transition-all select-none">
              <input
                type="checkbox"
                checked={attachDiscoveryContext}
                onChange={(e) => setAttachDiscoveryContext(e.target.checked)}
                className="rounded border-zinc-700 bg-zinc-950 text-blue-600 focus:ring-0 focus:ring-offset-0"
              />
              <Database className="w-3 h-3 text-cyan-400" />
              <span>Attach Live Discovery Metrics</span>
            </label>

            {selectedCreator && (
              <span className="text-zinc-500 truncate max-w-[200px]">
                Targeting: <strong className="text-zinc-300">{selectedCreator.channelName}</strong>
              </span>
            )}
          </div>

          <span className="text-[10px] text-zinc-500 font-mono">Press Shift+Enter for new line</span>
        </div>

        {/* Input Field & Submit Button */}
        <div className="flex items-end gap-2 bg-zinc-950 border border-zinc-800 rounded-xl p-2 focus-within:border-blue-500 transition-all shadow-inner">
          <textarea
            ref={inputRef}
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            placeholder={
              enableSearchGrounding
                ? 'Ask anything with live Google Search grounding...'
                : `Ask ${activeRole.name} (using ${selectedModel})...`
            }
            rows={2}
            className="flex-1 bg-transparent text-sm text-zinc-100 placeholder-zinc-500 resize-none focus:outline-none min-h-[44px] max-h-32"
          />

          <button
            onClick={() => handleSendMessage()}
            disabled={!inputMessage.trim() || isLoading}
            className={`p-2.5 rounded-lg font-bold text-xs transition-all shrink-0 flex items-center justify-center ${
              inputMessage.trim() && !isLoading
                ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-500/20'
                : 'bg-zinc-850 text-zinc-600 cursor-not-allowed'
            }`}
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
export default GeminiChatbot;
