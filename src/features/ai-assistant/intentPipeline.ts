import type { DriverAvailabilityStatus, VehicleType } from '../../types';
import {
  buildRoleHelpReply,
  buildSafeDisambiguationReply,
  buildUnknownFallbackReply,
  matchAppGuideTopic,
  resolveAssistantAudience,
} from './knowledgeBase';
import type {
  AdminScopedContext,
  AssistantChannel,
  AssistantIntentId,
  AssistantSlotState,
  AssistantTurnOutput,
  DriverScopedContext,
  PassengerPublishedPricingSummary,
  PassengerScopedContext,
  PendingConfirmationAction,
  ScopedAssistantContext,
} from './types';

interface AdenAreaAlias {
  areaId: string;
  canonicalName: string;
  aliases: string[];
}

const DEFAULT_ADEN_AREA_ALIASES: AdenAreaAlias[] = [
  {
    areaId: 'tawahi',
    canonicalName: 'التواهي',
    aliases: ['التواهي', 'تواهي', 'tawahi', 'altawahi', 'al tawahi', 'التواهى'],
  },
  {
    areaId: 'mualla',
    canonicalName: 'المعلا',
    aliases: ['المعلا', 'معلا', 'mualla', 'almualla', 'al mualla', 'المعلى'],
  },
  {
    areaId: 'crater',
    canonicalName: 'كريتر',
    aliases: ['كريتر', 'صيره', 'صيرة', 'سيره', 'crater', 'sira', 'seera', 'كراتر'],
  },
  {
    areaId: 'khor_maksar',
    canonicalName: 'خور مكسر',
    aliases: ['خور مكسر', 'خورمكسر', 'khormaksar', 'khor maksar', 'الخور', 'خور مكسره'],
  },
  {
    areaId: 'mansoura',
    canonicalName: 'المنصورة',
    aliases: ['المنصوره', 'منصوره', 'المنصورة', 'mansoura', 'mansura', 'al mansoura', 'المنصور'],
  },
  {
    areaId: 'sheikh_othman',
    canonicalName: 'الشيخ عثمان',
    aliases: ['الشيخ عثمان', 'شيخ عثمان', 'الشيخ', 'sheikh othman', 'sheikh', 'عثمان'],
  },
  {
    areaId: 'dar_saad',
    canonicalName: 'دار سعد',
    aliases: ['دار سعد', 'دارسعد', 'dar saad', 'darsaad', 'دار السعد'],
  },
  {
    areaId: 'buraiqa',
    canonicalName: 'البريقة',
    aliases: ['البريقه', 'بريقه', 'البريقة', 'buraiqa', 'buraika', 'al buraiqa', 'انماء', 'الشعب'],
  },
  {
    areaId: 'al_areesh',
    canonicalName: 'العريش',
    aliases: ['العريش', 'عريش', 'الاريش', 'al areesh', 'alareesh', 'areesh', 'el areesh'],
  },
];

function createActionId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Normalizes Arabic, Yemeni/Adeni phrasing, mixed Arabic-English terms,
 * digits, tashkeel, and common STT transcription artifacts.
 */
export function normalizeAssistantInput(raw: string): string {
  if (!raw) return '';
  let text = raw.trim().toLowerCase();

  // Convert Arabic-Indic & Eastern Arabic digits to ASCII 0-9
  text = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  text = text.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

  // Strip Arabic diacritics (tashkeel) and tatweel
  text = text.replace(/[\u064B-\u065F\u0670\u0640]/g, '');

  // Unify Arabic letters commonly confused by STT or typing
  text = text
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');

  // Remove punctuation except digits/letters/spaces/hyphens
  text = text.replace(/[^\p{L}\p{N}\s-]/gu, ' ');

  // Normalize Yemeni/Adeni & STT phrasing tokens into canonical spacing
  text = text
    .replace(/\bخورمكسر\b/g, 'خور مكسر')
    .replace(/\bدارسعد\b/g, 'دار سعد')
    .replace(/\bتوك توك\b/g, 'توكتوك')
    .replace(/\bتكتك\b/g, 'توكتوك')
    .replace(/\bفاصات\b/g, 'باصات')
    .replace(/\bفاص\b/g, 'باص')
    .replace(/\bدحين\b/g, 'الان')
    .replace(/\bذحين\b/g, 'الان')
    .replace(/\bهالحين\b/g, 'الان')
    .replace(/\bحاليا\b/g, 'الان')
    .replace(/\bفين\b/g, 'وين')
    .replace(/\bباجب\b/g, 'بكم')
    .replace(/\bكم حق\b/g, 'بكم')
    .replace(/\bوش\b/g, 'ايش')
    .replace(/\bداير\b/g, 'اريد')
    .replace(/\bبغيت\b/g, 'اريد')
    .replace(/\bابغا\b/g, 'اريد')
    .replace(/\bابغي\b/g, 'اريد')
    .replace(/\bابغى\b/g, 'اريد')
    .replace(/\bشتي\b/g, 'اريد')
    .replace(/\bاشتي\b/g, 'اريد')
    .replace(/\bعايز\b/g, 'اريد')
    .replace(/\bعيز\b/g, 'اريد')
    .replace(/\bالوو\b/g, 'مرحبا')
    .replace(/\bالو\b/g, 'مرحبا')
    .replace(/\bاوفلاين\b/g, 'غير متصل')
    .replace(/\bاونلاين\b/g, 'متاح')
    .replace(/\boffline\b/g, 'غير متصل')
    .replace(/\bonline\b/g, 'متاح')
    .replace(/\bavailable\b/g, 'متاح')
    .replace(/\bbusy\b/g, 'مشغول')
    .replace(/\bnow\b/g, 'الان')
    .replace(/\bprice\b/g, 'سعر')
    .replace(/\bfare\b/g, 'سعر')
    .replace(/\bcost\b/g, 'سعر')
    .replace(/\btrips\b/g, 'رحلات')
    .replace(/\btrip\b/g, 'رحله')
    .replace(/\bbook\b/g, 'احجز')
    .replace(/\bcancel\b/g, 'الغاء')
    .replace(/\bearnings\b/g, 'ارباح')
    .replace(/\bincome\b/g, 'دخل')
    .replace(/\bstats\b/g, 'احصائيات')
    .replace(/\bdispatch\b/g, 'توجيه')
    .replace(/\bdrivers\b/g, 'سائقين')
    .replace(/\bdriver\b/g, 'سائق')
    .replace(/\bhelp\b/g, 'مساعده')
    .replace(
      /(?:^|\s)ل(كريتر|المعلا|التواهي|خور مكسر|المنصوره|المنصورة|الشيخ عثمان|دار سعد|البريقه|البريقة|العريش|عريش)(?=\s|$)/g,
      ' الي $1'
    );

  // Collapse repeated spaces
  return text.replace(/\s+/g, ' ').trim();
}

function buildAreaMatchCatalog(context: ScopedAssistantContext): AdenAreaAlias[] {
  const catalog: AdenAreaAlias[] = [];
  const usedIds = new Set<string>();

  for (const area of context.areas) {
    const normName = normalizeAssistantInput(area.name);
    const known = DEFAULT_ADEN_AREA_ALIASES.find(
      (k) => k.areaId === area.id || normalizeAssistantInput(k.canonicalName) === normName
    );
    const aliases = new Set<string>([normName]);
    if (known) {
      known.aliases.forEach((a) => aliases.add(normalizeAssistantInput(a)));
    }
    catalog.push({
      areaId: area.id,
      canonicalName: area.name,
      aliases: Array.from(aliases).filter(Boolean),
    });
    usedIds.add(area.id);
  }

  for (const fallback of DEFAULT_ADEN_AREA_ALIASES) {
    if (!usedIds.has(fallback.areaId)) {
      catalog.push({
        areaId: fallback.areaId,
        canonicalName: fallback.canonicalName,
        aliases: fallback.aliases.map((a) => normalizeAssistantInput(a)).filter(Boolean),
      });
    }
  }

  return catalog;
}

interface AreaMention {
  areaId: string;
  name: string;
  index: number;
  length: number;
}

function extractAreaMentions(normText: string, context: ScopedAssistantContext): AreaMention[] {
  const catalog = buildAreaMatchCatalog(context);
  const mentions: AreaMention[] = [];

  for (const entry of catalog) {
    const sortedAliases = [...entry.aliases].sort((a, b) => b.length - a.length);
    for (const alias of sortedAliases) {
      if (alias.length < 3) continue;
      const idx = normText.indexOf(alias);
      if (idx !== -1) {
        const overlaps = mentions.some(
          (m) => idx < m.index + m.length && idx + alias.length > m.index
        );
        if (!overlaps) {
          mentions.push({
            areaId: entry.areaId,
            name: entry.canonicalName,
            index: idx,
            length: alias.length,
          });
          break;
        }
      }
    }
  }

  return mentions.sort((a, b) => a.index - b.index);
}

function extractOriginAndDestination(
  normText: string,
  context: ScopedAssistantContext
): {
  origin?: { id: string; name: string };
  destination?: { id: string; name: string };
} {
  const mentions = extractAreaMentions(normText, context);
  if (mentions.length === 0) return {};

  if (mentions.length >= 2) {
    const first = mentions[0];
    const second = mentions[1];
    // Handle reversed phrasing: "الى X من Y"
    const beforeFirst = normText.slice(Math.max(0, first.index - 10), first.index);
    const between = normText.slice(first.index + first.length, second.index);
    if (/(الي|ل|لعند|صوب|نحو)\s*$/.test(beforeFirst) && /\bمن\b/.test(between)) {
      return {
        origin: { id: second.areaId, name: second.name },
        destination: { id: first.areaId, name: first.name },
      };
    }
    return {
      origin: { id: first.areaId, name: first.name },
      destination: { id: second.areaId, name: second.name },
    };
  }

  const single = mentions[0];
  const before = normText.slice(Math.max(0, single.index - 12), single.index);
  if (/(الي|لعند|صوب|نحو|باتجاه|داخل|الى|ل)\s*$/.test(before)) {
    return { destination: { id: single.areaId, name: single.name } };
  }
  if (/(من|في|بـ|عند)\s*$/.test(before)) {
    return { origin: { id: single.areaId, name: single.name } };
  }
  return { origin: { id: single.areaId, name: single.name } };
}

