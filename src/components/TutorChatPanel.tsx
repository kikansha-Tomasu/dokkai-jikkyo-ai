import { LiveVoiceCallStage } from '@/components/LiveVoiceCallStage.tsx';
import { askTutorChatRequest, shouldUseLiveApi, type ServerHealth } from '@/lib/api.ts';
import { preferredScrollBehavior } from '@/lib/autoScroll.ts';
import { isDemoOnlyStaticHost } from '@/lib/environment.ts';
import {
  GeminiLiveTutorClient,
  LiveConnectCancelledError,
  type LiveConnectionState,
} from '@/lib/geminiLiveClient.ts';
import { LocalLiveTutorClient } from '@/lib/localLiveClient.ts';
import {
  isSpeechSupported,
  isVoiceInputSupported,
  speakCommentary,
  startVoiceRecognition,
  stopSpeaking,
  type VoiceRecognitionHandle,
} from '@/lib/speech.ts';
import type { AppSettings, ChatMessage, ExamSession } from '@shared/types.ts';
import {
  AlertCircle,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  Send,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface TutorChatPanelProps {
  session: ExamSession;
  currentStepIndex: number;
  activePageIndex?: number;
  settings: AppSettings;
  health: ServerHealth;
  onJumpToStep: (stepNumber: number) => void;
  onSwitchViewMode?: (mode: 'process' | 'result') => void;
  onUpdateChat: (messages: ChatMessage[], interactionId?: string) => void;
}

export const TutorChatPanel: React.FC<TutorChatPanelProps> = ({
  session,
  currentStepIndex,
  activePageIndex = 0,
  settings,
  health,
  onJumpToStep,
  onSwitchViewMode,
  onUpdateChat,
}) => {
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [voiceConversationMode, setVoiceConversationMode] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Real-Time Bidirectional Live Call State (Gemini Live WebSocket or API-Free Local Live)
  const [liveCallMode, setLiveCallMode] = useState<'off' | 'gemini_live' | 'local_live'>('off');
  const [liveState, setLiveState] = useState<LiveConnectionState>('disconnected');
  const [liveModelLabel, setLiveModelLabel] = useState<string>(settings.liveModel || 'gemini-3.8-live');
  const [isLiveMuted, setIsLiveMuted] = useState(false);
  const [isCapturingSpeech, setIsCapturingSpeech] = useState(false);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [aiLevel, setAiLevel] = useState(0);
  const [liveUserInterim, setLiveUserInterim] = useState('');
  const [liveAiInterim, setLiveAiInterim] = useState('');

  const recHandleRef = useRef<VoiceRecognitionHandle | null>(null);
  const liveClientRef = useRef<GeminiLiveTutorClient | null>(null);
  const localLiveClientRef = useRef<LocalLiveTutorClient | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<ChatMessage[]>(session.chatHistory ?? []);
  const interactionIdRef = useRef<string | undefined>(session.lastChatInteractionId);
  const activeSessionIdRef = useRef<string>(session.id);

  const messages = session.chatHistory ?? [];
  messagesRef.current = messages;
  interactionIdRef.current = session.lastChatInteractionId;
  activeSessionIdRef.current = session.id;

  const currentStep = session.steps[currentStepIndex];
  const micSupported = isVoiceInputSupported();
  const ttsSupported =
    isSpeechSupported() ||
    (!isDemoOnlyStaticHost &&
      (settings.ttsEngine === 'huggingface_tts' || settings.ttsEngine === 'gemini_tts'));
  const canUseGeminiLive = shouldUseLiveApi(settings, health);

  const starterSuggestions = useMemo(() => {
    const list: string[] = [];
    if (currentStep) {
      list.push(`STEP ${currentStep.stepNumber}「${currentStep.techniqueTag}」の理由をもっと噛み砕いて`);
    }
    const firstChoiceQ = session.questions.find((q) => q.type === 'choice');
    if (firstChoiceQ) {
      list.push(`${firstChoiceQ.numberLabel}の誤選択肢がダメな理由を教えて`);
    }
    const descQ = session.questions.find((q) => q.type === 'descriptive');
    if (descQ) {
      list.push(`${descQ.numberLabel}の記述で満点を取るコツは？`);
    } else {
      list.push('文章全体の構造と対比を短く整理して');
    }
    return list.slice(0, 3);
  }, [currentStep, session.questions]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({
      behavior: preferredScrollBehavior(),
      block: 'nearest',
    });
  }, [messages.length, isSending, liveCallMode]);

  // Keep local live client synced when user jumps to another step or updates settings mid-call
  useEffect(() => {
    localLiveClientRef.current?.updateContext({
      settings,
      health,
      examSession: session,
      currentStepIndex,
    });
  }, [settings, health, session, currentStepIndex]);

  // Clean up any active Live WebSocket / Local Live mic / TTS and reset UI state on unmount or session switch
  useEffect(() => {
    setLiveCallMode('off');
    setLiveState('disconnected');
    setIsListening(false);
    setErrorMsg(null);
    setInput('');
    setIsSending(false);
    setSpeakingMessageId(null);
    setLiveUserInterim('');
    setLiveAiInterim('');
    setLiveNotice(null);
    return () => {
      recHandleRef.current?.stop();
      stopSpeaking();
      if (liveClientRef.current) {
        void liveClientRef.current.disconnect();
        liveClientRef.current = null;
      }
      if (localLiveClientRef.current) {
        void localLiveClientRef.current.disconnect();
        localLiveClientRef.current = null;
      }
    };
  }, [session.id]);

  const appendLiveTurnToHistory = useCallback(
    (turn: {
      userText?: string;
      aiText?: string;
      citedStepNumber?: number;
      citedQuote?: string;
      followUpSuggestions?: string[];
    }) => {
      const additions: ChatMessage[] = [];
      const now = new Date().toISOString();
      if (turn.userText) {
        additions.push({
          id: `live_u_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'user',
          text: turn.userText,
          createdAt: now,
          spokenByVoice: true,
        });
      }
      if (turn.aiText) {
        additions.push({
          id: `live_a_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'assistant',
          text: turn.aiText,
          createdAt: now,
          citedStepNumber: turn.citedStepNumber,
          citedQuote: turn.citedQuote,
          followUpSuggestions: turn.followUpSuggestions,
        });
      }
      if (additions.length > 0) {
        const next = [...messagesRef.current, ...additions];
        messagesRef.current = next;
        onUpdateChat(next, interactionIdRef.current);
      }
    },
    [onUpdateChat],
  );

  const speakMessage = (msgId: string, text: string, syncDemoLiveState = false) => {
    if (speakingMessageId === msgId) {
      stopSpeaking();
      setSpeakingMessageId(null);
      if (syncDemoLiveState) {
        setLiveState('listening');
        setAiLevel(0);
      }
      return;
    }
    setSpeakingMessageId(msgId);
    if (syncDemoLiveState) {
      setLiveState('speaking');
      setAiLevel(0.68);
      setLiveAiInterim(text);
    }
    void speakCommentary(text, {
      rate: 1.05,
      settings,
      health,
      style: 'warm, patient Japanese university exam tutor answering a student question clearly',
      onEnd: () => {
        setSpeakingMessageId((cur) => (cur === msgId ? null : cur));
        if (syncDemoLiveState) {
          setLiveState('listening');
          setAiLevel(0);
          setLiveAiInterim('');
        }
      },
    });
  };

  const handleStartLiveCall = async () => {
    if (isDemoOnlyStaticHost) return;
    setErrorMsg(null);
    stopSpeaking();
    setSpeakingMessageId(null);
    recHandleRef.current?.stop();
    setIsListening(false);
    // Disconnect any previous live client before starting a new call
    if (liveClientRef.current) {
      const prev = liveClientRef.current;
      liveClientRef.current = null;
      void prev.disconnect();
    }
    if (localLiveClientRef.current) {
      const prev = localLiveClientRef.current;
      localLiveClientRef.current = null;
      void prev.disconnect();
    }

    if (canUseGeminiLive) {
      setLiveCallMode('gemini_live');
      setIsLiveMuted(false);
      setLiveUserInterim('');
      setLiveAiInterim('');

      const client = new GeminiLiveTutorClient({
        onStateChange: (st) => {
          if (liveClientRef.current !== client) return;
          setLiveState(st);
          if (st === 'disconnected') {
            setLiveCallMode('off');
          }
        },
        onUserInterimTranscript: (txt) => {
          if (liveClientRef.current === client) setLiveUserInterim(txt);
        },
        onAiInterimTranscript: (txt) => {
          if (liveClientRef.current === client) setLiveAiInterim(txt);
        },
        onTurnFinalized: (turn) => {
          if (liveClientRef.current === client) appendLiveTurnToHistory(turn);
        },
        onMicLevel: (lvl) => {
          if (liveClientRef.current === client) setMicLevel(lvl);
        },
        onAiLevel: (lvl) => {
          if (liveClientRef.current === client) setAiLevel(lvl);
        },
        onJumpToStep: (stepNum) => {
          if (liveClientRef.current === client) onJumpToStep(stepNum);
        },
        onSwitchViewMode: (m) => {
          if (liveClientRef.current === client) onSwitchViewMode?.(m);
        },
        onError: (msg) => {
          if (liveClientRef.current === client) setErrorMsg(msg);
        },
      });

      liveClientRef.current = client;

      try {
        const { model } = await client.connect({
          settings,
          examSession: session,
          currentStepNumber: currentStep?.stepNumber ?? 1,
        });
        if (liveClientRef.current === client) {
          setLiveModelLabel(model);
        }
      } catch (err) {
        // A superseded connect may reject after a newer one has taken over.
        if (err instanceof LiveConnectCancelledError) return;
        if (liveClientRef.current === client) {
          liveClientRef.current = null;
          setLiveCallMode('off');
        }
      }
      return;
    }

    // True API-Free Local Live Voice Conversation (Hands-Free Mic VAD + Local Whisper STT + Local AI + Neural TTS)
    setLiveCallMode('local_live');
    setIsLiveMuted(false);
    setIsCapturingSpeech(false);
    setLiveNotice(null);
    setLiveUserInterim('');
    setLiveAiInterim('');
    setLiveModelLabel('ローカルライブ通話（API不要）');

    const localClient = new LocalLiveTutorClient({
      onStateChange: (st) => {
        if (localLiveClientRef.current !== localClient) return;
        setLiveState(st);
        if (st === 'disconnected') {
          setLiveCallMode('off');
        }
      },
      onUserInterimTranscript: (txt) => {
        if (localLiveClientRef.current !== localClient) return;
        setLiveUserInterim(txt);
      },
      onAiInterimTranscript: (txt) => {
        if (localLiveClientRef.current !== localClient) return;
        setLiveAiInterim(txt);
      },
      onTurnFinalized: (turn) => {
        if (localLiveClientRef.current !== localClient) return;
        appendLiveTurnToHistory(turn);
      },
      onMicLevel: (lvl) => {
        if (localLiveClientRef.current !== localClient) return;
        setMicLevel(lvl);
      },
      onAiLevel: (lvl) => {
        if (localLiveClientRef.current !== localClient) return;
        setAiLevel(lvl);
      },
      onJumpToStep: (stepNum) => {
        if (localLiveClientRef.current !== localClient) return;
        onJumpToStep(stepNum);
      },
      onSpeechCaptureChange: (capturing) => {
        if (localLiveClientRef.current !== localClient) return;
        setIsCapturingSpeech(capturing);
      },
      onNotice: (notice) => {
        if (localLiveClientRef.current !== localClient) return;
        setLiveNotice(notice);
      },
      onError: (msg) => {
        if (localLiveClientRef.current !== localClient) return;
        setErrorMsg(msg);
      },
    });

    localLiveClientRef.current = localClient;

    try {
      const { modelLabel } = await localClient.connect({
        settings,
        health,
        examSession: session,
        currentStepIndex,
      });
      if (localLiveClientRef.current !== localClient) return;
      setLiveModelLabel(modelLabel);
    } catch {
      if (localLiveClientRef.current !== localClient) return;
      localLiveClientRef.current = null;
      setLiveCallMode('off');
    }
  };

  const handleHangUpLiveCall = async () => {
    recHandleRef.current?.stop();
    setIsListening(false);
    stopSpeaking();
    setSpeakingMessageId(null);
    setMicLevel(0);
    setAiLevel(0);
    setIsCapturingSpeech(false);
    setLiveNotice(null);
    setLiveUserInterim('');
    setLiveAiInterim('');

    if (liveClientRef.current) {
      const client = liveClientRef.current;
      liveClientRef.current = null;
      await client.disconnect();
    }

    if (localLiveClientRef.current) {
      const localClient = localLiveClientRef.current;
      localLiveClientRef.current = null;
      await localClient.disconnect();
    }

    setLiveState('disconnected');
    setLiveCallMode('off');
  };

  const handleInterruptLive = () => {
    if (liveCallMode === 'gemini_live') {
      liveClientRef.current?.interruptPlayback();
      return;
    }
    if (liveCallMode === 'local_live') {
      localLiveClientRef.current?.interruptPlayback();
      return;
    }
    stopSpeaking();
    setSpeakingMessageId(null);
    setAiLevel(0);
    setLiveAiInterim('');
    setLiveState('listening');
  };

  const handleToggleLiveMute = () => {
    const nextMuted = !isLiveMuted;
    setIsLiveMuted(nextMuted);
    liveClientRef.current?.setMuted(nextMuted);
    localLiveClientRef.current?.setMuted(nextMuted);
  };

  const handleFlushLocalUtterance = () => {
    void localLiveClientRef.current?.flushCurrentUtterance();
  };

  const handleSendLiveVideoFrame = useCallback((jpegDataUrl: string) => {
    liveClientRef.current?.sendVideoFrame(jpegDataUrl);
  }, []);

  const handleSendPaperSnapshot = useCallback(() => {
    const safePageIdx = Math.max(
      0,
      Math.min(activePageIndex, Math.max(0, (session.pageImages?.length ?? 1) - 1)),
    );
    const targetPage = session.pageImages?.[safePageIdx] ?? session.pageImages?.[0];
    if (!targetPage?.dataUrl) return;

    if (liveCallMode === 'gemini_live' && liveClientRef.current) {
      // Convert PNG dataUrl to JPEG via offscreen canvas for Gemini Live `video` input
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          liveClientRef.current?.sendVideoFrame(c.toDataURL('image/jpeg', 0.78));
          liveClientRef.current?.sendTextMessage(
            `今見ている問題用紙のスナップショットを共有しました（P.${safePageIdx + 1} / 現在 STEP ${currentStep?.stepNumber ?? 1}）。この紙面を見ながら質問に答えてください。`,
          );
        }
      };
      img.src = targetPage.dataUrl;
      return;
    }

    // Demo Live mode feedback
    appendLiveTurnToHistory({
      userText: `【問題用紙スナップショットを共有】（P.${safePageIdx + 1} / STEP ${currentStep?.stepNumber ?? 1}）`,
      aiText: `問題用紙の画面を受け取りました！現在表示中のSTEP ${currentStep?.stepNumber ?? 1}「${currentStep?.title ?? ''}」を含め、気になる箇所を声やテキストでいつでも聞いてくださいね。`,
      citedStepNumber: currentStep?.stepNumber,
    });
  }, [session.pageImages, activePageIndex, liveCallMode, currentStep, appendLiveTurnToHistory]);

  const handleSend = async (rawQuestion?: string, fromVoice = false) => {
    const questionText = (rawQuestion ?? input).trim();
    if (!questionText || isSending) return;

    setErrorMsg(null);
    setInput('');

    // If an active Gemini Live or Local Live session is running, inject text straight into the Live loop!
    if (liveCallMode === 'gemini_live' && liveClientRef.current) {
      liveClientRef.current.sendTextMessage(questionText);
      return;
    }
    if (liveCallMode === 'local_live' && localLiveClientRef.current) {
      void localLiveClientRef.current.sendTextMessage(questionText);
      return;
    }

    stopSpeaking();
    setSpeakingMessageId(null);

    const userMsg: ChatMessage = {
      id: `chat_u_${Date.now()}`,
      role: 'user',
      text: questionText,
      createdAt: new Date().toISOString(),
      spokenByVoice: fromVoice,
    };

    const originSessionId = session.id;
    const withUser = [...messagesRef.current, userMsg];
    messagesRef.current = withUser;
    onUpdateChat(withUser, interactionIdRef.current);
    setIsSending(true);

    try {
      const answer = await askTutorChatRequest({
        settings,
        health,
        session,
        question: questionText,
        currentStepIndex,
        previousInteractionId: interactionIdRef.current,
      });
      if (activeSessionIdRef.current !== originSessionId) return;

      const assistantMsg: ChatMessage = {
        id: `chat_a_${Date.now()}`,
        role: 'assistant',
        text: answer.reply,
        createdAt: new Date().toISOString(),
        citedStepNumber: answer.citedStepNumber,
        citedQuote: answer.citedQuote,
        followUpSuggestions: answer.followUpSuggestions,
      };

      // Preserve any live-turn messages appended while the request was pending.
      const latest = messagesRef.current;
      const base = latest.some((m) => m.id === userMsg.id) ? latest : [...latest, userMsg];
      const nextMessages = [...base, assistantMsg];
      messagesRef.current = nextMessages;
      onUpdateChat(nextMessages, answer.interactionId ?? interactionIdRef.current);

      if (voiceConversationMode || fromVoice) {
        speakMessage(assistantMsg.id, assistantMsg.text, false);
      }
    } catch (err) {
      if (activeSessionIdRef.current !== originSessionId) return;
      setErrorMsg(err instanceof Error ? err.message : '質問の送信に失敗しました。');
    } finally {
      if (activeSessionIdRef.current === originSessionId) {
        setIsSending(false);
      }
    }
  };

  const handleToggleMic = () => {
    setErrorMsg(null);
    if (isListening) {
      recHandleRef.current?.stop();
      setIsListening(false);
      setMicLevel(0);
      return;
    }

    stopSpeaking();
    setSpeakingMessageId(null);
    setAiLevel(0);
    setLiveAiInterim('');
    setInterimTranscript('');
    setIsListening(true);
    setMicLevel(0.42);

    const handle = startVoiceRecognition({
      onInterim: (text) => {
        setInterimTranscript(text);
      },
      onFinal: (finalText) => {
        setInterimTranscript('');
        setLiveUserInterim('');
        setIsListening(false);
        setMicLevel(0);
        void handleSend(finalText, true);
      },
      onEnd: () => {
        setIsListening(false);
        setMicLevel(0);
      },
      onError: (msg) => {
        setErrorMsg(msg);
        setIsListening(false);
        setMicLevel(0);
      },
    });

    if (!handle) {
      setIsListening(false);
      setMicLevel(0);
    } else {
      recHandleRef.current = handle;
    }
  };

  return (
    <aside
      aria-label="AI講師へのチャット・音声質問パネル"
      className="flex h-[calc(100vh-230px)] min-h-[480px] max-h-[680px] flex-col rounded-2xl border border-[#DFD8CA] bg-white shadow-sm"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE0] px-4 py-3">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#1C1E21]">
          <MessageSquare className="h-4 w-4 text-[#1D4ED8]" />
          質問・会話
        </h3>

        <div className="flex items-center gap-1.5">
          {/* Real-Time Bidirectional Live Call Trigger (Gemini 3.8 Live WebSocket) */}
          {liveCallMode === 'off' && !isDemoOnlyStaticHost && (
            <button
              type="button"
              onClick={handleStartLiveCall}
              className="inline-flex items-center gap-1 rounded-full bg-[#047857] px-3 py-1 text-[11px] font-bold text-white shadow-2xs transition hover:bg-[#065F46]"
              title={
                canUseGeminiLive
                  ? `Gemini Live (${settings.liveModel}) で双方向リアルタイム音声通話を開始`
                  : 'ローカルAIライブ通話（API不要・割り込み対応）を開始'
              }
            >
              <PhoneCall className="h-3 w-3" />
              ライブ通話
            </button>
          )}

          {ttsSupported && liveCallMode === 'off' && (
            <button
              type="button"
              onClick={() => {
                setVoiceConversationMode((v) => {
                  if (v) {
                    stopSpeaking();
                    setSpeakingMessageId(null);
                  }
                  return !v;
                });
              }}
              aria-pressed={voiceConversationMode}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                voiceConversationMode
                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1E40AF]'
                  : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#525866] hover:bg-[#F1ECE2]'
              }`}
              title="ONにするとAI講師の返答を自動で音声読み上げします"
            >
              {voiceConversationMode ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              音声応答 {voiceConversationMode ? 'ON' : 'OFF'}
            </button>
          )}
        </div>
      </div>

      {/* Active Real-Time Live Voice Call Stage */}
      {liveCallMode !== 'off' && (
        <LiveVoiceCallStage
          mode={liveCallMode}
          modelLabel={liveModelLabel}
          connectionState={liveState}
          isMuted={isLiveMuted}
          micLevel={micLevel}
          aiLevel={aiLevel}
          userInterim={liveUserInterim}
          aiInterim={liveAiInterim}
          hasPaperSnapshot={Boolean(session.pageImages && session.pageImages.length > 0)}
          isCapturingSpeech={isCapturingSpeech}
          liveNotice={liveNotice}
          onToggleMute={handleToggleLiveMute}
          onInterrupt={handleInterruptLive}
          onHangUp={handleHangUpLiveCall}
          onSendVideoFrame={handleSendLiveVideoFrame}
          onSendPaperSnapshot={handleSendPaperSnapshot}
          onFlushUtterance={liveCallMode === 'local_live' ? handleFlushLocalUtterance : undefined}
        />
      )}

      {/* Scrollable Chat History */}
      <div
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="AI講師との会話"
        className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5"
      >
        {messages.length === 0 ? (
          <div className="flex flex-col gap-1.5">
            {starterSuggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => handleSend(s)}
                className="rounded-xl border border-[#DFD8CA] bg-[#FAF8F3] px-3 py-2 text-left text-xs font-semibold text-[#1C1E21] transition hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/60"
              >
                {s}
              </button>
            ))}
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isSpeaking = speakingMessageId === msg.id;
            const isLatestAssistant = !isUser && idx === messages.length - 1;

            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                    isUser
                      ? 'bg-[#1C1E21] text-white'
                      : 'border border-[#EAE3D5] bg-[#FAF8F3] text-[#1C1E21]'
                  }`}
                >
                  {isUser && msg.spokenByVoice && (
                    <span className="mb-1 inline-flex items-center gap-1 rounded bg-white/15 px-1.5 py-0.5 text-[10px] text-white/90">
                      <Mic className="h-2.5 w-2.5" /> 音声入力
                    </span>
                  )}
                  <p className="whitespace-pre-wrap">{msg.text}</p>

                  {!isUser && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#EAE3D5] pt-2">
                      {msg.citedStepNumber && (
                        <button
                          type="button"
                          onClick={() => onJumpToStep(msg.citedStepNumber!)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2 py-1 text-[11px] font-bold text-[#991B1B] hover:bg-[#FEE2E2]"
                        >
                          <MapPin className="h-3 w-3" />
                          STEP {msg.citedStepNumber} を紙面で確認
                        </button>
                      )}
                      {ttsSupported && liveCallMode === 'off' && (
                        <button
                          type="button"
                          onClick={() => speakMessage(msg.id, msg.text, false)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                            isSpeaking
                              ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1E40AF]'
                              : 'border-[#E5DFD3] bg-white text-[#475569] hover:bg-[#F1ECE2]'
                          }`}
                        >
                          {isSpeaking ? (
                            <>
                              <Square className="h-2.5 w-2.5 fill-current" /> 停止
                            </>
                          ) : (
                            <>
                              <Volume2 className="h-3 w-3" /> 聴く
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Follow-up suggestions right below the latest AI answer */}
                {isLatestAssistant &&
                  msg.followUpSuggestions &&
                  msg.followUpSuggestions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {msg.followUpSuggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onClick={() => handleSend(sug)}
                          className="rounded-full border border-[#DBEAFE] bg-[#EFF6FF]/70 px-2.5 py-1 text-[11px] font-semibold text-[#1E40AF] transition hover:bg-[#DBEAFE]"
                        >
                          {sug}
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            );
          })
        )}

        {isSending && (
          <div className="flex items-center gap-2 rounded-xl bg-[#FAF8F3] px-3 py-2 text-xs text-[#525866]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" />
            {isDemoOnlyStaticHost
              ? 'ルールベースのデモ回答を作成中...（実際のAI回答ではありません）'
              : 'AI講師が本文の根拠を確認しながら回答を作成中...'}
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Live Voice Listening Status Banner (turn-based mic mode) */}
      {isListening && liveCallMode === 'off' && (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[#DC2626]" />
            <span role="status" className="truncate font-semibold">
              {interimTranscript
                ? `聞き取り中: 「${interimTranscript}」`
                : 'マイクで話しかけてください...（話し終えると自動送信）'}
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleMic}
            className="shrink-0 rounded-md bg-white px-2 py-0.5 text-[11px] font-bold text-[#991B1B] shadow-2xs"
          >
            終了
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mx-3 mb-2 flex items-start gap-1.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[11px] text-[#991B1B]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="rounded-b-2xl border-t border-[#EFEAE0] bg-[#FAF8F4] p-3"
      >
        <div className="flex items-center gap-2">
          {liveCallMode === 'off' && (
            <button
              type="button"
              onClick={handleToggleMic}
              disabled={isSending}
              title={
                micSupported
                  ? isListening
                    ? '音声入力を停止'
                    : 'マイクで音声質問する'
                  : 'このブラウザは音声認識に未対応です'
              }
              aria-label="マイクで音声質問する"
              aria-pressed={isListening}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
                isListening
                  ? 'border-[#DC2626] bg-[#DC2626] text-white shadow-sm'
                  : micSupported
                    ? 'border-[#D8D0C1] bg-white text-[#334155] hover:border-[#1D4ED8] hover:text-[#1D4ED8]'
                    : 'border-[#E5DFD3] bg-[#F1F5F9] text-[#94A3B8]'
              }`}
            >
              {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          )}

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="AI講師への質問を入力"
            placeholder={
              liveCallMode !== 'off'
                ? '通話中でもテキストで追質問できます...'
                : '例：問1の③がダメな理由は？ / なぜここに線を引く？'
            }
            disabled={isSending}
            className="h-10 min-w-0 flex-1 rounded-xl border border-[#D8D0C1] bg-white px-3 text-xs text-[#1C1E21] placeholder:text-[#475569] focus:border-[#1D4ED8] focus:outline-none"
          />

          <button
            type="submit"
            disabled={isSending || !input.trim()}
            aria-label="質問を送信"
            className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl bg-[#1D4ED8] px-3.5 text-xs font-bold text-white transition hover:bg-[#1E40AF] disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            送信
          </button>
        </div>
      </form>
    </aside>
  );
};
