# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [0.13.0] - 2026-12-20

### Added

- `getETagValueFromIfMatch` and `toWeakETag` are exported by this package, so a service reads the version a client sends in `If-Match` and sends the new one as an `ETag` without depending on `@emmett-community/emmett-expressjs-with-openapi`. A unit test uses both, and the readme explains how a handler passes the version to the command as the expected version of the stream.
- Unit tests of the wiring with the Firestore event store: the read model stores the version the append reported (`_metadata.streamPosition`), which is the version a client holds as an `ETag`, and a read that fails on a stale version brings the read model of the stream up to date before the conflict goes on.

### Changed

- Depends on `@emmett-community/emmett-google-firestore` ^0.11.0, whose reads check `expectedStreamVersion` and whose stream with no events has the version -1, and on `@emmett-community/emmett-google-realtime-db` ^0.12.0, which brings the read models of a stream up to date when a read or an append fails with a version conflict. The bootstrap adds no logic of its own for it.

## [0.12.0] - 2026-12-20

### Added

- `Created`, `NotFound` and the `ErrorToProblemDetailsMapping` type are exported by this package, next to `OK`, `NoContent` and `on`, so a service imports every response helper and the error mapping from here and does not depend on `@emmett-community/emmett-expressjs-with-openapi`. `ProblemDocument` is exported too, so a service builds the Problem Details body of a domain error without depending on `http-problem-details`. Unit tests use the helpers and the class through these exports.

## [0.11.0] - 2026-12-20

### Added

- `idempotent` is exported by this package, so a service imports it from here and not from `@my-f-startup/google-firestore-idempotency`. An integration test calls it through this export, with a handler that looks for the id of the operation in the stream and appends nothing when it is already there, whatever the key.
- A unit test of an inbox handling that stops after the Firestore side effects and before the record: the next delivery runs them again, appends nothing and writes the record.

### Changed

- Depends on `@my-f-startup/google-firestore-idempotency` ^0.2.0, whose `idempotent` handler receives only the request and keeps only the response, and on `@my-f-startup/google-firestore-inbox` ^0.2.0, whose `firestore` side effects take no `record` and are followed by the record. The readme, the features and the tests describe handlers and subscribers that are safe to repeat.

### Removed

- The `RecordInTransaction` type is no longer exported.

## [0.10.0] - 2026-12-08

### Added

- `idempotency` option: the HTTP handlers wrapped with `idempotent` of `@my-f-startup/google-firestore-idempotency` apply a request repeated with the same `Idempotency-Key` once, and answer the repetition with the stored response. Keys are kept in `idempotency.collection` (default `<serviceName>-idempotency`). `createApp` and `startApi` register it in the application, and `ctx.idempotency` is there for an application built another way. Integration tests on `startApi` check a repetition, a reused key and a key without the option.
- `personalData` option: the fields an event declares in `metadata.personalData` (`{ subject, fields }`) are encrypted with a key per subject before they are stored, through `@my-f-startup/google-firestore-crypto-shredding`. Reading and aggregating a stream and the projections get the clear values, and the events published through the outbox carry neither those fields nor the declaration. `ctx.personalData.forget(subject)` deletes the key of a subject. Keys are kept in `personalData.collection` (default `<serviceName>-keys`), wrapped by the Cloud KMS key of `personalData.kmsKeyName` or `PERSONAL_DATA_KMS_KEY`, which is required except against the Firestore emulator.
- Appending an event that declares personal data without the `personalData` option fails, so it is never stored in clear by mistake.
- `createTestServiceBootstrap` supports both options, with a fake in the place of Cloud KMS.

### Changed

- Depends on `@emmett-community/emmett-google-realtime-db` ^0.11.0.

## [0.9.0] - 2026-12-05

### Added

