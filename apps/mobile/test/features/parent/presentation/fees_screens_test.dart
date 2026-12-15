import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/generated/models/child_comparison_item.dart';
import 'package:studafy_mobile/src/features/parent/application/parent_providers.dart';
import 'package:studafy_mobile/src/features/parent/data/family_finance_client.dart';
import 'package:studafy_mobile/src/features/parent/domain/family_finance.dart';
import 'package:studafy_mobile/src/features/parent/presentation/fees_screens.dart';
import 'package:studafy_mobile/src/features/parent/presentation/widgets/household_fees_card.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';

import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';
import '../fixtures/family_finance_fixture.dart';

Future<void> _pump(WidgetTester tester, Widget screen, {String language = 'en'}) async {
  tester.view
    ..physicalSize = const Size(430, 3200)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final view = FamilyFinanceClient.parse(realFamilyJson());

  await tester.pumpWidget(wrapWithLocalization(
    ProviderScope(
      overrides: [
        familyFinanceProvider.overrideWith((ref) async => view),
        linkedChildrenProvider
            .overrideWithValue(const AsyncValue<List<ChildComparisonItem>>.data([])),
      ],
      child: Builder(
        builder: (context) => MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: AppTheme.light,
          locale: context.locale,
          supportedLocales: context.supportedLocales,
          localizationsDelegates: context.localizationDelegates,
          home: screen,
        ),
      ),
    ),
    startLocale: Locale(language),
  ));
  await tester.pumpAndSettle();
}

