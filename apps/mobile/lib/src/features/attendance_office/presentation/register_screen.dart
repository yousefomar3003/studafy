import 'package:dio/dio.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../../core/api/generated/models/attendance_record.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../../teacher/domain/attendance_taking.dart';
import '../../teacher/presentation/widgets/attendance_correction_sheet.dart';
import '../../teacher/presentation/widgets/attendance_submit_bar.dart';
import '../application/attendance_office_providers.dart';
import '../data/attendance_office_client.dart';
import '../domain/attendance_office.dart';
import '../domain/daily_attendance.dart';
import 'widgets/register_rows.dart';

/// One class's daily register on one date, for the attendance office.
///
/// Before submission every student not yet recorded gets a status — present by default, so a
/// full class is one tap on "Submit register" — and submit opens the day's session if needed,
/// records the marks in batches and submits it. Students someone already recorded (a teacher who
/// started the register on mobile) show as recorded and are not re-sent. Once submitted the
/// register is read-only and each record has "Correct", which opens the shared correction sheet.
///
/// Submitting needs a connection: it is online-only (no outbox), and a failure keeps every mark
/// on screen so a retry finishes the job — each step is idempotent server-side. The mobile twin
/// of `apps/web/src/features/attendance-office/RegisterPage.tsx`.
///
/// Teachers take their own classes' registers through the same screen with [canCorrect] off:
/// corrections stay with the attendance office and the principal, so a submitted register is
/// read-only for them.
class RegisterScreen extends ConsumerStatefulWidget {
  const RegisterScreen({
    required this.classId,
    required this.classCode,
    required this.date,
    this.canCorrect = true,
    this.allowDateChange = false,
    this.windowExpiredMessageKey = 'attendanceOffice.register.windowExpired',
    super.key,
  });

  final String classId;
  final String classCode;
  final DateTime date;

  /// Whether a submitted register offers "Correct" on each record (the caller can correct).
  final bool canCorrect;

  /// Whether the app bar offers a date picker that reopens this class's register on another day
  /// (today or earlier). The teacher's entry point turns it on; the office has its own date bar.
  final bool allowDateChange;

  /// Shown when a correction is refused because the school's correction window has closed.
  final String windowExpiredMessageKey;

