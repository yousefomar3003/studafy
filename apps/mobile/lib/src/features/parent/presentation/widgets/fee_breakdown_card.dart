import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../../design/tokens/app_radius_tokens.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../domain/family_finance.dart';
import 'fee_format.dart';

/// This year's fees by category — tuition, transport, books… — each with its amount and a bar
/// showing its share of the year, largest first (the server's order). Category names are the
/// school's own, shown as the school wrote them.
class FeeBreakdownCard extends StatelessWidget {
  const FeeBreakdownCard({required this.categories, super.key});

  final List<FeeCategoryTotal> categories;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final totals = <String, int>{};
    for (final category in categories) {
      totals.update(category.currency, (sum) => sum + category.amountMinor,
          ifAbsent: () => category.amountMinor);
    }

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.pie_chart_outline, size: 20, color: colorScheme.primary),
                const SizedBox(width: AppSpacing.space8),
                Text('parent.childDetail.finance.breakdown.title'.tr(),
                    style: textTheme.titleMedium),
              ],
            ),
            const SizedBox(height: AppSpacing.space8),
            for (final category in categories)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: AppSpacing.space4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(child: Text(category.label, style: textTheme.bodyMedium)),
                        const SizedBox(width: AppSpacing.space8),
                        Text(
                          context.formatFee(category.money),
                          style: textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.space4),
                    ClipRRect(
                      borderRadius: AppRadius.smRadius,
                      child: LinearProgressIndicator(
                        value: _share(category, totals[category.currency] ?? 0),
                        minHeight: 4,
                        backgroundColor: colorScheme.surfaceContainerHigh,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  static double _share(FeeCategoryTotal category, int total) =>
      total <= 0 ? 0 : (category.amountMinor / total).clamp(0, 1).toDouble();
}
