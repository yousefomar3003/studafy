import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/generated/models/class.dart';
import '../../attendance_office/application/attendance_office_providers.dart';
import '../../attendance_office/domain/daily_attendance.dart';
import 'teacher_providers.dart';

/// What "Take attendance" offers a teacher today.
class TeacherAttendanceToday {
  const TeacherAttendanceToday({
    required this.day,
    required this.homeroomSections,
    required this.subjectClasses,
    required this.dailyClassIds,
  });

  final AttendanceDay day;

  /// The teacher's own sections whose daily register they take today (as homeroom teacher).
  final List<DailySection> homeroomSections;

  /// The teacher's classes that take a subject register today.
  final List<Class> subjectClasses;

  /// The teacher's classes whose grade takes attendance once a day today: the attendance office
  /// (or the homeroom teacher) takes those, never a subject register.
  final Set<String> dailyClassIds;

  /// The homeroom section a daily-mode class belongs to, if this teacher takes its register.
  DailySection? homeroomSectionOf(Class classInfo) {
    for (final section in homeroomSections) {
      if (section.sectionId == classInfo.sectionId) return section;
    }
    return null;
  }
}

/// Today's attendance plan for the signed-in teacher. If the school's day can't be read the
/// teacher keeps the per-subject flow — the server still refuses a register the day doesn't allow,
/// and the register screen explains why.
final teacherAttendanceTodayProvider = FutureProvider<TeacherAttendanceToday>((
  ref,
) async {
  final today = ref.watch(schoolTodayProvider);
  AttendanceDay day;
  try {
    day = await ref.watch(attendanceDayProvider(today).future);
  } catch (_) {
    day = AttendanceDay.legacy(today);
  }
  List<Class> classes;
  try {
    classes = await ref.watch(teacherClassesProvider.future);
  } catch (_) {
    // A homeroom teacher with no subject classes (or no term set up) can still take their
    // section's register.
    if (day.dailySections.isEmpty) rethrow;
    classes = const [];
  }
  final subjectClasses = day.perSubjectClasses(classes);
  final subjectIds = {for (final c in subjectClasses) c.id};
  return TeacherAttendanceToday(
    day: day,
    homeroomSections: day.dailySections,
    subjectClasses: subjectClasses,
    dailyClassIds: {
      for (final c in classes)
        if (!subjectIds.contains(c.id)) c.id,
    },
  );
});
