import '../../../core/api/generated/models/attendance_record.dart';
import '../../../core/api/generated/models/attendance_session_status.dart';
import '../../../core/api/generated/models/class.dart';
import 'attendance_office.dart';

// Daily attendance (one register per section per school day) and the school calendar, as the
// API serves them under `/api/attendance/settings`, `/calendar`, `/daily-sections` and
// `/daily-registers`.
//
// Everything here is parsed by hand and tolerantly: a field this build does not know about is
// ignored, and an optional field that is missing falls back to the behaviour the school had
// before daily attendance existed (per-subject registers, every day open).

/// How a school (or one grade of it) takes attendance.
enum AttendanceMode {
  /// One register per subject class — what every school had before daily attendance.
  perSubject('per_subject'),

  /// One register per section per school day.
  daily('daily');

  const AttendanceMode(this.wire);

  final String wire;

  /// [value] as a mode, or null when it is missing or a value this build does not know.
  static AttendanceMode? tryParse(Object? value) {
    for (final mode in values) {
      if (mode.wire == value) return mode;
    }
    return null;
  }
}

/// Per-grade overrides, from `grade_level_modes: [{grade_level_id, attendance_mode}]`. A grade
/// that is not listed follows the school-wide mode. Malformed entries are skipped.
Map<String, AttendanceMode> parseGradeLevelModes(Object? value) {
  final modes = <String, AttendanceMode>{};
  if (value is List) {
    for (final entry in value) {
      if (entry is! Map) continue;
      final gradeId = entry['grade_level_id'];
      final mode = AttendanceMode.tryParse(
        entry['effective_attendance_mode'] ?? entry['attendance_mode'],
      );
      if (gradeId is String && mode != null) modes[gradeId] = mode;
    }
  }
  return modes;
}

/// `GET /api/attendance/settings`: what is in force today.
class AttendanceSettingsInfo {
  const AttendanceSettingsInfo({
    required this.mode,
    this.gradeModes = const {},
    this.schoolDaysEnforced = false,
    this.today,
  });

  /// The legacy behaviour: per-subject registers on every day. Used when the settings can't be
  /// read, so the per-subject screens keep working exactly as before.
  static const legacy = AttendanceSettingsInfo(mode: AttendanceMode.perSubject);

  /// The school-wide mode.
  final AttendanceMode mode;

  /// Grades that override [mode], by grade level id.
  final Map<String, AttendanceMode> gradeModes;

  /// Whether closed days are enforced: true once the school has saved its attendance settings.
  /// Until then every day is open. Missing (an older server) reads as false — the server still
  /// refuses a closed day with `ATTENDANCE_NOT_SCHOOL_DAY`, which the screens explain.
  final bool schoolDaysEnforced;

  /// The school's local date, when the server sent it.
  final DateTime? today;

  /// Whether any grade (or the whole school) takes attendance once a day.
  bool get usesDaily =>
      mode == AttendanceMode.daily ||
      gradeModes.values.contains(AttendanceMode.daily);

  factory AttendanceSettingsInfo.fromJson(Map<String, Object?> json) {
    final enforced = json['school_days_enforced'];
    return AttendanceSettingsInfo(
      mode:
          AttendanceMode.tryParse(json['attendance_mode']) ??
          AttendanceMode.perSubject,
      gradeModes: parseGradeLevelModes(json['grade_level_modes']),
      schoolDaysEnforced: enforced is bool && enforced,
      today: parseYmd(json['today']),
    );
  }
}

/// One day of `GET /api/attendance/calendar`.
class SchoolCalendarDay {
  const SchoolCalendarDay({
    required this.date,
    required this.mode,
    required this.isSchoolDay,
    this.gradeModes,
  });

  final DateTime date;

  /// The school-wide mode in force that day.
  final AttendanceMode mode;
  final bool isSchoolDay;

  /// That day's per-grade overrides, when the server sends them (else null: use the settings').
  final Map<String, AttendanceMode>? gradeModes;