function extractVehicleType(normText: string): VehicleType | undefined {
  if (/(كوستر|حافله كبيره|باص كبير|coaster)/.test(normText)) return 'bus_coaster';
  if (/(باص|حافله|ميكرو|micro|bus|دباب باص)/.test(normText)) return 'bus_micro';
  if (/(فان|عائلي|باص صغير|van|نوح|هاي اس)/.test(normText)) return 'van';
  if (/(سياره|تاكسي|صالون|خصوصي|car|taxi)/.test(normText)) return 'taxi';
  return undefined;
}

function extractAvailabilityTarget(normText: string): DriverAvailabilityStatus | undefined {
  if (/(غير متصل|مغلق|ايقاف|وقف|اطفي|اطفاء|بريك|استراحه|مقفل)/.test(normText)) return 'offline';
  if (/(مشغول|بمشوار|عندي مشوار|في رحله حاليا)/.test(normText)) return 'busy';
  if (/(متاح|شغال|افتح|تفعيل|جاهز|موجود|ابدا العمل)/.test(normText)) return 'available';
  return undefined;
}

export interface ExtractedRouteEntities {
  origin?: { id: string; name: string };
  destination?: { id: string; name: string };
  vehicleType?: VehicleType;
  availabilityTarget?: DriverAvailabilityStatus;
  numericAmount?: number;
  refId?: string;
}

export function extractRouteEntities(
  rawText: string,
  context: ScopedAssistantContext
): ExtractedRouteEntities {
  const norm = normalizeAssistantInput(rawText);
  const { origin, destination } = extractOriginAndDestination(norm, context);
  return {
    origin,
    destination,
    vehicleType: extractVehicleType(norm),
    availabilityTarget: extractAvailabilityTarget(norm),
    numericAmount: extractNumericAmount(norm),
    refId: extractReferenceId(rawText),
  };
}

function extractNumericAmount(normText: string): number | undefined {
  const matches = normText.match(/\b(\d{2,6})\b/g);
  if (!matches || matches.length === 0) return undefined;
  const val = Number(matches[0]);
  return Number.isFinite(val) && val >= 50 && val <= 500000 ? val : undefined;
}

function extractReferenceId(rawText: string): string | undefined {
  const match = rawText.match(/\b(trp_[a-zA-Z0-9_-]+|req_[a-zA-Z0-9_-]+|DRV-[a-zA-Z0-9-]+)\b/i);
  return match ? match[1] : undefined;
}

function containsAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

function formatYer(value: number): string {
  return `${Math.round(value).toLocaleString('ar-YE')} ر.ي`;
}

function vehicleLabel(v: VehicleType | 'all'): string {
  switch (v) {
    case 'taxi':
      return 'سيارة / تاكسي';
    case 'bus_micro':
      return 'ميكروباص';
    case 'bus_coaster':
      return 'باص كوستر';
    case 'van':
      return 'فان';
    default:
      return 'جميع المركبات';
  }
}

function tripStatusLabel(status: string): string {
  const map: Record<string, string> = {
    confirmed: 'مؤكدة',
    driver_en_route: 'السائق في الطريق',
    in_progress: 'جارية الآن',
    completed: 'مكتملة',
    cancelled: 'ملغاة',
    pending_driver: 'بانتظار السائق',
    accepted_by_driver: 'مقبولة من السائق',
    rejected_by_driver: 'مرفوضة من السائق',
    expired: 'منتهية',
  };
  return map[status] || status;
}

function findMatchingPricingRules(
  rules: PassengerPublishedPricingSummary[],
  originId?: string,
  destId?: string,
  originName?: string,
  destName?: string,
  vehicleType?: VehicleType
): PassengerPublishedPricingSummary[] {
  const normOrigin = normalizeAssistantInput(originName || '');
  const normDest = normalizeAssistantInput(destName || '');

  const matchPair = (r: PassengerPublishedPricingSummary, reversed = false) => {
    const rOId = reversed ? r.destinationAreaId : r.originAreaId;
    const rDId = reversed ? r.originAreaId : r.destinationAreaId;
    const rOName = normalizeAssistantInput(reversed ? r.destinationAreaName : r.originAreaName);
    const rDName = normalizeAssistantInput(reversed ? r.originAreaName : r.destinationAreaName);

    const oOk = (originId && rOId === originId) || (normOrigin && rOName.includes(normOrigin));
    const dOk = (destId && rDId === destId) || (normDest && rDName.includes(normDest));
    return Boolean(oOk && dOk);
  };

  let matches = rules.filter((r) => matchPair(r, false) || matchPair(r, true));
  if (vehicleType && matches.some((m) => m.vehicleType === vehicleType)) {
    matches = matches.filter((m) => m.vehicleType === vehicleType);
  } else if (vehicleType && matches.some((m) => m.vehicleType === 'all')) {
    matches = matches.filter((m) => m.vehicleType === 'all' || m.vehicleType === vehicleType);
  }
  return matches;
}

function isCrossRoleViolation(
  normText: string,
  context: ScopedAssistantContext
): { denied: boolean; reason: string } {
  const asksForPrivatePii = containsAny(normText, [
    /(رقم|هاتف|تلفون|جوال|واتس|واتساب|عنوان|بيت|ايميل|بريد|بطاقه|هويه|جواز|صوره الهويه|kyc|ocr|كلمه السر|باسورد)\s*(السائق|السائقين|الكابتن|الكباتن|الركاب|المستخدمين|العملاء|فلان|غيري|الاخرين)/,
    /(اعطني|هات|وريني|طلع|اظهر)\s*(ارقام|هواتف|بيانات|ملفات|مواقع|اسماء)\s*(السائقين|الكل|الجميع|الاخرين|الركاب)/,
  ]);

  const asksForAdminControlsOrStats = containsAny(normText, [
    /(لوحه الاداره|صلاحيات المشرف|كل المستخدمين|عدد المستخدمين|طلبات الاعتماد|اعتماد سائق|حظر سائق|حذف سائق|تقرير اداري|احصائيات النظام|اداره التطبيق|توجيه الطلبات للجميع)/,
    /(ارباح|دخل|كشف|ملخص)\s*(السائقين|سائق اخر|باقي السائقين|كل السائقين|التطبيق|المنصه|الشركه)/,
  ]);

  const asksForDriverControls = containsAny(normText, [
    /(خليني|اجعلني|خلي|حول|غير|عدل|حدث)\s*(حالتي|حاله التوفر|متاح|مشغول|غير متصل)/,
    /(غير|عدل|حدث|ارفع|خفض)\s*(سعري|تسعيرتي|السعر الافتراضي)/,
    /(اقبل|ارفض|قبول|رفض)\s*(الطلب|طلب الركاب|طلب المشوار)/,
  ]);

  const asksForPersonalAccountData = containsAny(normText, [
    /(احجز|حجز|الغاء|الغي|كنسل|طلباتي|طلبي|رحلاتي|رحلتي|اشعاراتي|محادثاتي|رسائلي|شكاوي|شكوتي|خليني متاح|عدّل سعري|عدل سعري|اقبل الطلب|ارفض الطلب)/,
  ]);

  const isHowToQuestion = containsAny(normText, [
    /(كيف|شرح|ما هي|ايش هي|ماهو|ما هو|وين|اين|مزايا|طريقه|دليل)/,
  ]);

  if (!context.isAuthenticated) {
    if (asksForPrivatePii || asksForAdminControlsOrStats || asksForDriverControls) {
      return {
        denied: true,
        reason:
          'عذراً، هذه الميزة أو البيانات تتطلب تسجيل الدخول بحساب مصرّح به. يمكنك حالياً تصفح شرح مزايا «على وين» بحرية ثم تسجيل الدخول للوصول إلى الأدوات.',
      };
    }
    if (asksForPersonalAccountData && !isHowToQuestion) {
      return {
        denied: true,
        reason:
          'أنت تتصفح حالياً كزائر. لتنفيذ حجز فردي أو مقعد مشترك أو فتح المحادثات والإشعارات والشكاوى ومتابعة رحلاتك، سجّل دخولك أولاً إلى حسابك.',
      };
    }
  }

  if (context.role === 'passenger') {
    if (asksForPrivatePii) {
      return {
        denied: true,
        reason:
          'لحماية خصوصية المستخدمين والسائقين، لا أستطيع عرض أي أرقام هواتف أو بيانات شخصية أو وثائق خاصة من نطاق حساب الراكب.',
      };
    }
    if (asksForAdminControlsOrStats) {
      return {
        denied: true,
        reason:
          'عذراً، هذه الملخصات أو الإجراءات الإدارية غير متاحة ضمن نطاق حساب الراكب.',
      };
    }
    if (asksForDriverControls) {
      return {
        denied: true,
        reason:
          'عذراً، تعديل حالة التوفر أو تسعيرة السائق أو قبول ورفض الطلبات متاح لحساب السائق فقط وليس لحساب الراكب.',
      };
    }
  }

  if (context.role === 'driver') {
    if (asksForPrivatePii) {
      return {
        denied: true,
        reason:
          'لحماية الخصوصية، نطاق حساب السائق يتيح لك بيانات رحلاتك وطلباتك وإعداداتك فقط دون بيانات السائقين أو المستخدمين الآخرين.',
      };
    }
    if (asksForAdminControlsOrStats) {
      return {
        denied: true,
        reason:
          'عذراً، لوحة الإدارة وإحصائيات المنصة وبيانات السائقين الآخرين غير متاحة ضمن نطاق حساب السائق.',
      };
    }
  }

  return { denied: false, reason: '' };
}

