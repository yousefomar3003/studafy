import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/ai/domain/exam.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/exam_report_view.dart';
import 'package:studafy_mobile/src/features/ai/presentation/widgets/exam_review_item_card.dart';

import '../../../support/wrap_with_localization.dart';

const _citation = ExamCitation(
  chunkId: 'chunk-1',
  materialId: 'material-1',
  materialTitle: 'Cell Biology',
  pageNumber: 4,
  sectionTitle: 'Osmosis',
);

const _wrongMcq = ExamReviewItem(
  itemId: 'item-1',
  order: 1,
  type: ExamItemType.mcq,
  prompt: 'Which way does water move in osmosis?',
  options: [
    ExamOption(id: 'a', text: 'Toward more solute'),
    ExamOption(id: 'b', text: 'Toward less solute'),
  ],
  submittedAnswer: 'b',
  correctOptionId: 'a',
  correctAnswer: 'Toward more solute',
  isCorrect: false,
  gradedBy: ExamGradingMethod.exact,
  explanation: 'Water follows the solute, toward the more concentrated side.',
  citation: _citation,
);

const _acceptedShortAnswer = ExamReviewItem(
  itemId: 'item-2',
  order: 2,
  type: ExamItemType.shortAnswer,
  prompt: 'ما العضية التي تنتج الطاقة؟',
  options: null,
  submittedAnswer: 'الميتوكوندريا',
  correctOptionId: null,
  correctAnswer: 'الميتوكندريا',
  isCorrect: true,
  gradedBy: ExamGradingMethod.ai,
  explanation: null,
  citation: _citation,
);

const _exactRight = ExamReviewItem(
  itemId: 'item-3',
  order: 3,
  type: ExamItemType.shortAnswer,
  prompt: 'What is the powerhouse of the cell?',
  options: null,
  submittedAnswer: 'Mitochondria',
  correctOptionId: null,
  correctAnswer: 'Mitochondria',
  isCorrect: true,
  gradedBy: ExamGradingMethod.exact,
  explanation: null,
  citation: _citation,
);

const _unanswered = ExamReviewItem(
  itemId: 'item-4',
  order: 4,
  type: ExamItemType.shortAnswer,
  prompt: 'Define diffusion.',
  options: null,
  submittedAnswer: null,
  correctOptionId: null,
  correctAnswer: 'Net movement down a concentration gradient',
  isCorrect: false,
  gradedBy: ExamGradingMethod.exact,
  explanation: null,
  citation: _citation,
);

ExamReport _report(List<ExamReviewItem> items) => ExamReport(
  correctCount: items.where((item) => item.isCorrect).length,
  totalItems: items.length,
  percentage: 50,
  topics: const [],
  items: items,
);

Widget _view(ExamReport report, {Locale locale = const Locale('en')}) {
  return wrapWithLocalization(
    startLocale: locale,
    ProviderScope(
      child: Builder(
        builder: (context) => MaterialApp(
          theme: AppTheme.light,
          debugShowCheckedModeBanner: false,
          locale: context.locale,
          supportedLocales: context.supportedLocales,
          localizationsDelegates: context.localizationDelegates,
          home: Scaffold(
            body: ExamReportView(report: report, onStartNew: () {}),
          ),
        ),
      ),
    ),
  );
}

/// A tall test surface, so the lazily built report list lays out every card at once.
void _useTallSurface(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 4000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

/// The answer lines wrap the answer in a first-strong isolate pair; strip it to match on text.
final _isolates = RegExp('[${String.fromCharCode(0x2068)}${String.fromCharCode(0x2069)}]');

Finder _textContaining(String needle) => find.byWidgetPredicate(
  (widget) => widget is Text && (widget.data ?? '').replaceAll(_isolates, '').contains(needle),
);

void main() {
  testWidgets('lists every question under the summary with answers, key and explanation', (
    tester,
  ) async {
    _useTallSurface(tester);
    await tester.pumpWidget(_view(_report([_wrongMcq, _exactRight, _unanswered])));
    await tester.pumpAndSettle();

    expect(find.text('Review your answers'), findsOneWidget);
    expect(find.byType(ExamReviewItemCard), findsNWidgets(3));

    // A wrong MCQ: the chosen option's text, the right one, and why.
    expect(find.text('Question 1'), findsOneWidget);
    expect(find.text('Incorrect'), findsNWidgets(2));
    expect(_textContaining('Your answer: Toward less solute'), findsOneWidget);
    expect(_textContaining('Correct answer: Toward more solute'), findsOneWidget);
    expect(find.text('Why'), findsOneWidget);
    expect(
      find.text('Water follows the solute, toward the more concentrated side.'),
      findsOneWidget,
    );

    // An exact right answer doesn't repeat the key; no explanation means no explanation box.
    expect(find.text('Correct'), findsOneWidget);
    expect(_textContaining('Correct answer: Mitochondria'), findsNothing);

    // An unanswered item says so and still shows the key.
    expect(find.text('Not answered'), findsOneWidget);
    expect(_textContaining('Correct answer: Net movement'), findsOneWidget);

    // Each card links back to the cited page.
    expect(find.text('Cell Biology · p.4'), findsNWidgets(3));
  });

  testWidgets('a short answer accepted by meaning shows the expected wording and a note', (
    tester,
  ) async {
    await tester.pumpWidget(_view(_report([_acceptedShortAnswer])));
    await tester.pumpAndSettle();

    expect(find.text('Correct'), findsOneWidget);
    expect(_textContaining('Correct answer: الميتوكندريا'), findsOneWidget);
    expect(
      find.text('Marked correct: your answer means the same as the expected one.'),
      findsOneWidget,
    );
  });

  testWidgets('hides the review section for a report from an older server', (tester) async {
    await tester.pumpWidget(_view(_report(const [])));
    await tester.pumpAndSettle();

    expect(find.text('Review your answers'), findsNothing);
    expect(find.byType(ExamReviewItemCard), findsNothing);
  });

  testWidgets('renders right-to-left in Arabic with Arabic labels', (tester) async {
    await tester.pumpWidget(
      _view(_report([_wrongMcq, _acceptedShortAnswer]), locale: const Locale('ar')),
    );
    await tester.pumpAndSettle();

    final card = find.byType(ExamReviewItemCard).first;
    expect(Directionality.of(tester.element(card)), TextDirection.rtl);

    expect(find.text('راجع إجاباتك'), findsOneWidget);
    expect(find.text('السؤال 1'), findsOneWidget);
    expect(find.text('خاطئة'), findsOneWidget);
    expect(find.text('صحيحة'), findsOneWidget);
    expect(_textContaining('إجابتك: Toward less solute'), findsOneWidget);
    expect(_textContaining('الإجابة الصحيحة: الميتوكندريا'), findsOneWidget);
    expect(find.text('لماذا؟'), findsOneWidget);

    // The status icon sits at the start edge, which is the right-hand side under RTL.
    final icon = find.descendant(of: card, matching: find.byIcon(Icons.cancel));
    final cardRect = tester.getRect(card);
    expect(tester.getCenter(icon).dx, greaterThan(cardRect.center.dx));
  });

  testWidgets('the status is announced to screen readers once', (tester) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(_view(_report([_wrongMcq])));
    await tester.pumpAndSettle();

    // The card reads as one node; the visible status text is excluded so the icon's label is
    // the only "Incorrect" in it.
    final node = tester.getSemantics(find.bySemanticsLabel(RegExp('Question 1')));
    expect(RegExp('Incorrect').allMatches(node.label), hasLength(1));
    semantics.dispose();
  });
}
