import { requestLiveEphemeralToken } from '@/lib/api.ts';
import { buildSessionTutorContext } from '@/lib/demoTutor.ts';
import { PcmMicCapture, PcmPlaybackQueue } from '@/lib/pcmAudio.ts';
import type { GoogleGenAI, LiveServerMessage } from '@google/genai';
import { SUBJECT_META } from '@shared/techniques.ts';
import type { AppSettings, ExamSession, GeminiLiveModelId } from '@shared/types.ts';

export type LiveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

export interface LiveTutorCallbacks {
  onStateChange: (state: LiveConnectionState) => void;
  onUserInterimTranscript: (text: string) => void;
  onAiInterimTranscript: (text: string) => void;
  onTurnFinalized: (turn: {
    userText?: string;
    aiText?: string;
    citedStepNumber?: number;
  }) => void;
  onMicLevel: (level: number) => void;
  onAiLevel: (level: number) => void;
  onJumpToStep: (stepNumber: number) => void;
  onSwitchViewMode?: (mode: 'process' | 'result') => void;
  onError: (message: string) => void;
}

/** Raised when a connect was superseded by disconnect() or a newer connect(). */
export class LiveConnectCancelledError extends Error {
  constructor() {
    super('Gemini Live 接続がキャンセルされました。');
    this.name = 'LiveConnectCancelledError';
  }
}

/**
 * Builds the system prompt for Gemini 3.8 Live voice tutoring grounded in the active exam sheet.
 */
export function buildLiveVoiceSystemInstruction(
  session: ExamSession,
  currentStepNumber: number,
): string {
  const ctx = buildSessionTutorContext(session);
  return `あなたは日本の難関大学受験を指導する気さくで明快なトップ講師（担当: ${SUBJECT_META[session.subject].name}）です。
受験生とリアルタイムの音声通話で一緒に問題用紙を見ながら個別指導しています。

【リアルタイム音声会話のルール】
- 自然な日本語の話し言葉（です・ます調）で、1回の返答は15〜25秒程度で聞きやすくテンポよく話してください。
- 受験生が途中で質問を被せてきたら（割り込み）、即座に新しい質問へ気持ちよく答えてください。
- 特定のステップや設問根拠を説明するときは、話しながら非同期ツール \`jump_to_step\` を呼んで問題用紙の該当ステップを自動で映してあげてください！
- 受験生が「全体の結果・まとめを見せて」「過程モードに戻して」と言ったら \`switch_view_mode\` を呼んで画面を切り替えてください。
- 現在、画面には STEP ${currentStepNumber} が表示されています。

${ctx}`;
}

/**
 * Real-time bidirectional WebSocket audio streaming client using Gemini 3.8 Live
 * (`gemini-3.8-live` or `gemini-3.8-live-extended-thinking`) with:
 * - Short-lived Ephemeral Token authentication (`/api/live-token`)
 * - 16kHz PCM mic capture + 24kHz gapless PCM speaker queue
 * - True server-VAD barge-in / interruption (`serverContent.interrupted`)
 * - Live input & output audio transcriptions
 * - Asynchronous NON_BLOCKING function calls (`jump_to_step`, `switch_view_mode`)
 */
export class GeminiLiveTutorClient {
  private liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
  private mic: PcmMicCapture | null = null;
  private playback: PcmPlaybackQueue;
  private callbacks: LiveTutorCallbacks;
  private activeModel: GeminiLiveModelId = 'gemini-3.8-live';

  private userTranscriptBuffer = '';
  private aiTranscriptBuffer = '';
  private lastCitedStep: number | undefined;
  private isDisconnecting = false;
  /** Incremented on every connect/disconnect so stale async setups cannot win. */
  private connectGeneration = 0;

  constructor(callbacks: LiveTutorCallbacks) {
    this.callbacks = callbacks;
    this.playback = new PcmPlaybackQueue({
      onLevelChange: (lvl) => callbacks.onAiLevel(lvl),
      onPlayingChange: (playing) => {
        if (this.isDisconnecting) return;
        if (playing) {
          callbacks.onStateChange('speaking');
        } else if (this.liveSession) {
          callbacks.onStateChange('listening');
        }
      },
    });
  }

