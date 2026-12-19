'use client';

import * as React from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useTenant } from '@/features/tenant/tenant-provider';
import { useAppDispatch } from '@/store/hooks';
import { notificationService } from '../services/notification.service';
import { unreadCountSet } from '../store/notification-slice';
import type { CreateNotificationInput, MessageLogListParams, NotificationListParams, NotificationStatsParams, NotificationTemplate, NotificationTemplateType, UpdateNotificationTemplateInput } from '../types';

/** `options.enabled` additionally turns the query (and its 60 s poll) off; it is ALWAYS off when the `notifications` module is disabled for the tenant (the API 403s every call). */
export function useNotifications(params: NotificationListParams = {}, options: { enabled?: boolean } = {}) {
  const dispatch = useAppDispatch();
  const moduleEnabled = useTenant().featureFlags.includes('notifications');
  const enabled = moduleEnabled && (options.enabled ?? true);
  const query = useQuery({
    queryKey: ['notifications', params],
    queryFn: () => notificationService.list(params),
    enabled,
    refetchInterval: enabled ? 60_000 : false,
    // Server-side category/search/unread filters change the key; keep the old rows on screen meanwhile.
    placeholderData: keepPreviousData,
  });

  React.useEffect(() => {
    if (query.data) dispatch(unreadCountSet(query.data.unreadCount));
  }, [query.data, dispatch]);

  return query;
}

/** Period stats for the /notifications dashboard. Key sits under ['notifications'] so mark-read / realtime invalidations refresh it. */
export function useNotificationStats(params: NotificationStatsParams, enabled = true) {
  return useQuery({
    queryKey: ['notifications', 'stats', params],
    queryFn: () => notificationService.stats(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useNotificationDetails(notificationId: string | null) {
  return useQuery({
    queryKey: ['notifications', 'detail', notificationId],
    queryFn: () => notificationService.getById(notificationId!),
    enabled: !!notificationId,
  });
}

export function useCreateNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateNotificationInput) => notificationService.create(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => notificationService.remove(notificationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => notificationService.markRead(notificationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => notificationService.markAllRead(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useNotificationTemplates(enabled = true) {
  return useQuery({
    queryKey: ['notifications', 'templates'],
    queryFn: () => notificationService.listTemplates(),
    enabled,
  });
}

/** Puts the saved template in the cache at once, then refetches it and everything that reads templates. */
function useApplyTemplate() {
  const queryClient = useQueryClient();
  return (saved: NotificationTemplate) => {
    queryClient.setQueryData<NotificationTemplate[]>(['notifications', 'templates'], (list) => list?.map((t) => (t.type === saved.type ? saved : t)));
    void queryClient.invalidateQueries({ queryKey: ['notifications', 'templates'] });
    // Automations + the Send-message template picker read these templates, so refresh them too.
    void queryClient.invalidateQueries({ queryKey: ['communications'] });
  };
}

export function useUpdateNotificationTemplate() {
  const apply = useApplyTemplate();
  return useMutation({
    mutationFn: ({ type, input }: { type: NotificationTemplateType; input: UpdateNotificationTemplateInput }) =>
      notificationService.updateTemplate(type, input),
    onSuccess: apply,
  });
}

export function useResetNotificationTemplate() {
  const apply = useApplyTemplate();
  return useMutation({
    mutationFn: (type: NotificationTemplateType) => notificationService.resetTemplate(type),
    onSuccess: apply,
  });
}

export function useMessageLog(params: MessageLogListParams = {}) {
  return useQuery({
    queryKey: ['notifications', 'message-log', params],
    queryFn: () => notificationService.listMessageLog(params),
    placeholderData: keepPreviousData,
  });
}
