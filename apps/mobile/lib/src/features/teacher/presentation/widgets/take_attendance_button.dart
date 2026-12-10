import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/api/generated/models/class.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../../attendance_office/application/attendance_office_providers.dart';
import '../../../attendance_office/domain/attendance_office.dart';
import '../../../attendance_office/domain/daily_attendance.dart';
import '../../../attendance_office/presentation/register_screen.dart';
import '../../../attendance_office/presentation/section_register_screen.dart';
import '../../../student/presentation/widgets/status_pill.dart';
import '../../application/teacher_attendance_providers.dart';
import '../../application/teacher_providers.dart';

/// Opens one of the teacher's classes' registers — the attendance office's [RegisterScreen] —
/// on today, with a date picker in the app bar for an earlier day. Once a register is submitted
/// the teacher may correct its records within the school's correction window (the API enforces
/// both the window and that they teach the class); past it the office or the principal corrects.
/// Refreshes the home's session states on the way back.
///
/// When the school is closed today, or the class's grade takes attendance once a day, it explains
/// that instead — or, for the class's homeroom teacher, opens the section's daily register.
Future<void> openTeacherRegister(
  BuildContext context,
  WidgetRef ref, {
  required String classId,
  required String classCode,
}) async {
  TeacherAttendanceToday? plan;
  try {
    plan = await ref.read(teacherAttendanceTodayProvider.future);
  } catch (_) {
    // Unknown day: keep the per-subject flow; the register screen explains any refusal.
  }
  if (!context.mounted) return;
  if (plan != null && plan.day.isClosed) {
    await showAttendanceNote(context, 'attendanceOffice.closed');
    return;
  }
  if (plan != null && plan.dailyClassIds.contains(classId)) {
    final classInfo = (ref.read(teacherClassesProvider).value ?? const [])
        .where((c) => c.id == classId)
        .firstOrNull;
    final section = classInfo == null
        ? null
        : plan.homeroomSectionOf(classInfo);
    if (section != null) {
      await openHomeroomRegister(context, ref, section);
    } else {
      await showAttendanceNote(
        context,
        'teacher.home.attendance.dailyByOffice',
      );
    }
    return;
  }

  await Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) => RegisterScreen(
        classId: classId,
        classCode: classCode,
        date: dateOnly(DateTime.now()),
        canCorrect: true,
        allowDateChange: true,
        windowExpiredMessageKey: 'teacher.attendance.correction.windowExpired',
      ),
    ),
  );
  ref
    ..invalidate(teacherTodaySessionsProvider)
    ..invalidate(dailySessionsProvider(dateOnly(DateTime.now())));
}

/// Opens a homeroom teacher's section register for today (with a date picker for earlier days).
Future<void> openHomeroomRegister(
  BuildContext context,
  WidgetRef ref,
  DailySection section,
) async {
  final today = ref.read(schoolTodayProvider);
  await Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) => SectionRegisterScreen(
        sectionId: section.sectionId,
        title: section.label(context.locale.languageCode),
        date: today,
        role: SectionRegisterRole.homeroom,
        allowDateChange: true,
      ),
    ),
  );
  ref.invalidate(attendanceDayProvider(today));
}

/// A short explanation in place of a register: the school is closed, or attendance is taken once
/// a day by the attendance office.
Future<void> showAttendanceNote(BuildContext context, String messageKey) {
  return showDialog<void>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      icon: const Icon(Icons.info_outline),
      title: Text('teacher.home.attendance.take'.tr()),
      content: Text(messageKey.tr()),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(),
          child: Text('teacher.home.attendance.ok'.tr()),
        ),
      ],
    ),
  );
}

/// One choice in the "which register?" sheet: a homeroom section's daily register or a subject
/// class's register.
sealed class _RegisterChoice {
  const _RegisterChoice();
}

class _SectionChoice extends _RegisterChoice {
  const _SectionChoice(this.section);

  final DailySection section;
}

class _ClassChoice extends _RegisterChoice {
  const _ClassChoice(this.classInfo);

  final Class classInfo;
}

/// The teacher home's primary action. With one register to take it goes straight to it; with
/// several it asks which, listing a homeroom section's daily register first, then today's
/// timetabled classes, then the rest.
///
/// When the school takes attendance once a day for the teacher's grades and they are no section's
/// homeroom teacher, it explains that the attendance office takes it; on a closed day, that the
/// school is closed.
class TakeAttendanceButton extends ConsumerStatefulWidget {
  const TakeAttendanceButton({super.key});

  @override
  ConsumerState<TakeAttendanceButton> createState() =>
      _TakeAttendanceButtonState();
}

class _TakeAttendanceButtonState extends ConsumerState<TakeAttendanceButton> {
  bool _loading = false;

