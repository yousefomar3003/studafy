import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:studafy_mobile/src/core/auth/app_lock.dart';
import 'package:studafy_mobile/src/core/auth/app_lock_gate.dart';
import 'package:studafy_mobile/src/core/auth/auth_notifier.dart';
import 'package:studafy_mobile/src/core/auth/auth_state.dart';

import '../../support/wrap_with_localization.dart';

class _FakeAuthenticator implements DeviceAuthenticator {
  bool pass = false;
  int prompts = 0;

  @override
  Future<BiometricKind?> enrolledBiometric() async => BiometricKind.faceId;

  @override
  Future<bool> authenticate(String reason) async {
    prompts++;
    return pass;
  }
}

class _Status extends Notifier<AuthStatus> {
  @override
  AuthStatus build() => AuthStatus.authenticated;

  void set(AuthStatus next) => state = next;
}

final _statusProvider = NotifierProvider<_Status, AuthStatus>(_Status.new);

const _content = Key('content');

Future<ProviderContainer> _pump(
  WidgetTester tester, {
  required _FakeAuthenticator auth,
  required bool enabled,
}) async {
  final container = ProviderContainer(
    overrides: [
      deviceAuthenticatorProvider.overrideWithValue(auth),
      appLockInitialProvider.overrideWithValue(enabled),
      authStatusProvider.overrideWith((ref) => ref.watch(_statusProvider)),
    ],
  );
  addTearDown(container.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: wrapWithLocalization(
        Builder(
          builder: (context) => MaterialApp(
            locale: context.locale,
            supportedLocales: context.supportedLocales,
            localizationsDelegates: context.localizationDelegates,
            builder: (context, child) =>
                AppLockGate(relockAfter: Duration.zero, child: child!),
            home: const Scaffold(body: Text('Home', key: _content)),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return container;
}

Future<void> _background(WidgetTester tester) async {
  for (final state in [
    AppLifecycleState.inactive,
    AppLifecycleState.hidden,
    AppLifecycleState.paused,
  ]) {
    tester.binding.handleAppLifecycleStateChanged(state);
  }
  await tester.pump();
}

Future<void> _foreground(WidgetTester tester) async {
  for (final state in [
    AppLifecycleState.hidden,
    AppLifecycleState.inactive,
    AppLifecycleState.resumed,
  ]) {
    tester.binding.handleAppLifecycleStateChanged(state);
  }
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  final lockScreen = find.byKey(const Key('appLockScreen'));

  testWidgets('off: the app opens without a prompt', (tester) async {
    final auth = _FakeAuthenticator();
    await _pump(tester, auth: auth, enabled: false);

    expect(lockScreen, findsNothing);
    expect(auth.prompts, 0);
  });

  testWidgets('on: a cold start is locked and prompts by itself', (
    tester,
  ) async {
    final auth = _FakeAuthenticator();
    await _pump(tester, auth: auth, enabled: true);

    expect(lockScreen, findsOneWidget);
    expect(auth.prompts, 1);
    expect(find.text('Unlock with Face ID'), findsOneWidget);

    // Cancelled the first prompt: the button opens it again.
    auth.pass = true;
    await tester.tap(find.byKey(const Key('appLockUnlock')));
    await tester.pumpAndSettle();
    expect(auth.prompts, 2);
    expect(lockScreen, findsNothing);
    expect(find.byKey(_content), findsOneWidget);
  });

  testWidgets('on: coming back from the background locks again', (
    tester,
  ) async {
    final auth = _FakeAuthenticator()..pass = true;
    await _pump(tester, auth: auth, enabled: true);
    expect(lockScreen, findsNothing);

    auth.pass = false;
    await _background(tester);
    await _foreground(tester);

    expect(lockScreen, findsOneWidget);
    expect(auth.prompts, 2);
  });

  testWidgets('the lock lifts once nobody is signed in', (tester) async {
    final auth = _FakeAuthenticator();
    final container = await _pump(tester, auth: auth, enabled: true);
    expect(lockScreen, findsOneWidget);

    container.read(_statusProvider.notifier).set(AuthStatus.unauthenticated);
    await tester.pumpAndSettle();
    expect(lockScreen, findsNothing);

    // Signing in again does not lock: the person just proved who they are.
    container.read(_statusProvider.notifier).set(AuthStatus.authenticated);
    await tester.pumpAndSettle();
    expect(lockScreen, findsNothing);
  });

  testWidgets('signed out: never locks, even when on', (tester) async {
    final auth = _FakeAuthenticator();
    final container = ProviderContainer(
      overrides: [
        deviceAuthenticatorProvider.overrideWithValue(auth),
        appLockInitialProvider.overrideWithValue(true),
        authStatusProvider.overrideWithValue(AuthStatus.unauthenticated),
      ],
    );
    addTearDown(container.dispose);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: wrapWithLocalization(
          MaterialApp(
            builder: (context, child) =>
                AppLockGate(relockAfter: Duration.zero, child: child!),
            home: const SizedBox(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await _background(tester);
    await _foreground(tester);

    expect(lockScreen, findsNothing);
    expect(auth.prompts, 0);
  });

  test('the setting is saved on the device', () async {
    final container = ProviderContainer();
    addTearDown(container.dispose);

    expect(await readAppLockEnabled(), isFalse);
    await container.read(appLockEnabledProvider.notifier).set(true);
    expect(container.read(appLockEnabledProvider), isTrue);
    expect(await readAppLockEnabled(), isTrue);
  });
}
