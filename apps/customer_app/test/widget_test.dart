import 'package:flutter_test/flutter_test.dart';

import 'package:bariq_customer/core/l10n/strings.dart';

void main() {
  group('money formatting', () {
    test('renders fils as a three-decimal JOD amount', () {
      // 1 JOD = 1000 fils. Getting this wrong by a factor of ten is the
      // classic Jordanian-pricing bug, so it is worth a test.
      expect(formatFils(12500), '12.500 JD');
      expect(formatFils(1000), '1.000 JD');
      expect(formatFils(500), '0.500 JD');
    });

    test('uses Arabic-Indic numerals and the JOD symbol in Arabic', () {
      expect(formatFils(12500, arabic: true), '١٢.٥٠٠ د.أ');
    });
  });

  group('localisation', () {
    test('Arabic is the default locale', () {
      expect(const S('ar').isArabic, isTrue);
      expect(const S('en').isArabic, isFalse);
    });

    test('night window copy differs by language', () {
      expect(const S('en').nightRange, '12 – 6 AM');
      expect(const S('ar').nightRange, isNot(const S('en').nightRange));
    });
  });
}
