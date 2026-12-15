import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/router/route_paths.dart';
import '../../../design/kit/app_empty_state.dart';
import '../../../design/layout/bottom_inset_padding.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../../parent/presentation/widgets/fee_format.dart';
import '../application/own_payslips_providers.dart';
import '../domain/own_payslip.dart';
import 'widgets/payslip_widgets.dart';

/// "My payslips", opened from Profile by any member of staff (teachers reach their pay only here:
/// the web app is not theirs). One row per approved or paid month, newest first, with its net pay
/// and where it stands; a row opens [RoutePaths.myPayslipDetail]. The API sends only the caller's
/// own payslips, and none of a month finance is still preparing.
class OwnPayslipsScreen extends ConsumerWidget {
  const OwnPayslipsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final payslips = ref.watch(ownPayslipsProvider);

    return Scaffold(
      appBar: AppBar(title: Text('account.payslips.title'.tr())),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(ownPayslipsProvider.future),
        child: payslips.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, _) => ListView(
            padding: const EdgeInsets.all(AppSpacing.space24),
            children: [
              AppEmptyState(
                icon: Icons.error_outline,
                accent: AppEmptyState.accentForIcon(Icons.error_outline),
                message: 'account.payslips.loadError'.tr(),
                action: OutlinedButton(
                  onPressed: () => ref.invalidate(ownPayslipsProvider),
                  child: Text('account.retry'.tr()),
                ),
              ),
            ],
          ),
          data: (list) => ListView(
            padding: const EdgeInsets.all(
              AppSpacing.space16,
            ).withBottomInset(context),
            children: [
              Text(
                'account.payslips.intro'.tr(),
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: AppSpacing.space16),
              if (list.isEmpty)
                AppEmptyState(
                  key: const Key('ownPayslipsEmpty'),
                  icon: Icons.receipt_long_outlined,
                  message: 'account.payslips.empty'.tr(),
                )
              else
                Card(
                  margin: EdgeInsets.zero,
                  clipBehavior: Clip.antiAlias,
                  child: Column(
                    children: [
                      for (final (index, payslip) in list.indexed) ...[
                        if (index > 0) const Divider(height: 1),
                        _PayslipRow(payslip: payslip),
                      ],
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PayslipRow extends StatelessWidget {
  const _PayslipRow({required this.payslip});

  final OwnPayslipSummary payslip;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final month = context.payslipMonthLabel(payslip.period);
    final paidOn = payslip.paidOn;

    return ListTile(
      key: Key('ownPayslip_${payslip.id}'),
      title: Text(month, style: theme.textTheme.titleSmall),
      subtitle: Text(
        [
          'account.payslips.netLine'.tr(
            namedArgs: {'amount': context.formatFee(payslip.net)},
          ),
          if (paidOn != null)
            'account.payslips.paidOn'.tr(
              namedArgs: {'date': context.formatFeeDate(paidOn)},
            ),
        ].join('\n'),
      ),
      isThreeLine: paidOn != null,
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          PayslipStatusPill(status: payslip.status),
          const SizedBox(width: AppSpacing.space4),
          // Mirrors itself in a right-to-left layout (matchTextDirection).
          Icon(Icons.chevron_right, color: theme.colorScheme.onSurfaceVariant),
        ],
      ),
      onTap: () => context.push(RoutePaths.myPayslipFor(payslip.id)),
    );
  }
}
