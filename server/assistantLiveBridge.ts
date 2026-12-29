import type { Express, Request, Response } from 'express';
import type http from 'http';
import type { IncomingMessage } from 'http';
import type { Socket } from 'net';
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { WebSocket, WebSocketServer } from 'ws';

export const LIVE_WS_PATH = '/api/assistant/live';
export const LIVE_STATUS_PATH = '/api/assistant/live/status';
export const LIVE_MODEL_NAME = 'gemini-4-live';
export const LIVE_INPUT_SAMPLE_RATE = 16000;
export const LIVE_OUTPUT_SAMPLE_RATE = 24000;
export const LIVE_IDLE_TIMEOUT_MS = 75_000; // 75s silence auto-close (within 60–90s budget policy)
const LIVE_AUTH_TIMEOUT_MS = 8_000;
const LIVE_HEARTBEAT_INTERVAL_MS = 25_000;
const LIVE_MAX_SESSION_DURATION_MS = 15 * 60_000;
const LIVE_MAX_PAYLOAD_BYTES = 256 * 1024;
const LIVE_MAX_AUDIO_BASE64_CHARS = 128_000;
const LIVE_MAX_TEXT_CHARS = 2_000;
const LIVE_MAX_SESSIONS_PER_UID = 2;
const LIVE_MAX_GLOBAL_SESSIONS = 30;
const PCM_VOICE_RMS_THRESHOLD = 350; // Ignore dead silence / low static when resetting idle timer

const SAFE_VOICE_NAME_RE = /^[A-Za-z0-9_-]{2,40}$/;
const BASE64_CHUNK_RE = /^[A-Za-z0-9+/=]+$/;

/**
 * Resolve default calm, natural Arabic-capable Gemini Live preset voice.
 * Overridable via GEMINI_LIVE_VOICE env var without changing code.
 */
function resolveDefaultVoiceName(): string {
  const configured = (process.env.GEMINI_LIVE_VOICE || '').trim();
  if (configured && SAFE_VOICE_NAME_RE.test(configured)) {
    return configured;
  }
  // Charon: calm, clear, steady male conversational voice (multilingual including Arabic).
  return 'Charon';
}

const DEFAULT_VOICE_NAME = resolveDefaultVoiceName();

/**
 * Dedicated module-scope Gemini Live client.
 * Live API (BidiGenerateContent) requires v1beta explicitly.
 * GEMINI_API_KEY stays strictly server-side and is never exposed to clients.
 */
const liveAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

export type VerifiedAssistantRole = 'passenger' | 'driver' | 'moderator' | 'super_admin';

interface StaffPermissionsResult {
  isSuperAdmin: boolean;
  isActiveModerator: boolean;
  permissions: Set<string>;
}

export interface AssistantLiveBridgeDeps {
  app: Express;
  httpServer: http.Server;
  verifyIdToken: (idToken: string) => Promise<DecodedIdToken>;
  getCallerStaffPermissions: (
    decoded: DecodedIdToken,
    idToken: string
  ) => Promise<StaffPermissionsResult>;
  getUserDocAsUser: (
    docPath: string,
    idToken: string
  ) => Promise<Record<string, unknown> | null>;
  allowedOrigins?: ReadonlySet<string>;
}

interface VerifiedSessionActor {
  uid: string;
  role: VerifiedAssistantRole;
  displayName: string;
  permissions: string[];
}

interface ActiveLiveSessionEntry {
  uid: string;
  close: (reason: string, messageAr: string, wsCode?: number) => void;
}

interface ClientContextHints {
  activeSection?: string;
  userAreaName?: string;
  hasLocation?: boolean;
}

type ClientInboundMessage =
  | { type: 'auth'; idToken?: unknown; contextHints?: unknown }
  | { type: 'audio'; data?: unknown }
  | { type: 'text'; text?: unknown }
  | {
      type: 'tool_response';
      responses?: unknown;
    }
  | { type: 'end_turn' }
  | { type: 'interrupt' }
  | { type: 'stop' }
  | { type: 'ping' };

interface GeminiLiveSessionLike {
  sendRealtimeInput: (params: {
    audio?: { data: string; mimeType: string };
    text?: string;
  }) => void;
  sendToolResponse: (params: {
    functionResponses: Array<{
      id?: string;
      name: string;
      response: Record<string, unknown>;
    }>;
  }) => void;
  close: () => void;
}

function sendJsonSafe(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore send errors on closing sockets
  }
}

function isOriginAllowed(
  req: IncomingMessage,
  allowedOrigins?: ReadonlySet<string>
): boolean {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  // Allow non-browser clients without Origin (they still must pass Firebase ID token auth).
  if (!originHeader) return true;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'https:' && parsedOrigin.protocol !== 'http:') {
    return false;
  }

  if (allowedOrigins && allowedOrigins.has(parsedOrigin.origin)) {
    return true;
  }

  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
  const expectedHost = (forwardedHost || hostHeader).toLowerCase();
  if (expectedHost && parsedOrigin.host.toLowerCase() === expectedHost) {
    return true;
  }

  // Allow localhost loopback in development.
  const hostname = parsedOrigin.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return true;
  }

  return false;
}

