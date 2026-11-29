import 'dart:async';

import 'package:dio/dio.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/generated/models/assignment.dart';
import 'package:studafy_mobile/src/core/api/generated/models/assignment_kind.dart';
import 'package:studafy_mobile/src/core/api/generated/models/assignment_status.dart';
import 'package:studafy_mobile/src/core/api/generated/models/cumulative_grade_summary.dart';
import 'package:studafy_mobile/src/core/api/generated/models/notification.dart' as api_models;
import 'package:studafy_mobile/src/core/api/generated/models/notification_notification_type.dart';
import 'package:studafy_mobile/src/core/api/generated/models/published_grade_snapshot.dart';
import 'package:studafy_mobile/src/core/api/generated/models/published_term_summary.dart';
import 'package:studafy_mobile/src/core/api/generated/models/timetable_slot.dart';
import 'package:studafy_mobile/src/core/api/api_exception.dart';
import 'package:studafy_mobile/src/core/config/provider_retry_policy.dart';
import 'package:studafy_mobile/src/core/offline/cached_value.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/shell/application/shell_providers.dart';
import 'package:studafy_mobile/src/features/shell/domain/shell_role.dart';
import 'package:studafy_mobile/src/features/student/application/today_providers.dart';
import 'package:studafy_mobile/src/features/student/application/work_and_grades_providers.dart';
import 'package:studafy_mobile/src/features/student/domain/today_section.dart';
import 'package:studafy_mobile/src/features/student/domain/work_and_grades.dart';
import 'package:studafy_mobile/src/features/student/presentation/assignments_screen.dart';
import 'package:studafy_mobile/src/features/student/presentation/today_screen.dart';
import 'package:studafy_mobile/src/features/student/presentation/widgets/today_skeleton.dart';
import 'package:studafy_mobile/src/features/student/presentation/widgets/today_state_message.dart';
import 'package:studafy_mobile/src/features/notifications/presentation/notification_detail_screen.dart';

import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';

Assignment _fakeAssignment() {
  final now = DateTime(2026, 1, 1);
  return Assignment(
    id: 'assignment-1',
    schoolId: 'school-1',
    classId: 'class-1',
    subjectId: 'subject-1',
    title: 'Algebra Worksheet',
    description: null,
    instructions: null,
    status: AssignmentStatus.published,
    availableFrom: null,
    assignedAt: now,
    dueAt: now.add(const Duration(days: 2)),
    maxScore: 100,
    allowLateSubmission: false,
    attachments: const [],
    kind: AssignmentKind.written,
    questions: const [],
    createdByUserId: 'teacher-1',
    lastEditedByUserId: 'teacher-1',
    createdAt: now,
    updatedAt: now,
  );
}

api_models.Notification _fakeAnnouncement() {
  final now = DateTime(2026, 1, 1);
  return api_models.Notification(
    id: 'announcement-1',
    schoolId: 'school-1',
    userId: 'student-1',
    notificationType: NotificationNotificationType.announcement,
    title: 'Sports Day',
    body: 'Sports day is next Friday.',
    metadata: const {'announcement_id': 'a-1', 'route': '/announcements'},
    readAt: null,
    createdAt: now,
    updatedAt: now,
  );
}

TimetableSlot _fakeSlot() {
  final now = DateTime(2026, 1, 1);
  return TimetableSlot(
    id: 'slot-1',
    schoolId: 'school-1',
    timetableVersionId: 'version-1',
    classId: 'class-1',
    teacherId: 'teacher-1',
    roomId: 'room-1',
    sectionId: null,
    sectionName: null,
    gradeLevelName: null,
    weekday: DateTime.now().weekday,
    period: 1,
    createdAt: now,
    updatedAt: now,
  );
}

CachedValue<T> _live<T>(T data) {
  return CachedValue(data: data, fetchedAt: DateTime.now(), source: CacheSource.network);
}

/// Takes the already-built [scope] rather than a raw overrides list — riverpod 3.3.2's
/// `flutter_riverpod.dart` barrel doesn't export the `Override` type its own
/// `ProviderScope.overrides` is typed with, so a test helper can't name `List<Override>` itself;
/// building the scope (with [TodayScreen] already inside it) at each call site sidesteps that.
Future<void> _pumpTodayScreen(WidgetTester tester, ProviderScope scope) async {
  // A tall phone, so the lazily built list lays out every card below the date header.
  tester.view
    ..physicalSize = const Size(390, 1400)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(wrapWithLocalization(scope));
}

