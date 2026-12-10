import 'package:studafy_mobile/src/features/teacher/domain/marks_import.dart';

/// A `MarksImport` preview for [markSheetJson]'s Term 1, shaped like the API's response.
///
/// By default Omar gets two changes (Midterm 64, Quiz 1 absent) and the preview can be confirmed.
/// [withIssues] adds a cell error and a row error, which blocks confirm.
Map<String, Object?> marksImportJson({
  bool withIssues = false,
  String status = 'previewed',
  int? savedCount,
  bool? canConfirm,
}) => {
  'id': 'imp-1',
  'section_id': 'sec-1',
  'subject_id': 'sub-math',
  'term_id': 't1',
  'status': status,
  'file_name': 'marks-7A-math.xlsx',
  'uploaded_by': 'user-1',
  'created_at': '2026-12-10T08:00:00.000Z',
  'expires_at': '2026-12-11T08:00:00.000Z',
  'confirmed_at': status == 'confirmed' ? '2026-12-10T08:05:00.000Z' : null,
  'saved_count': savedCount,
  'can_confirm': canConfirm ?? (!withIssues && status == 'previewed'),
  'counts': {
    'rows': 3,
    'students_with_changes': 1,
    'changes': 2,
    'unchanged': 3,
    'errors': withIssues ? 2 : 0,
  },
  'assessments': [
    {
      'id': 'a-quiz1',
      'name': 'Quiz 1',
      'term_id': 't1',
      'max_marks': 20,
      'column': 'C',
      'locked': false,
    },
    {
      'id': 'a-mid',
      'name': 'Midterm',
      'term_id': 't1',
      'max_marks': 100,
      'column': 'D',
      'locked': false,
    },
  ],
  'students': [
    {
      'student_id': 'st-omar',
      'name': 'Omar Saleh',
      'admission_number': 'ADM-002',
      'row': 3,
      'changes': [
        {
          'assessment_id': 'a-mid',
          'cell': 'D3',
          'old_status': null,
          'old_score': null,
          'old_descriptor_id': null,
          'old_text': null,
          'new_status': 'graded',
          'new_score': 64,
          'new_descriptor_id': null,
          'new_text': '64',
        },
        {
          'assessment_id': 'a-quiz1',
          'cell': 'C3',
          'old_status': 'graded',
          'old_score': 15,
          'old_descriptor_id': null,
          'old_text': '15',
          'new_status': 'absent',
          'new_score': null,
          'new_descriptor_id': null,
          'new_text': 'ABS',
        },
      ],
    },
  ],
  'issues': [
    if (withIssues) ...[
      {
        'code': 'score_above_max',
        'row': 3,
        'column': 'D',
        'cell': 'D3',
        'student_id': 'st-omar',
        'assessment_id': 'a-mid',
        'value': '120',
        'message_en': 'Score 120 is above the maximum of 100.',
        'message_ar': 'الدرجة 120 أعلى من الحد الأقصى 100.',
      },
      {
        'code': 'unknown_student',
        'row': 5,
        'column': null,
        'cell': null,
        'student_id': null,
        'assessment_id': null,
        'value': 'ADM-999',
        'message_en':
            'No student of this section has admission number ADM-999.',
        'message_ar': 'لا يوجد طالب في هذه الشعبة رقم قيده ADM-999.',
      },
    ],
  ],
};

MarksImport marksImportFixture({bool withIssues = false, bool? canConfirm}) =>
    MarksImport.fromJson(
      marksImportJson(withIssues: withIssues, canConfirm: canConfirm),
    );
