import 'package:drift/native.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/generated/models/class.dart';
import 'package:studafy_mobile/src/core/auth/auth_providers.dart';
import 'package:studafy_mobile/src/core/auth/auth_state.dart';
import 'package:studafy_mobile/src/core/offline/offline_providers.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/attendance_office/application/attendance_office_providers.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/daily_attendance.dart';
import 'package:studafy_mobile/src/features/attendance_office/presentation/register_screen.dart';
import 'package:studafy_mobile/src/features/attendance_office/presentation/section_register_screen.dart';
import 'package:studafy_mobile/src/features/teacher/application/teacher_providers.dart';
import 'package:studafy_mobile/src/features/teacher/domain/teacher_home.dart';
import 'package:studafy_mobile/src/features/teacher/presentation/widgets/take_attendance_button.dart';
import 'package:studafy_mobile/src/features/teacher/presentation/widgets/teacher_today_sessions_card.dart';

import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';
import '../../attendance_office/support.dart';
import '../support.dart';

Future<void> _pump(
  WidgetTester tester,
  FakeAttendanceOfficeClient office, {
  List<Class> classes = const [],
  List<TeacherSession> sessions = const [],
  Widget child = const TakeAttendanceButton(),
}) async {
  tester.view.physicalSize = const Size(1200, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    wrapWithLocalization(
      ProviderScope(
        retry: (_, _) => null,
        overrides: [
          attendanceOfficeClientProvider.overrideWithValue(office),
          authStatusProvider.overrideWithValue(AuthStatus.authenticated),
          teacherClassesProvider.overrideWith((ref) async => classes),
          teacherTodaySessionsProvider.overrideWith((ref) async => sessions),
          offlineDatabaseExecutorProvider.overrideWithValue(
            NativeDatabase.memory(),
          ),
          apiClientProvider.overrideWithValue(
            FakeStudafyApiClient(attendance: FakeAttendanceClient()),
          ),
        ],
        child: Builder(
          builder: (context) => MaterialApp(
            debugShowCheckedModeBanner: false,
            locale: context.locale,
            supportedLocales: context.supportedLocales,
            localizationsDelegates: context.localizationDelegates,
            theme: AppTheme.light,
            home: Scaffold(body: Center(child: child)),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _take(WidgetTester tester) async {
  await tester.tap(find.text('Take attendance'));
  await tester.pumpAndSettle();
}

const _dailyNote =
    'Your school takes attendance once a day. The attendance office takes it, so there is nothing for you to take.';

final _homeroomSection = dailySectionFixture(
  id: 'sec-kg',
  name: 'Sunflowers',
  homeroomName: 'Mona Ali',
);

void main() {
  setUpAll(ensureDateFormattingInitialized);

  testWidgets(
    'in daily mode a homeroom teacher gets their section register for today',
    (tester) async {
      await _pump(
        tester,
        FakeAttendanceOfficeClient(
          settings: const AttendanceSettingsInfo(mode: AttendanceMode.daily),
          daySections: [_homeroomSection],
          sectionRosters: {
            'sec-kg': [(id: 's1', name: 'Amal Saleh')],
          },
        ),
        classes: [officeClass(id: 'c1', code: 'KG-ART', sectionId: 'sec-kg')],
      );

      await _take(tester);

      final screen = tester.widget<SectionRegisterScreen>(
        find.byType(SectionRegisterScreen),
      );
      expect(screen.role, SectionRegisterRole.homeroom);
      expect(screen.allowDateChange, isTrue);
      expect(find.text('KG 1 · Sunflowers'), findsOneWidget);
      expect(find.byType(RegisterScreen), findsNothing);
    },
  );

  testWidgets(
    'in daily mode a teacher who is no homeroom teacher is told the office takes it',
    (tester) async {
      await _pump(
        tester,
        FakeAttendanceOfficeClient(
          settings: const AttendanceSettingsInfo(mode: AttendanceMode.daily),
        ),
        classes: [officeClass(id: 'c1', code: 'MATH1', sectionId: 'sec-x')],
      );

      await _take(tester);

      expect(find.text(_dailyNote), findsOneWidget);
      expect(find.byType(RegisterScreen), findsNothing);
      expect(find.byType(SectionRegisterScreen), findsNothing);
    },
  );

  group('a mixed school (KG daily, grade 10 per subject)', () {
    FakeAttendanceOfficeClient school({
      List<DailySection> homeroom = const [],
    }) => FakeAttendanceOfficeClient(
      settings: const AttendanceSettingsInfo(
        mode: AttendanceMode.perSubject,
        gradeModes: {'grade-kg1': AttendanceMode.daily},
      ),
      daySections: homeroom,
      sectionGrades: const {
        'sec-kg': SectionGrade(
          sectionId: 'sec-kg',
          gradeLevelId: 'grade-kg1',
          gradeLevelName: 'KG 1',
        ),
        'sec-10': SectionGrade(
          sectionId: 'sec-10',
          gradeLevelId: 'grade-10',
          gradeLevelName: 'Grade 10',
        ),
      },
      rosters: {
        'c-10': ['s1'],
      },
    );
    final classes = [
      officeClass(id: 'c-kg', code: 'KG-ART', sectionId: 'sec-kg'),
      officeClass(id: 'c-10', code: 'MATH10-A', sectionId: 'sec-10'),
    ];

    testWidgets(
      "the server's class_modes decide when section grades are unknown",
      (tester) async {
        final office = school()
          ..sectionGrades = const {}
          ..classModes = const {
            'c-kg': AttendanceMode.daily,
            'c-10': AttendanceMode.perSubject,
          };
        await _pump(tester, office, classes: classes);

        await _take(tester);

        final screen = tester.widget<RegisterScreen>(
          find.byType(RegisterScreen),
        );
        expect(screen.classId, 'c-10');
      },
    );

    testWidgets('a subject teacher goes straight to the grade 10 class', (
      tester,
    ) async {
      await _pump(tester, school(), classes: classes);

      await _take(tester);

      final screen = tester.widget<RegisterScreen>(find.byType(RegisterScreen));
      expect(screen.classId, 'c-10');
    });

    testWidgets(
      'a KG homeroom teacher picks between the daily register and the subject class',
      (tester) async {
        await _pump(
          tester,
          school(homeroom: [_homeroomSection]),
          classes: classes,
        );

        await _take(tester);

        expect(find.text('Which class?'), findsOneWidget);
        expect(find.text('KG 1 · Sunflowers'), findsOneWidget);
        expect(find.text('Daily register · your homeroom'), findsOneWidget);
        expect(find.text('MATH10-A'), findsOneWidget);
        expect(find.text('KG-ART'), findsNothing);
        expect(
          find.textContaining("aren't listed: the attendance office takes"),
          findsOneWidget,
        );

        await tester.tap(find.text('KG 1 · Sunflowers'));
        await tester.pumpAndSettle();
        expect(find.byType(SectionRegisterScreen), findsOneWidget);
      },
    );

    testWidgets("today's KG lesson says attendance is taken once a day", (
      tester,
    ) async {
      TeacherSession session(String classId, String code) => TeacherSession(
        slot: slotFixture(
          id: 'slot-$classId',
          classId: classId,
          teacherId: 'teacher-1',
          weekday: DateTime.now().weekday,
          period: 1,
        ),
        classCode: code,
        attendance: SessionAttendanceState.notStarted,
      );
      await _pump(
        tester,
        school(),
        classes: classes,
        sessions: [session('c-kg', 'KG-ART'), session('c-10', 'MATH10-A')],
        child: const SingleChildScrollView(child: TeacherTodaySessionsCard()),
      );

      expect(find.text('Attendance taken once a day'), findsOneWidget);
      expect(find.text('Not taken yet'), findsOneWidget);

      await tester.tap(find.text('KG-ART'));
      await tester.pumpAndSettle();
      expect(find.text(_dailyNote), findsOneWidget);
    });
  });

  testWidgets('on a closed day it says the school is closed', (tester) async {
    await _pump(
      tester,
      FakeAttendanceOfficeClient(
        settings: const AttendanceSettingsInfo(
          mode: AttendanceMode.perSubject,
          schoolDaysEnforced: true,
        ),
        isSchoolDay: false,
      ),
      classes: [officeClass(id: 'c1', code: 'MATH1')],
    );

    await _take(tester);

    expect(find.text('School is closed on this day.'), findsOneWidget);
    expect(find.byType(RegisterScreen), findsNothing);
  });

  testWidgets('per-subject mode still lists every class, with no note', (
    tester,
  ) async {
    final office = FakeAttendanceOfficeClient();
    await _pump(
      tester,
      office,
      classes: [
        officeClass(id: 'c1', code: 'MATH1'),
        officeClass(id: 'c2', code: 'SCI1'),
      ],
    );

    await _take(tester);

    expect(find.text('Which class?'), findsOneWidget);
    expect(find.text('MATH1'), findsOneWidget);
    expect(find.text('SCI1'), findsOneWidget);
    expect(find.textContaining('once a day'), findsNothing);
    expect(office.daySectionsReads, 0);
  });
}
