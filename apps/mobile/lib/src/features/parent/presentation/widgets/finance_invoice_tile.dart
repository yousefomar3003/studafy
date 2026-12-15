import 'package:easy_localization/easy_localization.dart' hide TextDirection;
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../design/tokens/app_spacing_tokens.dart';
import '../../../student/presentation/widgets/status_pill.dart';
import '../../domain/family_finance.dart';
import '../receipt_viewer_screen.dart';
import 'fee_format.dart';

/// One invoice row on the fees screens: its billing period (or its own document name), issue/due
/// dates, total vs. outstanding, any discount, a paid / partly paid / overdue / not-yet-due pill,
/// its fee lines (expandable), "View invoice" for the printable PDF, and — only while money is
/// still owed and the school has a payment redirect configured — the "Pay online" link.
///
/// Read-only per architecture: this app never records a payment. Tapping "Pay online" hands the
/// invoice off to [FamilyInvoice.payOnlineUrl] — the school's own payment frontend, primed with
/// this invoice and student as query context (`buildPayOnlineUrl` in
/// `finance/family/service.ts`) — via the OS browser, the same `launchUrl(...,
/// mode: externalApplication)` pattern `AttachmentDownloadTile` uses. School fees are a real-world
/// service, which both app stores exempt (see `test/store_compliance/payment_routing_test.dart`).
class FinanceInvoiceTile extends StatelessWidget {
  const FinanceInvoiceTile({required this.invoice, super.key});

