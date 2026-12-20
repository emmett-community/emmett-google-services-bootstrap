import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Request } from 'express';
import { createTestServiceBootstrap } from '../../src/testing';
import type { IdempotencyConfig } from '../../src/types';

const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'idempotency-api',
);

// The token is the caller: the test does not verify tokens
const bearerAuth = (request: Request) => {
  const uid = request.headers.authorization?.split(' ')[1];
  Object.assign(request, { auth: { uid } });
  return true;
};

const startService = async (idempotency?: IdempotencyConfig) => {
  const { bootstrap, firestore } = createTestServiceBootstrap({
    serviceName: 'orders',
    idempotency,
  });

  const { server, context } = await bootstrap.startApi({
    openApiPath: path.join(fixtures, 'openapi.yml'),
    handlersPath: path.join(fixtures, 'handlers'),
    port: 0,
    registerSignalHandlers: false,
    openApiOptions: { validateSecurity: { handlers: { bearerAuth } } },
    initializeHandlers: (handlers, ctx) =>
      (
        handlers as {
          orders: { initializeHandlers: (context: typeof ctx) => void };
        }
      ).orders.initializeHandlers(ctx),
  });

  const { port } = server.address() as AddressInfo;
  const post = (key?: string, units = 1, operationId?: string) =>
    fetch(`http://127.0.0.1:${port}/orders/order-1/items`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer user-1',
        'content-type': 'application/json',
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: JSON.stringify({ units, operationId }),
    });

  const items = async () =>
    (await context.eventStore.readStream('order-1')).events.length;

  return { bootstrap, context, firestore, post, items };
};

void describe('Idempotency-Key of the service - integration', () => {
  void it('applies a repeated request once and answers it with the stored response', async () => {
    const { bootstrap, firestore, post, items } = await startService({});

    const first = await post('k1');
    const second = await post('k1');

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.headers.get('location'), first.headers.get('location'));
    assert.deepEqual(await second.json(), await first.json());
    assert.equal(await items(), 1);
    assert.ok(
      (await firestore.collection('orders-idempotency').get()).size > 0,
    );

    const reused = await post('k1', 2);
    assert.equal(reused.status, 422);

    await bootstrap.shutdown('test', 0);
  });

  void it('lets the handler decide that an operation already applied changes nothing, whatever the key', async () => {
    const { bootstrap, post, items } = await startService({});

    const first = await post('k1', 1, 'operation-1');
    const again = await post('k2', 1, 'operation-1');

    assert.equal(first.status, 201);
    assert.equal(again.status, 201);
    assert.equal(await items(), 1);

    await bootstrap.shutdown('test', 0);
  });

  void it('fails a request with a key when idempotency is not configured', async () => {
    const { bootstrap, context, post, items } = await startService();

    assert.equal(context.idempotency, undefined);
    assert.equal((await post('k1')).status, 500);
    assert.equal((await post()).status, 201);
    assert.equal(await items(), 1);

    await bootstrap.shutdown('test', 0);
  });
});
