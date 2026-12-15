import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/router/route_paths.dart';
import '../../../../design/kit/kit.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../application/parent_providers.dart';
import '../../domain/family_finance.dart';
import 'fee_format.dart';
import 'fee_progress_lines.dart';
import 'parent_section_card.dart';

/// The selected child's fees on the parent home: what is left to pay, how much of this year is
/// paid, anything overdue and the next payment. Tapping it opens the child's fees screen. Its own
/// [familyFinanceProvider] watch, so a finance-service outage shows here alone and never blanks
/// the attendance or grades cards.
class ChildFeesCard extends ConsumerWidget {
  const ChildFeesCard({required this.studentId, super.key});

  final String studentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final finance = ref.watch(familyFinanceProvider);
    void open() => context.push(RoutePaths.parentChildFeesFor(studentId));
    final hasSection = finance.value?.sectionFor(studentId) != null;

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: hasSection ? open : null,
      child: ParentSectionCard(
        titleKey: 'parent.fees.title',
        icon: Icons.account_balance_wallet_outlined,
        accent: AppAccent.amber,
        trailing: hasSection ? FeeCardChevron(onPressed: open) : null,
        child: finance.when(
          loading: () => const ParentCardSkeleton(lineCount: 2),
          error: (_, _) => const ParentCardMessage(
            messageKey: 'parent.fees.error',
            icon: Icons.error_outline,
          ),
          data: (view) {
            if (view == null) {
              return const ParentCardMessage(
                messageKey: 'parent.fees.empty',
                icon: Icons.info_outline,
              );
            }
            final due = view.amountsDueFor(studentId);
            if (due.isEmpty) {
              return const ParentCardMessage(
                messageKey: 'parent.fees.settled',
                icon: Icons.check_circle_outline,
              );
            }
            final summaries = view.sectionFor(studentId)?.tuitionSummary ?? const [];
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final total in due) ...[
                  AppIconListTile(
                    icon: Icons.receipt_long_outlined,
                    accent: AppAccent.amber,
                    title: 'parent.fees.due'.tr(namedArgs: {'amount': _amount(context, total)}),
                  ),
                  if (_summaryIn(summaries, total.currency) case final summary?)
                    FeeProgressLines(summary: summary),
                ],
                if (view.dataAsOf case final asOf?) ...[
                  const SizedBox(height: AppSpacing.space4),
                  Text(
                    'parent.fees.asOf'.tr(namedArgs: {
                      'date': MaterialLocalizations.of(context).formatMediumDate(asOf.toLocal()),
                    }),
                    style: textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }

  static String _amount(BuildContext context, MoneyTotal total) =>
      context.formatFee(Money(total.outstandingMinor, total.currency, total.minorUnit));

  static TuitionSummary? _summaryIn(List<TuitionSummary> summaries, String currency) {
    for (final summary in summaries) {
      if (summary.currency == currency) return summary;
    }
    return null;
  }
}