- A default dead letter policy and retry policy for every subscription of the service: 10 delivery attempts, then the message moves to the topic `<topicPrefix>-dlq-<subscriptionId>`, and a wait between deliveries that grows from 10 s to 600 s. `pubsub.subscriptionOptions` overrides it field by field: a field given replaces only that default. Unit tests check the defaults and the override on the in-memory Pub/Sub, and an end to end test on the emulator checks the policies on the real subscription and a message that keeps failing reaching the dead letter topic.
- `samplingRatio` option of `startTracing` and the environment variable `TRACE_SAMPLING_RATIO`: a ratio from 0 to 1 of the requests to record, decided by trace id and whatever the sampling flag of the incoming context says. Off when neither is set, so the tracing keeps following the flag of the incoming context (`parentbased_always_on`). The option wins over the variable, and a value outside 0 to 1 throws a `RangeError`. Integration tests with the OpenTelemetry SDK check an unsampled context recorded with ratio 1, a sampled context not recorded with ratio 0, and the flag followed without a ratio.
- An integration test that reads `severity` on the JSON line of an error record of the built-in logger, and a Logs section of the README that lists the fields of a record.

### Changed

- Depends on `@emmett-community/emmett-google-firestore` ^0.10.0, `@emmett-community/emmett-google-pubsub` ^0.9.0 and `@emmett-community/emmett-observability` ^0.4.0 (the logger writes `severity`, the one Cloud Logging reads).
- The event store has no counters document: `eventStore.collections` takes only `streams`, and an append writes only its own stream.

### Removed

- `eventStore.collections.counters`.

## [0.8.0] - 2026-11-28

### Changed

- `createApp` and `startApi` send `Cache-Control: private, no-store` on every response by default, through the new `cacheControl` option of `@emmett-community/emmett-expressjs-with-openapi` 0.10.0 (which this version requires, `^0.10.0`). A gateway or a CDN in front of the service, Firebase Hosting for one, decides what to cache from this header. A service that wants another value passes it in `appOptions.cacheControl`, and a route that sets its own `Cache-Control` keeps it. Integration tests on `startApi` check the default, a 404 and a value given in `appOptions`.

## [0.7.0] - 2026-11-09

### Added

- `outbox` option: a transactional outbox (`@my-f-startup/google-firestore-outbox`) for the events whose type is in `outbox.types`. They are stored in `outbox.collection` (default `<serviceName>-outbox`) in the transaction of the append, published on the message bus with their stored `messageId` once the append committed, and published by `ctx.outbox.publishPending()` when that publication failed. `eventStore.hooks.beforeCommit` still runs, after the outbox record. Without the option nothing changes and `ctx.outbox` is `undefined`.
- `ctx.inbox`: an inbox (`@my-f-startup/google-firestore-inbox`) shared by the subscribers of the service, in `inbox.collection` (default `<serviceName>-inbox`), so a message delivered again is handled once. Its errors and types are re-exported.
- `createTestServiceBootstrap` wires the outbox and the inbox on the in-memory Firestore.
- `ctx.projectStream(streamName)`: the `projectStream` of `@emmett-community/emmett-google-realtime-db` 0.10.0, wired to the event store and the projections of the service. It brings the read models of one stream up to date from its stored events, for the case of a process that stopped between the commit and the projection.
- `createInternalAuthHandler` and `internalAuthOptionsFromEnvironment`, re-exported from `@my-f-startup/google-internal-auth`: a security handler for internal routes, such as a job called by Cloud Scheduler, that accepts a bearer ID token issued by Google for the audience of the service and the verified email of an allowed caller (`INTERNAL_AUDIENCE`, `INTERNAL_ALLOWED_CALLERS`). The check is skipped when an emulator host is configured.
- Unit tests of the outbox and the inbox on the in-memory services, an end to end test on the Firebase emulator suite, and the `reliable-messaging.feature`.
- `@emmett-community/emmett-google-services-bootstrap/tracing` entry with `startTracing()`, loaded with `node --import` before the service: it starts the tracing of `@emmett-community/emmett-observability` and instruments HTTP and Express (`@opentelemetry/instrumentation-http` and `-express`), registering the OpenTelemetry hook for ES modules so an Express app imported with `import` is instrumented too. It does nothing unless `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` or `OTEL_TRACES_EXPORTER=console` is set. The shutdown of the bootstrap flushes the pending spans as its last task. An integration test runs an Express app in a process of its own and checks the HTTP and route spans.
- The Pub/Sub client is created with `enableOpenTelemetryTracing`, so its calls are traced when an OpenTelemetry SDK is registered. The Firestore client traces its calls by itself in that case.
- An end to end test on the Firebase emulator suite runs a request that appends an event published through the outbox and handled by a subscriber that appends another event, with the tracing loaded first in a process of its own. It checks that the request, the append, the publication, the handling and the append of the subscriber are one trace, and that the spans of the Firestore and Pub/Sub clients are under the spans of the Emmett libraries.

