import { CommandHandler, type Event } from '@event-driven-io/emmett';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { realtimeDBInlineProjection } from '@emmett-community/emmett-google-realtime-db';
import type { Firestore } from '@google-cloud/firestore';
import {
  createServicePersonalData,
  ServiceBootstrap,
  SubjectForgottenError,
} from '../../../src';
import { createTestServiceBootstrap } from '../../../src/testing';
import type { TestServiceBootstrapOptions } from '../../../src/testing';

type OrderPlaced = Event<
  'OrderPlaced',
  { orderId: string; address?: string },
  { personalData: { subject: string; fields: string[] } }
>;

type Order = { orderId?: string; address?: string; placed: number };

const placed = (address = '221B Baker Street'): OrderPlaced => ({
  type: 'OrderPlaced',
  data: { orderId: 'order-1', address },
  metadata: { personalData: { subject: 'user-1', fields: ['address'] } },
});

const evolve = (state: Order, { data }: OrderPlaced): Order => ({
  orderId: data.orderId,
  address: data.address,
  placed: state.placed + 1,
});
const initialState = (): Order => ({ placed: 0 });

const orderDetails = realtimeDBInlineProjection({
  name: 'orderDetails',
  canHandle: ['OrderPlaced'],
  evolve: (_, { data }: OrderPlaced) => ({ ...data }),
});

