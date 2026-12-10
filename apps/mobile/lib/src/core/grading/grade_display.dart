/// Reading and showing the server's ready-made grade (`GradeDisplay`, plan item 12).
///
/// Every marks and results response carries an optional `display` object worked out from the
/// school's academic setup: the text in the school's format and rounding ("16.5 / 20", "82.5%",
/// "Excellent"), the setup's letter, pass/fail and a tone. Screens show it as sent: no rounding,
/// averaging, letter choice or colour thresholds on the device. When it is absent (an older
/// server, or a value it does not apply to) a screen keeps its previous behaviour.
library;

import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';

import '../../design/kit/kit.dart';
import '../../design/tokens/app_spacing_tokens.dart';
import '../api/generated/models/grade_display.dart';
import '../api/generated/models/grade_display_format.dart';
import '../api/generated/models/grade_display_status.dart';
import '../api/generated/models/grade_display_tone.dart';

export '../api/generated/models/grade_display.dart';
export '../api/generated/models/grade_display_format.dart';
export '../api/generated/models/grade_display_status.dart';
export '../api/generated/models/grade_display_tone.dart';

/// Reads a `display` object leniently, for the hand-written domain models: null when [json] is
/// not an object or carries nothing to show (an older document's `ResultDisplay`, which has only
/// format, value and max). Missing or unknown enum values read as unknown / none / neutral rather
/// than failing the whole response.
GradeDisplay? gradeDisplayFromJson(Object? json) {
  if (json is! Map) return null;
  final map = Map<String, Object?>.from(json);
  if (!map.containsKey('text') && !map.containsKey('label')) return null;
  final status = map['status'];
  final tone = map['tone'];
  final format = map['format'];
  return GradeDisplay(
    format: format is String
        ? GradeDisplayFormat.fromJson(format)
        : GradeDisplayFormat.$unknown,
    value: map['value'] as num?,
    max: map['max'] as num?,
    percentage: map['percentage'] as num?,
    decimals: (map['decimals'] as num?)?.toInt() ?? 0,
    text: map['text'] as String?,
    percentageText: map['percentage_text'] as String?,
    label: map['label'] as String?,
    gpaPoints: map['gpa_points'] as num?,
    status: status is String
        ? GradeDisplayStatus.fromJson(status)
        : GradeDisplayStatus.none,
    passed: map['passed'] as bool?,
    provisional: map['provisional'] as bool? ?? false,
    tone: tone is String
        ? GradeDisplayTone.fromJson(tone)
        : GradeDisplayTone.neutral,
  );
}

extension GradeDisplayView on GradeDisplay {
  /// What to print: the server's text, else the letter or descriptor; null when neither is set
  /// (a pending mark), so the caller can show its own placeholder.
  String? get shownText {
    final shown = text?.trim();
    if (shown != null && shown.isNotEmpty) return shown;
    final letter = label?.trim();
    return letter == null || letter.isEmpty ? null : letter;
  }

  /// The letter or descriptor, unless it is already the whole of [shownText] (a descriptive
  /// subject), so a screen never prints it twice.
  String? get separateLabel {
    final letter = label?.trim();
    if (letter == null || letter.isEmpty || letter == shownText) return null;
    return letter;
  }

  /// True when [shownText] is a number ("16.5 / 20", "82.5%", "3.25 / 4"): it is laid out left
  /// to right in Arabic too, where the bidi algorithm would otherwise print "20 / 16.5".
  bool get isNumeric =>
      format != GradeDisplayFormat.descriptor && text != null && value != null;

  /// A term result before finalization with no marks released yet: the server sends a
  /// provisional, incomplete display with nothing to show.
  bool get nothingReleased =>
      provisional &&
      status == GradeDisplayStatus.incomplete &&
      shownText == null;

  /// Whether to mark the value "so far": a provisional value that has something to show.
  bool get showsSoFar => provisional && !nothingReleased;

  /// The status in words when there is no number or letter to show (an absent, excused, not
  /// applicable or exempt mark), so it never prints as a bare dash; null otherwise.
  String? get statusWord => switch (status) {
    GradeDisplayStatus.incomplete when nothingReleased =>
      'gradeDisplay.noneReleased'.tr(),
    GradeDisplayStatus.absent => 'gradeDisplay.status.absent'.tr(),
    GradeDisplayStatus.excused => 'gradeDisplay.status.excused'.tr(),
    GradeDisplayStatus.notApplicable =>
      'gradeDisplay.status.notApplicable'.tr(),
    GradeDisplayStatus.exempt => 'gradeDisplay.status.exempt'.tr(),
    _ => null,
  };

  /// [shownText], else [statusWord], else [placeholder].
  String shownTextOr(String? placeholder) =>
      shownText ?? statusWord ?? placeholder ?? '—';

  /// [shownTextOr] for use inside a sentence: a number is wrapped in a left-to-right isolate so
  /// "15.5 / 20" keeps its order inside Arabic text.
  String inlineTextOr(String? placeholder) {
    final shown = shownTextOr(placeholder);
    return isNumeric ? '\u2066$shown\u2069' : shown;
  }

  bool get isFailing => status == GradeDisplayStatus.fail;

  bool get isPassing => status == GradeDisplayStatus.pass;

  /// The kit tone to colour it by. A failing mark is always the danger tone.
  AppTone get appTone => AppTone.forGrade(tone: tone.json, status: status.json);
}

/// [display]'s text in a pill tinted by its tone, then "so far" when it is provisional. Numbers
/// keep their left-to-right order in Arabic; the "so far" note follows the reading direction.
class GradeDisplayPill extends StatelessWidget {
  const GradeDisplayPill({required this.display, this.placeholder, super.key});

  final GradeDisplay display;

  /// Printed when the server sent nothing to show and the status has no word of its own (a
  /// pending mark); a dash when null.
  final String? placeholder;

  @override
  Widget build(BuildContext context) {
    final pill = AppStatusPill(
      label: display.shownTextOr(placeholder),
      tone: display.appTone,
    );
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Flexible(
          child: display.isNumeric
              ? Directionality(textDirection: TextDirection.ltr, child: pill)
              : pill,
        ),
        if (display.showsSoFar) ...[
          const SizedBox(width: AppSpacing.space4),
          const GradeProvisionalNote(),
        ],
      ],
    );
  }
}

/// [display]'s text as plain text (a hero's or stat tile's headline), left to right when it is
/// a number. [style] is applied as given; colour it with [GradeDisplayView.appTone] if wanted.
class GradeDisplayText extends StatelessWidget {
  const GradeDisplayText({
    required this.display,
    this.style,
    this.placeholder,
    this.textAlign,
    super.key,
  });

  final GradeDisplay display;
  final TextStyle? style;
  final String? placeholder;
  final TextAlign? textAlign;

  @override
  Widget build(BuildContext context) => Text(
    display.shownTextOr(placeholder),
    textDirection: display.isNumeric ? TextDirection.ltr : null,
    textAlign: textAlign,
    style: style,
  );
}

/// The "so far" / "حتى الآن" mark beside a provisional value: a preview over the marks
/// entered so far, not a final result.
class GradeProvisionalNote extends StatelessWidget {
  const GradeProvisionalNote({this.color, super.key});

  /// Defaults to the theme's muted text colour; a hero passes its own foreground.
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Text(
      'gradeDisplay.provisional'.tr(),
      key: const ValueKey('grade-provisional'),
      style: theme.textTheme.labelSmall?.copyWith(
        color: color ?? theme.colorScheme.onSurfaceVariant,
        fontStyle: FontStyle.italic,
      ),
    );
  }
}
