import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/api_exception.dart';
import '../../../core/api/auth_interceptor.dart';
import '../../../core/api/error_mapping_interceptor.dart';
import '../../../core/api/generated/models/attendance_record.dart';
import '../../../core/api/generated/models/attendance_session.dart';
import '../../../core/api/generated/models/class.dart';
import '../../../core/api/generated/models/class_status.dart';
import '../../../core/auth/auth_providers.dart';
import '../../../core/di/app_providers.dart';
import '../data/attendance_office_client.dart';
import '../domain/attendance_office.dart';
import '../domain/daily_attendance.dart';

/// [AttendanceOfficeClient] on its own [Dio], wired identically to `createApiClient` — same base
/// URL, bearer injection (with 401 recovery) and [ErrorMappingInterceptor].
final attendanceOfficeClientProvider = Provider<AttendanceOfficeClient>((ref) {
  final baseUrl = ref.watch(networkConfigProvider).apiBaseUrl;
  final session = ref.watch(authSessionProvider);
  final dio = Dio(BaseOptions(baseUrl: baseUrl.toString()));
  dio.interceptors
    ..add(
      AuthInterceptor(
        () => session.tokenProvider,
        onUnauthorized: () =>
            ref.read(authNotifierProvider.notifier).handleAuthFailure(),
        onSchoolClosed: () =>
            ref.read(authNotifierProvider.notifier).handleSchoolClosed(),
        retryClient: dio,
      ),
    )
    ..add(ErrorMappingInterceptor());
  return AttendanceOfficeClient(dio);
});

// ---------------------------------------------------------------------------
// Date + term the Registers tab is looking at
// ---------------------------------------------------------------------------

/// The register date, today by default. Only past days and today are selectable.
class RegisterDateNotifier extends Notifier<DateTime> {
  @override
  DateTime build() => dateOnly(DateTime.now());

  void select(DateTime date) => state = dateOnly(date);
}

final registerDateProvider = NotifierProvider<RegisterDateNotifier, DateTime>(
  RegisterDateNotifier.new,
);

/// A term the user picked over the auto-selected one; null follows [pickCurrentTerm].
class PickedTermNotifier extends Notifier<String?> {
  @override
  String? build() => null;

  void select(String termId) => state = termId;
}

final pickedTermIdProvider = NotifierProvider<PickedTermNotifier, String?>(
  PickedTermNotifier.new,
);

/// The current academic year's terms and the term in view: the user's pick, else the term
/// containing today (else the next, else the last) — the web `useTermSelection` rule.
final officeTermSelectionProvider = FutureProvider<TermSelection>((ref) async {
  ref.watch(authStatusProvider);
  final client = ref.watch(attendanceOfficeClientProvider);
  final year = pickCurrentYear(await client.listAcademicYears());
  if (year == null) return const TermSelection(terms: [], term: null);

  final terms = (await client.listTerms(year.id))
    ..sort((a, b) => a.startsOn.compareTo(b.startsOn));
  final pickedId = ref.watch(pickedTermIdProvider);
  final picked = terms.where((term) => term.id == pickedId).firstOrNull;
  return TermSelection(
    terms: terms,
    term: picked ?? pickCurrentTerm(terms, DateTime.now()),
  );
});

// ---------------------------------------------------------------------------
// Registers list
// ---------------------------------------------------------------------------

/// Every daily register opened in the school on a date, keyed by class id.
final dailySessionsProvider =
    FutureProvider.family<Map<String, AttendanceSession>, DateTime>((
      ref,
      date,
    ) {
      return ref.watch(attendanceOfficeClientProvider).listDailySessions(date);
    });

/// Every non-cancelled class in [termId], by code.
final officeClassesProvider = FutureProvider.family<List<Class>, String>((
  ref,
  termId,
) async {
  final classes = await ref
      .watch(attendanceOfficeClientProvider)
      .listClasses(termId);
  return classes.where((c) => c.status != ClassStatus.cancelled).toList()
    ..sort((a, b) => a.code.compareTo(b.code));
});