  /// Null when the row has no usable date.
  static SchoolCalendarDay? tryParse(Map<String, Object?> json) {
    final date = parseYmd(json['date']);
    if (date == null) return null;
    final isSchoolDay = json['is_school_day'];
    return SchoolCalendarDay(
      date: date,
      mode:
          AttendanceMode.tryParse(json['attendance_mode']) ??
          AttendanceMode.perSubject,
      // A missing flag reads as open: never block a register on a field we didn't get.
      isSchoolDay: isSchoolDay is! bool || isSchoolDay,
      gradeModes: json.containsKey('grade_level_modes')
          ? parseGradeLevelModes(json['grade_level_modes'])
          : null,
    );
  }
}

/// A section's daily register (an attendance session with a section instead of a class).
class DailyRegister {
  const DailyRegister({
    required this.id,
    required this.sectionId,
    required this.date,
    required this.status,
  });

  final String id;
  final String sectionId;
  final DateTime date;
  final AttendanceSessionStatus status;

  bool get isSubmitted =>
      status == AttendanceSessionStatus.submitted ||
      status == AttendanceSessionStatus.locked;

  RegisterState get state => isSubmitted
      ? RegisterState.submitted
      : status == AttendanceSessionStatus.cancelled
      ? RegisterState.notStarted
      : RegisterState.inProgress;

  /// Null for a missing (or malformed) register.
  static DailyRegister? tryParse(Object? json) {
    if (json is! Map) return null;
    final id = json['id'];
    final sectionId = json['section_id'];
    final status = json['status'];
    if (id is! String || sectionId is! String || status is! String) {
      return null;
    }
    return DailyRegister(
      id: id,
      sectionId: sectionId,
      date: parseYmd(json['session_date']) ?? DateTime(1970),
      status: AttendanceSessionStatus.fromJson(status),
    );
  }
}

/// A section's state on the day list: a cancelled register counts as not started.
RegisterState dailyRegisterState(DailyRegister? register) =>
    register?.state ?? RegisterState.notStarted;

/// One row of `GET /api/attendance/daily-sections`.
class DailySection {
  const DailySection({
    required this.sectionId,
    required this.name,
    required this.gradeLevelId,
    required this.gradeLevelName,
    this.nameAr,
    this.gradeLevelNameAr,
    this.studentCount,
    this.homeroomTeacherName,
    this.register,
    this.mode,
  });

  final String sectionId;
  final String name;
  final String? nameAr;
  final String gradeLevelId;
  final String gradeLevelName;
  final String? gradeLevelNameAr;
  final int? studentCount;
  final String? homeroomTeacherName;

  /// The day's register, or null when nobody has opened it yet.
  final DailyRegister? register;

  /// `effective_attendance_mode`, when the server sends it.
  final AttendanceMode? mode;

  RegisterState get state => dailyRegisterState(register);

  /// The section's name in [languageCode], falling back to the default name.
  String localizedName(String languageCode) =>
      _pick(languageCode, name, nameAr);

  String localizedGradeName(String languageCode) =>
      _pick(languageCode, gradeLevelName, gradeLevelNameAr);

  /// "Grade 1 · A" — what the lists and the register title show.
  String label(String languageCode) =>
      '${localizedGradeName(languageCode)} · ${localizedName(languageCode)}';

  /// Null for a row missing its id or name.
  static DailySection? tryParse(Object? json) {
    if (json is! Map) return null;
    final id = json['section_id'];
    final name = json['name'];
    if (id is! String || name is! String) return null;
    return DailySection(
      sectionId: id,
      name: name,
      nameAr: _string(json['name_ar']),
      gradeLevelId: _string(json['grade_level_id']) ?? '',
      gradeLevelName: _string(json['grade_level_name']) ?? '',
      gradeLevelNameAr: _string(json['grade_level_name_ar']),
      studentCount: (json['student_count'] as num?)?.toInt(),
      homeroomTeacherName: _string(json['homeroom_teacher_name']),
      register: DailyRegister.tryParse(json['register']),
      mode: AttendanceMode.tryParse(json['effective_attendance_mode']),
    );
  }
}

