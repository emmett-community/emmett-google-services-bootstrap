import type { Event, EventStore } from '@event-driven-io/emmett';
import type { PersonalData } from '@my-f-startup/google-firestore-crypto-shredding';
import { personalDataOf } from '../personalData/events';

/**
 * Event store that encrypts the declared personal fields of the events before they are stored, and
 * decrypts them when a stream is read. An event that declares personal data when no encryption is
 * configured fails, so personal data is never stored in clear by mistake.
 */
export const withPersonalData = <T extends EventStore>(
  eventStore: T,
  personalData?: PersonalData,
): T => {
  const apply = <EventType>(
    operation: 'encrypt' | 'decrypt',
    events: EventType[],
  ): Promise<EventType[]> =>
    Promise.all(
      events.map(async (event) => {
        const declaration = personalDataOf(event);
        if (!declaration) return event;

        const { type, data } = event as unknown as Event;
        if (!personalData) {
          throw new Error(
            `The event ${type} declares personal data, but personalData is not configured`,
          );
        }

        return {
          ...event,
          data: await personalData[operation](declaration, data),
        };
      }),
    );

  const appendToStream = (async (streamName, events, options) =>
    eventStore.appendToStream(
      streamName,
      await apply('encrypt', events),
      options,
    )) as EventStore['appendToStream'];

  const readStream = (async (streamName, options) => {
    const result = await eventStore.readStream(streamName, options);
    return { ...result, events: await apply('decrypt', result.events) };
  }) as EventStore['readStream'];

  // The aggregation of the wrapped store reads with its own readStream, which does not decrypt
  const aggregateStream = (async (
    streamName,
    { evolve, initialState, read },
  ) => {
    const { events, currentStreamVersion, streamExists } = (await readStream(
      streamName,
      read,
    )) as {
      events: Event[];
      currentStreamVersion: bigint;
      streamExists: boolean;
    };

    return {
      state: events.reduce<unknown>(
        (state, event) => evolve(state as never, event as never),
        initialState(),
      ),
      currentStreamVersion,
      streamExists,
    };
  }) as EventStore['aggregateStream'];

  return { ...eventStore, appendToStream, readStream, aggregateStream };
};
