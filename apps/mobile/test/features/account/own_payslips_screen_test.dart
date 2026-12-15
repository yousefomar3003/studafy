import 'package:dio/dio.dart';
import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:studafy_mobile/src/core/router/route_paths.dart';
import 'package:studafy_mobile/src/design/theme/app_theme.dart';
import 'package:studafy_mobile/src/features/account/application/own_payslips_providers.dart';
import 'package:studafy_mobile/src/features/account/data/own_payslips_client.dart';
import 'package:studafy_mobile/src/features/account/domain/own_payslip.dart';
import 'package:studafy_mobile/src/features/account/presentation/own_payslip_detail_screen.dart';
import 'package:studafy_mobile/src/features/account/presentation/own_payslip_pdf_screen.dart';
import 'package:studafy_mobile/src/features/account/presentation/own_payslips_screen.dart';
import 'package:studafy_mobile/src/features/parent/application/receipt_viewer_providers.dart';

import '../../support/ensure_date_formatting.dart';
import '../../support/wrap_with_localization.dart';

/// A payslip row exactly as `GET /api/me/payslips` sends it (`FinancePayrollOwnPayslipSummary`).
Map<String, Object?> _summary({
  String id = 'p-nov',
  String period = '2026-11',
  String status = 'paid',
  int net = 812345,
  String? paidOn = '2026-11-28',
}) => {
  'id': id,
  'run_id': 'run-$period',
  'period': period,
  'status': status,
  'currency': 'JOD',
  'currency_minor_unit': 3,
  'gross_minor': 900000,
  'deductions_minor': 87655,
  'net_minor': net,
  'paid_on': paidOn,
};

/// `GET /api/me/payslips/{payslipId}` (`FinancePayrollOwnPayslip`): a part month, a school-named
/// allowance, social security and income tax taken off, and the school's own contribution.
Map<String, Object?> _detail() => {
  'id': 'p-nov',
  'run_id': 'run-2026-11',
  'profile_id': 'prof-1',
  'user_id': 'user-1',
  'employee_number': 'EMP-007',
  'staff_name': 'Rana Khalil',
  'nationality': 'JO',
  'bank_name': 'Arab Bank',
  'iban': 'JO94CBJO0010000000000131000302',
  'days_in_period': 30,
  'days_paid': 25,
  'days_paid_overridden': false,
  'adjustments': <Object?>[],
  'earnings': [
    {'code': 'basic', 'label': null, 'amount_minor': 750000},
    {'code': 'housing', 'label': null, 'amount_minor': 100000},
    {'code': 'other', 'label': 'Head of department', 'amount_minor': 50000},
  ],
  'deductions': [
    {
      'code': 'statutory',
      'label': null,
      'amount_minor': 67500,
      'ledger': 'statutory',
      'rule_id': 'ssc-employee',
      'base_minor': 900000,
    },
    {
      'code': 'income_tax',
      'label': null,
      'amount_minor': 20155,
      'ledger': 'tax',
    },
  ],
  'employer_contributions': [
    {
      'code': 'statutory',
      'label': null,
      'amount_minor': 128250,
      'ledger': 'statutory',
    },
  ],
  'insurable_minor': 900000,
  'gross_minor': 900000,
  'deductions_minor': 87655,
  'net_minor': 812345,
  'employer_minor': 128250,
  'period': '2026-11',
  'status': 'paid',
  'currency': 'JOD',
  'currency_minor_unit': 3,
  'paid_on': '2026-11-28',
};

class _FakePayslipsClient implements OwnPayslipsClient {
  _FakePayslipsClient({this.list = const [], this.detail});

  final List<Map<String, Object?>> list;
  final Map<String, Object?>? detail;
  final List<String> fetched = [];

  @override
  Future<List<OwnPayslipSummary>> fetchAll() async => [
    for (final row in list) OwnPayslipSummary.fromJson(row),
  ];

  @override
  Future<OwnPayslip> fetch(String payslipId) async {
    fetched.add(payslipId);
    final body = detail;
    if (body == null) throw StateError('no payslip $payslipId');
    return OwnPayslip.fromJson(body);
  }
}