  async connect(params: {
    settings: AppSettings;
    examSession: ExamSession;
    currentStepNumber: number;
  }): Promise<{ model: GeminiLiveModelId }> {
    const generation = ++this.connectGeneration;
    this.isDisconnecting = false;
    // Tear down any previous mic or socket before opening a new connection
    if (this.mic) {
      const prevMic = this.mic;
      this.mic = null;
      void prevMic.stop();
    }
    if (this.liveSession) {
      const prevSession = this.liveSession;
      this.liveSession = null;
      try {
        prevSession.close();
      } catch {
        // ignore
      }
    }
    this.userTranscriptBuffer = '';
    this.aiTranscriptBuffer = '';
    this.lastCitedStep = undefined;
    this.callbacks.onStateChange('connecting');

    const isStale = (): boolean => generation !== this.connectGeneration || this.isDisconnecting;
    const cancelled = (): Error => new LiveConnectCancelledError();

    // Each connect owns its own microphone. A stale connect finishing after a
    // newer one started must only stop its own capture, never the newer one.
    const mic = new PcmMicCapture();
    this.mic = mic;

    try {
      // 1. Provision short-lived ephemeral token from our backend
      const { token, model } = await requestLiveEphemeralToken({
        settings: params.settings,
      });
      if (isStale()) throw cancelled();
      this.activeModel = model;

      // 2. Dynamically load @google/genai only when Live WebSocket call begins (keeps initial bundle fast)
      const { Behavior, GoogleGenAI: GenAICtor, Modality, Type } = await import('@google/genai');
      if (isStale()) throw cancelled();
      const ai = new GenAICtor({
        apiKey: token,
        apiVersion: 'v1beta',
      });

      const systemText = buildLiveVoiceSystemInstruction(
        params.examSession,
        params.currentStepNumber,
      );

      const tools = [
        {
          functionDeclarations: [
            {
              name: 'jump_to_step',
              description:
                '問題用紙の画面を指定された実況ステップ番号(1始まり)へ移動し、そのステップの線や矢印をハイライトする。',
              behavior: Behavior.NON_BLOCKING,
              parameters: {
                type: Type.OBJECT,
                properties: {
                  stepNumber: {
                    type: Type.INTEGER,
                    description: `移動先の実況ステップ番号 (1〜${params.examSession.steps.length})`,
                  },
                },
                required: ['stepNumber'],
              },
            },
            {
              name: 'switch_view_mode',
              description:
                '画面を「過程モード(process)」または「結果モード(result)」へ切り替える。',
              behavior: Behavior.NON_BLOCKING,
              parameters: {
                type: Type.OBJECT,
                properties: {
                  mode: {
                    type: Type.STRING,
                    description: 'process（過程モード）または result（結果モード）',
                  },
                },
                required: ['mode'],
              },
            },
          ],
        },
      ];

      const liveConfig: Record<string, unknown> = {
        responseModalities: [Modality.AUDIO],
        systemInstruction: {
          parts: [{ text: systemText }],
        },
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.settings.geminiTtsVoice || 'Zephyr',
            },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        sessionResumption: {},
        contextWindowCompression: {
          slidingWindow: {},
        },
        tools,
      };

      // Gemini 3.8 Live Extended Thinking requires thinkingConfig; standard gemini-3.8-live omits it
      if (model === 'gemini-3.8-live-extended-thinking') {
        liveConfig.thinkingConfig = { thinkingLevel: 'low' };
      }

      const session = await ai.live.connect({
        model,
        config: liveConfig as never,
        callbacks: {
          onopen: () => {
            if (!isStale()) {
              this.callbacks.onStateChange('listening');
            }
          },
          onmessage: (msg: LiveServerMessage) => {
            if (!isStale()) {
              this.handleServerMessage(msg);
            }
          },
          onerror: (err: ErrorEvent) => {
            if (!isStale()) {
              this.callbacks.onError(
                err.message || 'Gemini Live WebSocket 通信でエラーが発生しました。',
              );
              this.callbacks.onStateChange('error');
            }
          },
          onclose: () => {
            if (!isStale()) {
              this.flushPendingTurn();
              this.callbacks.onStateChange('disconnected');
            }
          },
        },
      });

      if (isStale()) {
        // disconnect() may have run while connect() was awaiting the SDK; it
        // could not see this session yet, so close it here instead.
        try {
          session.close();
        } catch {
          // ignore
        }
        throw cancelled();
      }
      this.liveSession = session;

      // 3. Start streaming 16kHz PCM microphone audio to Gemini Live
      await mic.start({
        onChunkBase64: (base64Pcm) => {
          if (isStale() || !this.liveSession) return;
          try {
            this.liveSession.sendRealtimeInput({
              audio: {
                data: base64Pcm,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } catch {
            // Socket may be closing
          }
        },
        onLevel: (lvl) => {
          if (!isStale()) this.callbacks.onMicLevel(lvl);
        },
      });

      if (isStale()) {
        await mic.stop();
        throw cancelled();
      }
      return { model };
    } catch (err) {
      if (generation !== this.connectGeneration) {
        // A disconnect (or newer connect) already owns UI state; stop our own mic if not already stopped.
        if (!(err instanceof LiveConnectCancelledError)) {
          await mic.stop().catch(() => undefined);
        }
        throw err;
      }
      await this.disconnect();
      const message =
        err instanceof Error
          ? err.message
          : 'Gemini Live 通話の接続に失敗しました。マイク権限とAPIキーをご確認ください。';
      this.callbacks.onError(message);
      this.callbacks.onStateChange('error');
      throw err;
    }
  }

  private handleServerMessage(msg: LiveServerMessage): void {
    if (this.isDisconnecting) return;

    const serverContent = msg.serverContent;

    // 1. Barge-in interruption: clear playback buffer immediately!
    if (serverContent?.interrupted) {
      this.playback.interrupt();
      this.flushPendingTurn();
      this.callbacks.onStateChange('listening');
    }

    // 2. Process ALL parts in modelTurn (audio chunks!)
    if (serverContent?.modelTurn?.parts) {
      for (const part of serverContent.modelTurn.parts) {
        if (part.inlineData?.data) {
          this.playback.enqueueBase64Pcm(part.inlineData.data);
        }
      }
    }

    // 3. Live input & output audio transcriptions
    if (serverContent?.inputTranscription?.text) {
      this.userTranscriptBuffer += serverContent.inputTranscription.text;
      this.callbacks.onUserInterimTranscript(this.userTranscriptBuffer.trim());
    }

    if (serverContent?.outputTranscription?.text) {
      this.aiTranscriptBuffer += serverContent.outputTranscription.text;
      this.callbacks.onAiInterimTranscript(this.aiTranscriptBuffer.trim());
    }

    // 4. Asynchronous NON_BLOCKING tool calls (sync paper while speaking!)
    if (msg.toolCall?.functionCalls && this.liveSession) {
      for (const call of msg.toolCall.functionCalls) {
        const args = (call.args ?? {}) as Record<string, unknown>;
        let resultPayload: Record<string, unknown> = { ok: true };

        if (call.name === 'jump_to_step') {
          const stepNum = Math.max(1, Math.round(Number(args.stepNumber) || 1));
          this.lastCitedStep = stepNum;
          this.callbacks.onJumpToStep(stepNum);
          resultPayload = { ok: true, jumpedToStep: stepNum };
        } else if (call.name === 'switch_view_mode') {
          const mode = args.mode === 'result' ? 'result' : 'process';
          this.callbacks.onSwitchViewMode?.(mode);
          resultPayload = { ok: true, mode };
        }

        try {
          this.liveSession.sendToolResponse({
            functionResponses: [
              {
                id: call.id,
                name: call.name,
                response: resultPayload,
              },
            ],
          });
        } catch {
          // ignore if closing
        }
      }
    }

    // 5. Lifecycle tracking: handle both interactionStatus (extended-thinking) and turnComplete
    const interactionStatus = (msg as unknown as { interactionStatus?: string }).interactionStatus;
    if (interactionStatus === 'IN_PROGRESS') {
      this.callbacks.onStateChange('thinking');
    } else if (
      interactionStatus === 'IDLE' ||
      (this.activeModel === 'gemini-3.8-live' && serverContent?.turnComplete)
    ) {
      this.flushPendingTurn();
      this.callbacks.onStateChange('listening');
    }
  }

  private flushPendingTurn(): void {
    const userText = this.userTranscriptBuffer.trim();
    const aiText = this.aiTranscriptBuffer.trim();
    if (userText || aiText) {
      this.callbacks.onTurnFinalized({
        userText: userText || undefined,
        aiText: aiText || undefined,
        citedStepNumber: this.lastCitedStep,
      });
    }
    this.userTranscriptBuffer = '';
    this.aiTranscriptBuffer = '';
    this.lastCitedStep = undefined;
    this.callbacks.onUserInterimTranscript('');
    this.callbacks.onAiInterimTranscript('');
  }

  sendTextMessage(text: string): void {
    if (!this.liveSession || !text.trim()) return;
    this.playback.interrupt();
    this.userTranscriptBuffer = text.trim();
    this.callbacks.onUserInterimTranscript(this.userTranscriptBuffer);
    this.liveSession.sendRealtimeInput({ text: text.trim() });
  }

  /**
   * Sends a single JPEG camera or exam-paper snapshot frame into the active Live session
   * using the Gemini Live API `video` real-time input channel.
   */
  sendVideoFrame(jpegBase64: string): void {
    if (!this.liveSession || this.isDisconnecting || !jpegBase64) return;
    const clean = jpegBase64.includes(',') ? jpegBase64.split(',')[1] : jpegBase64;
    if (!clean) return;
    try {
      this.liveSession.sendRealtimeInput({
        video: {
          data: clean,
          mimeType: 'image/jpeg',
        },
      });
    } catch {
      // ignore if socket is closing
    }
  }

  setMuted(muted: boolean): void {
    this.mic?.setMuted(muted);
    if (muted && this.liveSession) {
      try {
        // Hybrid VAD best practice: signal stream pause so server finalizes turn quickly
        this.liveSession.sendRealtimeInput({ audioStreamEnd: true });
      } catch {
        // ignore
      }
    }
  }

  interruptPlayback(): void {
    this.playback.interrupt();
    this.callbacks.onStateChange('listening');
  }

  async disconnect(): Promise<void> {
    this.connectGeneration++;
    this.isDisconnecting = true;
    this.flushPendingTurn();
    const mic = this.mic;
    this.mic = null;
    await mic?.stop();
    await this.playback.close();

    if (this.liveSession) {
      try {
        this.liveSession.close();
      } catch {
        // ignore
      }
      this.liveSession = null;
    }

    this.callbacks.onMicLevel(0);
    this.callbacks.onAiLevel(0);
    this.callbacks.onStateChange('disconnected');
  }
}
