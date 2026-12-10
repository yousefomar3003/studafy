import 'package:dio/dio.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../../core/api/generated/models/attendance_record.dart';
import '../../../core/api/generated/models/attendance_session_status.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../../teacher/domain/attendance_taking.dart';
import '../../teacher/presentation/widgets/attendance_correction_sheet.dart';
import '../../teacher/presentation/widgets/attendance_submit_bar.dart';
import '../application/attendance_office_providers.dart';
import '../data/attendance_office_client.dart';
import '../domain/attendance_office.dart';
import '../domain/daily_attendance.dart';
import 'widgets/register_rows.dart';

/// Who is taking a section's daily register.
enum SectionRegisterRole {
  /// The attendance office: takes any section's register and corrects submitted records.
  office,

  /// The section's homeroom teacher: takes their own section's register, may change it again on
  /// the same school day (even after submitting), and on later days requests a correction.
  homeroom,
}

/// One section's daily register on one date — the register a school that takes attendance once a
/// day keeps instead of subject registers.
///
/// Taking works like the class RegisterScreen: everyone starts present, submit opens the day's
/// register if needed, records the marks in batches and submits it. Once submitted the attendance
/// office gets "Correct" on each record; the homeroom teacher gets "Edit register" for the rest of
/// that school day (re-posting the changed students), and "Request a correction" afterwards.
///
/// On a closed day (once the school has saved its school days) nothing can be started.
class SectionRegisterScreen extends ConsumerStatefulWidget {
  const SectionRegisterScreen({
    required this.sectionId,
    required this.title,
    required this.date,
    this.role = SectionRegisterRole.office,
    this.allowDateChange = false,
    super.key,
  });

  final String sectionId;

  /// "Grade 1 · A", already localized.
  final String title;
  final DateTime date;
  final SectionRegisterRole role;

  /// Whether the app bar offers a date picker (the homeroom teacher's entry point).
  final bool allowDateChange;

  @override
  ConsumerState<SectionRegisterScreen> createState() =>
      _SectionRegisterScreenState();
}

class _SectionRegisterScreenState extends ConsumerState<SectionRegisterScreen> {
  /// Marks the user set. While editing a submitted register, only these students are re-sent.
  final Map<String, OfficeMark> _marks = {};
  bool _submitting = false;
  bool _showValidation = false;
  bool _editing = false;

  /// The server refused a same-day edit (the day is over): offer a correction request instead.
  bool _editWindowClosed = false;

  SectionRegisterScope get _scope =>
      (sectionId: widget.sectionId, date: dateOnly(widget.date));

  bool get _isHomeroom => widget.role == SectionRegisterRole.homeroom;

  /// A homeroom teacher may change a submitted (not locked) register on its own school day.
  bool _canEditToday(SectionRegisterData data) {
    final register = data.register;
    return _isHomeroom &&
        !_editWindowClosed &&
        register != null &&
        register.status == AttendanceSessionStatus.submitted &&
        _scope.date == ref.read(schoolTodayProvider);
  }

  OfficeMark _markOf(String studentId, AttendanceRecord? record) =>
      _marks[studentId] ??
      (record == null ? OfficeMark.present : _seed(record));

  static OfficeMark _seed(AttendanceRecord record) => OfficeMark(
    status: AttendanceMarkStatus.fromRecord(record.status),
    minutesLateText: record.minutesLate?.toString() ?? '',
  );

  void _refresh(SectionRegisterData? data) {
    ref
      ..invalidate(sectionRosterProvider(widget.sectionId))
      ..invalidate(dailyRegisterProvider(_scope));
    final registerId = data?.register?.id;
    if (registerId != null) {
      ref.invalidate(dailyRegisterRecordsProvider(registerId));
    }
  }