/// One row per class in the term in view, with its register state on the chosen date. Empty when
/// the school has no year/term set up yet.
final officeRegistersProvider = FutureProvider<List<ClassRegisterSummary>>((
  ref,
) async {
  final date = ref.watch(registerDateProvider);
  final selection = await ref.watch(officeTermSelectionProvider.future);
  final term = selection.term;
  if (term == null) return const [];

  final classesFuture = ref.watch(officeClassesProvider(term.id).future);
  final sessionsFuture = ref.watch(dailySessionsProvider(date).future);
  final classes = await classesFuture;
  final sessions = await sessionsFuture;
  return [
    for (final classInfo in classes)
      ClassRegisterSummary(
        classInfo: classInfo,
        session: sessions[classInfo.id],
      ),
  ];
});

// ---------------------------------------------------------------------------
// One register
// ---------------------------------------------------------------------------

/// A class's student display names, best-effort: an empty map (rows fall back to a short id) when
/// the roster can't be read — see [AttendanceOfficeClient.listStudentNames].
final officeStudentNamesProvider =
    FutureProvider.family<Map<String, String>, String>((ref, classId) async {
      ref.watch(authStatusProvider);
      try {
        return await ref
            .watch(attendanceOfficeClientProvider)
            .listStudentNames(classId);
      } catch (_) {
        return const {};
      }
    });

final officeRosterProvider = FutureProvider.family<List<String>, String>((
  ref,
  classId,
) {
  return ref.watch(attendanceOfficeClientProvider).listRoster(classId);
});

final officeSessionRecordsProvider =
    FutureProvider.family<List<AttendanceRecord>, String>((ref, sessionId) {
      return ref
          .watch(attendanceOfficeClientProvider)
          .listSessionRecords(sessionId);
    });

/// Identifies one office register: a class on a date.
typedef OfficeRegisterScope = ({String classId, DateTime date});

/// The roster (sorted by name), the day's session and its records for one class.
final officeRegisterProvider =
    FutureProvider.family<OfficeRegister, OfficeRegisterScope>((
      ref,
      scope,
    ) async {
      final rosterFuture = ref.watch(
        officeRosterProvider(scope.classId).future,
      );
      final sessionsFuture = ref.watch(
        dailySessionsProvider(scope.date).future,
      );
      final namesFuture = ref.watch(
        officeStudentNamesProvider(scope.classId).future,
      );
      final roster = await rosterFuture;
      final session = (await sessionsFuture)[scope.classId];
      final names = await namesFuture;

      final records = session == null
          ? const <AttendanceRecord>[]
          : await ref.watch(officeSessionRecordsProvider(session.id).future);

      String sortKey(String id) => (names[id] ?? id).toLowerCase();
      return OfficeRegister(
        rosterStudentIds: [...roster]
          ..sort((a, b) => sortKey(a).compareTo(sortKey(b))),
        session: session,
        records: records,
      );
    });

// ---------------------------------------------------------------------------
// Daily attendance (000280): settings, the day's plan, section registers
// ---------------------------------------------------------------------------

/// `GET /api/attendance/settings`. A 403/404 (a role or server without the endpoint) reads as the
/// legacy per-subject, always-open behaviour so the per-subject screens keep working; any other
/// failure is an error.
final attendanceSettingsProvider = FutureProvider<AttendanceSettingsInfo>((
  ref,
) async {
  ref.watch(authStatusProvider);
  try {
    return await ref.watch(attendanceOfficeClientProvider).getSettings();
  } on DioException catch (error) {
    if (_isMissing(error)) return AttendanceSettingsInfo.legacy;
    rethrow;
  }
});

/// The school's local today: the server's, else the device's.
final schoolTodayProvider = Provider<DateTime>((ref) {
  return ref.watch(attendanceSettingsProvider).value?.today ??
      dateOnly(DateTime.now());
});

