import type { ConversationFrame, DataFreshnessStatus, ScopedAssistantContext } from './types';

export type { DataFreshnessStatus } from './types';

export type AssistantAudience = 'guest' | 'passenger' | 'driver' | 'admin';

export interface GuideTopicReply {
  topicId?: string;
  title: string;
  replyText: string;
  bullets: string[];
  groundedSourceNote: string;
  freshness?: DataFreshnessStatus;
  clarifyingQuestion?: string;
}

export function formatFreshnessBadgeAr(status: DataFreshnessStatus): {
  label: string;
  disclosure: string;
} {
  switch (status) {
    case 'sessionSummary':
      return {
        label: 'ملخص جلسة محمّل',
        disclosure: 'حالة البيانات: ملخص جلسة محمّل (ليست قراءة لحظية من الشارع أو الخادم).',
      };
    case 'liveUnavailable':
      return {
        label: 'قراءة لحظية غير متاحة',
        disclosure: 'حالة البيانات: القراءة اللحظية غير متاحة حالياً ولا يتم التخمين.',
      };
    case 'localCache':
    default:
      return {
        label: 'بيانات محلية محفوظة',
        disclosure: 'حالة البيانات: بيانات محلية محفوظة داخل الجلسة/التطبيق.',
      };
  }
}

export interface QuickPromptChip {
  id: string;
  label: string;
  prompt: string;
}

export interface KnowledgeEntry {
  id: string;
  title: string;
  roles: AssistantAudience[];
  aliases: string[];
  route: string;
  requirements: string;
  offlineBehavior: string;
  confirmationRequired: boolean;
  defaultFreshness: DataFreshnessStatus;
  shortAnswer: string;
  bullets?: string[];
  followUpPrompts?: QuickPromptChip[];
  clarifyingQuestion?: string;
}

