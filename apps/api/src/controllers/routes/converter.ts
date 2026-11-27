import type { RouterImplementation } from '../types.js';
import { apiContract } from '@abs-toolbox/contracts/api';
import type { ApiControllers } from '../types.js';
import { errorMessage } from './errors.js';

export function converterRoutes({ converter }: ApiControllers) {
  return {
    conversionScanSettings: async () => ({ status: 200, body: await converter.scanSettings() }),
    updateConversionScanSettings: async ({ body }) => {
      try {
        return { status: 200, body: await converter.saveScanSettings(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },
    conversionProfiles: async () => ({ status: 200, body: await converter.profiles() }),
    conversionInputProfiles: async () => ({ status: 200, body: await converter.inputProfiles() }),
    conversionPolicies: async () => ({ status: 200, body: await converter.policies() }),
    conversionRules: async ({ params }) => ({
      status: 200,
      body: await converter.rules(params.policyId),
    }),
    conversionRuns: async () => ({ status: 200, body: await converter.runs() }),

    createConversionProfile: async ({ body }) => {
      try {
        return { status: 201, body: await converter.createProfile(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateConversionProfile: async ({ params, body }) => {
      try {
        const profile = await converter.updateProfile(params.id, body);
        return profile
          ? { status: 200, body: profile }
          : { status: 404, body: { error: 'Output profile not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createConversionInputProfile: async ({ body }) => {
      try {
        return { status: 201, body: await converter.createInputProfile(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateConversionInputProfile: async ({ params, body }) => {
      try {
        const profile = await converter.updateInputProfile(params.id, body);
        return profile
          ? { status: 200, body: profile }
          : { status: 404, body: { error: 'Input profile not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createConversionPolicy: async ({ body }) => {
      try {
        return { status: 201, body: await converter.createPolicy(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    updateConversionPolicy: async ({ params, body }) => {
      try {
        const policy = await converter.updatePolicy(params.id, body);
        return policy
          ? { status: 200, body: policy }
          : { status: 404, body: { error: 'Conversion policy not found' } };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createConversionRule: async ({ body }) => {
      try {
        return { status: 201, body: await converter.createRule(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    createConversionRules: async ({ body }) => {
      try {
        return {
          status: 201,
          body: await converter.createRules(body.policyId, body.inputProfileIds, body.profileId),
        };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    setConversionRuleEnabled: async ({ params, body }) => {
      const rule = await converter.setRuleEnabled(params.id, body.enabled);

      return rule
        ? { status: 200, body: rule }
        : { status: 404, body: { error: 'Conversion rule not found' } };
    },

    moveConversionRule: async ({ params, body }) => {
      const rules = await converter.moveRule(params.id, body.direction);

      return rules
        ? { status: 200, body: rules }
        : { status: 404, body: { error: 'Conversion rule not found' } };
    },

    deleteConversionProfile: async ({ params }) => {
      try {
        const deleted = await converter.deleteProfile(params.id);
        return deleted
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Output profile not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },

    deleteConversionInputProfile: async ({ params }) => {
      try {
        const deleted = await converter.deleteInputProfile(params.id);
        return deleted
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Input profile not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },

    deleteConversionPolicy: async ({ params }) => {
      try {
        const deleted = await converter.deletePolicy(params.id);
        return deleted
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Policy not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },

    deleteConversionRun: async ({ params }) => {
      try {
        const deleted = await converter.deleteRun(params.id);
        return deleted
          ? { status: 204, body: undefined }
          : { status: 404, body: { error: 'Conversion run not found' } };
      } catch (error) {
        return { status: 409, body: { error: errorMessage(error) } };
      }
    },

    deleteConversionRule: async ({ params }) => {
      const deleted = await converter.deleteRule(params.id);

      return deleted
        ? { status: 204, body: undefined }
        : { status: 404, body: { error: 'Conversion rule not found' } };
    },

    previewConversion: async ({ body }) => {
      try {
        return {
          status: 200,
          body: await converter.preview(body.serverId, body.itemId, body.policyId),
        };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    previewConversionBackfill: async ({ body }) => {
      try {
        return { status: 200, body: await converter.previewBackfill(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },

    startConversionBackfill: async ({ body }) => {
      try {
        return { status: 202, body: await converter.startBackfill(body) };
      } catch (error) {
        return { status: 422, body: { error: errorMessage(error) } };
      }
    },
  } satisfies Partial<RouterImplementation<typeof apiContract>>;
}