/// Which kind of register each grade takes on [date], whether the school is open, the daily
/// sections the caller may take, and (only for per-grade modes) each section's grade.
///
/// A purely per-subject day costs two small reads (settings, calendar) and never touches the
/// daily endpoints.
final attendanceDayProvider = FutureProvider.family<AttendanceDay, DateTime>((
  ref,
  date,
) async {
  final client = ref.watch(attendanceOfficeClientProvider);
  final settings = await ref.watch(attendanceSettingsProvider.future);

  SchoolCalendarDay? calendar;
  try {
    calendar = await client.getCalendarDay(date);
  } on DioException catch (error) {
    if (!_isMissing(error)) rethrow;
  }

  final defaultMode = calendar?.mode ?? settings.mode;
  final gradeModes = calendar?.gradeModes ?? settings.gradeModes;
  final usesDaily =
      defaultMode == AttendanceMode.daily ||
      gradeModes.values.contains(AttendanceMode.daily);
  if (!usesDaily) {
    return AttendanceDay(
      date: date,
      defaultMode: defaultMode,
      isSchoolDay: calendar?.isSchoolDay ?? true,
      schoolDaysEnforced: settings.schoolDaysEnforced,
      gradeModes: gradeModes,
    );
  }

  final sectionsFuture = client.listDaySections(date);
  // Only per-grade modes need a subject class's grade. Best-effort: a class whose grade is
  // unknown follows the school-wide mode.
  final gradesFuture = gradeModes.isEmpty
      ? Future.value(const <String, SectionGrade>{})
      : client.listSectionGrades().catchError(
          (Object _) => const <String, SectionGrade>{},
        );
  final sections = await sectionsFuture;
  final grades = await gradesFuture;
  return AttendanceDay(
    date: date,
    defaultMode: defaultMode,
    isSchoolDay: calendar?.isSchoolDay ?? sections.isSchoolDay,
    schoolDaysEnforced: settings.schoolDaysEnforced,
    gradeModes: gradeModes,
    dailySections: sections.sections,
    sectionGrades: grades,
    classModes: sections.classModes,
  );
});

/// The office's day list for the chosen date: closed, the per-subject class list (unchanged), or
/// daily sections and subject classes grouped by grade.
final officeDayProvider = FutureProvider<OfficeDayView>((ref) async {
  final date = ref.watch(registerDateProvider);
  final day = await ref.watch(attendanceDayProvider(date).future);
  if (day.isClosed) return const OfficeDayClosed();
  final classes = await ref.watch(officeRegistersProvider.future);
  if (!day.usesDaily) return OfficeDayPerSubject(classes);
  return OfficeDayGrouped(groupOfficeDay(day, classes));
});

final sectionRosterProvider =
    FutureProvider.family<List<RosterStudent>, String>((ref, sectionId) {
      ref.watch(authStatusProvider);
      return ref
          .watch(attendanceOfficeClientProvider)
          .listSectionRoster(sectionId);
    });

/// Identifies one daily register: a section on a date.
typedef SectionRegisterScope = ({String sectionId, DateTime date});

final dailyRegisterProvider =
    FutureProvider.family<DailyRegister?, SectionRegisterScope>((ref, scope) {
      return ref
          .watch(attendanceOfficeClientProvider)
          .findDailyRegister(sectionId: scope.sectionId, date: scope.date);
    });

final dailyRegisterRecordsProvider =
    FutureProvider.family<List<AttendanceRecord>, String>((ref, registerId) {
      return ref
          .watch(attendanceOfficeClientProvider)
          .listDailyRegisterRecords(registerId);
    });

/// The roster, the day's register and its records for one section.
final sectionRegisterProvider =
    FutureProvider.family<SectionRegisterData, SectionRegisterScope>((
      ref,
      scope,
    ) async {
      final rosterFuture = ref.watch(
        sectionRosterProvider(scope.sectionId).future,
      );
      final registerFuture = ref.watch(dailyRegisterProvider(scope).future);
      final roster = await rosterFuture;
      final register = await registerFuture;
      final records = register == null
          ? const <AttendanceRecord>[]
          : await ref.watch(dailyRegisterRecordsProvider(register.id).future);
      return SectionRegisterData(
        roster: roster,
        register: register,
        records: records,
      );
    });

bool _isMissing(DioException error) {
  final status = error.apiError?.status ?? error.response?.statusCode;
  return status == 403 || status == 404;
}
