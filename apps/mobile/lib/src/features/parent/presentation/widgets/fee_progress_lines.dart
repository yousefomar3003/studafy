import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../../design/tokens/app_radius_tokens.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/family_finance.dart';
import 'fee_format.dart';

/// The compact lines a fees card shows under its headline for one currency: a paid-so-far bar,
/// what is overdue, and the next payment. Draws nothing for a currency with nothing billed.
class FeeProgressLines extends StatelessWidget {
  const FeeProgressLines({required this.summary, super.key});

  final TuitionSummary summary;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final money = summary.money;
    final muted = textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (summary.netMinor > 0) ...[
          const SizedBox(height: AppSpacing.space8),
          ClipRRect(
            borderRadius: AppRadius.smRadius,
            child: LinearProgressIndicator(
              value: summary.paidFraction,
              minHeight: 6,
              backgroundColor: colorScheme.surfaceContainerHigh,
            ),
          ),
          const SizedBox(height: AppSpacing.space4),
          Text(
            'parent.fees.household.paidOf'.tr(namedArgs: {
              'paid': context.formatFee(money(summary.paidMinor)),
              'total': context.formatFee(money(summary.netMinor)),
            }),
            style: muted,
          ),
        ],
        if (summary.overdueMinor > 0) ...[
          const SizedBox(height: AppSpacing.space4),
          Text(
            'parent.fees.overdue'
                .tr(namedArgs: {'amount': context.formatFee(money(summary.overdueMinor))}),
            style: textTheme.bodySmall?.copyWith(
              color: colorScheme.error,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
        if ((summary.nextDueDate, summary.nextDueMinor) case (final date?, final amount?)) ...[
          const SizedBox(height: AppSpacing.space4),
          Text(
            'parent.fees.nextDue'.tr(namedArgs: {
              'amount': context.formatFee(money(amount)),
              'date': context.formatFeeDate(date),
            }),
            style: muted,
          ),
        ],
      ],
    );
  }
}

/// The "See fees" chevron a tappable fees card carries in its header.
class FeeCardChevron extends StatelessWidget {
  const FeeCardChevron({required this.onPressed, super.key});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      onPressed: onPressed,
      tooltip: 'parent.fees.seeDetails'.tr(),
      visualDensity: VisualDensity.compact,
      // Mirrors itself in Arabic.
      icon: const Icon(Icons.chevron_right),
    );
  }
}