/// The two payslip routes on their own router, as `app_router.dart` declares them.
Future<void> _pump(
  WidgetTester tester,
  OwnPayslipsClient client, {
  String initialLocation = RoutePaths.myPayslips,
  String language = 'en',
  List<Override> extraOverrides = const [],
}) async {
  tester.view
    ..physicalSize = const Size(430, 1800)
    ..devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  final router = GoRouter(
    initialLocation: initialLocation,
    routes: [
      GoRoute(
        path: RoutePaths.myPayslips,
        builder: (context, state) => const OwnPayslipsScreen(),
      ),
      GoRoute(
        path: RoutePaths.myPayslipDetail,
        builder: (context, state) => OwnPayslipDetailScreen(
          payslipId: state.pathParameters['payslipId']!,
        ),
      ),
    ],
  );
  addTearDown(router.dispose);

  await tester.pumpWidget(
    wrapWithLocalization(
      ProviderScope(
        overrides: [
          ownPayslipsClientProvider.overrideWithValue(client),
          ...extraOverrides,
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
      startLocale: Locale(language),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(ensureDateFormattingInitialized);

  group('My payslips list', () {
    testWidgets('shows each month with its net pay and status, newest first', (
      tester,
    ) async {
      await _pump(
        tester,
        _FakePayslipsClient(
          list: [
            _summary(),
            _summary(
              id: 'p-oct',
              period: '2026-10',
              status: 'approved',
              net: 790000,
              paidOn: null,
            ),
          ],
        ),
      );

      expect(find.text('My payslips'), findsOneWidget);
      expect(find.text('November 2026'), findsOneWidget);
      expect(find.text('October 2026'), findsOneWidget);
      expect(find.textContaining('Net pay 812.345 JOD'), findsOneWidget);
      expect(find.textContaining('Paid on Nov 28, 2026'), findsOneWidget);
      expect(find.text('Net pay 790.000 JOD'), findsOneWidget);
      expect(find.text('Paid'), findsOneWidget);
      expect(find.text('Approved'), findsOneWidget);
      expect(
        tester.getTopLeft(find.text('November 2026')).dy,
        lessThan(tester.getTopLeft(find.text('October 2026')).dy),
      );
      expect(find.byKey(const Key('ownPayslipsEmpty')), findsNothing);
    });

    testWidgets('says so when there are no payslips yet', (tester) async {
      await _pump(tester, _FakePayslipsClient());

      expect(find.byKey(const Key('ownPayslipsEmpty')), findsOneWidget);
      expect(
        find.text(
          "No payslips yet. They appear here once finance approves a month's payroll.",
        ),
        findsOneWidget,
      );
    });

    testWidgets('the empty state in Arabic, right to left', (tester) async {
      await _pump(tester, _FakePayslipsClient(), language: 'ar');

      expect(find.text('قسائم راتبي'), findsOneWidget);
      expect(
        find.text(
          'لا توجد قسائم بعد. تظهر هنا بعد أن يعتمد قسم المالية رواتب الشهر.',
        ),
        findsOneWidget,
      );
      expect(
        Directionality.of(tester.element(find.text('قسائم راتبي'))),
        TextDirection.rtl,
      );
    });

    testWidgets('in Arabic, right to left', (tester) async {
      await _pump(
        tester,
        _FakePayslipsClient(list: [_summary()]),
        language: 'ar',
      );

      final month = DateFormat.yMMMM('ar').format(DateTime(2026, 11));
      expect(find.text(month), findsOneWidget);
      expect(find.textContaining('صافي الراتب 812.345 د.أ'), findsOneWidget);
      expect(find.text('مدفوعة'), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text(month))),
        TextDirection.rtl,
      );
    });

    testWidgets('a load failure offers a retry', (tester) async {
      await _pump(tester, _ThrowingClient());

      expect(find.text("Couldn't load your payslips."), findsOneWidget);
      expect(find.text('Try again'), findsOneWidget);
    });

    testWidgets('a row opens that payslip', (tester) async {
      final client = _FakePayslipsClient(list: [_summary()], detail: _detail());
      await _pump(tester, client);

      await tester.tap(find.text('November 2026'));
      await tester.pumpAndSettle();

      expect(client.fetched, ['p-nov']);
      expect(find.byType(OwnPayslipDetailScreen), findsOneWidget);
      expect(find.byKey(const Key('ownPayslipNet')), findsOneWidget);
    });
  });

  group('one payslip', () {
    testWidgets(
      'shows earnings, deductions, net pay, and the school contributions apart',
      (tester) async {
        await _pump(
          tester,
          _FakePayslipsClient(detail: _detail()),
          initialLocation: RoutePaths.myPayslipFor('p-nov'),
        );

        expect(find.text('November 2026'), findsOneWidget);
        expect(
          tester.widget<Text>(find.byKey(const Key('ownPayslipNet'))).data,
          '812.345 JOD',
        );
        expect(find.text('Paid'), findsOneWidget);
        expect(find.text('Rana Khalil'), findsOneWidget);
        expect(find.text('Employee number EMP-007'), findsOneWidget);
        expect(find.text('Paid for 25 of 30 days'), findsOneWidget);

        final earnings = find.byKey(const Key('ownPayslipEarnings'));
        for (final text in [
          'Basic salary',
          '750.000 JOD',
          'Housing allowance',
          '100.000 JOD',
          // The school's own name for an allowance wins over the code's.
          'Head of department',
          'Gross pay',
          '900.000 JOD',
        ]) {
          expect(
            find.descendant(of: earnings, matching: find.text(text)),
            findsOneWidget,
            reason: text,
          );
        }

        final deductions = find.byKey(const Key('ownPayslipDeductions'));
        for (final text in [
          'Social security',
          '67.500 JOD',
          'Income tax',
          '20.155 JOD',
          'Total deductions',
          '87.655 JOD',
        ]) {
          expect(
            find.descendant(of: deductions, matching: find.text(text)),
            findsOneWidget,
            reason: text,
          );
        }

        final employer = find.byKey(const Key('ownPayslipEmployer'));
        expect(
          find.descendant(
            of: employer,
            matching: find.text('Paid by the school'),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(of: employer, matching: find.text('Social security')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: employer, matching: find.text('128.250 JOD')),
          findsNWidgets(2),
        );
        expect(find.byKey(const Key('ownPayslipViewPdf')), findsOneWidget);
      },
    );

    testWidgets('in Arabic, right to left', (tester) async {
      await _pump(
        tester,
        _FakePayslipsClient(detail: _detail()),
        initialLocation: RoutePaths.myPayslipFor('p-nov'),
        language: 'ar',
      );

      expect(
        tester.widget<Text>(find.byKey(const Key('ownPayslipNet'))).data,
        '812.345 د.أ',
      );
      for (final text in [
        'صافي الراتب',
        'الاستحقاقات',
        'الراتب الأساسي',
        'بدل سكن',
        'إجمالي الراتب',
        'الاقتطاعات',
        'ضريبة الدخل',
        'مجموع الاقتطاعات',
        'تدفعه المدرسة',
        'مجموع ما تدفعه المدرسة',
        'الأيام المدفوعة: 25 من 30',
        'عرض ملف PDF',
      ]) {
        expect(find.text(text), findsOneWidget, reason: text);
      }
      expect(find.text('الضمان الاجتماعي'), findsNWidgets(2));
      expect(
        Directionality.of(tester.element(find.text('صافي الراتب'))),
        TextDirection.rtl,
      );
    });

    testWidgets('a month with no employer contributions has no such section', (
      tester,
    ) async {
      final body = _detail()
        ..['employer_contributions'] = <Object?>[]
        ..['employer_minor'] = 0
        ..['deductions'] = <Object?>[]
        ..['deductions_minor'] = 0
        ..['days_paid'] = 30;
      await _pump(
        tester,
        _FakePayslipsClient(detail: body),
        initialLocation: RoutePaths.myPayslipFor('p-nov'),
      );

      expect(find.byKey(const Key('ownPayslipEmployer')), findsNothing);
      expect(find.text('No deductions this month.'), findsOneWidget);
      expect(find.textContaining('Paid for'), findsNothing);
    });

    testWidgets('a payslip that cannot be loaded says so', (tester) async {
      await _pump(
        tester,
        _FakePayslipsClient(),
        initialLocation: RoutePaths.myPayslipFor('p-missing'),
      );

      expect(find.text("Couldn't load this payslip."), findsOneWidget);
      expect(find.text('Try again'), findsOneWidget);
    });

    testWidgets(
      'View PDF downloads the payslip in the app language on the session Dio',
      (tester) async {
        final requests = <RequestOptions>[];
        final dio = Dio(BaseOptions(baseUrl: 'http://localhost'))
          ..interceptors.add(
            InterceptorsWrapper(
              onRequest: (options, handler) {
                requests.add(options);
                handler.reject(
                  DioException(
                    requestOptions: options,
                    type: DioExceptionType.connectionError,
                  ),
                );
              },
            ),
          );
        await _pump(
          tester,
          _FakePayslipsClient(detail: _detail()),
          initialLocation: RoutePaths.myPayslipFor('p-nov'),
          extraOverrides: [receiptBytesDioProvider.overrideWithValue(dio)],
        );

        await tester.tap(find.byKey(const Key('ownPayslipViewPdf')));
        await tester.pumpAndSettle();

        expect(find.byType(OwnPayslipPdfScreen), findsOneWidget);
        expect(find.text('Payslip · November 2026'), findsOneWidget);
        // Riverpod may retry a failed download; every attempt is the same request.
        expect(requests, isNotEmpty);
        for (final request in requests) {
          expect(request.path, '/api/me/payslips/p-nov/pdf');
          expect(request.headers['Accept-Language'], 'en');
        }
        // Nothing to share until the file is in.
        expect(
          tester
              .widget<IconButton>(find.byKey(const Key('ownPayslipShare')))
              .onPressed,
          isNull,
        );
        expect(
          find.text(
            "Couldn't download the payslip. Check your connection and try again.",
          ),
          findsOneWidget,
        );
      },
    );
  });

  test('reads a month the API sends, and nothing else', () {
    expect(payslipMonth('2026-11'), DateTime(2026, 11));
    expect(payslipMonth('2026-13'), isNull);
    expect(payslipMonth('November'), isNull);
    expect(PayslipStatus.parse('paid'), PayslipStatus.paid);
    expect(PayslipStatus.parse('approved'), PayslipStatus.approved);
  });
}

class _ThrowingClient implements OwnPayslipsClient {
  @override
  Future<List<OwnPayslipSummary>> fetchAll() async =>
      throw StateError('offline');

  @override
  Future<OwnPayslip> fetch(String payslipId) async =>
      throw StateError('offline');
}
