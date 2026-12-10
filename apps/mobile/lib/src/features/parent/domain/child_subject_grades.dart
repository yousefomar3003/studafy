import '../../../core/api/generated/models/published_grade.dart';
import '../../student/domain/grade_report.dart';

/// Groups a linked child's published-grade rows into one [SubjectGrades] per course, the same
/// shape the student grades screen renders through `SubjectGradesCard`.
///
/// This is the parent-scope sibling of `assembleGradeReport` (`grade_report.dart`): the child
/// breakdown endpoint (`GET /api/reports/children/{studentId}/breakdown`) hands back the same
/// [PublishedGrade] rows the student published-grades endpoint does, so it shares
/// [groupSubjectGrades] — a parent sees exactly the per-subject numbers the child sees. With
/// [usesSetup] (the child's grade follows the academic setup) no average is made on the device;
/// the breakdown's `subject_results` carry the subject results instead.
List<SubjectGrades> groupChildSubjects(
  List<PublishedGrade> grades, {
  bool usesSetup = false,
}) => groupSubjectGrades(grades, usesSetup: usesSetup);
