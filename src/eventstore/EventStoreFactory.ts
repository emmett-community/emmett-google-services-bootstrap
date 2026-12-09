import {
  asEventStore,
  getFirestoreEventStore,
  type FirestoreEventStoreOptions,
} from '@emmett-community/emmett-google-firestore';
import {
  wireRealtimeDBProjections,
  type RealtimeDBInlineProjectionDefinition,
} from '@emmett-community/emmett-google-realtime-db';
import type { EventStore } from '@event-driven-io/emmett';
import type { Firestore } from '@google-cloud/firestore';
import type { Database } from 'firebase-admin/database';
import type { PersonalData } from '@my-f-startup/google-firestore-crypto-shredding';
import type { Logger } from '../types/config';
import { withPersonalData } from './withPersonalData';

export type EventStoreFactoryOptions = {
  firestore: Firestore;
  database: Database;
  projections?: RealtimeDBInlineProjectionDefinition[];
  logger?: Logger;
  collections?: FirestoreEventStoreOptions['collections'];
  hooks?: FirestoreEventStoreOptions['hooks'];
  /** Encrypts the personal fields the events declare. */
  personalData?: PersonalData;
};

/**
 * Create a Firestore-backed event store and wire RealtimeDB projections if provided. The
 * encryption sits under the projections: they receive clear values, the store only encrypted ones.
 */
export const createEventStore = <T extends EventStore = EventStore>(
  options: EventStoreFactoryOptions,
): T => {
  const { firestore, database, projections, logger, collections, hooks } =
    options;
  const observability = logger ? { logger } : undefined;

  const baseEventStore = withPersonalData(
    asEventStore(
      getFirestoreEventStore(firestore, {
        observability,
        collections,
        hooks,
      }),
    ) as unknown as T,
    options.personalData,
  );

  if (projections && projections.length > 0) {
    return wireRealtimeDBProjections<T>({
      eventStore: baseEventStore,
      database,
      projections,
      observability,
    });
  }

  return baseEventStore;
};
