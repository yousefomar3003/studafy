import 'package:flutter_test/flutter_test.dart';
import 'package:studafy_mobile/src/core/api/generated/models/update_notification_language_request_language.dart';
import 'package:studafy_mobile/src/core/localization/notification_language_sync.dart';

void main() {
  late List<UpdateNotificationLanguageRequestLanguage> saved;
  late bool failNext;
  late NotificationLanguageSync sync;

  setUp(() {
    saved = [];
    failNext = false;
    sync = NotificationLanguageSync((language) async {
      if (failNext) {
        failNext = false;
        throw StateError('offline');
      }
      saved.add(language);
    });
  });

  test("saves the app's language for the signed-in person, once", () async {
    await sync.sync(userId: 'u1', languageCode: 'ar');
    await sync.sync(userId: 'u1', languageCode: 'ar');

    expect(saved, [UpdateNotificationLanguageRequestLanguage.ar]);
  });

  test('saves again when the language changes, or another person signs in', () async {
    await sync.sync(userId: 'u1', languageCode: 'ar');
    await sync.sync(userId: 'u1', languageCode: 'en');
    await sync.sync(userId: 'u2', languageCode: 'en');

    expect(saved, [
      UpdateNotificationLanguageRequestLanguage.ar,
      UpdateNotificationLanguageRequestLanguage.en,
      UpdateNotificationLanguageRequestLanguage.en,
    ]);
  });

  test(
    'sends nothing while signed out, or for a language notifications are not written in',
    () async {
      await sync.sync(userId: null, languageCode: 'ar');
      await sync.sync(userId: 'u1', languageCode: 'fr');

      expect(saved, isEmpty);
    },
  );

  test('a failed save is sent again next time', () async {
    failNext = true;
    await sync.sync(userId: 'u1', languageCode: 'ar');
    expect(saved, isEmpty);

    await sync.sync(userId: 'u1', languageCode: 'ar');
    expect(saved, [UpdateNotificationLanguageRequestLanguage.ar]);
  });
}
