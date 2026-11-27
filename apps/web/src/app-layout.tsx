import { Button } from './components/ui/button.js';
import { Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet } from '@tanstack/react-router';
import { meResponseSchema } from '@abs-toolbox/contracts/api';
import { api, AuthenticationRequiredError } from './lib/api.js';
import { LoadingState } from './components/ui/state.js';

const navigationGroups = [
  {
    label: 'Tools',
    links: [
      ['/conversions', 'Conversions'],
      ['/smart-lists', 'Smart Collections'],
      ['/notifications', 'Notifications'],
      ['/library-watching', 'Library Watching'],
    ],
  },
  {
    label: 'Proxy',
    links: [
      ['/proxy/rss', 'RSS Proxy'],
      ['/proxy/metrics', 'ABS Metrics'],
    ],
  },
  {
    label: 'Management',
    links: [
      ['/', 'Dashboard'],
      ['/servers', 'Servers'],
      ['/configuration', 'Configuration'],
      ['/jobs', 'Jobs'],
      ['/events', 'Events'],
    ],
  },
] as const;

export function AppLayout() {
  const [showNavigation, setShowNavigation] = useState(false);
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const result = await api.me();
      if (result.status === 401) throw new AuthenticationRequiredError('Sign in required');
      if (result.status !== 200)
        throw new Error(
          'Could not connect to the Toolbox API. Check that the backend is running on port 3000.',
        );
      return meResponseSchema.parse(result.body);
    },
    retry: false,
  });

  if (me.isPending) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-300">
        <div className="w-full max-w-sm px-5">
          <LoadingState label="Loading Toolbox…" />
        </div>
      </main>
    );
  }

  if (me.isError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-6 text-zinc-100">
        <div className="panel max-w-md text-center">
          <h1>Audiobookshelf Toolbox</h1>
          {me.error instanceof AuthenticationRequiredError ? (
            <a className="button-primary inline-block" href="/auth/login">
              Sign in
            </a>
          ) : (
            <>
              <p role="alert">
                Could not connect to the Toolbox API. Check that the backend is running on port
                3000.
              </p>
              <Button className="button-secondary" onClick={() => void me.refetch()}>
                Retry
              </Button>
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <aside className="sidebar">
        <div className="flex items-center justify-between gap-3 md:mb-5 md:block">
          <div>
            <div className="text-xs text-zinc-400">Audiobookshelf</div>
            <div className="text-xl font-semibold">Toolbox</div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="md:hidden"
            aria-expanded={showNavigation}
            aria-controls="main-navigation"
            onClick={() => setShowNavigation((current) => !current)}
          >
            Menu
          </Button>
        </div>

        <nav
          id="main-navigation"
          className={`${showNavigation ? 'block' : 'hidden'} space-y-4 pt-3 md:block md:space-y-6 md:pt-0`}
          aria-label="Main navigation"
        >
          {navigationGroups.map((group) => (
            <div key={group.label}>
              <div className="mb-2 px-3 text-xs font-medium text-zinc-500">{group.label}</div>
              <div className="flex gap-1 overflow-x-auto md:block md:space-y-1">
                {group.links.map(([to, label]) => (
                  <Link
                    key={to}
                    to={to}
                    className="nav-link shrink-0"
                    activeProps={{ className: 'nav-link active' }}
                    activeOptions={{ exact: true }}
                    onClick={() => setShowNavigation(false)}
                  >
                    {label}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div
          className={`${showNavigation ? 'block' : 'hidden'} border-t border-zinc-800 pt-3 md:mt-auto md:block`}
        >
          <Link
            to="/about"
            className="nav-link"
            activeProps={{ className: 'nav-link active' }}
            onClick={() => setShowNavigation(false)}
          >
            About
          </Link>
        </div>
      </aside>

      <main className="main-content">
        {me.data.authMode === 'disabled' ? (
          <div className="mb-5 rounded-lg border border-amber-700/50 bg-amber-900/20 px-4 py-2 text-sm text-amber-300">
            ⚠ Authentication disabled
          </div>
        ) : (
          <div className="mb-5 flex items-center justify-end gap-4 text-sm text-zinc-400">
            <span>{me.data.displayName}</span>
            <Button
              className="button-secondary"
              onClick={async () => {
                await fetch('/auth/logout', { method: 'POST' });
                window.location.reload();
              }}
            >
              Sign out
            </Button>
          </div>
        )}
        <Suspense fallback={<LoadingState label="Loading page…" />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
