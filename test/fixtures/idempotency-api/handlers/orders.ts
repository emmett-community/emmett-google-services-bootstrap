import type { Event } from '@event-driven-io/emmett';
import { Created, on } from '@emmett-community/emmett-expressjs-with-openapi';
import type { Request } from 'express';
import { idempotent } from '../../../../src';
import type { ServiceBootstrapContext } from '../../../../src/bootstrap/ServiceBootstrap';

type ItemAdded = Event<'ItemAdded', { units: number; operationId?: string }>;

let ctx: ServiceBootstrapContext;

export const initializeHandlers = (context: ServiceBootstrapContext): void => {
  ctx = context;
};

export const addItem = on(
  idempotent(async (request: Request) => {
    const { orderId } = request.params;
    const { units, operationId } = request.body as {
      units: number;
      operationId?: string;
    };

    // Safe to repeat: an operation already in the stream changes nothing
    const { events } = await ctx.eventStore.readStream<ItemAdded>(orderId);
    const applied =
      operationId !== undefined &&
      events.some((event) => event.data.operationId === operationId);

    if (!applied) {
      const itemAdded: ItemAdded = {
        type: 'ItemAdded',
        data: operationId === undefined ? { units } : { units, operationId },
      };
      await ctx.eventStore.appendToStream(orderId, [itemAdded]);
    }

    return Created({ createdId: `${orderId}-item` });
  }),
);
