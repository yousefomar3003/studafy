import 'package:dio/dio.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../../core/api/api_exception.dart';
import '../../../../core/api/generated/models/attendance_record.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../../student/presentation/widgets/attendance_status_pill.dart';
import '../../../teacher/domain/attendance_taking.dart';
import '../../../teacher/presentation/widgets/attendance_status_chip.dart';
import '../../domain/attendance_office.dart';
import '../../domain/daily_attendance.dart';

// The rows, banner and message the attendance office's register screens share: the class
// register (RegisterScreen) and a section's daily register (SectionRegisterScreen).

/// What to tell the user when saving a register failed: offline, one of the day's rules (closed
/// day, the grade's mode, a student who left the section, the edit window) in plain words, else
/// the code.
String registerSubmitErrorText(DioException error) {
  final apiError = error.apiError;
  if (apiError == null) return 'attendanceOffice.register.offline'.tr();
  final friendly = attendanceDayErrorKey(apiError.code);
  if (friendly != null) return friendly.tr();
  return apiError.code == null
      ? 'attendanceOffice.register.submitFailedGeneric'.tr()
      : 'attendanceOffice.register.submitFailed'.tr(
          namedArgs: {'code': apiError.code!},
        );
}

/// The statuses the office marks, in the order offered. `remote` is display-only here: it can
/// appear on a record taken elsewhere, but is never set from the office register.
const registerMarkable = AttendanceMarkStatus.values;

/// One not-yet-recorded student: name, a four-way status selector and, for late, minutes.
class RegisterMarkRow extends StatelessWidget {
  const RegisterMarkRow({
    required this.studentId,
    required this.name,
    required this.mark,
    required this.enabled,
    required this.showValidation,
    required this.onChanged,
    super.key,
  });

  final String studentId;
  final String name;
  final OfficeMark mark;
  final bool enabled;
  final bool showValidation;
  final ValueChanged<OfficeMark> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final isLate = mark.status == AttendanceMarkStatus.late;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.space8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  name,
                  style: theme.textTheme.bodyLarge,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (isLate)
                SizedBox(
                  width: 104,
                  child: TextFormField(
                    key: ValueKey('minutes-$studentId'),
                    initialValue: mark.minutesLateText,
                    enabled: enabled,
                    keyboardType: TextInputType.number,
                    inputFormatters: [
                      FilteringTextInputFormatter.digitsOnly,
                      LengthLimitingTextInputFormatter(3),
                    ],
                    decoration: InputDecoration(
                      labelText: 'attendanceOffice.register.minutesLate'.tr(),
                      isDense: true,
                      border: const OutlineInputBorder(),
                      errorText: showValidation && !mark.isValid
                          ? 'attendanceOffice.register.minutesLateInvalid'.tr()
                          : null,
                    ),
                    onChanged: (value) =>
                        onChanged(mark.copyWith(minutesLateText: value)),
                  ),
                ),
            ],
          ),
          const SizedBox(height: AppSpacing.space4),
          Wrap(
            spacing: AppSpacing.space8,
            runSpacing: AppSpacing.space4,
            children: [
              for (final status in registerMarkable)
                RegisterStatusOption(
                  studentName: name,
                  status: status,
                  selected: mark.status == status,
                  onSelected: enabled
                      ? () => onChanged(mark.copyWith(status: status))
                      : null,
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// One status choice. Announced as "Attendance for {student}: {status}" so a screen-reader user
/// hears whose row they are on, not just a bare "Absent".
class RegisterStatusOption extends StatelessWidget {
  const RegisterStatusOption({
    required this.studentName,
    required this.status,
    required this.selected,
    required this.onSelected,
    super.key,
  });

  final String studentName;
  final AttendanceMarkStatus status;
  final bool selected;
  final VoidCallback? onSelected;

  @override
  Widget build(BuildContext context) {
    final label = AttendanceStatusChip.labelKeyFor(status).tr();
    return Semantics(
      container: true,
      label: 'attendanceOffice.register.statusFor'.tr(
        namedArgs: {'student': studentName, 'status': label},
      ),
      button: true,
      selected: selected,
      inMutuallyExclusiveGroup: true,
      enabled: onSelected != null,
      onTap: onSelected,
      excludeSemantics: true,
      child: ChoiceChip(
        label: Text(label),
        selected: selected,
        onSelected: onSelected == null ? null : (_) => onSelected!(),
      ),
    );
  }
}

/// A student with a record (or, on a submitted register, without one): status pill, minutes
/// late, and either a note or the Correct action.
class RegisterRecordedRow extends StatelessWidget {
  const RegisterRecordedRow({
    required this.name,
    required this.record,
    this.trailingNote,
    this.onCorrect,
    this.actionLabelKey = 'attendanceOffice.register.correct',
    this.actionSemanticsKey = 'attendanceOffice.register.correctLabel',
    super.key,
  });

  final String name;
  final AttendanceRecord? record;
  final String? trailingNote;
  final VoidCallback? onCorrect;

  /// The action's label and its screen-reader label (which takes `{student}`): "Correct" by
  /// default, "Request a correction" for a homeroom teacher.
  final String actionLabelKey;
  final String actionSemanticsKey;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final record = this.record;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.space8),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name, style: theme.textTheme.bodyLarge, maxLines: 1),
                if (record?.minutesLate != null)
                  Text(
                    'attendance.lateBy'.tr(
                      namedArgs: {'minutes': '${record!.minutesLate}'},
                    ),
                    style: muted,
                  ),
                if (trailingNote != null) Text(trailingNote!, style: muted),
              ],
            ),
          ),
          if (record != null) ...[
            const SizedBox(width: AppSpacing.space8),
            AttendanceStatusPill(status: record.status),
          ],
          if (onCorrect != null) ...[
            const SizedBox(width: AppSpacing.space4),
            Semantics(
              container: true,
              label: actionSemanticsKey.tr(namedArgs: {'student': name}),
              button: true,
              excludeSemantics: true,
              onTap: onCorrect,
              child: TextButton(
                onPressed: onCorrect,
                child: Text(actionLabelKey.tr()),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class RegisterBanner extends StatelessWidget {
  const RegisterBanner({required this.text, super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Container(
      width: double.infinity,
      color: theme.colorScheme.surfaceContainerHighest,
      padding: const EdgeInsets.all(AppSpacing.space12),
      child: Text(text, style: theme.textTheme.bodySmall),
    );
  }
}

class RegisterMessage extends StatelessWidget {
  const RegisterMessage({
    required this.icon,
    required this.message,
    this.onRetry,
    super.key,
  });

  final IconData icon;
  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 32, color: colorScheme.onSurfaceVariant),
            const SizedBox(height: AppSpacing.space12),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: AppSpacing.space12),
              OutlinedButton(
                onPressed: onRetry,
                child: Text('attendanceOffice.register.retry'.tr()),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