  Future<void> _start() async {
    setState(() => _loading = true);
    TeacherAttendanceToday plan;
    try {
      plan = await ref.read(teacherAttendanceTodayProvider.future);
    } catch (_) {
      _snack('teacher.home.attendance.error'.tr());
      return;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
    if (!mounted) return;

    if (plan.day.isClosed) {
      await showAttendanceNote(context, 'attendanceOffice.closed');
      return;
    }

    final choices = <_RegisterChoice>[
      for (final section in plan.homeroomSections) _SectionChoice(section),
      for (final classInfo in _todayFirst(plan.subjectClasses))
        _ClassChoice(classInfo),
    ];
    if (choices.isEmpty) {
      if (plan.dailyClassIds.isNotEmpty || plan.day.usesDaily) {
        await showAttendanceNote(
          context,
          'teacher.home.attendance.dailyByOffice',
        );
      } else {
        _snack('teacher.home.attendance.noClasses'.tr());
      }
      return;
    }

    final picked = choices.length == 1
        ? choices.single
        : await showModalBottomSheet<_RegisterChoice>(
            context: context,
            isScrollControlled: true,
            builder: (_) => _RegisterPicker(
              choices: choices,
              showDailyNote: plan.dailyClassIds.isNotEmpty,
            ),
          );
    if (picked == null || !mounted) return;
    switch (picked) {
      case _SectionChoice(:final section):
        await openHomeroomRegister(context, ref, section);
      case _ClassChoice(:final classInfo):
        await openTeacherRegister(
          context,
          ref,
          classId: classInfo.id,
          classCode: classInfo.code,
        );
    }
  }

  /// Classes on today's timetable in period order, then the rest by code.
  List<Class> _todayFirst(List<Class> classes) {
    final today = ref.read(teacherTodaySessionsProvider).value ?? const [];
    final firstPeriod = <String, int>{};
    for (final session in today) {
      firstPeriod.putIfAbsent(session.classId, () => session.period);
    }
    return [...classes]..sort((a, b) {
      final pa = firstPeriod[a.id];
      final pb = firstPeriod[b.id];
      if (pa != null && pb != null) return pa.compareTo(pb);
      if (pa != null) return -1;
      if (pb != null) return 1;
      return a.code.compareTo(b.code);
    });
  }

  void _snack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    return FilledButton.icon(
      onPressed: _loading ? null : _start,
      style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
      icon: _loading
          ? const SizedBox.square(
              dimension: 20,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.fact_check_outlined),
      label: Text('teacher.home.attendance.take'.tr()),
    );
  }
}

/// Bottom sheet listing the registers the teacher can take today with where each stands; pops the
/// chosen [_RegisterChoice].
class _RegisterPicker extends ConsumerWidget {
  const _RegisterPicker({required this.choices, required this.showDailyNote});

  final List<_RegisterChoice> choices;

  /// Some of the teacher's classes take attendance once a day, so they aren't listed.
  final bool showDailyNote;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final textTheme = Theme.of(context).textTheme;
    final language = context.locale.languageCode;
    final sessions = ref
        .watch(dailySessionsProvider(dateOnly(DateTime.now())))
        .value;

    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.7,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpacing.space16,
                0,
                AppSpacing.space16,
                AppSpacing.space8,
              ),
              child: Text(
                'teacher.home.attendance.pickClass'.tr(),
                style: textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            Flexible(
              child: ListView(
                shrinkWrap: true,
                padding: const EdgeInsets.only(bottom: AppSpacing.space8),
                children: [
                  for (final choice in choices)
                    switch (choice) {
                      _SectionChoice(:final section) => ListTile(
                        leading: const Icon(Icons.how_to_reg_outlined),
                        title: Text(section.label(language)),
                        subtitle: Text(
                          'teacher.home.attendance.homeroomRegister'.tr(),
                        ),
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            _StatePill(section.state),
                            const SizedBox(width: AppSpacing.space4),
                            const Icon(Icons.chevron_right, size: 18),
                          ],
                        ),
                        onTap: () => Navigator.of(context).pop(choice),
                      ),
                      _ClassChoice(:final classInfo) => ListTile(
                        leading: const Icon(Icons.groups_outlined),
                        title: Text(classInfo.code),
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (sessions != null)
                              _StatePill(
                                RegisterState.of(sessions[classInfo.id]),
                              ),
                            const SizedBox(width: AppSpacing.space4),
                            const Icon(Icons.chevron_right, size: 18),
                          ],
                        ),
                        onTap: () => Navigator.of(context).pop(choice),
                      ),
                    },
                  if (showDailyNote)
                    Padding(
                      padding: const EdgeInsets.all(AppSpacing.space16),
                      child: Text(
                        'teacher.home.attendance.someDaily'.tr(),
                        style: textTheme.bodySmall,
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _StatePill extends StatelessWidget {
  const _StatePill(this.state);

  final RegisterState state;

  @override
  Widget build(BuildContext context) {
    return StatusPill(
      label: 'attendanceOffice.state.${state.name}'.tr(),
      tone: switch (state) {
        RegisterState.notStarted => StatusPillTone.neutral,
        RegisterState.inProgress => StatusPillTone.warning,
        RegisterState.submitted => StatusPillTone.success,
      },
    );
  }
}
