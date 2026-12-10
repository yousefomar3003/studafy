import 'dart:math' as math;

import 'package:dio/dio.dart';

import '../../../core/api/fetch_all_pages.dart';
import '../../../core/api/generated/models/academic_year.dart';
import '../../../core/api/generated/models/attendance_record.dart';
import '../../../core/api/generated/models/attendance_session.dart';
import '../../../core/api/generated/models/attendance_session_status.dart';
import '../../../core/api/generated/models/class.dart';
import '../../../core/api/generated/models/term.dart';
import '../domain/attendance_office.dart';
import '../domain/daily_attendance.dart';

/// Largest `records` array `POST /api/attendance/records/batch` accepts in one call.
const int officeBatchSize = 50;

/// Hand-written client for the attendance office's reads and writes — the endpoints behind
/// `apps/web/src/features/attendance-office/queries.ts`.
///
/// Not the generated client, for two reasons: its `listAttendanceSessions` serialises
/// `session_date` as a full date-time (the API's date-only filter rejects it), and it predates `GET /api/attendance/sessions/{id}/records`.
/// Regenerating it today renumbers the positional `StatusN` query enums and breaks unrelated
/// callers, so this stays on its own [Dio] (wired like `gradeEntryClientProvider`) until the
/// client is regenerated deliberately. Responses are still parsed with the generated models.
///
/// Every method throws the shared `ApiException` (via `DioException.apiError`) on a non-2xx.
class AttendanceOfficeClient {
  AttendanceOfficeClient(this._dio);

  final Dio _dio;

  // --- Academic structure --------------------------------------------------