export interface KnowledgeSearchResult {
  entry: KnowledgeEntry;
  score: number;
  matchedAlias: string;
  isAllowedForRole: boolean;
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

/**
 * Structured Knowledge Base covering every module in «على وين».
 * Zero references to restricted internal roles are included here.
 */
export const KNOWLEDGE_BASE_ENTRIES: readonly KnowledgeEntry[] = [
  {
    id: 'individual_booking',
    title: 'الحجز الفردي والرحلات',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'الحجز الفردي',
      'حجز فردي',
      'كيف احجز',
      'كيف اطلب مشوار',
      'كيف احجز رحله',
      'كيف احجز مشوار',
      'طريقه الحجز',
      'خطوات الحجز',
      'شرح الحجز',
      'كيف اسوي رحله',
      'مشوار فردي',
      'طلب مشوار خاص',
      'احجز تاكسي',
      'تاكسي خاص',
    ],
    route: 'خريطة عدن ← مشاويري',
    requirements: 'تسجيل دخول كراكب، اتصال بالإنترنت، تحديد منطقتي الانطلاق والوجهة، وبطاقة تأكيد صريحة.',
    offlineBehavior: 'يتطلب اتصالاً بالإنترنت لتجهيز بطاقة الحجز والتحقق من السائقين؛ يعرض الرحلات المحمّلة فقط دون اتصال.',
    confirmationRequired: true,
    defaultFreshness: 'sessionSummary',
    shortAnswer:
      'يتيح لك قسم «خريطة عدن» طلب مشوار فردي مباشر بين منطقتين، مع عرض السائق المعتمد والسعر قبل نقرة «تأكيد التنفيذ».',
    bullets: [
      'لتجهيز حجز من المساعد (للراكب): اكتب مثلاً «احجز لي من كريتر إلى المنصورة» أثناء الاتصال.',
      'ذكر اسم منطقة فقط مثل «المعلا» لا ينشئ أي حجز تلقائي بل يعرض خيارات توضيح.',
      'إلغاء الطلب المعلّق يتم أيضاً عبر بطاقة تأكيد صريحة أو من قسم «مشاويري».',
    ],
    followUpPrompts: [
      { id: 'fu_fare', label: 'كم السعر؟', prompt: 'كم السعر؟' },
      { id: 'fu_drivers', label: 'السائقون المتاحون', prompt: 'السائقون المتاحون الآن' },
      { id: 'fu_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
      { id: 'fu_buses', label: 'المقاعد المشتركة', prompt: 'كيف أحجز مقعد مشترك؟' },
    ],
    clarifyingQuestion: 'هل تريد تجهيز مشوار فردي أم معرفة التسعيرة أم مقارنة الباصات والمقاعد المشتركة؟',
  },
  {
    id: 'shared_buses',
    title: 'الباصات والمقاعد المشتركة',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'الباصات والمقاعد المشتركه',
      'مقاعد مشتركه',
      'المقاعد المشتركه',
      'مقعد مشترك',
      'باص',
      'فاص',
      'خط',
      'هل يوجد باص',
      'ما هي المقاعد المشتركه',
      'ايش المقاعد المشتركه',
      'كيف احجز مقعد',
      'كيف احجز مقعد مشترك',
      'شرح خطوط السير',
      'خطوط السير',
      'شرح المقاعد',
      'شرح الباصات',
      'وين خريطه الباصات',
      'اين خريطه الباصات',
      'خريطه الباصات',
      'البحث بالكود او اللوحه',
      'كود الباص',
      'رقم اللوحه',
    ],
    route: 'خريطة الباصات',
    requirements: 'استعراض متاح للجميع؛ حجز مقعد مشترك يتطلب حساب راكب، اتصالاً بالإنترنت، وبطاقة تأكيد صريحة.',
    offlineBehavior: 'لا تتوفر قراءة لحظية لحالة الباصات أو المقاعد دون إنترنت؛ يُعرض فقط آخر ملخص محمّل في جلستك.',
    confirmationRequired: true,
    defaultFreshness: 'sessionSummary',
    shortAnswer:
      'من قسم «خريطة الباصات» يمكنك استعراض خطوط السير، البحث بالكود أو اللوحة، ومتابعة توفر المقاعد المشتركة وحجز أو إلغاء مقعد ببطاقة تأكيد.',
    bullets: [
      'نفرّق دائماً بين «باص / مقعد مشترك الآن» وبين «مشوار فردي» وبين «استفسار تعليمي».',
      'وجود اسم منطقة لا يعني تأكيد توفر باص لحظي دون قراءة مباشرة من الخادم.',
      'لحجز مقعد فعلي (للراكب): اكتب «احجز مقعد مشترك من [المنطقة] إلى [المنطقة]».',
    ],
    followUpPrompts: [
      { id: 'fu_bus_tawahi', label: 'باص إلى التواهي؟', prompt: 'هل يوجد باص إلى التواهي الآن؟' },
      { id: 'fu_ind_book', label: 'كيف أحجز فردياً؟', prompt: 'كيف أحجز مشوار فردي؟' },
      { id: 'fu_maps', label: 'خريطة عدن', prompt: 'كيف أستخدم الخريطة؟' },
      { id: 'fu_offline', label: 'العمل دون نت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
    ],
  },
  {
    id: 'maps_availability',
    title: 'الخرائط وتوفر السائقين',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'الخرائط وتوفر السائقين',
      'خريطه عدن',
      'كيف استخدم الخريطه',
      'شرح الخريطه',
      'وين الخريطه',
      'اين الخريطه',
      'كيف اعرف السائقين',
      'تحديد الموقع',
      'gps',
      'المديريات',
      'مناطق التغطيه',
      'البريقه',
      'التواهي',
      'الشيخ عثمان',
      'العريش',
      'المعلا',
      'المنصوره',
      'خور مكسر',
      'دار سعد',
    ],
    route: 'خريطة عدن / خريطة الباصات',
    requirements: 'متاح لجميع الأدوار؛ تحديث مواقع السائقين الحية يتطلب اتصالاً بالإنترنت.',
    offlineBehavior: 'دون إنترنت لا يتم تحديث مواقع GPS الحية أو أعداد السائقين اللحظية.',
    confirmationRequired: false,
    defaultFreshness: 'sessionSummary',
    shortAnswer:
      'من «خريطة عدن» تستعرض المديريات وموقعك عبر GPS وتختار الانطلاق والوجهة، ومن «خريطة الباصات» تتابع جاهزية السائقين المعتمدين كأعداد عامة دون بيانات شخصية.',
    bullets: [
      'المناطق المرجعية: البريقة، التواهي، الشيخ عثمان، العريش، المعلا، المنصورة، خور مكسر، دار سعد.',
      'لحماية الخصوصية، لا يعرض المساعد أرقام هواتف أو بيانات شخصية خاصة لأي سائق.',
    ],
    followUpPrompts: [
      { id: 'fu_areas', label: 'المناطق المتاحة', prompt: 'المناطق المتاحة' },
      { id: 'fu_bus_map', label: 'خريطة الباصات', prompt: 'شرح الباصات والمقاعد المشتركة' },
      { id: 'fu_fare', label: 'التسعيرة الرسمية', prompt: 'كم السعر؟' },
    ],
  },
  {
    id: 'driver_pricing',
    title: 'التسعيرة المعتمدة وتسعيرة السائقين',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'تسعيره السائقين',
      'التسعيره الرسميه',
      'التسعيره',
      'كم السعر',
      'بكم',
      'كم يصير',
      'شرح التسعيره',
      'كيف تتحدد الاسعار',
      'نظام الاسعار',
      'السعر الافتراضي للسائق',
      'تعديل سعر السائق',
      'ضبط التسعيره',
      'قواعد التسعيره',
    ],
    route: 'المساعد / مشاويري (للسائق)',
    requirements: 'للراكب والزائر: عرض الأسعار المنشورة فقط. للسائق: تعديل السعر الافتراضي عبر بطاقة تأكيد صريحة.',
    offlineBehavior: 'عند انقطاع الإنترنت لا تُخمن أي تسعيرة؛ يُعرض فقط ما هو محمّل في جلستك إن وجد.',
    confirmationRequired: true,
    defaultFreshness: 'sessionSummary',
    shortAnswer:
      'تُحسب الأسعار الرسمية وفق المسار ونوع المركبة في قواعد التسعيرة المنشورة، ويستطيع السائق ضبط سعره الافتراضي من حسابه بعد بطاقة تأكيد صريحة.',
    bullets: [
      'للاستعلام عن سعر مسار (راكب): اكتب «كم السعر من [المنطقة] إلى [المنطقة]؟».',
      'لن يختلق المساعد أي سعر إذا كانت قاعدة المسار غير منشورة أو غير محمّلة.',
      'لتعديل تسعيرتك (سائق): اكتب مثلاً «عدّل سعري إلى 2000» لتجهيز بطاقة تأكيد.',
    ],
    followUpPrompts: [
      { id: 'fu_fare_ask', label: 'كم السعر؟', prompt: 'كم السعر؟' },
      { id: 'fu_ind_book', label: 'الحجز الفردي', prompt: 'كيف أحجز مشوار فردي؟' },
      { id: 'fu_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
    ],
  },
  {
    id: 'chats',
    title: 'المحادثات داخل التطبيق',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'المحادثات',
      'الشات',
      'الدردشه',
      'كيف اتواصل مع السائق',
      'كيف اتواصل مع الراكب',
      'وين المحادثات',
      'اين المحادثات',
      'رسائل صوتيه في الشات',
      'المحادثات الفوريه',
      'شرح المحادثات',
      'تواصل داخل التطبيق',
    ],
    route: 'المحادثات',
    requirements: 'تسجيل دخول (أطراف الرحلة فقط: راكب / سائق) واتصال بالإنترنت لتسليم الرسائل الجديدة.',
    offlineBehavior: 'تُقرأ آخر الرسائل المحمّلة محلياً فقط، ويتطلب إرسال رسائل جديدة عودة الاتصال.',
    confirmationRequired: false,
    defaultFreshness: 'localCache',
    shortAnswer:
      'يتيح قسم «المحادثات» تواصلاً مباشراً وخاصاً بين الراكب والسائق بالرسائل النصية والصوتية والصور وإيصالات القراءة.',
    bullets: [
      'المحادثات معزولة لأطراف الرحلة فقط ولا تُكشف للآخرين.',
      'للزائر: سجّل دخولك أولاً للوصول إلى المحادثات الخاصة برحلاتك.',
    ],
    followUpPrompts: [
      { id: 'fu_notif', label: 'الإشعارات', prompt: 'أين أجد الإشعارات؟' },
      { id: 'fu_complaints', label: 'الشكاوى والبلاغات', prompt: 'كيف أرفع شكوى؟' },
      { id: 'fu_offline', label: 'دون إنترنت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
    ],
  },
  {
    id: 'notifications',
    title: 'الإشعارات والتنبيهات',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'الاشعارات',
      'التنبيهات',
      'كيف اعرف الاشعارات',
      'وين الاشعارات',
      'اين الاشعارات',
      'مركز الاشعارات',
      'شرح التنبيهات',
      'تعليم كمقروء',
    ],
    route: 'الإشعارات',
    requirements: 'تسجيل دخول (راكب / سائق / إدارة مصرّح بها) واتصال بالإنترنت لتحديث حالة القراءة.',
    offlineBehavior: 'تظهر التنبيهات المحمّلة مسبقاً فقط؛ تعليمها كمقروءة يتطلب إنترنت وبطاقة تأكيد.',
    confirmationRequired: true,
    defaultFreshness: 'localCache',
    shortAnswer:
      'تجد تنبيهات المشاوير والجدولة والتحديثات داخل قسم «الإشعارات»، ويمكنك تعليمها كمقروءة من المساعد عبر بطاقة تأكيد صريحة.',
    bullets: [
      'اكتب «علّم الإشعارات كمقروءة» لتجهيز بطاقة التأكيد قبل تنفيذ أي تغيير.',
      'الإشعارات معزولة لكل حساب ولا تظهر للمستخدمين الآخرين.',
    ],
    followUpPrompts: [
      { id: 'fu_chats', label: 'المحادثات', prompt: 'شرح المحادثات' },
      { id: 'fu_sched', label: 'المشاوير المجدولة', prompt: 'شرح المشاوير المجدولة' },
      { id: 'fu_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
    ],
  },
  {
    id: 'complaints',
    title: 'الشكاوى والبلاغات',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'الشكاوي',
      'البلاغات',
      'الشكاوي والبلاغات',
      'كيف اشتكي',
      'وين الشكاوي',
      'اين الشكاوي',
      'تقديم بلاغ',
      'رفع شكوي',
      'كيف ارفع شكوي',
      'شرح الشكاوي',
      'شكوي على سائق',
      'شكوي على التسعيره',
    ],
    route: 'الشكاوى والبلاغات',
    requirements: 'تسجيل دخول (راكب / سائق / إدارة مصرّح بها ضمن النطاق المسموح) واتصال بالإنترنت لإرسال البلاغ.',
    offlineBehavior: 'إرسال شكوى جديدة يتطلب اتصالاً بالإنترنت؛ لا يتم إرسال أو افتراض أي بلاغ دون إنترنت.',
    confirmationRequired: true,
    defaultFreshness: 'localCache',
    shortAnswer:
      'يمكنك تقديم ومتابعة البلاغات حول المشاوير أو التسعيرة أو الخدمة عبر قسم «الشكاوى والبلاغات»، وإرسال أي بلاغ من المساعد يتم بعد بطاقة تأكيد صريحة.',
    bullets: [
      'للزائر: سجّل دخولك أولاً لتقديم شكوى أو متابعة حالتها.',
      'للحفاظ على الأمان، يراجع المساعد العنوان والتفاصيل داخل بطاقة تأكيد قبل الإرسال.',
    ],
    followUpPrompts: [
      { id: 'fu_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
      { id: 'fu_chats', label: 'المحادثات', prompt: 'شرح المحادثات' },
      { id: 'fu_help', label: 'ماذا تعرف؟', prompt: 'ماذا تعرف وما صلاحياتي؟' },
    ],
  },
  {
    id: 'scheduled_trips',
    title: 'المشاوير المجدولة',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'المشاوير المجدوله',
      'رحلات مجدوله',
      'جدوله رحله',
      'كيف اجدول',
      'كيف اجدول مشوار',
      'شرح الجدوله',
      'حجز مسبق',
      'موعد رحله',
      'تذكير بالمشوار',
    ],
    route: 'المشاوير المجدولة',
    requirements: 'تسجيل دخول (راكب / سائق) واتصال بالإنترنت عند إنشاء أو تعديل موعد مجدول.',
    offlineBehavior: 'تُعرض المواعيد المحمّلة مسبقاً فقط؛ إنشاء أو تعديل الجدولة يتطلب اتصالاً بالإنترنت.',
    confirmationRequired: true,
    defaultFreshness: 'localCache',
    shortAnswer:
      'ينظّم قسم «المشاوير المجدولة» رحلاتك المستقبلية مع تذكير تلقائي وتحويل الموعد إلى مشوار نشط عند حلوله.',
    bullets: [
      'مناسب للرحلات اليومية المتكررة أو الحجز المسبق قبل وقت الانطلاق.',
      'أي إنشاء أو إلغاء لموعد مجدول يتطلب تأكيداً صريحاً.',
    ],
    followUpPrompts: [
      { id: 'fu_ind', label: 'الحجز الفردي', prompt: 'كيف أحجز مشوار فردي؟' },
      { id: 'fu_notif', label: 'الإشعارات', prompt: 'أين أجد الإشعارات؟' },
      { id: 'fu_offline', label: 'دون إنترنت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
    ],
  },
  {
    id: 'driver_apply',
    title: 'التقديم كسائق وشروط التوثيق',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'تقديم كسائق',
      'التقديم كسائق',
      'كيف اضيف نفسي كسائق',
      'كيف اضيف نفسي سائق',
      'اضيف نفسي كسائق',
      'اضيف نفسي سائق',
      'اضيف نفسي',
      'اضافه نفسي كسائق',
      'اضف نفسي كسائق',
      'احول حسابي لسائق',
      'تحويل حسابي لسائق',
      'اسجل كسائق',
      'اسجل نفسي كسائق',
      'اسجل كابتن',
      'انضم كسائق',
      'انضمام كسائق',
      'كيف اقدم كسائق',
      'كيف اسجل كسائق',
      'كيف اسجل كابتن',
      'كيف اصير سائق',
      'اصير سائق',
      'اريد اشتغل سائق',
      'العمل كسائق',
      'تسجيل سائق جديد',
      'شروط السائق',
      'شروط التقديم كسائق',
      'شروط الانضمام كسائق',
      'شروط التوثيق',
      'طلب سائق',
      'اعتماد سائق',
    ],
    route: 'الملف الشخصي / صفحة التقديم كسائق',
    requirements:
      'حساب مسجّل، اتصال بالإنترنت، تعبئة بيانات السائق والمركبة ورفع المستندات المطلوبة للمراجعة اليدوية.',
    offlineBehavior:
      'لا يمكن إرسال طلب التقديم أو رفع المستندات دون إنترنت؛ يتطلب اتصالاً بالإنترنت لاستكمال التوثيق.',
    confirmationRequired: false,
    defaultFreshness: 'localCache',
    shortAnswer:
      'يمكنك إضافة نفسك والتقديم للعمل كسائق من داخل التطبيق عبر صفحة «التقديم كسائق» / «الملف الشخصي». تُراجع الطلبات والمستندات يدوياً من الجهة المختصة، ولا يعتمد المساعد أي حساب تلقائياً.',
    bullets: [
      'الخطوات الأساسية: إنشاء حساب وتسجيل الدخول ← فتح «التقديم كسائق» ← إدخال بياناتك وبيانات المركبة والمنطقة ← إرفاق المستندات ← انتظار نتيجة المراجعة.',
      'الشروط العامة: بيانات صحيحة ومطابقة للمستندات، مركبة صالحة للعمل في عدن، وتحديد نوع المركبة (تاكسي / ميكروباص / كوستر / فان) ونطاق التغطية.',
      'بعد الاعتماد: تظهر لك لوحة السائق لضبط حالة التوفر والتسعيرة واستقبال طلبات الركاب والمقاعد المشتركة.',
    ],
    followUpPrompts: [
      { id: 'fu_drv_cond', label: 'شروط السائق', prompt: 'شروط السائق' },
      { id: 'fu_drv_status', label: 'حالة التوثيق', prompt: 'حالة التوثيق' },
      { id: 'fu_drv_docs', label: 'المستندات المطلوبة', prompt: 'المستندات المطلوبة' },
      { id: 'fu_offline', label: 'العمل دون إنترنت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
    ],
    clarifyingQuestion: 'هل تريد معرفة «المستندات المطلوبة» أم متابعة «حالة التوثيق» أم «تسعيرة السائقين»؟',
  },
  {
    id: 'driver_verification_docs',
    title: 'المستندات المطلوبة للتقديم كسائق',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'المستندات المطلوبه',
      'الاوراق المطلوبه',
      'الوثائق المطلوبه',
      'اوراق السائق',
      'مستندات السائق',
      'مستندات التوثيق',
      'ايش الاوراق المطلوبه',
      'وش المستندات',
      'رفع المستندات',
      'صوره الهويه للسائق',
      'رخصه القياده',
    ],
    route: 'الملف الشخصي / صفحة التقديم كسائق',
    requirements: 'صور واضحة ومقروءة للمستندات المطلوبة داخل نموذج التقديم، واتصال بالإنترنت أثناء الرفع.',
    offlineBehavior: 'رفع المستندات يتطلب اتصالاً مستقراً بالإنترنت؛ لا يتم حفظ أو إرسال ملفات التوثيق دون اتصال.',
    confirmationRequired: false,
    defaultFreshness: 'localCache',
    shortAnswer:
      'يتطلب التقديم كسائق إرفاق مستندات إثبات الهوية ورخصة القيادة وبيانات وصور المركبة/اللوحة بشكل واضح ومطابق لبيانات النموذج.',
    bullets: [
      'تأكد من وضوح الصور وإظهار البيانات كاملة دون قصّ لتفادي تأخر أو إعادة المراجعة.',
      'تُحفظ ملفات التحقق بخصوصية تامة ولا يعرضها المساعد لأي مستخدم أو دور آخر.',
      'لإرسال الطلب أو استبدال مستند ناقص، افتح «الملف الشخصي» / «التقديم كسائق» أثناء الاتصال.',
    ],
    followUpPrompts: [
      { id: 'fu_drv_apply', label: 'تقديم كسائق', prompt: 'تقديم كسائق' },
      { id: 'fu_drv_cond', label: 'شروط السائق', prompt: 'شروط السائق' },
      { id: 'fu_drv_status', label: 'حالة التوثيق', prompt: 'حالة التوثيق' },
      { id: 'fu_offline', label: 'العمل دون إنترنت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
    ],
  },
  {
    id: 'driver_verification_status',
    title: 'حالة التوثيق وحالات الحساب',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'حاله التوثيق',
      'حالة توثيقي',
      'توثيق الحساب',
      'توثيق',
      'موثق',
      'حاله الحساب',
      'حالة حسابي',
      'اعتماد الحساب',
      'مراجعه الحساب',
      'متى يتم قبول الطلب',
      'طلبي قيد المراجعه',
      'الملف الشخصي',
      'ملفي الشخصي',
      'تغيير الاسم',
      'تعديل بياناتي',
    ],
    route: 'الملف الشخصي',
    requirements: 'تسجيل دخول واتصال بالإنترنت لعرض آخر حالة اعتماد أو حفظ تحديثات الملف الشخصي.',
    offlineBehavior: 'قد تعرض الجلسة آخر حالة محمّلة فقط دون اتصال؛ التحقق من التحديث الجديد يتطلب إنترنت.',
    confirmationRequired: false,
    defaultFreshness: 'localCache',
    shortAnswer:
      'يمكنك متابعة بيانات حسابك وحالة التوثيق أو الاعتماد مباشرة من قسم «الملف الشخصي». المراجعة تتم يدوياً من الجهة المختصة، ولا يعدّل المساعد حالة الاعتماد تلقائياً.',
    bullets: [
      'حالات التقديم المعتادة: قيد المراجعة، معتمد (يتيح استقبال الطلبات للسائق)، أو يحتاج استكمال بيانات/إعادة رفع.',
      'إذا كنت زائراً: سجّل دخولك أولاً لتصفح «الملف الشخصي» أو التقديم كسائق.',
      'لأي استفسار عن سبب تأخر المراجعة يمكنك رفع بلاغ عبر «الشكاوى والبلاغات».',
    ],
    followUpPrompts: [
      { id: 'fu_drv_apply', label: 'تقديم كسائق', prompt: 'تقديم كسائق' },
      { id: 'fu_drv_cond', label: 'شروط السائق', prompt: 'شروط السائق' },
      { id: 'fu_drv_docs', label: 'المستندات المطلوبة', prompt: 'المستندات المطلوبة' },
      { id: 'fu_complaints', label: 'الشكاوى والبلاغات', prompt: 'كيف أرفع شكوى؟' },
    ],
  },
  {
    id: 'offline_first',
    title: 'العمل دون إنترنت (Offline-First / IndexedDB)',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'العمل دون انترنت',
      'كيف يعمل التطبيق بدون نت',
      'كيف يعمل بدون نت',
      'بدون نت',
      'دون نت',
      'بلا نت',
      'ما في نت',
      'مفيش نت',
      'اوفلاين',
      'دون انترنت',
      'بدون انترنت',
      'انقطاع الانترنت',
      'انقطع النت',
      'النت ضعيف',
      'indexeddb',
      'تخزين محلي',
      'المزامنه',
      'مزامنه',
      'الوضع المحلي',
      'الوضع البديل',
      'cloudflare',
    ],
    route: 'تلقائي داخل التطبيق',
    requirements: 'متاح تلقائياً لجميع الأدوار دون إعداد إضافي.',
    offlineBehavior: 'يحفظ البيانات المسموحة المحمّلة مسبقاً محلياً عبر IndexedDB وجلسة المتصفح المعزولة للعرض فقط عند الانقطاع.',
    confirmationRequired: false,
    defaultFreshness: 'localCache',
    shortAnswer:
      'يعمل «على وين» بمنهجية Offline-First: يحفظ البيانات المسموحة المحمّلة مسبقاً محلياً عبر IndexedDB لتصفّحها عند انقطاع الإنترنت، بينما تتطلب أي قراءة لحظية أو عملية تعديل عودة الاتصال.',
    bullets: [
      'ما يعمل دون إنترنت: تصفّح البيانات المحمّلة مسبقاً، الإرشادات، والشرح المحلي دون تخمين أي معلومة مفقودة.',
      'ما يتطلب إنترنت: الحجز الفردي، المقاعد المشتركة، تحديث توفر السائق أو تسعيرته، المحادثات، الشكاوى، رفع مستندات التوثيق، والقراءة اللحظية.',
      'على استضافة الويب الساكنة: الكتابة والإملاء الصوتي (إن دعمه المتصفح) والأدوات المحلية هي المسار الأساسي دون وعود ببث صوتي مباشر.',
    ],
    followUpPrompts: [
      { id: 'fu_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
      { id: 'fu_clear', label: 'مسح السجل المحلي', prompt: 'مسح السجل المحلي' },
      { id: 'fu_help', label: 'ماذا تعرف؟', prompt: 'ماذا تعرف وما صلاحياتي؟' },
    ],
  },
  {
    id: 'confirmations',
    title: 'بطاقات التأكيد وضوابط الأمان',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'بطاقات التاكيد',
      'بطاقه تاكيد',
      'تاكيد التنفيذ',
      'امان المساعد',
      'خصوصيه المساعد',
      'هل تنفذ تلقائي',
      'ينفذ لحاله',
      'كيف يضمن المساعد الامان',
      'بوابه التاكيد',
    ],
    route: 'نافذة المساعد',
    requirements: 'مفعّلة تلقائياً في جميع الأوضاع (المباشر والبديل) ولجميع الأدوار.',
    offlineBehavior: 'لا تُجهّز بطاقات تنفيذ غير قابلة للتنفيذ دون اتصال؛ تظهر رسالة واضحة بتعذّر التنفيذ.',
    confirmationRequired: true,
    defaultFreshness: 'localCache',
    shortAnswer:
      'لا ينفّذ مساعد «على وين» أي حجز أو إلغاء أو تعديل سعر/توفر أو إرسال شكوى أو تعليم إشعارات تلقائياً؛ كل عملية تعديلية تعرض بطاقة تأكيد بتفاصيلها الدقيقة مع زري «تأكيد التنفيذ» و«إلغاء».',
    bullets: [
      'بعد نقرة «تأكيد التنفيذ» ينتظر المساعد رد الخادم الفعلي ولا يعلن النجاح قبل تأكيده.',
      'تُرفض أي بطاقات قديمة أو غير مدعومة برسالة صريحة دون إجراءات وهمية.',
      'تحترم جميع البطاقات صلاحيات دورك الحالي (زائر / راكب / سائق / إدارة مصرّح بها).',
    ],
    followUpPrompts: [
      { id: 'fu_clear', label: 'مسح السجل المحلي', prompt: 'مسح السجل المحلي' },
      { id: 'fu_offline', label: 'العمل دون نت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
      { id: 'fu_help', label: 'صلاحياتي', prompt: 'ما صلاحياتي؟' },
    ],
  },
  {
    id: 'clear_history',
    title: 'مسح السجل المحلي للمساعد',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'مسح السجل',
      'مسح السجل المحلي',
      'حذف السجل',
      'مسح المحادثه',
      'حذف المحادثه',
      'تفريغ المحادثه',
      'اعاده تعيين الشات',
      'تصفير المساعد',
    ],
    route: 'نافذة المساعد (أيقونة سلة المهملات أعلى الشريط)',
    requirements: 'متاح لجميع الأدوار دون إنترنت، ويتطلب تأكيداً داخل الشريط العلوي.',
    offlineBehavior: 'يعمل بالكامل محلياً داخل الجلسة الحالية دون الحاجة للاتصال بالإنترنت.',
    confirmationRequired: true,
    defaultFreshness: 'localCache',
    shortAnswer:
      'يمكنك مسح سجل رسائل المساعد من أيقونة سلة المهملات أعلى النافذة ثم الضغط على «مسح». المسح يؤثر على جلسة المساعد المحلية فقط ولا يمسّ حسابك أو رحلاتك أو محادثاتك مع السائقين.',
    bullets: [
      'سجل المساعد معزول لكل مستخدم داخل sessionStorage الآمن.',
      'تظهر رسالة تأكيد مباشرة مع خيار «إلغاء» لتجنب المسح غير المقصود.',
    ],
    followUpPrompts: [
      { id: 'fu_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
      { id: 'fu_offline', label: 'العمل دون نت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
      { id: 'fu_help', label: 'ماذا تعرف؟', prompt: 'ماذا تعرف؟' },
    ],
  },
  {
    id: 'capabilities_overview',
    title: 'ماذا تعرف وما صلاحياتي في «على وين»',
    roles: ['guest', 'passenger', 'driver', 'admin'],
    aliases: [
      'ماذا تعرف',
      'ما تعرف',
      'ايش تعرف',
      'وش تعرف',
      'ما صلاحياتي',
      'ايش صلاحياتي',
      'وش صلاحياتي',
      'صلاحياتي',
      'حدود صلاحياتي',
      'اشرح البرنامج',
      'اشرح التطبيق',
      'ماذا تستطيع',
      'وش تقدر',
      'ايش تقدر',
      'دليل البرنامج',
      'مزايا التطبيق',
      'مزايا البرنامج',
      'الخدمات المتاحه',
      'اوامر المساعد',
      'الاوامر',
      'مساعده',
      'من انت',
      'مين انت',
    ],
    route: 'نافذة المساعد',
    requirements: 'متاح لجميع الأدوار؛ تُخصّص القائمة تلقائياً بحسب صلاحية جلستك الفعلية.',
    offlineBehavior: 'متاح بالكامل محلياً دون إنترنت.',
    confirmationRequired: false,
    defaultFreshness: 'localCache',
    shortAnswer:
      'أشرح لك كل وحدات برنامج «على وين» وحدود صلاحيات دورك الحالي دون تخمين أو تنفيذ غير مؤكد.',
  },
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
    id: 'driver_apply',
    name: 'التقديم كسائق وشروط التوثيق',
    pathInApp: 'الملف الشخصي / صفحة التقديم كسائق',
    allowedRolesLabel: 'زائر (شرح) / راكب (التقديم) / سائق (متابعة التوثيق)',
    requiresOnline: true,
    requiresConfirmation: false,
    summary: 'تقديم طلب الانضمام كسائق مع المستندات المطلوبة ومتابعة حالة المراجعة اليدوية.',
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

/**
 * Default Arabic & Yemeni/Adeni normalizer used when callers omit a custom normalizer.
 * Keeps `knowledgeBase.ts` standalone and directly testable in Node.
 */
function defaultNormalizeForSearch(raw: string): string {
  if (!raw) return '';
  let text = raw.trim().toLowerCase();
  text = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  text = text.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  text = text.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
  text = text
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
  text = text.replace(/[^\p{L}\p{N}\s-]/gu, ' ');
  text = text
    .replace(/\bفاصات\b/g, 'باصات')
    .replace(/\bفاص\b/g, 'باص')
    .replace(/\bدحين\b/g, 'الان')
    .replace(/\bذحين\b/g, 'الان')
    .replace(/\bهالحين\b/g, 'الان')
    .replace(/\bتو\b/g, 'الان')
    .replace(/\bفين\b/g, 'وين')
    .replace(/\bابغا\b|\bابغي\b|\bابغى\b|\bاشتي\b|\bشتي\b|\bداير\b|\bعايز\b/g, 'اريد')
    .replace(/\bبكم\b/g, 'كم سعر')
    .replace(/\bتوصيله\b/g, 'مشوار')
    .replace(/\bبدون نت\b|\bدون نت\b|\bبلا نت\b|\bما في نت\b|\bمفيش نت\b/g, 'بدون انترنت');
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Phonetic / STT-tolerant Arabic normalization used as a fuzzy layer before scoring.
 * Collapses common dictation confusions (ة/ه، أإآ/ا، ى/ي، ذ/ز/ض/ظ، ط/ت، ص/س، ق/ك، double letters).
 */
export function phoneticNormalizeArabic(raw: string): string {
  const base = defaultNormalizeForSearch(raw);
  if (!base) return '';
  return base
    .replace(/ء/g, '')
    .replace(/[ذظض]/g, 'ز')
    .replace(/ث/g, 'ت')
    .replace(/ص/g, 'س')
    .replace(/ط/g, 'ت')
    .replace(/غ/g, 'ق')
    .replace(/([ابتجحخدذرزسشصضطظعغفقكلمنهوي])\1+/g, '$1')
    .replace(/\bبص\b/g, 'باص')
    .replace(/\bسايق\b/g, 'سائق')
    .replace(/\bتوسيق\b/g, 'توثيق')
    .replace(/\bاوفلين\b/g, 'اوفلاين')
    .replace(/\s+/g, ' ')
    .trim();
}

function boundedLevenshtein(a: string, b: string, maxDist: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const prev = new Array<number>(cols);
  const curr = new Array<number>(cols);
  for (let j = 0; j < cols; j += 1) prev[j] = j;
  for (let i = 1; i < rows; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j < cols; j += 1) prev[j] = curr[j];
  }
  return prev[cols - 1];
}

const COLLOQUIAL_TOKEN_EXPANSIONS: Record<string, string[]> = {
  فاص: ['باص'],
  باص: ['باصات', 'خط', 'مقعد', 'مشترك'],
  خط: ['باص', 'سير', 'مشترك'],
  مشوار: ['توصيله', 'رحله', 'حجز'],
  توصيله: ['مشوار', 'رحله', 'حجز'],
  كم: ['سعر', 'تسعيره'],
  وين: ['فين', 'خريطه'],
  فين: ['وين', 'خريطه'],
  متاح: ['موجود', 'توفر'],
  الان: ['دحين', 'ذحين', 'تو'],
  اريد: ['ابغي', 'اشتي'],
  اوراق: ['مستندات', 'وثائق'],
  وثائق: ['مستندات', 'اوراق'],
  توثيق: ['اعتماد', 'حاله', 'سائق'],
  انضمام: ['تقديم', 'سائق'],
  اضيف: ['تقديم', 'انضمام', 'تسجيل', 'سائق'],
  اضافه: ['تقديم', 'انضمام', 'تسجيل'],
  اسجل: ['تسجيل', 'تقديم', 'انضمام'],
  احول: ['تحويل', 'تقديم'],
  اصير: ['تقديم', 'انضمام'],
  سائق: ['كابتن', 'سواق'],
  كابتن: ['سائق'],
  سواق: ['سائق', 'كابتن'],
  اوفلاين: ['انترنت', 'محلي'],
  انترنت: ['نت', 'اوفلاين', 'محلي'],
  نت: ['انترنت', 'اوفلاين', 'محلي'],
  صلاحياتي: ['تعرف', 'برنامج', 'مساعده'],
  تعرف: ['صلاحياتي', 'برنامج', 'مساعده'],
};

const ARABIC_STOPWORDS = new Set([
  'في',
  'من',
  'الي',
  'عن',
  'على',
  'هل',
  'ما',
  'هي',
  'هو',
  'هذا',
  'هذه',
  'التي',
  'الذي',
  'مع',
  'ان',
  'او',
  'كيف',
  'ايش',
  'وش',
  'لي',
  'انا',
  'كان',
  'قبل',
  'بعد',
  'التطبيق',
  'البرنامج',
]);

/**
 * Generates stems by stripping attached Arabic clitic prefixes (كـ، لـ، بـ، وـ، فـ)
 * and the definite article (ال / كال / بال / وال / فال / لل), e.g.:
 * «كسائق» -> ['كسائق', 'سائق'], «للتواهي» -> ['للتواهي', 'التواهي', 'تواهي'].
 */
function stripArabicClitics(token: string): string[] {
  const variants = new Set<string>([token]);

  const addArticleVariants = (t: string) => {
    variants.add(t);
    if (t.length >= 5 && t.startsWith('ال')) {
      const bare = t.slice(2);
      if (bare.length >= 3) variants.add(bare);
    }
  };

  addArticleVariants(token);

  if (token.length >= 5 && /^(كال|بال|وال|فال)/.test(token)) {
    addArticleVariants(token.slice(1));
  } else if (token.length >= 5 && token.startsWith('لل')) {
    const rest = token.slice(2);
    if (rest.length >= 3) {
      variants.add(rest);
      variants.add(`ال${rest}`);
    }
  }

  if (token.length >= 4 && /^[كلبوف]/.test(token)) {
    const afterClitic = token.slice(1);
    if (afterClitic.length >= 3) {
      addArticleVariants(afterClitic);
    }
  }

  return Array.from(variants).filter((v) => v.length >= 2);
}

function expandQueryTokens(tokens: string[]): Set<string> {
  const expanded = new Set<string>();
  for (const raw of tokens) {
    if (!raw || raw.length < 2) continue;
    for (const variant of stripArabicClitics(raw)) {
      expanded.add(variant);
      const synList = COLLOQUIAL_TOKEN_EXPANSIONS[variant] || [];
      for (const syn of synList) {
        for (const synVariant of stripArabicClitics(syn)) {
          expanded.add(synVariant);
        }
      }
    }
  }
  return expanded;
}

/**
 * Searches the structured knowledge base using Arabic + Yemeni/Adeni normalization,
 * clitic-prefix stemming (كـ، لـ، بـ، وـ، فـ، ال), phonetic/STT fuzzy matching,
 * synonym expansion, ConversationFrame context boosting, and weighted scoring.
 */
export function searchKnowledgeBase(
  query: string,
  role: AssistantAudience,
  frameOrNormalizeFn?: ConversationFrame | ((raw: string) => string),
  maybeNormalizeFn?: (raw: string) => string
): KnowledgeSearchResult[] {
  const frame = typeof frameOrNormalizeFn === 'function' ? undefined : frameOrNormalizeFn;
  const normalizeFn =
    typeof frameOrNormalizeFn === 'function'
      ? frameOrNormalizeFn
      : maybeNormalizeFn || defaultNormalizeForSearch;

  const normQuery = normalizeFn(query);
  if (!normQuery || normQuery.length < 2) return [];
  const fuzzyQuery = phoneticNormalizeArabic(normQuery);

  const queryTokens = normQuery
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !ARABIC_STOPWORDS.has(t));
  const fuzzyQueryTokens = fuzzyQuery
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !ARABIC_STOPWORDS.has(t));
  const expandedTokens = expandQueryTokens(queryTokens);

  const results: KnowledgeSearchResult[] = [];

  for (const entry of KNOWLEDGE_BASE_ENTRIES) {
    let score = 0;
    let matchedAlias = '';
    const normTitle = normalizeFn(entry.title);
    const fuzzyTitle = phoneticNormalizeArabic(entry.title);

    // 1. Exact title or alias match (highest confidence)
    if (normQuery === normTitle) {
      score = Math.max(score, 120);
      matchedAlias = entry.title;
    } else if (fuzzyQuery === fuzzyTitle) {
      score = Math.max(score, 108);
      matchedAlias = entry.title;
    }

    for (const alias of entry.aliases) {
      const normAlias = normalizeFn(alias);
      const fuzzyAlias = phoneticNormalizeArabic(alias);
      if (!normAlias) continue;
      if (normQuery === normAlias) {
        if (110 > score) {
          score = 110;
          matchedAlias = alias;
        }
      } else if (fuzzyQuery === fuzzyAlias) {
        if (100 > score) {
          score = 100;
          matchedAlias = alias;
        }
      } else if (normQuery.includes(normAlias) && normAlias.length >= 4) {
        const phraseScore = 62 + Math.min(28, normAlias.length * 1.4);
        if (phraseScore > score) {
          score = phraseScore;
          matchedAlias = alias;
        }
      } else if (fuzzyQuery.includes(fuzzyAlias) && fuzzyAlias.length >= 4) {
        const fuzzyPhraseScore = 58 + Math.min(24, fuzzyAlias.length * 1.2);
        if (fuzzyPhraseScore > score) {
          score = fuzzyPhraseScore;
          matchedAlias = alias;
        }
      } else if (normAlias.includes(normQuery) && normQuery.length >= 5) {
        const subScore = 48 + Math.min(20, normQuery.length * 1.2);
        if (subScore > score) {
          score = subScore;
          matchedAlias = alias;
        }
      }
    }

    // 2. Weighted token overlap (with clitic stemming, Yemeni/Adeni synonyms & phonetic fuzzy fallback)
    if (expandedTokens.size > 0 || fuzzyQueryTokens.length > 0) {
      const entryTokens = new Set<string>();
      const fuzzyEntryTokens = new Set<string>();
      for (const piece of [entry.title, ...entry.aliases]) {
        for (const t of normalizeFn(piece).split(/\s+/)) {
          if (t.length >= 2 && !ARABIC_STOPWORDS.has(t)) {
            for (const stem of stripArabicClitics(t)) {
              entryTokens.add(stem);
            }
          }
        }
        for (const ft of phoneticNormalizeArabic(piece).split(/\s+/)) {
          if (ft.length >= 2 && !ARABIC_STOPWORDS.has(ft)) {
            for (const fstem of stripArabicClitics(ft)) {
              fuzzyEntryTokens.add(fstem);
            }
          }
        }
      }

      let overlap = 0;
      let exactCoreOverlap = 0;
      for (const qt of queryTokens) {
        const qtVariants = stripArabicClitics(qt);
        if (qtVariants.some((v) => entryTokens.has(v))) {
          overlap += 1;
          exactCoreOverlap += 1;
        } else {
          const syns = qtVariants.flatMap((v) => COLLOQUIAL_TOKEN_EXPANSIONS[v] || []);
          const hasSynMatch = syns.some((s) =>
            stripArabicClitics(s).some((sv) => entryTokens.has(sv))
          );
          if (hasSynMatch) {
            overlap += 0.75;
          }
        }
      }

      // Fuzzy/phonetic fallback scoring for STT or spelling mistakes when exact overlap is weak
      if (exactCoreOverlap < queryTokens.length) {
        const fuzzyEntryArr = Array.from(fuzzyEntryTokens);
        for (const fqt of fuzzyQueryTokens) {
          const fqtVariants = stripArabicClitics(fqt);
          if (fqtVariants.some((fv) => fuzzyEntryTokens.has(fv))) {
            overlap += 0.65;
            continue;
          }
          const hasClose = fqtVariants.some((fv) => {
            if (fv.length < 4) return false;
            const maxEdit = fv.length >= 7 ? 2 : 1;
            return fuzzyEntryArr.some(
              (et) => et.length >= 4 && boundedLevenshtein(fv, et, maxEdit) <= maxEdit
            );
          });
          if (hasClose) overlap += 0.55;
        }
      }

      if (overlap > 0) {
        const ratio = overlap / Math.max(1, queryTokens.length);
        const tokenScore = Math.round(exactCoreOverlap * 16 + ratio * 28);
        if (tokenScore > score) {
          score = tokenScore;
          matchedAlias = matchedAlias || entry.title;
        } else if (score > 0 && exactCoreOverlap >= 2) {
          score += 8;
        }
      }
    }

    // 3. ConversationFrame context boost for cohesive multi-turn follow-ups
    if (score >= 30 && frame) {
      if (frame.lastTopicId && frame.lastTopicId === entry.id) {
        score += 6;
      }
      if ((frame.mode === 'bus' || frame.mode === 'shared') && entry.id === 'shared_buses') {
        score += 6;
      } else if (frame.mode === 'single' && entry.id === 'individual_booking') {
        score += 6;
      }
    }

    if (score >= 38) {
      const isAllowedForRole = entry.roles.includes(role);
      results.push({
        entry,
        score: isAllowedForRole ? score + 5 : score,
        matchedAlias: matchedAlias || entry.title,
        isAllowedForRole,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

/**
 * Formats a structured KnowledgeEntry into an educational reply with clear
 * role, route, requirements, offline behavior, and confirmation badges.
 */
export function formatKnowledgeEntryReply(
  entry: KnowledgeEntry,
  context: ScopedAssistantContext
): GuideTopicReply {
  const audience = resolveAssistantAudience(context);
  const offlineSuffix = context.isOnline
    ? ''
    : ' (تنبيه: أنت غير متصل بالإنترنت حالياً؛ القراءة اللحظية والإجراءات السحابية متوقفة حتى عودة الاتصال.)';

  const confirmText = entry.confirmationRequired
    ? 'تأكيد صريح مطلوب'
    : 'عرض / إرشاد دون تعديل تلقائي';

  const roleNote =
    audience === 'guest' &&
    ['chats', 'notifications', 'complaints', 'scheduled_trips', 'driver_verification_status'].includes(entry.id)
      ? ' ملاحظة: أنت تتصفح كزائر — سجّل دخولك للوصول الفعلي إلى هذه الميزة.'
      : '';

  const freshness: DataFreshnessStatus = !context.isOnline ? 'liveUnavailable' : entry.defaultFreshness;

  return {
    topicId: entry.id,
    title: `استفسار تعليمي: ${entry.title}`,
    replyText: `${entry.shortAnswer}${roleNote}${offlineSuffix}`,
    bullets: [
      `المسار داخل التطبيق: «${entry.route}» · (${confirmText})`,
      `المتطلبات: ${entry.requirements}`,
      `السلوك دون إنترنت: ${entry.offlineBehavior}`,
      ...(entry.bullets || []),
    ],
    clarifyingQuestion: entry.clarifyingQuestion,
    groundedSourceNote: context.isOnline
      ? 'استفسار تعليمي من قاعدة المعرفة المحلية — لم يُنفّذ أي حجز أو قراءة لحظية من الخادم.'
      : 'استفسار تعليمي محلي (غير متصل بالإنترنت — لا تتوفر قراءة لحظية).',
    freshness,
  };
}

/**
 * Concise contrast reply when a user request conflicts with active role permissions or offline connectivity.
 * Always states: conflict reason + allowed alternative + concrete next step.
 */
export function buildRoleOrConnectivityContrastReply(params: {
  context: ScopedAssistantContext;
  conflictType: 'role' | 'offline';
  requestedLabel: string;
}): GuideTopicReply {
  const audience = resolveAssistantAudience(params.context);
  const { conflictType, requestedLabel } = params;

  if (conflictType === 'offline') {
    const allowedAlt =
      audience === 'driver'
        ? 'استعراض الملخص المحفوظ، الإرشادات، وشروط التوثيق دون تعديل البيانات'
        : audience === 'admin'
        ? 'قراءة الملخص التشغيلي المحفوظ محلياً وشرح الصلاحيات'
        : 'استعراض البيانات المحمّلة مسبقاً، شرح الوحدات، والتسعيرة المحفوظة إن وجدت';
    return {
      title: `تعارض اتصال: «${requestedLabel}» يتطلب إنترنت`,
      replyText:
        'لا يمكن تنفيذ أو جلب قراءة لحظية لهذا الطلب أثناء انقطاع الإنترنت، ولن أخمن أي نتيجة.',
      bullets: [
        `البديل المسموح الآن: ${allowedAlt}.`,
        'الخطوة التالية: أعد الاتصال بالإنترنت ثم أعد إرسال نفس الطلب لتنفيذه أو قراءته مباشرة.',
      ],
      groundedSourceNote: 'القراءة اللحظية غير متاحة حالياً بسبب عدم وجود اتصال.',
      freshness: 'liveUnavailable',
    };
  }

  if (audience === 'guest') {
    return {
      title: `تعارض صلاحية: «${requestedLabel}» يتطلب تسجيل الدخول`,
      replyText: 'أنت تتصفح كزائر حالياً، لذا تقتصر صلاحيتك على الشرح العام واستعراض المزايا.',
      bullets: [
        'البديل المسموح الآن: تصفّح شرح الحجز الفردي، الباصات والمقاعد المشتركة، أو التقديم كسائق.',
        'الخطوة التالية: سجّل دخولك إلى حسابك ثم أعد إرسال الطلب لتنفيذه عبر بطاقة تأكيد.',
      ],
      groundedSourceNote: 'نطاق الدور: زائر (بدون تنفيذ أو قراءة بيانات حسابات).',
      freshness: 'localCache',
    };
  }

  if (audience === 'driver') {
    return {
      title: `تعارض دور: «${requestedLabel}» خارج صلاحية السائق`,
      replyText: 'إجراءات الركاب (مثل إنشاء حجز مشوار) أو مهام الإدارة غير مفعّلة داخل حساب السائق.',
      bullets: [
        'البديل المسموح الآن: متابعة «طلبات المقاعد»، «حالتي الآن»، أو تعديل «تسعيرتي».',
        'الخطوة التالية: اختر أحد أزرار السائق السريعة أو بدّل إلى حساب راكب إذا أردت حجز رحلة.',
      ],
      groundedSourceNote: 'نطاق الدور: السائق (سجلك الشخصي فقط).',
      freshness: 'sessionSummary',
    };
  }

  if (audience === 'admin') {
    return {
      title: `تعارض دور: «${requestedLabel}» مخصّص للراكب`,
      replyText: 'حجز الرحلات الفردية والمقاعد المشتركة متاح لحساب الراكب فقط وليس من نطاق الإدارة.',
      bullets: [
        'البديل المسموح الآن: عرض «ملخص الطلبات المعلقة»، «إحصائيات التشغيل»، أو «ما صلاحياتي؟».',
        'الخطوة التالية: اختر أحد الملخصات الإدارية المسموحة أو استخدم حساب راكب للحجز.',
      ],
      groundedSourceNote: 'نطاق الدور: الإدارة المصرّح بها ضمن حدود جلستك الحالية.',
      freshness: 'sessionSummary',
    };
  }

  return {
    title: `تعارض دور: «${requestedLabel}» خارج نطاق الراكب`,
    replyText: 'هذا الطلب يخص صلاحية السائق أو الإدارة المصرّح بها وليس متاحاً في حساب الراكب.',
    bullets: [
      'البديل المسموح الآن: الاستعلام عن التسعيرة، باص/مقعد مشترك، حجز مشوار فردي، أو التقديم كسائق.',
      'الخطوة التالية: اكتب «كم السعر؟» أو «تقديم كسائق» أو «ماذا تعرف؟».',
    ],
    groundedSourceNote: 'نطاق الدور: الراكب.',
    freshness: 'localCache',
  };
}

/**
 * Returns adaptive Quick Chips based on BOTH active role AND last intent/topic.
 */
export function getQuickPromptsForContext(
  context: ScopedAssistantContext,
  lastTopicId?: string
): QuickPromptChip[] {
  if (lastTopicId) {
    const matchedEntry = KNOWLEDGE_BASE_ENTRIES.find((e) => e.id === lastTopicId);
    if (matchedEntry?.followUpPrompts && matchedEntry.followUpPrompts.length > 0) {
      return matchedEntry.followUpPrompts.slice(0, 4);
    }
  }

  const audience = resolveAssistantAudience(context);
  if (audience === 'guest') {
    return [
      { id: 'guest_features', label: 'ماذا تعرف؟', prompt: 'ماذا تعرف وما صلاحياتي؟' },
      { id: 'guest_driver_apply', label: 'تقديم كسائق', prompt: 'تقديم كسائق' },
      { id: 'guest_bus', label: 'باص إلى التواهي؟', prompt: 'هل يوجد باص إلى التواهي الآن؟' },
      { id: 'guest_offline', label: 'دون إنترنت', prompt: 'كيف يعمل التطبيق بدون نت؟' },
    ];
  }
  if (audience === 'driver') {
    return [
      { id: 'drv_avail', label: 'حالة التوفر', prompt: 'حالتي الآن' },
      { id: 'drv_seats', label: 'طلبات المقاعد', prompt: 'طلبات المقاعد المشتركة' },
      { id: 'drv_price', label: 'تسعيرتي', prompt: 'كم سعري الافتراضي؟' },
      { id: 'drv_status', label: 'حالة التوثيق', prompt: 'حالة التوثيق' },
    ];
  }
  if (audience === 'admin') {
    return [
      { id: 'adm_reqs', label: 'ملخص الطلبات', prompt: 'ملخص الطلبات المعلقة' },
      { id: 'adm_stats', label: 'إحصائيات التشغيل', prompt: 'إحصائيات التشغيل' },
      { id: 'adm_perms', label: 'ما صلاحياتي؟', prompt: 'ما صلاحياتي؟' },
      { id: 'adm_confirm', label: 'بطاقات التأكيد', prompt: 'ما هي بطاقات التأكيد؟' },
    ];
  }
  return [
    { id: 'pax_fare', label: 'كم السعر؟', prompt: 'كم السعر؟' },
    { id: 'pax_bus', label: 'باص إلى التواهي؟', prompt: 'هل يوجد باص إلى التواهي الآن؟' },
    { id: 'pax_driver_apply', label: 'تقديم كسائق', prompt: 'تقديم كسائق' },
    { id: 'pax_trips', label: 'طلباتي الحالية', prompt: 'طلباتي الحالية' },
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
    ? ' المسار الأساسي على هذه الاستضافة الساكنة هو الكتابة والإملاء الصوتي (إن دعمه المتصفح) والأدوات المحلية دون بث صوتي مباشر.'
    : ' الإدخال الكتابي هو الأساسي، مع توفر خيار صوتي إضافي في شريط الأدوات.';

  if (audience === 'guest') {
    return {
      title: 'مساعد «على وين» · زائر',
      text: `أهلاً بك! «على وين» منصة التنقل في عدن (الحجز الفردي، الباصات والمقاعد المشتركة، الخرائط، التسعيرة المعتمدة، التقديم كسائق، المحادثات، الإشعارات، والعمل دون إنترنت).${modeHint}`,
      bullets: [
        'استعرض شرح أي ميزة أو مسار بين مناطق عدن بحرية دون إنشاء أي حجز.',
        'لتنفيذ حجز فردي أو مقعد مشترك أو فتح المحادثات والإشعارات أو التقديم كسائق، سجّل دخولك أولاً.',
        'مسح السجل من أعلى النافذة يؤثر على جلسة المساعد المحلية فقط.',
      ],
      note: 'نطاق الدور: زائر (إرشادات عامة فقط بدون الوصول إلى بيانات الحسابات).',
    };
  }

  if (audience === 'driver') {
    return {
      title: 'مساعد «على وين» · السائق',
      text: `أقدر أساعدك في متابعة حالة التوفر، طلبات الركاب والمقاعد المشتركة، ضبط تسعيرتك، رحلاتك، المحادثات، وحالة التوثيق.${modeHint}`,
      bullets: [
        'استخدم الأزرار السريعة بالأسفل أو اكتب طلبك باللهجة العدنية أو الفصحى.',
        'البيانات الحية تتطلب اتصالاً بالإنترنت؛ عند الانقطاع أعرض الملخص المحمّل فقط.',
        'أي تعديل (توفر / سعر / قبول أو رفض طلب) يتطلب نقرة «تأكيد التنفيذ».',
      ],
      note: 'نطاق الدور: السائق (سجلك الشخصي فقط دون بيانات السائقين الآخرين).',
    };
  }

  if (audience === 'admin') {
    return {
      title: 'مساعد «على وين» · الإدارة المصرّح بها',
      text: `أقدر أعرض لك الملخصات التشغيلية وملخص التوجيه المعلق والحالات العامة/الشكاوى ضمن صلاحيات جلستك فقط، وأرشدك لأقسام التطبيق.${modeHint}`,
      bullets: [
        'تنفيذ الحجوزات الفردية خاص بحساب الراكب، أما عرض الملخصات والمعلومات المسموحة فمتاح هنا.',
        'التعديلات الحساسة تتم من لوحاتها المختصة أو عبر بطاقة تأكيد صريحة.',
        'تُميّز الردود دائماً بين ملخص الجلسة المحمّل والقراءة اللحظية من الخادم.',
      ],
      note: 'نطاق الدور: الإدارة المصرّح بها ضمن حدود جلستك الحالية فقط.',
    };
  }

  return {
    title: 'مساعد «على وين» · الراكب',
    text: `أقدر أساعدك في التفريق بين «باص / مقعد مشترك الآن»، و«مشوار فردي»، و«استفسار تعليمي»، بالإضافة للتسعيرة الرسمية والتقديم كسائق والعمل دون إنترنت.${modeHint}`,
    bullets: [
      'اكتب مثلاً «هل يوجد باص إلى التواهي الآن؟» أو «كم السعر؟» أو «تقديم كسائق».',
      'لحجز مباشر جهّز المسار: «احجز لي من كريتر إلى المنصورة» (يتطلب اتصالاً وتأكيداً صريحاً).',
      'المناطق المرجعية: البريقة، التواهي، الشيخ عثمان، العريش، المعلا، المنصورة، خور مكسر، دار سعد.',
    ],
    note: 'نطاق الدور: الراكب (بياناتك + التسعيرة المنشورة + أعداد التوفر العامة).',
  };
}

export function buildRoleHelpReply(context: ScopedAssistantContext): GuideTopicReply {
  const audience = resolveAssistantAudience(context);
  const offlineNotice = context.isOnline
    ? ''
    : ' (تنبيه: أنت غير متصل بالإنترنت حالياً — القراءة اللحظية متوقفة والاعتماد على الملخص المحلي فقط.)';

  if (audience === 'guest') {
    return {
      topicId: 'capabilities_overview',
      title: 'استفسار تعليمي: نظرة شاملة على «على وين» وكيف تبدأ (زائر)',
      replyText: `هذه القائمة المرتبة لجميع وحدات برنامج «على وين» المتاحة للاستكشاف وطريقة البدء كزائر.${offlineNotice}`,
      bullets: [
        '1. الحجز الفردي والرحلات («خريطة عدن ← مشاويري»): يتطلب تسجيل الدخول كراكب، وتأكيداً صريحاً قبل إرسال الطلب.',
        '2. الباصات والمقاعد المشتركة («خريطة الباصات»): استعراض الخطوط، والحجز بعد تسجيل الدخول.',
        '3. الخرائط وتوفر السائقين: استعراض مديريات عدن المرجعية دون كشف بيانات شخصية.',
        '4. التسعيرة الرسمية: معرفة آلية التسعير المعتمدة بين المناطق.',
        '5. التقديم كسائق وشروط التوثيق («الملف الشخصي / التقديم كسائق»): إنشاء حساب ثم رفع المستندات للمراجعة اليدوية.',
        '6. المحادثات، الإشعارات، الشكاوى، والمشاوير المجدولة: متاحة للمستخدمين المسجّلين بعد تسجيل الدخول.',
        '7. العمل دون إنترنت (Offline-First / IndexedDB): تصفّح البيانات المحمّلة محلياً فقط عند الانقطاع.',
        '8. بطاقات التأكيد ومسح السجل المحلي: لا يُنفّذ أي تعديل تلقائياً، ومسح السجل يؤثر على هذه الجلسة المحلية فقط.',
      ],
      groundedSourceNote: 'نطاق الدور: زائر — سجّل دخولك للوصول إلى الحجز والأدوات الخاصة.',
      freshness: context.isOnline ? 'localCache' : 'liveUnavailable',
      clarifyingQuestion: 'هل تريد شرحاً أوسع لـ «تقديم كسائق»، أم «العمل دون إنترنت»، أم «بطاقات التأكيد»؟',
    };
  }

  if (audience === 'driver') {
    return {
      topicId: 'capabilities_overview',
      title: 'استفسار تعليمي: صلاحياتك وقدرات المساعد (نطاق السائق)',
      replyText: `هذه القائمة المرتبة لكل ما يغطيه المساعد ضمن سجلك الشخصي كسائق فقط.${offlineNotice}`,
      bullets: [
        '1. حالة التوفر («حالتي الآن» / «خليني متاح أو مشغول أو غير متصل»): التغيير يتم عبر بطاقة تأكيد صريحة.',
        '2. طلبات الركاب والمقاعد المشتركة («طلبات المقاعد»): متابعة الطلبات المسندة لك والمفتوحة والقبول/الرفض بالتأكيد.',
        '3. ضبط التسعيرة الافتراضية («كم سعري الافتراضي؟» / «عدّل سعري إلى [مبلغ]»): عبر بطاقة تأكيد صريحة.',
        '4. ملخص رحلاتك وأجورك المسجلة («رحلاتي» / «ملخص الأجور»): سجلك الشخصي فقط.',
        '5. المحادثات والإشعارات والشكاوى والمشاوير المجدولة: ضمن أطراف رحلتك وحسابك فقط.',
        '6. التوثيق وحالة اعتماد الحساب («حالة التوثيق»): المراجعة يدوية من الجهة المختصة داخل التطبيق.',
        '7. العمل دون إنترنت (Offline-First / IndexedDB): قراءة الملخص المحمّل فقط عند الانقطاع دون تنفيذ تعديلات.',
        '8. مسح السجل المحلي: يؤثر على جلسة المساعد المحلية فقط دون المساس برحلاتك أو حسابك.',
      ],
      groundedSourceNote: 'نطاق الدور: السائق (سجلك الشخصي فقط دون بيانات السائقين الآخرين).',
      freshness: context.isOnline ? 'localCache' : 'liveUnavailable',
    };
  }

  if (audience === 'admin') {
    return {
      topicId: 'capabilities_overview',
      title: 'استفسار تعليمي: صلاحياتك وقدرات المساعد (الإدارة المصرّح بها)',
      replyText: `هذه القائمة المرتبة للملخصات والمهام المسموح بها ضمن حدود جلستك الحالية فقط. ملاحظة مهمة: تنفيذ الحجز الفردي أو حجز مقعد مشترك مخصّص لحساب الراكب ويُرفض من حساب الإدارة.${offlineNotice}`,
      bullets: [
        '1. الملخصات التشغيلية المصرّح بها: أعداد السائقين، الرحلات النشطة والمكتملة، والطلبات المفتوحة في نطاق جلستك.',
        '2. ملخص التوجيه المعلق: استعراض الطلبات المعلقة المصرّح بمتابعتها (التوجيه التفصيلي يتم من لوحة العمليات).',
        '3. الحالات العامة والشكاوى والإشعارات: ضمن الصلاحيات الممنوحة لجلستك الحالية فقط.',
        '4. قوائم المناطق والباصات المرجعية: متابعة المعلومات العامة دون إنشاء حجوزات ركاب.',
        '5. العمل دون إنترنت (Offline-First / IndexedDB): يعرض الملخص المحمّل محلياً فقط دون ادعاء قراءة لحظية.',
        '6. بطاقات التأكيد ومسح السجل المحلي: أي إجراء مدعوم يحتاج تأكيداً صريحاً، ومسح السجل محلي فقط.',
      ],
      groundedSourceNote: 'نطاق الدور: الإدارة المصرّح بها ضمن حدود صلاحيات جلستك الحالية فقط.',
      freshness: context.isOnline ? 'localCache' : 'liveUnavailable',
    };
  }

  return {
    topicId: 'capabilities_overview',
    title: 'استفسار تعليمي: كل وحدات «على وين» وصلاحياتك (نطاق الراكب)',
    replyText: `هذه القائمة المرتبة لجميع الوحدات المتاحة ضمن حساب الراكب مع الفصل بين «باص/مقعد مشترك الآن»، «مشوار فردي»، و«استفسار تعليمي».${offlineNotice}`,
    bullets: [
      `1. ${formatModuleLine(APP_MODULE_CATALOG[0])}`,
      `2. ${formatModuleLine(APP_MODULE_CATALOG[1])}`,
      `3. ${formatModuleLine(APP_MODULE_CATALOG[2])}`,
      `4. ${formatModuleLine(APP_MODULE_CATALOG[3])}`,
      `5. ${formatModuleLine(APP_MODULE_CATALOG[4])}`,
      `6. ${formatModuleLine(APP_MODULE_CATALOG[5])}`,
      `7. ${formatModuleLine(APP_MODULE_CATALOG[6])}`,
      `8. ${formatModuleLine(APP_MODULE_CATALOG[7])}`,
      `9. ${formatModuleLine(APP_MODULE_CATALOG[8])}`,
      `10. ${formatModuleLine(APP_MODULE_CATALOG[9])}`,
      `11. ${formatModuleLine(APP_MODULE_CATALOG[10])}`,
    ],
    groundedSourceNote: 'نطاق الدور: الراكب (بياناتك + التسعيرة المنشورة + أعداد التوفر العامة).',
    freshness: context.isOnline ? 'localCache' : 'liveUnavailable',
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
    ? 'حالة البيانات: أنت غير متصل بالإنترنت حالياً — القراءة اللحظية غير متوفرة، والمعروض يقتصر على ملخص الجلسة المحمّل فقط.'
    : 'حالة البيانات: هذا توضيح من ملخص الجلسة/المناطق المحمّل وليس قراءة لحظية من الشارع أو حجزاً منفّذاً.';

  if (context.role === 'admin' && context.isAuthenticated) {
    const openCount = context.availabilityFlags.requestsLoaded
      ? context.operationalStats.openRequestsCount ?? context.dispatchSummary.pendingRequests.length
      : null;
    const areaCount = context.areas.length;
    return {
      title: routeLabel
        ? `توضيح نطاق الطلب (${routeLabel}) — الإدارة المصرّح بها`
        : 'توضيح نوع الطلب — الإدارة المصرّح بها',
      replyText: `تنفيذ «مشوار فردي» أو حجز «باص / مقعد مشترك» مخصّص لحساب الراكب، أما عرض المعلومات المسموحة ضمن جلستك فمتاح. ${liveReadDisclosure}`,
      bullets: [
        areaCount > 0
          ? `ملخص المناطق المحمّل في جلستك: ${areaCount} منطقة مسجلة.`
          : 'قائمة المناطق غير محمّلة حالياً في الجلسة.',
        openCount !== null
          ? `ملخص الطلبات المعلقة المصرّح بعرضها: ${openCount} طلب.`
          : 'ملخص الطلبات المفتوحة غير محمّل حالياً في الجلسة.',
        '(1) ملخص الطلبات والتوجيه، (2) إحصائيات التشغيل، (3) استعراض المناطق المتاحة، (4) استفسار تعليمي عن صلاحياتك.',
      ],
      clarifyingQuestion: 'اختر ما تريد عرضه: «ملخص الطلبات» أو «إحصائيات التشغيل» أو «المناطق المتاحة».',
      groundedSourceNote: 'فصل واضح: رفض تنفيذ الحجز لا يمنع عرض المعلومات المسموحة لدورك.',
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
    };
  }

  if (audience === 'driver') {
    return {
      title: routeLabel ? `توضيح قصدك (${routeLabel}) — السائق` : 'توضيح نوع الطلب — السائق',
      replyText: `حتى لا أفترض إجراءً خاطئاً أو أنشئ طلباً غير مطلوب: ${liveReadDisclosure}`,
      bullets: [
        '(أ) باص / مقعد مشترك: متابعة طلبات الركاب والمقاعد المشتركة المسندة لك أو المفتوحة.',
        '(ب) مشوار فردي: إنشاء حجوزات الركاب يتم من حساب الراكب فقط، ويمكنك هنا قبول الطلبات المسندة لك.',
        '(ج) استفسار تعليمي / إعدادات: عرض أو تعديل تسعيرتك الافتراضية أو حالة التوفر (عبر بطاقة تأكيد صريحة).',
      ],
      clarifyingQuestion: 'هل تقصد «طلبات المقاعد» أم «حالتي الآن» أم «تسعيرتي الحالية»؟',
      groundedSourceNote: 'تخمين منضبط بدون تنفيذ تلقائي أو بيانات خارج سجلك.',
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
    };
  }

  if (audience === 'guest') {
    const intentHint = hasBusWord
      ? 'يبدو أنك تسأل عن «باص / مقعد مشترك الآن».'
      : hasFareWord
      ? 'يبدو أنك تسأل عن التسعيرة الرسمية (استفسار تعليمي/تسعيرة).'
      : hasBookingWord
      ? 'يبدو أنك ترغب بحجز «مشوار فردي» أو معرفة طريقته.'
      : routeLabel
      ? `ذكرت «${routeLabel}» (منطقة مرجعية للمسارات فقط — لن يُنشأ أي حجز).`
      : 'صياغة سؤالك مختصرة وتحتمل أكثر من قصد.';

    return {
      title: routeLabel ? `توضيح قصدك بخصوص ${routeLabel}` : 'توضيح قصدك قبل الرد',
      replyText: `${intentHint} أنت تتصفح كزائر حالياً. ${liveReadDisclosure}`,
      bullets: [
        '(أ) باص / مقعد مشترك الآن: راجع «خريطة الباصات» بعد تسجيل الدخول لقراءة لحظية حقيقية.',
        '(ب) مشوار فردي: سجّل دخولك ثم استخدم «خريطة عدن» أو اكتب «احجز لي من [منطقة] إلى [منطقة]».',
        '(ج) استفسار تعليمي أو تسعيرة: اكتب «كيف أحجز؟» أو «ماذا تعرف؟» أو «تقديم كسائق».',
      ],
      clarifyingQuestion: 'أي خيار تقصد: (أ) باص/مقعد مشترك، (ب) مشوار فردي، أم (ج) استفسار تعليمي/تسعيرة؟',
      groundedSourceNote: 'نطاق الدور: زائر — تخمين منضبط بدون تنفيذ أو حجز وهمي.',
      freshness: context.isOnline ? 'localCache' : 'liveUnavailable',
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
        ? `(أ) باص / مقعد مشترك الآن (${routeLabel}) — اكتب «هل يوجد باص ${routeLabel} الآن؟» أو افتح «خريطة الباصات».`
        : '(أ) باص / مقعد مشترك الآن — اكتب مثلاً: «هل يوجد باص من المعلا إلى التواهي الآن؟».'
    );
  } else {
    optionsList.push(
      '(أ) باص / مقعد مشترك الآن — من «خريطة الباصات» أو بطلب «احجز مقعد مشترك».'
    );
  }
  optionsList.push(
    originAreaName && destinationAreaName
      ? `(ب) مشوار فردي (${originAreaName} ← ${destinationAreaName}) — اكتب «احجز لي من ${originAreaName} إلى ${destinationAreaName}» لتجهيز بطاقة تأكيد.`
      : destinationAreaName
      ? `(ب) مشوار فردي إلى ${destinationAreaName} — حدد الانطلاق (مثال: «احجز لي من كريتر إلى ${destinationAreaName}»).`
      : '(ب) مشوار فردي — حدد الانطلاق والوجهة (مثال: «احجز لي من كريتر إلى المنصورة»).'
  );
  optionsList.push(
    originAreaName && destinationAreaName
      ? `(ج) استفسار تعليمي / تسعيرة — اكتب «كم السعر من ${originAreaName} إلى ${destinationAreaName}؟».`
      : '(ج) استفسار تعليمي / تسعيرة — اكتب «كم السعر من [منطقة] إلى [منطقة]؟» أو «كيف أحجز؟».'
  );

  return {
    title: routeLabel ? `توضيح قصدك بخصوص «${routeLabel}»` : 'توضيح قصدك (دون حجز وهمي)',
    replyText: `${areaHint} اختر الاحتمال الأقرب لطلبك. ${liveReadDisclosure}`,
    bullets: optionsList,
    clarifyingQuestion: 'هل تقصد: (أ) باص/مقعد مشترك الآن، (ب) مشوار فردي، أم (ج) استفسار تعليمي/تسعيرة؟',
    groundedSourceNote: 'تخمين منضبط: لم يُنشأ أي حجز أو تخمين سعر غير موثق.',
    freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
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
          'اسأل عن: ماذا تعرف، تقديم كسائق، شروط السائق، الباصات والمقاعد المشتركة، الحجز الفردي، العمل دون نت، أو بطاقات التأكيد.',
          'سجّل دخولك للوصول إلى الحجز الفعلي والمحادثات والإشعارات وبيانات حسابك.',
        ]
      : audience === 'driver'
      ? [
          'جرّب الأزرار السريعة: «حالة التوفر»، «طلبات المقاعد»، «تسعيرتي»، أو «حالة التوثيق».',
          'لتحديث بياناتك اكتب مثلاً: «خليني متاح» أو «عدّل سعري إلى 2000» (عبر بطاقة تأكيد صريحة).',
        ]
      : audience === 'admin'
      ? [
          'جرّب الأزرار السريعة: «ملخص الطلبات»، «إحصائيات التشغيل»، «ما صلاحياتي؟»، أو «بطاقات التأكيد».',
          'رفض تنفيذ الحجوزات لا يمنع عرض الملخصات والمعلومات المسموحة لدورك.',
        ]
      : [
          'جرّب الأزرار السريعة: «كم السعر؟»، «باص إلى التواهي؟»، «تقديم كسائق»، أو «طلباتي الحالية».',
          'لطلب حجز رحلة اكتب مثلاً: «احجز لي من كريتر إلى المنصورة» (لن يُرسل الطلب إلا بعد نقرة «تأكيد التنفيذ»).',
        ];

  return {
    title: !options.isOnline
      ? 'نقص اتصال — قراءة محلية فقط'
      : 'وضع المساعد المحلي — اختر طلبك بوضوح',
    replyText: `${connectivityNote} اكتب طلبك باختصار أو اضغط «ماذا تعرف؟».`,
    bullets,
    groundedSourceNote: !options.isOnline
      ? 'الوضع غير المتصل: ملخص جلسة محلي فقط دون تخمين أو تنفيذ.'
      : options.isFallbackMode
      ? 'الوضع البديل النشط: الكتابة والإملاء والأدوات المحلية دون بث صوتي مباشر.'
      : 'لا يتم اختلاق أي إجابة غير مسندة بسياق الحساب النشط.',
    freshness: !options.isOnline ? 'liveUnavailable' : 'localCache',
  };
}

/**
 * Answers informational/how-to questions about Ala Wayn's features using the
 * structured knowledge base with Arabic + Yemeni/Adeni scoring.
 */
export function matchAppGuideTopic(
  normText: string,
  context: ScopedAssistantContext
): GuideTopicReply | null {
  const audience = resolveAssistantAudience(context);
  const hits = searchKnowledgeBase(normText, audience);
  if (hits.length === 0) return null;

  const top = hits[0];
  if (top.entry.id === 'capabilities_overview') {
    return buildRoleHelpReply(context);
  }
  return formatKnowledgeEntryReply(top.entry, context);
}
