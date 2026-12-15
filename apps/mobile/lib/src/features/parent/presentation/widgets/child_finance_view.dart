import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../design/layout/bottom_inset_padding.dart';
import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../application/parent_providers.dart';
import '../../domain/family_finance.dart';
import 'child_detail_placeholders.dart';
import 'finance_installment_tile.dart';
import 'finance_invoice_tile.dart';
import 'finance_receipt_tile.dart';
import 'fee_breakdown_card.dart';
import 'finance_student_ai_tile.dart';
import 'tuition_summary_card.dart';

/// The Finance tab of `ChildDetailScreen`, and the body of the child's fees screen: this year's
/// tuition (what is left, how much is paid, discounts, overdue, next payment, previous years'
/// balance), the fees by category, the payment-plan timeline, invoices with their lines, payment
/// receipts and the Student AI line (when opted in), drawn from the same
/// household [familyFinanceProvider] the parent home's `ChildFeesCard` watches — so a
/// finance-service outage (the endpoint can 429/503) shows here with its own retry, never blanking
/// the other tabs. Read-only per architecture: nothing on this tab writes anything back.
class ChildFinanceView extends ConsumerWidget {
  const ChildFinanceView({required this.studentId, super.key});

  final String studentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final finance = ref.watch(familyFinanceProvider);

    return RefreshIndicator(
      onRefresh: () async => ref.invalidate(familyFinanceProvider),
      child: finance.when(
        loading: () => const ChildDetailSkeleton(),
        error: (_, _) => const ChildDetailMessage(
          messageKey: 'parent.childDetail.finance.error',
          icon: Icons.error_outline,
        ),
        data: (view) {
          final section = view?.sectionFor(studentId);
          if (view == null || section == null || section.isEmpty) {
            return const ChildDetailMessage(
              messageKey: 'parent.childDetail.finance.empty',
              icon: Icons.info_outline,
            );
          }
          return ListView(
            padding: const EdgeInsets.all(AppSpacing.space16).withBottomInset(context),
            physics: const AlwaysScrollableScrollPhysics(),
            children: _children(context, view, section),
          );
        },
      ),
    );
  }

  List<Widget> _children(
    BuildContext context,
    FamilyFinanceView view,
    FamilyStudentFinance section,
  ) {
    const gap = SizedBox(height: AppSpacing.space16);
    final summaries = [
      for (final summary in section.tuitionSummary)
        if (summary.grossMinor != 0 || summary.paidMinor != 0 || summary.totalOutstandingMinor != 0)
          summary,
    ];
    final timeline = section.timeline;
    final planSizes = <String, int>{};
    for (final row in timeline) {
      if (row.invoiceDocname case final docname?) {
        planSizes.update(docname, (n) => n + 1, ifAbsent: () => 1);
      }
    }
    // This year's invoices first, then what is still carried from earlier years.
    final invoices = [
      ...section.invoices.where((invoice) => !invoice.isPreviousBalance),
      ...section.invoices.where((invoice) => invoice.isPreviousBalance),
    ];

    return [
      if (summaries.isEmpty)
        _SettledCard(dataAsOf: view.dataAsOf)
      else
        for (final (index, summary) in summaries.indexed) ...[
          if (index > 0) const SizedBox(height: AppSpacing.space12),
          TuitionSummaryCard(
            summary: summary,
            yearName: view.currentYear?.nameFor(context.locale.languageCode),
            discountSources: index == 0 ? section.discountSources : const [],
            dataAsOf: index == summaries.length - 1 ? view.dataAsOf : null,
          ),
        ],
      gap,
      if (section.feeBreakdown.isNotEmpty) ...[
        FeeBreakdownCard(categories: section.feeBreakdown),
        gap,
      ],
      _FinanceSection(
        titleKey: 'parent.childDetail.finance.installments.planTitle',
        emptyKey: 'parent.childDetail.finance.installments.empty',
        icon: Icons.event_repeat_outlined,
        itemCount: timeline.length,
        divided: false,
        itemBuilder: (context, i) => FinanceInstallmentTile(
          installment: timeline[i],
          planSize: planSizes[timeline[i].invoiceDocname],
          isFirst: i == 0,
          isLast: i == timeline.length - 1,
        ),
      ),
      gap,
      _FinanceSection(
        titleKey: 'parent.childDetail.finance.invoices.title',
        emptyKey: 'parent.childDetail.finance.invoices.empty',
        icon: Icons.receipt_outlined,
        itemCount: invoices.length,
        itemBuilder: (context, i) => FinanceInvoiceTile(invoice: invoices[i]),
      ),
      gap,
      _FinanceSection(
        titleKey: 'parent.childDetail.finance.receipts.title',
        emptyKey: 'parent.childDetail.finance.receipts.empty',
        icon: Icons.payments_outlined,
        itemCount: section.receipts.length,
        itemBuilder: (context, i) => FinanceReceiptTile(receipt: section.receipts[i]),
      ),
      if (section.studentAiLines.isNotEmpty) ...[
        gap,
        _FinanceSection(
          titleKey: 'parent.childDetail.finance.studentAi.title',
          emptyKey: 'parent.childDetail.finance.studentAi.title',
          icon: Icons.auto_awesome_outlined,
          itemCount: section.studentAiLines.length,
          itemBuilder: (context, i) => FinanceStudentAiTile(line: section.studentAiLines[i]),
        ),
      ],
    ];
  }
}

/// Shown in place of the tuition summary when the child has nothing billed or owed at all.
class _SettledCard extends StatelessWidget {
  const _SettledCard({required this.dataAsOf});

  final DateTime? dataAsOf;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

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
                Text('parent.childDetail.finance.balance.title'.tr(), style: textTheme.titleMedium),
              ],
            ),
            const SizedBox(height: AppSpacing.space12),
            Text('parent.childDetail.finance.balance.settled'.tr(), style: textTheme.bodyMedium),
            if (dataAsOf case final asOf?) ...[
              const SizedBox(height: AppSpacing.space4),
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

class _FinanceSection extends StatelessWidget {
  const _FinanceSection({
    required this.titleKey,
    required this.emptyKey,
    required this.icon,
    required this.itemCount,
    required this.itemBuilder,
    this.divided = true,
  });

  final String titleKey;
  final String emptyKey;
  final IconData icon;
  final int itemCount;
  final Widget Function(BuildContext, int) itemBuilder;

  /// Whether a divider separates the items (a timeline joins its own).
  final bool divided;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon, size: 20, color: colorScheme.primary),
                const SizedBox(width: AppSpacing.space8),
                Text(titleKey.tr(), style: textTheme.titleMedium),
              ],
            ),
            const SizedBox(height: AppSpacing.space8),
            if (itemCount == 0)
              Text(
                emptyKey.tr(),
                style: textTheme.bodyMedium?.copyWith(color: colorScheme.onSurfaceVariant),
              )
            else
              for (var i = 0; i < itemCount; i++) ...[
                if (i > 0 && divided) const Divider(height: AppSpacing.space16),
                itemBuilder(context, i),
              ],
          ],
        ),
      ),
    );
  }
}
