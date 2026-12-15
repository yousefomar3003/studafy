import 'package:dio/dio.dart';

import '../domain/own_payslip.dart';

/// Hand-written client for a member of staff's own payslips (OpenAPI tag "Finance", which is
/// excluded from codegen — see `features/parent/data/family_finance_client.dart`). The API decides
/// whose payslips they are from the session: there is no user id to send. It answers 403 to an
/// account holding no staff role, and 404 for a payslip that is not the caller's own or whose month
/// is still a draft. Wired on [authenticatedDio] by `ownPayslipsClientProvider`.
class OwnPayslipsClient {
  OwnPayslipsClient(this._dio);

  final Dio _dio;

  /// `GET /api/me/payslips` — approved and paid months, newest first.
  Future<List<OwnPayslipSummary>> fetchAll() async {
    final response = await _dio.get<Map<String, Object?>>('/api/me/payslips');
    return [
      for (final row
          in (response.data?['payslips'] as List<Object?>?) ??
              const <Object?>[])
        if (row is Map)
          OwnPayslipSummary.fromJson(Map<String, Object?>.from(row)),
    ];
  }

  /// `GET /api/me/payslips/{payslipId}` — one payslip in full.
  Future<OwnPayslip> fetch(String payslipId) async {
    final response = await _dio.get<Map<String, Object?>>(
      '/api/me/payslips/$payslipId',
    );
    return OwnPayslip.fromJson(response.data!);
  }

  /// The API path of a payslip's PDF (`GET /api/me/payslips/{payslipId}/pdf`), downloaded on the
  /// session's own [Dio] like a fee receipt (`receiptFileProvider`). The API prints it in the
  /// request's Accept-Language.
  static String pdfPath(String payslipId) => '/api/me/payslips/$payslipId/pdf';
}