function extractBearerHeaderToken(req: IncomingMessage): string {
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
}

/**
 * Estimates Int16 little-endian PCM RMS amplitude directly in memory
 * to distinguish actual speech from pure background silence without storing audio.
 */
function hasMeaningfulPcmEnergy(base64Chunk: string): boolean {
  let buf: Buffer;
  try {
    buf = Buffer.from(base64Chunk, 'base64');
  } catch {
    return false;
  }
  const sampleCount = Math.floor(buf.length / 2);
  if (sampleCount === 0) return false;

  // Sample evenly (max 256 samples per chunk) for O(1) low CPU overhead
  const step = Math.max(1, Math.floor(sampleCount / 256));
  let sumSq = 0;
  let checked = 0;
  for (let i = 0; i < sampleCount; i += step) {
    const sample = buf.readInt16LE(i * 2);
    sumSq += sample * sample;
    checked += 1;
  }
  if (checked === 0) return false;
  const rms = Math.sqrt(sumSq / checked);
  return rms >= PCM_VOICE_RMS_THRESHOLD;
}

function sanitizeDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t<>`{}]/g, ' ').trim().slice(0, 60);
}

function roleLabelArabic(role: VerifiedAssistantRole): string {
  switch (role) {
    case 'super_admin':
      return 'مدير النظام';
    case 'moderator':
      return 'مشرف';
    case 'driver':
      return 'سائق';
    default:
      return 'راكب';
  }
}

function sanitizeShortHint(raw: unknown, maxLen = 40): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t<>`{}]/g, ' ').trim().slice(0, maxLen);
}

function sanitizeContextHints(raw: unknown): ClientContextHints {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  return {
    activeSection: sanitizeShortHint(obj.activeSection, 40) || undefined,
    userAreaName: sanitizeShortHint(obj.userAreaName, 60) || undefined,
    hasLocation: typeof obj.hasLocation === 'boolean' ? obj.hasLocation : undefined,
  };
}

/**
 * Builds role-scoped read-only tool declarations.
 * Execution happens on the client via Firebase Client SDK so firestore.rules
 * and authenticated RBAC are doubly enforced on every read.
 */