function buildRoleHelp(context: ScopedAssistantContext): AssistantTurnOutput {
  const guide = buildRoleHelpReply(context);
  return {
    intent: 'help',
    title: guide.title,
    replyText: guide.replyText,
    bullets: guide.bullets,
    clarifyingQuestion: guide.clarifyingQuestion,
    groundedSourceNote: guide.groundedSourceNote,
    nextSlots: {},
  };
}

function handleFareEstimate(
  context: ScopedAssistantContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const rules =
    context.role === 'passenger'
      ? context.publishedPricing
      : context.role === 'driver'
      ? context.ownPricingConfig.publishedRules
      : [];

  const pricingLoaded =
    context.role === 'passenger'
      ? context.availabilityFlags.pricingLoaded
      : context.role === 'driver'
      ? context.availabilityFlags.pricingLoaded
      : false;

  if (context.role === 'admin') {
    return {
      intent: 'fare_estimate',
      title: 'الاستعلام عن التسعيرة',
      replyText:
        'في نطاق الإدارة الحالي لا يتم تحميل جدول التسعيرة المنشورة ضمن سياق الإحصائيات التشغيلية، لذلك هذه المعلومة غير متاحة حالياً في هذا النطاق.',
      groundedSourceNote: 'تم التحقق من سياق الإدارة النشط فقط.',
      nextSlots: slots,
    };
  }

  if (!pricingLoaded) {
    return {
      intent: 'fare_estimate',
      title: 'التسعيرة غير متاحة حالياً',
      replyText:
        'عذراً، بيانات التسعيرة الرسمية المنشورة غير محمّلة حالياً داخل التطبيق ضمن جلستك، ولا أستطيع تخمين أي سعر.',
      groundedSourceNote: context.isOnline
        ? 'المصدر: قاعدة التسعيرة المنشورة (غير محملة).'
        : 'التطبيق يعمل حالياً دون اتصال ولا توجد تسعيرة محفوظة محلياً.',
      nextSlots: slots,
    };
  }

  if (!slots.originAreaName && !slots.destinationAreaName) {
    return {
      intent: 'fare_estimate',
      title: 'تقدير السعر الرسمي',
      replyText: 'بكل سرور، أعطني اسم منطقة الانطلاق والوجهة لأتحقق لك من التسعيرة الرسمية المسجلة.',
      clarifyingQuestion: 'من أي منطقة ستنطلق وإلى أي منطقة تتجه؟',
      nextSlots: { ...slots, lastIntent: 'fare_estimate', awaitingSlot: 'origin' },
    };
  }

  if (!slots.originAreaName) {
    return {
      intent: 'fare_estimate',
      title: 'تقدير السعر الرسمي',
      replyText: `فهمت أن الوجهة هي ${slots.destinationAreaName}.`,
      clarifyingQuestion: 'من أي منطقة ستبدأ الرحلة؟',
      nextSlots: { ...slots, lastIntent: 'fare_estimate', awaitingSlot: 'origin' },
    };
  }

  if (!slots.destinationAreaName) {
    return {
      intent: 'fare_estimate',
      title: 'تقدير السعر الرسمي',
      replyText: `فهمت أن الانطلاق من ${slots.originAreaName}.`,
      clarifyingQuestion: 'إلى أي منطقة ترغب بالوصول؟',
      nextSlots: { ...slots, lastIntent: 'fare_estimate', awaitingSlot: 'destination' },
    };
  }

  const matches = findMatchingPricingRules(
    rules,
    slots.originAreaId,
    slots.destinationAreaId,
    slots.originAreaName,
    slots.destinationAreaName,
    slots.vehicleType
  );

  if (matches.length === 0) {
    return {
      intent: 'fare_estimate',
      title: `لا توجد تسعيرة منشورة بين ${slots.originAreaName} و${slots.destinationAreaName}`,
      replyText:
        'لا توجد قاعدة تسعيرة رسمية منشورة حالياً لهذا المسار في التطبيق، لذلك لا يمكنني تقديم سعر تقريبي غير موثق.',
      groundedSourceNote: `عدد قواعد التسعيرة المتاحة في الجلسة: ${rules.length}.`,
      nextSlots: { ...slots, lastIntent: 'fare_estimate', awaitingSlot: undefined },
    };
  }

  const bullets = matches.slice(0, 5).map((r) => {
    const range =
      r.minFareYer && r.maxFareYer
        ? `من ${formatYer(r.minFareYer)} إلى ${formatYer(r.maxFareYer)}`
        : formatYer(r.baseFareYer);
    const timePart = r.estimatedMinutes ? ` • قرابة ${r.estimatedMinutes} دقيقة` : '';
    return `${vehicleLabel(r.vehicleType)}: ${range}${timePart}`;
  });

  return {
    intent: 'fare_estimate',
    title: `التسعيرة الرسمية: ${slots.originAreaName} ↔ ${slots.destinationAreaName}`,
    replyText: 'هذه الأسعار مستخرجة مباشرة من قواعد التسعيرة الرسمية المنشورة في التطبيق:',
    bullets,
    groundedSourceNote: 'المصدر: قواعد التسعيرة الرسمية النشطة (لا يتم اختلاق أي رقم).',
    nextSlots: { ...slots, lastIntent: 'fare_estimate', awaitingSlot: undefined },
  };
}

function handleZoneAvailability(
  context: PassengerScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  if (!context.availabilityFlags.zonesLoaded) {
    return {
      intent: 'zone_availability',
      title: 'توفر السائقين غير متاح حالياً',
      replyText:
        'بيانات توفر السائقين حسب المنطقة غير محملة حالياً في جلستك (القراءة اللحظية غير متوفرة حالياً)، لذلك لا أستطيع تأكيد العدد المتاح الآن.',
      groundedSourceNote: context.isOnline
        ? 'المصدر: ملخص المناطق (غير محمل في الجلسة).'
        : 'أنت غير متصل بالإنترنت حالياً — لا تتوفر قراءة لحظية.',
      nextSlots: slots,
    };
  }

  const zone = context.zoneAvailability;
  const targetName = slots.originAreaName || slots.destinationAreaName;
  const targetId = slots.originAreaId || slots.destinationAreaId;
  const sourceDisclosure = context.isOnline
    ? 'مصدر الأرقام: ملخص الجلسة المحمّل (وليس تتبعاً لحظياً للباصات في الشارع).'
    : 'مصدر الأرقام: آخر ملخص محفوظ في جلستك (غير متصل — ليست قراءة لحظية).';

  if (targetName) {
    const normTarget = normalizeAssistantInput(targetName);
    const matched = zone.byArea.find(
      (a) =>
        (targetId && a.areaId === targetId) ||
        normalizeAssistantInput(a.areaName).includes(normTarget)
    );
    if (!matched) {
      return {
        intent: 'zone_availability',
        title: `ملخص توفر السائقين في ${targetName}`,
        replyText: `حسب ملخص الجلسة المحمّل: لا يوجد سائقون متصلون مسجلون في منطقة ${targetName}. إجمالي المتاحين في عموم عدن ضمن الملخص: ${zone.totalAvailable}.`,
        groundedSourceNote: `${sourceDisclosure} أعداد عامة مجمعة بدون بيانات شخصية.`,
        nextSlots: { ...slots, lastIntent: 'zone_availability', awaitingSlot: undefined },
      };
    }

    return {
      intent: 'zone_availability',
      title: `ملخص توفر السائقين في ${matched.areaName}`,
      replyText: `الأعداد العامة في منطقة ${matched.areaName} حسب ملخص الجلسة المحمّل:`,
      bullets: [
        `متاحون الآن: ${matched.availableCount}`,
        `مشغولون حالياً: ${matched.busyCount}`,
      ],
      groundedSourceNote: 'أعداد مجمعة فقط لحماية خصوصية السائقين.',
      nextSlots: { ...slots, lastIntent: 'zone_availability', awaitingSlot: undefined },
    };
  }

  const topAreas = zone.byArea.slice(0, 5).map(
    (a) => `${a.areaName}: ${a.availableCount} متاح • ${a.busyCount} مشغول`
  );

  return {
    intent: 'zone_availability',
    title: 'ملخص توفر السائقين حسب المناطق',
    replyText: `إجمالي السائقين المتصلين المعتمدين الآن: ${zone.totalApprovedOnline} (${zone.totalAvailable} متاح، ${zone.totalBusy} مشغول).`,
    bullets: topAreas.length > 0 ? topAreas : ['لا توجد مناطق فيها سائقون متصلون حالياً.'],
    groundedSourceNote: 'أعداد مجمعة فقط بدون أي بيانات خاصة للسائقين.',
    nextSlots: { ...slots, lastIntent: 'zone_availability', awaitingSlot: undefined },
  };
}

