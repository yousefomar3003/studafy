import 'package:flutter/material.dart';

import '../../../core/localization/relative_time.dart';
import '../../../design/tokens/app_spacing_tokens.dart';

/// Opens a notice -- an announcement or any notification without its own screen -- in full: its
/// title, when it was sent, and its whole body, which a list row cuts short.
Future<void> showNotificationDetailSheet(
  BuildContext context, {
  required String title,
  required String body,
  DateTime? sentAt,
}) {
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (context) => SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          AppSpacing.space24,
          0,
          AppSpacing.space24,
          AppSpacing.space24,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(title, style: Theme.of(context).textTheme.titleLarge),
            if (sentAt != null) ...[
              const SizedBox(height: AppSpacing.space8),
              Text(
                relativeTimeLabel(sentAt),
                style: Theme.of(context).textTheme.bodySmall,
              ),
            ],
            if (body.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.space16),
              SelectableText(
                body,
                style: Theme.of(context).textTheme.bodyLarge,
              ),
            ],
          ],
        ),
      ),
    ),
  );
}
