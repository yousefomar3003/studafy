import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../design/kit/app_empty_state.dart';
import '../../../design/layout/bottom_inset_padding.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../../parent/domain/family_finance.dart' show Money;
import '../../parent/presentation/widgets/fee_format.dart';
import '../application/own_payslips_providers.dart';
import '../domain/own_payslip.dart';
import 'own_payslip_pdf_screen.dart';
import 'widgets/payslip_widgets.dart';

/// One of the signed-in member of staff's payslips: the month and where it stands, net pay, then
/// how it was worked out — earnings up to gross pay, deductions — and, kept apart, what the school
/// paid on top of the salary (employer contributions, never taken from the pay). "View PDF" opens
/// the printable payslip ([OwnPayslipPdfScreen]), which can be shared from there.
class OwnPayslipDetailScreen extends ConsumerWidget {
  const OwnPayslipDetailScreen({required this.payslipId, super.key});

  final String payslipId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final payslip = ref.watch(ownPayslipProvider(payslipId));
    final loaded = payslip.value;

    return Scaffold(
      appBar: AppBar(
        title: Text(
          loaded == null
              ? 'account.payslips.pdf.title'.tr()
              : context.payslipMonthLabel(loaded.period),
        ),
      ),
      body: payslip.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, _) => ListView(
          padding: const EdgeInsets.all(AppSpacing.space24),
          children: [
            AppEmptyState(
              icon: Icons.error_outline,
              accent: AppEmptyState.accentForIcon(Icons.error_outline),
              message: 'account.payslips.detail.loadError'.tr(),
              action: OutlinedButton(
                onPressed: () => ref.invalidate(ownPayslipProvider(payslipId)),
                child: Text('account.retry'.tr()),
              ),
            ),
          ],
        ),
        data: (payslip) => _PayslipBody(payslip: payslip),
      ),
    );
  }
}

class _PayslipBody extends StatelessWidget {
  const _PayslipBody({required this.payslip});

  final OwnPayslip payslip;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final paidOn = payslip.paidOn;

    return ListView(
      padding: const EdgeInsets.all(AppSpacing.space16)
          .withBottomInset(context),
      children: [
        Card(
          margin: EdgeInsets.zero,
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.space16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        'account.payslips.detail.netPay'.tr(),
                        style: theme.textTheme.titleSmall,
                      ),
                    ),
                    PayslipStatusPill(status: payslip.status),
                  ],
                ),
                const SizedBox(height: AppSpacing.space8),
                Text(
                  context.formatFee(payslip.net),
                  key: const Key('ownPayslipNet'),
                  style: theme.textTheme.headlineSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                const SizedBox(height: AppSpacing.space8),
                if (payslip.staffName.isNotEmpty)
                  Text(payslip.staffName, style: theme.textTheme.bodyMedium),
                if (payslip.employeeNumber.isNotEmpty)
                  Text(
                    'account.payslips.detail.employeeNumber'.tr(
                      namedArgs: {
                        'number': context.isolateFee(payslip.employeeNumber),
                      },
                    ),
                    style: muted,
                  ),
                if (paidOn != null)
                  Text(
                    'account.payslips.paidOn'.tr(
                      namedArgs: {'date': context.formatFeeDate(paidOn)},
                    ),
                    style: muted,
                  ),
                if (payslip.partMonth)
                  Text(
                    'account.payslips.detail.daysPaid'.tr(
                      namedArgs: {
                        'days': '${payslip.daysPaid}',
                        'of': '${payslip.daysInPeriod}',
                      },
                    ),
                    style: muted,
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: AppSpacing.space16),
        _ItemsCard(
          key: const Key('ownPayslipEarnings'),
          titleKey: 'account.payslips.detail.earnings',
          items: payslip.earnings,
          totalKey: 'account.payslips.detail.grossPay',
          total: payslip.gross,
        ),
        const SizedBox(height: AppSpacing.space16),
        _ItemsCard(
          key: const Key('ownPayslipDeductions'),
          titleKey: 'account.payslips.detail.deductions',
          items: payslip.deductions,
          emptyKey: 'account.payslips.detail.noDeductions',
          totalKey: 'account.payslips.detail.totalDeductions',
          total: payslip.totalDeductions,
        ),
        if (payslip.employerContributions.isNotEmpty) ...[
          const SizedBox(height: AppSpacing.space16),
          _ItemsCard(
            key: const Key('ownPayslipEmployer'),
            titleKey: 'account.payslips.detail.employer',
            noteKey: 'account.payslips.detail.employerNote',
            items: payslip.employerContributions,
            totalKey: 'account.payslips.detail.employerTotal',
            total: payslip.employerTotal,
          ),
        ],
        const SizedBox(height: AppSpacing.space24),
        FilledButton.icon(
          key: const Key('ownPayslipViewPdf'),
          icon: const Icon(Icons.picture_as_pdf_outlined),
          label: Text('account.payslips.detail.viewPdf'.tr()),
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => OwnPayslipPdfScreen(
                payslipId: payslip.id,
                period: payslip.period,
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// A titled card of pay items, one amount per row, closed by its total.
class _ItemsCard extends StatelessWidget {
  const _ItemsCard({
    required this.titleKey,
    required this.items,
    required this.totalKey,
    required this.total,
    this.emptyKey,
    this.noteKey,
    super.key,
  });

  final String titleKey;
  final String? noteKey;
  final List<PayslipItem> items;
  final String? emptyKey;
  final String totalKey;
  final Money total;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodySmall?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );

    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child: Text(titleKey.tr(), style: theme.textTheme.titleMedium),
            ),
            if (noteKey != null) ...[
              const SizedBox(height: AppSpacing.space4),
              Text(noteKey!.tr(), style: muted),
            ],
            const SizedBox(height: AppSpacing.space8),
            if (items.isEmpty && emptyKey != null)
              Padding(
                padding: const EdgeInsets.symmetric(
                  vertical: AppSpacing.space4,
                ),
                child: Text(emptyKey!.tr(), style: muted),
              ),
            for (final item in items)
              _AmountRow(
                label: context.payslipItemLabel(item),
                amount: context.formatFee(item.amount),
              ),
            const Divider(height: AppSpacing.space16),
            _AmountRow(
              label: totalKey.tr(),
              amount: context.formatFee(total),
              emphasized: true,
            ),
          ],
        ),
      ),
    );
  }
}

class _AmountRow extends StatelessWidget {
  const _AmountRow({
    required this.label,
    required this.amount,
    this.emphasized = false,
  });

  final String label;
  final String amount;
  final bool emphasized;

  @override
  Widget build(BuildContext context) {
    final base = Theme.of(context).textTheme.bodyMedium;
    final style = emphasized
        ? base?.copyWith(fontWeight: FontWeight.w600)
        : base;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.space4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(child: Text(label, style: style)),
          const SizedBox(width: AppSpacing.space12),
          Text(
            amount,
            style: style?.copyWith(
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}