Widget _todayScreenScope() {
  // `locale`/`supportedLocales`/`localizationsDelegates` must come from `context.locale` etc. (a
  // descendant of the `EasyLocalization` `wrapWithLocalization` mounts above this) — without
  // them, `.tr()` silently falls back to returning the raw key, same wiring
  // `test/support/pump_app_shell.dart` uses for the same reason.
  return Builder(
    builder: (context) {
      return MaterialApp(
        theme: AppTheme.light,
        debugShowCheckedModeBanner: false,
        locale: context.locale,
        supportedLocales: context.supportedLocales,
        localizationsDelegates: context.localizationDelegates,
        home: const Scaffold(body: TodayScreen()),
      );
    },
  );
}

void main() {
  setUpAll(ensureDateFormattingInitialized);

  testWidgets('shows a skeleton per card while every data source is still loading', (tester) async {
    // Broadcast, not single-subscription: all four provider overrides below listen to the same
    // stream, and a plain `StreamController` only allows one listener.
    final never = StreamController<Never>.broadcast();
    addTearDown(never.close);

    await _pumpTodayScreen(
      tester,
      ProviderScope(
        overrides: [
          todayTimetableProvider.overrideWith((ref) => never.stream),
          todayAssignmentsProvider.overrideWith((ref) => never.stream),
          todayGradesProvider.overrideWith((ref) => never.stream),
          todayAnnouncementsProvider.overrideWith((ref) => never.stream),
        ],
        child: _todayScreenScope(),
      ),
    );
    // No pumpAndSettle: these providers never resolve, by design.
    await tester.pump();

    expect(find.byType(TodaySkeleton), findsNWidgets(4));
  });

  testWidgets('renders each card once its own data source resolves', (tester) async {
    await _pumpTodayScreen(
      tester,
      ProviderScope(
        overrides: [
          todayTimetableProvider.overrideWith(
            (ref) => Stream.value(TodaySectionReady(_live([_fakeSlot()]))),
          ),
          todayAssignmentsProvider.overrideWith((ref) => Stream.value(_live([_fakeAssignment()]))),
          todayGradesProvider.overrideWith(
            (ref) => Stream.value(
              TodaySectionReady(
                _live(
                  PublishedGradeSnapshot(
                    studentId: 'student-1',
                    termId: 'term-1',
                    grades: const [],
                    termSummary: const PublishedTermSummary(
                      termAveragePercentage: null,
                      termGpa: null,
                      totalCredits: 0,
                      calculatedAt: null,
                    ),
                    cumulativeSummary: const CumulativeGradeSummary(
                      cumulativeGpa: null,
                      totalCredits: 0,
                      throughTermId: 'term-1',
                    ),
                  ),
                ),
              ),
            ),
          ),
          todayAnnouncementsProvider.overrideWith(
            (ref) => Stream.value(_live([_fakeAnnouncement()])),
          ),
        ],
        child: _todayScreenScope(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(TodaySkeleton), findsNothing);
    expect(find.text('Algebra Worksheet'), findsOneWidget);
    expect(find.text('Sports Day'), findsOneWidget);
    // No grades were published, so the grades card falls back to its empty state.
    expect(find.text('No exam marks or assignment grades yet.'), findsOneWidget);
  });

  testWidgets('tapping an announcement opens it on its own screen', (tester) async {
    await _pumpTodayScreen(
      tester,
      ProviderScope(
        overrides: [
          todayTimetableProvider.overrideWith(
            (ref) => Stream.value(const TodaySectionUnavailable()),
          ),
          todayAssignmentsProvider.overrideWith((ref) => Stream.value(_live(const []))),
          todayGradesProvider.overrideWith((ref) => Stream.value(const TodaySectionUnavailable())),
          todayAnnouncementsProvider.overrideWith(
            (ref) => Stream.value(_live([_fakeAnnouncement()])),
          ),
        ],
        child: _todayScreenScope(),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(NotificationDetailScreen), findsNothing);

    await tester.tap(find.text('Sports Day'));
    await tester.pumpAndSettle();

    // Its own full screen, not a sheet over the home page.
    final page = find.byType(NotificationDetailScreen);
    expect(page, findsOneWidget);
    expect(find.byType(BottomSheet), findsNothing);
    expect(find.descendant(of: page, matching: find.text('Sports Day')), findsOneWidget);
    expect(
      find.descendant(
        of: page,
        matching: find.byWidgetPredicate(
          (widget) => widget is SelectableText && widget.data == 'Sports day is next Friday.',
        ),
      ),
      findsOneWidget,
    );

    // Back returns to the home page.
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.byType(NotificationDetailScreen), findsNothing);
    expect(find.byType(TodayScreen), findsOneWidget);
  });

  testWidgets('"Due soon" opens the Work & grades tab on the assignments', (tester) async {
    await _pumpTodayScreen(
      tester,
      ProviderScope(
        overrides: [
          shellRoleProvider.overrideWithValue(ShellRole.student),
          todayTimetableProvider.overrideWith(
            (ref) => Stream.value(const TodaySectionUnavailable()),
          ),
          todayAssignmentsProvider.overrideWith((ref) => Stream.value(_live([_fakeAssignment()]))),
          todayGradesProvider.overrideWith((ref) => Stream.value(const TodaySectionUnavailable())),
          todayAnnouncementsProvider.overrideWith((ref) => Stream.value(_live(const []))),
        ],
        child: _todayScreenScope(),
      ),
    );
    await tester.pumpAndSettle();
    final container = ProviderScope.containerOf(tester.element(find.byType(TodayScreen)));
    container.read(workAndGradesProvider.notifier).showGrades(GradesTab.exams);

    await tester.tap(find.text('View all'));
    await tester.pumpAndSettle();

    expect(container.read(selectedShellTabProvider), workAndGradesTabKey);
    expect(container.read(workAndGradesProvider).section, WorkAndGradesSection.assignments);
    // Switched to, not pushed.
    expect(find.byType(StudentAssignmentsScreen), findsNothing);
  });

  testWidgets(
    'shows the unavailable message for grades and timetable when their context is unresolved',
    (tester) async {
      await _pumpTodayScreen(
        tester,
        ProviderScope(
          overrides: [
            todayTimetableProvider.overrideWith(
              (ref) => Stream.value(const TodaySectionUnavailable()),
            ),
            todayAssignmentsProvider.overrideWith((ref) => Stream.value(_live(const []))),
            todayGradesProvider.overrideWith(
              (ref) => Stream.value(const TodaySectionUnavailable()),
            ),
            todayAnnouncementsProvider.overrideWith((ref) => Stream.value(_live(const []))),
          ],
          child: _todayScreenScope(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byType(TodayStateMessage), findsNWidgets(4));
      expect(find.text("Today's timetable isn't available yet."), findsOneWidget);
      expect(find.text("Grades aren't available yet."), findsOneWidget);
    },
  );

  testWidgets('a 403 on a card settles into its error message instead of a skeleton', (
    tester,
  ) async {
    final forbidden = DioException(
      requestOptions: RequestOptions(path: '/api/notifications'),
      response: Response<dynamic>(
        requestOptions: RequestOptions(path: '/api/notifications'),
        statusCode: 403,
      ),
      type: DioExceptionType.badResponse,
      error: const ApiException(status: 403, title: 'Forbidden', code: 'FORBIDDEN'),
    );

    await _pumpTodayScreen(
      tester,
      ProviderScope(
        // The app's real policy: a 4xx is never retried, so the card leaves loading at once.
        retry: providerRetryPolicy,
        overrides: [
          todayTimetableProvider.overrideWith(
            (ref) => Stream.value(const TodaySectionUnavailable()),
          ),
          todayAssignmentsProvider.overrideWith((ref) => Stream.value(_live(const []))),
          todayGradesProvider.overrideWith((ref) => Stream.value(const TodaySectionUnavailable())),
          todayAnnouncementsProvider.overrideWith((ref) => Stream.error(forbidden)),
        ],
        child: _todayScreenScope(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(TodaySkeleton), findsNothing);
    expect(find.text("Couldn't load announcements."), findsOneWidget);
  });
}