const waitFor = async (condition: () => boolean, timeoutMs = 1000) => {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for the condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const stored = async (firestore: Firestore, collection: string) =>
  JSON.stringify(
    (await firestore.collection(collection).get()).docs.map((doc) =>
      doc.data(),
    ),
  );

void describe('Personal data of the service - unit', () => {
  let shutdown: (() => Promise<unknown>) | undefined;

  afterEach(async () => {
    await shutdown?.();
    shutdown = undefined;
  });

  const start = async (options: Partial<TestServiceBootstrapOptions> = {}) => {
    const service = createTestServiceBootstrap({
      serviceName: 'orders',
      personalData: {},
      projections: [orderDetails],
      ...options,
    });
    const received: Event[] = [];
    service.messageBus.subscribe((event: Event) => {
      received.push(event);
      return Promise.resolve();
    }, 'OrderPlaced');
    const ctx = await service.bootstrap.start();
    shutdown = () => service.bootstrap.shutdown('test', 0);
    return { ...service, ctx, received };
  };

  const addressInProjection = async (
    database: Awaited<ReturnType<typeof start>>['database'],
  ) =>
    (
      await database
        .ref('projections/orderDetails/order-1/address')
        .once('value')
    ).val() as unknown;

  void it('stores the declared fields encrypted, and gives the projections the clear values', async () => {
    const { ctx, database, firestore } = await start();

    await ctx.eventStore.appendToStream('order-1', [placed()]);

    const events = await firestore
      .collection('streams')
      .doc('order-1')
      .collection('events')
      .orderBy('streamVersion')
      .get();
    const { data } = events.docs[0].data() as OrderPlaced;
    assert.match(data.address!, /^enc:v1:/);
    assert.equal(data.orderId, 'order-1');
    assert.equal(await addressInProjection(database), '221B Baker Street');
    assert.equal((await firestore.collection('orders-keys').get()).size, 1);
  });

  void it('reads and aggregates the stream with the clear values', async () => {
    const { ctx } = await start();
    await ctx.eventStore.appendToStream('order-1', [placed()]);

    const read = await ctx.eventStore.readStream<OrderPlaced>('order-1');
    const aggregated = await ctx.eventStore.aggregateStream<Order, OrderPlaced>(
      'order-1',
      { evolve, initialState },
    );

    assert.equal(read.events[0].data.address, '221B Baker Street');
    assert.equal(aggregated.state.address, '221B Baker Street');
    assert.equal(aggregated.streamExists, true);
    assert.equal(aggregated.currentStreamVersion, read.currentStreamVersion);
  });

  void it('decides a command on the clear state', async () => {
    const { ctx } = await start();
    const handle = CommandHandler<Order, OrderPlaced>({
      evolve,
      initialState,
    });
    const place = (address: string) =>
      handle(ctx.eventStore, 'order-1', (state) =>
        state.address === address ? [] : placed(address),
      );

    await place('221B Baker Street');
    await place('221B Baker Street');

    const { events } = await ctx.eventStore.readStream('order-1');
    assert.equal(events.length, 1);
  });

  void it('publishes without the personal fields and their declaration', async () => {
    const { ctx, received, firestore } = await start({
      outbox: { types: ['OrderPlaced'] },
    });

    await ctx.eventStore.appendToStream('order-1', [placed()]);
    await waitFor(() => received.length === 1);

    const event = received[0] as unknown as OrderPlaced & {
      metadata: Record<string, unknown>;
    };
    assert.deepEqual(event.data, { orderId: 'order-1' });
    assert.equal(event.metadata.personalData, undefined);
    assert.ok(event.metadata.messageId);
    assert.equal((await firestore.collection('orders-outbox').get()).size, 0);
  });

  void it('keeps the outbox encrypted and removes the fields when the job publishes', async () => {
    const { ctx, received, firestore } = await start({
      outbox: { types: ['OrderPlaced'], minAgeMs: 0 },
    });
    const publish = ctx.messageBus.publish.bind(ctx.messageBus);
    ctx.messageBus.publish = () => Promise.reject(new Error('Pub/Sub is down'));
    await ctx.eventStore.appendToStream('order-1', [placed()]);

    assert.ok(!(await stored(firestore, 'orders-outbox')).includes('Baker'));

    ctx.messageBus.publish = publish;
    await ctx.outbox!.publishPending();
    await waitFor(() => received.length === 1);

    assert.deepEqual(received[0].data, { orderId: 'order-1' });
  });

  void it('reads a forgotten subject without the personal fields, and refuses new ones', async () => {
    const { ctx } = await start();
    await ctx.eventStore.appendToStream('order-1', [placed()]);

    await ctx.personalData!.forget('user-1');

    const { state } = await ctx.eventStore.aggregateStream<Order, OrderPlaced>(
      'order-1',
      { evolve, initialState },
    );
    assert.equal(state.address, undefined);
    assert.equal(state.orderId, 'order-1');
    await assert.rejects(
      ctx.eventStore.appendToStream('order-1', [placed()]),
      SubjectForgottenError,
    );
  });

  void it('runs the beforeCommit of an append with a personal event', async () => {
    const { ctx, firestore } = await start();

    await ctx.eventStore.appendToStream('order-1', [placed()], {
      beforeCommit: (transaction: {
        set: (ref: unknown, data: object) => void;
      }) => {
        transaction.set(firestore.collection('marks').doc('order-1'), {
          done: true,
        });
      },
    } as object);

    assert.equal((await firestore.collection('marks').get()).size, 1);
  });

  void it('refuses a personal event when personalData is not configured', async () => {
    const { ctx, firestore } = await start({ personalData: undefined });

    await assert.rejects(
      ctx.eventStore.appendToStream('order-1', [placed()]),
      /personalData is not configured/,
    );
    assert.equal(ctx.personalData, undefined);
    assert.equal((await firestore.collection('streams').get()).size, 0);
  });

  void it('creates and closes a Cloud KMS client for a configured key, without calling it', async () => {
    const { close } = await createServicePersonalData({
      firestore: {} as Firestore,
      config: { collection: 'orders-keys', kmsKeyName: 'projects/p/k' },
    });

    assert.ok(close);
    await close();
  });

  void it('does not start outside the emulator without a Cloud KMS key', () => {
    const variables = ['PERSONAL_DATA_KMS_KEY', 'FIRESTORE_EMULATOR_HOST'];
    const previous = variables.map((name) => process.env[name]);
    variables.forEach((name) => delete process.env[name]);

    try {
      const config = (kmsKeyName?: string) =>
        new ServiceBootstrap({
          serviceName: 'orders',
          firebase: { projectId: 'my-project' },
          personalData: { kmsKeyName },
        }).getConfig();

      assert.throws(() => config(), /PERSONAL_DATA_KMS_KEY/);
      assert.equal(
        config('projects/p/k').personalData!.kmsKeyName,
        'projects/p/k',
      );
      process.env.PERSONAL_DATA_KMS_KEY = 'projects/p/env';
      assert.equal(config().personalData!.kmsKeyName, 'projects/p/env');
    } finally {
      variables.forEach((name, index) => {
        if (previous[index] === undefined) delete process.env[name];
        else process.env[name] = previous[index];
      });
    }
  });
});
