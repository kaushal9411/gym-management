'use client';

import { useMutation, useQuery } from '@tanstack/react-query';

import { memberSessionEstablished } from '@/features/member-portal/store/member-auth-slice';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { authService } from '../services/auth.service';
import {
  authFailed,
  authReset,
  authStarted,
  otpChallengeIssued,
  selectIsAuthenticated,
  sessionEstablished,
} from '../store/auth-slice';
import { AuthServiceError, type LoginPayload, type VerifyOtpPayload } from '../types';

/** Narrow unknown errors into the typed catalog for consistent UX mapping. */
export function toAuthError(error: unknown): AuthServiceError {
  if (error instanceof AuthServiceError) return error;
  return new AuthServiceError('UNKNOWN', 'Something went wrong. Please try again.');
}

export function useLogin() {
  const dispatch = useAppDispatch();
  return useMutation({
    mutationFn: (payload: LoginPayload) => authService.login(payload),
    onMutate: () => dispatch(authStarted()),
    onSuccess: (result) => {
      if (result.kind === 'success') {
        dispatch(sessionEstablished({ user: result.user, permissions: result.permissions, tokens: result.tokens }));
      } else if (result.kind === 'otp_required') {
        dispatch(otpChallengeIssued({ email: result.email, flow: result.flow }));
      }
      // 'mfa_setup_required' has no Redux state of its own — login-form.tsx redirects using the mutation result directly.
    },
    onError: (error) => {
      const { code, message } = toAuthError(error);
      dispatch(authFailed({ code, message }));
    },
  });
}

export function useRegisterGym() {
  return useMutation({ mutationFn: authService.registerGym.bind(authService) });
}

export function useForgotPassword() {
  return useMutation({ mutationFn: authService.requestPasswordReset.bind(authService) });
}

export function useResetPassword() {
  return useMutation({ mutationFn: authService.resetPassword.bind(authService) });
}

export function useChangePassword() {
  return useMutation({ mutationFn: authService.changePassword.bind(authService) });
}

export function useVerifyEmail(token: string) {
  return useQuery({
    queryKey: ['auth', 'verify-email', token],
    queryFn: () => authService.verifyEmail(token),
    enabled: token.length > 0,
    retry: false,
    staleTime: Infinity,
  });
}

export function useResendVerification() {
  return useMutation({ mutationFn: authService.resendVerificationEmail.bind(authService) });
}

export function useVerifyOtp() {
  const dispatch = useAppDispatch();
  return useMutation({
    mutationFn: (payload: VerifyOtpPayload) => authService.verifyOtp(payload),
    onMutate: () => dispatch(authStarted()),
    onSuccess: (session) => dispatch(sessionEstablished(session)),
    onError: (error) => {
      const { code, message } = toAuthError(error);
      dispatch(authFailed({ code, message }));
    },
  });
}

export function useResendOtp() {
  return useMutation({ mutationFn: authService.resendOtp.bind(authService) });
}

// ── Phone-number login ──────────────────────────────────────────────────

export function useRequestPhoneOtp() {
  return useMutation({ mutationFn: authService.requestPhoneOtp.bind(authService) });
}

/** Staff results are handled like `useLogin` (2FA still challenges after a correct code); a member result opens the member-portal session instead. */
export function useVerifyPhoneOtp() {
  const dispatch = useAppDispatch();
  return useMutation({
    mutationFn: ({ phone, code }: { phone: string; code: string }) => authService.verifyPhoneOtp(phone, code),
    onMutate: () => dispatch(authStarted()),
    onSuccess: (result) => {
      if (result.kind === 'member') {
        dispatch(authReset());
        dispatch(memberSessionEstablished({ member: result.member, tokens: result.tokens }));
      } else if (result.kind === 'success') {
        dispatch(sessionEstablished({ user: result.user, permissions: result.permissions, tokens: result.tokens }));
      } else if (result.kind === 'otp_required') {
        dispatch(otpChallengeIssued({ email: result.email, flow: result.flow }));
      }
    },
    onError: (error) => {
      const { code, message } = toAuthError(error);
      dispatch(authFailed({ code, message }));
    },
  });
}

export function useResendPhoneOtp() {
  return useMutation({ mutationFn: authService.resendPhoneOtp.bind(authService) });
}

export function useInvitation(token: string) {
  return useQuery({
    queryKey: ['auth', 'invitation', token],
    queryFn: () => authService.getInvitation(token),
    retry: false,
    staleTime: Infinity,
  });
}

export function useAcceptInvitation() {
  return useMutation({ mutationFn: authService.acceptInvitation.bind(authService) });
}

// ── Two-factor authentication ────────────────────────────────────────────

/** Confirms the mandatory-setup grace flow AND completes login in one step — establishes a real session. */
export function useConfirmMfaSetup() {
  const dispatch = useAppDispatch();
  return useMutation({
    mutationFn: ({ setupToken, code }: { setupToken: string; code: string }) => authService.confirmMfaSetup(setupToken, code),
    onMutate: () => dispatch(authStarted()),
    onSuccess: (result) => dispatch(sessionEstablished({ user: result.user, permissions: result.permissions, tokens: result.tokens })),
    onError: (error) => {
      const { code, message } = toAuthError(error);
      dispatch(authFailed({ code, message }));
    },
  });
}

export function useConfirmTwoFactorSetup() {
  return useMutation({ mutationFn: (code: string) => authService.confirmTwoFactorSetup(code) });
}

export function useDisableTwoFactor() {
  return useMutation({ mutationFn: (password: string) => authService.disableTwoFactor(password) });
}

export function useRegenerateBackupCodes() {
  return useMutation({ mutationFn: (code: string) => authService.regenerateBackupCodes(code) });
}

/**
 * Aggregate auth hook — the one most components should reach for. Combines
 * session state (Redux) with the login mutation so callers don't need to
 * wire both up themselves.
 */
export function useAuth() {
  const login = useLogin();
  const session = useAppSelector((state) => state.auth);
  const isAuthenticated = useAppSelector(selectIsAuthenticated);

  return {
    user: session.user,
    isAuthenticated,
    isBootstrapping: session.bootstrapping,
    status: session.status,
    error: session.error,
    login: login.mutate,
    loginAsync: login.mutateAsync,
    isLoggingIn: login.isPending,
  };
}
