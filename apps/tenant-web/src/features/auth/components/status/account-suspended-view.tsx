'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { Ban, LifeBuoy, Mail, PauseCircle, UserRound } from 'lucide-react';

import { ThemeToggle } from '@/components/theme-toggle';
import { LoginHero } from '@/features/auth/components/login-hero';
import { TenantLogo } from '@/features/tenant/components/tenant-logo';
import { useTenant } from '@/features/tenant/tenant-provider';
import { cn } from '@/lib/utils';

const SUPPORT_EMAIL = 'support@fitcloud.com';

const containerVariants = { hidden: {}, show: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } } };
const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: 'easeOut' as const } },
};

/**
 * Shown when an account is suspended (ACCOUNT_SUSPENDED → /account-suspended).
 * Static page: tenant branding + who to contact. Same neon-glass shell as
 * `/login` and the onboarding handoff; the ring and glow are decoration only
 * and stop under reduced motion.
 */
export function AccountSuspendedView() {
  const tenant = useTenant();
  const reduce = useReducedMotion() ?? false;

  const steps = [
    { icon: UserRound, label: 'Contact your gym owner', hint: 'They can restore your access' },
    { icon: LifeBuoy, label: `Email ${tenant.platformName} support`, hint: 'If your gym owner is unavailable' },
  ];

  return (
    <div className={cn('relative flex min-h-dvh flex-col overflow-hidden', tenant.branding.loginBackgroundUrl && 'dark')}>
      <style>{`
        @keyframes suspended-spin { to { transform: rotate(360deg); } }
        @keyframes suspended-pulse { 0%, 100% { opacity: .5; transform: scale(1); } 50% { opacity: .9; transform: scale(1.12); } }
        .suspended-ring {
          background: conic-gradient(from 0deg, transparent 0deg, rgba(224,39,27,.95) 90deg, rgba(255,138,61,.95) 180deg, rgba(34,211,238,.85) 270deg, transparent 350deg);
          -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3px));
          mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3px));
          animation: suspended-spin 6s linear infinite;
        }
        .suspended-glow { animation: suspended-pulse 3.2s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .suspended-ring, .suspended-glow { animation: none !important; } }
        .login-glass-card { background: linear-gradient(180deg, rgba(255,255,255,0.88) 0%, rgba(255,255,255,0.72) 100%); }
        .dark .login-glass-card { background: linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.03) 100%); }
        .login-ripple-btn {
          background-image: linear-gradient(135deg, #ff8a3d 0%, #ff5a1f 45%, #e0271b 100%);
          transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s ease-out;
          box-shadow: 0 8px 24px -6px rgba(255, 90, 31, 0.55);
        }
        .login-ripple-btn:hover { transform: translateY(-2px); box-shadow: 0 16px 36px -8px rgba(255, 90, 31, 0.7); }
        .login-ripple-btn:active { transform: translateY(0) scale(0.98); }
        @media (prefers-reduced-motion: reduce) { .login-ripple-btn, .login-ripple-btn:hover { transform: none; } }
      `}</style>

      <LoginHero backgroundImageUrl={tenant.branding.loginBackgroundUrl} />

      <div className="absolute right-3 top-3 z-20 sm:right-5 sm:top-4">
        <ThemeToggle />
      </div>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <motion.div initial={reduce ? false : { opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.45, ease: 'easeOut' }} className="w-full max-w-md">
          <motion.div variants={containerVariants} initial={reduce ? false : 'hidden'} animate="show">
            <motion.div
              variants={itemVariants}
              className="login-glass-card relative overflow-hidden rounded-4xl border border-foreground/10 p-6 shadow-[0_0_60px_-15px_rgba(224,39,27,0.3),0_0_80px_-20px_rgba(34,211,238,0.15)] backdrop-blur-2xl sm:p-8"
            >
              {/* Top accent bar */}
              <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#e0271b] via-[#ff8a3d] to-[#22d3ee]" />

              {/* Brand mark */}
              <motion.div variants={itemVariants} className="mb-6 flex flex-col items-center gap-3 text-center">
                <div className="flex size-14 items-center justify-center rounded-2xl border border-foreground/10 bg-foreground/5 p-2 shadow-[0_0_24px_rgba(255,138,61,0.25)]">
                  <TenantLogo size="lg" className="size-full rounded-xl" />
                </div>
                <div>
                  <p className="text-base font-bold uppercase tracking-wide text-foreground">{tenant.name}</p>
                  <p className="text-[11px] uppercase tracking-[0.2em] text-foreground/40">Gym Portal</p>
                </div>
              </motion.div>

              <div className="flex flex-col items-center gap-6 text-center">
                {/* Suspended medallion */}
                <motion.div
                  variants={itemVariants}
                  className="relative size-28"
                >
                  <div aria-hidden className="suspended-glow absolute inset-1 rounded-full bg-[radial-gradient(circle,rgba(224,39,27,0.35)_0%,transparent_70%)] blur-md" />
                  <div aria-hidden className="suspended-ring absolute inset-0 rounded-full" />
                  <motion.div
                    initial={reduce ? false : { scale: 0.5, rotate: -25, opacity: 0 }}
                    animate={{ scale: 1, rotate: 0, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 220, damping: 15, delay: reduce ? 0 : 0.25 }}
                    className="absolute inset-2.5 flex items-center justify-center rounded-full border border-destructive/30 bg-gradient-to-br from-[#ff5a1f]/15 via-destructive/10 to-transparent"
                  >
                    <Ban className="size-11 text-destructive" strokeWidth={1.75} aria-hidden />
                  </motion.div>
                  <motion.span
                    initial={reduce ? false : { scale: 0, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 14, delay: reduce ? 0 : 0.45 }}
                    className="absolute -bottom-0.5 -right-0.5 flex size-9 items-center justify-center rounded-full border-2 border-background bg-gradient-to-br from-[#ff8a3d] to-[#e0271b] text-white shadow-[0_6px_16px_-4px_rgba(224,39,27,0.6)]"
                  >
                    <PauseCircle className="size-4.5" aria-hidden />
                  </motion.span>
                </motion.div>

                <motion.div variants={itemVariants} className="space-y-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-destructive">
                    <span aria-hidden className="size-1.5 rounded-full bg-destructive" />
                    Account suspended
                  </span>
                  <h1 className="text-2xl font-bold tracking-tight text-foreground">This account is suspended</h1>
                  <p className="text-sm text-foreground/60">
                    Your account has been suspended by your gym&apos;s administrator. Contact your gym owner to restore access.
                  </p>
                </motion.div>

                {/* Who to contact */}
                <ol className="w-full space-y-2 text-left">
                  {steps.map((step, i) => {
                    const Icon = step.icon;
                    return (
                      <motion.li
                        key={step.label}
                        initial={reduce ? false : { opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: reduce ? 0 : 0.35 + i * 0.1, duration: 0.3 }}
                        className="flex items-center gap-3 rounded-xl border border-foreground/10 bg-foreground/[0.03] px-3 py-2.5"
                      >
                        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full', i === 0 ? 'bg-[#ff5a1f]/15 text-[#ff5a1f]' : 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400')}>
                          <Icon className="size-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-foreground">{step.label}</span>
                          <span className="block text-xs text-foreground/50">{step.hint}</span>
                        </span>
                      </motion.li>
                    );
                  })}
                </ol>

                <motion.div variants={itemVariants} className="w-full space-y-3">
                  <a
                    href={`mailto:${SUPPORT_EMAIL}`}
                    className="login-ripple-btn relative flex h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-lg border-0 text-[15px] font-bold uppercase tracking-wide text-white"
                  >
                    <Mail className="size-4" aria-hidden /> Contact support
                  </a>
                  <p className="text-xs text-foreground/50">
                    Support:{' '}
                    <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-primary underline underline-offset-4 hover:no-underline">
                      {SUPPORT_EMAIL}
                    </a>
                  </p>
                </motion.div>
              </div>
            </motion.div>

            <motion.p variants={itemVariants} className="mt-8 text-center text-[11px] text-foreground/30">
              Powered by <span className="font-semibold text-foreground/45">{tenant.platformName}</span> · © {new Date().getFullYear()}
            </motion.p>
          </motion.div>
        </motion.div>
      </main>
    </div>
  );
}