/// `GET /api/attendance/daily-sections?date=`: the day's school-wide mode, whether it is a school
/// day, and the daily-mode sections the caller may take (every one for the attendance office,
/// only their own for a homeroom teacher, none for anyone else).
class DailySectionsDay {
  const DailySectionsDay({
    required this.date,
    required this.mode,
    required this.isSchoolDay,
    required this.sections,
    this.classModes = const {},
  });

  final DateTime date;
  final AttendanceMode mode;
  final bool isSchoolDay;
  final List<DailySection> sections;

  /// `class_modes`: each subject class's mode that day, by class id, when the server sends it.
  final Map<String, AttendanceMode> classModes;

  factory DailySectionsDay.fromJson(Map<String, Object?> json, DateTime date) {
    final isSchoolDay = json['is_school_day'];
    final rows = json['sections'];
    final classRows = json['class_modes'];
    return DailySectionsDay(
      classModes: {
        if (classRows is List)
          for (final row in classRows)
            if (row is Map &&
                row['class_id'] is String &&
                AttendanceMode.tryParse(row['effective_attendance_mode']) !=
                    null)
              row['class_id'] as String: AttendanceMode.tryParse(
                row['effective_attendance_mode'],
              )!,
      },
      date: parseYmd(json['date']) ?? date,
      mode:
          AttendanceMode.tryParse(json['attendance_mode']) ??
          AttendanceMode.perSubject,
      isSchoolDay: isSchoolDay is! bool || isSchoolDay,
      sections: [
        if (rows is List)
          for (final row in rows) ?DailySection.tryParse(row),
      ].where((s) => s.mode != AttendanceMode.perSubject).toList(),
    );
  }
}

/// A section's grade, from `GET /api/academics/sections` — how a subject class (through its
/// `section_id`) finds the grade whose mode it follows.
class SectionGrade {
  const SectionGrade({
    required this.sectionId,
    required this.gradeLevelId,
    required this.gradeLevelName,
    this.gradeLevelNameAr,
  });

  final String sectionId;
  final String gradeLevelId;
  final String gradeLevelName;
  final String? gradeLevelNameAr;

  String localizedGradeName(String languageCode) =>
      _pick(languageCode, gradeLevelName, gradeLevelNameAr);

  static SectionGrade? tryParse(Object? json) {
    if (json is! Map) return null;
    final id = json['id'];
    final gradeId = json['grade_level_id'];
    if (id is! String || gradeId is! String) return null;
    return SectionGrade(
      sectionId: id,
      gradeLevelId: gradeId,
      gradeLevelName: _string(json['grade_level_name']) ?? '',
      gradeLevelNameAr: _string(json['grade_level_name_ar']),
    );
  }
}

/// Everything that decides, for one date, which kind of register each section or class takes —
/// and whether the school is open at all.
class AttendanceDay {
  const AttendanceDay({
    required this.date,
    required this.defaultMode,
    required this.isSchoolDay,
    required this.schoolDaysEnforced,
    this.gradeModes = const {},
    this.dailySections = const [],
    this.sectionGrades = const {},
    this.classModes = const {},
  });

  /// Per-subject on an open day: how every school worked before daily attendance.
  factory AttendanceDay.legacy(DateTime date) => AttendanceDay(
    date: date,
    defaultMode: AttendanceMode.perSubject,
    isSchoolDay: true,
    schoolDaysEnforced: false,
  );

  final DateTime date;

  /// The school-wide mode that day.
  final AttendanceMode defaultMode;
  final bool isSchoolDay;
  final bool schoolDaysEnforced;

  /// Per-grade overrides, by grade level id.
  final Map<String, AttendanceMode> gradeModes;

  /// The daily-mode sections the caller may take that day.
  final List<DailySection> dailySections;

  /// Section id → grade, for subject classes. Empty when not needed or not readable.
  final Map<String, SectionGrade> sectionGrades;

  /// The server's mode per subject class that day (`class_modes`), by class id.
  final Map<String, AttendanceMode> classModes;

