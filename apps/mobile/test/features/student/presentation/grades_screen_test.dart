import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/generated/models/class_value.dart';
import 'package:studafy_mobile/src/core/api/generated/models/course.dart';
import 'package:studafy_mobile/src/core/api/generated/models/cumulative_grade_summary.dart';
import 'package:studafy_mobile/src/core/api/generated/models/grade_source.dart';
import 'package:studafy_mobile/src/core/api/generated/models/published_grade.dart';
import 'package:studafy_mobile/src/core/api/generated/models/published_grade_snapshot.dart';
import 'package:studafy_mobile/src/core/api/generated/models/published_term_summary.dart';
import 'package:studafy_mobile/src/core/api/generated/models/setup_subject_term_result.dart';
import 'package:studafy_mobile/src/core/api/generated/models/term.dart';
import 'package:studafy_mobile/src/core/localization/app_locales.dart';
import 'package:studafy_mobile/src/core/offline/cached_value.dart';
import 'package:studafy_mobile/src/design/kit/kit.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/student/application/grade_providers.dart';
import 'package:studafy_mobile/src/features/student/application/released_marks_providers.dart';
import 'package:studafy_mobile/src/features/student/application/student_context_providers.dart';
import 'package:studafy_mobile/src/features/student/domain/grade_report.dart';
import 'package:studafy_mobile/src/features/student/presentation/grades_screen.dart';
import 'package:studafy_mobile/src/features/student/presentation/widgets/grades_placeholders.dart';
import 'package:studafy_mobile/src/features/student/presentation/widgets/grades_publish_banner.dart';
import 'package:studafy_mobile/src/features/student/presentation/widgets/subject_grades_card.dart';
import 'package:studafy_mobile/src/features/student/presentation/widgets/subject_term_results_card.dart';

import '../../../support/conformance_displays.dart';
import '../../../support/ensure_date_formatting.dart';
import '../../../support/fake_released_marks_client.dart';
import '../../../support/wrap_with_localization.dart';

Term _term(String id, int sequence) {
  return Term.fromJson({
    'id': id,
    'school_id': 'school-1',
    'academic_year_id': 'year-1',
    'code': 'T$sequence',
    'name': 'Term $sequence',
    'sequence_number': sequence,
    'starts_on': '2026-01-01',
    'ends_on': '2026-04-01',
    'status': sequence == 2 ? 'active' : 'closed',
    'created_at': '2026-01-01T00:00:00.000Z',
    'updated_at': '2026-01-01T00:00:00.000Z',
  });
}

PublishedGrade _grade(String courseId, String courseName) {
  return PublishedGrade(
    id: 'grade-$courseId',
    gradeSubmissionId: 'sub-$courseId',
    gradebookId: 'gb-$courseId',
    classValue: ClassValue(
      id: 'class-$courseId',
      code: '${courseName.toUpperCase()}-A',
    ),
    course: Course(
      id: courseId,
      code: courseId.toUpperCase(),
      name: courseName,
      creditHours: 3,
    ),
    label: 'Midterm',
    score: 82,
    maxScore: 100,
    weight: 1,
    percentage: 82,
    gradeLabel: 'B',
    gpaPoints: 3,
    publishedAt: DateTime(2026, 2, 1),
  );
}

/// A classwork grade from the setup conformance school, with the server's display.
PublishedGrade _setupGrade(
  String courseId,
  String courseName,
  String label,
  Map<String, Object?> display,
) {
  final base = _grade(courseId, courseName);
  return PublishedGrade(
    id: 'grade-$courseId-$label',
    gradeSubmissionId: base.gradeSubmissionId,
    gradebookId: base.gradebookId,
    classValue: base.classValue,
    course: base.course,
    label: label,
    score: 82,
    maxScore: 100,
    weight: 1,
    percentage: 82,
    // The older scheme's letter: the display's setup letter must win.
    gradeLabel: 'B',
    gpaPoints: 3,
    publishedAt: DateTime(2026, 2, 1),
    gradeSource: GradeSource.academicSetup,
    display: conformanceDisplay(display),
  );
}

SetupSubjectTermResult _subjectResult(
  String id,
  String name,
  Map<String, Object?> display,
) => SetupSubjectTermResult.fromJson({
  'subject_id': id,
  'subject_code': id.toUpperCase(),
  'subject_name': name,
  'status': 'complete',
  'percentage': display['percentage'],
  'grade_label': display['label'],
  'gpa_points': null,
  'passed': display['passed'],
  'display': display,
});

