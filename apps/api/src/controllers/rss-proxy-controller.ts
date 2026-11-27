import { rssFeedInputSchema, rssFeedUpdateSchema } from '@abs-toolbox/contracts/api';
import type { RssProxyService } from '../modules/rss-proxy/service.js';

export class RssProxyController {
  constructor(private readonly service: RssProxyService) {}
  state() {
    return this.service.state();
  }
  setEnabled(enabled: boolean) {
    return this.service.setEnabled(enabled);
  }
  create(input: unknown) {
    return this.service.create(rssFeedInputSchema.parse(input));
  }
  details(id: string) {
    return this.service.details(id);
  }
  update(id: string, input: unknown) {
    return this.service.update(id, rssFeedUpdateSchema.parse(input));
  }
  delete(id: string) {
    return this.service.delete(id);
  }
}
