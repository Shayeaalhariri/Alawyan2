import type { ScopedAssistantContext } from './types';

export type AssistantAudience = 'guest' | 'passenger' | 'driver' | 'admin';

export interface GuideTopicReply {
  title: string;
  replyText: string;
  bullets: string[];
  groundedSourceNote: string;
  clarifyingQuestion?: string;
}

export interface QuickPromptChip {
  id: string;
  label: string;
  prompt: string;
}

export interface AppModuleSpec {
  id: string;
  name: string;
  pathInApp: string;
  allowedRolesLabel: string;
  requiresOnline: boolean;
  requiresConfirmation: boolean;
  summary: string;
}

/**
 * Operational reference districts in Aden for route guidance ONLY.
 * Mentioning any area name MUST NEVER trigger an automatic or fake booking.
 */
export const OPERATIONAL_ADEN_AREAS: readonly string[] = [
  'البريقة',
  'التواهي',
  'الشيخ عثمان',
  'العريش',
  'المعلا',
  'المنصورة',
  'خور مكسر',
  'دار سعد',
] as const;

export const APP_MODULE_CATALOG: readonly AppModuleSpec[] = [
  {
    id: 'individual_booking',
    name: 'الحجز الفردي والرحلات',
    pathInApp: 'خريطة عدن ← مشاويري',
    allowedRolesLabel: 'راكب (للحجز) / سائق (لاستقبال الطلبات)',
    requiresOnline: true,
    requiresConfirmation: true,
    summary: 'طلب مشوار مباشر بين منطقتين مع عرض السائق المعتمد والسعر قبل «تأكيد التنفيذ».',
  },
  {
    id: 'shared_buses',
    name: 'الباصات والمقاعد المشتركة',
    pathInApp: 'خريطة الباصات',
    allowedRolesLabel: 'زائر (استعراض) / راكب (حجز مقعد) / سائق (متابعة) / إدارة مصرّح بها (ملخص)',
    requiresOnline: true,
    requiresConfirmation: true,
    summary: 'عرض خطوط السير والمقاعد المتاحة والبحث بالكود أو اللوحة وحجز/إلغاء مقعد ببطاقة تأكيد.',
  },
  {
    id: 'maps_availability',
    name: 'الخرائط وتوفر السائقين',
    pathInApp: 'خريطة عدن / خريطة الباصات',
    allowedRolesLabel: 'جميع الأدوار (دون كشف بيانات شخصية خاصة)',
    requiresOnline: true,
    requiresConfirmation: false,
    summary: 'استعراض المديريات والموقع GPS وجاهزية السائقين المعتمدين كأعداد عامة.',
  },
  {
    id: 'driver_pricing',
    name: 'التسعيرة المعتمدة وتسعيرة السائقين',
    pathInApp: 'المساعد / مشاويري (للسائق)',
    allowedRolesLabel: 'راكب (عرض التسعيرة الرسمية) / سائق (عرض وضبط تسعيرته)',
    requiresOnline: true,
    requiresConfirmation: true,
    summary: 'عرض الأسعار المنشورة بين المناطق، وتحديث السعر الافتراضي للسائق بعد التأكيد الصريح.',
  },
  {
    id: 'chats',
    name: 'المحادثات داخل التطبيق',
    pathInApp: 'المحادثات',
    allowedRolesLabel: 'راكب / سائق (أطراف الرحلة فقط)',
    requiresOnline: true,
    requiresConfirmation: false,
    summary: 'تواصل مباشر بالرسائل النصية والصوتية والصور وإيصالات القراءة.',
  },
  {
    id: 'notifications',
    name: 'الإشعارات والتنبيهات',
    pathInApp: 'الإشعارات',
    allowedRolesLabel: 'راكب / سائق / إدارة مصرّح بها',
    requiresOnline: true,
    requiresConfirmation: true,
    summary: 'متابعة تنبيهات المشاوير والجدولة، وتعليمها كمقروءة عبر بطاقة تأكيد.',
  },
  {
    id: 'complaints',
    name: 'الشكاوى والبلاغات',
    pathInApp: 'الشكاوى والبلاغات',
    allowedRolesLabel: 'راكب / سائق / إدارة مصرّح بها (ضمن النطاق المسموح)',
    requiresOnline: true,
    requiresConfirmation: true,
    summary: 'تقديم ومتابعة البلاغات عن المشاوير والتسعيرة؛ تُرسل من المساعد فقط بعد بطاقة التأكيد.',
  },
  {
    id: 'scheduled_trips',
    name: 'المشاوير المجدولة',
    pathInApp: 'المشاوير المجدولة',
    allowedRolesLabel: 'راكب / سائق',
    requiresOnline: true,
    requiresConfirmation: true,
    summary: 'تنظيم رحلات مستقبلية مع تذكير تلقائي وتحويلها إلى مشوار نشط عند موعدها.',
  },
  {
    id: 'offline_first',
    name: 'العمل دون إنترنت (Offline-First / IndexedDB)',
    pathInApp: 'تلقائي داخل التطبيق',
    allowedRolesLabel: 'جميع الأدوار',
    requiresOnline: false,
    requiresConfirmation: false,
    summary: 'تُحفظ البيانات المسموحة المحمّلة مسبقاً محلياً للعرض عند الانقطاع؛ أما التعديلات فتحتاج اتصالاً.',
  },
  {
    id: 'verification',
    name: 'التوثيق وحالات الحساب',
    pathInApp: 'الملف الشخصي',
    allowedRolesLabel: 'جميع المستخدمين المسجّلين',
    requiresOnline: true,
    requiresConfirmation: false,
    summary: 'تحديث بياناتك ومتابعة حالة اعتماد حسابك أو التقديم كسائق (تتم المراجعة يدوياً من الجهة المختصة).',
  },
  {
    id: 'confirmations_history',
    name: 'بطاقات التأكيد ومسح السجل المحلي',
    pathInApp: 'نافذة المساعد (أيقونة سلة المهملات أعلى الشريط)',
    allowedRolesLabel: 'جميع الأدوار',
    requiresOnline: false,
    requiresConfirmation: true,
    summary: 'لا يُنفّذ أي تعديل أو مسح للسجل المحلي تلقائياً؛ كل عملية تعرض تأكيداً صريحاً مع «إلغاء».',
  },
] as const;