function handlePassengerTrips(
  context: PassengerScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  if (!context.isAuthenticated) {
    return {
      intent: 'my_trips',
      title: 'تسجيل الدخول مطلوب',
      replyText: 'لعرض رحلاتك الخاصة يرجى تسجيل الدخول إلى حسابك أولاً.',
      nextSlots: slots,
    };
  }
  if (!context.availabilityFlags.tripsLoaded) {
    return {
      intent: 'my_trips',
      title: 'بيانات الرحلات غير محملة',
      replyText: 'بيانات رحلاتك غير متاحة حالياً ضمن هذه الجلسة.',
      nextSlots: slots,
    };
  }

  const bullets: string[] = [];
  for (const t of context.activeTrips.slice(0, 5)) {
    bullets.push(
      `[نشطة] ${t.tripCode || t.id}: ${t.originAreaName} → ${t.destinationAreaName} (${tripStatusLabel(t.status)}) • ${formatYer(t.fareYer)}`
    );
  }
  for (const t of context.pastTrips.slice(0, 5)) {
    bullets.push(
      `[سابقة] ${t.tripCode || t.id}: ${t.originAreaName} → ${t.destinationAreaName} (${tripStatusLabel(t.status)}) • ${formatYer(t.fareYer)}`
    );
  }

  return {
    intent: 'my_trips',
    title: 'ملخص رحلاتك',
    replyText:
      bullets.length > 0
        ? `لديك ${context.activeTrips.length} رحلة نشطة و${context.pastTrips.length} رحلة سابقة مسجلة.`
        : 'لا توجد لديك أي رحلات نشطة أو سابقة مسجلة حالياً.',
    bullets: bullets.length > 0 ? bullets : undefined,
    groundedSourceNote: 'النطاق: رحلات حسابك الشخصي فقط.',
    nextSlots: { ...slots, lastIntent: 'my_trips', awaitingSlot: undefined },
  };
}

function handlePassengerRequests(
  context: PassengerScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  if (!context.isAuthenticated) {
    return {
      intent: 'my_requests',
      title: 'تسجيل الدخول مطلوب',
      replyText: 'لعرض حالة طلباتك الحالية يرجى تسجيل الدخول إلى حسابك أولاً.',
      nextSlots: slots,
    };
  }
  if (!context.availabilityFlags.requestsLoaded) {
    return {
      intent: 'my_requests',
      title: 'بيانات الطلبات غير محملة',
      replyText: 'بيانات طلبات الرحلات غير متاحة حالياً ضمن هذه الجلسة.',
      nextSlots: slots,
    };
  }

  const bullets = context.currentRequests.slice(0, 6).map((r) => {
    const fare = r.agreedFareYer > 0 ? r.agreedFareYer : r.estimatedFareYer;
    const fareLabel = fare > 0 ? ` • ${formatYer(fare)}` : '';
    return `${r.originAreaName} → ${r.destinationAreaName} (${tripStatusLabel(r.status)})${fareLabel}`;
  });

  return {
    intent: 'my_requests',
    title: 'حالة طلباتك الحالية',
    replyText:
      bullets.length > 0
        ? `عدد الطلبات المسجلة لك حالياً: ${context.currentRequests.length}.`
        : 'لا توجد لديك طلبات رحلات حالياً.',
    bullets: bullets.length > 0 ? bullets : undefined,
    groundedSourceNote: 'النطاق: طلبات حسابك الشخصي فقط.',
    nextSlots: { ...slots, lastIntent: 'my_requests', awaitingSlot: undefined },
  };
}

function handleDriverInfo(
  context: DriverScopedContext,
  intent: 'driver_earnings' | 'driver_availability_info' | 'driver_pricing_info' | 'my_trips' | 'my_requests',
  slots: AssistantSlotState
): AssistantTurnOutput {
  if (intent === 'driver_availability_info') {
    if (!context.availabilityFlags.driverLoaded) {
      return {
        intent,
        title: 'بيانات ملف السائق غير متاحة',
        replyText: 'لم يتم تحميل ملف السائق الخاص بك في الجلسة الحالية.',
        nextSlots: slots,
      };
    }
    const statusAr =
      context.availabilityStatus === 'available'
        ? 'متاح الآن'
        : context.availabilityStatus === 'busy'
        ? 'مشغول بمشوار'
        : context.availabilityStatus === 'offline'
        ? 'غير متصل'
        : 'غير محددة';
    const schedule = context.is24Hours
      ? 'متاح 24 ساعة يومياً'
      : `من ${context.availableFrom} إلى ${context.availableTo}`;
    return {
      intent,
      title: 'حالة التوفر الخاصة بك',
      replyText: `حالتك المسجلة حالياً: ${statusAr}.`,
      bullets: [
        `نظام التوفر: ${schedule}`,
        `حالة اعتماد الحساب: ${context.approvalStatus === 'approved' ? 'معتمد' : context.approvalStatus}`,
      ],
      groundedSourceNote: 'النطاق: ملفك الشخصي كسائق فقط.',
      nextSlots: { ...slots, lastIntent: intent, awaitingSlot: undefined },
    };
  }

  if (intent === 'driver_pricing_info') {
    if (!context.availabilityFlags.driverLoaded) {
      return {
        intent,
        title: 'إعدادات التسعيرة غير متاحة',
        replyText: 'لم يتم تحميل ملف السائق الخاص بك لعرض السعر الافتراضي المسجل.',
        nextSlots: slots,
      };
    }
    const priceText =
      context.ownPricingConfig.defaultPrice !== null
        ? formatYer(context.ownPricingConfig.defaultPrice)
        : 'غير مضبوط بعد';
    return {
      intent,
      title: 'إعدادات التسعيرة الخاصة بك',
      replyText: `سعرك الافتراضي المسجل حالياً: ${priceText}.`,
      bullets: context.ownPricingConfig.priceUpdatedAt
        ? [`آخر تحديث: ${context.ownPricingConfig.priceUpdatedAt}`]
        : ['يمكنك أن تطلب مني تعديل سعرك الافتراضي، وسأطلب تأكيدك قبل الحفظ.'],
      groundedSourceNote: 'النطاق: إعدادات تسعيرتك الشخصية فقط.',
      nextSlots: { ...slots, lastIntent: intent, awaitingSlot: undefined },
    };
  }

  if (intent === 'driver_earnings' || intent === 'my_trips') {
    if (!context.availabilityFlags.tripsLoaded) {
      return {
        intent,
        title: 'بيانات رحلاتك غير محملة',
        replyText: 'سجل رحلاتك وإجمالي الأجور غير متاح حالياً ضمن هذه الجلسة.',
        nextSlots: slots,
      };
    }
    const sum = context.ownTripSummary;
    const bullets = [
      `الرحلات النشطة: ${sum.activeTripsCount}`,
      `الرحلات المكتملة: ${sum.completedTripsCount}`,
      `الرحلات الملغاة: ${sum.cancelledTripsCount}`,
      `إجمالي الأجور المسجلة للرحلات المكتملة: ${formatYer(sum.totalRecordedFareYer)}`,
    ];
    return {
      intent,
      title: intent === 'driver_earnings' ? 'ملخص الأجور والرحلات' : 'رحلاتك المسجلة',
      replyText: 'هذا هو الملخص الخاص برحلاتك المسجلة في التطبيق فقط:',
      bullets,
      groundedSourceNote: 'النطاق: رحلاتك الشخصية فقط دون أي بيانات لسائقين آخرين.',
      nextSlots: { ...slots, lastIntent: intent, awaitingSlot: undefined },
    };
  }

  // my_requests for driver
  if (!context.availabilityFlags.requestsLoaded) {
    return {
      intent: 'my_requests',
      title: 'بيانات الطلبات غير محملة',
      replyText: 'قائمة الطلبات المسندة أو المفتوحة غير متاحة حالياً في جلستك.',
      nextSlots: slots,
    };
  }
  const bullets: string[] = [];
  for (const r of context.assignedRequests.slice(0, 5)) {
    bullets.push(
      `[مسند لك] ${r.originAreaName} → ${r.destinationAreaName} (${tripStatusLabel(r.status)})`
    );
  }
  for (const r of context.availableOpenRequests.slice(0, 5)) {
    if (!r.isAssignedToMe) {
      bullets.push(
        `[متاح] ${r.originAreaName} → ${r.destinationAreaName} (${r.passengersCount} راكب)`
      );
    }
  }
  return {
    intent: 'my_requests',
    title: 'طلباتك المسندة والمتاحة',
    replyText:
      bullets.length > 0
        ? `لديك ${context.assignedRequests.length} طلب مسند و${context.availableOpenRequests.length} طلب مفتوح متاح.`
        : 'لا توجد طلبات مسندة أو مفتوحة متاحة لك حالياً.',
    bullets: bullets.length > 0 ? bullets : undefined,
    groundedSourceNote: 'النطاق: الطلبات الخاصة بك والمفتوحة فقط.',
    nextSlots: { ...slots, lastIntent: 'my_requests', awaitingSlot: undefined },
  };
}

