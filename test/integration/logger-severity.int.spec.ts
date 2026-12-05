import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { InMemoryPubSub } from '@emmett-community/emmett-google-pubsub/testing';
import type { PubSub } from '@google-cloud/pubsub';
import type { Auth } from 'firebase-admin/auth';
import { ServiceBootstrap } from '../../src/bootstrap/ServiceBootstrap';
import type { FirebaseAdminLike } from '../../src/types/config';
import { restoreEnv } from '../helpers/env';
import { createInMemoryDatabase } from '../helpers/inMemoryDatabase';
import { createInMemoryFirestore } from '../helpers/inMemoryFirestore';

const captureStdout = () => {
  const lines: string[] = [];
  const write = process.stdout.write.bind(process.stdout);

  process.stdout.write = (chunk: string | Uint8Array): boolean => {
    lines.push(chunk.toString());
    return true;
  };

  return {
    lines,
    restore: () => {
      process.stdout.write = write;
    },
  };
};

const createBootstrap = () => {
  const firestore = createInMemoryFirestore();
  const database = createInMemoryDatabase();
  const auth = {} as Auth;
  const app = {
    firestore: () => firestore,
    database: () => database,
    auth: () => auth,
    delete: async () => {},
  };

  return new ServiceBootstrap({
    serviceName: 'orders',
    firebase: { projectId: 'test-project' },
    pubsub: { projectId: 'test-project', emulatorHost: 'localhost:8085' },
    observability: { environment: 'production' },
    includeDefaultDependencyChecks: false,
    _testOverrides: {
      firebaseAdmin: {
        apps: [],
        initializeApp: () => app,
        app: () => app,
      } as unknown as FirebaseAdminLike,
      firestore,
      database,
      auth,
      pubsub: new InMemoryPubSub() as unknown as PubSub,
    },
  });
};

void describe('Logger severity - integration', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    restoreEnv(originalEnv);
  });

  void it('writes the severity that Cloud Logging reads on the JSON line of an error record', async () => {
    // The pretty transport used in development and test writes no JSON, so run as in production
    process.env.NODE_ENV = 'production';
    delete process.env.LOG_PRETTY;
    // The capture starts before the logger exists: the logger takes its output when it is created
    const { lines, restore } = captureStdout();
    const ctx = await createBootstrap().initialize();

    try {
      ctx.logger?.error({ err: new Error('boom') }, 'work failed');
      ctx.logger?.info({ orderId: '1' }, 'work done');
    } finally {
      restore();
    }

    const entries = lines
      .join('')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const failed = entries.find((entry) => entry.msg === 'work failed');
    const done = entries.find((entry) => entry.msg === 'work done');

    assert.equal(failed?.severity, 'ERROR');
    assert.equal(failed?.level, 50);
    assert.equal(done?.severity, 'INFO');

    await ctx.messageBus.close();
  });
});