  Future<List<AcademicYear>> listAcademicYears() async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/academics/years',
      queryParameters: {'limit': apiMaxPageSize},
    );
    return [
      for (final row in _list(response.data, 'academic_years'))
        AcademicYear.fromJson(row),
    ];
  }

  Future<List<Term>> listTerms(String yearId) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/academics/years/$yearId/terms',
      queryParameters: {'limit': apiMaxPageSize},
    );
    return [
      for (final row in _list(response.data, 'terms')) Term.fromJson(row),
    ];
  }

  /// Every class in [termId], whatever its status — the caller drops cancelled ones.
  Future<List<Class>> listClasses(String termId) {
    return fetchAllPages((limit, offset) async {
      final response = await _dio.get<Map<String, Object?>>(
        '/api/academics/classes',
        queryParameters: {'term_id': termId, 'limit': limit, 'offset': offset},
      );
      return (
        rows: [
          for (final row in _list(response.data, 'classes'))
            Class.fromJson(row),
        ],
        total: _total(response.data),
      );
    });
  }

  /// Student ids actively enrolled in [classId].
  Future<List<String>> listRoster(String classId) {
    return fetchAllPages((limit, offset) async {
      final response = await _dio.get<Map<String, Object?>>(
        '/api/academics/classes/$classId/enrollments',
        queryParameters: {'status': 'active', 'limit': limit, 'offset': offset},
      );
      return (
        rows: [
          for (final row in _list(response.data, 'enrollments'))
            row['student_id']! as String,
        ],
        total: _total(response.data),
      );
    });
  }

  /// Display names for [classId]'s actively enrolled students, keyed by student id
  /// (`GET /api/attendance/classes/{classId}/roster`). That roster is served on mobile, unlike the
  /// web-only student directory, and carries names only.
  Future<Map<String, String>> listStudentNames(String classId) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/classes/$classId/roster',
    );
    return {
      for (final row in _list(response.data, 'students'))
        row['id']! as String: row['name']! as String,
    };
  }

  // --- Attendance ---------------------------------------------------------

  /// Every daily register (period null, not cancelled) opened in the school on [date], keyed by
  /// class id.
  Future<Map<String, AttendanceSession>> listDailySessions(
    DateTime date,
  ) async {
    final byClass = <String, AttendanceSession>{};
    for (var page = 0; page < 50; page++) {
      final response = await _dio.get<Map<String, Object?>>(
        '/api/attendance/sessions',
        queryParameters: {
          'session_date': ymd(date),
          'limit': apiMaxPageSize,
          'offset': page * apiMaxPageSize,
        },
      );
      final rows = _list(response.data, 'attendance_sessions');
      for (final row in rows) {
        final session = AttendanceSession.fromJson(row);
        if (session.period == null &&
            session.status != AttendanceSessionStatus.cancelled) {
          byClass[session.classId] = session;
        }
      }
      if (rows.length < apiMaxPageSize) break;
    }
    return byClass;
  }

  Future<List<AttendanceRecord>> listSessionRecords(String sessionId) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/sessions/$sessionId/records',
    );
    return [
      for (final row in _list(response.data, 'records'))
        AttendanceRecord.fromJson(row),
    ];
  }

  /// Opens (or returns the existing) daily session for [classId] on [date].
  Future<AttendanceSession> openSession({
    required String classId,
    required DateTime date,
  }) async {
    final response = await _dio.post<Map<String, Object?>>(
      '/api/attendance/sessions',
      data: {'class_id': classId, 'session_date': ymd(date)},
    );
    return AttendanceSession.fromJson(response.data!);
  }

  /// `PATCH /api/attendance/sessions/{id}` — `open` (from draft) or `submitted` (from open).
  Future<AttendanceSession> updateSessionStatus(
    String sessionId,
    String status,
  ) async {
    final response = await _dio.patch<Map<String, Object?>>(
      '/api/attendance/sessions/$sessionId',
      data: {'status': status},
    );
    return AttendanceSession.fromJson(response.data!);
  }

  /// Records up to [officeBatchSize] students. Idempotent per student: already-recorded ones are
  /// skipped server-side.
  Future<void> recordBatch(
    String sessionId,
    List<OfficeBatchItem> records,
  ) async {
    await _dio.post<Map<String, Object?>>(
      '/api/attendance/records/batch',
      data: {
        'attendance_session_id': sessionId,
        'records': [for (final record in records) record.toJson()],
      },
    );
  }

  // --- Daily attendance (000280) -------------------------------------------

  /// `GET /api/attendance/settings`: the mode, per-grade overrides and whether closed days are
  /// enforced, as in force today.
  Future<AttendanceSettingsInfo> getSettings() async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/settings',
    );
    return AttendanceSettingsInfo.fromJson(response.data ?? const {});
  }

  /// `GET /api/attendance/calendar` for one day; null when the server returned no row for it.
  Future<SchoolCalendarDay?> getCalendarDay(DateTime date) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/calendar',
      queryParameters: {'start_date': ymd(date), 'end_date': ymd(date)},
    );
    for (final row in _list(response.data, 'days')) {
      final day = SchoolCalendarDay.tryParse(row);
      if (day != null && day.date == dateOnly(date)) return day;
    }
    return null;
  }

  /// `GET /api/attendance/daily-sections?date=`: the daily-mode sections the caller may take.
  Future<DailySectionsDay> listDaySections(DateTime date) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/daily-sections',
      queryParameters: {'date': ymd(date)},
    );
    return DailySectionsDay.fromJson(response.data ?? const {}, dateOnly(date));
  }

  /// Every section's grade (`GET /api/academics/sections`), keyed by section id.
  Future<Map<String, SectionGrade>> listSectionGrades() async {
    final rows = await fetchAllPages((limit, offset) async {
      final response = await _dio.get<Map<String, Object?>>(
        '/api/academics/sections',
        queryParameters: {'limit': limit, 'offset': offset},
      );
      return (
        rows: [
          for (final row in _list(response.data, 'sections'))
            ?SectionGrade.tryParse(row),
        ],
        total: _total(response.data),
      );
    });
    return {for (final row in rows) row.sectionId: row};
  }

  /// The section's enrolled students, by name (`GET /api/attendance/sections/{id}/roster`).
  Future<List<RosterStudent>> listSectionRoster(String sectionId) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/sections/$sectionId/roster',
    );
    return [
      for (final row in _list(response.data, 'students'))
        if (row['id'] is String)
          (id: row['id']! as String, name: (row['name'] as String?) ?? ''),
    ];
  }

  /// The section's register on [date], or null when none was opened.
  Future<DailyRegister?> findDailyRegister({
    required String sectionId,
    required DateTime date,
  }) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/daily-registers',
      queryParameters: {'section_id': sectionId, 'session_date': ymd(date)},
    );
    for (final row in _list(response.data, 'registers')) {
      final register = DailyRegister.tryParse(row);
      if (register != null && register.sectionId == sectionId) return register;
    }
    return null;
  }

  /// Opens (or returns the existing) daily register for [sectionId] on [date].
  Future<DailyRegister> openDailyRegister({
    required String sectionId,
    required DateTime date,
  }) async {
    final response = await _dio.post<Map<String, Object?>>(
      '/api/attendance/daily-registers',
      data: {'section_id': sectionId, 'session_date': ymd(date)},
    );
    return _register(response.data);
  }

  /// `PATCH /api/attendance/daily-registers/{id}` — `open` (from draft) or `submitted`.
  Future<DailyRegister> updateDailyRegisterStatus(
    String registerId,
    String status,
  ) async {
    final response = await _dio.patch<Map<String, Object?>>(
      '/api/attendance/daily-registers/$registerId',
      data: {'status': status},
    );
    return _register(response.data);
  }

  Future<List<AttendanceRecord>> listDailyRegisterRecords(
    String registerId,
  ) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/attendance/daily-registers/$registerId/records',
    );
    return [
      for (final row in _list(response.data, 'records'))
        AttendanceRecord.fromJson(row),
    ];
  }

  /// Records up to [officeBatchSize] students on a daily register. A homeroom teacher re-posting
  /// on the register's own school day updates existing records; later the server refuses.
  Future<void> recordDailyRegister(
    String registerId,
    List<OfficeBatchItem> records,
  ) async {
    await _dio.post<Map<String, Object?>>(
      '/api/attendance/daily-registers/$registerId/records',
      data: {
        'records': [for (final record in records) record.toJson()],
      },
    );
  }
}