### Changed

- Depends on `@emmett-community/emmett-google-pubsub` ^0.8.0. A handler failure is now acknowledged only when the error is an `EmmettError`; any other error is retried, whatever its message says, and reaches the dead letter topic when it keeps failing. Handlers run under the span of the handling of their message, a child of the publication. The bus keeps its topic objects and checks a topic on its first publication only.
- `pubsub.publishTimeoutMs`, default 10000: the limit of each Pub/Sub client call of a publication, retries included, passed to the message bus. Without it a publication the append stopped waiting for (after `outbox.publishTimeoutMs`) kept retrying in the background for about 80 seconds. Unit tests check the default and a configured value, and an end to end test on the emulator with Pub/Sub unreachable checks that the append commits, returns within the limit and leaves the event in the outbox.
- Depends on `@emmett-community/emmett-google-firestore` ^0.9.0, whose spans are the parents of the spans of the Firestore client.
- Depends on `@emmett-community/emmett-google-realtime-db` ^0.10.0, for `projectStream`, and because its projections apply with the next append of a stream the events they missed when a process stopped between the commit and the projection. Tests with the Firestore event store cover an event missed in the middle and the first events of a stream.
- The message bus is created before the event store, so the outbox can publish on it.
- `build_and_test` runs `lint` and `format:check`, and runs on every pull request: one that changes only documentation skips the build and the tests but still reports the check, instead of leaving it pending.

## [0.6.0] - 2026-11-07

### Changed

- Depends on `@emmett-community/emmett-google-firestore` ^0.8.0. `ctx.eventStore.appendToStream` accepts the `beforeCommit` option of that version, a hook for one append run in its transaction after `eventStore.hooks.beforeCommit`, and the in-memory Firestore of `createTestServiceBootstrap` supports `create` and `delete` in transactions.
- Depends on `@emmett-community/emmett-google-realtime-db` ^0.9.0. The inline projections receive the `messageId` stored with each event and the metadata given on append.

- `FirebaseInitializer.initialize`, `PubSubInitializer.initialize`, the default message bus readiness check and `getHealth` return their promise without an `async` function that never awaits. A failure still rejects the promise, as before.

### Added

- Tests that the `beforeCommit` option of one append crosses the wrappers of the bootstrap, and that the projections receive the stored `messageId` and the metadata given on append.
- Linting and formatting: ESLint 9 in the flat format (`eslint.config.mjs`, with `tsconfig.eslint.json` so the tests are type checked) and Prettier, with `lint`, `lint:fix`, `format` and `format:check` scripts. The tests are typed: no `any`, and `messageBus.subscribe` receives the event type as a string, as its signature declares, instead of an array.

## [0.5.0] - 2026-11-07

### Added

- `eventStore.hooks` option, passed as is to the Firestore event store. `hooks.beforeCommit` runs inside the transaction of every append, so a service can add writes that commit atomically with its events.

### Changed

- Depends on `@emmett-community/emmett-google-firestore` ^0.7.0. `ctx.eventStore.appendToStream` now returns `messageIds`, the `messageId` stored on each event.

## [0.4.0] - 2026-11-04

### Added

