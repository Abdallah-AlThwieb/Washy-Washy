import 'package:flutter/widgets.dart';

/// App copy, Arabic first.
///
/// A hand-rolled table rather than ARB + codegen: it keeps the two languages
/// literally side by side, which is what makes it obvious when one drifts. The
/// app is fully RTL in Arabic — Flutter handles mirroring from `Directionality`
/// once the locale is set, so no layout code branches on language.
class S {
  const S(this.locale);

  final String locale;

  static S of(BuildContext context) =>
      S(Localizations.localeOf(context).languageCode == 'ar' ? 'ar' : 'en');

  bool get isArabic => locale == 'ar';
  String _(String ar, String en) => isArabic ? ar : en;

  // ── Onboarding & auth ────────────────────────────────────────────────────
  String get appName => _('Washy Washy', 'Washy Washy');
  String get tagline => _('غسيل سيارتك حيث ما كانت', 'A car wash that comes to your parking spot');
  String get nightPitch => _(
        'نغسل سيارتك ليلاً بين ١٢ و ٦ صباحاً — تصحى وهي نظيفة',
        'We wash overnight between 12 and 6 AM — you wake up to a clean car',
      );
  String get enterPhone => _('أدخل رقم هاتفك', 'Enter your phone number');
  String get phoneHint => _('٧٩ ١٢٣ ٤٥٦٧', '79 123 4567');
  String get sendCode => _('إرسال الرمز', 'Send code');
  String get enterCode => _('أدخل رمز التحقق', 'Enter the code');
  String codeSentTo(String phone) =>
      _('أرسلنا رمزاً إلى $phone', 'We sent a code to $phone');
  String get resendCode => _('إعادة الإرسال', 'Resend code');
  String resendIn(int seconds) => _('إعادة الإرسال خلال $seconds ثانية', 'Resend in ${seconds}s');
  String get verify => _('تحقق', 'Verify');

  // ── Home ─────────────────────────────────────────────────────────────────
  String get bookAWash => _('احجز غسلة', 'Book a wash');
  String get oneTimeWash => _('غسلة واحدة', 'One-time wash');
  String get monthlyPlan => _('اشتراك شهري', 'Monthly plan');
  String get myBookings => _('حجوزاتي', 'My bookings');
  String get upcoming => _('القادمة', 'Upcoming');
  String get past => _('السابقة', 'Past');
  String get noBookings => _('لا توجد حجوزات بعد', 'No bookings yet');

  // ── Booking flow ─────────────────────────────────────────────────────────
  String get chooseVehicle => _('اختر السيارة', 'Choose your vehicle');
  String get choosePackage => _('اختر الباقة', 'Choose a package');
  String get chooseLocation => _('حدد الموقع', 'Pin the location');
  String get chooseTime => _('اختر الوقت', 'Choose a time');
  String get addVehicle => _('إضافة سيارة', 'Add a vehicle');
  String get plateNumber => _('رقم اللوحة', 'Plate number');
  String get makeAndModel => _('النوع والموديل', 'Make and model');
  String get colour => _('اللون', 'Colour');

  String get parkingFloor => _('الطابق', 'Parking floor');
  String get parkingSpot => _('رقم الموقف', 'Spot number');
  String get parkingSpotHint => _('مثال: B2 — موقف ١٤', 'e.g. B2 — Spot 14');
  String get parkingSpotWhy => _(
        'بدون رقم الموقف قد لا يجد الفني سيارتك في المرآب',
        'Without the spot number our cleaner may not find your car in the garage',
      );
  String get accessNotes => _('تعليمات الدخول', 'Access instructions');
  String get accessNotesHint =>
      _('رمز البوابة، أو ماذا نقول للحارس', 'Gate code, or what to tell the guard');
  String get carPhoto => _('صورة السيارة في موقفها', 'Photo of the parked car');

  // ── Time windows ─────────────────────────────────────────────────────────
  String get morning => _('صباحاً', 'Morning');
  String get afternoon => _('ظهراً', 'Afternoon');
  String get evening => _('مساءً', 'Evening');
  String get night => _('ليلاً', 'Night');
  String get morningRange => _('٨ ص – ١٢ ظ', '8 AM – 12 PM');
  String get afternoonRange => _('١٢ ظ – ٥ م', '12 – 5 PM');
  String get eveningRange => _('٥ – ١٠ م', '5 – 10 PM');
  String get nightRange => _('١٢ – ٦ ص', '12 – 6 AM');
  String get nightBadge => _('الوردية الليلية', 'Night shift');
  String get nightExplainer => _(
        'ننجزها بينما أنت نائم. لا داعي لتحريك السيارة.',
        'We do it while you sleep. You never move the car.',
      );
  String get instantWash => _('الآن', 'Wash now');
  String get slotFull => _('محجوز بالكامل', 'Fully booked');
  String get slotClosed => _('انتهى وقت الحجز', 'Booking closed');

