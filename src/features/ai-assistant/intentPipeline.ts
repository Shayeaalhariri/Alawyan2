import type { DriverAvailabilityStatus, VehicleType } from '../../types';
import {
  KNOWLEDGE_BASE_ENTRIES,
  buildRoleHelpReply,
  buildRoleOrConnectivityContrastReply,
  buildSafeDisambiguationReply,
  buildUnknownFallbackReply,
  formatKnowledgeEntryReply,
  phoneticNormalizeArabic,
  resolveAssistantAudience,
  searchKnowledgeBase,
} from './knowledgeBase';
import type {
  AdminScopedContext,
  AssistantChannel,
  AssistantIntentId,
  AssistantSlotState,
  AssistantTurnOutput,
  ConversationFrame,
  ConversationFrameMode,
  DataFreshnessStatus,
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
    .replace(/\bبص\b/g, 'باص')
    .replace(/\bدحين\b/g, 'الان')
    .replace(/\bذحين\b/g, 'الان')
    .replace(/\bهالحين\b/g, 'الان')
    .replace(/\bتو\b/g, 'الان')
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
    .replace(/\bبدون نت\b/g, 'بدون انترنت')
    .replace(/\bدون نت\b/g, 'دون انترنت')
    .replace(/\bبلا نت\b/g, 'بدون انترنت')
    .replace(/\bما في نت\b/g, 'بدون انترنت')
    .replace(/\bمفيش نت\b/g, 'بدون انترنت')
    .replace(/\bhelp\b/g, 'مساعده')
    .replace(
      /(?:^|\s)ل(كريتر|المعلا|التواهي|لتواهي|خور مكسر|المنصوره|المنصورة|الشيخ عثمان|دار سعد|البريقه|البريقة|العريش|عريش)(?=\s|$)/g,
      ' الي $1'
    )
    .replace(/\bلل([ابتجحخدذرزسشصضطظعغفقكلمنهوي]{3,})\b/g, 'الي ال$1');

  // Collapse repeated spaces
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Deterministic detector for driver onboarding / verification / application intent,
 * immune to vehicle nouns («باص», «كوستر», «فوكسي», «تاكسي») and phrasing fillers
 * such as «في اي مكان بالبرنامج انضم سائق باص» or «كيف اضيف نفسي كسائق».
 */
export function hasDriverOnboardingIntent(rawTextOrNorm: string): boolean {
  const norm = normalizeAssistantInput(rawTextOrNorm);
  if (!norm) return false;

  const driverNoun = '(?:سايق|سائق|كابتن|سواق)';
  const explicitAvailabilityOrComplaint =
    /(كم (?:سايق|سائق)|(?:سايقين|سائقين) متاحين|متوفر (?:سايق|سائق)|اقرب (?:سايق|سائق)|تقييم ال(?:سايق|سائق)|شكو[ىي] على (?:سايق|سائق)|مخالفه (?:سايق|سائق))/.test(
      norm
    ) && !/(انضم|انضمام|تقديم|اقدم|اضيف|اضف|اسجل|احول|اصير|شروط|مستند|اوراق|وثايق|وثائق)/.test(norm);
  if (explicitAvailabilityOrComplaint) return false;

  return containsAny(norm, [
    new RegExp(
      `(?:انضم|انضمام|تقديم|اقدم|اضيف نفسي|اضف نفسي|اضافه نفسي|اسجل|تسجيل|احول حسابي|تحويل حسابي|اصير|اشتغل|ارغب بالعمل).*?${driverNoun}`
    ),
    new RegExp(
      `${driverNoun}.*?(?:انضم|انضمام|تقديم|اقدم|اسجل|تسجيل|متابعه طلب|ملف ال(?:سايق|سائق))`
    ),
    new RegExp(
      `(?:في اي مكان|باي مكان|وين|اين).*?(?:انضم|تقديم|اقدم|اسجل).*?${driverNoun}`
    ),
    /(شروط ال(?:سايق|سائق)|شروط التقديم ك(?:سايق|سائق)|شروط الانضمام ك(?:سايق|سائق)|شروط التوثيق|حاله التوثيق|حاله توثيقي|متابعه طلب ال(?:سايق|سائق)|طلب ال(?:سايق|سائق)|اعتماد (?:سايق|سائق)|المستندات المطلوبه|الاوراق المطلوبه|ال(?:وثايق|وثائق) المطلوبه|تقديم ك(?:سايق|سائق)|التقديم ك(?:سايق|سائق)|انضمام ك(?:سايق|سائق)|اضيف نفسي ك(?:سايق|سائق)|اضيف نفسي (?:سايق|سائق))/,
  ]);
}

function resolveDriverOnboardingTopicId(
  norm: string
): 'driver_apply' | 'driver_verification_docs' | 'driver_verification_status' {
  if (
    /(مستند|مستندات|اوراق|وثايق|وثائق|بطاقه شخصيه|جواز سفر|رخصه قياده|ocr|استخراج البيانات)/.test(norm) &&
    !/(انضم|اضيف نفسي|اضف نفسي|في اي مكان|باي مكان|كيف اقدم|كيف اسجل)/.test(norm)
  ) {
    return 'driver_verification_docs';
  }
  if (
    /(حاله التوثيق|حاله توثيقي|متابعه طلب ال(?:سايق|سائق)|متى يتم قبول|طلبي قيد المراجعه|اعتماد طلبي|بحاجه الى استكمال البيانات)/.test(
      norm
    ) &&
    !/(انضم|اضيف نفسي|اضف نفسي|في اي مكان|باي مكان|كيف اقدم|كيف اسجل)/.test(norm)
  ) {
    return 'driver_verification_status';
  }
  return 'driver_apply';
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

  // Fuzzy/Phonetic STT fallback when exact area string had dictation distortion
  if (mentions.length === 0) {
    const fuzzyInput = phoneticNormalizeArabic(normText);
    for (const entry of catalog) {
      const sortedAliases = [...entry.aliases].sort((a, b) => b.length - a.length);
      for (const alias of sortedAliases) {
        const fuzzyAlias = phoneticNormalizeArabic(alias);
        if (fuzzyAlias.length < 4) continue;
        const idx = fuzzyInput.indexOf(fuzzyAlias);
        if (idx !== -1) {
          const overlaps = mentions.some(
            (m) => idx < m.index + m.length && idx + fuzzyAlias.length > m.index
          );
          if (!overlaps) {
            mentions.push({
              areaId: entry.areaId,
              name: entry.canonicalName,
              index: idx,
              length: fuzzyAlias.length,
            });
            break;
          }
        }
      }
    }

    // 1-edit phonetic token distance check for distorted single-word district names (e.g. «التوحي» -> «التواهي»)
    if (mentions.length === 0) {
      const words = fuzzyInput.split(/\s+/);
      let cursor = 0;
      for (const word of words) {
        const wordIdx = fuzzyInput.indexOf(word, cursor);
        cursor = wordIdx + word.length;
        if (word.length < 5) continue;
        for (const entry of catalog) {
          const found = entry.aliases.some((alias) => {
            const fa = phoneticNormalizeArabic(alias);
            if (fa.length < 5 || Math.abs(fa.length - word.length) > 1) return false;
            let diffs = 0;
            if (fa.length === word.length) {
              for (let i = 0; i < fa.length; i += 1) {
                if (fa[i] !== word[i]) diffs += 1;
              }
              return diffs <= 1;
            }
            const [shorter, longer] = fa.length < word.length ? [fa, word] : [word, fa];
            let si = 0;
            let li = 0;
            while (si < shorter.length && li < longer.length) {
              if (shorter[si] === longer[li]) {
                si += 1;
                li += 1;
              } else {
                diffs += 1;
                if (diffs > 1) return false;
                li += 1;
              }
            }
            return true;
          });
          if (found) {
            mentions.push({
              areaId: entry.areaId,
              name: entry.canonicalName,
              index: wordIdx,
              length: word.length,
            });
            break;
          }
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

function extractPassengersCount(normText: string): number | undefined {
  const digitMatch = normText.match(
    /(?:ل|بـ|عدد)?\s*(\d{1,2})\s*(?:ركاب|راكب|اشخاص|شخص|مقاعد|مقعد|انفار|نفر|افراد|فرد)/
  );
  if (digitMatch) {
    const n = Number(digitMatch[1]);
    if (n >= 1 && n <= 30) return n;
  }
  if (/(مقعدين|راكبين|شخصين|نفرين|فردين|لراكبين|لمقعدين|لشخصين)/.test(normText)) return 2;
  if (/(ثلاثه مقاعد|ثلاثه ركاب|لثلاثه|3 مقاعد|3 ركاب)/.test(normText)) return 3;
  if (/(اربعه مقاعد|اربعه ركاب|لاربعه|4 مقاعد|4 ركاب)/.test(normText)) return 4;
  if (/(راكب واحد|مقعد واحد|شخص واحد)/.test(normText)) return 1;
  return undefined;
}

function extractFrameMode(normText: string): ConversationFrameMode | undefined {
  if (/(مقعد مشترك|مقاعد مشتركه|خط مشترك|مشترك)/.test(normText)) return 'shared';
  if (/(باص|باصات|فاص|فاصات|ميكرو|كوستر|حافله)/.test(normText)) return 'bus';
  if (/(مشوار فردي|حجز فردي|سياره خاصه|تاكسي|صالون|مشوار خاص)/.test(normText)) return 'single';
  return undefined;
}

function extractTimeWindow(normText: string): string | undefined {
  if (/\b(الان|حاليا)\b/.test(normText)) return 'الآن';
  if (/(مجدول|بكره|غدا|بعد ساعه|مساء|صباحا|المساء|الصباح)/.test(normText)) {
    const timeMatch = normText.match(/(بكره|غدا|بعد ساعه|مساء|صباحا|المساء|الصباح|مجدول)/);
    return timeMatch ? timeMatch[1] : 'مجدول';
  }
  return undefined;
}

function getActiveFrame(prevSlots: AssistantSlotState): ConversationFrame {
  const base = prevSlots.frame ? { ...prevSlots.frame } : {};
  if (!base.origin && prevSlots.originAreaName) {
    base.origin = { id: prevSlots.originAreaId || '', name: prevSlots.originAreaName };
  }
  if (!base.destination && prevSlots.destinationAreaName) {
    base.destination = {
      id: prevSlots.destinationAreaId || '',
      name: prevSlots.destinationAreaName,
    };
  }
  if (!base.lastTopicId && prevSlots.lastTopicId) {
    base.lastTopicId = prevSlots.lastTopicId;
  }
  return base;
}

function syncSlotsWithFrame(slots: AssistantSlotState, frame: ConversationFrame): AssistantSlotState {
  return {
    ...slots,
    originAreaId: frame.origin?.id,
    originAreaName: frame.origin?.name,
    destinationAreaId: frame.destination?.id,
    destinationAreaName: frame.destination?.name,
    lastTopicId: frame.lastTopicId,
    frame,
  };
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

  const asksForDriverApplicationInfo =
    hasDriverOnboardingIntent(normText) ||
    containsAny(normText, [
      /(تقديم كسائق|انضمام كسائق|تسجيل سائق|كيف اقدم|كيف اصير سائق|كيف اضيف نفسي|اضيف نفسي كسائق|اضيف نفسي سائق|اضيف نفسي|اضف نفسي|اضافه نفسي|احول حسابي لسائق|تحويل حسابي لسائق|اسجل كسائق|اسجل كابتن|اصير سائق|شروط السائق|شروط التوثيق|حاله التوثيق|المستندات المطلوبه|الاوراق المطلوبه)/,
    ]);

  const asksForAdminControlsOrStats =
    !asksForDriverApplicationInfo &&
    containsAny(normText, [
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
    /(كيف|شرح|ما هي|ايش هي|ماهو|ما هو|وين|اين|مزايا|طريقه|دليل|ماذا تعرف|صلاحياتي|اضيف نفسي|اضف نفسي|احول حسابي|اسجل كابتن|اصير سائق)/,
  ]);

  if (!context.isAuthenticated) {
    if (asksForPrivatePii || asksForAdminControlsOrStats || asksForDriverControls) {
      return {
        denied: true,
        reason:
          'عذراً، هذه الميزة أو البيانات تتطلب تسجيل الدخول بحساب مصرّح به. يمكنك حالياً تصفح شرح مزايا «على وين» أو شروط التقديم كسائق بحرية، ثم تسجيل الدخول للوصول إلى الأدوات.',
      };
    }
    if (asksForPersonalAccountData && !isHowToQuestion && !asksForDriverApplicationInfo) {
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

function buildRoleHelp(context: ScopedAssistantContext, prevSlots?: AssistantSlotState): AssistantTurnOutput {
  const guide = buildRoleHelpReply(context);
  const frame: ConversationFrame = {
    ...(prevSlots?.frame || {}),
    lastTopicId: 'capabilities_overview',
  };
  return {
    intent: 'help',
    title: guide.title,
    replyText: guide.replyText,
    bullets: guide.bullets,
    clarifyingQuestion: guide.clarifyingQuestion,
    groundedSourceNote: guide.groundedSourceNote,
    freshness: guide.freshness || (context.isOnline ? 'localCache' : 'liveUnavailable'),
    nextSlots: syncSlotsWithFrame(
      { ...(prevSlots || {}), lastIntent: 'help', awaitingSlot: undefined },
      frame
    ),
  };
}

function frameContextLabel(frame?: ConversationFrame): string {
  if (!frame) return '';
  const parts: string[] = [];
  if (frame.mode === 'bus') parts.push('باص');
  else if (frame.mode === 'shared') parts.push('مقعد مشترك');
  else if (frame.mode === 'single') parts.push('مشوار فردي');
  if (frame.passengersCount) {
    parts.push(
      frame.passengersCount === 1
        ? 'لراكب واحد'
        : frame.passengersCount === 2
        ? 'لراكبين (مقعدان)'
        : `لـ ${frame.passengersCount} ركاب`
    );
  }
  if (frame.timeWindow) parts.push(`الوقت: ${frame.timeWindow}`);
  return parts.length > 0 ? parts.join(' · ') : '';
}

function handleFareEstimate(
  context: ScopedAssistantContext,
  slots: AssistantSlotState
): AssistantTurnOutput {
  const frame = getActiveFrame(slots);
  const ctxSummary = frameContextLabel(frame);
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
    const contrast = buildRoleOrConnectivityContrastReply({
      context,
      conflictType: 'role',
      requestedLabel: 'استعلام التسعيرة التفصيلية',
    });
    return {
      intent: 'fare_estimate',
      title: contrast.title,
      replyText: contrast.replyText,
      bullets: contrast.bullets,
      groundedSourceNote: contrast.groundedSourceNote,
      freshness: contrast.freshness || 'sessionSummary',
      nextSlots: syncSlotsWithFrame(
        { ...slots, lastIntent: 'fare_estimate', awaitingSlot: undefined },
        { ...frame, lastTopicId: 'driver_pricing' }
      ),
    };
  }

  if (!pricingLoaded) {
    const contrast = !context.isOnline
      ? buildRoleOrConnectivityContrastReply({
          context,
          conflictType: 'offline',
          requestedLabel: 'التسعيرة الرسمية',
        })
      : null;
    return {
      intent: 'fare_estimate',
      title: contrast ? contrast.title : 'استفسار تسعيرة — غير متاحة حالياً',
      replyText: contrast
        ? contrast.replyText
        : 'عذراً، بيانات التسعيرة الرسمية المنشورة غير محمّلة حالياً داخل التطبيق ضمن جلستك (لا تتوفر قراءة لحظية حالياً)، ولا أستطيع تخمين أي سعر.',
      bullets: contrast
        ? contrast.bullets
        : [
            'الفرق بين الطلبات: (أ) استعلام تسعيرة رسمية، (ب) باص / مقعد مشترك الآن، (ج) مشوار فردي.',
            'بعد تحميل التسعيرة في الجلسة، اكتب: «كم السعر من [المنطقة] إلى [المنطقة]؟».',
          ],
      groundedSourceNote: context.isOnline
        ? 'المصدر: قاعدة التسعيرة المنشورة (غير محملة في الجلسة).'
        : 'التطبيق يعمل حالياً دون اتصال ولا توجد تسعيرة محفوظة محلياً.',
      freshness: 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...slots, lastIntent: 'fare_estimate', awaitingSlot: undefined },
        { ...frame, lastTopicId: 'driver_pricing' }
      ),
    };
  }

  if (!slots.originAreaName && !slots.destinationAreaName) {
    return {
      intent: 'fare_estimate',
      title: 'استفسار تسعيرة رسمية (حدد المسار)',
      replyText: `${
        ctxSummary ? `السياق النشط (${ctxSummary}) — ` : ''
      }لا أخمّن السعر دون معرفة الانطلاق والوجهة. هذه القراءة تعتمد على قواعد التسعيرة المحمّلة في جلستك (ليست تسعيرة لحظية من الشارع).`,
      bullets: [
        '(أ) مشوار فردي: اكتب «كم السعر من كريتر إلى المنصورة؟» أو «احجز لي من [منطقة] إلى [منطقة]».',
        '(ب) باص / مقعد مشترك الآن: افتح «خريطة الباصات» أو اكتب «هل يوجد باص إلى التواهي الآن؟».',
        '(ج) استفسار تعليمي: اكتب «كيف تتحدد الأسعار؟».',
      ],
      clarifyingQuestion: 'من أي منطقة ستنطلق وإلى أي منطقة تتجه؟',
      groundedSourceNote: `عدد قواعد التسعيرة المحمّلة في جلستك: ${rules.length}.`,
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...slots, lastIntent: 'fare_estimate', awaitingSlot: 'origin' },
        { ...frame, lastTopicId: 'driver_pricing' }
      ),
    };
  }

  if (!slots.originAreaName) {
    return {
      intent: 'fare_estimate',
      title: `تقدير السعر الرسمي إلى ${slots.destinationAreaName}${ctxSummary ? ` (${ctxSummary})` : ''}`,
      replyText: `فهمت أن الوجهة هي ${slots.destinationAreaName}${
        ctxSummary ? ` · (${ctxSummary})` : ''
      }. لحساب التسعيرة الرسمية من ملخص الجلسة المحمّل (دون تخمين)، أحتاج معرفة منطقة الانطلاق.`,
      bullets: [
        'تحتسب التسعيرة الرسمية حسب مسار (من ← إلى) ونوع المركبة في قواعد التطبيق.',
        ...(frame.passengersCount && frame.passengersCount > 1
          ? [`ملاحظة للـ ${frame.passengersCount} ركاب: في المركبات الفردية تكون التسعيرة للمشوار، بينما في المقاعد المشتركة تُعرض تسعيرة الخط المتاح من الخادم.`]
          : []),
      ],
      clarifyingQuestion: 'من أي منطقة ستبدأ الرحلة؟',
      groundedSourceNote: `ملخص الجلسة المحمّل (${rules.length} قاعدة تسعير).`,
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...slots, lastIntent: 'fare_estimate', awaitingSlot: 'origin' },
        { ...frame, lastTopicId: 'driver_pricing' }
      ),
    };
  }

  if (!slots.destinationAreaName) {
    return {
      intent: 'fare_estimate',
      title: `تقدير السعر الرسمي من ${slots.originAreaName}${ctxSummary ? ` (${ctxSummary})` : ''}`,
      replyText: `فهمت أن الانطلاق من ${slots.originAreaName}${
        ctxSummary ? ` · (${ctxSummary})` : ''
      }. أحتاج تحديد منطقة الوجهة لقراءة التسعيرة الرسمية المحمّلة دون تخمين.`,
      clarifyingQuestion: 'إلى أي منطقة ترغب بالوصول؟',
      groundedSourceNote: `ملخص الجلسة المحمّل (${rules.length} قاعدة تسعير).`,
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...slots, lastIntent: 'fare_estimate', awaitingSlot: 'destination' },
        { ...frame, lastTopicId: 'driver_pricing' }
      ),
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
        `لا توجد قاعدة تسعيرة رسمية منشورة حالياً لهذا المسار${
          ctxSummary ? ` (${ctxSummary})` : ''
        } في التطبيق، لذلك لا يمكنني تقديم سعر تقريبي غير موثق.`,
      groundedSourceNote: `عدد قواعد التسعيرة المتاحة في الجلسة: ${rules.length}.`,
      freshness: 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...slots, lastIntent: 'fare_estimate', awaitingSlot: undefined },
        { ...frame, lastTopicId: 'driver_pricing' }
      ),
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
  if (frame.passengersCount && frame.passengersCount > 1) {
    bullets.push(
      `العدد المطلوب في السياق: ${frame.passengersCount} ركاب — الأجرة المنشورة أعلاه هي للمركبة/القاعدة المسجلة ولا يتم مضاعفتها تخمينياً للمقاعد المشتركة.`
    );
  }

  return {
    intent: 'fare_estimate',
    title: `التسعيرة الرسمية: ${slots.originAreaName} ↔ ${slots.destinationAreaName}`,
    replyText: `هذه الأسعار مستخرجة مباشرة من قواعد التسعيرة الرسمية المحمّلة في جلستك${
      ctxSummary ? ` (${ctxSummary})` : ''
    }:`,
    bullets,
    groundedSourceNote: 'المصدر: قواعد التسعيرة الرسمية النشطة (لا يتم اختلاق أي رقم).',
    freshness: context.isOnline ? 'sessionSummary' : 'localCache',
    nextSlots: syncSlotsWithFrame(
      { ...slots, lastIntent: 'fare_estimate', awaitingSlot: undefined },
      { ...frame, lastTopicId: 'driver_pricing' }
    ),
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
      freshness: 'liveUnavailable',
      nextSlots: slots,
    };
  }

  const zone = context.zoneAvailability;
  const targetName = slots.originAreaName || slots.destinationAreaName;
  const targetId = slots.originAreaId || slots.destinationAreaId;
  const sourceDisclosure = context.isOnline
    ? 'مصدر الأرقام: ملخص الجلسة المحمّل (وليس تتبعاً لحظياً للباصات في الشارع).'
    : 'مصدر الأرقام: آخر ملخص محفوظ في جلستك (غير متصل — ليست قراءة لحظية).';
  const freshness: DataFreshnessStatus = context.isOnline ? 'sessionSummary' : 'liveUnavailable';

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
        freshness,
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
      groundedSourceNote: `${sourceDisclosure} أعداد مجمعة فقط لحماية خصوصية السائقين.`,
      freshness,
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
    groundedSourceNote: `${sourceDisclosure} أعداد مجمعة فقط بدون أي بيانات خاصة للسائقين.`,
    freshness,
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
      freshness: 'localCache',
      nextSlots: prevSlots,
    };
  }

  // 0) Explicit local session / ConversationFrame reset command («امسح السجل» / «ابدأ من جديد»)
  const isClearHowTo = /(كيف|شرح|ما هي|ايش|طريقه|هل يتم|هل ينمسح)/.test(norm);
  const wantsExplicitFrameReset =
    !isClearHowTo &&
    containsAny(norm, [
      /^(امسح السجل|مسح السجل|امسح السجل المحلي|حذف السجل|امسح المحادثه|مسح المحادثه|تصفير المحادثه|ابدا من جديد|موضوع جديد)$/,
      /\b(امسح السجل|حذف السجل|ابدا من جديد|تصفير الجلسه|غير الموضوع)\b/,
    ]);

  if (wantsExplicitFrameReset) {
    const isTopicResetOnly = /(ابدا من جديد|موضوع جديد|غير الموضوع)/.test(norm);
    return {
      intent: 'clear_history',
      title: isTopicResetOnly
        ? 'تم بدء موضوع جديد وتصفير سياق المتابعة'
        : 'تم تصفير سياق الجلسة — بانتظار تأكيد مسح السجل',
      replyText: isTopicResetOnly
        ? 'تم مسح سياق المسار والأسئلة السابقة في هذه الجلسة لتبدأ موضوعاً جديداً بنظافة.'
        : 'تم تصفير إطار المتابعة السياقي لهذه الجلسة فوراً (لن يتذكر المساعد المسار أو العدد السابق). لحذف سجل الرسائل المحفوظ محلياً نهائياً استخدم زر «مسح» في شريط التأكيد أو أيقونة سلة المهملات أعلى النافذة.',
      bullets: [
        'البديل المسموح: اكتب سؤالك الجديد مباشرة (لن يُنفّذ مسح الرسائل دون نقرة تأكيد صريحة).',
        'الخطوة التالية: اكتب مساراً أو سؤالاً جديداً، أو اضغط «مسح» إذا ظهر شريط التأكيد.',
      ],
      groundedSourceNote: 'تصفير إطار المتابعة المحلي فقط دون المساس بحسابك أو رحلاتك.',
      freshness: 'localCache',
      nextSlots: {},
    };
  }

  // 0.5) Deterministic Driver Onboarding & Verification Priority Guard
  // Runs BEFORE cross-role blocking & bus/route heuristics so queries like
  // «في اي مكان بالبرنامج انضم سائق باص» or «كيف اضيف نفسي كسائق» resolve
  // directly to `driver_apply` (never hijacked by `shared_buses` / `zone_availability`).
  if (hasDriverOnboardingIntent(norm)) {
    const onboardingTopicId = resolveDriverOnboardingTopicId(norm);
    const onboardingEntry =
      KNOWLEDGE_BASE_ENTRIES.find((e) => e.id === onboardingTopicId) ||
      KNOWLEDGE_BASE_ENTRIES.find((e) => e.id === 'driver_apply')!;
    const formatted = formatKnowledgeEntryReply(onboardingEntry, context);
    const prevFrame = getActiveFrame(prevSlots);
    const onboardingFrame: ConversationFrame = {
      ...prevFrame,
      lastTopicId: formatted.topicId || onboardingEntry.id,
    };
    return {
      intent: 'help',
      title: formatted.title,
      replyText: formatted.replyText,
      bullets: formatted.bullets,
      clarifyingQuestion: formatted.clarifyingQuestion,
      groundedSourceNote: formatted.groundedSourceNote,
      freshness: formatted.freshness || (context.isOnline ? 'localCache' : 'liveUnavailable'),
      nextSlots: syncSlotsWithFrame(
        {
          ...prevSlots,
          lastIntent: 'help',
          awaitingSlot: undefined,
        },
        onboardingFrame
      ),
    };
  }

  // 1) Cross-role refusal guard (Zero Leakage + Role/Connectivity Contrast)
  const crossRole = isCrossRoleViolation(norm, context);
  if (crossRole.denied) {
    const contrast = buildRoleOrConnectivityContrastReply({
      context,
      conflictType: 'role',
      requestedLabel: 'هذا الإجراء',
    });
    return {
      intent: 'cross_role_denied',
      title: 'طلب خارج نطاق الصلاحية',
      replyText: `${crossRole.reason} ${contrast.bullets[0]}`,
      bullets: contrast.bullets,
      groundedSourceNote: 'حماية RBAC مفعّلة لمنع تسرب البيانات بين الأدوار.',
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
      nextSlots: prevSlots,
    };
  }

  // 2) Extract fresh entities and maintain multi-slot ConversationFrame
  const { origin, destination } = extractOriginAndDestination(norm, context);
  const vehicleType = extractVehicleType(norm);
  const availabilityTarget = extractAvailabilityTarget(norm);
  const numericAmount = extractNumericAmount(norm);
  const refId = extractReferenceId(rawText);
  const passengersCount = extractPassengersCount(norm);
  const frameMode = extractFrameMode(norm);
  const timeWindow = extractTimeWindow(norm);

  const prevFrame = getActiveFrame(prevSlots);
  const nextFrame: ConversationFrame = { ...prevFrame };
  let nextSlots: AssistantSlotState = { ...prevSlots };

  // Handle explicit reverse/return trip coreference («طيب والعودة» / «والرجعة»)
  const wantsReturnSwap =
    !origin &&
    !destination &&
    containsAny(norm, [/(والعوده|العوده|والرجعه|الرجعه|والرجوع|بالعكس|طريق العوده)/]);

  if (wantsReturnSwap) {
    const oldOrigin = prevFrame.origin;
    const oldDest = prevFrame.destination;
    nextFrame.origin = oldDest;
    nextFrame.destination = oldOrigin;
    nextSlots.originAreaId = oldDest?.id;
    nextSlots.originAreaName = oldDest?.name;
    nextSlots.destinationAreaId = oldOrigin?.id;
    nextSlots.destinationAreaName = oldOrigin?.name;
    nextSlots.awaitingSlot = undefined;
  } else if (prevSlots.awaitingSlot === 'origin' && origin && !destination) {
    nextSlots.originAreaId = origin.id;
    nextSlots.originAreaName = origin.name;
    nextFrame.origin = origin;
    nextSlots.awaitingSlot = undefined;
  } else if (prevSlots.awaitingSlot === 'destination' && (destination || origin)) {
    const picked = destination || origin!;
    nextSlots.destinationAreaId = picked.id;
    nextSlots.destinationAreaName = picked.name;
    nextFrame.destination = picked;
    nextSlots.awaitingSlot = undefined;
  } else if (origin || destination) {
    // Explicit new route overrides stale opposite endpoint when user switches route cleanly
    if (origin && destination) {
      nextFrame.origin = origin;
      nextFrame.destination = destination;
      nextSlots.originAreaId = origin.id;
      nextSlots.originAreaName = origin.name;
      nextSlots.destinationAreaId = destination.id;
      nextSlots.destinationAreaName = destination.name;
    } else if (origin) {
      nextFrame.origin = origin;
      nextSlots.originAreaId = origin.id;
      nextSlots.originAreaName = origin.name;
      if (!prevSlots.awaitingSlot) {
        nextFrame.destination = undefined;
        nextSlots.destinationAreaId = undefined;
        nextSlots.destinationAreaName = undefined;
      }
    } else if (destination) {
      nextFrame.destination = destination;
      nextSlots.destinationAreaId = destination.id;
      nextSlots.destinationAreaName = destination.name;
      if (!prevSlots.awaitingSlot) {
        nextFrame.origin = undefined;
        nextSlots.originAreaId = undefined;
        nextSlots.originAreaName = undefined;
      }
    }
  } else if (prevFrame.origin || prevFrame.destination) {
    // Preserve active frame entities across coreference follow-ups
    if (prevFrame.origin) {
      nextSlots.originAreaId = prevFrame.origin.id;
      nextSlots.originAreaName = prevFrame.origin.name;
    }
    if (prevFrame.destination) {
      nextSlots.destinationAreaId = prevFrame.destination.id;
      nextSlots.destinationAreaName = prevFrame.destination.name;
    }
  }

  if (vehicleType) nextSlots.vehicleType = vehicleType;
  if (availabilityTarget) nextSlots.targetAvailability = availabilityTarget;
  if (numericAmount !== undefined) nextSlots.targetPriceYer = numericAmount;
  if (passengersCount !== undefined) nextFrame.passengersCount = passengersCount;
  if (frameMode) nextFrame.mode = frameMode;
  if (timeWindow) nextFrame.timeWindow = timeWindow;
  if (refId) {
    if (refId.toLowerCase().startsWith('trp_')) nextSlots.targetTripId = refId;
    if (refId.toLowerCase().startsWith('req_')) nextSlots.targetRequestId = refId;
  }

  nextSlots = syncSlotsWithFrame(nextSlots, nextFrame);

  // 3) Greetings, Help & Coreference Check before routing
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
          ? 'مرحباً بك! أستطيع تعريفك بمزايا «على وين» (الحجز الفردي، المقاعد المشتركة، الخرائط، التسعيرة، التقديم كسائق، والعمل دون إنترنت). سجّل دخولك للوصول إلى الأدوات الفعلية.'
          : audience === 'passenger'
          ? 'مرحباً! كيف أساعدك اليوم في الحجز الفردي، المقاعد المشتركة، التسعيرة المعتمدة، توفر السائقين، رحلاتك، أو الإرشادات؟'
          : audience === 'driver'
          ? 'مرحباً كابتن! كيف أساعدك في حالة التوفر، طلبات الركاب والمقاعد المشتركة، تسعيرتك الافتراضية، رحلاتك، أو المحادثات؟'
          : 'مرحباً! كيف أساعدك في الملخصات التشغيلية وملخص التوجيه المسموح بهما ضمن صلاحيات جلستك؟',
      groundedSourceNote: context.isOnline
        ? 'لا يُنفّذ أي تعديل إلا عبر بطاقة تأكيد صريحة.'
        : 'أنت غير متصل حالياً — العرض يقتصر على البيانات المحمّلة محلياً.',
      freshness: context.isOnline ? 'localCache' : 'liveUnavailable',
      nextSlots,
    };
  }

  // Coreference A: Offline condition of the CURRENT topic/mode («وشرطه بدون نت» / «طيب بدون نت»)
  const isOfflineConditionFollowUp =
    containsAny(norm, [
      /(شرطه|وشرطه|شروطه|وضعه|وبدون|ودون).*(انترنت|نت)|^(وبدون|بدونه|بدون) (انترنت|نت)$/,
    ]) &&
    Boolean(prevFrame.lastTopicId || prevFrame.mode || prevFrame.destination || prevFrame.origin);

  if (isOfflineConditionFollowUp) {
    const activeTopicId =
      prevFrame.lastTopicId ||
      (prevFrame.mode === 'bus' || prevFrame.mode === 'shared'
        ? 'shared_buses'
        : prevFrame.mode === 'single'
        ? 'individual_booking'
        : 'offline_first');
    const matchedEntry =
      KNOWLEDGE_BASE_ENTRIES.find((e) => e.id === activeTopicId) ||
      KNOWLEDGE_BASE_ENTRIES.find((e) => e.id === 'offline_first')!;
    const routeTag =
      nextFrame.origin?.name && nextFrame.destination?.name
        ? ` (${nextFrame.origin.name} ← ${nextFrame.destination.name})`
        : nextFrame.destination?.name
        ? ` (إلى ${nextFrame.destination.name})`
        : '';
    return {
      intent: 'help',
      title: `شرط «${matchedEntry.title}» دون إنترنت${routeTag}`,
      replyText: `${matchedEntry.offlineBehavior} المتطلب الأساسي: ${matchedEntry.requirements}`,
      bullets: [
        `الموضوع النشط: ${matchedEntry.title} («${matchedEntry.route}»).`,
        'منهجية Offline-First / IndexedDB: يعرض التطبيق البيانات المسموحة المحمّلة مسبقاً فقط عند الانقطاع ولا يخمّن أي توفر أو سعر.',
        'الخطوة التالية: للحجز أو القراءة اللحظية يلزم توفر اتصال بالإنترنت.',
      ],
      groundedSourceNote: 'ربط سياقي لحالة العمل دون إنترنت على الموضوع النشط.',
      freshness: context.isOnline ? 'localCache' : 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...nextSlots, lastIntent: 'help', awaitingSlot: undefined },
        { ...nextFrame, lastTopicId: matchedEntry.id }
      ),
    };
  }

  // Coreference B: Return trip swap follow-up («طيب والعودة»)
  if (wantsReturnSwap) {
    if (!nextFrame.origin && !nextFrame.destination) {
      return {
        intent: 'unknown_or_unavailable',
        title: 'تحديد مسار العودة',
        replyText: 'لم يسبق تحديد مسار في الجلسة الحالية لعكس اتجاه العودة.',
        clarifyingQuestion: 'من أي منطقة ستنطلق في العودة وإلى أي منطقة تتجه؟',
        freshness: 'localCache',
        nextSlots,
      };
    }
    if (prevSlots.lastIntent === 'fare_estimate' || nextFrame.mode === 'single') {
      return handleFareEstimate(context, nextSlots);
    }
    const disambig = buildSafeDisambiguationReply({
      context,
      originAreaName: nextFrame.origin?.name,
      destinationAreaName: nextFrame.destination?.name,
      hasNowWord: nextFrame.timeWindow === 'الآن',
      hasBusWord: nextFrame.mode === 'bus' || nextFrame.mode === 'shared',
    });
    return {
      intent: 'zone_availability',
      title: `اتجاه العودة: ${disambig.title}`,
      replyText: `تم عكس المسار حسب طلبك للعودة${
        nextFrame.origin?.name && nextFrame.destination?.name
          ? ` (من ${nextFrame.origin.name} إلى ${nextFrame.destination.name})`
          : nextFrame.origin?.name
          ? ` (الانطلاق من ${nextFrame.origin.name})`
          : ''
      }. ${disambig.replyText}`,
      bullets: disambig.bullets,
      clarifyingQuestion: disambig.clarifyingQuestion,
      groundedSourceNote: disambig.groundedSourceNote,
      freshness: disambig.freshness || (context.isOnline ? 'sessionSummary' : 'liveUnavailable'),
      nextSlots: syncSlotsWithFrame({ ...nextSlots, awaitingSlot: undefined }, nextFrame),
    };
  }

  if (
    containsAny(norm, [
      /(مساعده|ماذا تعرف|ما تعرف|ايش تعرف|وش تعرف|ما صلاحياتي|ايش صلاحياتي|وش صلاحياتي|صلاحياتي|حدود صلاحياتي|ماذا تستطيع|كيف استعمل (?:التطبيق|البرنامج)|كيف ابدا|ابدا من وين|كيف استخدم (?:التطبيق|البرنامج|المساعد)|وش تقدر|ايش تقدر|اوامر|الاوامر|الخدمات المتاحه|دليل (?:البرنامج|التطبيق)|شرح البرنامج|شرح التطبيق|مين انت|من انت|خيارات|قائمه|menu|commands|options|مزايا التطبيق|مزايا البرنامج)/,
    ]) ||
    norm === '?' ||
    rawText.trim() === '؟'
  ) {
    return buildRoleHelp(context, nextSlots);
  }

  // (P1) Educational / Guide / Onboarding guard BEFORE operational booking/read heuristics:
  // Handles queries like «كيف اضيف نفسي كسائق», «تقديم كسائق», «المستندات المطلوبة»,
  // «حالة التوثيق», «كيف يعمل التطبيق بدون نت», or «كيف أحجز مقعد مشترك» accurately,
  // while leaving live fare/bus-now/bare-area queries for P2–P4.
  const hasExplicitActionCommand = containsAny(norm, [
    /(احجز لي|احجز مقعد|الغاء|الغي|كنسل|خليني متاح|خليني مشغول|خليني غير متصل|عدل سعري|غير سعري|اقبل الطلب|ارفض الطلب|علم الاشعارات)/,
  ]);
  const kbHits = searchKnowledgeBase(norm, audience, nextFrame, normalizeAssistantInput);
  const topKbHit = kbHits[0];
  const isExplicitEducationalPhrase = containsAny(norm, [
    /(شرح|كيف يعمل|كيف استخدم|كيف احجز|كيف اقدم|كيف اصير|كيف اضيف|كيف اشتكي|كيف ارفع|كيف اتواصل|كيف تتحدد|كيف اقيم|في اي مكان|باي مكان|ما هي|ايش هي|ما هو|ماهو|طريقه|تقديم ك(?:سايق|سائق)|انضمام ك(?:سايق|سائق)|اضيف نفسي|اضف نفسي|اضافه نفسي|احول حسابي ل(?:سايق|سائق)|اسجل كابتن|اسجل ك(?:سايق|سائق)|اصير (?:سايق|سائق)|شروط ال(?:سايق|سائق)|شروط التقديم|شروط الانضمام|شروط التوثيق|حاله التوثيق|المستندات المطلوبه|الاوراق المطلوبه|ال(?:وثايق|وثائق) المطلوبه|على خط السير|خط السير|مخطط المقاعد|الحجز الذري|طلب راكب مرجعي|نشر خط سير|تقييم المشوار|تقييم ال(?:سايق|سائق)|اشتراك ال(?:سايق|سائق)|الاشتراك الشهري|فتره تجريبيه|حسابي|توثيق الواتساب|تثبيت التطبيق|حزمه ال(?:خرايط|خرائط)|سياسه الاستخدام|بدون انترنت|دون انترنت|اوفلاين|indexeddb|بطاقه تاكيد|بطاقات التاكيد|مسح السجل|حذف السجل|وين المحادث|اين المحادث|وين الاشعار|اين الاشعار|وين الشكاوي|اين الشكاوي|وين خريطه|اين خريطه|وين الخريطه|وين التقييم|اين التقييم)/,
  ]);
  const isOperationalFareQuery =
    !isExplicitEducationalPhrase &&
    containsAny(norm, [
      /(بكم|كم السعر|كم سعر|كم يصير|كم بيكون|كم بيطلع|كم يطلع|كم ياخذ|كم التوصيل|كم المشوار)/,
    ]);
  const isOperationalBusNowQuery =
    !isExplicitEducationalPhrase &&
    (containsAny(norm, [
      /(هل يوجد|هل فيه|هل في|يوجد|فيه|متوفر|متاح).*(باص|فاص|مقعد|خط|سائق)/,
      /(باص|باصات|فاص|مقعد|مقاعد|خط|خطوط).*(الان|الحين|الي |من )/,
    ]) ||
      (/(باص|باصات|فاص|مقعد|مقاعد|خط|خطوط)/.test(norm) && Boolean(origin || destination)));
  const isBareAreaOnly =
    Boolean(origin || destination) &&
    !isExplicitEducationalPhrase &&
    norm
      .split(/\s+/)
      .filter((w) => w && !['من', 'الي', 'في', 'عن', 'على', 'ل'].includes(w)).length <= 2;
  const isOperationalPersonalRead = containsAny(norm, [
    /(طلباتي|طلبي|رحلاتي|رحلتي|حالتي|سعري الافتراضي|تسعيرتي|ارباحي|دخلي|كم سائق|سائقين متاحين|طلبات المقاعد|طلبات معلقه|احصائيات التشغيل)/,
  ]);

  const shouldRunP1Kb =
    Boolean(topKbHit) &&
    !hasExplicitActionCommand &&
    !isOperationalFareQuery &&
    !isOperationalBusNowQuery &&
    !isBareAreaOnly &&
    !isOperationalPersonalRead &&
    (topKbHit!.score >= 62 || (isExplicitEducationalPhrase && topKbHit!.score >= 40));

  if (shouldRunP1Kb && topKbHit) {
    if (topKbHit.entry.id === 'capabilities_overview') {
      return buildRoleHelp(context, nextSlots);
    }
    const formatted = formatKnowledgeEntryReply(topKbHit.entry, context);
    const topicFrame: ConversationFrame = {
      ...nextFrame,
      lastTopicId: formatted.topicId || topKbHit.entry.id,
    };
    return {
      intent: 'help',
      title: formatted.title,
      replyText: formatted.replyText,
      bullets: formatted.bullets,
      clarifyingQuestion: formatted.clarifyingQuestion,
      groundedSourceNote: formatted.groundedSourceNote,
      freshness: formatted.freshness || (context.isOnline ? 'localCache' : 'liveUnavailable'),
      nextSlots: syncSlotsWithFrame(
        {
          ...nextSlots,
          lastIntent: 'help',
          awaitingSlot: undefined,
        },
        topicFrame
      ),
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

  // Coreference C: Seat/passenger count adjustment follow-up («ولو مقعدين؟» / «لراكبين؟»)
  const isPassengerCountFollowUp =
    passengersCount !== undefined &&
    !origin &&
    !destination &&
    !hasExplicitActionCommand &&
    !containsAny(norm, [/(بكم|سعر|تسعيره|تكلفه|اجره|كم يصير|كم يطلع)/]) &&
    Boolean(nextFrame.origin || nextFrame.destination || nextFrame.mode || prevSlots.lastIntent);

  if (isPassengerCountFollowUp) {
    if (prevSlots.lastIntent === 'fare_estimate' || nextFrame.mode === 'single') {
      return handleFareEstimate(context, nextSlots);
    }
    const routeText =
      nextFrame.origin && nextFrame.destination
        ? `من ${nextFrame.origin.name} إلى ${nextFrame.destination.name}`
        : nextFrame.destination
        ? `إلى ${nextFrame.destination.name}`
        : nextFrame.origin
        ? `من ${nextFrame.origin.name}`
        : 'المسار المحدد';
    return {
      intent: 'zone_availability',
      title: `تحديث السياق (${passengersCount} ركاب / مقاعد) — ${routeText}`,
      replyText: `تم تحديث طلبك إلى ${passengersCount} ركاب ضمن إطار المتابعة (${frameContextLabel(
        nextFrame
      )}). توفر المقاعد الفعلي يتحقق منه الخادم عند فتح «خريطة الباصات» أو إرسال طلب حجز مؤكد.`,
      bullets: [
        'لمعرفة التسعيرة الرسمية للمسار: اكتب «كم السعر من [المنطقة] إلى [المنطقة]؟».',
        nextFrame.mode === 'bus' || nextFrame.mode === 'shared'
          ? 'لتجهيز حجز مقاعد مشتركة: اكتب «احجز مقعد مشترك من [المنطقة] إلى [المنطقة]».'
          : 'لتجهيز مشوار فردي: اكتب «احجز لي من [المنطقة] إلى [المنطقة]».',
      ],
      clarifyingQuestion: !nextFrame.origin
        ? 'من أي منطقة ستنطلق؟'
        : !nextFrame.destination
        ? 'إلى أي منطقة تتجه؟'
        : 'هل تريد معرفة التسعيرة أم تجهيز بطاقة تأكيد؟',
      groundedSourceNote: 'تحديث سياق المتابعة المحلي (لا تُخمن أعداد مقاعد لحظية).',
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...nextSlots, lastIntent: 'zone_availability', awaitingSlot: undefined },
        nextFrame
      ),
    };
  }

  // 5) Clear 3-way intent separation:
  //    (a) Live bus / route / shared-seat availability «الآن»
  //    (b) Individual trip / booking request (explicit or incomplete -> disambiguate)
  //    (c) Educational / how-to (handled above by searchKnowledgeBase / buildRoleHelp)
  const hasNowWord = /\bالان\b/.test(norm);
  const hasBusOrRouteWord = /(باص|باصات|خط|خطوط|مقعد|مقاعد|مشترك|ميكرو|كوستر)/.test(norm);
  const hasFareWord = /(بكم|سعر|تسعيره|تكلفه|اجره|كم يصير|كم يطلع|كم ياخذ|كم التوصيل|كم المشوار)/.test(norm);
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
      title: routeDesc ? `باص / مقعد مشترك الآن: ${routeDesc}` : 'باص / مقعد مشترك الآن',
      replyText: `${
        !context.isOnline
          ? 'أنت غير متصل بالإنترنت حالياً — القراءة اللحظية لتوفر الباصات غير متوفرة.'
          : 'القراءة اللحظية لتوفر باص أو مقعد محدد غير مؤكدة دون استعلام مباشر من الخادم.'
      } ${loadedAreaNote}`,
      bullets: [
        'للتحقق اللحظي من الخطوط والمقاعد المتاحة: افتح قسم «خريطة الباصات» أثناء الاتصال بالإنترنت.',
        routeDesc
          ? `(أ) باص / مقعد مشترك: لحجز مقعد فعلي اكتب «احجز مقعد مشترك ${routeDesc}» (تظهر بطاقة تأكيد صريحة).`
          : '(أ) باص / مقعد مشترك: لحجز مقعد اكتب «احجز مقعد مشترك من [المنطقة] إلى [المنطقة]».',
        routeDesc
          ? `(ب) مشوار فردي: إذا كنت تقصد سيارة/مشواراً خاصاً اكتب «احجز لي ${routeDesc}».`
          : '(ب) مشوار فردي: اكتب «احجز لي من [المنطقة] إلى [المنطقة]».',
        '(ج) استفسار تعليمي / تسعيرة: اكتب «كم السعر من [المنطقة] إلى [المنطقة]؟» أو «شرح الباصات والمقاعد المشتركة».',
      ],
      clarifyingQuestion: 'هل تقصد: (أ) باص/مقعد مشترك الآن، (ب) مشوار فردي، أم (ج) استفسار تعليمي/تسعيرة؟',
      groundedSourceNote: context.isOnline
        ? 'تم الفصل الصريح بين «باص/مقعد مشترك الآن» و«مشوار فردي» و«استفسار تعليمي» — لم يُنشأ أي حجز.'
        : 'غير متصل بالإنترنت — ملخص جلسة محلي فقط.',
      freshness: context.isOnline ? 'sessionSummary' : 'liveUnavailable',
      nextSlots: syncSlotsWithFrame(
        { ...nextSlots, lastIntent: 'zone_availability', awaitingSlot: undefined },
        { ...nextFrame, mode: nextFrame.mode || 'bus', lastTopicId: 'shared_buses' }
      ),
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
  if (containsAny(norm, [/(بكم|سعر|تسعيره|تكلفه|اجره|كم يصير|كم بيكون|كم بيطلع|كم يطلع|كم ياخذ|كم التوصيل|كم المشوار)/])) {
    if (context.role === 'driver' && !origin && !destination && !nextSlots.originAreaName && !nextSlots.destinationAreaName) {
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

  // (P3) Secondary Knowledge Base catch for shorter valid informational queries (e.g., «توثيق», «شكوى», «جدولة»)
  if (topKbHit && topKbHit.score >= 44 && !origin && !destination) {
    if (topKbHit.entry.id === 'capabilities_overview') {
      return buildRoleHelp(context, nextSlots);
    }
    const formatted = formatKnowledgeEntryReply(topKbHit.entry, context);
    return {
      intent: 'help',
      title: formatted.title,
      replyText: formatted.replyText,
      bullets: formatted.bullets,
      clarifyingQuestion: formatted.clarifyingQuestion,
      groundedSourceNote: formatted.groundedSourceNote,
      freshness: formatted.freshness || (context.isOnline ? 'localCache' : 'liveUnavailable'),
      nextSlots: syncSlotsWithFrame(
        {
          ...nextSlots,
          lastIntent: 'help',
          awaitingSlot: undefined,
        },
        { ...nextFrame, lastTopicId: formatted.topicId || topKbHit.entry.id }
      ),
    };
  }

  // (P4) Safe Intent Disambiguation for short/colloquial/area-only phrasing
  // (NEVER creates a fake booking or guesses missing prices/buses!)
  if (
    origin ||
    destination ||
    (!isExplicitEducationalPhrase &&
      (nextSlots.originAreaName ||
        nextSlots.destinationAreaName ||
        hasNowWord ||
        hasFareWord ||
        hasBusOrRouteWord))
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
        freshness: disambig.freshness || (context.isOnline ? 'sessionSummary' : 'liveUnavailable'),
        nextSlots: { ...nextSlots, awaitingSlot: undefined },
      };
    }
    return buildNonPassengerRouteGuidance(context, nextSlots);
  }

  // (P5) Nearest-knowledge domain fallback BEFORE generic unknown/welcome card
  const hasDomainKeyword = containsAny(norm, [
    /(سايق|سائق|كابتن|سواق|اضيف نفسي|تسجيل|تقديم|انضمام|انضم|توثيق|مستند|وثايق|وثائق|اوراق|باص|فاص|خط|مقعد|مشوار|توصيل|رحله|سعر|تسعيره|خريطه|محادث|دردش|اشعار|تنبيه|شكوي|شكوى|بلاغ|مجدول|موعد|انترنت|نت|اوفلاين|تاكيد|سجل|ملف شخصي|تقييم|اشتراك|حسابي|تثبيت|واتساب|لوحه القياده|تدقيق)/,
  ]);
  if (hasDomainKeyword) {
    const inferredEntryId = topKbHit?.entry.id
      ? topKbHit.entry.id
      : /(على خط السير|مخطط المقاعد|الحجز الذري|طلب راكب مرجعي|نشر خط سير)/.test(norm)
      ? 'shared_routes_live'
      : /(تقييم|نجوم)/.test(norm)
      ? 'trip_ratings'
      : /(اشتراك|فتره تجريبيه|تجديد الاشتراك)/.test(norm)
      ? 'driver_subscription'
      : /(حسابي|توثيق الواتساب|كلمه المرور|تثبيت التطبيق|سياسه الاستخدام|ملف شخصي)/.test(norm)
      ? 'account_profile_auth'
      : audience === 'admin' && /(اقسام الاداره|لوحه القياده|سجل التدقيق|التحليلات والتقارير)/.test(norm)
      ? 'admin_workspace'
      : /(توثيق|اعتماد)/.test(norm)
      ? 'driver_verification_status'
      : /(مستند|وثايق|وثائق|اوراق)/.test(norm)
      ? 'driver_verification_docs'
      : /(سايق|سائق|كابتن|سواق|اضيف|تقديم|انضمام|انضم|تسجيل)/.test(norm)
      ? 'driver_apply'
      : /(باص|فاص|خط|مقعد)/.test(norm)
      ? 'shared_buses'
      : /(سعر|تسعير)/.test(norm)
      ? 'driver_pricing'
      : /(خريطه)/.test(norm)
      ? 'maps_availability'
      : /(محادث|دردش)/.test(norm)
      ? 'chats'
      : /(اشعار|تنبيه)/.test(norm)
      ? 'notifications'
      : /(شكوي|شكوى|بلاغ)/.test(norm)
      ? 'complaints'
      : /(مجدول|موعد)/.test(norm)
      ? 'scheduled_trips'
      : /(نت|انترنت|اوفلاين)/.test(norm)
      ? 'offline_first'
      : /(تاكيد)/.test(norm)
      ? 'confirmations'
      : /(سجل)/.test(norm)
      ? 'clear_history'
      : 'individual_booking';

    const fallbackEntry =
      topKbHit?.entry || KNOWLEDGE_BASE_ENTRIES.find((e) => e.id === inferredEntryId);

    if (fallbackEntry) {
      const formatted = formatKnowledgeEntryReply(fallbackEntry, context);
      return {
        intent: 'help',
        title: formatted.title,
        replyText: formatted.replyText,
        bullets: formatted.bullets,
        clarifyingQuestion: formatted.clarifyingQuestion,
        groundedSourceNote: formatted.groundedSourceNote,
        freshness: formatted.freshness || (context.isOnline ? 'localCache' : 'liveUnavailable'),
        nextSlots: syncSlotsWithFrame(
          { ...nextSlots, lastIntent: 'help', awaitingSlot: undefined },
          { ...nextFrame, lastTopicId: formatted.topicId || fallbackEntry.id }
        ),
      };
    }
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
    freshness: unknownReply.freshness || (!context.isOnline ? 'liveUnavailable' : 'localCache'),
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
