import '../../models/user_profile.dart';
import 'app_routes.dart';

/// Which permission a staff screen needs (any one of the keys). The router
/// sends a signed-in staff member home when they hold none of them, so a
/// stale back-stack entry, a push tap or a link from another screen can never
/// open a screen whose every API call answers 403 — the mobile twin of
/// tenant-web's `RequirePermission` layouts.
///
/// Keys mirror the Menu entries (and the API) exactly, so nobody who can open
/// a screen today loses it. Shared create/edit forms accept the create OR the
/// update key. Member-plane routes are never listed (members have no keys).
const Map<String, List<String>> kRoutePermissionRules = {
  // people
  AppRoutes.leads: ['leads:view'],
  AppRoutes.leadDetail: ['leads:view'],
  AppRoutes.leadForm: ['leads:create', 'leads:update'],
  AppRoutes.roles: ['users:read', 'roles:read'],
  AppRoutes.roleForm: ['roles:manage-custom'],
  AppRoutes.userForm: ['users:manage'],
  AppRoutes.inviteUser: ['users:invite', 'staff:invite'],
  AppRoutes.staffRoster: ['staff:view'],
  AppRoutes.staffForm: ['staff:create', 'staff:update'],
  AppRoutes.branches: ['branches:view'],
  AppRoutes.branchForm: ['branches:create', 'branches:update'],
  AppRoutes.memberForm: ['members:create', 'members:update'],
  // catalog
  AppRoutes.membershipPlans: ['memberships:view', 'memberships:manage'],
  AppRoutes.membershipPlanForm: ['memberships:create', 'memberships:update'],
  AppRoutes.workoutPlans: ['workouts:view'],
  AppRoutes.workoutPlanForm: ['workouts:create', 'workouts:update'],
  AppRoutes.dietPlans: ['diets:view'],
  AppRoutes.dietPlanForm: ['diets:create', 'diets:update'],
  AppRoutes.classes: ['classes:view'],
  AppRoutes.classForm: ['classes:create', 'classes:update'],
  AppRoutes.measuredMembers: ['measurements:view'],
  AppRoutes.newMeasurement: ['measurements:create'],
  // money
  AppRoutes.finance: ['finance:view'],
  AppRoutes.payments: ['finance:view'],
  AppRoutes.invoices: ['finance:view', 'finance:invoice-view'],
  AppRoutes.income: ['finance:view'],
  AppRoutes.incomeForm: ['finance:income-manage'],
  AppRoutes.expenses: ['finance:view'],
  AppRoutes.expenseForm: ['finance:expense-manage'],
  AppRoutes.billing: ['billing:read'],
  AppRoutes.billingAddress: ['billing:read'],
  // insights + admin
  AppRoutes.analytics: ['analytics:view'],
  AppRoutes.receptionistReports: ['reports:view', 'attendance:view'],
  AppRoutes.announcements: ['announcements:view'],
  AppRoutes.announcementForm: ['announcements:create', 'announcements:update'],
  AppRoutes.communications: ['notifications:view'],
  AppRoutes.gymSettings: ['settings:read'],
};

/// True when [path] needs a permission [user] doesn't hold.
bool routeBlockedByPermissions(String path, UserProfile user) {
  final keys = kRoutePermissionRules[path];
  if (keys == null || keys.isEmpty) return false;
  return !user.hasAnyPermission(keys);
}
