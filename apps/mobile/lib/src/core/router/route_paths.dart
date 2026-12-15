abstract final class RoutePaths {
  static const home = '/';
  static const login = '/login';

  /// The blocking forced-update screen. `forcedUpdateGuard` pins every route here while the
  /// running build is below the release floor served by `GET /api/mobile/config`.
  static const forcedUpdate = '/forced-update';

  /// The signed-in student's personal attendance history. Distinct from [attendance], which is
  /// a course-scoped notification deep link.
  static const studentAttendance = '/me/attendance';

  /// The signed-in student's upcoming-exams calendar.
  static const studentExams = '/me/exams';

  /// The signed-in student's Ask AI chat, grounded in their school's study materials.
  static const askAi = '/me/ask-ai';

  /// The signed-in student's AI-generated quiz player.
  static const quiz = '/me/quiz';

  /// The signed-in student's AI timed mock-exam experience. Distinct from [studentExams] (the
  /// student's calendar of real, teacher-scheduled exams) — this is the AI hub's "exam mode"
  /// feature.
  static const examMode = '/me/exam-mode';

  /// The signed-in student's AI-generated flashcard deck browser and review flow.
  static const flashcards = '/me/flashcards';

  /// The signed-in student's "Explain it simply": a topic from their materials, rewritten in plain
  /// language at the reading level they pick.
  static const explain = '/me/explain';

  /// The signed-in student's AI usage meter: remaining monthly budget, reset date, and the
  /// nearing-limit warning ahead of the quota hard stop. Reached by tapping the compact meter on
  /// the AI hub.
  static const aiUsage = '/me/ai/usage';

  /// The signed-in user's AI data-sharing consent: what is shared with the third-party model
  /// provider, and where consent is withdrawn (or granted). Reached from the AI hub's app bar.
  static const aiDataSharing = '/me/ai/data-sharing';

  /// The signed-in parent's attendance-alert center (opened on its Alerts tab). Not one of the
  /// server-templated deep links below — an `ATTENDANCE_ALERT` push carries no resolvable route
  /// of its own yet (its template is the course-scoped `/courses/{courseId}/attendance`, but the
  /// alert's metadata carries a student id, not a course id), so [PushService] routes that
  /// notification type here directly instead of reading `route` off the payload.
  static const parentAlerts = '/parent/alerts';

  /// Student AI for the signed-in parent's children at this school: opt in while the school's
  /// window is open, or see what was confirmed. The deep link of the `AI_OPTIN_AVAILABLE` and
  /// `AI_OPTIN_CONFIRMED` notifications.
  static const parentStudentAi = '/parent/student-ai';

  /// The family's fees: every linked child's tuition and the household total. Opened from the
  /// home's family fees card, and the deep link of the `FEE_PAYMENT_REMINDER` and
  /// `FEE_STATEMENT` notifications.
  static const parentFees = '/parent/fees';

  /// One child's fees: this year's tuition, fees by category, the payment plan, invoices and
  /// receipts. The deep link of the `FEE_INVOICE_ISSUED` and `FEE_PAYMENT_RECEIVED`
  /// notifications.
  static const parentChildFees = '/parent/fees/:studentId';

  /// [parentChildFees] for [studentId].
  static String parentChildFeesFor(String studentId) => '$parentFees/$studentId';

  /// The signed-in member of staff's own payslips: approved and paid months, newest first. Opened
  /// from Profile's "My payslips"; staff roles only (the API answers 403 to anyone else).
  static const myPayslips = '/me/payslips';

  /// One of the signed-in member of staff's payslips: earnings, deductions, net pay, the
  /// employer's contributions, and its PDF.
  static const myPayslipDetail = '/me/payslips/:payslipId';

  /// [myPayslipDetail] for [payslipId].
  static String myPayslipFor(String payslipId) => '$myPayslips/$payslipId';

  /// The signed-in user's notification inbox, opened from the app bar's bell — and where a
  /// tapped push lands when its own deep link is not one this app can open.
  static const notifications = '/notifications';

  // Notification deep-link destinations.
  // Paths match the route templates in packages/notification-templates/src/registry.ts.
  static const grades = '/courses/:courseId/grades';
  static const attendance = '/courses/:courseId/attendance';
  static const announcements = '/announcements';
  static const courseDetail = '/courses/:courseId';
  static const assignmentDetail = '/courses/:courseId/assignments/:assignmentId';

  /// One class's materials (a `MATERIAL_PUBLISHED` notice): the student's materials library
  /// narrowed to that class.
  static const classMaterials = '/classes/:classId/materials';

  /// One student's released marks (a `MARKS_RELEASED` notice): for the student themself, or for a
  /// parent, that child.
  static const studentMarks = '/students/:studentId/marks';
  static const discussionDetail =
      '/courses/:courseId/discussions/:discussionId';
  static const groupDetail = '/groups/:groupId';
  static const certificateDetail = '/certificates/:certificateId';
  static const supportTicket = '/support/tickets/:ticketId';
}