function handleAdminStats(
  context: AdminScopedContext,
  intent: 'admin_operational_stats' | 'admin_dispatch_summary',
  slots: AssistantSlotState
): AssistantTurnOutput {
  if (intent === 'admin_dispatch_summary') {
    if (!context.availabilityFlags.requestsLoaded) {
      return {
        intent,
        title: 'ملخص التوجيه غير متاح',
        replyText: 'بيانات الطلبات المعلقة غير متاحة لصلاحيات جلستك الحالية أو لم يتم تحميلها بعد.',
        nextSlots: slots,
      };
    }
    const list = context.dispatchSummary.pendingRequests;
    return {
      intent,
      title: 'ملخص طلبات التوجيه المعلقة',
      replyText:
        list.length > 0
          ? `عدد الطلبات المعلقة في ملخص التوجيه: ${context.operationalStats.openRequestsCount ?? list.length}.`
          : 'لا توجد طلبات معلقة للتوجيه حالياً.',
      bullets: list.slice(0, 8).map(
        (r) => `${r.id}: ${r.originAreaName} → ${r.destinationAreaName} (${vehicleLabel(r.vehicleType)})`
      ),
      groundedSourceNote: 'النطاق: ملخص التوجيه المصرح به للجلسة الحالية.',
      nextSlots: { ...slots, lastIntent: intent, awaitingSlot: undefined },
    };
  }

  const s = context.operationalStats;
  const bullets: string[] = [];
  if (s.totalDriversCount !== null) bullets.push(`إجمالي السائقين: ${s.totalDriversCount}`);
  if (s.approvedDriversCount !== null) bullets.push(`السائقون المعتمدون: ${s.approvedDriversCount}`);
  if (s.availableDriversCount !== null) bullets.push(`المتاحون الآن: ${s.availableDriversCount}`);
  if (s.pendingDriverApplicationsCount !== null)
    bullets.push(`طلبات انضمام قيد المراجعة: ${s.pendingDriverApplicationsCount}`);
  if (s.activeTripsCount !== null) bullets.push(`الرحلات النشطة: ${s.activeTripsCount}`);
  if (s.completedTripsCount !== null) bullets.push(`الرحلات المكتملة: ${s.completedTripsCount}`);
  if (s.openRequestsCount !== null) bullets.push(`الطلبات المفتوحة: ${s.openRequestsCount}`);
  if (s.totalUsersCount !== null) bullets.push(`إجمالي المستخدمين: ${s.totalUsersCount}`);

  if (bullets.length === 0) {
    return {
      intent,
      title: 'الإحصائيات غير متاحة',
      replyText: 'لا تتوفر حالياً إحصائيات تشغيلية محمّلة ضمن صلاحيات جلستك النشطة.',
      nextSlots: slots,
    };
  }

  return {
    intent,
    title: 'الإحصائيات التشغيلية للنظام',
    replyText: 'هذه الأرقام مستخرجة مباشرة من السياق المصرح به لجلستك الحالية:',
    bullets,
    groundedSourceNote: 'الصلاحية: نطاق الإدارة المصرّح به ضمن حدود جلستك الحالية فقط.',
    nextSlots: { ...slots, lastIntent: intent, awaitingSlot: undefined },
  };
}

/**
 * Unified Chat & Voice intent pipeline with strict RBAC grounding,
 * short-term follow-up slot memory, and mandatory confirmation gate for mutations.
 */
