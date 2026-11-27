import { QueryStatus, StatusBadge } from '../../components/ui/state.js';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { jobResponseSchema } from '@abs-toolbox/contracts/api';
import { api } from '../../lib/api.js';

export function JobsPage() {
  const jobs = useQuery({
    queryKey: ['jobs'],
    queryFn: async () => z.array(jobResponseSchema).parse((await api.jobs()).body),
  });

  return (
    <section className="space-y-6">
      <header>
        <h1>Jobs</h1>
      </header>
      <div className="panel">
        <QueryStatus query={jobs} label="jobs" />
        {jobs.data?.length
          ? jobs.data.map((job) => (
              <div className="row items-start gap-4" key={job.id}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{job.kind.replaceAll('.', ' ')}</div>
                  <div className="text-xs text-zinc-500">
                    Created {new Date(job.createdAt).toLocaleString()} ·{' '}
                    {job.attempt === 0
                      ? 'Not started'
                      : `Attempt ${job.attempt} of ${job.maxAttempts}`}
                  </div>
                  {job.status === 'queued' && job.attempt > 0 && (
                    <p className="mt-2 text-xs text-amber-300">
                      Retry scheduled for {new Date(job.runAfter).toLocaleString()}
                    </p>
                  )}
                  {job.error && (
                    <p className="mt-2 break-words text-sm text-rose-300">{job.error}</p>
                  )}
                </div>
                <StatusBadge status={job.status} />
              </div>
            ))
          : jobs.isSuccess && <p className="text-sm text-zinc-400">No jobs yet.</p>}
      </div>
    </section>
  );
}
