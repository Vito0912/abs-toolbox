import type { RouterImplementation } from '../types.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers } from '../types.js';
import { errorMessage } from './errors.js';

export function notificationsRoutes({ notifications }: ApiControllers) {
  return {
    deleteNotificationRule: async ({ params }) => {
      try {
        return (await notifications.deleteRule(params.id))
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Notification rule not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },
    deleteNotificationChannel: async ({ params }) => {
      try {
        return (await notifications.deleteChannel(params.id))
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Notification channel not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },
    deleteNotificationTemplate: async ({ params }) => {
      try {
        return (await notifications.deleteTemplate(params.id))
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Notification template not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },
    notificationChannels: async () => ({ status: 200, body: await notifications.channels() }),
    notificationTemplates: async () => ({ status: 200, body: await notifications.templates() }),
    notificationRules: async () => ({ status: 200, body: await notifications.rules() }),
    notificationDeliveries: async () => ({ status: 200, body: await notifications.deliveries() }),
    notificationActions: async ({ params }) => ({
      status: 200,
      body: await notifications.actions(params.ruleId),
    }),

    createNotificationChannel: async ({ body }) => {
      try {
        return { status: 201, body: await notifications.createChannel(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateNotificationChannel: async ({ params, body }) => {
      try {
        const channel = await notifications.updateChannel(params.id, body);

        return channel
          ? { status: 200, body: channel }
          : { status: 404, body: { error: 'Notification channel not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    testNotificationChannel: async ({ params }) => {
      try {
        const delivered = await notifications.testChannel(params.id);
        return delivered === null
          ? { status: 404, body: { error: 'Channel not found' } }
          : { status: 200, body: { delivered } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createNotificationTemplate: async ({ body }) => {
      try {
        return { status: 201, body: await notifications.createTemplate(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateNotificationTemplate: async ({ params, body }) => {
      try {
        const template = await notifications.updateTemplate(params.id, body);

        return template
          ? { status: 200, body: template }
          : { status: 404, body: { error: 'Notification template not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createNotificationRule: async ({ body }) => {
      try {
        return { status: 201, body: await notifications.createRule(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    setNotificationRuleEnabled: async ({ params, body }) => {
      try {
        const rule = await notifications.setRuleEnabled(params.id, body.enabled);
        return rule
          ? { status: 200, body: rule }
          : { status: 404, body: { error: 'Notification rule not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createNotificationAutomation: async ({ body }) => {
      try {
        return { status: 201, body: await notifications.createAutomation(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateNotificationAutomation: async ({ params, body }) => {
      try {
        const updated = await notifications.updateAutomation(params.id, body);
        return updated
          ? { status: 200, body: updated }
          : { status: 404, body: { error: 'Notification rule not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createNotificationAction: async ({ body }) => {
      try {
        return { status: 201, body: await notifications.createAction(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    previewNotification: async ({ body }) => {
      try {
        return {
          status: 200,
          body: await notifications.preview(body.title, body.body, body.eventType, body.context),
        };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}