  @override
  Widget build(BuildContext context) {
    final registerAsync = ref.watch(sectionRegisterProvider(_scope));
    final day = ref.watch(attendanceDayProvider(_scope.date)).value;
    // Keeps the school's "today" current for the same-day edit rule.
    ref.watch(schoolTodayProvider);
    final dateLabel = DateFormat.yMMMEd(
      context.locale.toString(),
    ).format(widget.date);

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(widget.title),
            Text(dateLabel, style: Theme.of(context).textTheme.bodySmall),
          ],
        ),
        actions: [
          if (widget.allowDateChange)
            IconButton(
              key: const Key('sectionRegisterChangeDate'),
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
          onRetry: () => _refresh(registerAsync.value),
        ),
        data: (data) {
          if (!data.isSubmitted && (day?.isClosed ?? false)) {
            return RegisterMessage(
              icon: Icons.event_busy_outlined,
              message: 'attendanceOffice.closed'.tr(),
            );
          }
          if (data.roster.isEmpty && data.records.isEmpty) {
            return RegisterMessage(
              icon: Icons.group_off_outlined,
              message: 'attendanceOffice.section.empty'.tr(),
            );
          }
          return data.isSubmitted && !_editing
              ? _buildSubmitted(data)
              : _buildTaking(data);
        },
      ),
    );
  }

  // --- Taking (and a homeroom teacher's same-day edit) --------------------

  /// The students a save sends: on a first submit everyone not yet recorded; while editing, only
  /// those whose mark the teacher changed from what is recorded.
  List<String> _toSend(SectionRegisterData data) {
    if (!_editing) return data.toMark;
    final recorded = data.recordByStudent;
    return [
      for (final id in data.rosterIds)
        if (_marks.containsKey(id) && _differs(_marks[id]!, recorded[id])) id,
    ];
  }

  static bool _differs(OfficeMark mark, AttendanceRecord? record) {
    if (record == null) return true;
    if (mark.status.wireStatus.json != record.status.json) return true;
    return mark.status == AttendanceMarkStatus.late &&
        mark.minutesLate != record.minutesLate;
  }

  Widget _buildTaking(SectionRegisterData data) {
    final recorded = data.recordByStudent;
    final names = data.names;
    final toSend = _toSend(data);
    final markable = _editing ? data.rosterIds : data.toMark;
    final tally = AttendanceTally.of([
      for (final id in markable) _markOf(id, recorded[id]).toAttendanceMark(id),
    ]);

    return Column(
      children: [
        RegisterBanner(
          text: _editing
              ? 'attendanceOffice.section.editingDescription'.tr()
              : 'attendanceOffice.register.description'.tr(),
        ),
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(
            AppSpacing.space16,
            AppSpacing.space8,
            AppSpacing.space16,
            0,
          ),
          child: Wrap(
            alignment: WrapAlignment.end,
            spacing: AppSpacing.space8,
            children: [
              if (_editing)
                TextButton(
                  onPressed: _submitting
                      ? null
                      : () => setState(() {
                          _editing = false;
                          _marks.clear();
                          _showValidation = false;
                        }),
                  child: Text('attendanceOffice.section.cancelEdit'.tr()),
                ),
              if (!_editing && markable.isNotEmpty)
                OutlinedButton.icon(
                  icon: const Icon(Icons.done_all, size: 18),
                  label: Text('attendanceOffice.register.markAllPresent'.tr()),
                  onPressed: _submitting
                      ? null
                      : () => setState(() {
                          for (final id in markable) {
                            _marks[id] = OfficeMark.present;
                          }
                        }),
                ),
            ],
          ),
        ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: () async => _refresh(data),
            child: ListView.builder(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.space16,
              ),
              itemCount: data.roster.length,
              itemBuilder: (context, index) {
                final student = data.roster[index];
                final name = _nameOf(student.id, names);
                final record = recorded[student.id];
                if (record != null && !_editing) {
                  return RegisterRecordedRow(
                    name: name,
                    record: record,
                    trailingNote: 'attendanceOffice.register.alreadyRecorded'
                        .tr(),
                  );
                }
                return RegisterMarkRow(
                  key: ValueKey('mark-${student.id}'),
                  studentId: student.id,
                  name: name,
                  mark: _markOf(student.id, record),
                  enabled: !_submitting,
                  showValidation: _showValidation,
                  onChanged: (mark) =>
                      setState(() => _marks[student.id] = mark),
                );
              },
            ),
          ),
        ),
        AttendanceSubmitBar(
          tally: tally,
          isSubmitting: _submitting,
          hasPendingSync: false,
          submitLabel: _editing
              ? 'attendanceOffice.section.saveChanges'.tr(
                  namedArgs: {'count': '${toSend.length}'},
                )
              : 'attendanceOffice.register.submit'.tr(
                  namedArgs: {'count': '${toSend.length}'},
                ),
          onSubmit: () => _submit(data),
          onRetrySync: () {},
        ),
      ],
    );
  }

  Future<void> _submit(SectionRegisterData data) async {
    if (_submitting) return;
    final recorded = data.recordByStudent;
    final toSend = _toSend(data);
    if (_editing && toSend.isEmpty) {
      _snack('attendanceOffice.section.noChanges'.tr());
      return;
    }

    if (toSend.any((id) => !_markOf(id, recorded[id]).isValid)) {
      setState(() => _showValidation = true);
      _snack('attendanceOffice.register.lateNeedsMinutes'.tr());
      return;
    }

    final date = DateFormat.yMMMd(
      context.locale.toString(),
    ).format(widget.date);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(
          _editing
              ? 'attendanceOffice.section.editConfirmTitle'.tr()
              : 'attendanceOffice.register.confirmTitle'.tr(),
        ),
        content: Text(
          (_editing
                  ? 'attendanceOffice.section.editConfirmBody'
                  : 'attendanceOffice.register.confirmBody')
              .tr(
                namedArgs: {
                  'count': '${toSend.length}',
                  'class': widget.title,
                  'date': date,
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
            child: Text(
              _editing
                  ? 'attendanceOffice.section.save'.tr()
                  : 'attendanceOffice.register.confirm'.tr(),
            ),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    final client = ref.read(attendanceOfficeClientProvider);
    final items = [
      for (final id in toSend)
        OfficeBatchItem.fromMark(id, _markOf(id, recorded[id])),
    ];
    final wasEditing = _editing;
    setState(() => _submitting = true);
    try {
      final String registerId;
      if (wasEditing) {
        registerId = data.register!.id;
        await editDailyRegister(client, registerId: registerId, records: items);
      } else {
        registerId = await submitDailyRegister(
          client,
          sectionId: widget.sectionId,
          date: _scope.date,
          existingRegister: data.register,
          records: items,
        );
      }
      if (!mounted) return;
      setState(() {
        _marks.clear();
        _showValidation = false;
        _editing = false;
      });
      ref
        ..invalidate(dailyRegisterProvider(_scope))
        ..invalidate(dailyRegisterRecordsProvider(registerId))
        ..invalidate(attendanceDayProvider(_scope.date));
      _snack(
        wasEditing
            ? 'attendanceOffice.section.changesSaved'.tr()
            : 'attendanceOffice.register.submitted'.tr(),
      );
    } on RegisterCancelledException {
      if (!mounted) return;
      _snack('attendanceOffice.register.cancelled'.tr());
      _refresh(data);
    } on DioException catch (error) {
      if (!mounted) return;
      _snack(registerSubmitErrorText(error));
      _afterRefusal(error.apiError?.code, data);
    } catch (_) {
      if (mounted) _snack('attendanceOffice.register.submitFailedGeneric'.tr());
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  /// Re-reads whatever a refusal says is stale. The marks stay on screen for a retry, except
  /// after a refused edit: the day is over, so the register goes back to read-only with
  /// "Request a correction".
  void _afterRefusal(String? code, SectionRegisterData data) {
    switch (code) {
      case AttendanceDayErrorCodes.editWindowClosed:
        setState(() {
          _editWindowClosed = true;
          _editing = false;
          _marks.clear();
        });
        _refresh(data);
      case AttendanceDayErrorCodes.notSchoolDay:
      case AttendanceDayErrorCodes.modeMismatch:
        ref.invalidate(attendanceDayProvider(_scope.date));
        _refresh(data);
      case AttendanceDayErrorCodes.studentNotInSection:
        _refresh(data);
    }
  }

  // --- Submitted -----------------------------------------------------------

  Widget _buildSubmitted(SectionRegisterData data) {
    final recorded = data.recordByStudent;
    final names = data.names;
    final rosterIds = data.rosterIds.toSet();
    final ids = [
      ...data.rosterIds,
      for (final record in data.records)
        if (!rosterIds.contains(record.studentId)) record.studentId,
    ];
    final canEdit = _canEditToday(data);
    final requestsCorrection = _isHomeroom && !canEdit;

    return Column(
      children: [
        RegisterBanner(
          text: canEdit
              ? 'attendanceOffice.section.editableToday'.tr()
              : requestsCorrection
              ? 'attendanceOffice.section.requestCorrectionHint'.tr()
              : 'attendanceOffice.register.submittedDescription'.tr(),
        ),
        if (canEdit)
          Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              AppSpacing.space16,
              AppSpacing.space8,
              AppSpacing.space16,
              0,
            ),
            child: Align(
              alignment: AlignmentDirectional.centerEnd,
              child: OutlinedButton.icon(
                key: const Key('sectionRegisterEdit'),
                icon: const Icon(Icons.edit_outlined, size: 18),
                label: Text('attendanceOffice.section.edit'.tr()),
                onPressed: () => setState(() {
                  _marks.clear();
                  _editing = true;
                }),
              ),
            ),
          ),
        Expanded(
          child: RefreshIndicator(
            onRefresh: () async => _refresh(data),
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
                  onCorrect: canEdit
                      ? null
                      : () => _openCorrection(record, name),
                  actionLabelKey: requestsCorrection
                      ? 'attendanceOffice.section.requestCorrection'
                      : 'attendanceOffice.register.correct',
                  actionSemanticsKey: requestsCorrection
                      ? 'attendanceOffice.section.requestCorrectionLabel'
                      : 'attendanceOffice.register.correctLabel',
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
      windowExpiredMessageKey: _isHomeroom
          ? 'teacher.attendance.correction.windowExpired'
          : 'attendanceOffice.register.windowExpired',
    );
    if (saved == true && mounted) {
      ref.invalidate(dailyRegisterRecordsProvider(record.attendanceSessionId));
      _snack('attendanceOffice.register.corrected'.tr());
    }
  }

  /// Reopens the same section's register on the picked day (never a future one).
  Future<void> _pickDate() async {
    final today = ref.read(schoolTodayProvider);
    final picked = await showDatePicker(
      context: context,
      initialDate: _scope.date.isAfter(today) ? today : _scope.date,
      firstDate: DateTime(today.year - 1, today.month, today.day),
      lastDate: today,
      helpText: 'attendanceOffice.registers.date'.tr(),
    );
    if (picked == null || !mounted || dateOnly(picked) == _scope.date) return;
    await Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => SectionRegisterScreen(
          sectionId: widget.sectionId,
          title: widget.title,
          date: dateOnly(picked),
          role: widget.role,
          allowDateChange: widget.allowDateChange,
        ),
      ),
    );
  }

  String _nameOf(String studentId, Map<String, String> names) {
    final name = names[studentId];
    if (name != null && name.isNotEmpty) return name;
    return 'teacher.class.unknownStudent'.tr(
      namedArgs: {
        'id': studentId.length <= 6
            ? studentId
            : studentId.substring(studentId.length - 6),
      },
    );
  }

  void _snack(String message) {
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(content: Text(message)));
  }
}
