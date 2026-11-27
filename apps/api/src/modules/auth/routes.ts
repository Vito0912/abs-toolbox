import { hashOpaqueToken } from '@abs-toolbox/database';
import cookiePlugin from '@fastify/cookie';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Server as SocketIoServer } from 'socket.io';
import type { ToolboxClientEvents, ToolboxServerEvents } from '@abs-toolbox/contracts/realtime';
import type { AuthService } from './service.js';

const sessionCookie = 'toolbox_session';
const stateCookie = 'toolbox_oidc_state';

export async function registerAuthRoutes(
  app: FastifyInstance,
  io: SocketIoServer<ToolboxClientEvents, ToolboxServerEvents>,
  auth: AuthService,
  publicUrl: string,
): Promise<void> {
  await app.register(cookiePlugin);

  function allowedRequestOrigin(request: FastifyRequest): boolean {
    return auth.allowedOrigin(request.headers.origin, {
      host: request.headers.host,
      protocol: request.protocol,
      fetchSite:
        typeof request.headers['sec-fetch-site'] === 'string'
          ? request.headers['sec-fetch-site']
          : undefined,
    });
  }

  app.get('/auth/login', async (_request, reply) => {
    if (auth.mode === 'disabled') {
      return reply.redirect('/');
    }

    const login = await auth.login();
    reply.setCookie(stateCookie, login.state, {
      httpOnly: true,
      secure: auth.secureCookies,
      sameSite: 'lax',
      path: '/auth/callback',
      maxAge: 600,
    });

    return reply.redirect(login.url);
  });

  app.get('/auth/callback', async (request, reply) => {
    if (auth.mode === 'disabled') {
      return reply.redirect('/');
    }

    try {
      const currentUrl = new URL(request.raw.url ?? '/auth/callback', publicUrl);
      const result = await auth.callback(currentUrl, request.cookies[stateCookie]);

      reply.clearCookie(stateCookie, { path: '/auth/callback' });
      reply.setCookie(sessionCookie, result.sessionToken, {
        httpOnly: true,
        secure: auth.secureCookies,
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
      });

      return reply.redirect('/');
    } catch {
      reply.clearCookie(stateCookie, { path: '/auth/callback' });
      app.log.warn('OIDC callback failed');
      return reply.code(401).send({ error: 'Login failed' });
    }
  });

  app.post('/auth/logout', async (request, reply) => {
    if (auth.mode === 'oidc' && !allowedRequestOrigin(request)) {
      return reply.code(403).send({ error: 'Origin mismatch' });
    }

    const token = request.cookies[sessionCookie];
    await auth.logout(token);
    if (token) {
      for (const socket of io.sockets.sockets.values()) {
        if (socket.data.sessionHash === hashOpaqueToken(token)) socket.disconnect(true);
      }
    }
    reply.clearCookie(sessionCookie, { path: '/' });
    return { loggedOut: true };
  });

  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url ?? request.url.split('?')[0] ?? '';
    const protectedRoute = route.startsWith('/api/') || route === '/metrics';
    if (
      protectedRoute &&
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
      request.headers.origin &&
      !allowedRequestOrigin(request)
    ) {
      return reply.code(403).send({ error: 'Origin mismatch' });
    }
    if (auth.mode === 'disabled' || !protectedRoute) {
      return;
    }

    const principal = await auth.principal(request.cookies[sessionCookie]);
    if (!principal) {
      return reply.code(401).send({ error: 'Authentication required' });
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !allowedRequestOrigin(request)) {
      return reply.code(403).send({ error: 'Origin mismatch' });
    }
  });

  io.use(async (socket, next) => {
    const origin = socket.handshake.headers.origin;
    if (
      origin &&
      !auth.allowedOrigin(origin, {
        host: socket.handshake.headers.host,
        protocol: socket.handshake.secure ? 'https' : 'http',
        fetchSite:
          typeof socket.handshake.headers['sec-fetch-site'] === 'string'
            ? socket.handshake.headers['sec-fetch-site']
            : undefined,
      })
    ) {
      return next(new Error('Origin mismatch'));
    }
    if (auth.mode === 'disabled') {
      return next();
    }

    try {
      const cookies = app.parseCookie(socket.handshake.headers.cookie ?? '');
      const principal = await auth.principal(cookies[sessionCookie]);
      if (!principal) {
        return next(new Error('Authentication required'));
      }

      socket.data.sessionHash = hashOpaqueToken(cookies[sessionCookie]!);
      next();
    } catch (error) {
      next(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