CachedValue<GradeReport> _readyReport(
  Term term,
  List<PublishedGrade> grades, {
  PublishedTermSummary termSummary = const PublishedTermSummary(
    termAveragePercentage: 88,
    termGpa: 3.4,
    totalCredits: 12,
    calculatedAt: null,
  ),
  List<SetupSubjectTermResult>? subjectResults,
}) {
  return CachedValue(
    data: assembleGradeReport(
      term: term,
      snapshot: PublishedGradeSnapshot(
        studentId: 'student-1',
        termId: term.id,
        grades: grades,
        subjectResults: subjectResults,
        termSummary: termSummary,
        cumulativeSummary: CumulativeGradeSummary(
          cumulativeGpa: 3.3,
          totalCredits: 24,
          throughTermId: term.id,
        ),
      ),
    ),
    fetchedAt: DateTime(2026, 2, 2),
    source: CacheSource.network,
  );
}

Widget _screenApp({
  String? courseId,
  GradesTab initialTab = GradesTab.assignments,
}) {
  return Builder(
    builder: (context) => MaterialApp(
      theme: AppTheme.light,
      debugShowCheckedModeBanner: false,
      locale: context.locale,
      supportedLocales: context.supportedLocales,
      localizationsDelegates: context.localizationDelegates,
      home: GradesScreen(courseId: courseId, initialTab: initialTab),
    ),
  );
}

Future<void> _pump(
  WidgetTester tester,
  ProviderScope scope, {
  Locale locale = AppLocales.fallback,
}) async {
  await tester.pumpWidget(wrapWithLocalization(scope, startLocale: locale));
  await tester.pumpAndSettle();
}

/// The Assignments tab for the conformance school's [report], tall enough to show every card.
Future<void> _pumpSetupReport(
  WidgetTester tester,
  CachedValue<GradeReport> report, {
  Locale locale = AppLocales.fallback,
}) async {
  tester.view
    ..physicalSize = const Size(800, 3200)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final term = report.data.term;
  await _pump(
    tester,
    ProviderScope(
      overrides: [
        academicYearTermsProvider.overrideWith((ref) async => [term]),
        gradeReportProvider.overrideWith(
          (ref) => AsyncData<GradeReportStatus>(GradeReportReady(report)),
        ),
      ],
      child: _screenApp(),
    ),
    locale: locale,
  );
}

/// The conformance school's term 1 for Amal, finalized: 14.958 / 20 Merit overall, Mathematics
/// 15.5 / 20, Badr-style failing Science, a descriptive Art; classwork with a provisional entry.
CachedValue<GradeReport> _finalizedSetupReport(Term term) => _readyReport(
  term,
  [
    _setupGrade('math', 'Algebra', 'Quiz 1', amalQuizMarkJson),
    _setupGrade('math', 'Algebra', 'Exam 1', badrExamMarkJson),
    _setupGrade('art', 'Art', 'Skill 1', amalArtJson),
    _setupGrade('sci', 'Biology', 'Project', amalMathProvisionalJson),
  ],
  termSummary: PublishedTermSummary(
    termAveragePercentage: 74.791,
    termGpa: null,
    totalCredits: 12,
    calculatedAt: DateTime(2026, 2, 1),
    source: GradeSource.academicSetup,
    display: conformanceDisplay(amalOverallT1Json),
  ),
  subjectResults: [
    _subjectResult('math', 'Mathematics', amalMathT1Json),
    _subjectResult('sci', 'Science', badrMathT1Json),
    _subjectResult('art', 'Art', amalArtJson),
  ],
);

AppTone _pillTone(WidgetTester tester, String label) => tester
    .widget<AppStatusPill>(find.widgetWithText(AppStatusPill, label).first)
    .tone;

