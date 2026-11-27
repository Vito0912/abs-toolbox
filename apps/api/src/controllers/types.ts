import type { AbsMetricsController } from './abs-metrics-controller.js';
import type { AppRoute, AppRouter, ServerInferRequest, ServerInferResponses } from '@ts-rest/core';
import type { FastifyRequest } from 'fastify';
import type { RssProxyController } from './rss-proxy-controller.js';
import type { LibraryWatchController } from './library-watch-controller.js';
import type { z } from 'zod';
import type {
  smartListInputSchema,
  smartListUpdateSchema,
  userCaptureSchema,
  notificationChannelInputSchema,
  notificationChannelUpdateSchema,
  notificationRuleInputSchema,
  notificationTemplateInputSchema,
  notificationActionInputSchema,
  notificationAutomationInputSchema,
} from '@abs-toolbox/contracts/api';
import type { ServerController } from './server-controller.js';
import type { ConverterController } from './converter-controller.js';
import type { SmartListController } from './smart-list-controller.js';
import type { SqliteJobRepository } from '@abs-toolbox/database';
import type { NotificationController } from './notification-controller.js';
import type { AuthService } from '../modules/auth/service.js';
import type { SqliteAbsEventRepository } from '@abs-toolbox/database';

export type SmartListInput = z.infer<typeof smartListInputSchema>;
export type SmartListUpdateInput = z.infer<typeof smartListUpdateSchema>;
export type UserCaptureInput = z.infer<typeof userCaptureSchema>;
export type NotificationChannelInput = z.infer<typeof notificationChannelInputSchema>;
export type NotificationChannelUpdate = z.infer<typeof notificationChannelUpdateSchema>;
export type NotificationRuleInput = z.infer<typeof notificationRuleInputSchema>;
export type NotificationTemplateInput = z.infer<typeof notificationTemplateInputSchema>;
export type NotificationActionInput = z.infer<typeof notificationActionInputSchema>;
export type NotificationAutomationInput = z.infer<typeof notificationAutomationInputSchema>;

export interface ApiControllers {
  absMetrics: AbsMetricsController;
  rssProxy: RssProxyController;
  libraryWatch: LibraryWatchController;
  servers: ServerController;
  converter: ConverterController;
  smartLists: SmartListController;
  notifications: NotificationController;
  auth: AuthService;
  jobs: SqliteJobRepository;
  events: SqliteAbsEventRepository;
  isReady(): boolean;
}

export type RouterImplementation<T extends AppRouter> = {
  [K in keyof T]: T[K] extends AppRoute
    ? (
        input: ServerInferRequest<T[K]> & { request: FastifyRequest },
      ) => Promise<ServerInferResponses<T[K]>>
    : never;
};

export type ContractHandler = (input: {
  params?: unknown;
  query?: unknown;
  body?: unknown;
  request: FastifyRequest;
}) => Promise<{ status: number; body?: unknown; headers?: Record<string, string> }>;
