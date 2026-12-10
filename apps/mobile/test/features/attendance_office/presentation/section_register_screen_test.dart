import 'package:drift/native.dart';
import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/auth/auth_providers.dart';
import 'package:studafy_mobile/src/core/auth/auth_state.dart';
import 'package:studafy_mobile/src/core/offline/offline_providers.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/attendance_office/application/attendance_office_providers.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/attendance_office.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/daily_attendance.dart';
import 'package:studafy_mobile/src/features/attendance_office/presentation/section_register_screen.dart';
import 'package:studafy_mobile/src/features/teacher/presentation/widgets/attendance_correction_sheet.dart';

import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';
import '../../teacher/support.dart';
import '../support.dart';

final _today = dateOnly(DateTime.now());
final _yesterday = _today.subtract(const Duration(days: 1));

Future<void> _pump(
  WidgetTester tester,
  FakeAttendanceOfficeClient office, {
  DateTime? date,
  SectionRegisterRole role = SectionRegisterRole.office,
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
          attendanceOfficeClientProvider.overrideWithValue(office),
          authStatusProvider.overrideWithValue(AuthStatus.authenticated),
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
            home: SectionRegisterScreen(
              sectionId: 'sec-1',
              title: 'Grade 1 · A',
              date: date ?? _today,
              role: role,
            ),
          ),
        ),
      ),
      startLocale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

FakeAttendanceOfficeClient _section({
  DailyRegister? register,
  Map<String, String> recorded = const {},
}) => FakeAttendanceOfficeClient(
  settings: const AttendanceSettingsInfo(
    mode: AttendanceMode.daily,
    schoolDaysEnforced: true,
  ),
  sectionRosters: {
    'sec-1': [(id: 's1', name: 'Amal Saleh'), (id: 's2', name: 'Zaid Omar')],
  },
  dailyRegisters: {'sec-1': ?register},
  records: {
    if (register != null)
      register.id: [
        for (final entry in recorded.entries)
          recordFixture(
            studentId: entry.key,
            sessionId: register.id,
            status: entry.value,
          ),
      ],
  },
);

DailyRegister _submitted(DateTime date) => dailyRegisterFixture(
  sectionId: 'sec-1',
  status: 'submitted',
  date: ymd(date),
);

