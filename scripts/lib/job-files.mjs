// job-files.mjs — which files in a jobs/ directory the scheduler may run.
//
// The scheduler discovers jobs by listing a directory, so everything a job
// keeps NEXT to itself has to be excluded by name. Three call sites in
// run-jobs.mjs asked the same question with the same hand-written condition,
// which is two chances to fix a bug in two of them and miss the third.
//
// A job is `<name>.mjs` and nothing else:
//   · `lib.mjs` is the directory's shared helper — imported, never run.
//   · `<name>.lib.mjs` is ONE job's pure sibling: its rules, unit-tested on
//     their own, imported by `<name>.mjs`. Left discoverable it is loaded as a
//     job, has no run(), and fails EVERY HOUR — each failure writing a
//     scheduled_job.failed event and sending an Alertas message with buttons,
//     until the day's circuit opens, and again tomorrow. One helper file would
//     alert forever.
//   · `*.test.mjs` is a test — `<name>.lib.test.mjs` included, which ends in
//     `.test.mjs` and is caught by the same rule.

/** True for a file the scheduler may import and run as a job. */
export const isJobFile = (file) => {
  const f = String(file ?? '');
  return f.endsWith('.mjs')
    && !f.endsWith('.test.mjs')
    && f !== 'lib.mjs'
    && !f.endsWith('.lib.mjs');
};
