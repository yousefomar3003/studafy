import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../../../core/api/api_exception.dart';
import '../domain/mark_sheet.dart';
import '../domain/marks_import.dart';

/// Hand-written client for the teacher side of the academic grading API (OpenAPI tag `Marks`).
///
/// The generated `MarksClient` covers the same paths, but its roster model cannot parse an exempt
/// student (see the doc comment on `domain/mark_sheet.dart`), so — like `GradeEntryClient` — this
/// talks to the endpoints directly on its own [Dio], wired by `markSheetClientProvider` with the
/// same base URL, bearer injection and error mapping as `createApiClient`.
///
/// Every method throws the shared `ApiException` (attached by `ErrorMappingInterceptor`) on a
/// non-2xx; callers branch on `apiError.code`: `MARKS_LOCKED`, `MARK_SCORE_OUT_OF_RANGE`,
/// `GRADE_CONCURRENT_EDIT`, `ACADEMIC_YEAR_NOT_ACTIVE`, `RESULTS_INCOMPLETE`, `AUTHZ_FORBIDDEN`,
/// and for the Excel import `MARKS_IMPORT_*` and `IMPORT_FILE_TOO_LARGE`.
class MarkSheetClient {
  MarkSheetClient(this._dio);

  final Dio _dio;

  /// `GET /api/grading/my-assignments` — the sections and subjects the signed-in teacher grades,
  /// for [academicYearId] or the latest active year.
  Future<List<GradingAssignment>> listMyAssignments({
    String? academicYearId,
  }) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/grading/my-assignments',
      queryParameters: {'academic_year_id': ?academicYearId},
    );
    return [
      for (final row
          in (response.data?['assignments'] as List<Object?>?) ??
              const <Object?>[])
        GradingAssignment.fromJson(Map<String, Object?>.from(row! as Map)),
    ];
  }

  /// `GET /api/grading/sections/{sectionId}/subjects/{subjectId}/marks`.
  Future<MarkSheet> fetchMarkSheet(String sectionId, String subjectId) async {
    final response = await _dio.get<Map<String, Object?>>(
      _sheetPath(sectionId, subjectId),
    );
    return MarkSheet.fromJson(response.data!);
  }

  /// `PUT .../marks` — record, change or clear (status `pending`) up to 500 marks atomically.
  /// Returns the refreshed sheet, previews included.
  Future<MarkSheet> saveMarks(
    String sectionId,
    String subjectId,
    List<MarkEntryInput> entries,
  ) async {
    final response = await _dio.put<Map<String, Object?>>(
      _sheetPath(sectionId, subjectId),
      data: {
        'entries': [for (final entry in entries) entry.toJson()],
      },
    );
    return MarkSheet.fromJson(
      Map<String, Object?>.from(response.data!['sheet']! as Map),
    );
  }

  /// `POST .../assessments` — add an assessment for this section. Returns its status: `active`,
  /// or `proposed` when the subject requires approval of teacher-added assessments.
  Future<String> addAssessment(
    String sectionId,
    String subjectId, {
    required String categoryId,
    required String? termId,
    required String name,
    required double maxMarks,
    double weight = 1,
    bool isMandatory = true,
  }) async {
    final response = await _dio.post<Map<String, Object?>>(
      '/api/grading/sections/$sectionId/subjects/$subjectId/assessments',
      data: {
        'category_id': categoryId,
        'term_id': termId,
        'name': name,
        'max_marks': maxMarks,
        'weight': weight,
        'is_mandatory': isMandatory,
      },
    );
    return response.data?['status'] as String? ?? 'active';
  }

  /// `POST .../mark-sheets/submit` — submit one period (`termId` null = annual) for approval.
  /// Returns the period's new status (`submitted`, or `approved` when the grade needs no
  /// approval step).
  Future<MarkSheetPeriodStatus> submitPeriod(
    String sectionId,
    String subjectId, {
    required String? termId,
  }) async {
    final response = await _dio.post<Map<String, Object?>>(
      '/api/grading/sections/$sectionId/subjects/$subjectId/mark-sheets/submit',
      data: {'term_id': termId},
    );
    return MarkSheetPeriodStatus.fromWire(response.data?['status']);
  }

  /// `POST .../assessments/{assessmentId}/release` — send one assessment's marks for approval on
  /// their own, before the rest of the period. Returns the release's status (`submitted`, or
  /// `approved` when the grade needs no approval step). `RESULTS_INCOMPLETE` while a student's mark
  /// is missing; `CONFLICT_STATE_MISMATCH` when it, or its whole period, is already sent.
  Future<AssessmentReleaseStatus> submitAssessmentRelease(
    String sectionId,
    String subjectId, {
    required String assessmentId,
  }) async {
    final response = await _dio.post<Map<String, Object?>>(
      '/api/grading/sections/$sectionId/subjects/$subjectId/assessments/'
      '$assessmentId/release',
    );
    return AssessmentReleaseStatus.fromWire(response.data?['status']);
  }

  /// `GET .../mark-imports/template` — the Excel template for [termId]'s assessments (null: every
  /// assessment of the subject), with headers in [lang] (`en` or `ar`; an Arabic one is
  /// right-to-left). The file name comes from the response's `Content-Disposition`.
  Future<MarksImportTemplate> downloadMarksImportTemplate(
    String sectionId,
    String subjectId, {
    required String? termId,
    required String lang,
  }) async {
    final Response<List<int>> response;
    try {
      response = await _dio.get<List<int>>(
        '${_importsPath(sectionId, subjectId)}/template',
        queryParameters: {'term_id': ?termId, 'lang': lang},
        options: Options(responseType: ResponseType.bytes),
      );
    } on DioException catch (error) {
      throw _withProblemFromBytes(error);
    }
    return (
      bytes: Uint8List.fromList(response.data ?? const []),
      fileName: templateFileName(response.headers.value('content-disposition')),
    );
  }

  /// `POST .../mark-imports` — upload a filled-in template ([bytes] of an .xlsx, sent base64) and
  /// get the preview back. Nothing is saved. [onSendProgress] reports the upload's progress.
  Future<MarksImport> uploadMarksImport(
    String sectionId,
    String subjectId, {
    required String fileName,
    required Uint8List bytes,
    ProgressCallback? onSendProgress,
  }) async {
    final response = await _dio.post<Map<String, Object?>>(
      _importsPath(sectionId, subjectId),
      data: {'file_name': fileName, 'content_base64': base64Encode(bytes)},
      onSendProgress: onSendProgress,
    );
    return MarksImport.fromJson(response.data!);
  }

  /// `GET .../mark-imports/{importId}` — the preview again (only its uploader can read it).
  Future<MarksImport> getMarksImport(
    String sectionId,
    String subjectId,
    String importId,
  ) async {
    final response = await _dio.get<Map<String, Object?>>(
      '${_importsPath(sectionId, subjectId)}/$importId',
    );
    return MarksImport.fromJson(response.data!);
  }

  /// `POST .../mark-imports/{importId}/confirm` — save the preview's changes, exactly as if they
  /// had been typed. A retry returns the first confirm's result. Fails with
  /// `MARKS_IMPORT_HAS_ERRORS`, `MARKS_IMPORT_STALE` (the sheet changed since the preview) or
  /// `MARKS_IMPORT_EXPIRED`, besides the errors of saving marks.
  Future<ConfirmMarksImportResult> confirmMarksImport(
    String sectionId,
    String subjectId,
    String importId,
  ) async {
    final response = await _dio.post<Map<String, Object?>>(
      '${_importsPath(sectionId, subjectId)}/$importId/confirm',
    );
    return ConfirmMarksImportResult.fromJson(response.data!);
  }

  /// A bytes request's error body is raw bytes, so `ErrorMappingInterceptor` could not read its
  /// problem+json: decode it and attach the typed [ApiException] the other methods carry.
  static DioException _withProblemFromBytes(DioException error) {
    final response = error.response;
    final data = response?.data;
    if (response == null || data is! List<int>) return error;
    Object? body;
    try {
      body = jsonDecode(utf8.decode(data));
    } on FormatException {
      return error;
    }
    final decoded = Response<Object?>(
      requestOptions: response.requestOptions,
      data: body,
      statusCode: response.statusCode,
      statusMessage: response.statusMessage,
      headers: response.headers,
    );
    return error.copyWith(
      response: decoded,
      error: ApiException.fromResponse(decoded),
    );
  }

  /// The file name in a `Content-Disposition` header, or a plain one.
  static String templateFileName(String? disposition) {
    final match = disposition == null
        ? null
        : RegExp(r'filename="([^"]+)"').firstMatch(disposition);
    return match?.group(1) ?? 'marks.xlsx';
  }

  static String _sheetPath(String sectionId, String subjectId) =>
      '/api/grading/sections/$sectionId/subjects/$subjectId/marks';

  static String _importsPath(String sectionId, String subjectId) =>
      '/api/grading/sections/$sectionId/subjects/$subjectId/mark-imports';
}
