import type { TenantStatus } from '@prisma/client';

/**
 * What the rest of the app is allowed to know about the resolved tenant —
 * extended in Prompt 10 with everything the portal shell's "Load Branding"
 * / "Load Feature Flags" / "Load Current Branch" initialization steps need,
 * so tenant-web can do all of it from ONE resolve call instead of five.
 */
export interface ResolvedTenant {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  /** This gym's own switch OR the platform-wide one (super admin Settings). */
  maintenanceMode: boolean;
  /** Message from the platform-wide switch, when that is what's on. */
  maintenanceMessage?: string | null;
  branding: {
    primaryColor: string;
    primaryForeground: string;
    secondaryColor: string;
    logoUrl?: string;
    faviconUrl?: string;
    loginBackgroundUrl?: string;
    dashboardBannerUrl?: string;
    emailLogoUrl?: string;
    welcomeMessage: string;
  };
  timezone: string;
  currency: string;
  /** The gym's own display symbol (Settings > Regional, e.g. ₹ / $). Public like the rest of this payload, so every role and the member portal read it without the 403-gated settings endpoint. */
  currencySymbol: string;
  locale: string;
  emailFromName: string | null;
  emailFromAddress: string | null;
  subscription: {
    status: string;
    planSlug: string;
    planName: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
  } | null;
  /** Enabled module keys only — a plain string[] is all the frontend's feature-flag guard needs. */
  featureFlags: string[];
  defaultBranch: { id: string; name: string; timezone: string } | null;
}

/** Minimal, public-safe row for the pre-login "pick your gym" list — name/slug/logo only, nothing else about the tenant. */
export interface PublicTenantSummary {
  slug: string;
  name: string;
  logoUrl: string | null;
}

export interface TenantRepositoryPort {
  findBySlug(slug: string): Promise<ResolvedTenantRecord | null>;
  findById(tenantId: string): Promise<ResolvedTenantRecord | null>;
  slugExists(slug: string): Promise<boolean>;
  createTenantWithSettings(input: CreateTenantInput): Promise<ResolvedTenantRecord>;
  listActive(): Promise<PublicTenantSummary[]>;
}

export interface ResolvedTenantRecord {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  trialEndsAt: Date | null;
  subscriptionExpiresAt: Date | null;
  maintenanceMode: boolean;
  settings: {
    branding: Record<string, unknown>;
    timezone: string;
    currency: string;
    /** Optional so records cached in Redis before this field existed still parse (5-minute TTL). */
    currencySymbol?: string;
    locale: string;
    emailFromName: string | null;
    emailFromAddress: string | null;
  } | null;
  branding: {
    primaryColor: string;
    primaryForeground: string;
    secondaryColor: string | null;
    logoUrl: string | null;
    faviconUrl: string | null;
    loginBackgroundUrl: string | null;
    dashboardBannerUrl: string | null;
    emailLogoUrl: string | null;
    welcomeMessage: string | null;
  } | null;
  subscriptions: Array<{
    status: string;
    trialEndsAt: Date | null;
    currentPeriodEnd: Date | null;
    plan: { slug: string; name: string };
  }>;
  modules: Array<{ key: string; enabled: boolean }>;
  branches: Array<{ id: string; name: string; timezone: string }>;
}

export interface CreateTenantInput {
  slug: string;
  name: string;
  trialDays: number;
}
