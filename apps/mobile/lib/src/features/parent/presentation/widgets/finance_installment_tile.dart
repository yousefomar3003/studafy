import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/family_finance.dart';
import 'fee_format.dart';
import 'installment_status_pill.dart';

/// One payment-plan instalment row: which instalment of its invoice it is ("Instalment 2 of 3",
/// when the server says), its due date, what is paid of it, and the [InstallmentStatusPill] the
/// server computed (overdue as soon as it is past due and still owed). [planSize] is how many
/// instalments its invoice's plan has, for the "of 3".
///
/// Drawn as one step of a vertical timeline: a status-coloured dot, joined to the next step by a
/// line to the steps before ([isFirst] false) and after ([isLast] false).
class FinanceInstallmentTile extends StatelessWidget {
  const FinanceInstallmentTile({
    required this.installment,
    this.planSize,
    this.isFirst = true,
    this.isLast = true,
    super.key,
  });

  final FamilyInstallment installment;
  final int? planSize;
  final bool isFirst;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final sequence = installment.sequence;
    final planSize = this.planSize;
    final dueText = 'parent.childDetail.finance.installments.due'
        .tr(namedArgs: {'date': context.formatFeeDate(installment.dueDate)});
    final dotColor = switch (installment.status) {
      InstallmentStatus.paid => colorScheme.primary,
      InstallmentStatus.overdue => colorScheme.error,
      InstallmentStatus.partiallyPaid => colorScheme.tertiary,
      InstallmentStatus.pending => colorScheme.outline,
    };

    final line = colorScheme.outlineVariant;

    return Stack(
      children: [
        // The line joining this step to the ones before and after it.
        if (!(isFirst && isLast))
          PositionedDirectional(
            start: 9,
            top: isFirst ? _dotTop : 0,
            bottom: isLast ? null : 0,
            height: isLast ? _dotTop : null,
            child: SizedBox(width: 2, child: ColoredBox(color: line)),
          ),
        PositionedDirectional(
          start: 4,
          top: _dotTop - 6,
          child: Container(
            width: 12,
            height: 12,
            decoration: BoxDecoration(color: dotColor, shape: BoxShape.circle),
          ),
        ),
        Padding(
          padding: const EdgeInsetsDirectional.only(
            start: 28,
            top: AppSpacing.space8,
            bottom: AppSpacing.space8,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      sequence != null && planSize != null
                          ? 'parent.childDetail.finance.installments.instalment'
                              .tr(namedArgs: {'n': '$sequence', 'count': '$planSize'})
                          : dueText,
                      style: textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
                    ),
                  ),
                  InstallmentStatusPill(status: installment.status),
                ],
              ),
              if (sequence != null && planSize != null) ...[
                const SizedBox(height: AppSpacing.space4),
                Text(
                  dueText,
                  style: textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
                ),
              ],
              const SizedBox(height: AppSpacing.space4),
              Text(
                _amountText(context),
                style: textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
              ),
            ],
          ),
        ),
      ],
    );
  }

  /// Where the step's dot is centred, from the top of the row (level with its title).
  static const double _dotTop = 20;

  String _amountText(BuildContext context) {
    final total = installment.totalMinor;
    final paid = installment.paidMinor;
    String fmt(int minor) =>
        context.formatFee(Money(minor, installment.currency, installment.minorUnit));
    if (installment.status == InstallmentStatus.paid) {
      return 'parent.childDetail.finance.installments.totalPaid'.tr(namedArgs: {
        'amount': total == null ? installment.totalLabel : fmt(total),
      });
    }
    if (total != null && paid != null && paid > 0) {
      return 'parent.childDetail.finance.installments.paidOfTotal'
          .tr(namedArgs: {'paid': fmt(paid), 'total': fmt(total)});
    }
    final outstanding = installment.outstandingMinor;
    return 'parent.childDetail.finance.installments.outstandingOfTotal'.tr(namedArgs: {
      'outstanding': outstanding == null ? installment.outstandingLabel : fmt(outstanding),
      'total': total == null ? installment.totalLabel : fmt(total),
    });
  }
}