  @override
  ConsumerState<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends ConsumerState<RegisterScreen> {
  final Map<String, OfficeMark> _marks = {};
  bool _submitting = false;
  bool _showValidation = false;

  OfficeRegisterScope get _scope =>
      (classId: widget.classId, date: dateOnly(widget.date));

  OfficeMark _markOf(String studentId) =>
      _marks[studentId] ?? OfficeMark.present;

  void _refresh(OfficeRegister? register) {
    ref
      ..invalidate(officeRosterProvider(widget.classId))
      ..invalidate(dailySessionsProvider(_scope.date));
    final sessionId = register?.session?.id;
    if (sessionId != null) {
      ref.invalidate(officeSessionRecordsProvider(sessionId));
    }
  }

  @override
  Widget build(BuildContext context) {
    final registerAsync = ref.watch(officeRegisterProvider(_scope));
    final names =
        ref.watch(officeStudentNamesProvider(widget.classId)).value ??
        const <String, String>{};
    final dateLabel = DateFormat.yMMMEd(
      context.locale.toString(),
    ).format(widget.date);

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(widget.classCode),
            Text(dateLabel, style: Theme.of(context).textTheme.bodySmall),
          ],
        ),
        actions: [
          if (widget.allowDateChange)
            IconButton(
              key: const Key('registerChangeDate'),
              tooltip: 'attendanceOffice.registers.changeDate'.tr(),
              icon: const Icon(Icons.calendar_today_outlined),
              onPressed: _pickDate,
            ),
        ],
      ),
      body: registerAsync.when(
        skipLoadingOnRefresh: true,
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, _) => RegisterMessage(
          icon: Icons.error_outline,
          message: 'attendanceOffice.register.error'.tr(),
          onRetry: () {
            ref.invalidate(officeStudentNamesProvider(widget.classId));
            _refresh(registerAsync.value);
          },
        ),
        data: (register) {
          if (register.rosterStudentIds.isEmpty && register.records.isEmpty) {
            return RegisterMessage(
              icon: Icons.group_off_outlined,
              message: 'attendanceOffice.register.empty'.tr(),
            );
          }
          return register.isSubmitted
              ? _buildSubmitted(register, names)
              : _buildTaking(register, names);
        },
      ),
    );
  }

  // --- Taking --------------------------------------------------------------

  Widget _buildTaking(OfficeRegister register, Map<String, String> names) {
    final toMark = register.toMark;
    final recorded = register.recordByStudent;
    final tally = AttendanceTally.of([
      for (final id in toMark) _markOf(id).toAttendanceMark(id),
    ]);

    return Column(
      children: [
        RegisterBanner(text: 'attendanceOffice.register.description'.tr()),
        if (toMark.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.space16,
              AppSpacing.space8,
              AppSpacing.space16,
              0,
            ),
            child: Align(
              alignment: AlignmentDirectional.centerEnd,
              child: OutlinedButton.icon(
                icon: const Icon(Icons.done_all, size: 18),
                label: Text('attendanceOffice.register.markAllPresent'.tr()),
                onPressed: _submitting
                    ? null
                    : () => setState(() {
                        for (final id in toMark) {
                          _marks[id] = OfficeMark.present;
                        }
                      }),
              ),
            ),
          ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: () async => _refresh(register),
            child: ListView.builder(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.space16,
              ),
              itemCount: register.rosterStudentIds.length,
              itemBuilder: (context, index) {
                final studentId = register.rosterStudentIds[index];
                final name = _nameOf(studentId, names);
                final record = recorded[studentId];
                if (record != null) {
                  return RegisterRecordedRow(
                    name: name,
                    record: record,
                    trailingNote: 'attendanceOffice.register.alreadyRecorded'
                        .tr(),
                  );
                }
                return RegisterMarkRow(
                  key: ValueKey('mark-$studentId'),
                  studentId: studentId,
                  name: name,
                  mark: _markOf(studentId),
                  enabled: !_submitting,
                  showValidation: _showValidation,
                  onChanged: (mark) => setState(() => _marks[studentId] = mark),
                );
              },
            ),
          ),
        ),
        AttendanceSubmitBar(
          tally: tally,
          isSubmitting: _submitting,
          hasPendingSync: false,
          submitLabel: 'attendanceOffice.register.submit'.tr(
            namedArgs: {'count': '${toMark.length}'},
          ),
          onSubmit: () => _submit(register),
          onRetrySync: () {},
        ),
      ],
    );
  }

  Future<void> _submit(OfficeRegister register) async {
    if (_submitting) return;
    final toMark = register.toMark;

    if (toMark.any((id) => !_markOf(id).isValid)) {
      setState(() => _showValidation = true);
      _snack('attendanceOffice.register.lateNeedsMinutes'.tr());
      return;
    }

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('attendanceOffice.register.confirmTitle'.tr()),
        content: Text(
          'attendanceOffice.register.confirmBody'.tr(
            namedArgs: {
              'count': '${toMark.length}',
              'class': widget.classCode,
              'date': DateFormat.yMMMd(
                context.locale.toString(),
              ).format(widget.date),
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text('attendanceOffice.register.cancel'.tr()),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text('attendanceOffice.register.confirm'.tr()),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    setState(() => _submitting = true);
    try {
      final sessionId = await submitOfficeRegister(
        ref.read(attendanceOfficeClientProvider),
        classId: widget.classId,
        date: _scope.date,
        existingSession: register.session,
        records: [
          for (final id in toMark) OfficeBatchItem.fromMark(id, _markOf(id)),
        ],
      );
      if (!mounted) return;
      setState(() {
        _marks.clear();
        _showValidation = false;
      });
      ref
        ..invalidate(dailySessionsProvider(_scope.date))
        ..invalidate(officeSessionRecordsProvider(sessionId));
      _snack('attendanceOffice.register.submitted'.tr());
    } on RegisterCancelledException {
      if (!mounted) return;
      _snack('attendanceOffice.register.cancelled'.tr());
      _refresh(register);
    } on DioException catch (error) {
      if (!mounted) return;
      _snack(registerSubmitErrorText(error));
      // The day's mode or calendar changed under us: re-read it so the lists move this class.
      if (attendanceDayErrorKey(error.apiError?.code) != null) {
        ref.invalidate(attendanceDayProvider(_scope.date));
      }
    } catch (_) {
      if (mounted) _snack('attendanceOffice.register.submitFailedGeneric'.tr());
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  // --- Submitted -----------------------------------------------------------

  Widget _buildSubmitted(OfficeRegister register, Map<String, String> names) {
    final recorded = register.recordByStudent;
    final rosterIds = register.rosterStudentIds.toSet();
    // Records for students no longer on the roster stay correctable too.
    final ids = [
      ...register.rosterStudentIds,
      for (final record in register.records)
        if (!rosterIds.contains(record.studentId)) record.studentId,
    ];

    return Column(
      children: [
        RegisterBanner(
          text: widget.canCorrect
              ? 'attendanceOffice.register.submittedDescription'.tr()
              : 'attendanceOffice.register.submittedReadOnly'.tr(),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: () async => _refresh(register),
            child: ListView.builder(
              physics: const AlwaysScrollableScrollPhysics(),
              padding:
                  const EdgeInsets.symmetric(
                    horizontal: AppSpacing.space16,
                  ).copyWith(
                    bottom:
                        AppSpacing.space16 +
                        MediaQuery.paddingOf(context).bottom,
                  ),
              itemCount: ids.length,
              itemBuilder: (context, index) {
                final studentId = ids[index];
                final name = _nameOf(studentId, names);
                final record = recorded[studentId];
                if (record == null) {
                  return RegisterRecordedRow(
                    name: name,
                    record: null,
                    trailingNote: 'attendanceOffice.register.notRecorded'.tr(),
                  );
                }
                return RegisterRecordedRow(
                  name: name,
                  record: record,
                  onCorrect: widget.canCorrect
                      ? () => _openCorrection(record, name)
                      : null,
                );
              },
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _openCorrection(AttendanceRecord record, String name) async {
    final saved = await AttendanceCorrectionSheet.show(
      context,
      record: record,
      studentLabel: name,
      windowExpiredMessageKey: widget.windowExpiredMessageKey,
    );
    if (saved == true && mounted) {
      ref.invalidate(officeSessionRecordsProvider(record.attendanceSessionId));
      _snack('attendanceOffice.register.corrected'.tr());
    }
  }

  /// Reopens the same class's register on the picked day (never a future one).
  Future<void> _pickDate() async {
    final today = dateOnly(DateTime.now());
    final picked = await showDatePicker(
      context: context,
      initialDate: dateOnly(widget.date),
      firstDate: DateTime(today.year - 1, today.month, today.day),
      lastDate: today,
      helpText: 'attendanceOffice.registers.date'.tr(),
    );
    if (picked == null ||
        !mounted ||
        dateOnly(picked) == dateOnly(widget.date)) {
      return;
    }
    await Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => RegisterScreen(
          classId: widget.classId,
          classCode: widget.classCode,
          date: dateOnly(picked),
          canCorrect: widget.canCorrect,
          allowDateChange: widget.allowDateChange,
          windowExpiredMessageKey: widget.windowExpiredMessageKey,
        ),
      ),
    );
  }

  // --- Helpers -------------------------------------------------------------

  String _nameOf(String studentId, Map<String, String> names) =>
      names[studentId] ??
      'teacher.class.unknownStudent'.tr(
        namedArgs: {
          'id': studentId.length <= 6
              ? studentId
              : studentId.substring(studentId.length - 6),
        },
      );

  void _snack(String message) {
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(content: Text(message)));
  }
}