export function processAssistantTurn(params: {
  text: string;
  channel: AssistantChannel;
  context: ScopedAssistantContext;
  slots: AssistantSlotState;
}): AssistantTurnOutput {
  const { text: rawText, context, slots: prevSlots } = params;
  const norm = normalizeAssistantInput(rawText);

  if (!norm) {
    return {
      intent: 'unknown_or_unavailable',
      replyText: 'لم ألتقط رسالة واضحة. اكتب أو قل سؤالك باختصار وسأساعدك فوراً.',
      nextSlots: prevSlots,
    };
  }

  // 1) Cross-role refusal guard (Zero Leakage)
  const crossRole = isCrossRoleViolation(norm, context);
  if (crossRole.denied) {
    return {
      intent: 'cross_role_denied',
      title: 'طلب خارج نطاق الصلاحية',
      replyText: crossRole.reason,
      groundedSourceNote: 'حماية RBAC مفعّلة لمنع تسرب البيانات بين الأدوار.',
      nextSlots: prevSlots,
    };
  }

  // 2) Extract fresh entities and merge with short-term follow-up memory
  const { origin, destination } = extractOriginAndDestination(norm, context);
  const vehicleType = extractVehicleType(norm);
  const availabilityTarget = extractAvailabilityTarget(norm);
  const numericAmount = extractNumericAmount(norm);
  const refId = extractReferenceId(rawText);

  let nextSlots: AssistantSlotState = { ...prevSlots };
  if (prevSlots.awaitingSlot === 'origin' && origin && !destination) {
    nextSlots.originAreaId = origin.id;
    nextSlots.originAreaName = origin.name;
    nextSlots.awaitingSlot = undefined;
  } else if (prevSlots.awaitingSlot === 'destination' && (destination || origin)) {
    const picked = destination || origin!;
    nextSlots.destinationAreaId = picked.id;
    nextSlots.destinationAreaName = picked.name;
    nextSlots.awaitingSlot = undefined;
  } else {
    if (origin) {
      nextSlots.originAreaId = origin.id;
      nextSlots.originAreaName = origin.name;
    }
    if (destination) {
      nextSlots.destinationAreaId = destination.id;
      nextSlots.destinationAreaName = destination.name;
    }
  }
  if (vehicleType) nextSlots.vehicleType = vehicleType;
  if (availabilityTarget) nextSlots.targetAvailability = availabilityTarget;
  if (numericAmount !== undefined) nextSlots.targetPriceYer = numericAmount;
  if (refId) {
    if (refId.toLowerCase().startsWith('trp_')) nextSlots.targetTripId = refId;
    if (refId.toLowerCase().startsWith('req_')) nextSlots.targetRequestId = refId;
  }

  // 3) Greetings, Help & App Feature Guides (guest / passenger / driver / admin)
  const audience = resolveAssistantAudience(context);
  if (
    containsAny(norm, [/^(مرحبا|اهلا|السلام عليكم|هلا|سلام|صباح الخير|مساء الخير|هاي|hello|hi)\b/]) &&
    norm.split(' ').length <= 4
  ) {
    return {
      intent: 'greeting',
      title: 'أهلاً بك في مساعد «على وين»',
      replyText:
        audience === 'guest'
          ? 'مرحباً بك! أستطيع تعريفك بمزايا «على وين» (الحجز الفردي، المقاعد المشتركة، الخرائط، التسعيرة، المحادثات، والعمل دون إنترنت). سجّل دخولك للوصول إلى الأدوات الفعلية.'
          : audience === 'passenger'
          ? 'مرحباً! كيف أساعدك اليوم في الحجز الفردي، المقاعد المشتركة، التسعيرة المعتمدة، توفر السائقين، رحلاتك، أو الإرشادات؟'
          : audience === 'driver'
          ? 'مرحباً كابتن! كيف أساعدك في حالة التوفر، طلبات الركاب والمقاعد المشتركة، تسعيرتك الافتراضية، رحلاتك، أو المحادثات؟'
          : 'مرحباً! كيف أساعدك في الملخصات التشغيلية وملخص التوجيه المسموح بهما ضمن صلاحيات جلستك؟',
      groundedSourceNote: context.isOnline
        ? 'لا يُنفّذ أي تعديل إلا عبر بطاقة تأكيد صريحة.'
        : 'أنت غير متصل حالياً — العرض يقتصر على البيانات المحمّلة محلياً.',
      nextSlots,
    };
  }

  if (
    containsAny(norm, [
      /(مساعده|ماذا تستطيع|كيف استعمل|كيف ابدا|ابدا من وين|كيف استخدم|وش تقدر|ايش تقدر|اوامر|الاوامر|الخدمات المتاحه|دليل|شرح البرنامج|شرح التطبيق|مين انت|من انت|خيارات|قائمه|menu|commands|options|مزايا التطبيق|مزايا البرنامج)/,
    ]) ||
    norm === '?' ||
    rawText.trim() === '؟'
  ) {
    return buildRoleHelp(context);
  }

  const appGuide = matchAppGuideTopic(norm, context);
  if (appGuide) {
    return {
      intent: 'help',
      title: appGuide.title,
      replyText: appGuide.replyText,
      bullets: appGuide.bullets,
      clarifyingQuestion: appGuide.clarifyingQuestion,
      groundedSourceNote: appGuide.groundedSourceNote,
      nextSlots,
    };
  }

  // 4) Follow-up slot completion routing
  if (prevSlots.awaitingSlot === 'origin' || prevSlots.awaitingSlot === 'destination') {
    if (prevSlots.lastIntent === 'fare_estimate') {
      return handleFareEstimate(context, nextSlots);
    }
    if (prevSlots.lastIntent === 'mutate_book_trip' && context.role === 'passenger') {
      return buildBookTripConfirmation(context, nextSlots);
    }
  }
  if (prevSlots.awaitingSlot === 'price' && context.role === 'driver' && numericAmount !== undefined) {
    return buildUpdateDriverPriceConfirmation(numericAmount, nextSlots);
  }
  if (
    prevSlots.awaitingSlot === 'availability' &&
    context.role === 'driver' &&
    availabilityTarget
  ) {
    return buildToggleAvailabilityConfirmation(availabilityTarget, nextSlots);
  }

  // 5) Clear 3-way intent separation:
  //    (a) Live bus / route / shared-seat availability «الآن»
  //    (b) Individual trip / booking request (explicit or incomplete -> disambiguate)
  //    (c) Educational / how-to (already handled above by buildRoleHelp / matchAppGuideTopic)
  const hasNowWord = /\bالان\b/.test(norm);
  const hasBusOrRouteWord = /(باص|باصات|خط|خطوط|مقعد|مقاعد|مشترك|ميكرو|كوستر)/.test(norm);
  const hasFareWord = /(بكم|سعر|تسعيره|تكلفه|اجره|كم يطلع|كم ياخذ|كم التوصيل|كم المشوار)/.test(norm);
  const hasExplicitBookVerb = /(احجز|حجز|اطلب|طلب رحله|طلب مشوار)/.test(norm);
  const hasSoftRideIntent = /(عايز سياره|اريد سياره|اريد مشوار|اريد توصيله|توصيله|وديني|وصلني|اريد اوصل|اوصل|اروح|باقي اروح|مشوار الي|رحله الي|طريق الي|مسار الي|توصيل الي)/.test(norm);
  const wantsBook = hasExplicitBookVerb || hasSoftRideIntent;
  const wantsAreaCompareOrList = containsAny(norm, [
    /(مقارنه|قارن|الفرق بين|فرق بين|المناطق المتاحه|ايش المناطق|قائمه المناطق|مناطق عدن|المناطق المغطاه|وين توصلو|فين تروحو|الخريطه|مناطق الخدمه)/,
  ]);
  const wantsCancel = containsAny(norm, [/(الغاء|الغي|الغ|كنسل|تراجع عن رحله)/]);
  const wantsUpdatePrice = containsAny(norm, [/(غير|عدل|حدث|ارفع|خفض|خلي|ضبط)\s*(السعر|سعري|التسعيره|الاجره)/]);
  const wantsToggleAvail = containsAny(norm, [
    /(غير|عدل|حدث|حول|خلي|ضبط)\s*(حالتي|حاله التوفر|التوفر|وضعي)/,
    /^(متاح|مشغول|غير متصل|مغلق)$/,
    /(خليني|اجعلني)\s*(متاح|مشغول|غير متصل)/,
  ]);
  const wantsAcceptReq = containsAny(norm, [/(اقبل|قبول|اعتمد|خذ)\s*(الطلب|طلب|المشوار)/]);
  const wantsAdminDispatch = containsAny(norm, [/(وجه|توجيه|اسند|اسناد)\s*(الطلب|طلب|رحله)/]);

  // (a) Explicit inquiry about bus / shared route / shared seat availability «الآن»
  // (NOT treated as an individual booking!)
  if (hasBusOrRouteWord && !hasExplicitBookVerb) {
    if (audience === 'admin' || audience === 'driver') {
      const disambig = buildSafeDisambiguationReply({
        context,
        originAreaName: origin?.name || nextSlots.originAreaName,
        destinationAreaName: destination?.name || nextSlots.destinationAreaName,
        hasNowWord,
        hasBusWord: true,
      });
      return {
        intent: 'zone_availability',
        title: disambig.title,
        replyText: disambig.replyText,
        bullets: disambig.bullets,
        clarifyingQuestion: disambig.clarifyingQuestion,
        groundedSourceNote: disambig.groundedSourceNote,
        nextSlots: { ...nextSlots, awaitingSlot: undefined },
      };
    }

    const routeDesc =
      origin?.name && destination?.name
        ? `من ${origin.name} إلى ${destination.name}`
        : destination?.name
        ? `إلى ${destination.name}`
        : origin?.name
        ? `من ${origin.name}`
        : '';

    const loadedAreaNote =
      context.role === 'passenger' && context.availabilityFlags.zonesLoaded
        ? (() => {
            const target = destination?.name || origin?.name;
            if (!target) {
              return `ملخص الجلسة المحمّل يشير إلى ${context.zoneAvailability.totalAvailable} سائق متاح في عموم عدن (ليست قراءة لحظية لحافلة أو مقعد محدد).`;
            }
            const normTarget = normalizeAssistantInput(target);
            const z = context.zoneAvailability.byArea.find((a) =>
              normalizeAssistantInput(a.areaName).includes(normTarget)
            );
            return z
              ? `ملخص الجلسة المحمّل لمنطقة ${z.areaName}: ${z.availableCount} سائق متاح (وليس تتبعاً لحظياً لخط باص أو مقعد محدد).`
              : `لا توجد أعداد سائقين محمّلة حالياً لمنطقة ${target} في ملخص الجلسة.`;
          })()
        : 'القراءة اللحظية لتوفر الباصات والمقاعد المشتركة غير محمّلة في هذه اللحظة.';

    return {
      intent: 'zone_availability',
      title: routeDesc ? `توفر باص / خط مشترك ${routeDesc}` : 'توفر الباصات والخطوط المشتركة الآن',
      replyText: `${
        !context.isOnline
          ? 'أنت غير متصل بالإنترنت حالياً، لذلك القراءة اللحظية لتوفر الباصات غير متوفرة.'
          : 'لا أؤكد توفر باص أو مقعد لحظي دون قراءة مباشرة من الخادم.'
      } ${loadedAreaNote}`,
      bullets: [
        'للتحقق اللحظي من الخطوط والمقاعد المتاحة: افتح قسم «خريطة الباصات» أثناء الاتصال بالإنترنت.',
        routeDesc
          ? `(أ) لحجز مقعد مشترك فعلياً: اكتب «احجز مقعد مشترك ${routeDesc}» (تظهر بطاقة تأكيد صريحة).`
          : '(أ) لحجز مقعد مشترك: اكتب «احجز مقعد مشترك من [المنطقة] إلى [المنطقة]».',
        routeDesc
          ? `(ب) إذا كنت تقصد مشواراً فردياً: اكتب «احجز لي ${routeDesc}».`
          : '(ب) إذا كنت تقصد مشواراً فردياً: اكتب «احجز لي من [المنطقة] إلى [المنطقة]».',
        '(ج) لمعرفة التسعيرة الرسمية: اكتب «كم السعر من [المنطقة] إلى [المنطقة]؟».',
      ],
      clarifyingQuestion: 'هل تقصد متابعة مقعد مشترك، أم تجهيز مشوار فردي، أم استعلام التسعيرة الرسمية؟',
      groundedSourceNote: context.isOnline
        ? 'تم الفصل بين استفسار الباص/الخط وبين طلب الحجز الفردي — لم يُنشأ أي حجز.'
        : 'غير متصل بالإنترنت — ملخص جلسة محلي فقط.',
      nextSlots: { ...nextSlots, awaitingSlot: undefined },
    };
  }

  // (b) Explicit or colloquial ride / booking intent
  if (wantsBook) {
    if (context.role === 'passenger') {
      // Soft/incomplete phrasing (e.g. «أبغى أوصل التواهي» without origin or explicit booking command)
      // triggers Safe Intent Disambiguation instead of guessing or creating a booking card!
      const hasBothAreas = Boolean(nextSlots.originAreaName && nextSlots.destinationAreaName);
      if (!hasExplicitBookVerb && !hasBothAreas) {
        const disambig = buildSafeDisambiguationReply({
          context,
          originAreaName: origin?.name || nextSlots.originAreaName,
          destinationAreaName: destination?.name || nextSlots.destinationAreaName,
          hasNowWord,
          hasBusWord: hasBusOrRouteWord,
          hasBookingWord: true,
        });
        return {
          intent: 'unknown_or_unavailable',
          title: disambig.title,
          replyText: disambig.replyText,
          bullets: disambig.bullets,
          clarifyingQuestion: disambig.clarifyingQuestion,
          groundedSourceNote: disambig.groundedSourceNote,
          nextSlots: { ...nextSlots, awaitingSlot: undefined },
        };
      }
      return buildBookTripConfirmation(context, nextSlots);
    }
    return buildNonPassengerRouteGuidance(context, nextSlots);
  }
  if (wantsAreaCompareOrList) {
    return handleAreasOverviewOrComparison(context, nextSlots);
  }
  if (wantsCancel && context.role === 'passenger') {
    return buildCancelTripConfirmation(context, nextSlots);
  }
  if (wantsUpdatePrice && context.role === 'driver') {
    if (!nextSlots.targetPriceYer) {
      return {
        intent: 'mutate_update_driver_price',
        title: 'تعديل السعر الافتراضي',
        replyText: 'بكل سرور، لكن أحتاج قيمة السعر الجديدة قبل تجهيز طلب التأكيد.',
        clarifyingQuestion: 'كم السعر الافتراضي الجديد بالريال اليمني؟',
        nextSlots: { ...nextSlots, lastIntent: 'mutate_update_driver_price', awaitingSlot: 'price' },
      };
    }
    return buildUpdateDriverPriceConfirmation(nextSlots.targetPriceYer, nextSlots);
  }
  if (wantsToggleAvail && context.role === 'driver') {
    if (!nextSlots.targetAvailability) {
      return {
        intent: 'mutate_toggle_availability',
        title: 'تغيير حالة التوفر',
        replyText: 'حدد الحالة المطلوبة قبل تجهيز التأكيد.',
        clarifyingQuestion: 'هل تريد التحويل إلى «متاح» أم «مشغول» أم «غير متصل»؟',
        nextSlots: {
          ...nextSlots,
          lastIntent: 'mutate_toggle_availability',
          awaitingSlot: 'availability',
        },
      };
    }
    return buildToggleAvailabilityConfirmation(nextSlots.targetAvailability, nextSlots);
  }
  if (wantsAcceptReq && context.role === 'driver') {
    return buildAcceptRequestConfirmation(context, nextSlots);
  }
  if (wantsAdminDispatch && context.role === 'admin') {
    return buildAdminDispatchConfirmation(context, nextSlots);
  }

  // 6) Read-Only Role-Scoped Grounded Queries
  if (containsAny(norm, [/(بكم|سعر|تسعيره|تكلفه|اجره|كم يطلع|كم ياخذ|كم التوصيل|كم المشوار)/])) {
    if (context.role === 'driver' && !origin && !destination) {
      return handleDriverInfo(context, 'driver_pricing_info', nextSlots);
    }
    return handleFareEstimate(context, nextSlots);
  }

  if (
    context.role === 'passenger' &&
    containsAny(norm, [/(كم سائق|في سائق|سائقين متاحين|متوفر سائق|توفر|متاحين|اقرب منطقه|المنطقه فيها)/])
  ) {
    return handleZoneAvailability(context, nextSlots);
  }

  if (context.role === 'passenger') {
    if (containsAny(norm, [/(طلباتي|طلبي|حاله الطلب|الطلبات الحاليه)/])) {
      return handlePassengerRequests(context, nextSlots);
    }
    if (containsAny(norm, [/(رحلاتي|رحلتي|الرحلات السابقه|الرحله النشطه|وين رحلتي)/])) {
      return handlePassengerTrips(context, nextSlots);
    }
  }

  if (context.role === 'driver') {
    if (containsAny(norm, [/(ارباح|دخل|كم كسبت|كم طلعت|مجموع الاجور|اجمالي الاجور|المكسب)/])) {
      return handleDriverInfo(context, 'driver_earnings', nextSlots);
    }
    if (containsAny(norm, [/(حالتي|حاله التوفر|ساعات العمل|اوقات دوامي|متاح ولا|هل انا متاح)/])) {
      return handleDriverInfo(context, 'driver_availability_info', nextSlots);
    }
    if (containsAny(norm, [/(سعري|تسعيرتي|السعر الافتراضي)/])) {
      return handleDriverInfo(context, 'driver_pricing_info', nextSlots);
    }
    if (containsAny(norm, [/(طلباتي|الطلبات المسنده|طلبات متاحه|طلبات مفتوحه|في طلبات|عندي طلب)/])) {
      return handleDriverInfo(context, 'my_requests', nextSlots);
    }
    if (containsAny(norm, [/(رحلاتي|رحلتي|ملخص الرحلات)/])) {
      return handleDriverInfo(context, 'my_trips', nextSlots);
    }
  }

  if (context.role === 'admin') {
    if (containsAny(norm, [/(التوجيه|طلبات معلقه|الطلبات المفتوحه|ملخص الطلبات)/])) {
      return handleAdminStats(context, 'admin_dispatch_summary', nextSlots);
    }
    if (containsAny(norm, [/(احصائيات|تقرير|كم سائق|كم رحله|المستخدمين|طلبات المراجعه|الوضع العام|ملخص)/])) {
      return handleAdminStats(context, 'admin_operational_stats', nextSlots);
    }
  }

  // Safe Intent Disambiguation for short/colloquial/area-only phrasing
  // (NEVER creates a fake booking or guesses missing prices/buses!)
  if (
    nextSlots.originAreaName ||
    nextSlots.destinationAreaName ||
    hasNowWord ||
    hasFareWord ||
    hasBusOrRouteWord
  ) {
    if (context.role === 'passenger' || !context.isAuthenticated) {
      const disambig = buildSafeDisambiguationReply({
        context,
        originAreaName: origin?.name || nextSlots.originAreaName,
        destinationAreaName: destination?.name || nextSlots.destinationAreaName,
        hasNowWord,
        hasBusWord: hasBusOrRouteWord,
        hasFareWord,
      });
      return {
        intent: 'unknown_or_unavailable',
        title: disambig.title,
        replyText: disambig.replyText,
        bullets: disambig.bullets,
        clarifyingQuestion: disambig.clarifyingQuestion,
        groundedSourceNote: disambig.groundedSourceNote,
        nextSlots: { ...nextSlots, awaitingSlot: undefined },
      };
    }
    return buildNonPassengerRouteGuidance(context, nextSlots);
  }

  // Fallback: Explicitly state data is unavailable in the scoped context
  const unknownReply = buildUnknownFallbackReply(context, {
    isOnline: context.isOnline,
    isFallbackMode: false,
  });
  return {
    intent: 'unknown_or_unavailable',
    title: unknownReply.title,
    replyText: unknownReply.replyText,
    bullets: unknownReply.bullets,
    groundedSourceNote: unknownReply.groundedSourceNote,
    nextSlots,
  };
}

