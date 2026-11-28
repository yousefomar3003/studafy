import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:studafy_mobile/src/core/api/api_exception.dart';
import 'package:studafy_mobile/src/core/features/features_providers.dart';
import 'package:studafy_mobile/src/core/features/my_features.dart';
import 'package:studafy_mobile/src/features/ai/store/ai_store_backend.dart';
import 'package:studafy_mobile/src/features/ai/store/ai_store_controller.dart';
import 'package:studafy_mobile/src/features/ai/store/store_gateway.dart';

import 'store_fakes.dart';

PurchaseDetails _purchase(PurchaseStatus status, {String productId = 'studafy_ai_monthly'}) =>
    PurchaseDetails(
      purchaseID: 'GPA.1234',
      productID: productId,
      verificationData: PurchaseVerificationData(
        localVerificationData: '{}',
        serverVerificationData: 'purchase-token',
        source: 'google_play',
      ),
      transactionDate: '1790812800000',
      status: status,
    )..pendingCompletePurchase = true;

DioException _refused(String code, int status) => DioException(
  requestOptions: RequestOptions(path: '/'),
  error: ApiException(status: status, title: 'refused', code: code),
);

void main() {
  late FakeGateway gateway;
  late FakeBackend backend;
  late FakeWaiverStore waivers;
  late ProviderContainer container;

  /// What `GET /api/me/features` answers: nothing, or the AI tutor through a school seat.
  var features = <String, dynamic>{};
  const seatFeatures = {
    'features': [
      {
        'key': 'ai_tutor',
        'active': true,
        'schoolSeat': true,
        'sources': [
          {'source': 'school_license', 'periodEnd': '2027-08-31T00:00:00.000Z'},
        ],
      },
    ],
  };

  setUp(() {
    features = {};
    gateway = FakeGateway();
    backend = FakeBackend(storeSetup());
    waivers = FakeWaiverStore();
    // No automatic retries unless a test asks for them: each report is one call.
    AiStoreController.registerRetryDelays = const [];
    container = ProviderContainer(
      overrides: [
        storeGatewayProvider.overrideWithValue(gateway),
        aiStoreBackendProvider.overrideWithValue(backend),
        withdrawalWaiverStoreProvider.overrideWithValue(waivers),
        myFeaturesProvider.overrideWith((ref) async => MyFeatures.fromJson(features)),
      ],
    );
  });

  tearDown(() {
    container.dispose();
    gateway.purchases.close();
    debugDefaultTargetPlatformOverride = null;
  });

  Future<AiStoreState> load() async {
    final subscription = container.listen(aiStoreProvider(null), (_, _) {});
    addTearDown(subscription.close);
    return container.read(aiStoreProvider(null).future);
  }

  AiStoreState current() => container.read(aiStoreProvider(null)).requireValue;

  Future<void> deliver(PurchaseDetails purchase) async {
    gateway.purchases.add([purchase]);
    await pumpEventQueue();
  }

  group('what is offered', () {
    test("the store's own price, when the server sells it to this student on this store", () async {
      final state = await load();

      expect(state, isA<AiStoreOffering>());
      expect((state as AiStoreOffering).price, 'JOD 2.990');
    });

    test('nothing for a user who is not a student or a parent of this child', () async {
      backend.config = storeSetup(
        purchasable: false,
        unavailableReason: AiStoreUnavailableReason.notStudent,
      );
      expect(await load(), isA<AiStoreHidden>());
    });

    test('says why when it cannot be bought, instead of showing nothing', () async {
      for (final (reason, key) in [
        (AiStoreUnavailableReason.schoolPlanInactive, 'aiStore.unavailable.schoolPlan'),
        (AiStoreUnavailableReason.noFreeProduct, 'aiStore.unavailable.familyFull'),
        (AiStoreUnavailableReason.notConfigured, 'aiStore.unavailable.notConfigured'),
      ]) {
        backend.config = storeSetup(purchasable: false, unavailableReason: reason);
        container.invalidate(aiStoreProvider(null));
        final state = await load();
        expect(state, isA<AiStoreUnavailable>(), reason: '$reason');
        expect((state as AiStoreUnavailable).messageKey, key);
        expect(state.name, 'Sara');
      }
    });

    test("says so when this device's store is not configured", () async {
      backend.config = storeSetup(google: false);
      expect(await load(), isA<AiStoreUnavailable>());
    });

    test('says so when the store is unreachable or does not list the product', () async {
      gateway.available = false;
      expect((await load() as AiStoreUnavailable).messageKey, 'aiStore.unavailable.store');

      container.dispose();
      gateway = FakeGateway()..listed = null;
      container = ProviderContainer(
        overrides: [
          storeGatewayProvider.overrideWithValue(gateway),
          aiStoreBackendProvider.overrideWithValue(backend),
        ],
      );
      expect((await load() as AiStoreUnavailable).messageKey, 'aiStore.unavailable.notListed');
    });

    test('a student whose add-on is already on is shown as on', () async {
      backend.config = storeSetup(purchasable: false, subscribed: true);
      expect(await load(), isA<AiStoreSubscribed>());
    });

    test('a parent gets the offer for the child they picked', () async {
      backend.config = storeSetup(forStudent: siblingId, productId: 'studafy_ai_monthly_2');
      final subscription = container.listen(aiStoreProvider(siblingId), (_, _) {});
      addTearDown(subscription.close);

      final state = await container.read(aiStoreProvider(siblingId).future);

      expect(backend.askedFor, [siblingId]);
      expect((state as AiStoreOffering).name, 'Sara');
      final controller = container.read(aiStoreProvider(siblingId).notifier)
        ..acknowledgeWaiver(true);
      await controller.buy();
      // Stamped with the child's id, so the server credits the child.
      expect(gateway.bought.single.accountToken, siblingId);
    });

    group("a family sharing one phone's store account", () {
      Future<String?> boughtProduct() async {
        final state = await load();
        if (state is! AiStoreOffering) return null;
        final controller = container.read(aiStoreProvider(null).notifier)..acknowledgeWaiver(true);
        await controller.buy();
        return gateway.bought.single.productId;
      }

      test(
        'buys the next product when the account already holds the first for a sibling',
        () async {
          // The server knows of no sibling (e.g. no parent linked, or a different school) and picks
          // the first product; the phone's account already pays for it for the brother.
          gateway.held.add(
            const HeldSubscription(productId: 'studafy_ai_monthly', accountToken: siblingId),
          );

          expect(await boughtProduct(), 'studafy_ai_monthly_2');
          expect(gateway.bought.single.accountToken, studentId);
        },
      );

      test('a product held without a stamp is skipped too', () async {
        gateway.held.addAll(const [
          HeldSubscription(productId: 'studafy_ai_monthly'),
          HeldSubscription(productId: 'studafy_ai_monthly_2', accountToken: siblingId),
        ]);

        expect(await boughtProduct(), 'studafy_ai_monthly_3');
      });

      test("this student's own held product is offered again, never a second one", () async {
        gateway.held.add(
          const HeldSubscription(productId: 'studafy_ai_monthly_3', accountToken: studentId),
        );

        expect(await boughtProduct(), 'studafy_ai_monthly_3');
      });

      test('the server saying none is left is checked against the store account', () async {
        // Siblings bought on their own phones: the server counts them, this phone holds nothing.
        backend.config = storeSetup(
          purchasable: false,
          stamped: true,
          unavailableReason: AiStoreUnavailableReason.noFreeProduct,
        );

        expect(await boughtProduct(), 'studafy_ai_monthly');
      });

      test('family full only when the store account holds every product', () async {
        gateway.held.addAll([
          for (final id in addOnProducts) HeldSubscription(productId: id, accountToken: siblingId),
        ]);

        final state = await load();
        expect((state as AiStoreUnavailable).messageKey, 'aiStore.unavailable.familyFull');
      });

      test('skips a product the store does not list yet', () async {
        gateway
          ..held.add(const HeldSubscription(productId: 'studafy_ai_monthly'))
          ..listedIds = {'studafy_ai_monthly', 'studafy_ai_monthly_3'};

        expect(await boughtProduct(), 'studafy_ai_monthly_3');
      });

      test('says not listed when no free product is in the store', () async {
        gateway
          ..held.add(const HeldSubscription(productId: 'studafy_ai_monthly'))
          ..listedIds = {'studafy_ai_monthly'};

        final state = await load();
        expect((state as AiStoreUnavailable).messageKey, 'aiStore.unavailable.notListed');
      });

      test("goes by the server's pick when the store account can't be read", () async {
        gateway.heldFails = true;
        backend.config = storeSetup(productId: 'studafy_ai_monthly_2');

        expect(await boughtProduct(), 'studafy_ai_monthly_2');
      });

      test('a purchase of the product picked here carries the waiver', () async {
        gateway.held.add(
          const HeldSubscription(productId: 'studafy_ai_monthly', accountToken: siblingId),
        );
        await boughtProduct();

        await deliver(_purchase(PurchaseStatus.purchased, productId: 'studafy_ai_monthly_2'));

        expect(backend.waivers.single, isNotNull);
      });
    });

    test('nothing on a device with no store', () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.linux;
      expect(await load(), isA<AiStoreHidden>());
    });
  });

  group('buying', () {
    test("stamps the purchase with the student's and the school's ids", () async {
      await load();

      container.read(aiStoreProvider(null).notifier).acknowledgeWaiver(true);
      await container.read(aiStoreProvider(null).notifier).buy();

      expect(gateway.bought.single, (
        productId: 'studafy_ai_monthly',
        accountToken: studentId,
        profileId: schoolId,
      ));
      expect((current() as AiStoreOffering).busy, AiStoreBusy.purchasing);
    });

    test('opens the store only once the withdrawal waiver is ticked', () async {
      await load();
      final controller = container.read(aiStoreProvider(null).notifier);
      expect((current() as AiStoreOffering).waiverAcknowledged, isFalse);

      await controller.buy();
      expect(gateway.bought, isEmpty);

      controller
        ..acknowledgeWaiver(true)
        ..acknowledgeWaiver(false);
      await controller.buy();
      expect(gateway.bought, isEmpty);
      expect(waivers.kept, isNull);
    });

    test('sends the waiver with the purchase it was given for, then forgets it', () async {
      await load();
      final controller = container.read(aiStoreProvider(null).notifier)..acknowledgeWaiver(true);
      final before = DateTime.now().toUtc();

      await controller.buy();
      expect(waivers.kept, isNotNull);
      await deliver(_purchase(PurchaseStatus.purchased));

      final sent = backend.waivers.single;
      expect(sent, isNotNull);
      expect(sent!.isBefore(before), isFalse);
      expect(sent.isUtc, isTrue);
      expect(waivers.kept, isNull);
      expect(current(), isA<AiStoreActivated>());
    });

    test('a purchase the server confirms on a later launch still carries the waiver', () async {
      // The waiver was given, and the store took the purchase, in an earlier run of the app.
      final givenAt = DateTime.utc(2026, 11, 11, 9, 59);
      waivers.kept = givenAt;
      await load();

      backend.refusal = DioException(requestOptions: RequestOptions(path: '/'));
      await deliver(_purchase(PurchaseStatus.purchased));
      // Not confirmed yet: kept for the next try.
      expect(waivers.kept, givenAt);

      backend.refusal = null;
      await deliver(_purchase(PurchaseStatus.purchased));
      expect(backend.waivers, [givenAt, givenAt]);
      expect(waivers.kept, isNull);
    });

    test('a purchase bought without the waiver (an older version) is sent without one', () async {
      await load();

      await deliver(_purchase(PurchaseStatus.purchased));

      expect(backend.waivers, [null]);
    });

    test('a delivered purchase is registered, then finished, and the add-on turns on', () async {
      await load();
      final purchase = _purchase(PurchaseStatus.purchased);

      await deliver(purchase);

      expect(backend.registered.single, (StorePlatform.google, 'purchase-token'));
      expect(gateway.completed, [purchase]);
      expect(current(), isA<AiStoreActivated>());
    });

    test('on iOS the App Store transaction is registered as an Apple purchase', () async {
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      await load();

      await deliver(_purchase(PurchaseStatus.purchased));

      expect(backend.registered.single.$1, StorePlatform.apple);
    });

    test(
      'a purchase the server could not confirm yet is left for the store to redeliver',
      () async {
        await load();
        backend.refusal = DioException(requestOptions: RequestOptions(path: '/'));

        await deliver(_purchase(PurchaseStatus.purchased));

        expect(gateway.completed, isEmpty);
        expect((current() as AiStoreOffering).messageKey, 'aiStore.errors.verifyLater');
      },
    );

    test("another account's purchase is finished, so it is not redelivered forever", () async {
      await load();
      backend.refusal = _refused('STORE_PURCHASE_ALREADY_CLAIMED', 409);

      await deliver(_purchase(PurchaseStatus.purchased));

      expect(gateway.completed, hasLength(1));
      expect((current() as AiStoreOffering).messageKey, 'aiStore.errors.otherAccount');
    });

    test('a cancelled sheet goes back to the offer; a store error says so', () async {
      await load();
      final controller = container.read(aiStoreProvider(null).notifier)..acknowledgeWaiver(true);
      await controller.buy();

      await deliver(_purchase(PurchaseStatus.canceled));
      expect((current() as AiStoreOffering).messageKey, isNull);
      // Nothing was bought, so the waiver given for it is gone; the box stays ticked.
      expect(waivers.kept, isNull);
      expect((current() as AiStoreOffering).waiverAcknowledged, isTrue);

      await deliver(_purchase(PurchaseStatus.error));
      expect((current() as AiStoreOffering).messageKey, 'aiStore.errors.storeFailed');
      expect(backend.registered, isEmpty);
    });

    test("another product's purchase is not this flow's", () async {
      await load();

      await deliver(_purchase(PurchaseStatus.purchased, productId: 'something_else'));

      expect(backend.registered, isEmpty);
      expect(gateway.completed, isEmpty);
    });
  });

  group('buying smoothly', () {
    UnfinishedPurchase leftover({
      String productId = 'studafy_ai_monthly',
      String jws = 'old-jws',
    }) => UnfinishedPurchase(id: '2000000123', productId: productId, verificationData: jws);

    test('a report that fails for a passing reason is retried, and goes through', () async {
      AiStoreController.registerRetryDelays = const [Duration.zero, Duration.zero];
      await load();
      backend.failNext.add(DioException(requestOptions: RequestOptions(path: '/')));

      await deliver(_purchase(PurchaseStatus.purchased));

      expect(backend.registered, hasLength(2));
      expect(gateway.completed, hasLength(1));
      expect(current(), isA<AiStoreActivated>());
    });

    test('a refusal is never retried', () async {
      AiStoreController.registerRetryDelays = const [Duration.zero, Duration.zero];
      await load();
      backend.refusal = _refused('STORE_PURCHASE_NOT_ACTIVE', 409);

      await deliver(_purchase(PurchaseStatus.purchased));

      expect(backend.registered, hasLength(1));
      expect((current() as AiStoreOffering).messageKey, 'aiStore.errors.notActive');
    });

    test(
      'a transaction this phone left unfinished is reported and finished before buying',
      () async {
        await load();
        // One that lapsed (an old sandbox renewal, say): refused for good, finished all the same.
        gateway.unfinished.add(leftover());
        backend.refusal = _refused('STORE_PURCHASE_NOT_ACTIVE', 409);
        final controller = container.read(aiStoreProvider(null).notifier)..acknowledgeWaiver(true);

        await controller.buy();

        expect(backend.registered.single, (StorePlatform.google, 'old-jws'));
        expect(gateway.finishedLeftovers, hasLength(1));
        expect(gateway.bought, hasLength(1));
      },
    );

    test('a leftover purchase for this student turns it on, with nothing to buy', () async {
      await load();
      gateway.unfinished.add(leftover());
      final controller = container.read(aiStoreProvider(null).notifier)..acknowledgeWaiver(true);

      await controller.buy();

      expect(gateway.finishedLeftovers, hasLength(1));
      expect(gateway.bought, isEmpty);
      expect(current(), isA<AiStoreActivated>());
    });

    test('a leftover that cannot be reported yet says so instead of a failed purchase', () async {
      await load();
      gateway.unfinished.add(leftover());
      backend.refusal = DioException(requestOptions: RequestOptions(path: '/'));
      final controller = container.read(aiStoreProvider(null).notifier)..acknowledgeWaiver(true);

      await controller.buy();

      expect(gateway.finishedLeftovers, isEmpty);
      expect(gateway.bought, isEmpty);
      expect((current() as AiStoreOffering).messageKey, 'aiStore.errors.verifyLater');
    });

    test("another product's leftover never stops this purchase", () async {
      await load();
      gateway.unfinished.add(leftover(productId: 'some_other_app_product'));
      final controller = container.read(aiStoreProvider(null).notifier)..acknowledgeWaiver(true);

      await controller.buy();

      expect(backend.registered, isEmpty);
      expect(gateway.bought, hasLength(1));
    });

    test('a seat taken away brings the offer back without leaving the screen', () async {
      features = seatFeatures;
      backend.config = storeSetup(
        purchasable: false,
        unavailableReason: AiStoreUnavailableReason.coveredBySchool,
        schoolName: 'Amman Academy',
      );
      container.read(myFeaturesProvider);
      await container.read(myFeaturesProvider.future);
      expect(await load(), isA<AiStoreProvidedBySchool>());

      // The school takes the seat away: the features are re-read, and so is the offer.
      features = {};
      backend.config = storeSetup();
      container.invalidate(myFeaturesProvider);
      await container.read(myFeaturesProvider.future);
      await pumpEventQueue();

      expect(await container.read(aiStoreProvider(null).future), isA<AiStoreOffering>());
    });

    test('features re-read with no seat change leave the offer alone', () async {
      container.read(myFeaturesProvider);
      await container.read(myFeaturesProvider.future);
      await load();
      final setups = backend.askedFor.length;

      container.invalidate(myFeaturesProvider);
      await container.read(myFeaturesProvider.future);
      await pumpEventQueue();

      expect(backend.askedFor, hasLength(setups));
    });

    test('a seat given takes the offer away', () async {
      container.read(myFeaturesProvider);
      await container.read(myFeaturesProvider.future);
      expect(await load(), isA<AiStoreOffering>());

      features = seatFeatures;
      backend.config = storeSetup(
        purchasable: false,
        unavailableReason: AiStoreUnavailableReason.coveredBySchool,
      );
      container.invalidate(myFeaturesProvider);
      await container.read(myFeaturesProvider.future);
      await pumpEventQueue();

      expect(await container.read(aiStoreProvider(null).future), isA<AiStoreProvidedBySchool>());
    });
  });

  group('restoring', () {
    test('a restored purchase is registered like a new one', () async {
      await load();

      unawaited(container.read(aiStoreProvider(null).notifier).restore());
      await deliver(_purchase(PurchaseStatus.restored));

      expect(gateway.restores, 1);
      expect(backend.registered, hasLength(1));
      expect(current(), isA<AiStoreActivated>());
    });

    test('a restored purchase is never sent with a waiver', () async {
      waivers.kept = DateTime.utc(2026, 11, 11);
      await load();

      unawaited(container.read(aiStoreProvider(null).notifier).restore());
      await deliver(_purchase(PurchaseStatus.restored));

      expect(backend.waivers, [null]);
    });

    // testWidgets for its fake clock: the restore waits restoreSettle for a redelivery.
    testWidgets("a brother or sister's purchase is credited to them, and this offer stays", (
      tester,
    ) async {
      await load();
      backend.creditTo = siblingId;

      unawaited(container.read(aiStoreProvider(null).notifier).restore());
      await tester.pump();
      gateway.purchases.add([_purchase(PurchaseStatus.restored)]);
      await tester.pump();
      await tester.pump(AiStoreController.restoreSettle);

      final offer = current() as AiStoreOffering;
      expect(offer.busy, AiStoreBusy.none);
      expect(offer.messageKey, 'aiStore.restore.forSibling');
      expect(offer.messageIsError, isFalse);
      // Finished with the store: it is recorded for the sister.
      expect(gateway.completed, hasLength(1));
    });

    testWidgets('a second product redelivered here is recognised as the add-on', (tester) async {
      await load();
      backend.creditTo = siblingId;

      gateway.purchases.add([
        _purchase(PurchaseStatus.restored, productId: 'studafy_ai_monthly_2'),
      ]);
      await tester.pump();
      // The features list this purchase re-reads rebuilds on the next tick.
      await tester.pump(const Duration(milliseconds: 1));

      expect(backend.registered, hasLength(1));
    });

    testWidgets('says so when there was nothing to restore', (tester) async {
      await load();

      unawaited(container.read(aiStoreProvider(null).notifier).restore());
      await tester.pump();
      expect((current() as AiStoreOffering).busy, AiStoreBusy.restoring);

      await tester.pump(AiStoreController.restoreSettle);
      expect((current() as AiStoreOffering).messageKey, 'aiStore.restore.none');
    });
  });
}
