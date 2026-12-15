import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/auth/authenticated_dio.dart';
import '../data/own_payslips_client.dart';
import '../domain/own_payslip.dart';

/// [OwnPayslipsClient] on its own [authenticatedDio], as `ownStaffRecordClientProvider` is.
final ownPayslipsClientProvider = Provider<OwnPayslipsClient>((ref) {
  return OwnPayslipsClient(authenticatedDio(ref));
});

/// The signed-in member of staff's payslips (`GET /api/me/payslips`), newest month first.
final ownPayslipsProvider = FutureProvider.autoDispose<List<OwnPayslipSummary>>(
  (ref) {
    return ref.watch(ownPayslipsClientProvider).fetchAll();
  },
);

/// One of the signed-in member of staff's payslips (`GET /api/me/payslips/{payslipId}`).
final ownPayslipProvider = FutureProvider.autoDispose
    .family<OwnPayslip, String>((ref, payslipId) {
      return ref.watch(ownPayslipsClientProvider).fetch(payslipId);
    });
