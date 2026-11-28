import { beforeEach, describe, expect, it, vi } from 'vitest';

const { tokenMock, micInstances, connectMock, startResolvers } = vi.hoisted(() => ({
  tokenMock: vi.fn(),
  micInstances: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }>,
  connectMock: vi.fn(),
  startResolvers: [] as Array<() => void>,
}));

vi.mock('@/lib/api.ts', () => ({
  requestLiveEphemeralToken: tokenMock,
}));

vi.mock('@/lib/demoTutor.ts', () => ({
  buildSessionTutorContext: () => 'test context',
}));

vi.mock('@/lib/pcmAudio.ts', () => ({
  PcmMicCapture: class {
    start = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          startResolvers.push(resolve);
        }),
    );
    stop = vi.fn(async () => {});
    setMuted = vi.fn();

    constructor() {
      micInstances.push(this);
    }
  },
  PcmPlaybackQueue: class {
    enqueueBase64Pcm = vi.fn();
    interrupt = vi.fn();
    close = vi.fn(async () => {});
  },
}));

vi.mock('@google/genai', () => ({
  Behavior: { NON_BLOCKING: 'non_blocking' },
  Modality: { AUDIO: 'audio' },
  Type: { OBJECT: 'object', INTEGER: 'integer', STRING: 'string' },
  GoogleGenAI: class {
    live = { connect: connectMock };
  },
}));

const {
  GeminiLiveTutorClient,
  LiveConnectCancelledError,
} = await import('../src/lib/geminiLiveClient.ts');

function makeClient() {
  return new GeminiLiveTutorClient({
    onStateChange: () => {},
    onUserInterimTranscript: () => {},
    onAiInterimTranscript: () => {},
    onTurnFinalized: () => {},
    onMicLevel: () => {},
    onAiLevel: () => {},
    onJumpToStep: () => {},
    onError: () => {},
  });
}

const connectParams = {
  settings: {} as never,
  examSession: { subject: 'english', steps: [{ stepNumber: 1 }] } as never,
  currentStepNumber: 1,
};

function fakeSession() {
  return {
    close: vi.fn(),
    sendRealtimeInput: vi.fn(),
  };
}

describe('Gemini Live connect ownership', () => {
  beforeEach(() => {
    tokenMock.mockReset();
    connectMock.mockReset();
    micInstances.length = 0;
    startResolvers.length = 0;
  });

  it('a cancelled connect stops only its own microphone and rejects as cancelled', async () => {
    tokenMock
      .mockResolvedValueOnce({ token: 'first-token', model: 'gemini-3.8-live' })
      .mockResolvedValueOnce({ token: 'second-token', model: 'gemini-3.8-live' });
    connectMock
      .mockImplementationOnce(async () => fakeSession())
      .mockImplementationOnce(async () => fakeSession());

    const client = makeClient();
    const first = client.connect(connectParams);
    // Reach the point where the first connect has started its microphone.
    await vi.waitFor(() => expect(startResolvers).toHaveLength(1));

    await client.disconnect(); // cancels the first connect while mic.start awaits
    const second = client.connect(connectParams);
    await vi.waitFor(() => expect(startResolvers).toHaveLength(2));
    startResolvers[1]();
    await second;

    // The stale connect now finishes its awaited mic.start and must stop only
    // its own capture, not the microphone owned by the second connect.
    startResolvers[0]();
    await expect(first).rejects.toBeInstanceOf(LiveConnectCancelledError);

    expect(micInstances).toHaveLength(2);
    expect(micInstances[1].stop).not.toHaveBeenCalled();
    expect(micInstances[0].stop).toHaveBeenCalledTimes(2);
  });
});
