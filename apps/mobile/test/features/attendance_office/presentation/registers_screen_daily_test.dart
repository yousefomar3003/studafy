import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/auth/auth_providers.dart';
import 'package:studafy_mobile/src/core/auth/auth_state.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/attendance_office/application/attendance_office_providers.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/daily_attendance.dart';
import 'package:studafy_mobile/src/features/attendance_office/presentation/registers_screen.dart';
import 'package:studafy_mobile/src/features/attendance_office/presentation/section_register_screen.dart';

import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';
import '../support.dart';

Future<void> _pump(
  WidgetTester tester,
  FakeAttendanceOfficeClient client, {
  Locale locale = const Locale('en'),
}) async {
  tester.view.physicalSize = const Size(1200, 2600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    wrapWithLocalization(
      ProviderScope(
        retry: (_, _) => null,
        overrides: [
          attendanceOfficeClientProvider.overrideWithValue(client),
          authStatusProvider.overrideWithValue(AuthStatus.authenticated),
        ],
        child: Builder(
          builder: (context) => MaterialApp(
            debugShowCheckedModeBanner: false,
            locale: context.locale,
            supportedLocales: context.supportedLocales,
            localizationsDelegates: context.localizationDelegates,
            theme: AppTheme.light,
            home: const Scaffold(body: RegistersScreen()),
          ),
        ),
      ),
      startLocale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

const _gradeKg = SectionGrade(
  sectionId: 'sec-kg',
  gradeLevelId: 'grade-kg1',
  gradeLevelName: 'KG 1',
  gradeLevelNameAr: 'الروضة الأولى',
);
const _grade10 = SectionGrade(
  sectionId: 'sec-10',
  gradeLevelId: 'grade-10',
  gradeLevelName: 'Grade 10',
  gradeLevelNameAr: 'الصف العاشر',
);

/// KG takes attendance once a day, everything else per subject.
FakeAttendanceOfficeClient _mixedSchool() => FakeAttendanceOfficeClient(
  terms: [termFixture(startsOn: '2000-01-01', endsOn: '2100-01-01')],
  settings: const AttendanceSettingsInfo(
    mode: AttendanceMode.perSubject,
    gradeModes: {'grade-kg1': AttendanceMode.daily},
    schoolDaysEnforced: true,
  ),
  daySections: [
    dailySectionFixture(
      id: 'sec-kg',
      name: 'Sunflowers',
      nameAr: 'دوار الشمس',
      gradeNameAr: 'الروضة الأولى',
      studentCount: 18,
      homeroomName: 'Mona Ali',
    ),
  ],
  sectionGrades: {'sec-kg': _gradeKg, 'sec-10': _grade10},
  classes: [
    officeClass(id: 'c-kg', code: 'KG-ART', sectionId: 'sec-kg'),
    officeClass(id: 'c-10', code: 'MATH10-A', sectionId: 'sec-10'),
  ],
  sessions: {'c-10': dailySession(classId: 'c-10', status: 'submitted')},
);

void main() {
  setUpAll(ensureDateFormattingInitialized);

  testWidgets(
    'a mixed school lists the KG daily section and the grade 10 subject class by grade',
    (tester) async {
      await _pump(tester, _mixedSchool());

      expect(find.text('KG 1'), findsOneWidget);
      expect(find.text('Attendance once a day'), findsOneWidget);
      expect(find.text('Sunflowers'), findsOneWidget);
      expect(find.text('18 students · Homeroom: Mona Ali'), findsOneWidget);
      expect(find.text('Grade 10'), findsOneWidget);
      expect(find.text('Attendance per subject'), findsOneWidget);
      expect(find.text('MATH10-A'), findsOneWidget);
      // A KG subject class takes no register on a daily day.
      expect(find.text('KG-ART'), findsNothing);
      expect(find.text('1 not started'), findsOneWidget);
      expect(find.text('1 submitted'), findsOneWidget);

      // KG comes before grade 10.
      expect(
        tester.getTopLeft(find.text('KG 1')).dy,
        lessThan(tester.getTopLeft(find.text('Grade 10')).dy),
      );
    },
  );

  testWidgets('tapping a daily section opens its section register', (
    tester,
  ) async {
    final client = _mixedSchool()
      ..sectionRosters = {
        'sec-kg': [(id: 's1', name: 'Amal Saleh')],
      };
    await _pump(tester, client);

    await tester.tap(find.text('Sunflowers'));
    await tester.pumpAndSettle();

    final screen = tester.widget<SectionRegisterScreen>(
      find.byType(SectionRegisterScreen),
    );
    expect(screen.sectionId, 'sec-kg');
    expect(screen.role, SectionRegisterRole.office);
    expect(find.text('KG 1 · Sunflowers'), findsOneWidget);
    expect(find.text('Submit register (1)'), findsOneWidget);
  });

  testWidgets('search covers section names and class codes', (tester) async {
    await _pump(tester, _mixedSchool());

    await tester.enterText(find.byType(TextField), 'math');
    await tester.pumpAndSettle();

    expect(find.text('MATH10-A'), findsOneWidget);
    expect(find.text('Sunflowers'), findsNothing);
    expect(find.text('KG 1'), findsNothing);
  });

  testWidgets('a fully daily school lists sections only', (tester) async {
    await _pump(
      tester,
      FakeAttendanceOfficeClient(
        terms: [termFixture(startsOn: '2000-01-01', endsOn: '2100-01-01')],
        settings: const AttendanceSettingsInfo(mode: AttendanceMode.daily),
        daySections: [
          dailySectionFixture(id: 'sec-a', name: 'A'),
          dailySectionFixture(id: 'sec-b', name: 'B'),
        ],
        dailyRegisters: {
          'sec-b': dailyRegisterFixture(sectionId: 'sec-b', status: 'open'),
        },
        classes: [officeClass(id: 'c1', code: 'MATH1', sectionId: 'sec-a')],
      ),
    );

    expect(find.text('A'), findsOneWidget);
    expect(find.text('B'), findsOneWidget);
    expect(find.text('MATH1'), findsNothing);
    expect(find.text('1 in progress'), findsOneWidget);
    expect(find.text('2 students · No homeroom teacher'), findsNWidgets(2));
  });

  testWidgets('per-subject mode never calls the daily endpoints', (
    tester,
  ) async {
    final client = FakeAttendanceOfficeClient(
      terms: [termFixture(startsOn: '2000-01-01', endsOn: '2100-01-01')],
      classes: [officeClass(id: 'c1', code: '7A')],
    );
    await _pump(tester, client);

    expect(find.text('7A'), findsOneWidget);
    expect(find.text('Attendance per subject'), findsNothing);
    expect(client.daySectionsReads, 0);
  });

  group('closed days', () {
    testWidgets('a closed day shows "School is closed" instead of registers', (
      tester,
    ) async {
      final client = _mixedSchool()..isSchoolDay = false;
      await _pump(tester, client);

      expect(find.text('School is closed on this day.'), findsOneWidget);
      expect(find.text('Sunflowers'), findsNothing);
      expect(find.text('MATH10-A'), findsNothing);
    });

    testWidgets('a per-subject school closed that day shows it too', (
      tester,
    ) async {
      await _pump(
        tester,
        FakeAttendanceOfficeClient(
          terms: [termFixture(startsOn: '2000-01-01', endsOn: '2100-01-01')],
          classes: [officeClass(id: 'c1', code: '7A')],
          settings: const AttendanceSettingsInfo(
            mode: AttendanceMode.perSubject,
            schoolDaysEnforced: true,
          ),
          isSchoolDay: false,
        ),
      );

      expect(find.text('School is closed on this day.'), findsOneWidget);
      expect(find.text('7A'), findsNothing);
    });

    testWidgets('before the school saves its days, every day is open', (
      tester,
    ) async {
      final client = _mixedSchool()
        ..isSchoolDay = false
        ..settings = const AttendanceSettingsInfo(
          mode: AttendanceMode.perSubject,
          gradeModes: {'grade-kg1': AttendanceMode.daily},
        );
      await _pump(tester, client);

      expect(find.text('School is closed on this day.'), findsNothing);
      expect(find.text('Sunflowers'), findsOneWidget);
      expect(find.text('MATH10-A'), findsOneWidget);
    });
  });

  testWidgets('in Arabic the grouped list is right-to-left with Arabic names', (
    tester,
  ) async {
    await _pump(tester, _mixedSchool(), locale: const Locale('ar'));

    expect(find.text('الروضة الأولى'), findsOneWidget);
    expect(find.text('الحضور مرة واحدة يوميًا'), findsOneWidget);
    expect(find.text('دوار الشمس'), findsOneWidget);
    expect(find.text('الصف العاشر'), findsOneWidget);
    expect(find.text('الحضور لكل مادة'), findsOneWidget);

    final title = find.text('دوار الشمس');
    expect(Directionality.of(tester.element(title)), TextDirection.rtl);
    // The state pill sits at the row's end, which is the left in Arabic.
    final pill = find.descendant(
      of: find.ancestor(of: title, matching: find.byType(ListTile)),
      matching: find.text('لم يبدأ'),
    );
    expect(tester.getCenter(pill).dx, lessThan(tester.getCenter(title).dx));
  });
}
