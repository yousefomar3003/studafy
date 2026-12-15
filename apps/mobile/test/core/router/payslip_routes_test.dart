import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:studafy_mobile/src/core/config/app_config.dart';
import 'package:studafy_mobile/src/core/config/app_environment.dart';
import 'package:studafy_mobile/src/core/router/app_router.dart';
import 'package:studafy_mobile/src/core/router/route_paths.dart';

/// The production route table resolves "My payslips" and one payslip, and the fees route the
/// financial-hold notice opens. Matching only: no widget is built, so no redirect runs (see
/// `payslips_boot_test.dart` for the screens behind a real, signed-in router).
void main() {
  late GoRouter router;

  setUp(() {
    router = createAppRouter(
      appConfig: AppConfig.fromEnvironment(AppEnvironment.dev),
    );
  });
  tearDown(() => router.dispose());

  GoRoute routeOf(String location) {
    final match = router.configuration.findMatch(Uri.parse(location));
    expect(match.isError, isFalse, reason: location);
    return match.last.route;
  }

  test('/me/payslips is the payslip list', () {
    expect(RoutePaths.myPayslips, '/me/payslips');
    expect(routeOf('/me/payslips').path, RoutePaths.myPayslips);
  });

  test('/me/payslips/{id} is one payslip, with its id', () {
    final location = RoutePaths.myPayslipFor('p-123');
    expect(location, '/me/payslips/p-123');
    final match = router.configuration.findMatch(Uri.parse(location));
    expect(match.last.route.path, RoutePaths.myPayslipDetail);
    expect(match.pathParameters, {'payslipId': 'p-123'});
  });

  test("the hold notice's fees link is a child's fees", () {
    final match = router.configuration.findMatch(
      Uri.parse(RoutePaths.parentChildFeesFor('st-1')),
    );
    expect(match.last.route.path, RoutePaths.parentChildFees);
    expect(match.pathParameters, {'studentId': 'st-1'});
  });

  test('an unknown payslip path is no route', () {
    expect(
      router.configuration
          .findMatch(Uri.parse('/me/payslips/p-1/extra'))
          .isError,
      isTrue,
    );
  });
}
