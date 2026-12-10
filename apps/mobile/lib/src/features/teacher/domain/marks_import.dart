import 'dart:typed_data';

import 'mark_sheet.dart';

/// A marks import from Excel, as `POST .../mark-imports` (the preview) and `GET .../{importId}`
/// return it (`MarksImport`). Nothing is saved until [canConfirm] and the teacher confirms.
///
/// Hand-written next to [MarkSheet] for the same reason `MarkSheetClient` is: the confirm returns
/// the refreshed mark sheet, which only this app's own model can parse.
class MarksImport {
  const MarksImport({
    required this.id,
    required this.status,
    required this.termId,
    required this.fileName,
    required this.expiresAt,
    required this.savedCount,
    required this.canConfirm,
    required this.counts,
    required this.assessments,
    required this.students,
    required this.issues,
  });

  factory MarksImport.fromJson(Map<String, Object?> json) => MarksImport(
    id: json['id']! as String,
    status: json['status'] as String? ?? 'previewed',
    termId: json['term_id'] as String?,
    fileName: json['file_name'] as String? ?? '',
    expiresAt: DateTime.tryParse(json['expires_at'] as String? ?? ''),
    savedCount: (json['saved_count'] as num?)?.toInt(),
    canConfirm: json['can_confirm'] as bool? ?? false,
    counts: MarksImportCounts.fromJson(_map(json['counts'])),
    assessments: [
      for (final row in _list(json['assessments']))
        MarksImportAssessment.fromJson(row),
    ],
    students: [
      for (final row in _list(json['students']))
        MarksImportStudent.fromJson(row),
    ],
    issues: [
      for (final row in _list(json['issues'])) MarksImportIssue.fromJson(row),
    ],
  );

  final String id;

  /// `previewed` or `confirmed`.
  final String status;

  /// The template's term; null when it lists every assessment of the subject.
  final String? termId;
  final String fileName;

  /// A preview not confirmed by then must be uploaded again.
  final DateTime? expiresAt;

  /// Marks the confirm saved; null until confirmed.
  final int? savedCount;

  /// Previewed, not expired, no errors and at least one change: the only time confirm is offered.
  final bool canConfirm;
  final MarksImportCounts counts;
  final List<MarksImportAssessment> assessments;

  /// Only students with at least one change, in file order.
  final List<MarksImportStudent> students;
  final List<MarksImportIssue> issues;

  bool get isConfirmed => status == 'confirmed';

  MarksImportAssessment? assessment(String id) {
    for (final assessment in assessments) {
      if (assessment.id == id) return assessment;
    }
    return null;
  }
}

class MarksImportCounts {
  const MarksImportCounts({
    required this.rows,
    required this.studentsWithChanges,
    required this.changes,
    required this.unchanged,
    required this.errors,
  });

  factory MarksImportCounts.fromJson(Map<String, Object?> json) =>
      MarksImportCounts(
        rows: _int(json['rows']),
        studentsWithChanges: _int(json['students_with_changes']),
        changes: _int(json['changes']),
        unchanged: _int(json['unchanged']),
        errors: _int(json['errors']),
      );

  /// Data rows read (rows with anything in them).
  final int rows;
  final int studentsWithChanges;

  /// Cells with a new or different mark: what confirm saves.
  final int changes;

  /// Cells equal to the mark already recorded.
  final int unchanged;

  /// Entries in `issues`; confirm needs 0.
  final int errors;
}

class MarksImportAssessment {
  const MarksImportAssessment({
    required this.id,
    required this.name,
    required this.termId,
    required this.maxMarks,
    required this.column,
    required this.locked,
  });

  factory MarksImportAssessment.fromJson(Map<String, Object?> json) =>
      MarksImportAssessment(
        id: json['id']! as String,
        name: json['name'] as String? ?? '',
        termId: json['term_id'] as String?,
        maxMarks: (json['max_marks'] as num?)?.toDouble() ?? 0,
        column: json['column'] as String?,
        locked: json['locked'] as bool? ?? false,
      );

  final String id;
  final String name;

  /// Null for an annual assessment.
  final String? termId;
  final double maxMarks;

  /// Its column letter in the uploaded file; null when the file has no column for it.
  final String? column;

  /// Its marks cannot change (sent for approval, released, or in a locked sheet).
  final bool locked;
}

class MarksImportStudent {
  const MarksImportStudent({
    required this.studentId,
    required this.name,
    required this.admissionNumber,
    required this.row,
    required this.changes,
  });

