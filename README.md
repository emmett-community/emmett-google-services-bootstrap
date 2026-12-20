# @emmett-community/emmett-google-services-bootstrap

Service bootstrap for event-driven apps using Google Cloud. This package wires Firebase Admin, Firestore event store, Realtime DB projections, PubSub message bus, and lifecycle utilities so services can start with minimal boilerplate.

[![npm version](https://img.shields.io/npm/v/@emmett-community/emmett-google-services-bootstrap.svg)](https://www.npmjs.com/package/@emmett-community/emmett-google-services-bootstrap) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT) [![Build and test](https://github.com/emmett-community/emmett-google-services-bootstrap/actions/workflows/build_and_test.yml/badge.svg)](https://github.com/emmett-community/emmett-google-services-bootstrap/actions/workflows/build_and_test.yml)

## Features

- ✅ One orchestrator to initialize Firebase, PubSub, and event store wiring
- ✅ Realtime DB projections hooked automatically
- ✅ Transactional outbox for the published events and an inbox for the subscribers, wired to the event store and the message bus
- ✅ `Idempotency-Key` for HTTP handlers and encryption of personal data with a key per subject, both optional
- ✅ Built-in dependency checks and graceful shutdown
- ✅ OpenAPI-ready app creation with sensible defaults, `Cache-Control: private, no-store` on every response among them (`appOptions.cacheControl` replaces it)
- ✅ Auth security handlers available without extra service deps, for users and for internal routes called by Google services
- ✅ No side effects on import

## Why this package exists

Most Emmett services repeat the same bootstrap work: Firebase Admin init, Firestore event store setup, PubSub wiring, and shutdown logic. This package centralizes that boilerplate into a single, explicit orchestrator.

## How it relates to other emmett-community packages

- It is **for application entrypoints** (service `index.ts`).
- It composes existing packages (firestore, pubsub, realtime-db, observability, expressjs-with-openapi), plus `@my-f-startup/google-firestore-outbox` and `@my-f-startup/google-firestore-inbox` for reliable messaging, `@my-f-startup/google-firestore-idempotency` for repeated requests, `@my-f-startup/google-firestore-crypto-shredding` for personal data and `@my-f-startup/google-internal-auth` for internal routes.
- It keeps domain code untouched and wiring centralized.

## Installation

```bash
npm install @emmett-community/emmett-google-services-bootstrap
```

Minimal service dependencies:

```json
{
  "dependencies": {
    "@emmett-community/emmett-google-services-bootstrap": "^0.10.0"
  },
  "devDependencies": {
    "@types/express": "^4.17.21"
  }
}
```

## Quick start

```typescript
import { ServiceBootstrap } from '@emmett-community/emmett-google-services-bootstrap';
import { orderDetailsProjection } from './projections/orderDetailsProjection';
import { setupPaymentConfirmedSubscriber } from './subscriptions/paymentConfirmedSubscriber';

const bootstrap = new ServiceBootstrap({
  serviceName: 'orders-service',
  projections: [orderDetailsProjection],
  // Events published to other services, through the transactional outbox
  outbox: { types: ['OrderPlaced', 'OrderCancelled'] },
});

await bootstrap.startApi({
  port: Number(process.env.PORT ?? 3000),
  openApiPath: './openapi.yml',
  handlersPath: './handlers',
  initializeHandlers: (handlers, ctx) => {
    handlers.orders.initializeHandlers(
      ctx.eventStore,
      ctx.database,
      ctx.getCurrentTime,
    );
    handlers.jobs.initializeHandlers(ctx.outbox);
  },
  beforeStart: (ctx) => {
    // Each delivered message is handled once through ctx.inbox
    setupPaymentConfirmedSubscriber({
      eventStore: ctx.eventStore,
      inbox: ctx.inbox,
      messageBus: ctx.messageBus,
    });
  },
});
```

## Configuration

### Environment variables

- `FIRESTORE_PROJECT_ID`: Firebase project id (fallback to `GCLOUD_PROJECT` / `GOOGLE_CLOUD_PROJECT`)
- `demo-project` fallback: if project id is missing and any emulator host is configured, defaults to `demo-project` (also used for PubSub)
- `FIRESTORE_EMULATOR_HOST`: Firestore emulator host
- `FIREBASE_DATABASE_EMULATOR_HOST`: Realtime DB emulator host
- `PUBSUB_PROJECT_ID`: PubSub project id
- `PUBSUB_EMULATOR_HOST`: PubSub emulator host
- `PUBSUB_TOPIC_PREFIX`: prefix of topics and subscriptions (used when `pubsub.topicPrefix` is not set; defaults to the service name)
- `INTERNAL_ALLOWED_CALLERS` and `INTERNAL_AUDIENCE`: read by `internalAuthOptionsFromEnvironment` (see Internal routes)
- `TRACE_SAMPLING_RATIO`: ratio from 0 to 1 of the requests the tracing records (see Tracing)
- `PERSONAL_DATA_KMS_KEY`: Cloud KMS key that wraps the keys of personal data (see Personal data)
- `LOG_LEVEL`: default log level for built-in logger
- `NODE_ENV`: forwarded to logging helpers; `development` and `test` select the pretty log output instead of JSON
- `LOG_PRETTY`: `true` selects the pretty log output

### Options

```typescript
import type { ServiceBootstrapConfig } from '@emmett-community/emmett-google-services-bootstrap';

const config: ServiceBootstrapConfig = {
  serviceName: 'orders-service',
  firebase: {
    projectId: 'demo-project',
    databaseURL: 'https://demo-project-default-rtdb.firebaseio.com',
  },
  pubsub: {
    projectId: 'demo-project',
    topicPrefix: 'orders-service',
    subscriptionId: 'orders-service',
    autoCreateResources: true,
  },
  eventStore: {
    collections: {
      streams: 'orders-service-streams',
    },
  },
  outbox: {
    types: ['OrderPlaced', 'OrderCancelled'],
    collection: 'orders-service-outbox',
  },
  inbox: {
    collection: 'orders-service-inbox',
  },
  projections: [],
  observability: {
    createLogger: true,
    logLevel: 'info',
  },
  includeDefaultDependencyChecks: true,
  includeRealtimeDatabaseCheck: true,
  autoStartMessageBus: true,
  shutdownOnDependencyFailure: true,
};
```

### Subscriptions

Event and command subscriptions are named after the service, so they survive restarts and the replicas of a service share them:

- Events: `<topicPrefix>-evt-<EventType>-<subscriptionId>`. An event normally reaches one replica, but it can be delivered again, so handlers must be idempotent.
- Commands: `<topicPrefix>-cmd-<CommandType>-<subscriptionId>`, so a command has one handler.

`pubsub.subscriptionId` defaults to the service name. `includeRealtimeDatabaseCheck: false` leaves the Realtime Database out of the default dependency checks, for services that do not use it.

### Dead letter and retry policy

Every subscription of the service gets a delivery policy by default, so a message whose handler keeps failing is delivered again with a growing wait and then set aside, instead of being redelivered at once until it expires:

- Dead letter: after 10 delivery attempts the message moves to the topic `<topicPrefix>-dlq-<subscriptionId>`, one topic for all the subscriptions of the service. The message bus creates the topic.
- Retry: the wait between two deliveries grows from 10 s to 600 s.

`pubsub.subscriptionOptions` overrides it field by field: a field you give replaces only that default.

```typescript
pubsub: {
  subscriptionOptions: {
    deadLetterPolicy: { maxDeliveryAttempts: 5 }, // keeps the default dead letter topic
    retryPolicy: { minimumBackoff: { seconds: 1 } }, // keeps the default maximum backoff
  },
},
```

A subscription that already exists gets the policy on the next start. An end to end test on the emulator checks the policies on the subscription and a message that keeps failing reaching the dead letter topic.

### Event store collection names

- `eventStore.collections.streams`: Firestore collection that stores the streams and their events (defaults to `"streams"`). An append writes only the stream it appends to, so appends to different streams do not contend.

### Event store hooks

`eventStore.hooks` is passed as is to the Firestore event store. `hooks.beforeCommit(transaction, events)` runs inside the transaction of every append, so what it writes on the transaction commits atomically with the events. See the readme of `@emmett-community/emmett-google-firestore` for the rules of the hook. `ctx.eventStore.appendToStream` returns `messageIds`, the `messageId` stored on each event.

### Outbox

Publishing an event after appending it is two separate writes: if the process stops between them, or the broker is unavailable, the event is stored and never published. With `outbox` configured, the bootstrap closes that gap with `@my-f-startup/google-firestore-outbox`:

- In the transaction of every append, the events whose type is in `outbox.types` are stored in `outbox.collection` (default `<serviceName>-outbox`), together with the events. The other events stay in the service.
- After the commit, `ctx.eventStore.appendToStream` publishes them on the message bus, with the `messageId` stored on the event, and deletes their documents. A failed publication never fails the append: the event stays in the outbox.
- `ctx.outbox.publishPending()` publishes what was left, oldest first. Call it from a scheduled job; it returns `oldestAgeMs`, the age of the oldest event still waiting, which is the number to alert on.

`eventStore.hooks.beforeCommit` still runs, after the outbox record. `minAgeMs`, `publishTimeoutMs`, `batchSize` and `now` are passed to the outbox. Delivery is at least once, so subscribers must discard duplicates by `messageId`: that is what the inbox is for.

Two limits keep a request from waiting on Pub/Sub. `outbox.publishTimeoutMs` (default 10 s) is how long the append waits for its publication before it returns. `pubsub.publishTimeoutMs` (default 10 s) bounds each call of the Pub/Sub client, retries included, so a publication the append stopped waiting for does not keep retrying in the background: without it the client retries a failing publish for about 80 seconds. When Pub/Sub does not answer, the append commits, returns within the limit and leaves the event in the outbox (end to end test on the emulator with Pub/Sub unreachable). Keep `outbox.minAgeMs` (default 60 s) above the time a publication can take, so the job does not publish an event the request is still publishing.

Without `outbox`, nothing changes: `ctx.outbox` is `undefined` and handlers that call `ctx.messageBus.publish` publish directly.

### Inbox

`ctx.inbox` is an inbox of `@my-f-startup/google-firestore-inbox` for the subscribers of the service, in `inbox.collection` (default `<serviceName>-inbox`), so a message delivered again, to the same replica or to another one, is handled once. Each record is keyed by `<handler>:<messageId>`, so all subscribers share the collection. The inbox writes the record after the Firestore side effects, so a handling that stops in between runs them again: they must be safe to repeat, which for an event store means a command that appends no events when its effect is already in the stream.

```typescript
messageBus.subscribe(async (event) => {
  await ctx.inbox.handle({
    handler: 'confirmOrder',
    messageId: event.metadata.messageId,
    firestore: () => confirmOrder(orderId), // appends nothing when the order is already confirmed
    external: [
      { name: 'sendEmail', class: 'keyed', run: ({ key }) => email.send(key) },
    ],
  });
}, 'OrderPlaced');
```

The side effects outside Firestore declare a class (`repeatable`, `keyed`, `checkable` or `unverifiable`) that says what happens when a delivery finds them interrupted. `leaseMs`, `renewEveryMs`, `expiryMs` and `now` are passed to the inbox. Records marked `done` carry `expiresAt`, for a Firestore TTL policy on the collection. The inbox errors (`InboxBusyError`, `LeaseLostError`, `UnverifiableEffectError`) and types are re-exported by this package.

### Idempotency-Key

With `idempotency` configured, a request repeated with the same `Idempotency-Key` header is answered with the stored response. Wrap the handlers that create a record or apply a difference with `idempotent`, which this package exports:

```typescript
import { idempotent, ServiceBootstrap } from '@emmett-community/emmett-google-services-bootstrap';

const bootstrap = new ServiceBootstrap({
  serviceName: 'orders-service',
  idempotency: {}, // keys in orders-service-idempotency
});

export const addItem = on(
  idempotent(async (request) => {
    await addItemToOrder(request.body); // appends nothing when the operation is already in the stream
    return Created({ createdId: itemId });
  }),
);
```

The library keeps responses, not effects. A request that stops after its effect and before its response is stored runs again after the lease, so the handler must be safe to repeat: a command whose effect is already in the stream appends no events, and one that applies a difference carries an id of the operation, recorded in the event, that it looks for in the stream.

`createApp()` and `startApi()` register it in the application. `collection`, `leaseMs`, `expiryMs` and `now` are passed to the library; its readme describes the behavior of each situation. Create a Firestore TTL policy on `expiresAt` of the collection. Without the option, a request that carries the header to an `idempotent` handler fails.

### Personal data

Events cannot be rewritten, so the personal data they hold is encrypted with a key per subject, and erasing a subject deletes the key. With `personalData` configured, an event says whose data it holds and which fields of its `data` are personal:

```typescript
const bootstrap = new ServiceBootstrap({
  serviceName: 'orders-service',
  personalData: {}, // keys in orders-service-keys
});

const orderPlaced = {
  type: 'OrderPlaced',
  data: { orderId, address },
  metadata: { personalData: { subject: userId, fields: ['address'] } },
};

// Later, to erase the user
await ctx.personalData.forget(userId);
```

- The fields are encrypted before the event is stored: the streams and the outbox hold them encrypted.
- `readStream`, `aggregateStream` and the inline projections get the clear values.
- Events published through the outbox carry neither those fields nor the declaration. A handler that calls `ctx.messageBus.publish` itself publishes what it is given.
- After `forget`, the fields are absent when the stream is read, so `evolve` and the projections must accept that, and appending personal data of that subject fails with `SubjectForgottenError`. The read models still hold what they projected: the service deletes them.
- Without the option, appending an event that declares personal data fails.

The key of each subject is wrapped by a symmetric Cloud KMS key, given in `personalData.kmsKeyName` or `PERSONAL_DATA_KMS_KEY`; the service account needs permission to encrypt and decrypt with it. Without it the service does not start, except against the Firestore emulator, where a fake that protects nothing takes its place. Do not add a TTL policy to the collection of the keys: the marks of forgotten subjects must stay.

## API

### ServiceBootstrap

- `initialize()` initializes Firebase, PubSub, and the event store.
- `start()` runs dependency checks and returns the same context as `initialize()`.
- `createApp()` returns an Express app wired with OpenAPI validation.
- `shutdown(reason, exitCode?)` runs graceful shutdown tasks.
- `registerSignalHandlers()` installs SIGINT/SIGTERM handlers.
- `startApi()` initializes, runs checks, creates the app, and starts the HTTP server.
- `checkReadiness()` runs the readiness checks (also available as `ctx.checkReadiness`).

`ctx.eventStore` follows Emmett's `EventStore` contract: `readStream` returns `{ events, currentStreamVersion, streamExists }`. `ctx.outbox` (when `outbox` is configured), `ctx.inbox`, `ctx.idempotency` and `ctx.personalData` (when their options are configured) are described above.

The inline projections are written right after the append commits, in a separate store, so a process that stops in between leaves the read models of that stream behind. `ctx.projectStream(streamName)` brings them up to date by applying the stored events of the stream to the configured projections: it is the `projectStream` of `@emmett-community/emmett-google-realtime-db`, wired to the event store and the projections of the service. Each projection skips the events it already applied, so calling it on a stream that is up to date changes nothing. A service typically calls it when a read model it expects is missing:

```typescript
const details = await getDetails(ctx.database, orderId);
if (!details) {
  await ctx.projectStream(orderId);
}
```

### Health and readiness

The probes are routes of the service contract. Declare `GET /health` and `GET /ready` in the OpenAPI document and wire them to the handlers of the package:

```typescript
// handlers/health.ts: the module of x-eov-operation-handler: health
import type { NextFunction, Request, Response } from 'express';
import {
  getHealth as health,
  getReady as ready,
  type ServiceBootstrapContext,
} from '@emmett-community/emmett-google-services-bootstrap';

let readyHandler: ReturnType<typeof ready>;

// Called from the initializeHandlers option of startApi()/createApp()
export const initializeHandlers = (ctx: ServiceBootstrapContext) => {
  readyHandler = ready(ctx);
};

export const getHealth = health;
export const getReady = (req: Request, res: Response, next: NextFunction) =>
  readyHandler(req, res, next);
```

`/health` answers `200 { "status": "ok" }`. `/ready` answers `200 { "status": "ready", "checks": [...] }` when Firestore, the Realtime Database (unless `includeRealtimeDatabaseCheck` is `false`), the message bus and the configured `dependencies` answer, and `503 { "status": "unavailable", "checks": [...] }` otherwise. Each check has a 3 s timeout.

### Responses and error mapping

A handler is wrapped with `on` and returns one of the response helpers `OK`, `Created`, `NoContent` and `NotFound`. The `mapError` option takes an `ErrorToProblemDetailsMapping`, which returns a `ProblemDocument` (Problem Details, RFC 7807) for the errors it recognises. All of them are exported by this package, so a service imports them from here:

```typescript
import {
  Created,
  NotFound,
  on,
  ProblemDocument,
  type ErrorToProblemDetailsMapping,
} from '@emmett-community/emmett-google-services-bootstrap';

export const mapError: ErrorToProblemDetailsMapping = (error) =>
  error.message === 'Order does not exist'
    ? new ProblemDocument({ detail: error.message, status: 404 }, { code: 'ORDER_DOES_NOT_EXIST' })
    : undefined;
```

### Versions in `If-Match` and `ETag`

A request that changes a resource that exists carries the version the client holds in the `If-Match` header, and the handler passes it to the command as the expected version of the stream, so a request that is repeated after another change fails instead of applying on top of it. `getETagValueFromIfMatch(request)` reads the version from the header, and `toWeakETag(version)` builds the `ETag` that a response sends back (`NoContent({ eTag })`, `OK({ body, eTag })`). Both are exported by this package, next to the response helpers.

The version is the version of the stream in the event store: the read model stores it in `_metadata.streamPosition`, which is the version the append reported, and a read of the event store checks it. When the version the client holds is not the one of the store, the read or the append fails with an `ExpectedVersionConflictError`, which the Express library answers as 412 with the code `VERSION_CONFLICT`, and the read models of that stream are brought up to date before the error goes on (`@emmett-community/emmett-google-realtime-db` does it, so the client that reads the resource next gets the current version and not the one it already held).

```typescript
import { NoContent, getETagValueFromIfMatch, on, toWeakETag } from '@emmett-community/emmett-google-services-bootstrap';

export const deactivate = on(async (request) => {
  const result = await handle(eventStore, userId, (state) => decide(command, state), {
    expectedStreamVersion: BigInt(getETagValueFromIfMatch(request)),
    retry: NoRetries, // the version came from the client, so the same call cannot succeed on a retry
  });
  return NoContent({ eTag: toWeakETag(result.nextExpectedStreamVersion) });
});
```

### Internal routes

A route called by a Google service, such as the outbox job called by Cloud Scheduler, is protected by an OpenAPI security scheme wired to `createInternalAuthHandler`, which this package re-exports from `@my-f-startup/google-internal-auth`. It accepts a bearer ID token issued by Google for `audience` (the URL of the service) whose verified email is one of `allowedCallers`, and rejects everything when either is missing:

```typescript
import {
  createFirebaseAuthSecurityHandlers,
  createInternalAuthHandler,
  internalAuthOptionsFromEnvironment,
} from '@emmett-community/emmett-google-services-bootstrap';

const openApiOptions = {
  validateSecurity: {
    handlers: {
      ...createFirebaseAuthSecurityHandlers({}),
      internalAuth: createInternalAuthHandler(
        internalAuthOptionsFromEnvironment(),
      ),
    },
  },
};
```

`internalAuthOptionsFromEnvironment` reads `INTERNAL_ALLOWED_CALLERS` (comma separated emails) and `INTERNAL_AUDIENCE`, and skips the check when an emulator host is configured, since there is no Google issued token against the emulators. The `Authorization` header is still required by the security scheme.

### Lifecycle utilities

- `DependencyChecker` and `startDependency()` for health checks.
- `GracefulShutdown` for ordered shutdown tasks (`registerFirst()` adds a task that runs before the others).
- `registerSignalHandlers()` to attach process signals.

`startApi()` closes the HTTP server first, then the message bus, Firestore and the Firebase app, and last flushes the pending spans when tracing was started.

### Logs

The built-in logger (`observability.createLogger`, on by default) is the one of `@emmett-community/emmett-observability`. It writes one JSON line per record to stdout, with these fields:

- `level`: the numeric level of Pino (30 info, 40 warn, 50 error);
- `severity`: the name Cloud Logging reads (`DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL`), so a filter or an alert on severity sees the errors, which would otherwise show as `DEFAULT`;
- `time`, `msg`, `service.name` and, when `observability.environment` or `NODE_ENV` is set, `deployment.environment`;
- `trace_id` and `span_id` inside an active span.

With `NODE_ENV` set to `development` or `test`, or `LOG_PRETTY=true`, the output is the pretty one for a terminal, with no `severity`. An integration test checks the `severity` of an error record in the JSON output.

### Tracing

`@emmett-community/emmett-google-services-bootstrap/tracing` starts OpenTelemetry tracing for the process: spans for incoming and outgoing HTTP requests and for the Express routes, next to the spans the Emmett libraries create. Instrumentation must be in place before the instrumented modules load, so this entry is loaded on its own with `node --import`, before the service:

```typescript
// src/tracing.ts
import { startTracing } from '@emmett-community/emmett-google-services-bootstrap/tracing';

await startTracing({ serviceName: 'orders-service' });
```

```bash
node --import ./dist/tracing.js dist/index.js
```

It does nothing unless an exporter is configured with the standard environment variables:

- `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`: export over OTLP/HTTP, for example to an OpenTelemetry Collector running next to the service.
- `OTEL_TRACES_EXPORTER=console`: write the spans to the console, to check them locally.

By default the tracing follows the sampling flag of the incoming trace context (`parentbased_always_on`): a request whose context is not marked as sampled is not recorded. Cloud Run does not mark most requests of the users as sampled, so most of them have no trace. To record a ratio of the requests whatever the incoming flag says, set `samplingRatio` (a number from 0 to 1) or the environment variable `TRACE_SAMPLING_RATIO`; the option wins over the variable. The decision is made by trace id, so every service that gets the same trace makes the same choice. It is off when neither is set, and a value outside 0 to 1 makes `startTracing` throw a `RangeError`:

```typescript
await startTracing({ serviceName: 'orders-service', samplingRatio: 0.1 });
```

`OTEL_SERVICE_NAME` is used when `serviceName` is not given. The tracing entry registers the OpenTelemetry hook for ES modules (Node.js 20.6 or later), so an Express app imported with `import` is instrumented too. On shutdown, the bootstrap flushes the pending spans after its other tasks.

What one request produces is one trace, across the message bus:

- the HTTP request and its Express route;
- the event store append (`emmett.firestore.append_to_stream`), with the spans of the Firestore client (`Transaction.Run`, `Transaction.Commit`) and the outbox record under it;
- the publication of the event (`emmett.pubsub.publish_event`), with the spans of the Pub/Sub client under it: the bootstrap creates the client with `enableOpenTelemetryTracing`;
- in the service that receives the event, the handling (`emmett.pubsub.handle_event`), a child of the publication through the `traceparent` message attribute, with what the subscriber does under it (an append, an inbox record).

The Realtime Database client has no tracing of its own; the projections are traced by the spans of `@emmett-community/emmett-google-realtime-db`. An end to end test on the Firebase emulator suite runs a service in a process of its own, with the tracing loaded first, and checks this tree.

## What this package intentionally does NOT do

- Hide application infrastructure choices behind magic defaults
- Create domain handlers or business rules
- Start HTTP servers automatically (use `startApi()` if you want the helper)
- Require any specific deployment model

## Testing

`@emmett-community/emmett-google-services-bootstrap/testing` builds a service bootstrap on the in-memory Firestore, Realtime Database and Pub/Sub of the `/testing` entries of the platform libraries, with no emulator and no network. The event store, the projections, the message bus, the outbox, the inbox, the idempotency and the encryption of personal data are the real ones, with a fake in the place of Cloud KMS:

```typescript
import { createTestServiceBootstrap } from '@emmett-community/emmett-google-services-bootstrap/testing';

const { bootstrap, firestore, database, messageBus } = createTestServiceBootstrap({
  serviceName: 'orders-service',
  projections: [userDetailsProjection],
});

const ctx = await bootstrap.start();
```

Use `overrides` to replace any piece, for example to share one `pubsub` between two services.

For API tests, use `ApiSpecification` and `ApiE2ESpecification` from `@event-driven-io/emmett-expressjs` (install it in `devDependencies`, with the same version as `@event-driven-io/emmett`). They take the application right away, so wrap the one built by `createApp()` with `lazyApplication`, which this package re-exports:

```typescript
import { ApiSpecification, expectResponse } from '@event-driven-io/emmett-expressjs';
import { lazyApplication } from '@emmett-community/emmett-google-services-bootstrap';

const given = ApiSpecification.for(
  () => getInMemoryEventStore(),
  (eventStore) => lazyApplication(createTestApp(eventStore)),
);
```

To test this package:

```bash
npm run test:unit
npm run test:int
npm run test:e2e
```

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch
3. Add tests for new functionality
4. Ensure all tests pass
5. Submit a pull request

---

Made with ❤️ by the Emmett Community
