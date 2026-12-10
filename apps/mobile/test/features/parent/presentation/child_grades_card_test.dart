import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/generated/models/child_comparison_item.dart';
import 'package:studafy_mobile/src/core/localization/app_locales.dart';
import 'package:studafy_mobile/src/design/kit/kit.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/parent/presentation/widgets/child_grades_card.dart';

import '../../../support/conformance_displays.dart';
import '../../../support/wrap_with_localization.dart';
import '../support.dart';

Future<void> _pump(
  WidgetTester tester,
  ChildComparisonItem child, {
  Locale locale = AppLocales.fallback,
}) async {
  await tester.pumpWidget(
    wrapWithLocalization(
      Builder(
        builder: (context) => MaterialApp(
          theme: AppTheme.light,
          debugShowCheckedModeBanner: false,
          locale: context.locale,
          supportedLocales: context.supportedLocales,
          localizationsDelegates: context.localizationDelegates,
          home: Scaffold(
            body: SingleChildScrollView(child: ChildGradesCard(child: child)),
          ),
        ),
      ),
      startLocale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

AppAccent _resultAccentOf(WidgetTester tester) {
  final box = tester.widget<DecoratedBox>(
    find.byKey(const ValueKey('child-grades-result')),
  );
  final color = (box.decoration as BoxDecoration).color;
  final context = tester.element(
    find.byKey(const ValueKey('child-grades-result')),
  );
  return AppAccent.values.firstWhere(
    (accent) => accent.colorsOf(context).container == color,
  );
}

void main() {
  testWidgets('shows the term result exactly as sent, with the setup letter', (
    tester,
  ) async {
    await _pump(
      tester,
      childItem(
        id: 'child-1',
        name: 'Amal',
        termAverage: 74.791,
        gpa: null,
        gradeSource: 'academic_setup',
        gradeDisplay: amalOverallT1Json,
      ),
    );

    expect(find.text('14.958 / 20'), findsOneWidget);
    expect(find.text('Merit'), findsOneWidget);
    expect(find.text('Term result'), findsOneWidget);
    // No device-rounded percentage or GPA tile.
    expect(find.text('75%'), findsNothing);
    expect(find.text('Term average'), findsNothing);
    expect(_resultAccentOf(tester), AppTone.success.accent);
  });

  testWidgets('a failing term result is red', (tester) async {
    await _pump(
      tester,
      childItem(
        id: 'child-1',
        name: 'Badr',
        termAverage: 59.218,
        gpa: null,
        gradeSource: 'academic_setup',
        gradeDisplay: badrOverallT1Json,
      ),
    );

    expect(find.text('11.843 / 20'), findsOneWidget);
    expect(find.text('Below'), findsOneWidget);
    expect(_resultAccentOf(tester), AppTone.danger.accent);
  });

  testWidgets('a provisional result is marked "so far"', (tester) async {
    await _pump(
      tester,
      childItem(
        id: 'child-1',
        name: 'Amal',
        gradeSource: 'academic_setup',
        gradeDisplay: amalMathProvisionalJson,
      ),
    );

    expect(find.text('16.625 / 20'), findsOneWidget);
    expect(find.text('so far'), findsOneWidget);
  });

  testWidgets(
    'the trend compares the server results without device-made points',
    (tester) async {
      await _pump(
        tester,
        childItem(
          id: 'child-1',
          name: 'Amal',
          gradeSource: 'academic_setup',
          gradeDisplay: amalOverallT1Json,
          trendAverages: const [59.218, 74.791],
          trendDisplays: [badrOverallT1Json, amalOverallT1Json],
        ),
      );

      expect(find.text('Up since last term'), findsOneWidget);
      expect(find.textContaining('pts'), findsNothing);
    },
  );

  testWidgets(
    'under the setup before finalization it says the term is not finalized',
    (tester) async {
      await _pump(
        tester,
        childItem(
          id: 'child-1',
          name: 'Amal',
          termAverage: null,
          gpa: null,
          gradeSource: 'academic_setup',
        ),
      );

      expect(find.text('Not finalized yet'), findsOneWidget);
    },
  );

  testWidgets(
    'with no display (older server or gradebook) it keeps the average and GPA tiles',
    (tester) async {
      await _pump(
        tester,
        childItem(
          id: 'child-1',
          name: 'Amir',
          termAverage: 82.4,
          gpa: 3.1,
          trendAverages: const [78, 82.4],
        ),
      );

      expect(find.text('82%'), findsOneWidget);
      expect(find.text('3.10'), findsOneWidget);
      expect(find.text('Up 4 pts vs last term'), findsOneWidget);
      expect(find.byKey(const ValueKey('child-grades-result')), findsNothing);
    },
  );

  testWidgets(
    'in Arabic the result stays left to right inside a right-to-left card',
    (tester) async {
      await _pump(
        tester,
        childItem(
          id: 'child-1',
          name: 'Amal',
          gradeSource: 'academic_setup',
          gradeDisplay: amalMathProvisionalJson,
        ),
        locale: const Locale('ar'),
      );

      final result = find.text('16.625 / 20');
      expect(tester.widget<Text>(result).textDirection, TextDirection.ltr);
      expect(Directionality.of(tester.element(result)), TextDirection.rtl);
      expect(find.text('نتيجة الفصل'), findsOneWidget);
      expect(find.text('حتى الآن'), findsOneWidget);
      // The icon leads on the start side: right of the text in RTL.
      final icon = tester.getRect(
        find.descendant(
          of: find.byKey(const ValueKey('child-grades-result')),
          matching: find.byIcon(Icons.school_outlined),
        ),
      );
      expect(icon.left, greaterThanOrEqualTo(tester.getRect(result).right));
    },
  );

  testWidgets('before any mark is released it says so, not an empty value', (
    tester,
  ) async {
    await _pump(
      tester,
      childItem(
        id: 'child-1',
        name: 'Carim',
        termAverage: null,
        gpa: null,
        gradeSource: 'academic_setup',
        gradeDisplay: {
          'format': 'out_of',
          'value': null,
          'max': 20,
          'percentage': null,
          'decimals': 3,
          'text': null,
          'percentage_text': null,
          'label': null,
          'gpa_points': null,
          'status': 'incomplete',
          'passed': null,
          'provisional': true,
          'tone': 'warning',
        },
      ),
    );

    expect(find.text('No marks released yet'), findsOneWidget);
    expect(find.text('so far'), findsNothing);
    expect(find.text('—'), findsNothing);
  });
}