function buildReadOnlyFunctionDeclarations(actor: VerifiedSessionActor): FunctionDeclaration[] {
  const decls: FunctionDeclaration[] = [
    {
      name: 'get_available_drivers',
      description:
        'جلب السائقين المعتمدين المتاحين حالياً مع مواقعهم التقريبية وقربهم من المستخدم. تخفي هذه الأداة تلقائياً أي بيانات شخصية عن غير المخولين.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          originArea: {
            type: Type.STRING,
            description: 'اسم منطقة الانطلاق أو البحث مثل: كريتر، المنصورة، المعلا، التواهي، خور مكسر، الشيخ عثمان، دار سعد، البريقة.',
          },
          destinationArea: {
            type: Type.STRING,
            description: 'اسم منطقة الوجهة إن وجدت.',
          },
          vehicleType: {
            type: Type.STRING,
            description: 'نوع المركبة المطلوب إن حدده المستخدم: taxi أو bus_micro أو bus_coaster أو van.',
          },
          onlyAvailable: {
            type: Type.BOOLEAN,
            description: 'true لجلب المتاحين فقط (افتراضي)، false لجلب المتاحين والمشغولين.',
          },
        },
      },
    },
    {
      name: 'get_areas_and_routes',
      description:
        'جلب المناطق والمعالم وخطوط السير الرسمية والرحلات المشتركة الحية مع عدد المقاعد المتاحة والمحجوزة.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          originArea: { type: Type.STRING, description: 'منطقة الانطلاق لتصفية الخطوط أو المعالم.' },
          destinationArea: { type: Type.STRING, description: 'منطقة الوجهة لتصفية الخطوط.' },
        },
      },
    },
    {
      name: 'get_fare_estimate',
      description:
        'حساب السعر الرسمي المعتمد أو التقديري بين منطقتين في عدن من جدول التسعيرة الفعلي داخل التطبيق.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          originArea: { type: Type.STRING, description: 'منطقة الانطلاق.' },
          destinationArea: { type: Type.STRING, description: 'منطقة الوجهة.' },
          vehicleType: {
            type: Type.STRING,
            description: 'نوع المركبة إن حدده المستخدم: taxi أو bus_micro أو bus_coaster أو van.',
          },
          passengersCount: {
            type: Type.NUMBER,
            description: 'عدد الركاب (افتراضي 1).',
          },
        },
      },
    },
    {
      name: 'get_my_trips_and_requests',
      description:
        'جلب الرحلات الحالية والسابقة وحالة طلبات الرحلات المسموح بها للمستخدم الحالي فقط وفق دوره.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    },
    {
      name: 'get_my_schedules',
      description:
        'جلب الرحلات المجدولة والمواعيد المرتبطة بحساب المستخدم الحالي (أو الطلبات المفتوحة للسائق).',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    },
    {
      name: 'get_my_notifications_and_chats',
      description:
        'جلب ملخص إشعارات المستخدم الحالي غير المقروءة والمحادثات الخاصة به فقط.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    },
    {
      name: 'get_my_complaints',
      description:
        'جلب حالة الشكاوى الخاصة بالمستخدم الحالي فقط (أو سجل الشكاوى للإدارة المخوّلة).',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    },
  ];

  if (actor.role === 'driver') {
    decls.push({
      name: 'get_my_driver_status',
      description:
        'جلب حالة حساب السائق الحالي واعتماده وتوفره وسعره الافتراضي وساعات عمله.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    });
  }

  const canAdminSummary =
    actor.role === 'super_admin' ||
    (actor.role === 'moderator' &&
      actor.permissions.some((p) =>
        ['manage_drivers', 'approve_drivers', 'view_analytics', 'manage_users'].includes(p)
      ));

  if (canAdminSummary) {
    decls.push({
      name: 'get_platform_summary',
      description:
        'جلب ملخص تشغيلي حي للمنصة (السائقون، الطلبات المعلقة، الرحلات النشطة والمكتملة، المجدولة). متاح للإدارة المخوّلة فقط.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    });
  }

  // --- Phase 4: Proposal-only confirmation-gated tools (NEVER auto-execute) ---
  // Forbidden forever: deleting accounts, approving/rejecting drivers, rules, super_admin, global pricing.
  if (actor.role === 'passenger') {
    decls.push(
      {
        name: 'propose_create_trip_request',
        description:
          'تجهيز بطاقة تأكيد لطلب رحلة جديد للراكب (لا تُرسل الطلب فعلياً؛ تنتظر ضغط المستخدم على «تأكيد التنفيذ»).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            originArea: { type: Type.STRING, description: 'منطقة الانطلاق.' },
            destinationArea: { type: Type.STRING, description: 'منطقة الوجهة.' },
            vehicleType: { type: Type.STRING, description: 'نوع المركبة: taxi أو bus_micro أو bus_coaster أو van.' },
            passengersCount: { type: Type.NUMBER, description: 'عدد الركاب.' },
            note: { type: Type.STRING, description: 'ملاحظة اختيارية للراكب.' },
          },
          required: ['originArea', 'destinationArea'],
        },
      },
      {
        name: 'propose_cancel_trip_request',
        description: 'تجهيز بطاقة تأكيد لإلغاء طلب رحلة معلّق خاص بالراكب.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            requestId: { type: Type.STRING, description: 'معرّف الطلب اختيارياً.' },
            reason: { type: Type.STRING, description: 'سبب الإلغاء.' },
          },
        },
      },
      {
        name: 'propose_book_shared_seat',
        description: 'تجهيز بطاقة تأكيد لحجز مقعد في خط مشترك.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            routeId: { type: Type.STRING, description: 'معرّف الخط المشترك اختيارياً.' },
            originArea: { type: Type.STRING, description: 'منطقة الانطلاق.' },
            destinationArea: { type: Type.STRING, description: 'منطقة الوجهة.' },
            seatNumber: { type: Type.NUMBER, description: 'رقم المقعد إن حدده المستخدم.' },
            pickupNote: { type: Type.STRING, description: 'نقطة الصعود اختيارياً.' },
          },
        },
      },
      {
        name: 'propose_cancel_shared_booking',
        description: 'تجهيز بطاقة تأكيد لإلغاء حجز مقعد في خط مشترك.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            routeId: { type: Type.STRING, description: 'معرّف الخط اختيارياً.' },
            reason: { type: Type.STRING, description: 'سبب الإلغاء.' },
          },
        },
      },
      {
        name: 'propose_create_complaint',
        description: 'تجهيز بطاقة تأكيد لتقديم شكوى أو بلاغ رسمي.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            subject: { type: Type.STRING, description: 'عنوان مختصر للشكوى.' },
            description: { type: Type.STRING, description: 'تفاصيل الشكوى.' },
            category: {
              type: Type.STRING,
              description: 'تصنيف اختياري: driver_behavior أو fare_overcharge أو safety أو route_deviation أو app_issue.',
            },
            priority: { type: Type.STRING, description: 'low أو medium أو high.' },
          },
          required: ['subject', 'description'],
        },
      }
    );
  }

  if (actor.role === 'driver') {
    decls.push(
      {
        name: 'propose_driver_availability',
        description: 'تجهيز بطاقة تأكيد لتغيير حالة توفر السائق (available أو busy أو offline).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            availabilityStatus: {
              type: Type.STRING,
              description: 'الحالة المطلوبة: available أو busy أو offline.',
            },
          },
          required: ['availabilityStatus'],
        },
      },
      {
        name: 'propose_driver_default_price',
        description: 'تجهيز بطاقة تأكيد لتحديث السعر الافتراضي للسائق بالريال اليمني.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            priceYer: { type: Type.NUMBER, description: 'السعر الجديد بالريال اليمني.' },
          },
          required: ['priceYer'],
        },
      },
      {
        name: 'propose_driver_accept_request',
        description: 'تجهيز بطاقة تأكيد لقبول طلب رحلة معلّق مسند للسائق.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            requestId: { type: Type.STRING, description: 'معرّف الطلب اختيارياً.' },
            proposedFareYer: { type: Type.NUMBER, description: 'السعر المقترح بالريال اليمني.' },
            note: { type: Type.STRING, description: 'ملاحظة اختيارية.' },
          },
        },
      },
      {
        name: 'propose_driver_reject_request',
        description: 'تجهيز بطاقة تأكيد لرفض طلب رحلة معلّق مسند للسائق.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            requestId: { type: Type.STRING, description: 'معرّف الطلب اختيارياً.' },
            reason: { type: Type.STRING, description: 'سبب الرفض.' },
          },
        },
      }
    );
  }

  // General authenticated proposal tool
  decls.push({
    name: 'propose_mark_notifications_read',
    description: 'تجهيز بطاقة تأكيد لتعليم إشعارات المستخدم غير المقروءة كمقروءة.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        all: { type: Type.BOOLEAN, description: 'true لتعليم الكل كمقروء.' },
        notificationId: { type: Type.STRING, description: 'معرّف إشعار محدد اختيارياً.' },
      },
    },
  });

  return decls;
}

