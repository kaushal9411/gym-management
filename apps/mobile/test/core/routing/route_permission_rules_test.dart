import 'package:flutter_test/flutter_test.dart';
import 'package:gym_saas_mobile/core/routing/app_routes.dart';
import 'package:gym_saas_mobile/core/routing/route_permission_rules.dart';
import 'package:gym_saas_mobile/models/user_profile.dart';

UserProfile _user(List<String> permissions) => UserProfile(
      id: 'u1',
      tenantId: 't1',
      name: 'Test User',
      email: 't@example.test',
      phone: null,
      status: 'ACTIVE',
      roles: const ['TRAINER'],
      permissions: permissions,
    );

void main() {
  test('blocks a staff screen when none of its keys are held', () {
    final trainer = _user(const ['members:view', 'workouts:view']);
    expect(routeBlockedByPermissions(AppRoutes.staffForm, trainer), isTrue);
    expect(routeBlockedByPermissions(AppRoutes.billing, trainer), isTrue);
    expect(routeBlockedByPermissions(AppRoutes.gymSettings, trainer), isTrue);
  });

  test('allows a screen when any one of its keys is held', () {
    final u = _user(const ['branches:update', 'workouts:view']);
    expect(routeBlockedByPermissions(AppRoutes.branchForm, u), isFalse);
    expect(routeBlockedByPermissions(AppRoutes.workoutPlans, u), isFalse);
  });

  test('routes without a rule are never blocked', () {
    final nobody = _user(const []);
    expect(routeBlockedByPermissions(AppRoutes.home, nobody), isFalse);
    expect(routeBlockedByPermissions(AppRoutes.support, nobody), isFalse);
  });
}
