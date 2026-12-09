import type { Event } from '@event-driven-io/emmett';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { before, after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { realtimeDBInlineProjection } from '@emmett-community/emmett-google-realtime-db';
import type { Request } from 'express';
import {
  GenericContainer,
  Wait,
  type StartedTestContainer,
} from 'testcontainers';
import {
  ServiceBootstrap,
  type ServiceBootstrapContext,
} from '../../src/bootstrap/ServiceBootstrap';
import { restoreEnv } from '../helpers/env';

const projectId = 'demo-project';
const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'idempotency-api',
);

type OrderPlaced = Event<
  'OrderPlaced',
  { orderId: string; address?: string },
  { personalData: { subject: string; fields: string[] } }
>;

let emulator: StartedTestContainer | null = null;
let bootstrap: ServiceBootstrap | undefined;
let ctx: ServiceBootstrapContext;
let baseUrl = '';
const published: Event[] = [];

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
  delete process.env.PERSONAL_DATA_KMS_KEY;

  return container;
};

const bearerAuth = (request: Request) => {
  Object.assign(request, { auth: { uid: 'user-1' } });
  return true;
};

const waitFor = async (condition: () => boolean, timeoutMs = 10000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

void describe('Idempotency and personal data E2E', () => {
  const originalEnv = { ...process.env };

  before(async () => {
    emulator = await startEmulator();
    bootstrap = new ServiceBootstrap({
      serviceName: 'e2e-privacy',
      outbox: { types: ['OrderPlaced'] },
      idempotency: {},
      personalData: {},
      projections: [
        realtimeDBInlineProjection({
          name: 'orderDetails',
          canHandle: ['OrderPlaced'],
          evolve: (_, { data }: OrderPlaced) => ({ ...data }),
        }),
      ],
    });

    const { server } = await bootstrap.startApi({
      openApiPath: path.join(fixtures, 'openapi.yml'),
      handlersPath: path.join(fixtures, 'handlers'),
      port: 0,
      registerSignalHandlers: false,
      openApiOptions: { validateSecurity: { handlers: { bearerAuth } } },
      beforeStart: (context) => {
        ctx = context;
        context.messageBus.subscribe((event: Event) => {
          published.push(event);
          return Promise.resolve();
        }, 'OrderPlaced');
      },
      initializeHandlers: (handlers, context) =>
        (
          handlers as {
            orders: { initializeHandlers: (c: typeof context) => void };
          }
        ).orders.initializeHandlers(context),
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (bootstrap) {
      await bootstrap.shutdown('test cleanup', 0);
    }
    if (emulator) {
      await emulator.stop();
    }
    restoreEnv(originalEnv);
  });

  void it('stores personal fields encrypted, publishes without them and forgets them', async () => {
    const event: OrderPlaced = {
      type: 'OrderPlaced',
      data: { orderId: 'order-9', address: '221B Baker Street' },
      metadata: { personalData: { subject: 'user-9', fields: ['address'] } },
    };
    await ctx.eventStore.appendToStream('order-9', [event]);

    const stored = await ctx.firestore
      .collection('streams')
      .doc('order-9')
      .collection('events')
      .get();
    assert.match(
      (stored.docs[0].data() as OrderPlaced).data.address!,
      /^enc:v1:/,
    );

    const projected = await ctx.database
      .ref('projections/orderDetails/order-9/address')
      .once('value');
    assert.equal(projected.val(), '221B Baker Street');

    await waitFor(() => published.length === 1);
    assert.deepEqual(published[0].data, { orderId: 'order-9' });

    const read = () => ctx.eventStore.readStream<OrderPlaced>('order-9');
    assert.equal((await read()).events[0].data.address, '221B Baker Street');

    await ctx.personalData!.forget('user-9');
    assert.deepEqual((await read()).events[0].data, { orderId: 'order-9' });
  });

  void it('applies a request repeated with the same key once', async () => {
    const post = () =>
      fetch(`${baseUrl}/orders/order-1/items`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer user-1',
          'content-type': 'application/json',
          'idempotency-key': 'k1',
        },
        body: JSON.stringify({ units: 1 }),
      });

    const first = await post();
    const second = await post();

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.deepEqual(await second.json(), await first.json());
    assert.equal((await ctx.eventStore.readStream('order-1')).events.length, 1);
    assert.ok(
      (await ctx.firestore.collection('e2e-privacy-idempotency').get()).size >
        0,
    );
  });
});