/// Expands every invoice's fee lines.
Future<void> _openFeeDetails(WidgetTester tester, String label) async {
  await tester.tap(find.text(label).first);
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(ensureDateFormattingInitialized);

  group("a child's fees, from the real endpoint JSON", () {
    testWidgets('in English', (tester) async {
      await _pump(tester, const ChildFeesScreen(studentId: omarId));

      expect(find.text('Fees: Omar Haddad'), findsOneWidget);
      expect(find.text('2026-2027 fees'), findsOneWidget);
      expect(find.text('1,845.250 JOD outstanding'), findsOneWidget);
      expect(find.text('39% paid'), findsOneWidget);
      expect(find.text('3,045.750 JOD'), findsWidgets);
      expect(find.text('1,200.500 JOD'), findsWidgets);
      expect(find.text('830.000 JOD on Feb 15, 2027'), findsOneWidget);

      // Fees by category.
      expect(find.text('Fees by category'), findsOneWidget);
      expect(find.text('Tuition'), findsOneWidget);
      expect(find.text('2,400.000 JOD'), findsOneWidget);
      expect(find.text('Transport wsf-test'), findsOneWidget);

      // The instalment timeline.
      expect(find.text('Payment plan'), findsOneWidget);
      expect(find.text('Instalment 1 of 3'), findsOneWidget);
      expect(find.text('Instalment 2 of 3'), findsOneWidget);
      expect(find.text('Instalment 3 of 3'), findsOneWidget);
      expect(find.text('Partially paid'), findsOneWidget);
      expect(find.text('Pending'), findsOneWidget);
      expect(find.text('185.250 JOD paid of 1,015.250 JOD'), findsOneWidget);

      // The invoice, its status, PDF and lines.
      expect(find.text('2026-2027 full year (wsf-test plan)'), findsOneWidget);
      expect(find.text('ACC-SINV-2026-00012'), findsOneWidget);
      expect(find.text('Partly paid'), findsOneWidget);
      expect(find.text('View invoice'), findsOneWidget);
      expect(find.text('1,845.250 JOD of 3,045.750 JOD outstanding'), findsOneWidget);
      await _openFeeDetails(tester, 'Fee details');
      expect(find.text('Tuition'), findsNWidgets(2));
      expect(find.text('2,400.000 JOD'), findsNWidgets(2));

      // The receipt.
      expect(find.text('For ACC-SINV-2026-00012'), findsOneWidget);
      expect(find.text('Confirmed'), findsOneWidget);
    });

    testWidgets('in Arabic, right to left', (tester) async {
      await _pump(tester, const ChildFeesScreen(studentId: omarId), language: 'ar');

      expect(
        Directionality.of(tester.element(find.text('رسوم \u20682026-2027\u2069'))),
        TextDirection.rtl,
      );
      expect(find.text('الرسوم: \u2068Omar Haddad\u2069'), findsOneWidget);
      expect(find.text('1,845.250 د.أ مستحقّة'), findsOneWidget);
      expect(find.text('سُدِّد 39%'), findsOneWidget);
      expect(find.text('الرسوم حسب البند'), findsOneWidget);
      expect(find.text('خطة الدفع'), findsOneWidget);
      expect(find.text('القسط 2 من 3'), findsOneWidget);
      expect(find.text('سُدِّد 185.250 د.أ من أصل 1,015.250 د.أ'), findsOneWidget);
      expect(find.text('مسدّدة جزئيًا'), findsOneWidget);
      expect(find.text('عرض الفاتورة'), findsOneWidget);
      expect(find.textContaining('830.000 د.أ في'), findsOneWidget);
    });

    testWidgets("shows a child's discount and where it comes from", (tester) async {
      await _pump(tester, const ChildFeesScreen(studentId: linaId));

      expect(find.text('Discounts'), findsOneWidget);
      expect(find.text('304.575 JOD'), findsOneWidget);
      expect(find.text('After discounts'), findsOneWidget);
      expect(find.text('2,741.175 JOD'), findsWidgets);
      expect(find.text('Sibling discount 10%'), findsOneWidget);
      expect(find.text('Not yet due'), findsOneWidget);
      expect(find.text('No fee-schedule installments yet.'), findsOneWidget);
    });

    testWidgets('shows the discount in Arabic', (tester) async {
      await _pump(tester, const ChildFeesScreen(studentId: linaId), language: 'ar');

      expect(find.text('خصم الإخوة 10%'), findsOneWidget);
      expect(find.text('الخصومات'), findsOneWidget);
      expect(find.text('304.575 د.أ'), findsOneWidget);
    });
  });

  group("the family's fees", () {
    testWidgets('lists every child and the household total, in English', (tester) async {
      await _pump(tester, const FamilyFeesScreen());

      expect(find.text('Family fees'), findsOneWidget);
      expect(find.text('Household total'), findsOneWidget);
      expect(find.text('4,586.425 JOD outstanding'), findsOneWidget);
      expect(find.text('5,786.925 JOD'), findsOneWidget);
      expect(find.text('Omar Haddad'), findsOneWidget);
      expect(find.text('Lina Haddad'), findsOneWidget);
      expect(find.text('1,845.250 JOD left to pay'), findsOneWidget);
      expect(find.text('2,741.175 JOD left to pay'), findsOneWidget);
      expect(find.text('Next payment 2,741.175 JOD on Jan 31, 2027'), findsOneWidget);
    });

    testWidgets('in Arabic', (tester) async {
      await _pump(tester, const FamilyFeesScreen(), language: 'ar');

      expect(find.text('رسوم العائلة'), findsOneWidget);
      expect(find.text('إجمالي العائلة'), findsOneWidget);
      expect(find.text('4,586.425 د.أ مستحقّة'), findsOneWidget);
      expect(find.text('1,845.250 د.أ متبقّية للدفع'), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text('Omar Haddad'))),
        TextDirection.rtl,
      );
    });

    testWidgets("the home's family card shows the household total", (tester) async {
      await _pump(tester, const Scaffold(body: HouseholdFeesCard()));

      expect(find.text('Family fees'), findsOneWidget);
      expect(find.text('4,586.425 JOD left to pay'), findsOneWidget);
      expect(find.text('1,200.500 JOD paid of 5,786.925 JOD'), findsOneWidget);
      expect(find.byTooltip('See fees'), findsOneWidget);
    });

    testWidgets('the family card stays hidden with a single child', (tester) async {
      tester.view
        ..physicalSize = const Size(430, 1200)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final full = FamilyFinanceClient.parse(realFamilyJson());
      final single = FamilyFinanceView(
        sections: [full.sectionFor(omarId)!],
        householdTotals: full.householdTotals,
        dataAsOf: full.dataAsOf,
      );
      await tester.pumpWidget(wrapWithLocalization(
        ProviderScope(
          overrides: [familyFinanceProvider.overrideWith((ref) async => single)],
          child:
              MaterialApp(theme: AppTheme.light, home: const Scaffold(body: HouseholdFeesCard())),
        ),
      ));
      await tester.pumpAndSettle();

      expect(find.byType(HouseholdFeesCard), findsOneWidget);
      expect(find.text('Family fees'), findsNothing);
    });
  });
}
