/**
 * Bilingual notification copy.
 *
 * Arabic is first-class, not a translation afterthought — most Washy Washy customers
 * will read Arabic by default. Tone is deliberately warm and short; these land
 * on a lock screen, sometimes at 3 AM.
 */

export interface Template {
  key: string;
  titleAr: string;
  titleEn: string;
  bodyAr: (v: Vars) => string;
  bodyEn: (v: Vars) => string;
  channelId?: string;
  timeSensitive?: boolean;
}

export interface Vars {
  reference?: string;
  carLabel?: string;
  cleanerName?: string;
  etaMinutes?: number;
  time?: string;
  amount?: string;
  planName?: string;
  count?: number;
  reason?: string;
  parkingSpot?: string;
  attempts?: number;
}

export const TEMPLATES = {
  BOOKING_CONFIRMED: {
    key: 'BOOKING_CONFIRMED',
    titleAr: 'تم تأكيد حجزك ✅',
    titleEn: 'Booking confirmed ✅',
    bodyAr: (v) => `سنغسل ${v.carLabel} يوم ${v.time}. رقم الحجز ${v.reference}`,
    bodyEn: (v) => `We'll wash your ${v.carLabel} on ${v.time}. Reference ${v.reference}`,
  },

  CLEANER_EN_ROUTE: {
    key: 'CLEANER_EN_ROUTE',
    titleAr: 'الفني في الطريق 🚐',
    titleEn: 'Your cleaner is on the way 🚐',
    bodyAr: (v) => `${v.cleanerName} في طريقه إليك — يصل خلال ${v.etaMinutes} دقيقة`,
    bodyEn: (v) => `${v.cleanerName} is heading to you — about ${v.etaMinutes} minutes away`,
  },

  WASH_STARTED: {
    key: 'WASH_STARTED',
    titleAr: 'بدأ الغسيل 🧼',
    titleEn: 'Wash started 🧼',
    bodyAr: (v) => `بدأنا العمل على ${v.carLabel}. سنرسل لك الصور عند الانتهاء.`,
    bodyEn: (v) => `We've started on your ${v.carLabel}. Photos will follow when we're done.`,
  },

  WASH_COMPLETED: {
    key: 'WASH_COMPLETED',
    titleAr: 'سيارتك جاهزة ✨',
    titleEn: 'Your car is ready ✨',
    bodyAr: (v) => `انتهينا من ${v.carLabel}. اضغط لرؤية صور قبل وبعد.`,
    bodyEn: (v) => `${v.carLabel} is done. Tap to see the before and after photos.`,
  },

  /**
   * The night-shift signature moment. Quiet channel, no sound — the customer
   * reads it when they wake up, which is exactly the product promise.
   */
  NIGHT_COMPLETED: {
    key: 'NIGHT_COMPLETED',
    titleAr: 'صباح الخير ☀️ سيارتك نظيفة',
    titleEn: 'Good morning ☀️ your car is clean',
    bodyAr: (v) => `غسلنا ${v.carLabel} ليلاً بينما كنت نائماً. الصور بالداخل.`,
    bodyEn: (v) => `We washed your ${v.carLabel} overnight while you slept. Photos inside.`,
    channelId: 'washy_night_quiet',
  },

  NIGHT_DEFERRED: {
    key: 'NIGHT_DEFERRED',
    titleAr: 'تم نقل موعدك إلى الصباح',
    titleEn: 'Moved to the morning',
    bodyAr: (v) => `لم نتمكن من تشغيل الوردية الليلية في منطقتك. موعدك الجديد ${v.time} وأعدنا رسوم الليل.`,
    bodyEn: (v) => `We couldn't run the night shift in your area. You're now booked for ${v.time}, and the night fee has been removed.`,
  },

  CAR_UNREACHABLE: {
    key: 'CAR_UNREACHABLE',
    titleAr: 'لم نتمكن من الوصول إلى سيارتك',
    titleEn: "We couldn't reach your car",
    bodyAr: (v) => `انتظر الفني عند ${v.parkingSpot} ولم يجد السيارة. تواصل معنا لإعادة الجدولة.`,
    bodyEn: (v) => `Our cleaner waited at ${v.parkingSpot} but couldn't find the car. Contact us to rebook.`,
  },

  OPS_CANCELLED: {
    key: 'OPS_CANCELLED',
    titleAr: 'اعتذار — تم إلغاء حجزك',
    titleEn: 'Sorry — your booking was cancelled',
    bodyAr: (v) => `ألغينا حجز ${v.reference}: ${v.reason}. تم إرجاع المبلغ بالكامل.`,
    bodyEn: (v) => `We cancelled ${v.reference}: ${v.reason}. You've been refunded in full.`,
  },

  // ── Subscriptions ──

  SUBSCRIPTION_ACTIVE: {
    key: 'SUBSCRIPTION_ACTIVE',
    titleAr: 'اشتراكك فعّال 🎉',
    titleEn: 'Your plan is active 🎉',
    bodyAr: (v) => `${v.planName} جاهز. أول غسلة يوم ${v.time}.`,
    bodyEn: (v) => `${v.planName} is live. Your first wash is on ${v.time}.`,
  },

  SUBSCRIPTION_RENEWED: {
    key: 'SUBSCRIPTION_RENEWED',
    titleAr: 'تم تجديد اشتراكك',
    titleEn: 'Plan renewed',
    bodyAr: (v) => `جددنا ${v.planName} بمبلغ ${v.amount}. لديك ${v.count} غسلات هذا الشهر.`,
    bodyEn: (v) => `${v.planName} renewed for ${v.amount}. You have ${v.count} washes this month.`,
  },

  PAYMENT_FAILED: {
    key: 'PAYMENT_FAILED',
    titleAr: 'لم تنجح عملية الدفع',
    titleEn: "Payment didn't go through",
    bodyAr: (v) => `تعذّر خصم ${v.amount} من بطاقتك. سنحاول مرة أخرى — أو حدّث بطاقتك الآن.`,
    bodyEn: (v) => `We couldn't charge ${v.amount} to your card. We'll retry — or update your card now.`,
  },

  PAYMENT_FAILED_FINAL: {
    key: 'PAYMENT_FAILED_FINAL',
    titleAr: 'تم إيقاف اشتراكك',
    titleEn: 'Your plan has been cancelled',
    bodyAr: () => `بعد عدة محاولات لم ينجح الدفع، فأوقفنا الاشتراك. يمكنك إعادة الاشتراك في أي وقت.`,
    bodyEn: () => `After several failed attempts we've cancelled your plan. You can resubscribe any time.`,
  },

  SUBSCRIPTION_CANCELLED: {
    key: 'SUBSCRIPTION_CANCELLED',
    titleAr: 'تم إلغاء اشتراكك',
    titleEn: 'Plan cancelled',
    bodyAr: (v) => `ألغينا ${v.planName}. تبقى لديك ${v.count} غسلة حتى نهاية الفترة المدفوعة.`,
    bodyEn: (v) => `${v.planName} is cancelled. You still have ${v.count} wash(es) until your paid period ends.`,
  },

  SLOT_REMINDER: {
    key: 'SLOT_REMINDER',
    titleAr: 'غسلتك غداً',
    titleEn: 'Your wash is tomorrow',
    bodyAr: (v) => `موعد ${v.carLabel} ${v.time}. يمكنك التغيير حتى ٦ ساعات قبل الموعد.`,
    bodyEn: (v) => `${v.carLabel} is booked for ${v.time}. You can still change it up to 6 hours before.`,
  },

  // ── Cleaner-facing ──

  JOB_OFFER: {
    key: 'JOB_OFFER',
    titleAr: 'مهمة جديدة 🔔',
    titleEn: 'New job available 🔔',
    bodyAr: (v) => `${v.carLabel} — على بعد ${v.count} متر. لديك ${v.etaMinutes} ثانية للقبول.`,
    bodyEn: (v) => `${v.carLabel} — ${v.count}m away. ${v.etaMinutes}s to accept.`,
    timeSensitive: true,
  },

  JOB_ASSIGNED: {
    key: 'JOB_ASSIGNED',
    titleAr: 'تم تعيين المهمة لك',
    titleEn: 'Job assigned to you',
    bodyAr: (v) => `${v.reference} — ${v.carLabel} عند ${v.parkingSpot}`,
    bodyEn: (v) => `${v.reference} — ${v.carLabel} at ${v.parkingSpot}`,
  },

  JOB_CANCELLED: {
    key: 'JOB_CANCELLED',
    titleAr: 'تم إلغاء المهمة',
    titleEn: 'Job cancelled',
    bodyAr: (v) => `ألغى العميل الحجز ${v.reference}.`,
    bodyEn: (v) => `The customer cancelled ${v.reference}.`,
  },

  NIGHT_ROUTE_ASSIGNED: {
    key: 'NIGHT_ROUTE_ASSIGNED',
    titleAr: 'خط سير الليلة جاهز 🌙',
    titleEn: 'Tonight\'s route is ready 🌙',
    bodyAr: (v) => `${v.count} محطات، تبدأ ${v.time}. راجع الخط قبل النوم.`,
    bodyEn: (v) => `${v.count} stops, starting ${v.time}. Review your route before you turn in.`,
  },
} satisfies Record<string, Template>;

export type TemplateKey = keyof typeof TEMPLATES;

export function render(
  key: TemplateKey,
  locale: 'ar' | 'en',
  vars: Vars,
): { title: string; body: string; channelId?: string; timeSensitive?: boolean } {
  const t = TEMPLATES[key] as Template;
  return {
    title: locale === 'ar' ? t.titleAr : t.titleEn,
    body: locale === 'ar' ? t.bodyAr(vars) : t.bodyEn(vars),
    channelId: t.channelId,
    timeSensitive: t.timeSensitive,
  };
}
