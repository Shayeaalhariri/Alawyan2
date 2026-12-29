export type AssistantLiveConnectionState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'error'
  | 'closed';

export interface AssistantLiveStatusInfo {
  ok: boolean;
  available: boolean;
  model: string;
  wsPath: string;
  sampleRateIn: number;
  sampleRateOut: number;
  idleTimeoutSeconds: number;
  voiceName: string;
}

export interface AssistantLiveReadyEvent {
  role: 'passenger' | 'driver' | 'admin';
  actorRole: 'passenger' | 'driver' | 'moderator' | 'super_admin';
  voiceName: string;
  idleTimeoutSeconds: number;
  sampleRateIn: number;
  sampleRateOut: number;
}

export interface AssistantToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AssistantToolResponseItem {
  id: string;
  name: string;
  response: Record<string, unknown>;
}

export interface AssistantContextHints {
  activeSection?: string;
  userAreaName?: string;
  hasLocation?: boolean;
}

export interface AssistantLiveClientOptions {
  getIdToken: () => Promise<string | null>;
  getContextHints?: () => AssistantContextHints;
  wsUrl?: string;
  onStateChange?: (state: AssistantLiveConnectionState) => void;
  onReady?: (info: AssistantLiveReadyEvent) => void;
  onInputTranscript?: (text: string) => void;
  onOutputTranscript?: (text: string) => void;
  onToolCall?: (calls: AssistantToolCall[]) => void;
  onInterrupted?: () => void;
  onTurnComplete?: () => void;
  onAudioLevel?: (level01: number) => void;
  onOutputAudioLevel?: (level01: number) => void;
  onError?: (message: string, code?: string) => void;
  onClosed?: (reason: string, message?: string) => void;
}

export interface AssistantLiveClientController {
  start: (options?: { enableMic?: boolean }) => Promise<boolean>;
  sendText: (text: string) => boolean;
  sendToolResponse: (responses: AssistantToolResponseItem[]) => boolean;
  interrupt: () => void;
  stop: () => void;
  isActive: () => boolean;
}

const TARGET_INPUT_SAMPLE_RATE = 16000;
const TARGET_OUTPUT_SAMPLE_RATE = 24000;
const DEFAULT_WS_PATH = '/api/assistant/live';

