import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  GenericContainer,
  Wait,
  type StartedTestContainer,
} from 'testcontainers';
import { ServiceBootstrap } from '../../src/bootstrap/ServiceBootstrap';
import { restoreEnv } from '../helpers/env';

const projectId = 'demo-project';

let emulator: StartedTestContainer | null = null;

const startEmulator = async () => {
  const container = await new GenericContainer(
    'myfstartup/firebase-emulator-suite:15',
  )
    .withPlatform('linux/amd64')
    .withExposedPorts(4000, 9099, 8080, 9000, 8085)
    .withBindMounts([
      {
        source: path.join(process.cwd(), 'test', 'firebase', 'firebase.json'),
        target: '/app/firebase.json',
        mode: 'ro' as const,
      },
      {
        source: path.join(process.cwd(), 'test', 'firebase', '.firebaserc'),
        target: '/app/.firebaserc',
        mode: 'ro' as const,
      },
    ])
    .withEnvironment({ PROJECT_ID: projectId })
    .withWaitStrategy(Wait.forHttp('/', 4000).withStartupTimeout(120000))
    .start();

  const host = container.getHost();
  process.env.FIRESTORE_EMULATOR_HOST = `${host}:${container.getMappedPort(8080)}`;
  process.env.FIREBASE_DATABASE_EMULATOR_HOST = `${host}:${container.getMappedPort(9000)}`;
  process.env.PUBSUB_EMULATOR_HOST = `${host}:${container.getMappedPort(8085)}`;
  process.env.GCLOUD_PROJECT = projectId;
  process.env.FIRESTORE_PROJECT_ID = projectId;
  process.env.PUBSUB_PROJECT_ID = projectId;

  return container;
};

const waitFor = async (
  condition: () => boolean,
  timeoutMs: number,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
};

void describe('Dead letter policy E2E', () => {
  const originalEnv = { ...process.env };
  before(async () => {
    emulator = await startEmulator();
  });

  after(async () => {
    if (emulator) {
      await emulator.stop();
    }
    restoreEnv(originalEnv);
  });

  void it('creates the subscriptions of a service with the default policies and their dead letter topic', async () => {
    const bootstrap = new ServiceBootstrap({ serviceName: 'e2e-dlq-default' });
    const ctx = await bootstrap.initialize();

    ctx.messageBus.subscribe(() => {}, 'DeadEvent');
    await ctx.messageBus.start();

    const [metadata] = await ctx.pubsub
      .subscription('e2e-dlq-default-evt-DeadEvent-e2e-dlq-default')
      .getMetadata();
    const [deadLetterTopicExists] = await ctx.pubsub
      .topic('e2e-dlq-default-dlq-e2e-dlq-default')
      .exists();
    await bootstrap.shutdown('test cleanup', 0);

    assert.equal(
      metadata.deadLetterPolicy?.deadLetterTopic,
      `projects/${projectId}/topics/e2e-dlq-default-dlq-e2e-dlq-default`,
    );
    assert.equal(metadata.deadLetterPolicy?.maxDeliveryAttempts, 10);
    assert.equal(Number(metadata.retryPolicy?.minimumBackoff?.seconds), 10);
    assert.equal(Number(metadata.retryPolicy?.maximumBackoff?.seconds), 600);
    assert.equal(deadLetterTopicExists, true);
  });

  void it('moves a message that keeps failing to the dead letter topic of the service', async () => {
    const bootstrap = new ServiceBootstrap({
      serviceName: 'e2e-dlq-flow',
      pubsub: {
        // Fewer attempts and no wait between them, so the test does not take minutes; the dead
        // letter topic is still the default of the service
        subscriptionOptions: {
          deadLetterPolicy: { maxDeliveryAttempts: 5 },
          retryPolicy: {
            minimumBackoff: { seconds: 1 },
            maximumBackoff: { seconds: 1 },
          },
        },
      },
    });
    const ctx = await bootstrap.initialize();

    let attempts = 0;
    ctx.messageBus.subscribe(() => {
      attempts += 1;
      throw new Error('the handler always fails');
    }, 'DeadEvent');
    await ctx.messageBus.start();

    // A subscription on the dead letter topic receives what is moved there
    const deadLetterTopic = ctx.pubsub.topic('e2e-dlq-flow-dlq-e2e-dlq-flow');
    const [inspector] = await deadLetterTopic.createSubscription(
      'e2e-dlq-flow-inspector',
    );
    const deadLettered: unknown[] = [];
    inspector.on('message', (message) => {
      deadLettered.push(message.data.toString());
      message.ack();
    });

    await ctx.messageBus.publish({ type: 'DeadEvent', data: { n: 1 } });
    await waitFor(() => deadLettered.length > 0, 60000);
    await inspector.close();
    await bootstrap.shutdown('test cleanup', 0);

    assert.equal(deadLettered.length, 1, `attempts: ${attempts}`);
    assert.ok(attempts >= 2, `the handler ran ${attempts} times`);
  });
});
