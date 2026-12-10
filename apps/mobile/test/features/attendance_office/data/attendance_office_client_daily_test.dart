import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/api_exception.dart';
import 'package:studafy_mobile/src/core/api/error_mapping_interceptor.dart';
import 'package:studafy_mobile/src/core/api/generated/models/attendance_session_status.dart';
import 'package:studafy_mobile/src/features/attendance_office/data/attendance_office_client.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/attendance_office.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/daily_attendance.dart';
import 'package:studafy_mobile/src/features/teacher/domain/attendance_taking.dart';

/// Answers each request from [routes] (`METHOD /path` → status and body), recording every request.
class _StubAdapter implements HttpClientAdapter {
  _StubAdapter(this.routes);

  final Map<String, (int, Object?)> routes;
  final List<RequestOptions> seen = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<List<int>>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    seen.add(options);
    final (status, body) =
        routes['${options.method} ${options.path}'] ??
        (404, {'title': 'Not found', 'status': 404});
    return ResponseBody.fromString(
      jsonEncode(body),
      status,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

(AttendanceOfficeClient, _StubAdapter) _client(
  Map<String, (int, Object?)> routes,
) {
  final adapter = _StubAdapter(routes);
  final dio = Dio(BaseOptions(baseUrl: 'https://api.studafy.test'))
    ..httpClientAdapter = adapter
    ..interceptors.add(ErrorMappingInterceptor());
  return (AttendanceOfficeClient(dio), adapter);
}

const _register = {
  'id': 'reg-1',
  'school_id': 'school-1',
  'section_id': 'sec-1',
  'session_date': '2026-10-13',
  'status': 'open',
  'taken_by_user_id': 'user-1',
  'created_at': '2026-10-13T07:00:00.000Z',
  'updated_at': '2026-10-13T07:00:00.000Z',
};

void main() {
  final date = DateTime(2026, 10, 13);

  test('settings tolerate a server without the newer fields', () async {
    final (client, _) = _client({
      'GET /api/attendance/settings': (
        200,
        {
          'attendance_mode': 'daily',
          'school_days': [7, 1, 2, 3, 4],
          'today': '2026-10-13',
          'is_school_day_today': true,
          'pending': null,
          'saved_at': null,
        },
      ),
    });

    final settings = await client.getSettings();

    expect(settings.mode, AttendanceMode.daily);
    expect(settings.gradeModes, isEmpty);
    expect(settings.schoolDaysEnforced, isFalse);
  });

  test('the calendar is read for the one day asked', () async {
    final (client, adapter) = _client({
      'GET /api/attendance/calendar': (
        200,
        {
          'days': [
            {
              'date': '2026-10-13',
              'attendance_mode': 'daily',
              'is_school_day': false,
            },
          ],
        },
      ),
    });

    final day = await client.getCalendarDay(date);

    expect(adapter.seen.single.queryParameters, {
      'start_date': '2026-10-13',
      'end_date': '2026-10-13',
    });
    expect(day!.isSchoolDay, isFalse);
    expect(day.mode, AttendanceMode.daily);
  });

  test('daily sections are listed for a date-only date', () async {
    final (client, adapter) = _client({
      'GET /api/attendance/daily-sections': (
        200,
        {
          'date': '2026-10-13',
          'attendance_mode': 'daily',
          'is_school_day': true,
          'sections': [
            {
              'section_id': 'sec-1',
              'name': 'A',
              'name_ar': null,
              'grade_level_id': 'grade-1',
              'grade_level_name': 'Grade 1',
              'grade_level_name_ar': null,
              'student_count': 24,
              'homeroom_teacher_id': null,
              'homeroom_teacher_name': null,
              'register': _register,
            },
          ],
        },
      ),
    });

    final day = await client.listDaySections(date);

    expect(adapter.seen.single.queryParameters, {'date': '2026-10-13'});
    expect(day.sections.single.register!.id, 'reg-1');
    expect(day.sections.single.state, RegisterState.inProgress);
  });

  test(
    'opening, recording and submitting hit the daily-register routes',
    () async {
      final (client, adapter) = _client({
        'POST /api/attendance/daily-registers': (201, _register),
        'POST /api/attendance/daily-registers/reg-1/records': (
          201,
          {'attendance_session_id': 'reg-1', 'records': <Object>[]},
        ),
        'PATCH /api/attendance/daily-registers/reg-1': (
          200,
          {..._register, 'status': 'submitted'},
        ),
      });

      final id = await submitDailyRegister(
        client,
        sectionId: 'sec-1',
        date: date,
        existingRegister: null,
        records: const [
          OfficeBatchItem(studentId: 's1', status: AttendanceMarkStatus.absent),
        ],
      );

      expect(id, 'reg-1');
      expect(
        [for (final r in adapter.seen) '${r.method} ${r.path}'],
        [
          'POST /api/attendance/daily-registers',
          'POST /api/attendance/daily-registers/reg-1/records',
          'PATCH /api/attendance/daily-registers/reg-1',
        ],
      );
      expect(adapter.seen[0].data, {
        'section_id': 'sec-1',
        'session_date': '2026-10-13',
      });
      expect(adapter.seen[1].data, {
        'records': [
          {'student_id': 's1', 'status': 'absent'},
        ],
      });
      expect(adapter.seen[2].data, {'status': 'submitted'});
    },
  );

  test(
    'the section roster and register lookup parse names and status',
    () async {
      final (client, adapter) = _client({
        'GET /api/attendance/sections/sec-1/roster': (
          200,
          {
            'section_id': 'sec-1',
            'students': [
              {'id': 's1', 'name': 'Amal Saleh'},
            ],
          },
        ),
        'GET /api/attendance/daily-registers': (
          200,
          {
            'registers': [
              {..._register, 'status': 'locked'},
            ],
            'total': 1,
          },
        ),
      });

      expect(await client.listSectionRoster('sec-1'), [
        (id: 's1', name: 'Amal Saleh'),
      ]);
      final register = await client.findDailyRegister(
        sectionId: 'sec-1',
        date: date,
      );
      expect(register!.status, AttendanceSessionStatus.locked);
      expect(adapter.seen.last.queryParameters, {
        'section_id': 'sec-1',
        'session_date': '2026-10-13',
      });
    },
  );

  for (final (code, status) in [
    ('ATTENDANCE_NOT_SCHOOL_DAY', 422),
    ('ATTENDANCE_MODE_MISMATCH', 409),
    ('ATTENDANCE_STUDENT_NOT_IN_SECTION', 400),
  ]) {
    test('a $status $code reaches the caller as its API code', () async {
      final (client, _) = _client({
        'POST /api/attendance/daily-registers': (
          status,
          {'title': 'Refused', 'status': status, 'code': code},
        ),
      });

      await expectLater(
        client.openDailyRegister(sectionId: 'sec-1', date: date),
        throwsA(
          isA<DioException>().having((e) => e.apiError?.code, 'code', code),
        ),
      );
    });
  }
}
