import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/generated/models/update_notification_language_request.dart';
import '../api/generated/models/update_notification_language_request_language.dart';
import '../auth/auth_providers.dart';

/// Saves the language the app is used in as the signed-in person's notification language
/// (`PUT /api/notification-preferences/language`), so the server writes their notifications —
/// push and inbox — in it rather than in the school's language.
///
/// Called at sign-in and whenever the app's language changes. It sends nothing it already sent for
/// this person, nothing for a language notifications are not written in, and nothing while signed
/// out; a failed save is sent again on the next call.
class NotificationLanguageSync {
  NotificationLanguageSync(this._save);

  final Future<void> Function(UpdateNotificationLanguageRequestLanguage language) _save;

  /// The person and language last saved (or being saved), so repeats are not sent.
  String? _saved;

  Future<void> sync({required String? userId, required String languageCode}) async {
    if (userId == null) return;
    final language = switch (languageCode) {
      'ar' => UpdateNotificationLanguageRequestLanguage.ar,
      'en' => UpdateNotificationLanguageRequestLanguage.en,
      _ => null,
    };
    if (language == null) return;
    final key = '$userId:${language.json}';
    if (_saved == key) return;
    _saved = key;
    try {
      await _save(language);
    } on Object {
      // Offline or the server is busy: try again on the next sign-in or language change.
      if (_saved == key) _saved = null;
    }
  }
}

final notificationLanguageSyncProvider = Provider<NotificationLanguageSync>(
  (ref) => NotificationLanguageSync(
    (language) => ref
        .read(apiClientProvider)
        .notifications
        .updateNotificationLanguage(body: UpdateNotificationLanguageRequest(language: language)),
  ),
);
