import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/attendance_office.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/daily_attendance.dart';

import '../support.dart';

void main() {
  group('AttendanceSettingsInfo.fromJson', () {
    test('reads the mode, per-grade overrides and school_days_enforced', () {
      final settings = AttendanceSettingsInfo.fromJson({
        'attendance_mode': 'per_subject',
        'school_days': [7, 1, 2, 3, 4],
        'today': '2026-12-10',
        'is_school_day_today': true,
        'pending': null,
        'saved_at': '2026-12-01T10:00:00.000Z',
        'school_days_enforced': true,
        'grade_level_modes': [
          {'grade_level_id': 'grade-kg1', 'attendance_mode': 'daily'},
          {'grade_level_id': 'grade-bad', 'attendance_mode': 'hourly'},
          'not an object',
        ],
      });

      expect(settings.mode, AttendanceMode.perSubject);
      expect(settings.gradeModes, {'grade-kg1': AttendanceMode.daily});
      expect(settings.usesDaily, isTrue);
      expect(settings.schoolDaysEnforced, isTrue);
      expect(settings.today, DateTime(2026, 12, 10));
    });

    test(
      'missing optional fields fall back to per-subject, every day open',
      () {
        final settings = AttendanceSettingsInfo.fromJson({
          'attendance_mode': 'daily',
        });

        expect(settings.mode, AttendanceMode.daily);
        expect(settings.gradeModes, isEmpty);
        expect(settings.schoolDaysEnforced, isFalse);
        expect(settings.today, isNull);

        final empty = AttendanceSettingsInfo.fromJson(const {});
        expect(empty.mode, AttendanceMode.perSubject);
        expect(empty.usesDaily, isFalse);
      },
    );
  });

  test('daily-sections drops rows marked per-subject and malformed rows', () {
    final day = DailySectionsDay.fromJson({
      'date': '2026-10-13',
      'attendance_mode': 'daily',
      'is_school_day': true,
      'sections': [
        {
          'section_id': 'sec-a',
          'name': 'A',
          'grade_level_id': 'grade-kg1',
          'grade_level_name': 'KG 1',
          'register': {
            'id': 'reg-a',
            'section_id': 'sec-a',
            'session_date': '2026-10-13',
            'status': 'submitted',
          },
        },
        {
          'section_id': 'sec-b',
          'name': 'B',
          'grade_level_id': 'grade-10',
          'grade_level_name': 'Grade 10',
          'effective_attendance_mode': 'per_subject',
        },
        {'name': 'no id'},
      ],
    }, DateTime(2026, 10, 13));

    expect(day.sections.map((s) => s.sectionId), ['sec-a']);
    expect(day.sections.single.state, RegisterState.submitted);
    expect(day.sections.single.studentCount, isNull);
  });

  test('class_modes are read per class and win over the grade lookup', () {
    final sections = DailySectionsDay.fromJson({
      'date': '2026-10-13',
      'attendance_mode': 'per_subject',
      'is_school_day': true,
      'sections': <Object>[],
      'class_modes': [
        {'class_id': 'c-kg', 'effective_attendance_mode': 'daily'},
        {'class_id': 'c-10', 'effective_attendance_mode': 'per_subject'},
        {'class_id': 'c-bad', 'effective_attendance_mode': 'weekly'},
      ],
    }, DateTime(2026, 10, 13));
    expect(sections.classModes, {
      'c-kg': AttendanceMode.daily,
      'c-10': AttendanceMode.perSubject,
    });

    final day = AttendanceDay(
      date: DateTime(2026, 10, 13),
      defaultMode: AttendanceMode.perSubject,
      isSchoolDay: true,
      schoolDaysEnforced: true,
      gradeModes: const {'grade-kg1': AttendanceMode.daily},
      classModes: sections.classModes,
    );
    // No section grades were read, yet the server says the KG class is daily.
    expect(
      day.modeForClass(officeClass(id: 'c-kg', code: 'K', sectionId: 's-kg')),
      AttendanceMode.daily,
    );
    expect(
      day.modeForClass(officeClass(id: 'c-10', code: 'M', sectionId: 's-10')),
      AttendanceMode.perSubject,
    );
  });

  test('section names follow the language, falling back to the default', () {
    final section = dailySectionFixture(
      id: 'sec-a',
      name: 'A',
      nameAr: 'أ',
      gradeName: 'KG 1',
      gradeNameAr: 'الروضة الأولى',
    );
    expect(section.label('en'), 'KG 1 · A');
    expect(section.label('ar'), 'الروضة الأولى · أ');
    expect(dailySectionFixture(id: 'sec-b', name: 'B').label('ar'), 'KG 1 · B');
  });

  group('AttendanceDay', () {
    final kgSection = dailySectionFixture(id: 'sec-kg', name: 'A');
    final day = AttendanceDay(
      date: DateTime(2026, 10, 13),
      defaultMode: AttendanceMode.daily,
      isSchoolDay: true,
      schoolDaysEnforced: true,
      gradeModes: const {'grade-10': AttendanceMode.perSubject},
      dailySections: [kgSection],
      // In the school's grade order, as `GET /api/academics/sections` returns them.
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
    );

    test('a class follows its section grade, else the school-wide mode', () {
      expect(
        day.modeForClass(officeClass(id: 'c1', code: 'K', sectionId: 'sec-kg')),
        AttendanceMode.daily,
      );
      expect(
        day.modeForClass(
          officeClass(id: 'c2', code: 'M10', sectionId: 'sec-10'),
        ),
        AttendanceMode.perSubject,
      );
      expect(
        day.modeForClass(officeClass(id: 'c3', code: 'X')),
        AttendanceMode.daily,
      );
    });

    test('closed only when school days are enforced', () {
      AttendanceDay closedDay({required bool enforced}) => AttendanceDay(
        date: DateTime(2026, 10, 16),
        defaultMode: AttendanceMode.perSubject,
        isSchoolDay: false,
        schoolDaysEnforced: enforced,
      );
      expect(closedDay(enforced: true).isClosed, isTrue);
      expect(closedDay(enforced: false).isClosed, isFalse);
    });

    test('groups a mixed school by grade: KG sections, grade 10 classes', () {
      final groups = groupOfficeDay(day, [
        ClassRegisterSummary(
          classInfo: officeClass(id: 'c1', code: 'K-ART', sectionId: 'sec-kg'),
          session: null,
        ),
        ClassRegisterSummary(
          classInfo: officeClass(id: 'c2', code: 'M10', sectionId: 'sec-10'),
          session: null,
        ),
      ]);

      expect(groups.map((g) => g.name), ['KG 1', 'Grade 10']);
      final grade10 = groups.last;
      expect(grade10.sections, isEmpty);
      expect(grade10.classes.map((c) => c.classInfo.code), ['M10']);
      final kg = groups.first;
      expect(kg.sections.map((s) => s.sectionId), ['sec-kg']);
      // The KG class takes no subject register in daily mode.
      expect(kg.classes, isEmpty);
    });
  });

  test('the day error codes map to friendly messages', () {
    expect(
      attendanceDayErrorKey('ATTENDANCE_NOT_SCHOOL_DAY'),
      'attendanceOffice.errors.notSchoolDay',
    );
    expect(
      attendanceDayErrorKey('ATTENDANCE_MODE_MISMATCH'),
      'attendanceOffice.errors.modeMismatch',
    );
    expect(
      attendanceDayErrorKey('ATTENDANCE_STUDENT_NOT_IN_SECTION'),
      'attendanceOffice.errors.studentNotInSection',
    );
    expect(
      attendanceDayErrorKey('ATTENDANCE_EDIT_WINDOW_CLOSED'),
      'attendanceOffice.errors.editWindowClosed',
    );
    expect(attendanceDayErrorKey('SOMETHING_ELSE'), isNull);
    expect(attendanceDayErrorKey(null), isNull);
  });
}