  final FamilyInvoice invoice;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final dueDate = invoice.dueDate;
    final periodTitle = invoice.periodTitle;
    final total = invoice.totalMinor;
    final totalText = total == null ? invoice.totalLabel : context.formatFee(invoice.money(total));
    final outstandingText = context.formatFee(invoice.money(invoice.outstandingMinor));
    final mutedSmall = textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.space8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  context.isolateFee(periodTitle ?? invoice.erpnextDocname),
                  style: textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              const SizedBox(width: AppSpacing.space8),
              StatusPill(
                  label: _statusLabel(invoice.status).tr(), tone: _statusTone(invoice.status)),
            ],
          ),
          if (periodTitle != null || invoice.isPreviousBalance) ...[
            const SizedBox(height: AppSpacing.space4),
            Wrap(
              spacing: AppSpacing.space8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (periodTitle != null)
                  Text(
                    invoice.erpnextDocname,
                    // Document names are Latin and must not be reordered by an RTL paragraph.
                    textDirection: TextDirection.ltr,
                    style: mutedSmall,
                  ),
                if (invoice.isPreviousBalance)
                  StatusPill(
                    label: (invoice.isOpening
                            ? 'parent.childDetail.finance.invoices.opening'
                            : 'parent.childDetail.finance.invoices.previousYears')
                        .tr(),
                    tone: StatusPillTone.neutral,
                  ),
              ],
            ),
          ],
          const SizedBox(height: AppSpacing.space4),
          Text(
            dueDate == null
                ? 'parent.childDetail.finance.invoices.issued'
                    .tr(namedArgs: {'date': context.formatFeeDate(invoice.issuedDate)})
                : 'parent.childDetail.finance.invoices.issuedAndDue'.tr(namedArgs: {
                    'issued': context.formatFeeDate(invoice.issuedDate),
                    'due': context.formatFeeDate(dueDate),
                  }),
            style: mutedSmall,
          ),
          const SizedBox(height: AppSpacing.space4),
          Text(
            invoice.isSettled
                ? 'parent.childDetail.finance.invoices.totalPaid'
                    .tr(namedArgs: {'amount': totalText})
                : 'parent.childDetail.finance.invoices.outstandingOfTotal'.tr(namedArgs: {
                    'outstanding': outstandingText,
                    'total': totalText,
                  }),
            style: textTheme.bodyMedium,
          ),
          if (invoice.lines.isNotEmpty)
            Theme(
              // The expansion tile's own dividers would double up with the list's.
              data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
              child: ExpansionTile(
                tilePadding: EdgeInsets.zero,
                childrenPadding: const EdgeInsetsDirectional.only(bottom: AppSpacing.space8),
                dense: true,
                title: Text(
                  'parent.childDetail.finance.invoices.details'.tr(),
                  style: textTheme.bodySmall?.copyWith(
                    color: colorScheme.primary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                children: [
                  for (final line in invoice.lines)
                    _LineRow(
                      label: line.itemName,
                      value: context.formatFee(invoice.money(line.amountMinor)),
                    ),
                  if (invoice.discountMinor > 0)
                    _LineRow(
                      label: 'parent.childDetail.finance.invoices.discountLine'.tr(),
                      value: context.formatFee(invoice.money(invoice.discountMinor)),
                      color: colorScheme.primary,
                    ),
                  if (total != null)
                    _LineRow(
                      label: (invoice.discountMinor > 0
                              ? 'parent.childDetail.finance.summary.net'
                              : 'parent.childDetail.finance.invoices.total')
                          .tr(),
                      value: totalText,
                      bold: true,
                    ),
                ],
              ),
            )
          else if (invoice.discountMinor > 0) ...[
            const SizedBox(height: AppSpacing.space4),
            _LineRow(
              label: 'parent.childDetail.finance.invoices.discountLine'.tr(),
              value: context.formatFee(invoice.money(invoice.discountMinor)),
              color: colorScheme.primary,
            ),
          ],
          if (invoice.pdfUrl != null || invoice.payOnlineUrl != null) ...[
            const SizedBox(height: AppSpacing.space8),
            Wrap(
              spacing: AppSpacing.space8,
              runSpacing: AppSpacing.space8,
              children: [
                if (invoice.pdfUrl != null)
                  OutlinedButton.icon(
                    onPressed: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => ReceiptViewerScreen.invoice(invoice: invoice),
                      ),
                    ),
                    icon: const Icon(Icons.description_outlined, size: 18),
                    label: Text('parent.childDetail.finance.invoices.viewInvoice'.tr()),
                  ),
                if (invoice.payOnlineUrl case final payUrl?)
                  OutlinedButton.icon(
                    onPressed: () =>
                        launchUrl(Uri.parse(payUrl), mode: LaunchMode.externalApplication),
                    icon: const Icon(Icons.open_in_new, size: 18),
                    label: Text('parent.childDetail.finance.invoices.payOnline'.tr()),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  static String _statusLabel(InvoicePaymentStatus status) => switch (status) {
        InvoicePaymentStatus.paid => 'parent.childDetail.finance.invoices.paid',
        InvoicePaymentStatus.partlyPaid => 'parent.childDetail.finance.invoices.partlyPaid',
        InvoicePaymentStatus.overdue => 'parent.childDetail.finance.invoices.overdue',
        InvoicePaymentStatus.upcoming => 'parent.childDetail.finance.invoices.upcoming',
      };

  static StatusPillTone _statusTone(InvoicePaymentStatus status) => switch (status) {
        InvoicePaymentStatus.paid => StatusPillTone.success,
        InvoicePaymentStatus.partlyPaid => StatusPillTone.warning,
        InvoicePaymentStatus.overdue => StatusPillTone.danger,
        InvoicePaymentStatus.upcoming => StatusPillTone.neutral,
      };
}

class _LineRow extends StatelessWidget {
  const _LineRow({required this.label, required this.value, this.color, this.bold = false});

  final String label;
  final String value;
  final Color? color;
  final bool bold;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.bodySmall?.copyWith(
          color: color,
          fontWeight: bold ? FontWeight.w700 : null,
        );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: [
          Expanded(child: Text(label, style: style)),
          const SizedBox(width: AppSpacing.space8),
          Text(value, style: style),
        ],
      ),
    );
  }
}
