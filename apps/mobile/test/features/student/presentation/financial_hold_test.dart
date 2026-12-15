import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:studafy_mobile/src/core/api/api_exception.dart';
import 'package:studafy_mobile/src/core/api/error_mapping_interceptor.dart';
import 'package:studafy_mobile/src/core/router/route_paths.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/shell/application/shell_providers.dart';
import 'package:studafy_mobile/src/features/student/application/academic_results_providers.dart';
import 'package:studafy_mobile/src/features/student/application/student_context_providers.dart';
import 'package:studafy_mobile/src/features/student/data/academic_results_client.dart';
import 'package:studafy_mobile/src/features/student/domain/financial_hold.dart';
import 'package:studafy_mobile/src/features/student/presentation/academic_results_screen.dart';
import 'package:studafy_mobile/src/features/student/presentation/certificate_detail_screen.dart';

import '../../../support/ensure_date_formatting.dart';
import '../../../support/wrap_with_localization.dart';

const _english =
    "Report cards are on hold. Please contact the school's finance office.";
const _arabic =
    'بطاقات التقارير محجوبة مؤقتًا. يُرجى التواصل مع قسم المالية في المدرسة.';

/// The problem body the API sends a student or parent while the financial hold covers report cards
/// (`assertReportCardsReleased`, apps/api/src/modules/finance/financial-hold/service.ts).
Map<String, Object?> _holdProblem(String path) => {
  'type': 'about:blank',
  'title': 'Forbidden',
  'status': 403,
  'detail':
      "Report cards are held until the outstanding fees are settled. Please contact the school's "
      'finance office.',
  'instance': path,
  'code': financialHoldReportCardsErrorCode,
  'request_id': '0b6f3c1e-6a8e-4c39-9d0e-2f7d8c1a9b10',
};

/// Answers every request with [status] and [body] as `application/problem+json`.
class _ProblemAdapter implements HttpClientAdapter {
  _ProblemAdapter(this.status, this.body);