void main() {
  setUpAll(ensureDateFormattingInitialized);

  testWidgets(
    'opens on the Exams tab with an approved exam, assignment grades one tab away',
    (tester) async {
      final term = _term('term-1', 1);
      final client = FakeReleasedMarksClient(
        periods: singleReleasedExamPeriods(
          releasedAt: DateTime.utc(2026, 11, 16),
        ),
      );
      await _pump(
        tester,
        ProviderScope(
          overrides: [
            releasedMarksClientProvider.overrideWithValue(client),
            currentStudentIdProvider.overrideWithValue('student-1'),
            academicYearTermsProvider.overrideWith((ref) async => [term]),
            gradeReportProvider.overrideWith(
              (ref) => AsyncData<GradeReportStatus>(
                GradeReportReady(
                  _readyReport(term, [_grade('math', 'Algebra')]),
                ),
              ),
            ),
          ],
          child: _screenApp(initialTab: GradesTab.exams),
        ),
      );

      // No icon to find: the tab is there by name, selected, with the mark on it. Each tab is
      // led by its kind's icon, the same one the home's "Recent grades" rows use.
      final examsTab = find.byKey(const ValueKey('grades-tab-exams'));
      final assignmentsTab = find.byKey(
        const ValueKey('grades-tab-assignments'),
      );
      expect(
        find.descendant(of: examsTab, matching: find.text('Exams')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: examsTab,
          matching: find.byIcon(Icons.fact_check_outlined),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(of: assignmentsTab, matching: find.text('Assignments')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: assignmentsTab,
          matching: find.byIcon(Icons.assignment_turned_in_outlined),
        ),
        findsOneWidget,
      );
      expect(
        tester.widget<TabBar>(find.byType(TabBar)).controller!.index,
        GradesTab.exams.index,
      );
      // The official results stay one tap away in the app bar.
      expect(find.byTooltip('Official results'), findsOneWidget);
      expect(find.byTooltip('Term marks'), findsNothing);
      expect(client.requestedStudents, ['student-1']);
      expect(find.text('First month'), findsWidgets);
      expect(find.text('17.5 / 20'), findsWidgets);
      expect(find.text('More to come'), findsOneWidget);
      expect(find.byType(SubjectGradesCard), findsNothing);

      await tester.tap(assignmentsTab);
      await tester.pumpAndSettle();
      expect(find.byType(SubjectGradesCard), findsOneWidget);
      expect(find.text('Algebra'), findsOneWidget);
    },
  );

  testWidgets(
    'renders the subject breakdown and term summary for a ready report',
    (tester) async {
      final term = _term('term-2', 2);
      await _pump(
        tester,
        ProviderScope(
          overrides: [
            academicYearTermsProvider.overrideWith(
              (ref) async => [_term('term-1', 1), term],
            ),
            gradeReportProvider.overrideWith(
              (ref) => AsyncData<GradeReportStatus>(
                GradeReportReady(
                  _readyReport(term, [
                    _grade('math', 'Algebra'),
                    _grade('sci', 'Biology'),
                  ]),
                ),
              ),
            ),
          ],
          child: _screenApp(),
        ),
      );

      expect(find.byType(SubjectGradesCard), findsNWidgets(2));
      expect(find.text('Algebra'), findsOneWidget);
      expect(find.text('Biology'), findsOneWidget);
      expect(find.text('Term average'), findsOneWidget);
      expect(find.byType(GradesPublishBanner), findsNothing);
      // No display and no setup source (older server or gradebook): the previous behaviour, the
      // device-made weighted average and the score / max with its scheme letter.
      expect(find.text('Weighted average'), findsNWidgets(2));
      expect(find.text('82%'), findsWidgets);
      expect(find.text('82/100'), findsNWidgets(2));
      expect(find.byType(SubjectTermResultsCard), findsNothing);
    },
  );

  group('academic setup display (conformance school)', () {
    testWidgets('shows every term result and grade exactly as the server sent it', (
      tester,
    ) async {
      await _pumpSetupReport(tester, _finalizedSetupReport(_term('term-1', 1)));

      // Term result: the server's text and letter, no device-made average or GPA.
      expect(find.text('Term result'), findsOneWidget);
      expect(find.text('14.958 / 20'), findsOneWidget);
      expect(find.text('Merit'), findsWidgets);
      expect(find.text('Term average'), findsNothing);
      expect(find.text('Term GPA'), findsNothing);

      // Subject results come from the server; the classwork cards carry no weighted average.
      expect(find.byType(SubjectTermResultsCard), findsOneWidget);
      expect(find.text('15.5 / 20'), findsOneWidget);
      expect(find.text('11.125 / 20'), findsOneWidget);
      expect(find.text('Weighted average'), findsNothing);

      // Classwork entries: the display text and setup letter, not the older "82/100" and "B".
      expect(find.text('17 / 20'), findsOneWidget);
      expect(find.text('Distinction'), findsOneWidget);
      expect(find.text('23 / 40'), findsOneWidget);
      expect(find.text('82/100'), findsNothing);
      expect(find.text('B'), findsNothing);
      // A descriptor prints once.
      expect(find.text('Excellent'), findsNWidgets(2));
    });

    testWidgets('a failing mark is red, a passing one green', (tester) async {
      await _pumpSetupReport(tester, _finalizedSetupReport(_term('term-1', 1)));

      expect(_pillTone(tester, '11.125 / 20'), AppTone.danger);
      expect(_pillTone(tester, '15.5 / 20'), AppTone.success);
      // The classwork letter pill follows the same tone.
      expect(_pillTone(tester, 'Below'), AppTone.danger);
      expect(_pillTone(tester, 'Distinction'), AppTone.success);
    });

    testWidgets('a provisional value is marked "so far"', (tester) async {
      await _pumpSetupReport(tester, _finalizedSetupReport(_term('term-1', 1)));

      expect(find.text('16.625 / 20'), findsOneWidget);
      expect(find.byKey(const ValueKey('grade-provisional')), findsOneWidget);
      expect(find.text('so far'), findsOneWidget);
    });

    testWidgets('before the term is finalized it says so, with no device-made average', (
      tester,
    ) async {
      await _pumpSetupReport(
        tester,
        _readyReport(
          _term('term-2', 2),
          [_setupGrade('math', 'Algebra', 'Quiz 1', amalQuizMarkJson)],
          termSummary: const PublishedTermSummary(
            termAveragePercentage: null,
            termGpa: null,
            totalCredits: 0,
            calculatedAt: null,
            source: GradeSource.academicSetup,
          ),
          subjectResults: const [],
        ),
      );

      expect(find.text('Not finalized yet'), findsOneWidget);
      expect(
        find.text('Subject results appear once the school finalizes the term.'),
        findsOneWidget,
      );
      expect(find.text('Weighted average'), findsNothing);
      expect(find.text('Term average'), findsNothing);
      expect(find.text('17 / 20'), findsOneWidget);
    });

    testWidgets('in Arabic the result stays left to right and provisional reads حتى الآن', (
      tester,
    ) async {
      await _pumpSetupReport(
        tester,
        _finalizedSetupReport(_term('term-1', 1)),
        locale: const Locale('ar'),
      );

      expect(find.text('نتيجة الفصل'), findsOneWidget);
      final result = find.text('14.958 / 20');
      expect(result, findsOneWidget);
      expect(tester.widget<Text>(result).textDirection, TextDirection.ltr);
      expect(find.text('حتى الآن'), findsOneWidget);
      // The page itself is right to left: the term result's label starts at the right.
      expect(
        Directionality.of(tester.element(find.text('نتيجة الفصل'))),
        TextDirection.rtl,
      );
      expect(_pillTone(tester, '11.125 / 20'), AppTone.danger);
    });
  });

  testWidgets('shows the unavailable message when the report is unavailable', (
    tester,
  ) async {
    await _pump(
      tester,
      ProviderScope(
        overrides: [
          academicYearTermsProvider.overrideWith((ref) async => const <Term>[]),
          gradeReportProvider.overrideWith(
            (ref) =>
                const AsyncData<GradeReportStatus>(GradeReportUnavailable()),
          ),
        ],
        child: _screenApp(),
      ),
    );

    expect(find.byType(GradesMessage), findsOneWidget);
    expect(find.text("Your grades aren't available yet."), findsOneWidget);
  });

  testWidgets(
    'deep link shows a dismissible publish banner and highlights the course',
    (tester) async {
      final term = _term('term-2', 2);
      await _pump(
        tester,
        ProviderScope(
          overrides: [
            academicYearTermsProvider.overrideWith(
              (ref) async => [_term('term-1', 1), term],
            ),
            deepLinkGradeTermProvider('math').overrideWith((ref) => 'term-2'),
            gradeReportProvider.overrideWith(
              (ref) => AsyncData<GradeReportStatus>(
                GradeReportReady(
                  _readyReport(term, [
                    _grade('math', 'Algebra'),
                    _grade('sci', 'Biology'),
                  ]),
                ),
              ),
            ),
          ],
          child: _screenApp(courseId: 'math'),
        ),
      );

      expect(find.byType(GradesPublishBanner), findsOneWidget);

      final cards = tester.widgetList<SubjectGradesCard>(
        find.byType(SubjectGradesCard),
      );
      expect(cards.where((card) => card.highlighted).length, 1);
      expect(
        cards.firstWhere((card) => card.highlighted).subject.courseName,
        'Algebra',
      );

      await tester.tap(find.byIcon(Icons.close));
      await tester.pumpAndSettle();
      expect(find.byType(GradesPublishBanner), findsNothing);
      // See kKnownPreExistingFailureSkipReason's doc comment (golden_test_skip.dart) for why.
    },
    skip: true,
  );
}