  /// "School is closed on this day": only once the school has saved its settings.
  bool get isClosed => schoolDaysEnforced && !isSchoolDay;

  /// Whether anything takes a daily register that day.
  bool get usesDaily =>
      defaultMode == AttendanceMode.daily ||
      gradeModes.values.contains(AttendanceMode.daily) ||
      dailySections.isNotEmpty;

  /// The mode a grade follows that day.
  AttendanceMode modeForGrade(String? gradeLevelId) =>
      (gradeLevelId == null ? null : gradeModes[gradeLevelId]) ?? defaultMode;

  /// The mode a subject class follows: the server's `class_modes` entry when there is one, else
  /// its section's grade's mode (a section listed as daily is daily), else the school-wide mode —
  /// also for a class with no section.
  AttendanceMode modeForClass(Class classInfo) {
    final fromServer = classModes[classInfo.id];
    if (fromServer != null) return fromServer;
    final sectionId = classInfo.sectionId;
    if (sectionId == null) return defaultMode;
    if (dailySections.any((s) => s.sectionId == sectionId)) {
      return AttendanceMode.daily;
    }
    return modeForGrade(sectionGrades[sectionId]?.gradeLevelId);
  }

  /// [classes] that take a subject register that day.
  List<Class> perSubjectClasses(Iterable<Class> classes) => [
    for (final classInfo in classes)
      if (modeForClass(classInfo) == AttendanceMode.perSubject) classInfo,
  ];
}

/// What the attendance office's day list shows for a date.
sealed class OfficeDayView {
  const OfficeDayView();
}

/// The school is closed that day (and closed days are enforced).
class OfficeDayClosed extends OfficeDayView {
  const OfficeDayClosed();
}

/// Every grade takes subject registers: the class list, exactly as before daily attendance.
class OfficeDayPerSubject extends OfficeDayView {
  const OfficeDayPerSubject(this.registers);

  final List<ClassRegisterSummary> registers;
}

/// Some or all grades take a daily register: one group per grade, each with its daily sections or
/// its subject classes.
class OfficeDayGrouped extends OfficeDayView {
  const OfficeDayGrouped(this.groups);

  final List<OfficeGradeGroup> groups;

  int get rowCount => groups.fold(
    0,
    (sum, group) => sum + group.sections.length + group.classes.length,
  );

  Iterable<RegisterState> get states => [
    for (final group in groups) ...[
      for (final section in group.sections) section.state,
      for (final register in group.classes) register.state,
    ],
  ];
}

/// One grade on the grouped day list. [gradeLevelId] is null for subject classes whose grade is
/// unknown (no section, or the sections couldn't be read) — shown last as "Other classes".
class OfficeGradeGroup {
  const OfficeGradeGroup({
    required this.gradeLevelId,
    required this.name,
    this.nameAr,
    this.sections = const [],
    this.classes = const [],
  });

  final String? gradeLevelId;
  final String name;
  final String? nameAr;
  final List<DailySection> sections;
  final List<ClassRegisterSummary> classes;

  String localizedName(String languageCode) =>
      _pick(languageCode, name, nameAr);
}