function buildNonPassengerRouteGuidance(
  context: DriverScopedContext | AdminScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const from = slots.originAreaName;
  const to = slots.destinationAreaName;
  const routeText =
    from && to
      ? `مسار من ${from} إلى ${to}`
      : to
      ? `مشوار متجه إلى ${to}`
      : from
      ? `مشوار يبدأ من ${from}`
      : 'طلب حجز أو مسار جديد';

  const missingPickup = !from && to;
  const availableAreasPreview =
    context.areas.length > 0
      ? context.areas.slice(0, 8).map((a) => a.name).join('، ')
      : 'لم يتم تحميل قائمة المناطق في الجلسة الحالية';

  const scopeHint =
    context.role === 'driver'
      ? 'تنفيذ حجوزات الركاب يتم من حساب الراكب فقط، لكن يمكنك من هنا متابعة الطلبات المتاحة لك أو تحديث حالة التوفر أو تسعيرتك.'
      : 'رفض تنفيذ الحجز خاص بالصلاحية (الحجز للراكب فقط)، أما عرض المعلومات المسموحة فمتاح: يمكنك الاطلاع على ملخص المناطق والإحصائيات التشغيلية وطلبات التوجيه المعلقة ضمن جلستك.';

  return {
    intent: 'mutate_book_trip',
    title: `فصل واضح بخصوص: ${routeText}`,
    replyText: scopeHint,
    bullets: [
      `ملخص المناطق المحمّل في الجلسة: ${availableAreasPreview}`,
      ...(context.role === 'admin' && context.availabilityFlags.requestsLoaded
        ? [`ملخص الطلبات المعلقة المصرّح بعرضها: ${context.operationalStats.openRequestsCount ?? context.dispatchSummary.pendingRequests.length}`]
        : context.role === 'admin'
        ? ['ملخص الطلبات المعلقة غير محمّل حالياً في الجلسة (ليست قراءة لحظية).']
        : []),
    ],
    clarifyingQuestion: missingPickup
      ? `هل تقصد عرض ملخص الطلبات/المناطق المتعلقة بـ ${to}؟ أم متابعة صلاحيات دورك الحالية؟`
      : 'هل ترغب بعرض المناطق المتاحة أو ملخص الطلبات ضمن صلاحياتك الحالية؟',
    groundedSourceNote: 'لم يتم إنشاء أي حجز أو كشف بيانات غير مصرح بها، مع إتاحة عرض المعلومات المسموحة.',
    nextSlots: {
      ...slots,
      lastIntent: 'mutate_book_trip',
      awaitingSlot: undefined,
    },
  };
}

function handleAreasOverviewOrComparison(
  context: ScopedAssistantContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const areas = context.areas;
  if (areas.length === 0) {
    return {
      intent: 'zone_availability',
      title: 'قائمة المناطق',
      replyText: 'لم يتم تحميل قائمة المناطق النشطة في الجلسة الحالية بعد.',
      groundedSourceNote: context.isOnline
        ? 'المصدر: بيانات المناطق في الجلسة (غير محملة).'
        : 'التطبيق يعمل حالياً دون اتصال ولا توجد مناطق محملة محلياً.',
      nextSlots: slots,
    };
  }

  const from = slots.originAreaName;
  const to = slots.destinationAreaName;
  if (from && to) {
    const bullets: string[] = [
      `المنطقتان المسجلتان: ${from} ↔ ${to}`,
    ];
    if (context.role === 'passenger') {
      const rules = findMatchingPricingRules(
        context.publishedPricing,
        slots.originAreaId,
        slots.destinationAreaId,
        from,
        to,
        slots.vehicleType
      );
      if (rules.length > 0) {
        const r = rules[0];
        const range =
          r.minFareYer && r.maxFareYer
            ? `من ${formatYer(r.minFareYer)} إلى ${formatYer(r.maxFareYer)}`
            : formatYer(r.baseFareYer);
        bullets.push(`التسعيرة الرسمية المنشورة: ${range}`);
      } else if (!context.availabilityFlags.pricingLoaded) {
        bullets.push('التسعيرة الرسمية غير محملة في الجلسة الحالية.');
      } else {
        bullets.push('لا توجد تسعيرة رسمية منشورة حالياً لهذا المسار.');
      }
      if (context.availabilityFlags.zonesLoaded) {
        const zFrom = context.zoneAvailability.byArea.find((z) => z.areaName === from);
        const zTo = context.zoneAvailability.byArea.find((z) => z.areaName === to);
        bullets.push(
          `الأعداد العامة الآن: ${from} (${zFrom?.availableCount ?? 0} متاح) • ${to} (${zTo?.availableCount ?? 0} متاح)`
        );
      }
    } else {
      bullets.push('لمقارنة التسعيرة المنشورة أو توفر السائقين التفصيلي، يتم ذلك من نطاق الراكب.');
    }

    return {
      intent: 'zone_availability',
      title: `مقارنة المسار: ${from} ↔ ${to}`,
      replyText: 'هذه هي البيانات المسندة فعلياً داخل جلستك الحالية:',
      bullets,
      clarifyingQuestion:
        context.role === 'passenger'
          ? `هل ترغب بتجهيز طلب حجز من ${from} إلى ${to} (بانتظار تأكيدك الصريح)؟`
          : undefined,
      groundedSourceNote: 'جميع المعلومات مستخرجة من بيانات المناطق والسياق النشط فقط دون تخمين.',
      nextSlots: { ...slots, lastIntent: 'zone_availability', awaitingSlot: undefined },
    };
  }

  return {
    intent: 'zone_availability',
    title: 'المناطق النشطة في «على وين»',
    replyText: `عدد المناطق المحمّلة في جلستك الحالية: ${areas.length}.`,
    bullets: areas.slice(0, 10).map((a) => a.name),
    clarifyingQuestion:
      context.role === 'passenger'
        ? 'اذكر منطقتين للمقارنة أو للاستفسار عن التسعيرة أو لتجهيز طلب حجز.'
        : 'هل تريد عرض الإحصائيات المتاحة أو ملخص الطلبات ضمن نطاقك؟',
    groundedSourceNote: 'المصدر: قائمة المناطق النشطة في الجلسة الحالية.',
    nextSlots: { ...slots, lastIntent: 'zone_availability', awaitingSlot: undefined },
  };
}

