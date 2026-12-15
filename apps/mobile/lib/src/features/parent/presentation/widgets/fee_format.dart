import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/widgets.dart';

import '../../domain/family_finance.dart';

/// Money and dates on the fee screens, in the app's language: amounts at their currency's own
/// precision (JOD to three places) with the locale's currency name ("JOD", "د.أ"), and dates in
/// the locale's medium form. Digits follow the app-wide `intl` convention for the language.
extension FeeFormat on BuildContext {
  String formatFee(Money money) => money.format(locale.toString());

  String formatFeeDate(DateTime date) => DateFormat.yMMMd(locale.toString()).format(date);

  /// [text] — a name the school wrote, a year like "2026-2027", a document number — kept in its
  /// own reading order inside a right-to-left sentence (a first-strong isolate), so Arabic
  /// never shows "2026-2027" as "2027-2026". Unchanged in a left-to-right layout.
  String isolateFee(String text) =>
      Directionality.of(this) == TextDirection.rtl ? '\u2068$text\u2069' : text;
}

/// A whole-number percentage of [fraction] (0..1), for "65% paid".
String percentOf(double fraction) => (fraction * 100).floor().clamp(0, 100).toString();