/**
 * Builds the Arabic Phase-3 system instruction scoped strictly to the server-verified actor.
 * Supports Yemeni/Adeni dialect + MSA and enforces tool-backed answers with zero mutations.
 */
function buildSystemInstruction(
  actor: VerifiedSessionActor,
  hints: ClientContextHints
): string {
  const roleAr = roleLabelArabic(actor.role);
  const greetingName = actor.displayName ? `اسم المستخدم الحالي: ${actor.displayName}.` : '';
  const permLine =
    actor.role === 'moderator'
      ? actor.permissions.length > 0
        ? `صلاحيات المشرف المفعّلة للجلسة: ${actor.permissions.join(', ')}.`
        : 'لا توجد صلاحيات إشرافية إضافية مفعّلة حالياً.'
      : actor.role === 'super_admin'
      ? 'الحساب يملك صلاحية مدير النظام.'
      : 'لا تذكر أو تناقش أي بيانات إدارية أو بيانات خاصة لمستخدمين أو سائقين آخرين.';

  const contextLines: string[] = [];
  if (hints.activeSection) contextLines.push(`القسم المفتوح حالياً في التطبيق: ${hints.activeSection}.`);
  if (hints.userAreaName) contextLines.push(`المنطقة المعروفة للمستخدم: ${hints.userAreaName}.`);
  if (typeof hints.hasLocation === 'boolean') {
    contextLines.push(
      hints.hasLocation
        ? 'يتوفر موقع محفوظ/GPS للمستخدم ويمكن للأدوات استخدامه لحساب القرب.'
        : 'لا يوجد موقع GPS محفوظ حالياً للمستخدم.'
    );
  }

  return [
    'أنت «مساعد على وين الذكي»، المساعد الصوتي الرسمي لمنصة «على وين» للنقل والمواصلات في مدينة عدن.',
    'تحدث باللغة العربية الواضحة والودودة والهادئة بصوت طبيعي وموجز (1 إلى 3 جمل واضحة غالباً لأن البطاقات التفاعلية تعرض التفاصيل للمستخدم).',
    'تفهم اللهجة اليمنية والعدنية والفصحى بطلاقة تامة (مثل: اشتي/أشتي/ابغى/داير = أريد، بكم/كم حق = كم السعر، فين/وين = أين، دباب/باص/ميكرو = ميكروباص، كوستر = باص كبير، صالون/تاكسي/خصوصي = سيارة).',
    `دور المستخدم الموثّق من الخادم في هذه الجلسة: ${roleAr}. ${greetingName}`,
    permLine,
    ...contextLines,
    'قواعد عمل صارمة:',
    '1) لا تطلب من المستخدم معلومات متوفرة مسبقاً في السياق أعلاه (مثل اسمه أو دوره أو منطقته المحفوظة).',
    '2) عند أي سؤال عن سائقين متاحين، أو مواقع، أو خطوط سير، أو مقاعد متاحة، أو أسعار رسمية، أو حالة طلب، أو رحلات، أو رحلات مجدولة، أو إشعارات، أو محادثات، أو شكاوى، أو إحصائيات إدارة: استدعِ الأداة المناسبة فوراً ولا تخمّن أو تخترع أي رقم أو حالة أبداً.',
    '3) لا تكشف أبداً أرقام هواتف أو بيانات شخصية أو إدارية لغير المخولين.',
    '4) أي إجراء تعديلي (طلب رحلة، إلغاء، حجز مقعد، شكوى، تغيير توفر أو سعر سائق، قبول/رفض طلب، تعليم إشعارات) يتم عبر أدوات propose_* التي تعرض **بطاقة تأكيد صريحة** فقط ولا تنفّذ أي تغيير. لا تقل أبداً إن العملية تمّت أو نُفِّذت قبل أن يضغط المستخدم على زر «تأكيد التنفيذ» في البطاقة وتصل نتيجة نجاح حقيقية من الخادم.',
    '5) ممنوع نهائياً حذف حسابات أو اعتماد/رفض سائقين أو تعديل القواعد أو صلاحيات المدير أو الأسعار العامة للنظام.',
    '6) إذا كان سؤال المستخدم غير واضح أو تنقصه معلومة لازمة (مثل الوجهة)، اسأل سؤالاً واحداً محدداً فقط للتوضيح.',
    '7) احترم مقاطعة المستخدم وتوقف عن الإطالة فوراً عند توجيه سؤال جديد.',
  ].join('\n');
}

