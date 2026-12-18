if (process.env.SENTRY_DSN !== undefined) {
  // Instrument the libraries, such as pg, that are loaded before Sentry is configured.
  await import('@sentry/node/import');
  const { configureSentry } = await import('./utils/sentry.js');
  configureSentry({
    sentryEnvironment: process.env.SENTRY_ENVIRONMENT,
    sentryDsn: process.env.SENTRY_DSN,
    tracesSampleRate: process.env.SENTRY_TRACES_SAMPLE_RATE,
    profileSampleRate: process.env.SENTRY_PROFILE_SAMPLE_RATE,
  });
}