/// Groups [day]'s daily sections and the subject classes that still take a subject register that
/// day by grade, in the school's grade order (the sections list's order, else the daily sections').
List<OfficeGradeGroup> groupOfficeDay(
  AttendanceDay day,
  List<ClassRegisterSummary> classes,
) {
  final order = <String>[];
  final names = <String, (String, String?)>{};
  void addGrade(String id, String name, String? nameAr) {
    if (names.containsKey(id)) return;
    order.add(id);
    names[id] = (name, nameAr);
  }

  for (final grade in day.sectionGrades.values) {
    addGrade(grade.gradeLevelId, grade.gradeLevelName, grade.gradeLevelNameAr);
  }
  for (final section in day.dailySections) {
    addGrade(
      section.gradeLevelId,
      section.gradeLevelName,
      section.gradeLevelNameAr,
    );
  }

  final sectionsByGrade = <String, List<DailySection>>{};
  for (final section in day.dailySections) {
    (sectionsByGrade[section.gradeLevelId] ??= []).add(section);
  }
  final classesByGrade = <String?, List<ClassRegisterSummary>>{};
  for (final register in classes) {
    if (day.modeForClass(register.classInfo) != AttendanceMode.perSubject) {
      continue;
    }
    final sectionId = register.classInfo.sectionId;
    final gradeId = sectionId == null
        ? null
        : day.sectionGrades[sectionId]?.gradeLevelId;
    (classesByGrade[gradeId] ??= []).add(register);
  }

  return [
    for (final gradeId in order)
      if (sectionsByGrade.containsKey(gradeId) ||
          classesByGrade.containsKey(gradeId))
        OfficeGradeGroup(
          gradeLevelId: gradeId,
          name: names[gradeId]!.$1,
          nameAr: names[gradeId]!.$2,
          sections: sectionsByGrade[gradeId] ?? const [],
          classes: classesByGrade[gradeId] ?? const [],
        ),
    if (classesByGrade.containsKey(null))
      OfficeGradeGroup(
        gradeLevelId: null,
        name: '',
        classes: classesByGrade[null]!,
      ),
  ];
}

/// One enrolled student on a section's daily roster.
typedef RosterStudent = ({String id, String name});

/// Everything the section register screen renders for one section on one date.
class SectionRegisterData {
  const SectionRegisterData({
    required this.roster,
    required this.register,
    required this.records,
  });

  /// Enrolled students, by name.
  final List<RosterStudent> roster;

  /// The day's register, or null when nobody has opened it yet.
  final DailyRegister? register;
  final List<AttendanceRecord> records;

  bool get isSubmitted => register?.isSubmitted ?? false;

  Map<String, AttendanceRecord> get recordByStudent => {
    for (final record in records) record.studentId: record,
  };

  Map<String, String> get names => {
    for (final student in roster) student.id: student.name,
  };

  List<String> get rosterIds => [for (final student in roster) student.id];

  /// Roster students with no record yet — the only ones a first submit sends.
  List<String> get toMark {
    final recorded = recordByStudent;
    return [
      for (final student in roster)
        if (!recorded.containsKey(student.id)) student.id,
    ];
  }
}

/// The API codes for "this day or this register doesn't allow that" (000280).
abstract final class AttendanceDayErrorCodes {
  static const notSchoolDay = 'ATTENDANCE_NOT_SCHOOL_DAY';
  static const modeMismatch = 'ATTENDANCE_MODE_MISMATCH';
  static const studentNotInSection = 'ATTENDANCE_STUDENT_NOT_IN_SECTION';

  /// A homeroom teacher's edit after the register's own school day.
  static const editWindowClosed = 'ATTENDANCE_EDIT_WINDOW_CLOSED';
}

/// The friendly message key for one of [AttendanceDayErrorCodes], or null for any other code.
String? attendanceDayErrorKey(String? code) => switch (code) {
  AttendanceDayErrorCodes.notSchoolDay =>
    'attendanceOffice.errors.notSchoolDay',
  AttendanceDayErrorCodes.modeMismatch =>
    'attendanceOffice.errors.modeMismatch',
  AttendanceDayErrorCodes.studentNotInSection =>
    'attendanceOffice.errors.studentNotInSection',
  AttendanceDayErrorCodes.editWindowClosed =>
    'attendanceOffice.errors.editWindowClosed',
  _ => null,
};

/// `YYYY-MM-DD` (or a full timestamp) as a local date, or null.
DateTime? parseYmd(Object? value) {
  if (value is! String || value.length < 10) return null;
  final parsed = DateTime.tryParse(value.substring(0, 10));
  return parsed == null ? null : dateOnly(parsed);
}

String? _string(Object? value) =>
    value is String && value.trim().isNotEmpty ? value : null;

String _pick(String languageCode, String fallback, String? arabic) =>
    languageCode == 'ar' && arabic != null ? arabic : fallback;
