import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_pdfview/flutter_pdfview.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../design/tokens/app_spacing_tokens.dart';
import '../application/receipt_viewer_providers.dart';
import '../domain/family_finance.dart';

/// In-app PDF view of one payment receipt or invoice, downloaded fresh via [receiptFileProvider] —
/// the same download-then-[PDFView] shape `MaterialViewerScreen` uses for course materials,
/// without that screen's on-device cache: a receipt or invoice is opened rarely enough that
/// persisting it isn't worth the machinery. See [FamilyReceipt.receiptUrl]'s and
/// [FamilyInvoice.pdfUrl]'s doc comments: both are API paths answered only for the child's own
/// guardian.
class ReceiptViewerScreen extends ConsumerWidget {
  ReceiptViewerScreen({required FamilyReceipt receipt, super.key})
      : url = receipt.receiptUrl,
        titleKey = 'parent.childDetail.finance.receipts.viewer.title',
        downloadErrorKey = 'parent.childDetail.finance.receipts.viewer.downloadError';

  /// The printable invoice, in the app's language.
  ReceiptViewerScreen.invoice({required FamilyInvoice invoice, super.key})
      : url = invoice.pdfUrl,
        titleKey = 'parent.childDetail.finance.invoices.viewer.title',
        downloadErrorKey = 'parent.childDetail.finance.invoices.viewer.downloadError';

  final String? url;
  final String titleKey;
  final String downloadErrorKey;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final url = this.url;

    return Scaffold(
      appBar: AppBar(title: Text(titleKey.tr())),
      body: url == null
          ? const _ReceiptUnavailable()
          : _ReceiptPdf(receiptUrl: url, downloadErrorKey: downloadErrorKey),
    );
  }
}

class _ReceiptUnavailable extends StatelessWidget {
  const _ReceiptUnavailable();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.space32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.receipt_long_outlined, size: 32, color: colorScheme.onSurfaceVariant),
            const SizedBox(height: AppSpacing.space12),
            Text(
              'parent.childDetail.finance.receipts.unavailable'.tr(),
              textAlign: TextAlign.center,
              style: textTheme.bodyMedium?.copyWith(color: colorScheme.onSurfaceVariant),
            ),
          ],
        ),
      ),
    );
  }
}

class _ReceiptPdf extends ConsumerWidget {
  const _ReceiptPdf({required this.receiptUrl, required this.downloadErrorKey});

  final String receiptUrl;
  final String downloadErrorKey;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final request = (receiptUrl: receiptUrl, languageCode: context.locale.languageCode);
    final fileAsync = ref.watch(receiptFileProvider(request));
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return fileAsync.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (error, stackTrace) => Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.space32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.error_outline, size: 32, color: colorScheme.error),
              const SizedBox(height: AppSpacing.space8),
              Text(
                downloadErrorKey.tr(),
                textAlign: TextAlign.center,
                style: textTheme.bodyMedium,
              ),
              const SizedBox(height: AppSpacing.space12),
              OutlinedButton(
                onPressed: () => ref.invalidate(receiptFileProvider(request)),
                child: Text('parent.childDetail.finance.receipts.viewer.retry'.tr()),
              ),
            ],
          ),
        ),
      ),
      data: (file) => PDFView(filePath: file.path),
    );
  }
}
