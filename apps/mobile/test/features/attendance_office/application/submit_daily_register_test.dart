import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/attendance_office/data/attendance_office_client.dart';
import 'package:studafy_mobile/src/features/attendance_office/domain/attendance_office.dart';
import 'package:studafy_mobile/src/features/teacher/domain/attendance_taking.dart';

import '../support.dart';

List<OfficeBatchItem> _items(int n) => [
  for (var i = 0; i < n; i++)
    OfficeBatchItem(studentId: 's$i', status: AttendanceMarkStatus.present),
];

void main() {
  final date = DateTime(2026, 10, 13);

  test('no register: opens, records, then submits', () async {
    final client = FakeAttendanceOfficeClient();
    final id = await submitDailyRegister(
      client,
      sectionId: 'sec-1',
      date: date,
      existingRegister: null,
      records: _items(3),
    );
    expect(id, 'register-sec-1');
    expect(client.calls, [
      'openDaily:sec-1',
      'dailyBatch:register-sec-1:3',
      'dailyStatus:register-sec-1:submitted',
    ]);
  });

  test('a draft register is opened first; batches hold at most 50', () async {
    final draft = dailyRegisterFixture(sectionId: 'sec-1', status: 'draft');
    final client = FakeAttendanceOfficeClient(dailyRegisters: {'sec-1': draft});
    await submitDailyRegister(
      client,
      sectionId: 'sec-1',
      date: date,
      existingRegister: draft,
      records: _items(51),
    );
    expect(client.calls, [
      'dailyStatus:register-sec-1:open',
      'dailyBatch:register-sec-1:50',
      'dailyBatch:register-sec-1:1',
      'dailyStatus:register-sec-1:submitted',
    ]);
  });

  test('an already submitted register is left alone', () async {
    final submitted = dailyRegisterFixture(
      sectionId: 'sec-1',
      status: 'submitted',
    );
    final client = FakeAttendanceOfficeClient(
      dailyRegisters: {'sec-1': submitted},
    );
    await submitDailyRegister(
      client,
      sectionId: 'sec-1',
      date: date,
      existingRegister: submitted,
      records: _items(2),
    );
    expect(client.calls, isEmpty);
  });

  test('a cancelled register cannot be taken', () async {
    final cancelled = dailyRegisterFixture(
      sectionId: 'sec-1',
      status: 'cancelled',
    );
    await expectLater(
      submitDailyRegister(
        FakeAttendanceOfficeClient(dailyRegisters: {'sec-1': cancelled}),
        sectionId: 'sec-1',
        date: date,
        existingRegister: cancelled,
        records: _items(1),
      ),
      throwsA(isA<RegisterCancelledException>()),
    );
  });

  test('a same-day edit only re-posts the changed students', () async {
    final submitted = dailyRegisterFixture(
      sectionId: 'sec-1',
      status: 'submitted',
    );
    final client = FakeAttendanceOfficeClient(
      dailyRegisters: {'sec-1': submitted},
    );
    await editDailyRegister(
      client,
      registerId: submitted.id,
      records: const [
        OfficeBatchItem(
          studentId: 's1',
          status: AttendanceMarkStatus.late,
          minutesLate: 5,
        ),
      ],
    );
    expect(client.calls, ['dailyBatch:register-sec-1:1']);
    expect(client.batches.single, [
      {'student_id': 's1', 'status': 'late', 'minutes_late': 5},
    ]);
  });
}