DailyRegister _register(Map<String, Object?>? body) {
  final register = DailyRegister.tryParse(body);
  if (register == null) {
    throw const FormatException('The server returned no daily register.');
  }
  return register;
}

/// Saves a section's daily register in one go, like [submitOfficeRegister] for a class: open (or
/// reuse) the day's register, move a draft to `open`, record [records] in batches, then submit.
/// Every step is idempotent server-side. Returns the register id.
Future<String> submitDailyRegister(
  AttendanceOfficeClient client, {
  required String sectionId,
  required DateTime date,
  required DailyRegister? existingRegister,
  required List<OfficeBatchItem> records,
}) async {
  var register =
      existingRegister ??
      await client.openDailyRegister(sectionId: sectionId, date: date);

  switch (register.status) {
    case AttendanceSessionStatus.cancelled:
      throw const RegisterCancelledException();
    case AttendanceSessionStatus.submitted:
    case AttendanceSessionStatus.locked:
      return register.id;
    case AttendanceSessionStatus.draft:
      register = await client.updateDailyRegisterStatus(register.id, 'open');
    case AttendanceSessionStatus.open:
    case AttendanceSessionStatus.$unknown:
      break;
  }

  final registerId = register.id;
  await _inBatches(
    records,
    (batch) => client.recordDailyRegister(registerId, batch),
  );
  await client.updateDailyRegisterStatus(registerId, 'submitted');
  return registerId;
}

/// A homeroom teacher's same-day edit of a submitted daily register: re-posts [records] (the
/// changed students) in batches. The server updates them, or refuses once the day is over.
Future<void> editDailyRegister(
  AttendanceOfficeClient client, {
  required String registerId,
  required List<OfficeBatchItem> records,
}) => _inBatches(
  records,
  (batch) => client.recordDailyRegister(registerId, batch),
);

Future<void> _inBatches(
  List<OfficeBatchItem> records,
  Future<void> Function(List<OfficeBatchItem> batch) send,
) async {
  for (var start = 0; start < records.length; start += officeBatchSize) {
    await send(
      records.sublist(start, math.min(start + officeBatchSize, records.length)),
    );
  }
}

/// Thrown by [submitOfficeRegister] when the class's register for that date was cancelled.
class RegisterCancelledException implements Exception {
  const RegisterCancelledException();
}

/// Saves a register in one go — the mobile twin of the web's `useSubmitRegister`: open (or reuse)
/// the daily session, move a draft to `open`, record [records] in batches of [officeBatchSize],
/// then submit. Every step is idempotent server-side, so retrying after a partial failure
/// finishes the job rather than duplicating it. Returns the session id.
Future<String> submitOfficeRegister(
  AttendanceOfficeClient client, {
  required String classId,
  required DateTime date,
  required AttendanceSession? existingSession,
  required List<OfficeBatchItem> records,
}) async {
  var session =
      existingSession ?? await client.openSession(classId: classId, date: date);

  switch (session.status) {
    case AttendanceSessionStatus.cancelled:
      throw const RegisterCancelledException();
    case AttendanceSessionStatus.submitted:
    case AttendanceSessionStatus.locked:
      return session.id;
    case AttendanceSessionStatus.draft:
      session = await client.updateSessionStatus(session.id, 'open');
    case AttendanceSessionStatus.open:
    case AttendanceSessionStatus.$unknown:
      break;
  }

  for (var start = 0; start < records.length; start += officeBatchSize) {
    await client.recordBatch(
      session.id,
      records.sublist(start, math.min(start + officeBatchSize, records.length)),
    );
  }

  await client.updateSessionStatus(session.id, 'submitted');
  return session.id;
}

List<Map<String, Object?>> _list(Map<String, Object?>? body, String key) => [
  for (final row in (body?[key] as List<Object?>?) ?? const <Object?>[])
    Map<String, Object?>.from(row! as Map),
];

int _total(Map<String, Object?>? body) =>
    (body?['total'] as num?)?.toInt() ?? 0;
