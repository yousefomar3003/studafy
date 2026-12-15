import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../../design/tokens/app_radius_tokens.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/family_finance.dart';
import 'fee_format.dart';

/// One currency's tuition picture for a child: what is left to pay, how much of this year is
/// paid (a progress bar), the year's fees before and after discounts, what is overdue, the next
/// payment, and anything still owed from earlier years.
///
/// Built from `tuition_summary` when the server sends it, else from the plain totals an older
/// server sends (see [TuitionSummary.fromTotal]) — then only the balance and payments show.
class TuitionSummaryCard extends StatelessWidget {
  const TuitionSummaryCard({
    required this.summary,
    this.yearName,
    this.title,
    this.discountSources = const [],
    this.dataAsOf,
    super.key,
  });

  final TuitionSummary summary;

  /// The current academic year's name ("2026-2027"); null when the server did not say.
  final String? yearName;

  /// Replaces the "{year} fees" heading (the household total uses its own).
  final String? title;
  final List<DiscountSource> discountSources;
  final DateTime? dataAsOf;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final money = summary.money;
    final yearName = this.yearName;
    final overdue = summary.overdueMinor > 0;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.account_balance_wallet_outlined, size: 20, color: colorScheme.primary),
                const SizedBox(width: AppSpacing.space8),
                Expanded(
                  child: Text(
                    title ??
                        (yearName == null
                            ? 'parent.childDetail.finance.summary.title'.tr()
                            : 'parent.childDetail.finance.summary.titleYear'
                                .tr(namedArgs: {'year': context.isolateFee(yearName)})),
                    style: textTheme.titleMedium,
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.space12),
            Text(
              summary.isSettled
                  ? 'parent.childDetail.finance.balance.settled'.tr()
                  : 'parent.childDetail.finance.balance.due'.tr(
                      namedArgs: {
                        'amount': context.formatFee(money(summary.totalOutstandingMinor))
                      },
                    ),
              style: textTheme.titleLarge?.copyWith(
                fontWeight: FontWeight.w700,
                color: overdue ? colorScheme.error : null,
              ),
            ),
            if (summary.netMinor > 0) ...[
              const SizedBox(height: AppSpacing.space12),
              ClipRRect(
                borderRadius: AppRadius.smRadius,
                child: LinearProgressIndicator(
                  value: summary.paidFraction,
                  minHeight: 8,
                  backgroundColor: colorScheme.surfaceContainerHigh,
                  semanticsLabel: 'parent.childDetail.finance.summary.progress'
                      .tr(namedArgs: {'percent': percentOf(summary.paidFraction)}),
                ),
              ),
              const SizedBox(height: AppSpacing.space4),
              Text(
                'parent.childDetail.finance.summary.progress'
                    .tr(namedArgs: {'percent': percentOf(summary.paidFraction)}),
                style: textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
              ),
            ],
            const SizedBox(height: AppSpacing.space12),
            FeeAmountRow(
              labelKey: 'parent.childDetail.finance.summary.gross',
              value: context.formatFee(money(summary.grossMinor)),
            ),
            if (summary.discountMinor > 0) ...[
              FeeAmountRow(
                labelKey: 'parent.childDetail.finance.summary.discount',
                value: context.formatFee(money(summary.discountMinor)),
                color: colorScheme.primary,
              ),
              FeeAmountRow(
                labelKey: 'parent.childDetail.finance.summary.net',
                value: context.formatFee(money(summary.netMinor)),
              ),
            ],
            FeeAmountRow(
              labelKey: 'parent.childDetail.finance.summary.paid',
              value: context.formatFee(money(summary.paidMinor)),
            ),
            if (summary.previousBalanceMinor > 0) ...[
              FeeAmountRow(
                labelKey: 'parent.childDetail.finance.summary.outstanding',
                value: context.formatFee(money(summary.outstandingMinor)),
              ),
              FeeAmountRow(
                labelKey: 'parent.childDetail.finance.summary.previousBalance',
                value: context.formatFee(money(summary.previousBalanceMinor)),
              ),
            ],
            if (overdue)
              FeeAmountRow(
                labelKey: 'parent.childDetail.finance.summary.overdue',
                value: context.formatFee(money(summary.overdueMinor)),
                color: colorScheme.error,
                emphasize: true,
              ),
            if ((summary.nextDueDate, summary.nextDueMinor) case (final date?, final amount?))
              FeeAmountRow(
                labelKey: 'parent.childDetail.finance.summary.nextDue',
                value: 'parent.childDetail.finance.summary.nextDueValue'.tr(namedArgs: {
                  'amount': context.formatFee(money(amount)),
                  'date': context.formatFeeDate(date),
                }),
                emphasize: true,
              ),
            if (discountSources.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.space8),
              Wrap(
                spacing: AppSpacing.space8,
                runSpacing: AppSpacing.space8,
                children: [
                  for (final source in discountSources) _DiscountChip(source: source),
                ],
              ),
            ],
            if (dataAsOf case final asOf?) ...[
              const SizedBox(height: AppSpacing.space8),
              Text(
                'parent.childDetail.finance.balance.asOf'.tr(namedArgs: {
                  'date': MaterialLocalizations.of(context).formatMediumDate(asOf.toLocal()),
                }),
                style: textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// A label on the start side and an amount on the end side; flips with the reading direction.
class FeeAmountRow extends StatelessWidget {
  const FeeAmountRow({
    required this.labelKey,
    required this.value,
    this.color,
    this.emphasize = false,
    super.key,
  });

  final String labelKey;
  final String value;
  final Color? color;
  final bool emphasize;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.space4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Text(
              labelKey.tr(),
              style: textTheme.bodyMedium?.copyWith(color: color ?? colorScheme.onSurfaceVariant),
            ),
          ),
          const SizedBox(width: AppSpacing.space8),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: textTheme.bodyMedium?.copyWith(
                color: color,
                fontWeight: emphasize ? FontWeight.w700 : FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DiscountChip extends StatelessWidget {
  const _DiscountChip({required this.source});

  final DiscountSource source;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: colorScheme.secondaryContainer,
        borderRadius: AppRadius.smRadius,
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.space8,
          vertical: AppSpacing.space4,
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.local_offer_outlined, size: 14, color: colorScheme.onSecondaryContainer),
            const SizedBox(width: AppSpacing.space4),
            Text(
              discountLabel(context, source),
              style: textTheme.labelMedium?.copyWith(color: colorScheme.onSecondaryContainer),
            ),
          ],
        ),
      ),
    );
  }
}

/// "Sibling discount 10%", "Merit scholarship 25%", "Merit scholarship: 200.000 JOD".
String discountLabel(BuildContext context, DiscountSource source) {
  const base = 'parent.childDetail.finance.discounts';
  final percent = source.percentageLabel;
  switch (source.kind) {
    case DiscountSourceKind.sibling:
      return percent == null
          ? '$base.siblingPlain'.tr()
          : '$base.sibling'.tr(namedArgs: {'percent': percent});
    case DiscountSourceKind.scholarship:
      final name = source.name.isEmpty ? '$base.scholarshipPlain'.tr() : source.name;
      if (percent != null) {
        return '$base.scholarship'
            .tr(namedArgs: {'name': context.isolateFee(name), 'percent': percent});
      }
      final (amount, currency) = (source.amountMinor, source.currency);
      if (amount != null && currency != null) {
        return '$base.scholarshipAmount'.tr(namedArgs: {
          'name': context.isolateFee(name),
          'amount': context.formatFee(Money(amount, currency, source.minorUnit)),
        });
      }
      return name;
  }
}
