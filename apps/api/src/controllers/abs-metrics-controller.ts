import { absMetricsInputSchema } from '@abs-toolbox/contracts/api';
import type { AbsMetricsService } from '../modules/abs-metrics/service.js';

export class AbsMetricsController {
  constructor(private readonly service: AbsMetricsService) {}
  state() {
    return this.service.state();
  }
  data(serverId?: string, userId?: string) {
    return this.service.data(serverId, userId);
  }
  save(input: unknown) {
    return this.service.save(absMetricsInputSchema.parse(input));
  }
  sync() {
    return this.service.sync();
  }
}
