import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_pdfview/flutter_pdfview.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/files/file_exchange.dart';
import '../../../design/kit/app_empty_state.dart';
import '../../../design/tokens/app_spacing_tokens.dart';
import '../../parent/application/receipt_viewer_providers.dart';
import '../data/own_payslips_client.dart';
import 'widgets/payslip_widgets.dart';

/// The printable payslip, in the app's language, viewed in the app the way a fee receipt is
/// (`ReceiptViewerScreen`): downloaded fresh on the session's own Dio by [receiptFileProvider], then
/// shown with [PDFView]. "Share" hands the same file to the phone's share sheet (save to Files,
/// send to a bank) through [fileExchangeProvider].
class OwnPayslipPdfScreen extends ConsumerWidget {
  const OwnPayslipPdfScreen({
    required this.payslipId,
    required this.period,
    super.key,
  });

  final String payslipId;

  /// The payroll month as `YYYY-MM`, for the title and the shared file's name.
  final String period;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final request = (
      receiptUrl: OwnPayslipsClient.pdfPath(payslipId),
      languageCode: context.locale.languageCode,
    );
    final file = ref.watch(receiptFileProvider(request));
    final loaded = file.value;

    Future<void> share(Rect? origin) async {
      if (loaded == null) return;
      try {
        await ref
            .read(fileExchangeProvider)
            .shareFile(
              bytes: await loaded.readAsBytes(),
              fileName: 'payslip-$period.pdf',
              mimeType: 'application/pdf',
              origin: origin,
            );
      } on Object {
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('account.payslips.pdf.shareFailed'.tr())),
          );
        }
      }
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(
          '${'account.payslips.pdf.title'.tr()} · '
          '${context.payslipMonthLabel(period)}',
        ),
        actions: [
          Builder(
            builder: (buttonContext) => IconButton(
              key: const Key('ownPayslipShare'),
              icon: const Icon(Icons.ios_share),
              tooltip: 'account.payslips.pdf.share'.tr(),
              onPressed: loaded == null
                  ? null
                  : () {
                      final box =
                          buttonContext.findRenderObject() as RenderBox?;
                      share(
                        box == null
                            ? null
                            : box.localToGlobal(Offset.zero) & box.size,
                      );
                    },
            ),
          ),
        ],
      ),
      body: file.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.space24),
            child: AppEmptyState(
              icon: Icons.error_outline,
              accent: AppEmptyState.accentForIcon(Icons.error_outline),
              message: 'account.payslips.pdf.downloadError'.tr(),
              action: OutlinedButton(
                onPressed: () => ref.invalidate(receiptFileProvider(request)),
                child: Text('account.retry'.tr()),
              ),
            ),
          ),
        ),
        data: (file) => PDFView(filePath: file.path),
      ),
    );
  }
}