  factory MarksImportStudent.fromJson(Map<String, Object?> json) =>
      MarksImportStudent(
        studentId: json['student_id']! as String,
        name: json['name'] as String? ?? '',
        admissionNumber: json['admission_number'] as String? ?? '',
        row: _int(json['row']),
        changes: [
          for (final row in _list(json['changes']))
            MarksImportChange.fromJson(row),
        ],
      );

  final String studentId;
  final String name;
  final String admissionNumber;

  /// The student's row in the uploaded file.
  final int row;
  final List<MarksImportChange> changes;
}

/// One cell that records a new or different mark. [oldText] / [newText] are the server's own
/// rendering: the score, the descriptor's label, or ABS / EXC / NA for a status.
class MarksImportChange {
  const MarksImportChange({
    required this.assessmentId,
    required this.cell,
    required this.oldStatus,
    required this.oldScore,
    required this.oldDescriptorId,
    required this.oldText,
    required this.newStatus,
    required this.newScore,
    required this.newDescriptorId,
    required this.newText,
  });

  factory MarksImportChange.fromJson(Map<String, Object?> json) =>
      MarksImportChange(
        assessmentId: json['assessment_id']! as String,
        cell: json['cell'] as String? ?? '',
        oldStatus: json['old_status'] as String?,
        oldScore: (json['old_score'] as num?)?.toDouble(),
        oldDescriptorId: json['old_descriptor_id'] as String?,
        oldText: json['old_text'] as String?,
        newStatus: json['new_status'] as String? ?? 'graded',
        newScore: (json['new_score'] as num?)?.toDouble(),
        newDescriptorId: json['new_descriptor_id'] as String?,
        newText: json['new_text'] as String? ?? '',
      );

  final String assessmentId;
  final String cell;

  /// Null: no mark recorded yet.
  final String? oldStatus;
  final double? oldScore;
  final String? oldDescriptorId;
  final String? oldText;
  final String newStatus;
  final double? newScore;
  final String? newDescriptorId;
  final String newText;
}

/// A cell or row problem in the uploaded file. The server sends the message in both languages.
class MarksImportIssue {
  const MarksImportIssue({
    required this.code,
    required this.row,
    required this.column,
    required this.cell,
    required this.studentId,
    required this.assessmentId,
    required this.value,
    required this.messageEn,
    required this.messageAr,
  });

  factory MarksImportIssue.fromJson(Map<String, Object?> json) =>
      MarksImportIssue(
        code: json['code'] as String? ?? '',
        row: _int(json['row']),
        column: json['column'] as String?,
        cell: json['cell'] as String?,
        studentId: json['student_id'] as String?,
        assessmentId: json['assessment_id'] as String?,
        value: json['value'] as String?,
        messageEn: json['message_en'] as String? ?? '',
        messageAr: json['message_ar'] as String? ?? '',
      );

  final String code;

  /// 1-based row in the uploaded sheet (1 is the header row).
  final int row;

  /// Column letter; null for a whole-row issue.
  final String? column;
  final String? cell;
  final String? studentId;
  final String? assessmentId;
  final String? value;
  final String messageEn;
  final String messageAr;

  /// The message in [languageCode] (`ar`, or English for anything else), falling back to the
  /// other language when one is empty.
  String message(String languageCode) {
    final preferred = languageCode == 'ar' ? messageAr : messageEn;
    if (preferred.isNotEmpty) return preferred;
    return languageCode == 'ar' ? messageEn : messageAr;
  }
}

/// `POST .../mark-imports/{importId}/confirm`: what was saved and the refreshed sheet. A retry
/// returns the first confirm's result.
class ConfirmMarksImportResult {
  const ConfirmMarksImportResult({
    required this.saved,
    required this.marksImport,
    required this.sheet,
  });

  factory ConfirmMarksImportResult.fromJson(Map<String, Object?> json) =>
      ConfirmMarksImportResult(
        saved: _int(json['saved']),
        marksImport: MarksImport.fromJson(_map(json['import'])),
        sheet: MarkSheet.fromJson(_map(json['sheet'])),
      );

  final int saved;
  final MarksImport marksImport;
  final MarkSheet sheet;
}

/// The template's bytes and the file name the server gave it.
typedef MarksImportTemplate = ({Uint8List bytes, String fileName});

Map<String, Object?> _map(Object? value) =>
    value is Map ? Map<String, Object?>.from(value) : const {};

List<Map<String, Object?>> _list(Object? value) => [
  if (value is List)
    for (final row in value)
      if (row is Map) Map<String, Object?>.from(row),
];

int _int(Object? value) => (value as num?)?.toInt() ?? 0;
