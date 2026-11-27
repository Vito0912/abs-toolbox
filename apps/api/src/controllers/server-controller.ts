import type { SqliteServerRepository } from '@abs-toolbox/database';
import type { AbsServerService } from '../modules/abs/server-service.js';
import type { ServerInput, ServerUpdateInput } from '../modules/abs/types.js';
import type { UserCaptureInput } from './types.js';

export class ServerController {
  constructor(
    private readonly repository: SqliteServerRepository,
    private readonly service: AbsServerService,
  ) {}

  async list() {
    const servers = await this.repository.list();

    return servers.map((server) => ({
      id: server.id,
      name: server.name,
      url: server.url,
      adminSocketConnected: this.service.isConnected(server.id),
    }));
  }

  async status() {
    const servers = await this.repository.list();

    return Promise.all(
      servers.map(async (server) => {
        const capture = await this.service.userCaptureSettings(server.id);

        return {
          id: server.id,
          name: server.name,
          adminSocketConnected: this.service.isConnected(server.id),
          reconciliationRequired: server.reconciliationRequired,
          userSocketsConnected: capture.connected,
          userSocketsConfigured: capture.mode === 'disabled' ? 0 : capture.selectedUserIds.length,
          captureMode: capture.mode,
          error: this.service.getError(server.id),
        };
      }),
    );
  }

  async test(input: ServerInput) {
    return this.service.test(input);
  }

  configuredForSecrets(): boolean {
    return this.service.configuredForSecrets;
  }

  async create(input: ServerInput) {
    if (!this.service.configuredForSecrets) {
      throw new Error('APP_MASTER_KEY must be configured before adding an ABS server');
    }

    const server = await this.service.create(input);

    return {
      id: server.id,
      name: server.name,
      url: server.url,
      adminSocketConnected: this.service.isConnected(server.id),
    };
  }

  async update(id: string, input: ServerUpdateInput) {
    const server = await this.service.update(id, input);
    if (!server) {
      return null;
    }

    return {
      id: server.id,
      name: server.name,
      url: server.url,
      adminSocketConnected: this.service.isConnected(server.id),
    };
  }

  async libraries(serverId: string) {
    const data = await (await this.service.adminRestClient(serverId)).libraries();

    return data.libraries.map((library) => ({ id: library.id, name: library.name }));
  }

  async searchBooks(serverId: string, libraryId: string, query: string) {
    return (await this.service.adminRestClient(serverId)).searchBooks(libraryId, query);
  }

  async filterData(serverId: string, libraryId: string) {
    const data = await (await this.service.adminRestClient(serverId)).libraryFilterData(libraryId);

    return {
      authors: data.authors.map((value) => value.name),
      authorOptions: data.authors,
      seriesOptions: data.series,
      narrators: data.narrators,
      genres: data.genres,
      tags: data.tags,
      series: data.series.map((value) => value.name),
      publishers: data.publishers,
      languages: data.languages,
      publishedDecades: data.publishedDecades,
    };
  }

  async users(serverId: string) {
    const users = await this.service.listUsers(serverId);

    return users.map((user) => ({
      userId: user.userId,
      username: user.username,
      userType: user.userType,
      selected: user.selected,
      socketConnected: user.socketConnected,
      usesPrimaryConnection: user.usesPrimaryConnection,
    }));
  }

  async capture(serverId: string, input: UserCaptureInput) {
    const connected = await this.service.configureUserCapture(
      serverId,
      input.mode,
      input.selectedUserIds,
      input.revokeManagedTokens,
    );

    return { mode: input.mode, connected };
  }

  captureSettings(serverId: string) {
    return this.service.userCaptureSettings(serverId);
  }

  async exists(serverId: string): Promise<boolean> {
    return (await this.repository.get(serverId)) !== null;
  }
}