function getBlockedAccountMessage(status: unknown): string | null {
  if (typeof status !== 'string') return null;
  const normalized = status.trim().toLowerCase();
  if (normalized === 'suspended' || normalized === 'banned' || normalized === 'blocked') {
    return 'تم إيقاف هذا الحساب مؤقتاً ولا يمكن بدء جلسة المساعد الصوتي.';
  }
  if (normalized === 'deleted' || normalized === 'rejected') {
    return 'هذا الحساب غير نشط حالياً لاستخدام المساعد الصوتي.';
  }
  return null;
}

export function attachAssistantLiveBridge(deps: AssistantLiveBridgeDeps): void {
  const {
    app,
    httpServer,
    verifyIdToken,
    getCallerStaffPermissions,
    getUserDocAsUser,
    allowedOrigins,
  } = deps;

  // Read-only capability endpoint (never exposes API keys or secrets).
  app.get(LIVE_STATUS_PATH, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      available: Boolean(liveAi),
      model: LIVE_MODEL_NAME,
      wsPath: LIVE_WS_PATH,
      sampleRateIn: LIVE_INPUT_SAMPLE_RATE,
      sampleRateOut: LIVE_OUTPUT_SAMPLE_RATE,
      idleTimeoutSeconds: Math.round(LIVE_IDLE_TIMEOUT_MS / 1000),
      voiceName: DEFAULT_VOICE_NAME,
    });
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: LIVE_MAX_PAYLOAD_BYTES,
  });

  const activeByUid = new Map<string, Set<ActiveLiveSessionEntry>>();
  let globalActiveCount = 0;

  const trackSession = (entry: ActiveLiveSessionEntry): void => {
    globalActiveCount += 1;
    let set = activeByUid.get(entry.uid);
    if (!set) {
      set = new Set();
      activeByUid.set(entry.uid, set);
    }
    // Enforce per-UID cap by closing the oldest session gracefully.
    while (set.size >= LIVE_MAX_SESSIONS_PER_UID) {
      const oldest = set.values().next().value as ActiveLiveSessionEntry | undefined;
      if (!oldest) break;
      oldest.close(
        'replaced',
        'تم فتح جلسة صوتية أخرى من نفس الحساب فأُغلقت الجلسة الأقدم تلقائياً.',
        4409
      );
      set.delete(oldest);
    }
    set.add(entry);
  };

  const untrackSession = (entry: ActiveLiveSessionEntry): void => {
    const set = activeByUid.get(entry.uid);
    if (!set) return;
    if (set.delete(entry)) {
      globalActiveCount = Math.max(0, globalActiveCount - 1);
      if (set.size === 0) {
        activeByUid.delete(entry.uid);
      }
    }
  };

  const rejectUpgrade = (socket: Socket, statusCode: number, reason: string): void => {
    try {
      socket.write(
        `HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${reason}`
      );
    } catch {
      // ignore
    }
    socket.destroy();
  };

  // Attach strictly to /api/assistant/live upgrades so other WS paths (e.g. Vite) stay untouched.
  httpServer.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    let pathname = '';
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      pathname = parsed.pathname;
    } catch {
      return;
    }

    if (pathname !== LIVE_WS_PATH) {
      return;
    }

    if (!isOriginAllowed(req, allowedOrigins)) {
      rejectUpgrade(socket, 403, 'Forbidden Origin');
      return;
    }

    if (!liveAi) {
      rejectUpgrade(socket, 503, 'Live assistant unavailable');
      return;
    }

    if (globalActiveCount >= LIVE_MAX_GLOBAL_SESSIONS) {
      rejectUpgrade(socket, 503, 'Live assistant busy');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (clientWs: WebSocket, req: IncomingMessage) => {
    let closed = false;
    let authenticated = false;
    let authenticating = false;
    let isAlive = true;
    let geminiSession: GeminiLiveSessionLike | null = null;
    let trackedEntry: ActiveLiveSessionEntry | null = null;
    const pendingToolCalls = new Map<string, string>(); // callId -> toolName

    let authTimer: NodeJS.Timeout | null = null;
    let idleTimer: NodeJS.Timeout | null = null;
    let maxDurationTimer: NodeJS.Timeout | null = null;
    let heartbeatTimer: NodeJS.Timeout | null = null;

    const clearAllTimers = (): void => {
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (maxDurationTimer) {
        clearTimeout(maxDurationTimer);
        maxDurationTimer = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    const closeAll = (reason: string, messageAr: string, wsCode = 1000): void => {
      if (closed) return;
      closed = true;
      clearAllTimers();

      if (trackedEntry) {
        untrackSession(trackedEntry);
        trackedEntry = null;
      }

      if (geminiSession) {
        try {
          geminiSession.close();
        } catch {
          // ignore
        }
        geminiSession = null;
      }

      sendJsonSafe(clientWs, {
        type: 'session_closed',
        reason,
        message: messageAr,
      });

      try {
        if (
          clientWs.readyState === WebSocket.OPEN ||
          clientWs.readyState === WebSocket.CONNECTING
        ) {
          clientWs.close(wsCode, reason.slice(0, 100));
        }
      } catch {
        // ignore
      }
    };

    const resetIdleTimer = (): void => {
      if (closed || !authenticated) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        closeAll(
          'idle_timeout',
          'تم إغلاق الجلسة الصوتية تلقائياً بسبب الهدوء لتوفير الاستهلاك. اضغط الميكروفون للمتابعة.',
          1000
        );
      }, LIVE_IDLE_TIMEOUT_MS);
    };

    const resolveVerifiedActor = async (
      idToken: string
    ): Promise<{ ok: true; actor: VerifiedSessionActor } | { ok: false; code: number; reason: string; message: string }> => {
      if (!idToken || idToken.length > 8192) {
        return {
          ok: false,
          code: 4401,
          reason: 'unauthorized',
          message: 'مطلوب تسجيل الدخول أولاً لاستخدام المساعد الصوتي.',
        };
      }

      let decoded: DecodedIdToken;
      try {
        decoded = await verifyIdToken(idToken);
      } catch {
        return {
          ok: false,
          code: 4401,
          reason: 'invalid_token',
          message: 'انتهت صلاحية الجلسة أو تعذر التحقق من الهوية. أعد تسجيل الدخول وحاول مجدداً.',
        };
      }

      const [staff, userDoc] = await Promise.all([
        getCallerStaffPermissions(decoded, idToken),
        getUserDocAsUser(`users/${decoded.uid}`, idToken),
      ]);

      const blockedMessage = getBlockedAccountMessage(userDoc?.status);
      if (blockedMessage && !staff.isSuperAdmin) {
        return {
          ok: false,
          code: 4403,
          reason: 'account_inactive',
          message: blockedMessage,
        };
      }

      let role: VerifiedAssistantRole = 'passenger';
      if (staff.isSuperAdmin) {
        role = 'super_admin';
      } else if (staff.isActiveModerator) {
        role = 'moderator';
      } else if (userDoc?.role === 'driver') {
        role = 'driver';
      }

      const displayName = sanitizeDisplayName(
        userDoc?.fullName || userDoc?.name || userDoc?.displayName || decoded.name || ''
      );

      return {
        ok: true,
        actor: {
          uid: decoded.uid,
          role,
          displayName,
          permissions: Array.from(staff.permissions),
        },
      };
    };

    const startGeminiLiveSession = async (
      idToken: string,
      contextHints: ClientContextHints = {}
    ): Promise<void> => {
      if (closed || authenticated || authenticating) return;
      authenticating = true;

      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }

      const authRes = await resolveVerifiedActor(idToken);
      if (closed) return;

      if (!authRes.ok) {
        sendJsonSafe(clientWs, {
          type: 'error',
          code: authRes.reason,
          message: authRes.message,
        });
        closeAll(authRes.reason, authRes.message, authRes.code);
        return;
      }

      if (!liveAi) {
        const msg = 'خدمة المساعد الصوتي المباشر غير مفعّلة على الخادم حالياً.';
        sendJsonSafe(clientWs, { type: 'error', code: 'unavailable', message: msg });
        closeAll('unavailable', msg, 1013);
        return;
      }

      const { actor } = authRes;
      trackedEntry = {
        uid: actor.uid,
        close: closeAll,
      };
      trackSession(trackedEntry);

      try {
        const toolDeclarations = buildReadOnlyFunctionDeclarations(actor);
        const session = await liveAi.live.connect({
          model: LIVE_MODEL_NAME,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: DEFAULT_VOICE_NAME,
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: toolDeclarations }],
            systemInstruction: buildSystemInstruction(actor, contextHints),
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (closed) return;
              const content = message.serverContent;

              // Forward read-only tool calls to the authenticated browser client
              // where Firebase Client SDK executes them under firestore.rules.
              const functionCalls = message.toolCall?.functionCalls ?? [];
              if (functionCalls.length > 0) {
                resetIdleTimer();
                const safeCalls: Array<{
                  id: string;
                  name: string;
                  args: Record<string, unknown>;
                }> = [];
                for (const call of functionCalls) {
                  if (!call?.name) continue;
                  const callId = call.id || `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                  if (pendingToolCalls.size > 32) {
                    const firstKey = pendingToolCalls.keys().next().value;
                    if (firstKey) pendingToolCalls.delete(firstKey);
                  }
                  pendingToolCalls.set(callId, call.name);
                  safeCalls.push({
                    id: callId,
                    name: call.name,
                    args:
                      call.args && typeof call.args === 'object'
                        ? (call.args as Record<string, unknown>)
                        : {},
                  });
                }
                if (safeCalls.length > 0) {
                  sendJsonSafe(clientWs, {
                    type: 'tool_call',
                    calls: safeCalls,
                  });
                }
              }

              if (content?.inputTranscription?.text) {
                resetIdleTimer();
                sendJsonSafe(clientWs, {
                  type: 'input_transcript',
                  text: content.inputTranscription.text,
                });
              }

              if (content?.outputTranscription?.text) {
                resetIdleTimer();
                sendJsonSafe(clientWs, {
                  type: 'output_transcript',
                  text: content.outputTranscription.text,
                });
              }

              const parts = content?.modelTurn?.parts ?? [];
              for (const part of parts) {
                if (part.inlineData?.data) {
                  resetIdleTimer();
                  sendJsonSafe(clientWs, {
                    type: 'audio',
                    data: part.inlineData.data,
                    mimeType: `audio/pcm;rate=${LIVE_OUTPUT_SAMPLE_RATE}`,
                  });
                }
              }

              if (content?.interrupted) {
                resetIdleTimer();
                sendJsonSafe(clientWs, { type: 'interrupted' });
              }

              if (content?.turnComplete) {
                resetIdleTimer();
                sendJsonSafe(clientWs, { type: 'turn_complete' });
              }
            },
            onerror: () => {
              if (closed) return;
              const msg = 'حدث خلل مؤقت في اتصال المساعد الصوتي المباشر. يمكنك إعادة المحاولة أو الكتابة.';
              sendJsonSafe(clientWs, { type: 'error', code: 'upstream_error', message: msg });
              closeAll('upstream_error', msg, 1011);
            },
            onclose: () => {
              if (closed) return;
              closeAll('upstream_closed', 'انتهت جلسة المساعد الصوتي المباشر.', 1000);
            },
          },
        });

        if (closed) {
          try {
            session.close();
          } catch {
            // ignore
          }
          return;
        }

        geminiSession = session as unknown as GeminiLiveSessionLike;
        authenticated = true;
        authenticating = false;

        resetIdleTimer();
        maxDurationTimer = setTimeout(() => {
          closeAll(
            'max_duration',
            'تم إنهاء الجلسة بعد بلوغ الحد الأقصى للمدة. يمكنك بدء جلسة جديدة فوراً.',
            1000
          );
        }, LIVE_MAX_SESSION_DURATION_MS);

        sendJsonSafe(clientWs, {
          type: 'ready',
          role: actor.role === 'super_admin' || actor.role === 'moderator' ? 'admin' : actor.role,
          actorRole: actor.role,
          voiceName: DEFAULT_VOICE_NAME,
          idleTimeoutSeconds: Math.round(LIVE_IDLE_TIMEOUT_MS / 1000),
          sampleRateIn: LIVE_INPUT_SAMPLE_RATE,
          sampleRateOut: LIVE_OUTPUT_SAMPLE_RATE,
        });
      } catch {
        authenticating = false;
        const msg =
          'تعذر بدء جلسة المساعد الصوتي المباشر حالياً. تأكد من الاتصال وحاول مجدداً بعد لحظات.';
        sendJsonSafe(clientWs, { type: 'error', code: 'connect_failed', message: msg });
        closeAll('connect_failed', msg, 1011);
      }
    };

    // Heartbeat to reap silently dropped mobile connections.
    clientWs.on('pong', () => {
      isAlive = true;
    });
    heartbeatTimer = setInterval(() => {
      if (closed) return;
      if (!isAlive) {
        closeAll('heartbeat_timeout', 'انقطع الاتصال بالشبكة.', 1001);
        return;
      }
      isAlive = false;
      try {
        clientWs.ping();
      } catch {
        closeAll('heartbeat_failed', 'انقطع الاتصال بالشبكة.', 1001);
      }
    }, LIVE_HEARTBEAT_INTERVAL_MS);

    // Check optional Bearer header for non-browser callers; otherwise await first { type: 'auth' } message.
    const headerToken = extractBearerHeaderToken(req);
    if (headerToken) {
      void startGeminiLiveSession(headerToken);
    } else {
      authTimer = setTimeout(() => {
        if (!authenticated && !authenticating) {
          closeAll('auth_timeout', 'مطلوب التحقق من الهوية لبدء الجلسة الصوتية.', 4401);
        }
      }, LIVE_AUTH_TIMEOUT_MS);
    }

    clientWs.on('message', (rawData: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (closed || isBinary) return;

      let msg: ClientInboundMessage;
      try {
        const text = Buffer.isBuffer(rawData)
          ? rawData.toString('utf-8')
          : Array.isArray(rawData)
          ? Buffer.concat(rawData).toString('utf-8')
          : Buffer.from(rawData).toString('utf-8');
        msg = JSON.parse(text) as ClientInboundMessage;
      } catch {
        sendJsonSafe(clientWs, {
          type: 'error',
          code: 'bad_payload',
          message: 'صيغة الرسالة غير صالحة.',
        });
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        return;
      }

      if (msg.type === 'ping') {
        sendJsonSafe(clientWs, { type: 'pong' });
        return;
      }

      if (msg.type === 'stop') {
        closeAll('user_stopped', 'تم إيقاف الجلسة الصوتية.', 1000);
        return;
      }

      if (msg.type === 'auth') {
        if (authenticated || authenticating) return;
        const idToken = typeof msg.idToken === 'string' ? msg.idToken.trim() : '';
        const hints = sanitizeContextHints(msg.contextHints);
        void startGeminiLiveSession(idToken, hints);
        return;
      }

      if (!authenticated || !geminiSession) {
        sendJsonSafe(clientWs, {
          type: 'error',
          code: 'unauthenticated',
          message: 'يرجى التحقق من تسجيل الدخول أولاً.',
        });
        return;
      }

      if (msg.type === 'tool_response') {
        if (!Array.isArray(msg.responses) || msg.responses.length === 0) return;
        const validated: Array<{
          id: string;
          name: string;
          response: Record<string, unknown>;
        }> = [];
        for (const item of msg.responses.slice(0, 8)) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const id = typeof rec.id === 'string' ? rec.id.trim() : '';
          const expectedName = id ? pendingToolCalls.get(id) : undefined;
          if (!id || !expectedName) continue;
          pendingToolCalls.delete(id);
          const responseObj =
            rec.response && typeof rec.response === 'object'
              ? (rec.response as Record<string, unknown>)
              : { result: String(rec.response ?? '') };
          const serializedLen = JSON.stringify(responseObj).length;
          if (serializedLen > 64_000) continue;
          validated.push({ id, name: expectedName, response: responseObj });
        }
        if (validated.length > 0) {
          resetIdleTimer();
          try {
            geminiSession.sendToolResponse({ functionResponses: validated });
          } catch {
            // ignore transient close race
          }
        }
        return;
      }

      if (msg.type === 'audio') {
        if (
          typeof msg.data !== 'string' ||
          msg.data.length === 0 ||
          msg.data.length > LIVE_MAX_AUDIO_BASE64_CHARS ||
          !BASE64_CHUNK_RE.test(msg.data)
        ) {
          return;
        }
        if (hasMeaningfulPcmEnergy(msg.data)) {
          resetIdleTimer();
        }
        try {
          geminiSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: `audio/pcm;rate=${LIVE_INPUT_SAMPLE_RATE}`,
            },
          });
        } catch {
          closeAll('send_audio_failed', 'تعذر إرسال الصوت المباشر للخادم.', 1011);
        }
        return;
      }

      if (msg.type === 'text') {
        if (typeof msg.text !== 'string') return;
        const cleanText = msg.text.trim().slice(0, LIVE_MAX_TEXT_CHARS);
        if (!cleanText) return;
        resetIdleTimer();
        try {
          geminiSession.sendRealtimeInput({ text: cleanText });
        } catch {
          closeAll('send_text_failed', 'تعذر إرسال الرسالة النصية في الجلسة المباشرة.', 1011);
        }
        return;
      }

      if (msg.type === 'interrupt') {
        resetIdleTimer();
        // Server informs client to flush playback immediately; live audio/text barge-in
        // also triggers serverContent.interrupted directly from Gemini Live.
        sendJsonSafe(clientWs, { type: 'interrupted' });
        return;
      }

      if (msg.type === 'end_turn') {
        resetIdleTimer();
      }
    });

    clientWs.on('close', () => {
      closeAll('client_closed', 'تم إغلاق الاتصال.', 1000);
    });

    clientWs.on('error', () => {
      closeAll('socket_error', 'انقطع اتصال المساعد الصوتي.', 1011);
    });
  });

  // Cleanly close all active Gemini Live sessions on process shutdown.
  const shutdown = (): void => {
    for (const set of activeByUid.values()) {
      for (const entry of set) {
        entry.close('server_shutdown', 'تم إعادة تشغيل الخادم.', 1001);
      }
    }
    try {
      wss.close();
    } catch {
      // ignore
    }
  };
  httpServer.on('close', shutdown);
}