function buildDefaultWsUrl(): string {
  if (typeof window === 'undefined') return '';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${DEFAULT_WS_PATH}`;
}

/**
 * Downsamples Float32 PCM from the device sample rate to 16kHz and encodes as
 * raw 16-bit little-endian PCM Base64 in memory (zero audio storage).
 */
function downsampleFloat32ToInt16Base64(
  input: Float32Array,
  inputRate: number,
  targetRate: number
): { base64: string; rms01: number } {
  let samples = input;
  if (inputRate > targetRate && inputRate > 0) {
    const ratio = inputRate / targetRate;
    const outputLength = Math.max(1, Math.floor(input.length / ratio));
    const resampled = new Float32Array(outputLength);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < outputLength) {
      const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer; i += 1) {
        accum += input[i];
        count += 1;
      }
      resampled[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult += 1;
      offsetBuffer = nextOffsetBuffer;
    }
    samples = resampled;
  }

  const pcm16 = new Int16Array(samples.length);
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    sumSq += clamped * clamped;
    pcm16[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }

  const rms = samples.length > 0 ? Math.sqrt(sumSq / samples.length) : 0;
  const rms01 = Math.min(1, rms * 3.5);
  return { base64: btoa(binary), rms01 };
}

/**
 * Decodes raw 16-bit little-endian PCM Base64 into Float32 samples for 24kHz playback.
 */
function base64Int16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLength = binary.length;
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i += 1) {
    float32[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return float32;
}

export async function fetchAssistantLiveStatus(): Promise<AssistantLiveStatusInfo | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;

  let controller: AbortController | null = null;
  let timerId: number | null = null;

  try {
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timerId = window.setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // ignore
        }
      }, 3500);
    }

    const res = await fetch('/api/assistant/live/status', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!res.ok) return null;

    // Cloudflare assets-only SPA returns index.html with 200 OK instead of 404.
    // Always verify Content-Type before calling res.json().
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) return null;

    const data: unknown = await res.json();
    if (!data || typeof data !== 'object') return null;
    const rec = data as Partial<AssistantLiveStatusInfo>;
    if (rec.ok !== true || rec.available !== true || typeof rec.wsPath !== 'string') {
      return null;
    }

    return rec as AssistantLiveStatusInfo;
  } catch {
    return null;
  } finally {
    if (timerId !== null) {
      try {
        window.clearTimeout(timerId);
      } catch {
        // ignore
      }
    }
  }
}

export function isLiveAudioSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof WebSocket !== 'undefined' &&
    typeof AudioContext !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

/**
 * Real-time Gemini Live browser transport client (16kHz PCM in / 24kHz PCM out).
 * Audio is streamed purely in memory and never recorded or persisted.
 */
export function createAssistantLiveClient(
  options: AssistantLiveClientOptions
): AssistantLiveClientController {
  let ws: WebSocket | null = null;
  let inputCtx: AudioContext | null = null;
  let outputCtx: AudioContext | null = null;
  let mediaStream: MediaStream | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let processorNode: ScriptProcessorNode | null = null;
  let silentGainNode: GainNode | null = null;
  let nextStartTime = 0;
  let activeSources = new Set<AudioBufferSourceNode>();
  let active = false;
  let stoppedManually = false;

  const setState = (state: AssistantLiveConnectionState): void => {
    options.onStateChange?.(state);
  };

  const clearPlaybackQueue = (): void => {
    for (const src of activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    activeSources.clear();
    if (outputCtx) {
      nextStartTime = outputCtx.currentTime;
    } else {
      nextStartTime = 0;
    }
    options.onOutputAudioLevel?.(0);
  };

  const stopMicCapture = (): void => {
    if (processorNode) {
      try {
        processorNode.onaudioprocess = null;
        processorNode.disconnect();
      } catch {
        // ignore
      }
      processorNode = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {
        // ignore
      }
      sourceNode = null;
    }
    if (silentGainNode) {
      try {
        silentGainNode.disconnect();
      } catch {
        // ignore
      }
      silentGainNode = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      mediaStream = null;
    }
    if (inputCtx) {
      void inputCtx.close().catch(() => {});
      inputCtx = null;
    }
    options.onAudioLevel?.(0);
  };

  const cleanup = (): void => {
    active = false;
    stopMicCapture();
    clearPlaybackQueue();
    if (outputCtx) {
      void outputCtx.close().catch(() => {});
      outputCtx = null;
    }
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(1000, 'client_stop');
        }
      } catch {
        // ignore
      }
      ws = null;
    }
  };

  const scheduleOutputPcm = (base64Data: string): void => {
    if (!outputCtx || outputCtx.state === 'closed') return;
    if (outputCtx.state === 'suspended') {
      void outputCtx.resume().catch(() => {});
    }

    const samples = base64Int16ToFloat32(base64Data);
    if (samples.length === 0) return;

    let sumSq = 0;
    const stride = Math.max(1, Math.floor(samples.length / 256));
    let sampled = 0;
    for (let i = 0; i < samples.length; i += stride) {
      sumSq += samples[i] * samples[i];
      sampled += 1;
    }
    const outRms01 = sampled > 0 ? Math.min(1, Math.sqrt(sumSq / sampled) * 3.8) : 0.25;
    options.onOutputAudioLevel?.(outRms01);

    const buffer = outputCtx.createBuffer(1, samples.length, TARGET_OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const src = outputCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(outputCtx.destination);

    const startAt = Math.max(outputCtx.currentTime, nextStartTime);
    nextStartTime = startAt + buffer.duration;
    activeSources.add(src);
    setState('speaking');

    src.onended = () => {
      activeSources.delete(src);
      if (active && activeSources.size === 0) {
        options.onOutputAudioLevel?.(0);
        setState('listening');
      }
    };
    src.start(startAt);
  };

  const startMicCapture = async (socket: WebSocket): Promise<boolean> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      options.onError?.('المتصفح لا يدعم التقاط الميكروفون. يمكنك الكتابة مباشرة.', 'mic_unsupported');
      return false;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        options.onError?.(
          'تم رفض إذن الميكروفون. يمكنك تفعيله من إعدادات المتصفح أو متابعة المحادثة بالكتابة.',
          'mic_denied'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        options.onError?.(
          'لم يتم العثور على ميكروفون متصل بجهازك. يمكنك الكتابة مباشرة.',
          'mic_not_found'
        );
      } else if (errName === 'NotReadableError') {
        options.onError?.(
          'الميكروفون مستخدم حالياً من تطبيق آخر. أغلقه ثم حاول مجدداً أو استخدم الكتابة.',
          'mic_busy'
        );
      } else {
        options.onError?.(
          'تعذر الوصول إلى الميكروفون حالياً. يمكنك متابعة المحادثة بالكتابة بسهولة.',
          'mic_denied'
        );
      }
      return false;
    }

    try {
      inputCtx = new AudioContext({ sampleRate: TARGET_INPUT_SAMPLE_RATE });
    } catch {
      inputCtx = new AudioContext();
    }

    if (inputCtx.state === 'suspended') {
      await inputCtx.resume().catch(() => {});
    }

    sourceNode = inputCtx.createMediaStreamSource(mediaStream);
    processorNode = inputCtx.createScriptProcessor(4096, 1, 1);
    silentGainNode = inputCtx.createGain();
    silentGainNode.gain.value = 0;

    sourceNode.connect(processorNode);
    processorNode.connect(silentGainNode);
    silentGainNode.connect(inputCtx.destination);

    const captureRate = inputCtx.sampleRate || TARGET_INPUT_SAMPLE_RATE;

    processorNode.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!active || socket.readyState !== WebSocket.OPEN) return;
      const channelData = event.inputBuffer.getChannelData(0);
      const { base64, rms01 } = downsampleFloat32ToInt16Base64(
        channelData,
        captureRate,
        TARGET_INPUT_SAMPLE_RATE
      );
      options.onAudioLevel?.(rms01);
      try {
        socket.send(JSON.stringify({ type: 'audio', data: base64 }));
      } catch {
        // ignore transient close race
      }
    };

    return true;
  };

  return {
    start: async (startOpts?: { enableMic?: boolean }): Promise<boolean> => {
      if (typeof window === 'undefined') return false;
      if (active) return true;
      stoppedManually = false;
      setState('connecting');

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setState('error');
        options.onError?.(
          'لا يوجد اتصال بالإنترنت حالياً. تم التحويل تلقائياً إلى الوضع النصي المحلي.',
          'offline'
        );
        return false;
      }

      const idToken = await options.getIdToken();
      if (!idToken) {
        setState('error');
        options.onError?.('مطلوب تسجيل الدخول أولاً لبدء المساعد الصوتي المباشر.', 'unauthorized');
        return false;
      }

      const url = options.wsUrl || buildDefaultWsUrl();
      if (!url) {
        setState('error');
        options.onError?.('تعذر تحديد عنوان الخادم للمساعد الصوتي المباشر.', 'invalid_url');
        return false;
      }

      try {
        outputCtx = new AudioContext({ sampleRate: TARGET_OUTPUT_SAMPLE_RATE });
        if (outputCtx.state === 'suspended') {
          await outputCtx.resume().catch(() => {});
        }
      } catch {
        outputCtx = new AudioContext();
      }

      const wantMic = startOpts?.enableMic !== false;

      return new Promise<boolean>((resolve) => {
        let settled = false;
        const finishStart = (ok: boolean): void => {
          if (settled) return;
          settled = true;
          resolve(ok);
        };

        let socket: WebSocket;
        try {
          socket = new WebSocket(url);
        } catch {
          cleanup();
          setState('error');
          options.onError?.('تعذر فتح اتصال المساعد الصوتي المباشر.', 'ws_open_failed');
          finishStart(false);
          return;
        }

        ws = socket;

        socket.onopen = () => {
          active = true;
          try {
            const contextHints = options.getContextHints?.();
            socket.send(
              JSON.stringify({
                type: 'auth',
                idToken,
                ...(contextHints ? { contextHints } : {}),
              })
            );
          } catch {
            cleanup();
            setState('error');
            finishStart(false);
          }
        };

        socket.onmessage = (event: MessageEvent) => {
          if (typeof event.data !== 'string') return;
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(event.data) as Record<string, unknown>;
          } catch {
            return;
          }

          const type = String(msg.type || '');

          if (type === 'ready') {
            const info: AssistantLiveReadyEvent = {
              role:
                msg.role === 'admin' || msg.role === 'driver' ? msg.role : 'passenger',
              actorRole:
                msg.actorRole === 'super_admin' ||
                msg.actorRole === 'moderator' ||
                msg.actorRole === 'driver'
                  ? msg.actorRole
                  : 'passenger',
              voiceName: String(msg.voiceName || 'Charon'),
              idleTimeoutSeconds: Number(msg.idleTimeoutSeconds || 75),
              sampleRateIn: Number(msg.sampleRateIn || TARGET_INPUT_SAMPLE_RATE),
              sampleRateOut: Number(msg.sampleRateOut || TARGET_OUTPUT_SAMPLE_RATE),
            };
            options.onReady?.(info);
            setState('listening');
            if (wantMic) {
              void startMicCapture(socket);
            }
            finishStart(true);
            return;
          }

          if (type === 'tool_call' && Array.isArray(msg.calls)) {
            const calls: AssistantToolCall[] = [];
            for (const c of msg.calls) {
              if (!c || typeof c !== 'object') continue;
              const rec = c as Record<string, unknown>;
              if (typeof rec.id === 'string' && typeof rec.name === 'string') {
                calls.push({
                  id: rec.id,
                  name: rec.name,
                  args:
                    rec.args && typeof rec.args === 'object'
                      ? (rec.args as Record<string, unknown>)
                      : {},
                });
              }
            }
            if (calls.length > 0) {
              options.onToolCall?.(calls);
            }
            return;
          }

          if (type === 'audio' && typeof msg.data === 'string') {
            scheduleOutputPcm(msg.data);
            return;
          }

          if (type === 'input_transcript' && typeof msg.text === 'string') {
            options.onInputTranscript?.(msg.text);
            return;
          }

          if (type === 'output_transcript' && typeof msg.text === 'string') {
            options.onOutputTranscript?.(msg.text);
            return;
          }

          if (type === 'interrupted') {
            clearPlaybackQueue();
            setState('listening');
            options.onInterrupted?.();
            return;
          }

          if (type === 'turn_complete') {
            if (activeSources.size === 0 && active) {
              setState('listening');
            }
            options.onTurnComplete?.();
            return;
          }

          if (type === 'error') {
            const message = String(msg.message || 'حدث خطأ في المساعد الصوتي المباشر.');
            const code = typeof msg.code === 'string' ? msg.code : undefined;
            options.onError?.(message, code);
            if (!settled) {
              setState('error');
              finishStart(false);
            }
            return;
          }

          if (type === 'session_closed') {
            const reason = String(msg.reason || 'closed');
            const message = typeof msg.message === 'string' ? msg.message : undefined;
            cleanup();
            setState('closed');
            options.onClosed?.(reason, message);
            finishStart(false);
          }
        };

        socket.onerror = () => {
          if (stoppedManually) return;
          options.onError?.('تعذر الاتصال بالمساعد الصوتي المباشر حالياً.', 'socket_error');
          cleanup();
          setState('error');
          finishStart(false);
        };

        socket.onclose = () => {
          if (stoppedManually) return;
          const wasActive = active;
          cleanup();
          setState('closed');
          if (wasActive) {
            options.onClosed?.('disconnected', 'تم إغلاق الاتصال.');
          }
          finishStart(false);
        };
      });
    },

    sendText: (text: string): boolean => {
      const clean = text.trim();
      if (!active || !ws || ws.readyState !== WebSocket.OPEN || !clean) {
        return false;
      }
      try {
        ws.send(JSON.stringify({ type: 'text', text: clean.slice(0, 2000) }));
        return true;
      } catch {
        return false;
      }
    },

    sendToolResponse: (responses: AssistantToolResponseItem[]): boolean => {
      if (!active || !ws || ws.readyState !== WebSocket.OPEN || responses.length === 0) {
        return false;
      }
      try {
        ws.send(JSON.stringify({ type: 'tool_response', responses }));
        return true;
      } catch {
        return false;
      }
    },

    interrupt: (): void => {
      clearPlaybackQueue();
      if (active && ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'interrupt' }));
        } catch {
          // ignore
        }
      }
      if (active) setState('listening');
    },

    stop: (): void => {
      stoppedManually = true;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'stop' }));
        } catch {
          // ignore
        }
      }
      cleanup();
      setState('idle');
    },

    isActive: () => active,
  };
}
