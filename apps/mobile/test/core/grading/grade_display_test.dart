import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/grading/grade_display.dart';
import 'package:studafy_mobile/src/core/localization/app_locales.dart';
import 'package:studafy_mobile/src/design/kit/kit.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';

import '../../support/conformance_displays.dart';
import '../../support/wrap_with_localization.dart';

Future<void> _pump(
  WidgetTester tester,
  Widget child, {
  Locale locale = AppLocales.fallback,
}) async {
  await tester.pumpWidget(
    wrapWithLocalization(
      Builder(
        builder: (context) => MaterialApp(
          theme: AppTheme.light,
          locale: context.locale,
          supportedLocales: context.supportedLocales,
          localizationsDelegates: context.localizationDelegates,
          home: Scaffold(body: Center(child: child)),
        ),
      ),
      startLocale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  group('gradeDisplayFromJson', () {
    test('reads every field as sent', () {
      final display = gradeDisplayFromJson(amalOverallT1Json)!;
      expect(display.text, '14.958 / 20');
      expect(display.label, 'Merit');
      expect(display.format, GradeDisplayFormat.outOf);
      expect(display.status, GradeDisplayStatus.pass);
      expect(display.tone, GradeDisplayTone.success);
      expect(display.decimals, 3);
      expect(display.isNumeric, isTrue);
      expect(display.separateLabel, 'Merit');
    });

    test('is null when absent, or an older document display with no text', () {
      expect(gradeDisplayFromJson(null), isNull);
      expect(gradeDisplayFromJson('x'), isNull);
      expect(
        gradeDisplayFromJson({'format': 'out_of', 'value': 38, 'max': 45}),
        isNull,
      );
    });

    test('tolerates missing and unknown enum values', () {
      final display = gradeDisplayFromJson({
        'text': '82.5%',
        'tone': 'glowing',
      })!;
      expect(display.status, GradeDisplayStatus.none);
      expect(display.tone, GradeDisplayTone.$unknown);
      expect(display.appTone, AppTone.neutral);
      expect(display.provisional, isFalse);
    });

    test('a descriptor prints once, not as text and label', () {
      final display = conformanceDisplay(amalArtJson);
      expect(display.shownText, 'Excellent');
      expect(display.separateLabel, isNull);
      expect(display.isNumeric, isFalse);
    });

    test('a failing mark is danger', () {
      expect(conformanceDisplay(badrMathT1Json).appTone, AppTone.danger);
      expect(conformanceDisplay(badrMathT1Json).isFailing, isTrue);
      expect(conformanceDisplay(amalMathT1Json).appTone, AppTone.success);
    });
  });

  testWidgets('GradeDisplayPill shows the text as sent, tinted by tone', (
    tester,
  ) async {
    await _pump(
      tester,
      GradeDisplayPill(display: conformanceDisplay(badrMathT1Json)),
    );
    expect(find.text('11.125 / 20'), findsOneWidget);
    final pill = tester.widget<AppStatusPill>(find.byType(AppStatusPill));
    expect(pill.tone, AppTone.danger);
    expect(find.byKey(const ValueKey('grade-provisional')), findsNothing);
  });

  testWidgets('an absent mark with no number prints "Absent", not a dash', (
    tester,
  ) async {
    await _pump(
      tester,
      GradeDisplayPill(
        display: gradeDisplayFromJson({
          'format': 'marks',
          'value': null,
          'max': 20,
          'text': null,
          'label': null,
          'status': 'absent',
          'provisional': false,
          'tone': 'warning',
        })!,
      ),
    );
    expect(find.text('Absent'), findsOneWidget);
  });

  testWidgets('a provisional result with nothing released says so', (
    tester,
  ) async {
    final display = gradeDisplayFromJson({
      'format': 'out_of',
      'max': 20,
      'text': null,
      'status': 'incomplete',
      'provisional': true,
      'tone': 'warning',
    })!;
    expect(display.nothingReleased, isTrue);
    expect(display.showsSoFar, isFalse);
    await _pump(tester, GradeDisplayPill(display: display));
    expect(find.text('No marks released yet'), findsOneWidget);
    expect(find.text('so far'), findsNothing);
  });

  testWidgets('GradeDisplayPill marks a provisional value "so far"', (
    tester,
  ) async {
    await _pump(
      tester,
      GradeDisplayPill(display: conformanceDisplay(amalMathProvisionalJson)),
    );
    expect(find.text('16.625 / 20'), findsOneWidget);
    expect(find.text('so far'), findsOneWidget);
  });

  testWidgets('in Arabic the number stays left to right, "so far" follows it', (
    tester,
  ) async {
    await _pump(
      tester,
      GradeDisplayPill(display: conformanceDisplay(amalMathProvisionalJson)),
      locale: const Locale('ar'),
    );
    expect(find.text('حتى الآن'), findsOneWidget);
    final number = find.text('16.625 / 20');
    expect(
      tester
          .widget<Directionality>(
            find
                .ancestor(of: number, matching: find.byType(Directionality))
                .first,
          )
          .textDirection,
      TextDirection.ltr,
    );
    // RTL: the note sits on the start (right) side's far end, to the left of the number.
    expect(
      tester.getRect(find.text('حتى الآن')).right,
      lessThanOrEqualTo(tester.getRect(number).left),
    );
  });
}
