import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/features/notifications/domain/notification_target.dart';
import 'package:studafy_mobile/src/features/shell/domain/shell_role.dart';
import 'package:studafy_mobile/src/features/student/domain/work_and_grades.dart';

void main() {
  group('isOpenableNotificationRoute', () {
    test(
      'accepts filled-in assignment and grades links and the parent alert center',
      () {
        expect(
          isOpenableNotificationRoute('/courses/c-1/assignments/a-1'),
          isTrue,
        );
        expect(isOpenableNotificationRoute('/courses/c-1/grades'), isTrue);
        expect(isOpenableNotificationRoute('/parent/alerts'), isTrue);
        expect(isOpenableNotificationRoute('/classes/k-1/materials'), isTrue);
        expect(isOpenableNotificationRoute('/parent/student-ai'), isTrue);
        expect(isOpenableNotificationRoute('/parent/fees'), isTrue);
        expect(isOpenableNotificationRoute('/parent/fees/s-1'), isTrue);
      },
    );

    test('rejects placeholders, web-only pages and empty routes', () {
      expect(
        isOpenableNotificationRoute('/courses/{courseId}/grades'),
        isFalse,
      );
      expect(isOpenableNotificationRoute('/messages/c-1'), isFalse);
      expect(
        isOpenableNotificationRoute('/classes/{classId}/materials'),
        isFalse,
      );
      expect(isOpenableNotificationRoute('/parent/fees/{studentId}'), isFalse);
      expect(isOpenableNotificationRoute('/'), isFalse);
      expect(isOpenableNotificationRoute(''), isFalse);
      expect(isOpenableNotificationRoute(null), isFalse);
    });
  });

  group('notificationTargetFor', () {
    test("a parent's invoice or payment notice opens that child's fees", () {
      for (final type in ['FEE_INVOICE_ISSUED', 'FEE_PAYMENT_RECEIVED']) {
        final target = notificationTargetFor(
          type: type,
          metadata: {'route': '/parent/fees/s-1', 'student_id': 's-1'},
          role: ShellRole.parent,
        );
        expect(target.route, '/parent/fees/s-1', reason: type);
      }
    });

    test('a fee notice from an older server still opens the fees', () {
      expect(
        notificationTargetFor(
          type: 'FEE_INVOICE_ISSUED',
          metadata: {'route': '/', 'student_id': 's-1'},
          role: ShellRole.parent,
        ).route,
        '/parent/fees/s-1',
      );
      for (final type in ['FEE_PAYMENT_REMINDER', 'FEE_STATEMENT']) {
        expect(
          notificationTargetFor(type: type, metadata: const {}, role: ShellRole.parent).route,
          '/parent/fees',
          reason: type,
        );
      }
    });

    test('a fee notice opens nothing for a student', () {
      expect(
        notificationTargetFor(
          type: 'FEE_INVOICE_ISSUED',
          metadata: const {'route': '/'},
          role: ShellRole.student,
        ).isNone,
        isTrue,
      );
    });

    test('a student opens a new assignment', () {
      final target = notificationTargetFor(
        type: 'ASSIGNMENT_PUBLISHED',
        metadata: {'route': '/courses/c-1/assignments/a-1'},
        role: ShellRole.student,
      );
      expect(target.route, '/courses/c-1/assignments/a-1');
    });

    test(
      'a graded assignment without a usable link opens the assignment grades',
      () {
        for (final type in ['ASSIGNMENT_GRADED', 'GRADE_POSTED']) {
          final target = notificationTargetFor(
            type: type,
            metadata: const {},
            role: ShellRole.student,
          );
          expect(target.tabLabelKey, 'shell.tabs.workAndGrades', reason: type);
          expect(target.workSection, WorkAndGradesSection.grades, reason: type);
          expect(target.gradesTab, GradesTab.assignments, reason: type);
        }
      },
    );

    test('a new or due assignment without a usable link opens the assignments', () {
      for (final type in ['ASSIGNMENT_PUBLISHED', 'ASSIGNMENT_DUE_SOON']) {
        final target = notificationTargetFor(
          type: type,
          metadata: const {},
          role: ShellRole.student,
        );
        expect(target.tabLabelKey, 'shell.tabs.workAndGrades', reason: type);
        expect(
          target.workSection,
          WorkAndGradesSection.assignments,
          reason: type,
        );
        expect(target.gradesTab, isNull, reason: type);
      }
    });

    test("a student opens the new material's class materials", () {
      final target = notificationTargetFor(
        type: 'MATERIAL_PUBLISHED',
        metadata: {'route': '/classes/k-1/materials'},
        role: ShellRole.student,
      );
      expect(target.route, '/classes/k-1/materials');
    });

    test('a new material without a usable link lands on the Lessons tab', () {
      final target = notificationTargetFor(
        type: 'MATERIAL_PUBLISHED',
        metadata: const {},
        role: ShellRole.student,
      );
      expect(target.tabLabelKey, 'shell.tabs.lessons');
    });

    test(
      "released marks open that student's marks, for a student or a parent",
      () {
        for (final role in [ShellRole.student, ShellRole.parent]) {
          final target = notificationTargetFor(
            type: 'MARKS_RELEASED',
            metadata: {'route': '/students/st-1/marks'},
            role: role,
          );
          expect(target.route, '/students/st-1/marks', reason: role.name);
        }
      },
    );

    test(
      'released marks without a usable link land on the exam grades or Children',
      () {
        final student = notificationTargetFor(
          type: 'MARKS_RELEASED',
          metadata: {'route': '/students/{studentId}/marks'},
          role: ShellRole.student,
        );
        expect(student.tabLabelKey, 'shell.tabs.workAndGrades');
        expect(student.workSection, WorkAndGradesSection.grades);
        expect(student.gradesTab, GradesTab.exams);

        final parent = notificationTargetFor(
          type: 'MARKS_RELEASED',
          metadata: const {},
          role: ShellRole.parent,
        );
        expect(parent.tabLabelKey, 'shell.tabs.children');
        expect(parent.workSection, isNull);
      },
    );

    test('a link that opens a screen carries no Work & grades section', () {
      final target = notificationTargetFor(
        type: 'GRADE_POSTED',
        metadata: {'route': '/courses/c-1/grades'},
        role: ShellRole.student,
      );
      expect(target.route, '/courses/c-1/grades');
      expect(target.workSection, isNull);
      expect(target.gradesTab, isNull);
    });

    test("a parent's school-work notices open the Children tab", () {
      final target = notificationTargetFor(
        type: 'ASSIGNMENT_PUBLISHED',
        metadata: {'route': '/'},
        role: ShellRole.parent,
      );
      expect(target.tabLabelKey, 'shell.tabs.children');
    });

    test('attendance notices open the parent alert center', () {
      for (final type in ['ATTENDANCE_ALERT', 'ATTENDANCE_MARKED']) {
        final target = notificationTargetFor(
          type: type,
          metadata: const {},
          role: ShellRole.parent,
        );
        expect(target.route, '/parent/alerts', reason: type);
      }
    });

    test("a parent's Student AI notices open their Student AI screen", () {
      for (final type in ['AI_OPTIN_AVAILABLE', 'AI_OPTIN_CONFIRMED']) {
        for (final metadata in [
          {'route': '/parent/student-ai'},
          const <String, dynamic>{},
        ]) {
          final target = notificationTargetFor(
            type: type,
            metadata: metadata,
            role: ShellRole.parent,
          );
          expect(target.route, '/parent/student-ai', reason: '$type $metadata');
        }
      }
    });

    test("Student AI notices open nothing outside the parent's shell", () {
      for (final role in [
        ShellRole.student,
        ShellRole.teacher,
        ShellRole.viewer,
      ]) {
        final target = notificationTargetFor(
          type: 'AI_OPTIN_CONFIRMED',
          metadata: {'route': '/parent/student-ai'},
          role: role,
        );
        expect(target.isNone, isTrue, reason: '$role');
      }
    });

    test("the leadership's Student AI summary shows its text in place", () {
      final target = notificationTargetFor(
        type: 'AI_OPTIN_SUMMARY',
        metadata: {'route': '/'},
        role: ShellRole.teacher,
      );
      expect(target.isNone, isTrue);
    });

    test('a message opens the Messages tab for teachers and parents', () {
      for (final role in [ShellRole.teacher, ShellRole.parent]) {
        final target = notificationTargetFor(
          type: 'DIRECT_MESSAGE',
          metadata: {'route': '/messages/c-1'},
          role: role,
        );
        expect(target.tabLabelKey, 'shell.tabs.messages', reason: '$role');
      }
    });

    test('anything else shows its full text in place', () {
      final target = notificationTargetFor(
        type: 'LICENSE_EXPIRING',
        metadata: {'route': '/'},
        role: ShellRole.viewer,
      );
      expect(target.isNone, isTrue);
    });
  });
}