  // ── Utilities question ───────────────────────────────────────────────────
  String get utilityQuestion =>
      _('هل يتوفر ماء أو كهرباء في الموقع؟', 'Is water or power available on site?');
  String get utilityWhy => _(
        'إذا توفرا نرسل مركبة أخف ونمنحك خصماً',
        'If they are, we send a lighter van and pass you the saving',
      );
  String get waterAvailable => _('يوجد ماء', 'Water available');
  String get powerAvailable => _('يوجد كهرباء', 'Power available');
  String get neitherAvailable => _('لا يوجد — أحضروا كل شيء', 'Neither — bring everything');

  // ── Pricing ──────────────────────────────────────────────────────────────
  String get total => _('الإجمالي', 'Total');
  String get subtotal => _('المجموع الفرعي', 'Subtotal');
  String get tax => _('ضريبة المبيعات', 'Sales tax');
  String get discount => _('الخصم', 'Discount');
  String get promoCode => _('كود الخصم', 'Promo code');
  String get apply => _('تطبيق', 'Apply');
  String get payNow => _('ادفع الآن', 'Pay now');
  String get paymentMethod => _('طريقة الدفع', 'Payment method');
  String get card => _('بطاقة', 'Card');
  String get wallet => _('المحفظة', 'Wallet');
  String get cash => _('نقداً', 'Cash');

  // ── Tracking ─────────────────────────────────────────────────────────────
  String get trackWash => _('تتبع الغسلة', 'Track your wash');
  String get cleanerOnTheWay => _('الفني في الطريق', 'Your cleaner is on the way');
  String get cleanerArrived => _('وصل الفني', 'Your cleaner has arrived');
  String get washInProgress => _('جاري الغسيل', 'Wash in progress');
  String get washComplete => _('اكتمل الغسيل', 'Wash complete');
  String etaMinutes(int minutes) => _('يصل خلال $minutes دقيقة', 'Arriving in $minutes min');
  String get shareTracking => _('مشاركة رابط التتبع', 'Share tracking link');
  String get beforeAfter => _('قبل وبعد', 'Before & after');

  // ── Subscription ─────────────────────────────────────────────────────────
  String get plans => _('الباقات', 'Plans');
  String washesPerMonth(int n) => _('$n غسلات شهرياً', '$n washes per month');
  String get subscribeNow => _('اشترك الآن', 'Subscribe');
  String get manageePlan => _('إدارة الاشتراك', 'Manage plan');
  String get nextWash => _('الغسلة القادمة', 'Next wash');
  String get reschedule => _('تغيير الموعد', 'Reschedule');
  String get skipThisWeek => _('تخطي هذا الأسبوع', 'Skip this week');
  String get pausePlan => _('إيقاف مؤقت', 'Pause plan');
  String get resumePlan => _('استئناف', 'Resume');
  String get cancelPlan => _('إلغاء الاشتراك', 'Cancel plan');

  /// The 6-hour freeze, phrased as a live allowance rather than a restriction.
  String changeableFor(String remaining) => _(
        'يمكنك التغيير خلال $remaining',
        'You can still change this for $remaining',
      );
  String get slotLocked => _('لا يمكن التغيير', 'Locked in');
  String get slotLockedWhy => _(
        'أُغلق التعديل قبل ٦ ساعات من الموعد — المركبة مجهزة لهذه الجولة',
        'Changes close 6 hours before a wash — the van is already loaded for this run',
      );
  String get freeChangesLeft => _('تغييرات مجانية متبقية', 'free changes left');

  // ── Generic ──────────────────────────────────────────────────────────────
  String get next => _('التالي', 'Next');
  String get back => _('رجوع', 'Back');
  String get confirm => _('تأكيد', 'Confirm');
  String get cancel => _('إلغاء', 'Cancel');
  String get save => _('حفظ', 'Save');
  String get retry => _('إعادة المحاولة', 'Try again');
  String get contactSupport => _('تواصل معنا', 'Contact support');
  String get somethingWentWrong => _('حدث خطأ ما', 'Something went wrong');
  String get offline => _('لا يوجد اتصال بالإنترنت', 'You are offline');
  String get loading => _('جاري التحميل…', 'Loading…');
}

/// Formats fils as a JOD amount, in the right numerals for the locale.
String formatFils(int fils, {bool arabic = false}) {
  final value = (fils / 1000).toStringAsFixed(3);
  if (!arabic) return '$value JD';

  const western = '0123456789';
  const eastern = '٠١٢٣٤٥٦٧٨٩';
  final buffer = StringBuffer();
  for (final ch in value.split('')) {
    final idx = western.indexOf(ch);
    buffer.write(idx >= 0 ? eastern[idx] : ch);
  }
  return '${buffer.toString()} د.أ';
}