- Stable subscriptions: event subscriptions are named `<topicPrefix>-evt-<EventType>-<subscriptionId>` and command subscriptions `<topicPrefix>-cmd-<CommandType>-<subscriptionId>`. `pubsub.subscriptionId` defaults to the service name, so subscriptions survive restarts and the replicas of a service share them: an event normally reaches one replica, and a command has one handler.
- `PUBSUB_TOPIC_PREFIX` environment variable for the topic prefix, used when `pubsub.topicPrefix` is not set. The default stays the service name.
- `getHealth` and `getReady(ctx)` handlers for the `/health` and `/ready` operations of a service contract, and `ctx.checkReadiness()` / `ServiceBootstrap.checkReadiness()`. `/ready` answers 503 with the failed checks when a dependency does not answer, with a 3 s timeout per check.
- `includeRealtimeDatabaseCheck` option (default `true`) to leave the Realtime Database out of the default dependency checks.
- `GracefulShutdown.registerFirst()`.
- `@emmett-community/emmett-google-services-bootstrap/testing` entry with `createTestServiceBootstrap`, a service bootstrap on the in-memory Firestore, Realtime Database and Pub/Sub of the platform libraries.
- `lazyApplication`, re-exported from `@emmett-community/emmett-expressjs-with-openapi`, to use the asynchronous `createApp`/`getApplication` with the test helpers of `@event-driven-io/emmett-expressjs`.

### Removed

- **Breaking:** the re-exports of the Express test helpers `ApiSpecification`, `ApiE2ESpecification`, `existingStream`, `expectNewEvents`, `expectResponse` and the type `TestRequest`. A re-export would bring `supertest` back to production. Import them from `@event-driven-io/emmett-expressjs`, installed in `devDependencies`.

### Changed

- `startApi()` closes the HTTP server before the message bus, Firestore and the Firebase app.
- The logger is passed to the message bus as is. The previous adapter inverted the arguments, so every message bus log record was malformed.
- `ctx.eventStore` is wrapped with `asEventStore`, so `readStream` returns `{ events, currentStreamVersion, streamExists }` as Emmett's `EventStore` declares, instead of a plain array.
- The Firestore dependency check reads a query on `_healthcheck` instead of a document, which the in-memory Firestore also supports.
- Depends on `@emmett-community/emmett-google-pubsub` ^0.6.0, `@emmett-community/emmett-google-firestore` ^0.6.0, `@emmett-community/emmett-google-realtime-db` ^0.8.0 and `@emmett-community/emmett-expressjs-with-openapi` ^0.9.0.
- The build splits shared code into a chunk, so the main and testing entries use the same classes.
- Tests use the in-memory fakes of the platform libraries instead of their own key-value fakes.

## [0.3.0] - 2026-01-17

### Added

- Allow `ServiceBootstrapConfig.eventStore.collections` to override the Firestore stream and counter collection names that are passed to `createEventStore`, including new unit coverage and projection wiring safeguards.

### Documentation

- Document the `eventStore.collections` option in the README and add an example configuration snippet showing custom stream/counter collections.

## [0.2.0] - 2026-01-16

### Changed

- Updated the versions of `@emmett-community/emmett-expressjs-with-openapi`, `@emmett-community/emmett-google-firestore`, `@emmett-community/emmett-google-pubsub`, and `@emmett-community/emmett-google-realtime-db` so the bootstrap depends on the latest compatible platform releases.

## [0.1.0] - 2026-01-06

### Added

- Initial release of the service bootstrap that wires Firebase (Firestore, Realtime DB, Auth), Pub/Sub, and lifecycle helpers together with a single `ServiceBootstrap` orchestrator.
- Built-in dependency checks, graceful shutdown helpers, and signal handling support to make bootstrapped apps safe to start and stop.
- Event store and Realtime DB projection wiring plus helper utilities for Firebase, Pub/Sub, and lifecycle management (including in-memory helpers for tests).
- Feature specifications for configuration, dependency management, event store integration, graceful shutdown, observability logging, and service initialization scenarios.
- README documentation, CI workflows, and automated tests spanning unit, integration, and end-to-end layers that exercise the bootstrap flows.

### Changed

- CI build-and-test workflow was constrained to run only on pull requests while keeping the publish pipeline gated behind tags.

[0.2.0]: https://github.com/emmett-community/emmett-google-services-bootstrap/releases/tag/0.2.0
[0.1.0]: https://github.com/emmett-community/emmett-google-services-bootstrap/releases/tag/0.1.0
