/// `display` objects from the server's setup conformance school
/// (`apps/api/src/modules/grading/__tests__/setup-conformance-fixture.ts`): results out of 20, a
/// 60% pass mark, 3 decimals floored, the letters Distinction / Merit / Pass / Below, and a
/// descriptive Art subject. Every value differs from the app's old defaults, so a screen that
/// rounds, averages, picks a letter or a colour on its own shows a visibly different result.
library;

import 'package:studafy_mobile/src/core/grading/grade_display.dart';

Map<String, Object?> conformanceDisplayJson({
  required String text,
  String format = 'out_of',
  num? value,
  num? max = 20,
  num? percentage,
  String? percentageText,
  String? label,
  String status = 'pass',
  bool? passed,
  bool provisional = false,
  String tone = 'success',
}) => {
  'format': format,
  'value': value,
  'max': format == 'descriptor' ? null : max,
  'percentage': percentage,
  'decimals': 3,
  'text': text,
  'percentage_text':
      percentageText ?? (percentage == null ? null : '$percentage%'),
  'label': label,
  'gpa_points': null,
  'status': status,
  'passed':
      passed ?? (status == 'pass' ? true : (status == 'fail' ? false : null)),
  'provisional': provisional,
  'tone': tone,
};

/// Amal's term 1 overall: (3 × 77.5 + 66.666…) / 4 = 74.7916… floored to 74.791, 14.958 / 20.
final amalOverallT1Json = conformanceDisplayJson(
  text: '14.958 / 20',
  value: 14.958,
  percentage: 74.791,
  label: 'Merit',
);

/// Amal's Mathematics, term 1: 77.5%, 15.5 / 20.
final amalMathT1Json = conformanceDisplayJson(
  text: '15.5 / 20',
  value: 15.5,
  percentage: 77.5,
  label: 'Merit',
);

/// Amal's Science, term 1: 66.666…% floored, 13.333 / 20.
final amalScienceT1Json = conformanceDisplayJson(
  text: '13.333 / 20',
  value: 13.333,
  percentage: 66.666,
  label: 'Pass',
);

/// Badr's Mathematics, term 1: 55.625%, under the 60% pass mark.
final badrMathT1Json = conformanceDisplayJson(
  text: '11.125 / 20',
  value: 11.125,
  percentage: 55.625,
  label: 'Below',
  status: 'fail',
  tone: 'danger',
);

/// Badr's overall, term 1: 59.218%, 11.843 / 20, failing.
final badrOverallT1Json = conformanceDisplayJson(
  text: '11.843 / 20',
  value: 11.843,
  percentage: 59.218,
  label: 'Below',
  status: 'fail',
  tone: 'danger',
);

/// Amal's Mathematics for the year while term 2 is still open: a preview over the marks so far.
final amalMathProvisionalJson = conformanceDisplayJson(
  text: '16.625 / 20',
  value: 16.625,
  percentage: 83.125,
  label: 'Merit',
  status: 'incomplete',
  provisional: true,
  tone: 'warning',
);

/// Amal's Art: a descriptive subject, no number and no pass/fail.
final amalArtJson = conformanceDisplayJson(
  text: 'Excellent',
  format: 'descriptor',
  label: 'Excellent',
  status: 'none',
  tone: 'neutral',
);

/// One raw mark: Amal's Quiz 1, 17 / 20 (85%, Distinction).
final amalQuizMarkJson = conformanceDisplayJson(
  text: '17 / 20',
  format: 'marks',
  value: 17,
  percentage: 85,
  label: 'Distinction',
);

/// One raw mark: Badr's Exam 1, 23 / 40 (57.5%): fails at 60%.
final badrExamMarkJson = conformanceDisplayJson(
  text: '23 / 40',
  format: 'marks',
  value: 23,
  max: 40,
  percentage: 57.5,
  label: 'Below',
  status: 'fail',
  tone: 'danger',
);

GradeDisplay conformanceDisplay(Map<String, Object?> json) =>
    gradeDisplayFromJson(json)!;
