import { Created, on } from '@emmett-community/emmett-expressjs-with-openapi';
import { idempotent } from '@my-f-startup/google-firestore-idempotency';
import type { Request } from 'express';
import type { ServiceBootstrapContext } from '../../../../src/bootstrap/ServiceBootstrap';

let ctx: ServiceBootstrapContext;

export const initializeHandlers = (context: ServiceBootstrapContext): void => {
  ctx = context;
};

export const addItem = on(
  idempotent(async (request: Request, { applied, record }) => {
    const { orderId } = request.params;
    const { units } = request.body as { units: number };

    if (!applied) {
      await ctx.eventStore.appendToStream(
        orderId,
        [{ type: 'ItemAdded', data: { units } }],
        { beforeCommit: record } as object,
      );
    }

    return Created({ createdId: `${orderId}-item` });
  }),
);
