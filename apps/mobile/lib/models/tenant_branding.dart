import 'package:equatable/equatable.dart';

/// Mirrors `ResolvedTenant` (`apps/api/.../tenants/interfaces/tenant.interface.ts`)
/// as returned by `GET /public/tenants/resolve?slug=`. Only the fields the
/// pre-login "Find your gym" / login screens actually use are modeled.
class TenantBranding extends Equatable {
  const TenantBranding({
    required this.slug,
    required this.name,
    required this.status,
    required this.maintenanceMode,
    required this.primaryColor,
    this.logoUrl,
    this.maintenanceMessage,
    this.featureFlags = const [],
    this.currency = 'INR',
    this.currencySymbol = '₹',
  });

  final String slug;
  final String name;
  final String status;
  final bool maintenanceMode;
  final String primaryColor;
  final String? logoUrl;

  /// The admin's custom maintenance text, when one is set; null means "use
  /// the default copy". Only meaningful while [maintenanceMode] is true.
  final String? maintenanceMessage;

  /// Enabled module keys for this tenant's plan (`ResolvedTenant.
  /// featureFlags` — mirrors `tenant.featureFlags` on the web app, which
  /// `useFilteredNav` gates the sidebar on). Menu screens gate their tiles
  /// the same way, so a tile a plan doesn't include doesn't dead-end at a
  /// 403 when tapped.
  final List<String> featureFlags;

  /// The gym's ISO currency code and its own display symbol (Settings >
  /// Regional) — part of the public resolve, so every staff role and members
  /// get it without the staff-only `GET /settings/business` (403 for
  /// receptionist/trainer). Fed into `AppCurrency` by
  /// `PublicTenantRepository.resolve`.
  final String currency;
  final String currencySymbol;

  /// Value equality over every field (flags compared order-insensitively), so
  /// `SessionCubit.refreshTenant` can tell a real change from a re-fetch of the
  /// same gym.
  @override
  List<Object?> get props => [
        slug,
        name,
        status,
        maintenanceMode,
        primaryColor,
        logoUrl,
        maintenanceMessage,
        ([...featureFlags]..sort()).join(','),
        currency,
        currencySymbol,
      ];

  /// First two letters of each of the first two words — "Kaushal Fitness
  /// Studio" -> "KF" — used by [BrandMark.initials] when there's no logo.
  String get initials {
    final words =
        name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    if (words.isEmpty) return '?';
    if (words.length == 1) {
      return words.first
          .substring(0, words.first.length.clamp(0, 2))
          .toUpperCase();
    }
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  factory TenantBranding.fromJson(Map<String, dynamic> json) {
    final branding = json['branding'] as Map<String, dynamic>? ?? const {};
    return TenantBranding(
      slug: json['slug'] as String? ?? '',
      name: json['name'] as String? ?? '',
      status: json['status'] as String? ?? 'TRIAL',
      maintenanceMode: json['maintenanceMode'] as bool? ?? false,
      primaryColor: branding['primaryColor'] as String? ?? '',
      logoUrl: branding['logoUrl'] as String?,
      maintenanceMessage: _nonBlank(json['maintenanceMessage']),
      featureFlags: (json['featureFlags'] as List?)?.cast<String>() ?? const [],
      currency: _nonBlank(json['currency']) ?? 'INR',
      currencySymbol: _nonBlank(json['currencySymbol']) ?? '₹',
    );
  }

  static String? _nonBlank(Object? v) {
    if (v is! String) return null;
    final t = v.trim();
    return t.isEmpty ? null : t;
  }
}