Future<void> _confirm(WidgetTester tester, String button, String action) async {
  await tester.tap(find.text(button));
  await tester.pumpAndSettle();
  await tester.tap(find.widgetWithText(FilledButton, action));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(ensureDateFormattingInitialized);

  testWidgets('the office takes and submits a section register', (
    tester,
  ) async {
    final office = _section();
    await _pump(tester, office);

    expect(find.text('Grade 1 · A'), findsOneWidget);
    expect(
      find.text('2 present · 0 absent · 0 late · 0 excused'),
      findsOneWidget,
    );
    await tester.tap(find.bySemanticsLabel('Attendance for Zaid Omar: Absent'));
    await tester.pumpAndSettle();
    await _confirm(tester, 'Submit register (2)', 'Submit');

    expect(office.calls, [
      'openDaily:sec-1',
      'dailyBatch:register-sec-1:2',
      'dailyStatus:register-sec-1:submitted',
    ]);
    expect(office.batches.single, [
      {'student_id': 's1', 'status': 'present'},
      {'student_id': 's2', 'status': 'absent'},
    ]);
    expect(find.text('Register submitted.'), findsOneWidget);
    expect(find.text('Correct'), findsNWidgets(2));
    expect(find.text('Edit register'), findsNothing);
  });

  for (final (code, status, message) in [
    (
      'ATTENDANCE_NOT_SCHOOL_DAY',
      422,
      'School is closed on this day, so no register can be taken.',
    ),
    (
      'ATTENDANCE_MODE_MISMATCH',
      409,
      'This grade takes attendance a different way on this day. The list has been refreshed.',
    ),
    (
      'ATTENDANCE_STUDENT_NOT_IN_SECTION',
      400,
      'A student on this register is no longer in the section. Refresh and try again.',
    ),
  ]) {
    testWidgets('a $status $code is explained in plain words', (tester) async {
      final office = _section()
        ..throwOnWrite = apiErrorFor(code, status: status);
      await _pump(tester, office);

      await _confirm(tester, 'Submit register (2)', 'Submit');

      expect(find.text(message), findsOneWidget);
      expect(find.textContaining(code), findsNothing);
      expect(find.text('Submit register (2)'), findsOneWidget);
    });
  }

  testWidgets('a closed day shows "School is closed" instead of the register', (
    tester,
  ) async {
    final office = _section()..isSchoolDay = false;
    await _pump(tester, office);

    expect(find.text('School is closed on this day.'), findsOneWidget);
    expect(find.textContaining('Submit register'), findsNothing);
  });

  group('homeroom teacher', () {
    testWidgets('can edit a submitted register on the same school day', (
      tester,
    ) async {
      final office = _section(
        register: _submitted(_today),
        recorded: {'s1': 'present', 's2': 'present'},
      );
      await _pump(tester, office, role: SectionRegisterRole.homeroom);

      expect(
        find.text(
          'This register is submitted. You can still change it until the end of today.',
        ),
        findsOneWidget,
      );
      expect(find.text('Correct'), findsNothing);
      expect(find.text('Request a correction'), findsNothing);

      await tester.tap(find.text('Edit register'));
      await tester.pumpAndSettle();
      expect(find.text('Save changes (0)'), findsOneWidget);

      await tester.tap(
        find.bySemanticsLabel('Attendance for Amal Saleh: Absent'),
      );
      await tester.pumpAndSettle();
      await _confirm(tester, 'Save changes (1)', 'Save');

      // Only the changed student is re-posted; the register is not reopened or resubmitted.
      expect(office.calls, ['dailyBatch:register-sec-1:1']);
      expect(office.batches.single, [
        {'student_id': 's1', 'status': 'absent'},
      ]);
      expect(find.text('Changes saved.'), findsOneWidget);
      expect(find.text('Absent'), findsOneWidget);
      expect(find.text('Edit register'), findsOneWidget);
    });

    testWidgets('on a later day is offered a correction request, not editing', (
      tester,
    ) async {
      final office = _section(
        register: _submitted(_yesterday),
        recorded: {'s1': 'present', 's2': 'absent'},
      );
      await _pump(
        tester,
        office,
        date: _yesterday,
        role: SectionRegisterRole.homeroom,
      );

      expect(find.text('Edit register'), findsNothing);
      expect(
        find.text(
          'This register is submitted. To change a record, request a correction.',
        ),
        findsOneWidget,
      );
      expect(find.text('Request a correction'), findsNWidgets(2));
      expect(
        find.bySemanticsLabel('Request a correction for Zaid Omar'),
        findsOneWidget,
      );

      await tester.tap(find.text('Request a correction').first);
      await tester.pumpAndSettle();
      expect(find.byType(AttendanceCorrectionSheet), findsOneWidget);
    });

    testWidgets(
      'an edit the server refuses as too late falls back to a correction request',
      (tester) async {
        final office =
            _section(
                register: _submitted(_today),
                recorded: {'s1': 'present', 's2': 'present'},
              )
              ..throwOnDailyRecord = apiErrorFor(
                'ATTENDANCE_EDIT_WINDOW_CLOSED',
                status: 409,
              );
        await _pump(tester, office, role: SectionRegisterRole.homeroom);

        await tester.tap(find.text('Edit register'));
        await tester.pumpAndSettle();
        await tester.tap(
          find.bySemanticsLabel('Attendance for Zaid Omar: Late'),
        );
        await tester.pumpAndSettle();
        await tester.enterText(find.byKey(const ValueKey('minutes-s2')), '10');
        await tester.pumpAndSettle();
        await _confirm(tester, 'Save changes (1)', 'Save');

        expect(
          find.text(
            'This register can only be changed on the day it was taken. Request a correction instead.',
          ),
          findsOneWidget,
        );
        expect(find.text('Edit register'), findsNothing);
        expect(find.text('Request a correction'), findsNWidgets(2));
      },
    );

    testWidgets('in Arabic the same-day edit reads right-to-left', (
      tester,
    ) async {
      await _pump(
        tester,
        _section(
          register: _submitted(_today),
          recorded: {'s1': 'present', 's2': 'present'},
        ),
        role: SectionRegisterRole.homeroom,
        locale: const Locale('ar'),
      );

      final edit = find.text('تعديل السجل');
      expect(edit, findsOneWidget);
      expect(Directionality.of(tester.element(edit)), TextDirection.rtl);
      // Aligned to the end of the line, which is the left in Arabic.
      expect(
        tester.getCenter(edit).dx,
        lessThan(tester.getSize(find.byType(Scaffold)).width / 2),
      );
    });
  });
}
