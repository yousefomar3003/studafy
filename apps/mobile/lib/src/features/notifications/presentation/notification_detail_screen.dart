import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../core/localization/relative_time.dart';
import '../../../design/kit/kit.dart';
import '../../../design/layout/bottom_inset_padding.dart';
import '../../../design/tokens/app_spacing_tokens.dart';

/// Opens a notice -- an announcement, or any notification without its own screen -- on a full
/// screen of its own: its title, when it was sent, and its whole body, which a list row cuts short.
/// Back returns to wherever it was opened from.
Future<void> openNotificationDetail(
  BuildContext context, {
  required String title,
  required String body,
  DateTime? sentAt,
  bool announcement = true,
}) {
  return Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) => NotificationDetailScreen(
        title: title,
        body: body,
        sentAt: sentAt,
        announcement: announcement,
      ),
    ),
  );
}

class NotificationDetailScreen extends StatelessWidget {
  const NotificationDetailScreen({
    required this.title,
    required this.body,
    this.sentAt,
    this.announcement = true,
    super.key,
  });

  final String title;
  final String body;
  final DateTime? sentAt;

  /// An announcement (the bar says "Announcements", with the megaphone) or another notice.
  final bool announcement;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;

    return Scaffold(
      appBar: AppBar(
        title: Text(
          (announcement ? 'today.announcements.title' : 'notifications.title')
              .tr(),
        ),
      ),
      body: SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.space20,
            AppSpacing.space16,
            AppSpacing.space20,
            AppSpacing.space32,
          ).withBottomInset(context),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  AppIconBadge(
                    icon: announcement
                        ? Icons.campaign_outlined
                        : Icons.notifications_none_outlined,
                    accent: AppAccent.violet,
                    size: 44,
                  ),
                  if (sentAt != null) ...[
                    const SizedBox(width: AppSpacing.space12),
                    Expanded(
                      child: Text(
                        relativeTimeLabel(sentAt!),
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: colors.onSurfaceVariant,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              const SizedBox(height: AppSpacing.space16),
              Text(
                title,
                style: theme.textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              if (body.isNotEmpty) ...[
                const SizedBox(height: AppSpacing.space16),
                SelectableText(
                  body,
                  style: theme.textTheme.bodyLarge?.copyWith(height: 1.5),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
