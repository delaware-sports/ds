package app.delawaresports;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/** Checks the dates a few times a day, so reminders follow a changed date even if the app is not opened. */
public class Daily extends JobService {
    static void plan(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == 1) return;
        js.schedule(new JobInfo.Builder(1, new ComponentName(c, Daily.class)).setPeriodic(6 * Sync.HOUR).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build());
    }
    @Override public boolean onStartJob(final JobParameters p) { Sync.inBackground(this, new Runnable() { public void run() { jobFinished(p, false); } }); return true; }
    @Override public boolean onStopJob(JobParameters p) { return true; }
}
