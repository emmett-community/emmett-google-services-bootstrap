import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { startTracing } from '../../src/tracing';

const run = promisify(execFile);

// The tracing is loaded with `node --import` before an Express app imported as an ES module, in a
// process of its own, and writes its spans to the console
const runFixture = (environment: NodeJS.ProcessEnv) =>
  run(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      './test/fixtures/tracing/preload.ts',
      './test/fixtures/tracing/server.ts',
    ],
    {
      cwd: path.resolve(import.meta.dirname, '../..'),
      env: { ...process.env, ...environment },
      timeout: 60000,
    },
  );

void describe('Tracing - integration', () => {
  void it('traces the HTTP request and the Express route of an app imported as an ES module', async () => {
    const { stdout } = await runFixture({ OTEL_TRACES_EXPORTER: 'console' });

    assert.match(stdout, /name: '@opentelemetry\/instrumentation-http'/);
    assert.match(stdout, /name: 'GET \/orders\/:orderId'/);
    assert.match(stdout, /name: 'request handler - \/orders\/:orderId'/);
    assert.match(stdout, /'service\.name': 'tracing-fixture'/);
  });

  void it('does nothing without an exporter configured', async () => {
    const { stdout } = await runFixture({
      OTEL_TRACES_EXPORTER: '',
      OTEL_EXPORTER_OTLP_ENDPOINT: '',
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: '',
    });

    assert.doesNotMatch(stdout, /instrumentationScope/);
  });

  // The trace context of a request that the gateway did not sample, and of one that it did
  const notSampled = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-00';
  const sampled = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
  const route = /name: 'GET \/orders\/:orderId'/;

  void it('follows the sampling flag of the incoming context without a sampling ratio', async () => {
    const skipped = await runFixture({
      OTEL_TRACES_EXPORTER: 'console',
      FIXTURE_TRACEPARENT: notSampled,
    });
    const recorded = await runFixture({
      OTEL_TRACES_EXPORTER: 'console',
      FIXTURE_TRACEPARENT: sampled,
    });

    assert.doesNotMatch(skipped.stdout, route);
    assert.match(recorded.stdout, route);
  });

  void it('records a request whose incoming context is not sampled when the ratio is 1', async () => {
    const { stdout } = await runFixture({
      OTEL_TRACES_EXPORTER: 'console',
      TRACE_SAMPLING_RATIO: '1',
      FIXTURE_TRACEPARENT: notSampled,
    });

    assert.match(stdout, route);
  });

  void it('does not record a request whose incoming context is sampled when the ratio is 0', async () => {
    const { stdout } = await runFixture({
      OTEL_TRACES_EXPORTER: 'console',
      TRACE_SAMPLING_RATIO: '0',
      FIXTURE_TRACEPARENT: sampled,
    });

    assert.doesNotMatch(stdout, route);
  });

  void it('takes the sampling ratio from the options before the environment', async () => {
    // The environment value would be rejected, so the option is the one in use
    const stop = await startTracing({
      environmentVariables: {
        OTEL_TRACES_EXPORTER: 'console',
        TRACE_SAMPLING_RATIO: 'half',
      },
      samplingRatio: 1,
    });

    await stop();
  });

  void it('rejects a sampling ratio outside 0 to 1', async () => {
    await assert.rejects(
      () =>
        startTracing({
          environmentVariables: { OTEL_TRACES_EXPORTER: 'console' },
          samplingRatio: 2,
        }),
      RangeError,
    );
    await assert.rejects(
      () =>
        startTracing({
          environmentVariables: {
            OTEL_TRACES_EXPORTER: 'console',
            TRACE_SAMPLING_RATIO: 'half',
          },
        }),
      RangeError,
    );
  });

  void it('returns a stop function that does nothing when no exporter is configured', async () => {
    const stop = await startTracing({ environmentVariables: {} });

    await stop();
  });
});