export function resolveAssistantAudience(context: ScopedAssistantContext): AssistantAudience {
  if (!context.isAuthenticated) return 'guest';
  if (context.role === 'admin') return 'admin';
  if (context.role === 'driver') return 'driver';
  return 'passenger';
}

export function buildAudienceLabelAr(context: ScopedAssistantContext): string {
  const audience = resolveAssistantAudience(context);
  if (audience === 'guest') return 'زائر';
  if (audience === 'driver') return 'السائق';
  if (audience === 'admin') return 'الإدارة المصرّح بها';
  return 'الراكب';
}

export function getQuickPromptsForContext(context: ScopedAssistantContext): QuickPromptChip[] {
  const audience = resolveAssistantAudience(context);
  if (audience === 'guest') {
    return [
      { id: 'guest_features', label: 'مزايا على وين', prompt: 'مزايا البرنامج' },
      { id: 'guest_bus', label: 'باص إلى التواهي؟', prompt: 'باص إلى التواهي الآن؟' },
      { id: 'guest_offline', label: 'دون إنترنت', prompt: 'كيف يعمل التطبيق دون إنترنت؟' },
      { id: 'guest_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
    ];
  }
  if (audience === 'driver') {
    return [
      { id: 'drv_avail', label: 'حالة التوفر', prompt: 'حالتي الآن' },
      { id: 'drv_seats', label: 'طلبات المقاعد', prompt: 'طلبات المقاعد المشتركة' },
      { id: 'drv_price', label: 'تسعيرتي', prompt: 'كم سعري الافتراضي؟' },
      { id: 'drv_trips', label: 'رحلاتي', prompt: 'ملخص رحلاتي' },
    ];
  }
  if (audience === 'admin') {
    return [
      { id: 'adm_reqs', label: 'ملخص الطلبات', prompt: 'ملخص الطلبات المعلقة' },
      { id: 'adm_stats', label: 'إحصائيات التشغيل', prompt: 'إحصائيات التشغيل' },
      { id: 'adm_areas', label: 'المناطق المتاحة', prompt: 'المناطق المتاحة' },
      { id: 'adm_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
    ];
  }
  return [
    { id: 'pax_fare', label: 'كم السعر؟', prompt: 'كم السعر؟' },
    { id: 'pax_bus', label: 'باص إلى التواهي؟', prompt: 'باص إلى التواهي الآن؟' },
    { id: 'pax_drivers', label: 'السائقون المتاحون', prompt: 'السائقون المتاحون الآن' },
    { id: 'pax_trips', label: 'رحلاتي وطلباتي', prompt: 'طلباتي الحالية' },
  ];
}

function formatModuleLine(mod: AppModuleSpec): string {
  const reqNet = mod.requiresOnline ? 'يتطلب إنترنت' : 'متاح محلياً';
  const reqCfm = mod.requiresConfirmation ? 'تأكيد صريح' : 'عرض/إرشاد';
  return `${mod.name} («${mod.pathInApp}» · ${reqNet} · ${reqCfm}): ${mod.summary}`;
}

export function buildWelcomeTextAr(
  context: ScopedAssistantContext,
  options: { isOnline: boolean; isFallbackMode: boolean }
): { title: string; text: string; bullets: string[]; note: string } {
  const audience = resolveAssistantAudience(context);
  const modeHint = !options.isOnline
    ? ' أنت الآن غير متصل بالإنترنت: أعرض فقط البيانات المحفوظة محلياً في جلستك (ليست قراءة لحظية) ولن أخمّن أو أنفّذ أي حجز.'
    : options.isFallbackMode
    ? ' المسار الأساسي على هذه الاستضافة هو الكتابة والإملاء الصوتي (إن دعمه المتصفح) والأدوات المحلية دون بث صوتي مباشر.'
    : ' الإدخال الكتابي هو الأساسي، مع توفر خيار صوتي إضافي في شريط الأدوات.';

  if (audience === 'guest') {
    return {
      title: 'مساعد «على وين» · زائر',
      text: `أهلاً بك! «على وين» منصة التنقل في عدن (الحجز الفردي، الباصات والمقاعد المشتركة، الخرائط، التسعيرة المعتمدة، المحادثات، الإشعارات، والعمل دون إنترنت).${modeHint}`,
      bullets: [
        'استعرض شرح أي ميزة أو مسار بين مناطق عدن بحرية دون إنشاء أي حجز.',
        'لتنفيذ حجز فردي أو مقعد مشترك أو فتح المحادثات والإشعارات، سجّل دخولك أولاً.',
        'لا يُنفّذ أي تعديل تلقائياً؛ كل عملية تتم عبر بطاقة تأكيد صريحة.',
      ],
      note: 'وضع الزائر: إرشادات عامة فقط بدون الوصول إلى بيانات الحسابات أو الأدوات الخاصة.',
    };
  }

  if (audience === 'driver') {
    return {
      title: 'مساعد «على وين» · السائق',
      text: `أقدر أساعدك في متابعة حالة التوفر، طلبات الركاب والمقاعد المشتركة، ضبط تسعيرتك، رحلاتك، المحادثات، والإشعارات.${modeHint}`,
      bullets: [
        'استخدم الأزرار السريعة بالأسفل أو اكتب طلبك بالعامية أو الفصحى.',
        'البيانات الحية تتطلب اتصالاً بالإنترنت؛ عند الانقطاع أعرض الملخص المحمّل فقط.',
        'أي تعديل (توفر / سعر / قبول أو رفض طلب) يتطلب نقرة «تأكيد التنفيذ».',
      ],
      note: 'نطاق السائق: سجلك الشخصي وطلباتك فقط دون بيانات السائقين الآخرين أو الإدارة.',
    };
  }

  if (audience === 'admin') {
    return {
      title: 'مساعد «على وين» · الإدارة المصرّح بها',
      text: `أقدر أعرض لك الملخصات التشغيلية وملخص التوجيه وقائمة المناطق المسموح بها ضمن صلاحيات جلستك فقط، وأرشدك لأقسام التطبيق.${modeHint}`,
      bullets: [
        'تنفيذ الحجوزات الفردية خاص بحساب الراكب، أما عرض المعلومات والملخصات المسموحة فمتاح هنا.',
        'التعديلات الحساسة تتم من لوحاتها المختصة أو عبر بطاقة تأكيد صريحة.',
        'تُميّز الردود دائماً بين ملخص الجلسة المحمّل والقراءة اللحظية من الخادم.',
      ],
      note: 'نطاق الإدارة المصرّح بها: يعمل ضمن حدود صلاحيات جلستك الحالية فقط.',
    };
  }

  return {
    title: 'مساعد «على وين» · الراكب',
    text: `أقدر أساعدك في التفريق بين توفر الباصات والمقاعد المشتركة «الآن»، والحجز الفردي، والتسعيرة الرسمية، والمشاوير المجدولة، والمحادثات، والشكاوى.${modeHint}`,
    bullets: [
      'اكتب مختصراً مثل «كم السعر؟» أو «باص إلى التواهي الآن؟» وسأساعدك بتأكيد قصدك دون حجز وهمي.',
      'لحجز مباشر جهّز المسار بصيغة: «احجز لي من كريتر إلى المنصورة» (يتطلب اتصالاً وتأكيداً صريحاً).',
      'المناطق المرجعية: البريقة، التواهي، الشيخ عثمان، العريش، المعلا، المنصورة، خور مكسر، دار سعد.',
    ],
    note: 'نطاق الراكب: بياناتك + التسعيرة المنشورة + أعداد التوفر العامة بدون بيانات شخصية خاصة.',
  };
}

export function buildRoleHelpReply(context: ScopedAssistantContext): GuideTopicReply {
  const audience = resolveAssistantAudience(context);

  if (audience === 'guest') {
    return {
      title: 'دليل مزايا «على وين» وطريقة البدء',
      replyText:
        'فيما يلي وحدات برنامج «على وين» ومسار كل ميزة. تصفّح الشرح بحرية، وسجّل دخولك للوصول إلى الحجز والأدوات الخاصة:',
      bullets: [
        formatModuleLine(APP_MODULE_CATALOG[0]),
        formatModuleLine(APP_MODULE_CATALOG[1]),
        formatModuleLine(APP_MODULE_CATALOG[2]),
        formatModuleLine(APP_MODULE_CATALOG[4]),
        formatModuleLine(APP_MODULE_CATALOG[8]),
        formatModuleLine(APP_MODULE_CATALOG[9]),
        formatModuleLine(APP_MODULE_CATALOG[10]),
      ],
      groundedSourceNote: 'وضع الزائر: سجّل دخولك لاستخدام أدوات الحساب والبيانات الحية.',
      clarifyingQuestion: 'هل تريد شرحاً أوسع لـ «المقاعد المشتركة»، أم «العمل دون إنترنت»، أم «بطاقات التأكيد»؟',
    };
  }

  if (audience === 'driver') {
    return {
      title: 'دليل مساعد «على وين» — نطاق السائق',
      replyText:
        'أساعدك هنا ضمن سجلك الشخصي فقط. كل تعديل يحتاج اتصالاً بالإنترنت وبطاقة تأكيد صريحة:',
      bullets: [
        'حالة التوفر («مشاويري» أو: «خليني متاح / مشغول / غير متصل» مع بطاقة تأكيد).',
        formatModuleLine(APP_MODULE_CATALOG[1]),
        formatModuleLine(APP_MODULE_CATALOG[3]),
        formatModuleLine(APP_MODULE_CATALOG[4]),
        formatModuleLine(APP_MODULE_CATALOG[5]),
        formatModuleLine(APP_MODULE_CATALOG[6]),
        formatModuleLine(APP_MODULE_CATALOG[8]),
        formatModuleLine(APP_MODULE_CATALOG[9]),
      ],
      groundedSourceNote: 'النطاق النشط: السائق (سجلك الشخصي فقط دون بيانات السائقين الآخرين أو الإدارة).',
    };
  }

  if (audience === 'admin') {
    return {
      title: 'دليل مساعد «على وين» — نطاق الإدارة المصرّح بها',
      replyText:
        'أعرض لك الملخصات والإرشادات المسموح بها ضمن حدود صلاحيات جلستك الحالية فقط (الحجز الفردي يخص حساب الراكب، لكن عرض المعلومات المسموحة متاح هنا):',
      bullets: [
        'الإحصائيات التشغيلية المتاحة لجلستك (السائقون، الرحلات النشطة والمكتملة، الطلبات المفتوحة).',
        'ملخص التوجيه المعلق المصرّح بمتابعته (التنفيذ التفصيلي عبر لوحة العمليات).',
        formatModuleLine(APP_MODULE_CATALOG[5]),
        formatModuleLine(APP_MODULE_CATALOG[6]),
        formatModuleLine(APP_MODULE_CATALOG[8]),
        formatModuleLine(APP_MODULE_CATALOG[10]),
      ],
      groundedSourceNote: 'النطاق النشط: الإدارة المصرّح بها وفق صلاحيات الجلسة الحالية فقط.',
    };
  }

  return {
    title: 'دليل مساعد «على وين» — نطاق الراكب',
    replyText:
      'أساعدك في كل وحدات الراكب داخل «على وين» وأفرّق بين توفر الباص/المقعد المشترك، الحجز الفردي، والشرح التعليمي:',
    bullets: [
      formatModuleLine(APP_MODULE_CATALOG[0]),
      formatModuleLine(APP_MODULE_CATALOG[1]),
      formatModuleLine(APP_MODULE_CATALOG[2]),
      formatModuleLine(APP_MODULE_CATALOG[3]),
      formatModuleLine(APP_MODULE_CATALOG[4]),
      formatModuleLine(APP_MODULE_CATALOG[5]),
      formatModuleLine(APP_MODULE_CATALOG[6]),
      formatModuleLine(APP_MODULE_CATALOG[7]),
      formatModuleLine(APP_MODULE_CATALOG[8]),
      formatModuleLine(APP_MODULE_CATALOG[9]),
      formatModuleLine(APP_MODULE_CATALOG[10]),
    ],
    groundedSourceNote: 'النطاق النشط: الراكب (بياناتك + التسعيرة المنشورة + أعداد التوفر العامة).',
  };
}

/**
 * Safe Intent Disambiguation (التخمين المنضبط بدون تنفيذ أو حجز وهمي):
 * Presents clear choices when user phrasing is short, colloquial, or missing slots,
 * and always discloses whether shown data is a session summary vs unavailable live read.
 */
export function buildSafeDisambiguationReply(params: {
  context: ScopedAssistantContext;
  originAreaName?: string;
  destinationAreaName?: string;
  hasNowWord?: boolean;
  hasBusWord?: boolean;
  hasFareWord?: boolean;
  hasBookingWord?: boolean;
}): GuideTopicReply {
  const {
    context,
    originAreaName,
    destinationAreaName,
    hasNowWord,
    hasBusWord,
    hasFareWord,
    hasBookingWord,
  } = params;
  const audience = resolveAssistantAudience(context);

  const routeLabel =
    originAreaName && destinationAreaName
      ? `${originAreaName} ← ${destinationAreaName}`
      : destinationAreaName
      ? `إلى ${destinationAreaName}`
      : originAreaName
      ? `من ${originAreaName}`
      : '';

  const liveReadDisclosure = !context.isOnline
    ? 'حالة البيانات: أنت غير متصل بالإنترنت حالياً — القراءة اللحظية غير متوفرة، وما يظهر يقتصر على ملخص الجلسة المحمّل فقط.'
    : 'حالة البيانات: هذا ربط وتوضيح من ملخص الجلسة/المناطق المحمّل وليس حجزاً منفّذاً أو تتبعاً لحظياً للباصات خارج الأداة الحية.';

  if (context.role === 'admin' && context.isAuthenticated) {
    const openCount = context.availabilityFlags.requestsLoaded
      ? context.operationalStats.openRequestsCount ?? context.dispatchSummary.pendingRequests.length
      : null;
    const areaCount = context.areas.length;
    return {
      title: routeLabel ? `توضيح نطاق الطلب: ${routeLabel}` : 'توضيح نوع الطلب (نطاق الإدارة المصرّح بها)',
      replyText:
        `تنفيذ الحجز الفردي أو حجز المقعد مخصّص لحساب الراكب، أما عرض المعلومات المسموحة ضمن جلستك فمتاح. ${liveReadDisclosure}`,
      bullets: [
        areaCount > 0
          ? `ملخص المناطق المحمّل في جلستك: ${areaCount} منطقة مسجلة.`
          : 'قائمة المناطق غير محمّلة حالياً في الجلسة.',
        openCount !== null
          ? `ملخص الطلبات المعلقة المصرّح بعرضها: ${openCount} طلب.`
          : 'ملخص الطلبات المفتوحة غير محمّل حالياً في الجلسة.',
        'هل تقصد: (1) ملخص الطلبات والتوجيه، أم (2) إحصائيات التشغيل، أم (3) استعراض المناطق المتاحة؟',
      ],
      clarifyingQuestion: 'اختر ما تريد عرضه: «ملخص الطلبات» أو «إحصائيات التشغيل» أو «المناطق المتاحة».',
      groundedSourceNote: 'فصل واضح: رفض تنفيذ الحجز لا يمنع عرض المعلومات المسموحة لدورك.',
    };
  }

  if (audience === 'driver') {
    return {
      title: routeLabel ? `توضيح قصدك: ${routeLabel}` : 'توضيح نوع الطلب (نطاق السائق)',
      replyText:
        `حتى لا أفترض إجراءً خاطئاً أو أنشئ طلباً غير مطلوب: ${liveReadDisclosure}`,
      bullets: [
        '(1) متابعة طلبات الركاب والمقاعد المشتركة المسندة لك أو المفتوحة.',
        '(2) عرض أو تعديل تسعيرتك الافتراضية (التعديل يتم عبر بطاقة تأكيد صريحة).',
        '(3) عرض أو تغيير حالة التوفر (متاح / مشغول / غير متصل) عبر بطاقة تأكيد.',
        ...(routeLabel ? ['تنبيه: إنشاء حجوزات الركاب يتم من حساب الراكب فقط.'] : []),
      ],
      clarifyingQuestion: 'هل تقصد «طلبات المقاعد» أم «حالتي الآن» أم «تسعيرتي الحالية»؟',
      groundedSourceNote: 'تخمين منضبط بدون تنفيذ تلقائي أو بيانات خارج سجلك.',
    };
  }

  if (audience === 'guest') {
    const intentHint = hasBusWord
      ? 'يبدو أنك تسأل عن توفر باص أو خط / مقعد مشترك.'
      : hasFareWord
      ? 'يبدو أنك تسأل عن التسعيرة الرسمية.'
      : hasBookingWord
      ? 'يبدو أنك ترغب بحجز مشوار أو معرفة طريقته.'
      : routeLabel
      ? `ذكرت «${routeLabel}» (منطقة مرجعية للمسارات فقط — لا يُنشأ أي حجز).`
      : 'صياغة سؤالك مختصرة وتحتمل أكثر من قصد.';

    return {
      title: routeLabel ? `خيارات مقترحة بخصوص ${routeLabel}` : 'توضيح قصدك قبل الرد',
      replyText: `${intentHint} أنت تتصفح كزائر حالياً. ${liveReadDisclosure}`,
      bullets: [
        '(أ) توفر باص / خط / مقعد مشترك الآن: راجع «خريطة الباصات» بعد تسجيل الدخول لقراءة لحظية حقيقية.',
        '(ب) طلب مشوار أو حجز فردي: سجّل دخولك ثم استخدم «خريطة عدن» أو اكتب «احجز لي من [منطقة] إلى [منطقة]».',
        '(ج) استفسار تعليمي أو تسعيرة: اكتب «كيف أحجز؟» أو «مزايا البرنامج» أو «كيف يعمل التطبيق دون إنترنت؟».',
      ],
      clarifyingQuestion: 'أي خيار تقصد: (أ) مقعد مشترك، (ب) مشوار فردي، أم (ج) شرح/تسعيرة؟',
      groundedSourceNote: 'وضع الزائر: تخمين منضبط بدون تنفيذ أو عرض بيانات خاصة.',
    };
  }

  // Passenger disambiguation
  const areaHint = routeLabel
    ? `ذكرت «${routeLabel}» — لن أنشئ أي حجز لمجرد ذكر اسم المنطقة.`
    : hasFareWord
    ? 'ذكرت استفسار تسعيرة دون تحديد منطقتي الانطلاق والوجهة.'
    : 'رسالتك مختصرة وتحتمل أكثر من طلب.';

  const optionsList: string[] = [];
  if (hasBusWord || hasNowWord) {
    optionsList.push(
      routeLabel
        ? `(أ) توفر باص / خط / مقعد مشترك ${routeLabel} الآن — اكتب «باص ${routeLabel} الآن؟» أو افتح «خريطة الباصات».`
        : '(أ) توفر باص / خط / مقعد مشترك الآن — اكتب مثلاً: «باص من المعلا إلى التواهي الآن؟».'
    );
  } else {
    optionsList.push(
      '(أ) توفر باص / خط / مقعد مشترك الآن (من «خريطة الباصات» أو بطلب «احجز مقعد مشترك»).'
    );
  }
  optionsList.push(
    originAreaName && destinationAreaName
      ? `(ب) طلب مشوار أو حجز فردي (${originAreaName} ← ${destinationAreaName}) — اكتب «احجز لي من ${originAreaName} إلى ${destinationAreaName}» لتجهيز بطاقة تأكيد حقيقية.`
      : destinationAreaName
      ? `(ب) طلب مشوار فردي إلى ${destinationAreaName} — حدد منطقة الانطلاق (مثال: «احجز لي من كريتر إلى ${destinationAreaName}»).`
      : '(ب) طلب مشوار أو حجز فردي — حدد الانطلاق والوجهة (مثال: «احجز لي من كريتر إلى المنصورة»).'
  );
  optionsList.push(
    originAreaName && destinationAreaName
      ? `(ج) استعلام التسعيرة الرسمية — اكتب «كم السعر من ${originAreaName} إلى ${destinationAreaName}؟».`
      : '(ج) استعلام تسعيرة أو شرح — اكتب «كم السعر من [منطقة] إلى [منطقة]؟» أو «كيف أحجز؟».'
  );

  return {
    title: routeLabel ? `ماذا تقصد بخصوص «${routeLabel}»؟` : 'توضيح قصدك (دون حجز وهمي)',
    replyText: `${areaHint} اختر الاحتمال الأقرب لطلبك. ${liveReadDisclosure}`,
    bullets: optionsList,
    clarifyingQuestion: 'هل تقصد: (أ) مقعداً مشتركاً، (ب) مشواراً فردياً، أم (ج) استعلام تسعيرة/شرح؟',
    groundedSourceNote: 'تخمين منضبط: لم يُنشأ أي حجز أو تخمين سعر غير موثق.',
  };
}

export function buildUnknownFallbackReply(
  context: ScopedAssistantContext,
  options: { isOnline: boolean; isFallbackMode: boolean }
): GuideTopicReply {
  const audience = resolveAssistantAudience(context);

  const connectivityNote = !options.isOnline
    ? 'أنت غير متصل بالإنترنت حالياً — القراءة اللحظية غير متوفرة ولا يمكن تخمين أي معلومة خارج ما هو محمّل في جلستك.'
    : options.isFallbackMode
    ? 'على هذه الاستضافة الساكنة يعمل المساعد بالكتابة والإملاء الصوتي (إن دعمه المتصفح) والأدوات المحلية كمسار أساسي دون بث صوتي مباشر.'
    : 'لم أجد بيانات مؤكدة مطابقة لسؤالك بصيغته الحالية ولا أقدّم تخمينات غير موثقة.';

  const bullets =
    audience === 'guest'
      ? [
          'اسأل عن: مزايا «على وين»، الباصات والمقاعد المشتركة، الحجز الفردي، الخرائط، العمل دون إنترنت، التوثيق، أو بطاقات التأكيد.',
          'سجّل دخولك للوصول إلى الحجز الفعلي والمحادثات والإشعارات وبيانات حسابك.',
        ]
      : audience === 'driver'
      ? [
          'جرّب الأزرار السريعة: «حالة التوفر»، «طلبات المقاعد»، «تسعيرتي»، أو «رحلاتي».',
          'لتحديث بياناتك اكتب مثلاً: «خليني متاح» أو «عدّل سعري إلى 2000» (عبر بطاقة تأكيد صريحة).',
        ]
      : audience === 'admin'
      ? [
          'جرّب الأزرار السريعة: «ملخص الطلبات»، «إحصائيات التشغيل»، «المناطق المتاحة»، أو «بطاقات التأكيد».',
          'رفض تنفيذ الحجوزات لا يمنع عرض الملخصات والمعلومات المسموحة لدورك.',
        ]
      : [
          'جرّب الأزرار السريعة: «كم السعر؟»، «باص إلى التواهي؟»، «السائقون المتاحون»، أو «رحلاتي وطلباتي».',
          'لطلب حجز رحلة اكتب مثلاً: «احجز لي من كريتر إلى المنصورة» (لن يُرسل الطلب إلا بعد نقرة «تأكيد التنفيذ»).',
        ];

  return {
    title: !options.isOnline
      ? 'نقص اتصال — قراءة محلية فقط'
      : 'وضع المساعد المحلي — اختر طلبك بوضوح',
    replyText: `${connectivityNote} اكتب طلبك باختصار أو اضغط «مساعدة».`,
    bullets,
    groundedSourceNote: !options.isOnline
      ? 'الوضع غير المتصل: ملخص جلسة محلي فقط دون تخمين أو تنفيذ.'
      : options.isFallbackMode
      ? 'الوضع البديل النشط: الكتابة والإملاء والأدوات المحلية دون وعود ببث صوتي مباشر.'
      : 'لا يتم اختلاق أي إجابة غير مسندة بسياق الحساب النشط.',
  };
}

/**
 * Answers informational/how-to questions about Ala Wayn's features strictly
 * scoped to the caller's actual audience (guest / passenger / driver / admin).
 */
export function matchAppGuideTopic(
  normText: string,
  context: ScopedAssistantContext
): GuideTopicReply | null {
  const audience = resolveAssistantAudience(context);
  const offlineSuffix = context.isOnline
    ? ''
    : ' (تنبيه: أنت غير متصل بالإنترنت حالياً؛ أي إرسال أو قراءة لحظية سيتطلب عودة الاتصال.)';

  // Offline-first / IndexedDB / connectivity
  if (/(اوفلاين|دون انترنت|بدون انترنت|انقطاع الانترنت|indexeddb|تخزين محلي|مزامنه|المزامنه|وضع المحلي|الوضع البديل|انقطع النت|ما في نت|مفيش نت|النت ضعيف)/.test(normText)) {
    return {
      title: 'العمل دون إنترنت (Offline-First / IndexedDB)',
      replyText: `يحفظ التطبيق البيانات المسموحة المحمّلة مسبقاً محلياً عبر IndexedDB وذاكرة الجلسة المعزولة لكل مستخدم لتبقى قابلة للعرض عند انقطاع الاتصال.${offlineSuffix}`,
      bullets: [
        'الصلاحية: متاح لجميع الأدوار · المسار: تلقائي داخل التطبيق.',
        'ما يعمل دون إنترنت: تصفّح البيانات المحمّلة مسبقاً، الإرشادات، والردود المحلية دون تخمين.',
        'ما يتطلب إنترنت: الحجز الفردي، المقاعد المشتركة، تحديث توفر السائق أو تسعيرته، المحادثات، الشكاوى، والقراءة اللحظية.',
      ],
      groundedSourceNote: 'دليل حالة الاتصال والمزامنة في «على وين».',
    };
  }

  // Confirmation cards & clearing session history
  if (/(بطاقه تاكيد|بطاقات التاكيد|تاكيد التنفيذ|مسح السجل|حذف السجل|مسح المحادثه|حذف المحادثه|تفريغ المحادثه|امان المساعد|خصوصيه المساعد|هل تنفذ تلقائي|ينفذ لحاله)/.test(normText)) {
    return {
      title: 'بطاقات التأكيد ومسح السجل المحلي',
      replyText:
        'يعتمد مساعد «على وين» قاعدة أمان صارمة: لا يُنفّذ أي حجز أو إلغاء أو تعديل سعر/توفر أو تعليم إشعارات أو مسح سجل تلقائياً.',
      bullets: [
        'الصلاحية: جميع الأدوار · المسار: نافذة المساعد (وأيقونة سلة المهملات لمسح الجلسة المحلية).',
        'قبل أي عملية تعديلية تظهر بطاقة تأكيد بتفاصيلها الدقيقة مع زري «تأكيد التنفيذ» و«إلغاء».',
        'بعد التأكيد ينتظر المساعد رد الخادم الفعلي؛ ومسح السجل يحذف جلسة المساعد المحلية فقط دون المساس بحسابك أو رحلاتك.',
      ],
      groundedSourceNote: 'بوابة التأكيد الصريحة مفعّلة في جميع الأوضاع (المباشر والبديل).',
    };
  }

  // Verification & account status
  if (/(توثيق|موثق|حاله الحساب|حالة حسابي|اعتماد الحساب|تقديم كسائق|انضمام كسائق|مراجعه الحساب|ملفي الشخصي|الملف الشخصي|تغيير الاسم|تعديل بياناتي)/.test(normText)) {
    if (audience === 'guest') {
      return {
        title: 'التوثيق وحالات الحساب',
        replyText:
          'لإدارة حسابك أو متابعة حالة التوثيق أو التقديم كسائق، سجّل دخولك أولاً ثم افتح «الملف الشخصي».',
        bullets: [
          'الصلاحية: المستخدمون المسجّلون · يتطلب إنترنت لتحديث البيانات.',
          'تتم مراجعة طلبات الحسابات والسائقين يدوياً من الجهة المختصة، ولا يعتمد المساعد أي حساب تلقائياً.',
        ],
        groundedSourceNote: 'يتطلب تسجيل الدخول واتصالاً بالإنترنت.',
      };
    }
    return {
      title: 'التوثيق وحالات الحساب',
      replyText: `يمكنك متابعة بياناتك وحالة توثيق حسابك من قسم «الملف الشخصي».${offlineSuffix}`,
      bullets: [
        'الصلاحية: حسابك الشخصي فقط · يتطلب إنترنت لحفظ أي تحديث.',
        audience === 'driver'
          ? 'حالة اعتماد السائق تظهر داخل حسابك؛ ولا يُعدّل المساعد حالة الاعتماد.'
          : 'مراجعة توثيق الحساب أو طلبات الانضمام تتم يدوياً من الجهة المختصة داخل المنصة.',
      ],
      groundedSourceNote: 'المساعد لا ينفّذ أي اعتماد أو توثيق حساب تلقائياً.',
    };
  }

  // In-app chats (how-to / where to find)
  if (/(كيف اتواصل|وين المحادث|اين المحادث|دردشه مع السائق|دردشه مع الراكب|رسائل صوتيه في الشات|المحادثات الفوريه|شرح المحادثات)/.test(normText)) {
    return {
      title: 'المحادثات داخل التطبيق',
      replyText:
        audience === 'guest'
          ? 'ميزة «المحادثات» مخصّصة للمستخدمين المسجّلين للتواصل المباشر بين الراكب والسائق بعد تسجيل الدخول.'
          : `تجد محادثاتك في قسم «المحادثات» بالقائمة الرئيسية.${offlineSuffix}`,
      bullets: [
        'الصلاحية: أطراف الرحلة فقط (راكب / سائق) · يتطلب إنترنت لتسليم الرسائل الجديدة.',
        'تدعم الرسائل النصية والصوتية والصور وإيصالات القراءة.',
      ],
      groundedSourceNote: audience === 'guest' ? 'يتطلب تسجيل الدخول.' : 'المحادثات معزولة لأطرافها فقط.',
    };
  }

  // Notifications (how-to / where to find)
  if (/(كيف اعرف الاشعار|وين الاشعار|اين الاشعار|مركز الاشعارات|شرح التنبيهات)/.test(normText)) {
    return {
      title: 'الإشعارات والتنبيهات',
      replyText:
        audience === 'guest'
          ? 'سجّل دخولك للوصول إلى قسم «الإشعارات» ومتابعة تنبيهات المشاوير والجدولة.'
          : `تجد تنبيهات حسابك في قسم «الإشعارات».${offlineSuffix}`,
      bullets: [
        'الصلاحية: راكب / سائق / إدارة مصرّح بها · يتطلب إنترنت لتحديث الحالة.',
        'اكتب «علّم الإشعارات كمقروءة» لتجهيز بطاقة تأكيد صريحة قبل التحديث.',
      ],
      groundedSourceNote: audience === 'guest' ? 'يتطلب تسجيل الدخول.' : 'النطاق: إشعارات حسابك فقط.',
    };
  }

  // Complaints (how-to / where to find)
  if (/(كيف اشتكي|وين الشكاوي|اين الشكاوي|تقديم بلاغ|شرح الشكاوي|كيف ارفع شكوي)/.test(normText)) {
    return {
      title: 'الشكاوى والبلاغات',
      replyText:
        audience === 'guest'
          ? 'لتقديم شكوى أو متابعة بلاغ، سجّل دخولك أولاً ثم افتح قسم «الشكاوى والبلاغات».'
          : `يمكنك تقديم ومتابعة البلاغات من قسم «الشكاوى والبلاغات».${offlineSuffix}`,
      bullets: [
        'الصلاحية: راكب / سائق / إدارة مصرّح بها ضمن النطاق المسموح.',
        'الإرسال من المساعد يتطلب اتصالاً بالإنترنت وبطاقة تأكيد صريحة تحتوي العنوان والتفاصيل.',
      ],
      groundedSourceNote: audience === 'guest' ? 'يتطلب تسجيل الدخول.' : 'تتبع البلاغات مرتبط بنطاق حسابك.',
    };
  }

  // Shared routes / seats (how-to ONLY)
  if (/(ما هي المقاعد المشتركه|ايش المقاعد المشتركه|كيف احجز مقعد|شرح خطوط السير|شرح المقاعد|شرح الباصات|وين خريطه الباصات|اين خريطه الباصات)/.test(normText)) {
    return {
      title: 'الباصات والمقاعد المشتركة',
      replyText:
        audience === 'guest'
          ? 'يتيح قسم «خريطة الباصات» استعراض خطوط السير والمقاعد المشتركة وتوفر السائقين المعتمدين؛ سجّل دخولك لحجز مقعد.'
          : `تجد خطوط السير والمقاعد المشتركة والبحث بالكود أو اللوحة داخل قسم «خريطة الباصات».${offlineSuffix}`,
      bullets: [
        'الصلاحية: زائر (استعراض) / راكب (حجز مقعد) / سائق (متابعة) / إدارة مصرّح بها (ملخص).',
        'حجز المقعد أو إلغاؤه يتطلب اتصالاً بالإنترنت وتأكيداً صريحاً عبر بطاقة تأكيد.',
      ],
      groundedSourceNote: 'استفسار تعليمي — لم يُنفّذ أي حجز أو قراءة لحظية.',
    };
  }

  // Scheduled trips (how-to)
  if (/(المشاوير المجدوله|رحلات مجدوله|كيف اجدول|شرح الجدوله|حجز مسبق)/.test(normText)) {
    return {
      title: 'المشاوير المجدولة',
      replyText:
        audience === 'guest'
          ? 'تتيح ميزة «المشاوير المجدولة» حجز رحلات مستقبلية مع تذكير تلقائي بعد تسجيل الدخول.'
          : `تجد مواعيدك المستقبلية في قسم «المشاوير المجدولة».${offlineSuffix}`,
      bullets: [
        'الصلاحية: راكب / سائق · يتطلب إنترنت وتأكيداً صريحاً عند الإنشاء أو التعديل.',
        'تتحول الرحلة المجدولة إلى مشوار نشط عند حلول موعدها.',
      ],
      groundedSourceNote: audience === 'guest' ? 'يتطلب تسجيل الدخول.' : 'دليل المشاوير المجدولة في «على وين».',
    };
  }

  // Maps & live driver availability (how-to)
  if (/(كيف استخدم الخريطه|شرح الخريطه|خريطه عدن|كيف اعرف السائقين|وين الخريطه|اين الخريطه)/.test(normText)) {
    return {
      title: 'خريطة عدن وتوفر السائقين',
      replyText: `من قسم «خريطة عدن» تستعرض المديريات وموقعك عبر GPS وتختار الانطلاق والوجهة، ومن «خريطة الباصات» تتابع السائقين المعتمدين.${offlineSuffix}`,
      bullets: [
        'الصلاحية: جميع الأدوار · يُعرض التوفر للركاب كأعداد وجاهزية عامة دون بيانات شخصية خاصة.',
        'المناطق المرجعية: البريقة، التواهي، الشيخ عثمان، العريش، المعلا، المنصورة، خور مكسر، دار سعد.',
      ],
      groundedSourceNote: 'استفسار تعليمي — تحديث المواقع الحية يتطلب اتصالاً بالإنترنت.',
    };
  }

  // Individual trip booking (how-to)
  if (/(كيف احجز|كيف اطلب|طريقه الحجز|خطوات الحجز|كيف اسوي رحله|كيف احجز رحله|كيف احجز مشوار|شرح الحجز)/.test(normText)) {
    return {
      title: 'الحجز الفردي والرحلات',
      replyText:
        audience === 'guest'
          ? 'لحجز رحلة فردية، سجّل دخولك أولاً ثم استخدم «خريطة عدن» أو اكتب للمساعد منطقتي الانطلاق والوجهة.'
          : audience === 'passenger'
          ? `يمكنك حجز رحلة فردية من «خريطة عدن» و«مشاويري»، أو بكتابة «احجز لي من [المنطقة] إلى [المنطقة]».${offlineSuffix}`
          : 'تنفيذ الحجز الفردي مخصّص لحساب الراكب عبر «خريطة عدن» و«مشاويري»، بينما يمكنك متابعة المعلومات المسموحة لدورك هنا.',
      bullets: [
        'يتطلب اتصالاً بالإنترنت وبطاقة تأكيد صريحة تعرض السائق المعتمد والسعر قبل «تأكيد التنفيذ».',
        'إلغاء الطلب المعلّق يتم أيضاً عبر بطاقة تأكيد صريحة.',
      ],
      groundedSourceNote: audience === 'guest' ? 'يتطلب تسجيل الدخول.' : 'بوابة التأكيد الصريحة مفعّلة.',
    };
  }

  return null;
}
