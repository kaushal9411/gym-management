/** Tenant branding as delivered by the public resolve endpoint. */
export interface TenantBranding {
  /** Primary brand color as an oklch()/hex CSS color — drives --primary/--ring. */
  primaryColor: string;
  /** Readable foreground on the primary color. */
  primaryForeground: string;
  /** Accent color for secondary actions/badges. */
  secondaryColor: string;
  /** Optional hosted logo; when absent the initials mark is rendered. */
  logoUrl?: string;
  faviconUrl?: string;
  /** Optional background image behind the auth (login/register/etc.) hero panel. */
  loginBackgroundUrl?: string;
  /** Optional banner image for the dashboard header. */
  dashboardBannerUrl?: string;
  /** Short welcome line shown on the login screen. */
  welcomeMessage: string;
}

/** Matches the backend's TenantStatus enum verbatim — no translation layer to keep in sync. */
export type TenantStatus = 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'CANCELLED';

export interface TenantSubscriptionSummary {
  status: string;
  planSlug: string;
  planName: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
}

export interface TenantBranch {
  id: string;
  name: string;
  timezone: string;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  maintenanceMode: boolean;
  /** Message from the platform-wide maintenance switch (super admin Settings), when that is what is on. */
  maintenanceMessage?: string | null;
  branding: TenantBranding;
  timezone: string;
  currency: string;
  /** The gym's own display symbol (Settings > Regional). Comes with the public tenant resolve, so every role can read it. */
  currencySymbol?: string;
  locale: string;
  subscription: TenantSubscriptionSummary | null;
  /** Enabled module keys — the source of truth for the sidebar's feature-flag filtering. */
  featureFlags: string[];
  defaultBranch: TenantBranch | null;
  /** The super-admin-configured platform/app name (`GET /public/platform-config`) — distinct from `name`, which is the GYM's name. Used for "Powered by <platformName>" style copy regardless of which tenant is loaded. Defaults to "FitCloud" until resolved or if the call fails. */
  platformName: string;
  /** Support email from the super admin's Company Information (`GET /public/platform-config`), when set — shown on the maintenance page. */
  supportEmail?: string | null;
}

/** The platform itself, used on non-tenant hosts (localhost, fitcloud.com) or when resolution fails. */
export const PLATFORM_TENANT: Tenant = {
  id: 'platform',
  slug: '',
  name: 'FitCloud',
  status: 'ACTIVE',
  maintenanceMode: false,
  branding: {
    primaryColor: 'oklch(0.51 0.23 277)',
    primaryForeground: 'oklch(0.985 0 0)',
    secondaryColor: 'oklch(0.62 0.2 277)',
    welcomeMessage: 'The operating system for modern gyms.',
  },
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  currencySymbol: '₹',
  locale: 'en',
  subscription: null,
  featureFlags: [],
  defaultBranch: null,
  platformName: 'FitCloud',
};
