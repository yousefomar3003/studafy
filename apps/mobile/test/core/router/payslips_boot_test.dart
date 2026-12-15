import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/app.dart';
import 'package:studafy_mobile/src/core/di/app_providers.dart';
import 'package:studafy_mobile/src/core/router/route_paths.dart';
import 'package:studafy_mobile/src/features/account/application/own_payslips_providers.dart';
import 'package:studafy_mobile/src/features/account/data/own_payslips_client.dart';
import 'package:studafy_mobile/src/features/account/domain/own_payslip.dart';
import 'package:studafy_mobile/src/features/account/presentation/own_payslip_detail_screen.dart';
import 'package:studafy_mobile/src/features/account/presentation/own_payslips_screen.dart';

import '../../support/ensure_date_formatting.dart';
import '../../support/pump_studafy_app.dart';

class _Client implements OwnPayslipsClient {
  static const _summary = {
    'id': 'p-nov',
    'run_id': 'run-1',
    'period': '2026-11',
    'status': 'approved',
    'currency': 'JOD',
    'currency_minor_unit': 3,
    'gross_minor': 900000,
    'deductions_minor': 87655,
    'net_minor': 812345,
    'paid_on': null,
  };

  @override
  Future<List<OwnPayslipSummary>> fetchAll() async => [
    OwnPayslipSummary.fromJson(_summary),
  ];

  @override
  Future<OwnPayslip> fetch(String payslipId) async => OwnPayslip.fromJson({
    ..._summary,
    'id': payslipId,
    'employee_number': 'EMP-007',
    'staff_name': 'Rana Khalil',
    'days_in_period': 30,
    'days_paid': 30,
    'earnings': [
      {'code': 'basic', 'label': null, 'amount_minor': 900000},
    ],
    'deductions': [
      {'code': 'statutory', 'label': null, 'amount_minor': 87655},
    ],
    'employer_contributions': <Object?>[],
    'employer_minor': 0,
  });
}

/// The real app's router, signed in as a teacher: `/me/payslips` opens the list, and a row opens
/// `/me/payslips/{id}`. One `testWidgets` per file: see `auth_guard_boot_test.dart`.
void main() {
  setUpAll(ensureDateFormattingInitialized);

  testWidgets('a teacher reaches the payslip list and one payslip', (
    tester,
  ) async {
    await pumpStudafyApp(
      tester,
      session: await fakeAuthenticatedSession(roles: const ['INSTRUCTOR']),
      extraOverrides: [ownPayslipsClientProvider.overrideWithValue(_Client())],
    );

    final router = ProviderScope.containerOf(
      tester.element(find.byType(StudafyApp)),
    ).read(routerProvider);
    router.push(RoutePaths.myPayslips);
    await tester.pumpAndSettle();

    expect(find.byType(OwnPayslipsScreen), findsOneWidget);
    await tester.tap(find.byKey(const Key('ownPayslip_p-nov')));
    await tester.pumpAndSettle();

    expect(find.byType(OwnPayslipDetailScreen), findsOneWidget);
    expect(
      tester
          .widget<OwnPayslipDetailScreen>(find.byType(OwnPayslipDetailScreen))
          .payslipId,
      'p-nov',
    );
    expect(find.text('Basic salary'), findsOneWidget);
  });
}