  final int status;
  final Map<String, Object?> Function(String path) body;
  final List<String> paths = [];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    paths.add(options.path);
    return ResponseBody.fromString(
      jsonEncode(body(options.path)),
      status,
      headers: {
        Headers.contentTypeHeader: ['application/problem+json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// The real [AcademicResultsClient] on a [Dio] wired like `authenticatedDio`'s error mapping, so the
/// screen sees exactly the [DioException] production does.
AcademicResultsClient _client(_ProblemAdapter adapter) {
  final dio = Dio(BaseOptions(baseUrl: 'http://localhost'))
    ..httpClientAdapter = adapter
    ..interceptors.add(ErrorMappingInterceptor());
  return AcademicResultsClient(dio);
}

Future<void> _pump(
  WidgetTester tester, {
  required _ProblemAdapter adapter,
  required List<String> roles,
  required Widget home,
  Locale locale = const Locale('en'),
}) async {
  tester.view
    ..physicalSize = const Size(430, 1600)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  final router = GoRouter(
    routes: [
      GoRoute(path: '/', builder: (context, state) => home),
      GoRoute(
        path: RoutePaths.parentChildFees,
        builder: (context, state) =>
            Text('fees of ${state.pathParameters['studentId']}'),
      ),
    ],
  );
  addTearDown(router.dispose);

  await tester.pumpWidget(
    wrapWithLocalization(
      ProviderScope(
        overrides: [
          academicResultsClientProvider.overrideWithValue(_client(adapter)),
          currentStudentIdProvider.overrideWithValue('st-1'),
          sessionRolesProvider.overrideWithValue(roles),
        ],
        child: Builder(
          builder: (context) => MaterialApp.router(
            debugShowCheckedModeBanner: false,
            theme: AppTheme.light,
            locale: context.locale,
            supportedLocales: context.supportedLocales,
            localizationsDelegates: context.localizationDelegates,
            routerConfig: router,
          ),
        ),
      ),
      startLocale: locale,
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(ensureDateFormattingInitialized);

  group('results under a financial hold', () {
    testWidgets('a student reads the hold, not an error, and no fees button', (
      tester,
    ) async {
      final adapter = _ProblemAdapter(403, _holdProblem);
      await _pump(
        tester,
        adapter: adapter,
        roles: const ['STUDENT'],
        home: const AcademicResultsScreen(),
      );

      expect(adapter.paths, contains('/api/grading/students/st-1/results'));
      expect(find.byKey(const Key('financialHoldNotice')), findsOneWidget);
      expect(find.text('Report cards on hold'), findsOneWidget);
      expect(find.text(_english), findsOneWidget);
      expect(find.text("Couldn't load results."), findsNothing);
      expect(find.text('Try again'), findsNothing);
      expect(find.byKey(const Key('financialHoldViewFees')), findsNothing);
    });

    testWidgets("a parent is offered the child's fees", (tester) async {
      await _pump(
        tester,
        adapter: _ProblemAdapter(403, _holdProblem),
        roles: const ['PARENT'],
        home: const AcademicResultsScreen(
          studentId: 'st-1',
          studentName: 'Lina Haddad',
        ),
      );

      expect(find.text(_english), findsOneWidget);
      await tester.tap(find.byKey(const Key('financialHoldViewFees')));
      await tester.pumpAndSettle();

      expect(find.text('fees of st-1'), findsOneWidget);
    });

    testWidgets('in Arabic, right to left', (tester) async {
      await _pump(
        tester,
        adapter: _ProblemAdapter(403, _holdProblem),
        roles: const ['PARENT'],
        home: const AcademicResultsScreen(studentId: 'st-1'),
        locale: const Locale('ar'),
      );

      expect(find.text(_arabic), findsOneWidget);
      expect(find.text('عرض الرسوم'), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text(_arabic))),
        TextDirection.rtl,
      );
    });

    testWidgets('any other refusal still reads as an error to retry', (
      tester,
    ) async {
      await _pump(
        tester,
        adapter: _ProblemAdapter(
          403,
          (path) => {
            ..._holdProblem(path),
            'code': 'ACCESS_DENIED',
            'detail': 'Access denied',
          },
        ),
        roles: const ['PARENT'],
        home: const AcademicResultsScreen(studentId: 'st-1'),
      );

      expect(find.text("Couldn't load results."), findsOneWidget);
      expect(find.byKey(const Key('financialHoldNotice')), findsNothing);
    });

    testWidgets('a held certificate or report card says why', (tester) async {
      final adapter = _ProblemAdapter(403, _holdProblem);
      await _pump(
        tester,
        adapter: adapter,
        roles: const ['PARENT'],
        home: const CertificateDetailScreen(
          certificateId: 'cert-1',
          studentId: 'st-1',
        ),
      );

      expect(adapter.paths, contains('/api/grading/certificates/cert-1'));
      expect(find.text(_english), findsOneWidget);
      expect(find.byKey(const Key('financialHoldViewFees')), findsOneWidget);
      expect(find.text("Couldn't load this document."), findsNothing);
    });
  });

  test('only the hold code reads as a hold', () {
    DioException refusal(String code) {
      final requestOptions = RequestOptions(path: '/x');
      final response = Response<Object?>(
        requestOptions: requestOptions,
        statusCode: 403,
        data: {..._holdProblem('/x'), 'code': code},
      );
      return DioException(
        requestOptions: requestOptions,
        response: response,
        error: ApiException.fromResponse(response),
      );
    }

    expect(
      isFinancialHoldError(refusal(financialHoldReportCardsErrorCode)),
      isTrue,
    );
    expect(isFinancialHoldError(refusal('ACCESS_DENIED')), isFalse);
    expect(isFinancialHoldError(StateError('offline')), isFalse);
    expect(isFinancialHoldError(null), isFalse);
  });
}
