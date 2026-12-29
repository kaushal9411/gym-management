import '../../core/di/service_locator.dart';
import '../../models/tenant_branding.dart';
import '../../repositories/gym_settings_repository.dart';

/// Static, synchronously-readable cache of the signed-in gym's real currency
/// (symbol + ISO code), so `Formatters.currency`/`currencyCompact` don't
/// need to be async. Defaults to INR/₹ until the gym's tenant resolve is
/// applied ([applyTenant]) — that payload is public, so it covers every staff
/// role and members alike (the old `GET /settings/business` source 403'd for
/// receptionist/trainer, which left them on ₹).
class AppCurrency {
  AppCurrency._();

  static String symbol = '₹';
  static String code = 'INR';

  /// Back to the INR default — called on sign-out/change-gym so a stale
  /// currency from the previous tenant's session never bleeds into the
  /// next one on the same device.
  static void reset() {
    symbol = '₹';
    code = 'INR';
  }

  /// From the public tenant resolve — works for every staff role and for
  /// members (no staff-only settings call). Called by
  /// `PublicTenantRepository.resolve`, so every sign-in, session restore and
  /// tenant refresh picks up the gym's current currency.
  static void applyTenant(TenantBranding tenant) {
    symbol = tenant.currencySymbol;
    code = tenant.currency;
  }

  /// Re-reads `GET /settings/business` — only for screens whose user can read
  /// it (the Business settings screen right after a save, so the new symbol
  /// shows at once without waiting for the next tenant resolve).
  static Future<void> refresh() async {
    try {
      final settings = await getIt<GymSettingsRepository>().getBusinessSettings();
      symbol = settings.currencySymbol;
      code = settings.currency;
    } catch (_) {
      // Keep whatever was already cached (or the INR default) — a failed
      // refresh should never crash or block whatever triggered it.
    }
  }
}
