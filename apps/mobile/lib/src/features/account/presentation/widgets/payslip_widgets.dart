import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/widgets.dart';

import '../../../student/presentation/widgets/status_pill.dart';
import '../../domain/own_payslip.dart';

/// A [StatusPill] for where a payroll month stands: paid reads as success; approved (owed, not yet
/// transferred) stays neutral.
class PayslipStatusPill extends StatelessWidget {
  const PayslipStatusPill({required this.status, super.key});

  final PayslipStatus status;

  @override
  Widget build(BuildContext context) {
    return StatusPill(
      label: 'account.payslips.status.${status.name}'.tr(),
      tone: status == PayslipStatus.paid
          ? StatusPillTone.success
          : StatusPillTone.neutral,
    );
  }
}

extension PayslipFormat on BuildContext {
  /// `2026-11` as the month's name in the app's language ("November 2026", "نوفمبر 2026"); the raw
  /// period when it is malformed.
  String payslipMonthLabel(String period) {
    final month = payslipMonth(period);
    return month == null
        ? period
        : DateFormat.yMMMM(locale.toString()).format(month);
  }

  /// What a pay item is called: the school's own label when it wrote one, else the reader's
  /// language's name for its code, else the code itself (one a newer server added).
  String payslipItemLabel(PayslipItem item) {
    final label = item.label?.trim();
    if (label != null && label.isNotEmpty) return label;
    final key = 'account.payslips.codes.${item.code}';
    return key.trExists() ? key.tr() : item.code;
  }
}
