import { StrictMode, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { RealtimeProvider } from './realtime/provider.js';
import { AppLayout } from './app-layout.js';
import { DashboardPage } from './features/dashboard/page.js';
import { AboutPage } from './features/about/page.js';
import './style.css';
import { ConfigurationPage } from './features/configuration/page.js';

const ServersPage = lazy(() =>
  import('./features/servers/page.js').then((module) => ({ default: module.ServersPage })),
);
const JobsPage = lazy(() =>
  import('./features/jobs/page.js').then((module) => ({ default: module.JobsPage })),
);
const EventsPage = lazy(() =>
  import('./features/events/page.js').then((module) => ({ default: module.EventsPage })),
);
const ConverterPage = lazy(() =>
  import('./features/converter/page.js').then((module) => ({ default: module.ConverterPage })),
);
const SmartListsPage = lazy(() =>
  import('./features/smart-lists/page.js').then((module) => ({ default: module.SmartListsPage })),
);
const NotificationsPage = lazy(() =>
  import('./features/notifications/page.js').then((module) => ({
    default: module.NotificationsPage,
  })),
);

const LibraryWatchPage = lazy(() =>
  import('./features/library-watch/page.js').then((module) => ({
    default: module.LibraryWatchPage,
  })),
);
const AbsMetricsPage = lazy(() =>
  import('./features/abs-metrics/page.js').then((module) => ({ default: module.AbsMetricsPage })),
);
const RssProxyPage = lazy(() =>
  import('./features/rss-proxy/page.js').then((module) => ({ default: module.RssProxyPage })),
);
const queryClient = new QueryClient();
const rootRoute = createRootRoute({ component: AppLayout });

const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: DashboardPage,
});
const serversRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/servers',
  component: ServersPage,
});
const jobsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/jobs',
  component: JobsPage,
});
const eventsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/events',
  component: EventsPage,
});
const conversionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/conversions',
  component: ConverterPage,
});
const smartListsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/smart-lists',
  component: SmartListsPage,
});
const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  component: NotificationsPage,
});

const libraryWatchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/library-watching',
  component: LibraryWatchPage,
});

const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/about',
  component: AboutPage,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/configuration',
      component: ConfigurationPage,
    }),
    dashboardRoute,
    serversRoute,
    jobsRoute,
    eventsRoute,
    conversionsRoute,
    smartListsRoute,
    notificationsRoute,
    libraryWatchRoute,
    createRoute({ getParentRoute: () => rootRoute, path: '/proxy/rss', component: RssProxyPage }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/proxy/metrics',
      component: AbsMetricsPage,
    }),
    aboutRoute,
  ]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing root element');
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RealtimeProvider>
        <RouterProvider router={router} />
      </RealtimeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