function buildBookTripConfirmation(
  context: PassengerScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  if (!slots.originAreaName || !slots.destinationAreaName) {
    const awaiting = !slots.originAreaName ? 'origin' : 'destination';
    return {
      intent: 'mutate_book_trip',
      title: 'تجهيز طلب رحلة جديدة',
      replyText: 'لن أنفذ أي حجز إلا بعد تأكيدك الصريح. يرجى استكمال بيانات المسار لتجهيز بطاقة التأكيد الحقيقية.',
      clarifyingQuestion:
        awaiting === 'origin'
          ? 'من أي منطقة تريد الانطلاق؟'
          : `فهمت الانطلاق من ${slots.originAreaName}. إلى أي منطقة تريد الوصول؟`,
      nextSlots: { ...slots, lastIntent: 'mutate_book_trip', awaitingSlot: awaiting },
    };
  }

  if (!context.isOnline) {
    return {
      intent: 'mutate_book_trip',
      title: 'تعذّر تجهيز الحجز دون اتصال',
      replyText:
        'لا يوجد اتصال بالإنترنت حالياً للتحقق من السائقين المتاحين والتسعيرة الرسمية، لذلك لن أُنشئ بطاقة حجز غير موثقة.',
      groundedSourceNote: 'التطبيق غير متصل بالإنترنت حالياً.',
      nextSlots: { ...slots, lastIntent: 'mutate_book_trip', awaitingSlot: undefined },
    };
  }

  const pricingNote = !context.availabilityFlags.pricingLoaded
    ? 'التسعيرة الرسمية غير محمّلة حالياً في الجلسة.'
    : (() => {
        const matchedRule = findMatchingPricingRules(
          context.publishedPricing,
          slots.originAreaId,
          slots.destinationAreaId,
          slots.originAreaName,
          slots.destinationAreaName,
          slots.vehicleType
        )[0];
        return matchedRule
          ? `التسعيرة المنشورة: ${formatYer(matchedRule.minFareYer || matchedRule.baseFareYer)}`
          : 'لا توجد قاعدة تسعيرة رسمية منشورة حالياً لهذا المسار.';
      })();

  const vType: VehicleType = slots.vehicleType || 'taxi';

  return {
    intent: 'mutate_book_trip',
    title: 'تعذّر تجهيز بطاقة حجز مباشرة حالياً',
    replyText: `المسار المطلوب: ${slots.originAreaName} ← ${slots.destinationAreaName} (${vehicleLabel(vType)}). ${pricingNote} لم تتوفر بيانات سائق معتمد متاح من الخادم في هذه اللحظة لتجهيز بطاقة حجز فعلية.`,
    clarifyingQuestion: 'أعد إرسال طلب الحجز بصيغة «احجز لي من [المنطقة] إلى [المنطقة]» عند توفر الاتصال، أو اختر سائقاً من صفحة الحجز الرئيسية.',
    groundedSourceNote: 'لم يتم إنشاء أي بطاقة حجز غير قابلة للتنفيذ أو اختلاق سعر أو سائق.',
    nextSlots: { ...slots, lastIntent: 'mutate_book_trip', awaitingSlot: undefined },
  };
}

function buildCancelTripConfirmation(
  context: PassengerScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  if (!context.availabilityFlags.tripsLoaded) {
    return {
      intent: 'mutate_cancel_trip',
      title: 'بيانات الرحلات غير متاحة',
      replyText: 'لا يمكنني تحديد الرحلة المراد إلغاؤها لأن قائمة رحلاتك غير محملة حالياً، ولا أفترض وجود طلب لإلغائه.',
      groundedSourceNote: context.isOnline
        ? 'المصدر: بيانات الرحلات في الجلسة (غير محملة).'
        : 'التطبيق يعمل حالياً دون اتصال بالإنترنت.',
      nextSlots: slots,
    };
  }

  return {
    intent: 'mutate_cancel_trip',
    title: 'إلغاء طلب رحلة',
    replyText:
      context.activeTrips.length === 0
        ? 'لا توجد لديك رحلة نشطة حالياً لإلغائها.'
        : 'لإلغاء طلب رحلة معلّق عبر بطاقة تأكيد موثقة، اكتب «إلغاء طلبي» أثناء الاتصال بالإنترنت، أو ألغِ الرحلة مباشرة من صفحة رحلاتك.',
    groundedSourceNote: 'تم منع عرض بطاقة إلغاء غير مربوطة بتنفيذ فعلي على الخادم.',
    nextSlots: { ...slots, lastIntent: 'mutate_cancel_trip', awaitingSlot: undefined },
  };
}

function buildToggleAvailabilityConfirmation(
  status: DriverAvailabilityStatus,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const statusAr =
    status === 'available' ? 'متاح' : status === 'busy' ? 'مشغول' : 'غير متصل';
  const pendingConfirmation: PendingConfirmationAction = {
    id: createActionId('act_avail'),
    type: 'driver_toggle_availability',
    title: 'تأكيد تحديث حالة التوفر',
    summary: `تحويل حالتك على الخريطة إلى: ${statusAr}`,
    roleScope: 'driver',
    payload: { availabilityStatus: status },
  };

  return {
    intent: 'mutate_toggle_availability',
    title: 'مراجعة تحديث التوفر',
    replyText: 'لن يتم تغيير حالتك إلا بعد موافقتك الصريحة.',
    pendingConfirmation,
    nextSlots: {
      ...slots,
      targetAvailability: status,
      lastIntent: 'mutate_toggle_availability',
      awaitingSlot: undefined,
    },
  };
}

function buildUpdateDriverPriceConfirmation(
  priceYer: number,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const pendingConfirmation: PendingConfirmationAction = {
    id: createActionId('act_price'),
    type: 'driver_update_default_price',
    title: 'تأكيد تعديل السعر الافتراضي',
    summary: `تحديث سعرك الافتراضي إلى: ${formatYer(priceYer)}`,
    roleScope: 'driver',
    payload: { priceYer },
  };

  return {
    intent: 'mutate_update_driver_price',
    title: 'مراجعة تعديل السعر',
    replyText: 'يرجى تأكيد حفظ السعر الافتراضي الجديد.',
    pendingConfirmation,
    nextSlots: {
      ...slots,
      targetPriceYer: priceYer,
      lastIntent: 'mutate_update_driver_price',
      awaitingSlot: undefined,
    },
  };
}

function buildAcceptRequestConfirmation(
  context: DriverScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const candidates = [...context.assignedRequests, ...context.availableOpenRequests].filter(
    (r) => r.status === 'pending_driver'
  );
  const target =
    candidates.find((r) => slots.targetRequestId && r.id === slots.targetRequestId) ||
    (candidates.length === 1 ? candidates[0] : undefined);

  if (!target) {
    return {
      intent: 'mutate_accept_request',
      title: 'تحديد الطلب',
      replyText:
        candidates.length === 0
          ? 'لا توجد طلبات بانتظار القبول ضمن نطاق حسابك حالياً.'
          : 'يوجد أكثر من طلب متاح. حدد رقم الطلب أولاً قبل التأكيد.',
      clarifyingQuestion:
        candidates.length > 1
          ? `أي طلب تريد قبوله؟ (${candidates.slice(0, 4).map((r) => r.id).join(' / ')})`
          : undefined,
      nextSlots: { ...slots, lastIntent: 'mutate_accept_request', awaitingSlot: 'request_id' },
    };
  }

  const pendingConfirmation: PendingConfirmationAction = {
    id: createActionId('act_accept'),
    type: 'driver_accept_request',
    title: 'تأكيد قبول الطلب',
    summary: `قبول الطلب ${target.id}: ${target.originAreaName} → ${target.destinationAreaName}`,
    roleScope: 'driver',
    payload: {
      requestId: target.id,
      proposedFareYer: target.estimatedFareYer,
      note: '',
    },
  };

  return {
    intent: 'mutate_accept_request',
    title: 'مراجعة قبول الطلب',
    replyText: 'لن يتم قبول الطلب إلا بعد الضغط على «تأكيد التنفيذ».',
    pendingConfirmation,
    nextSlots: { ...slots, lastIntent: 'mutate_accept_request', awaitingSlot: undefined },
  };
}

function buildAdminDispatchConfirmation(
  context: AdminScopedContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const pending = context.dispatchSummary.pendingRequests;
  const target =
    pending.find((r) => slots.targetRequestId && r.id === slots.targetRequestId) ||
    (pending.length === 1 ? pending[0] : undefined);

  if (!target) {
    return {
      intent: 'mutate_admin_dispatch',
      title: 'توجيه طلب معلق',
      replyText:
        pending.length === 0
          ? 'لا توجد طلبات معلقة في ملخص التوجيه حالياً.'
          : 'حدد رقم الطلب المراد متابعة توجيهه من لوحة العمليات.',
      nextSlots: { ...slots, lastIntent: 'mutate_admin_dispatch', awaitingSlot: 'request_id' },
    };
  }

  return {
    intent: 'mutate_admin_dispatch',
    title: 'التوجيه الإداري يتم من لوحة التحكم',
    replyText: `الطلب ${target.id} (${target.originAreaName} → ${target.destinationAreaName}) معلّق حالياً، لكن تنفيذ التوجيه الإداري غير متاح من الوضع المحلي للمساعد ويتم مباشرة عبر لوحة إدارة التوجيه.`,
    groundedSourceNote: 'تم منع إنشاء بطاقة تأكيد غير مربوطة بتنفيذ فعلي على الخادم.',
    nextSlots: { ...slots, lastIntent: 'mutate_admin_dispatch', awaitingSlot: undefined },
  };
}

export type { AssistantIntentId };
