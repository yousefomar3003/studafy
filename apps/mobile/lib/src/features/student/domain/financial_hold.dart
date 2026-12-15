/// The school's financial hold on a student's report cards, as the API reports it.
library;

import 'package:dio/dio.dart';

import '../../../core/api/api_exception.dart';

/// The API's error code (403) for a student's results, report cards or certificates read by the
/// student or a parent while the school's financial hold covers report cards and the student owes
/// past its threshold. `ERROR_CODES.FINANCIAL_HOLD_REPORT_CARDS` in packages/constants; thrown by
/// `assertReportCardsReleased` in `apps/api/src/modules/finance/financial-hold/service.ts`.
const financialHoldReportCardsErrorCode = 'FINANCIAL_HOLD_REPORT_CARDS';

/// Whether [error] is the API holding back report cards over unpaid fees — as opposed to a failure
/// worth retrying, which the screens keep showing as their usual error.
bool isFinancialHoldError(Object? error) =>
    error is DioException &&
    error.apiError?.code == financialHoldReportCardsErrorCode;
