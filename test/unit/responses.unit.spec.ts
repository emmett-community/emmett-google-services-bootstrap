import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  Created,
  NoContent,
  NotFound,
  OK,
  ProblemDocument,
  type ErrorToProblemDetailsMapping,
} from '../../src';

void describe('Response helpers re-exported by the bootstrap - unit', () => {
  // The helpers themselves are tested in their own library: here they must be reachable from the bootstrap
  void it('builds the responses a handler returns, so a service needs no other import', () => {
    for (const response of [
      Created({ createdId: 'item-1' }),
      OK({ body: {} }),
      NoContent(),
      NotFound(),
    ]) {
      assert.equal(typeof response, 'function');
    }
  });

  void it('types the mapping of the errors of a service to Problem Details', () => {
    const mapError: ErrorToProblemDetailsMapping = () => undefined;

    assert.equal(typeof mapError, 'function');
  });

  void it('builds the Problem Details body of an error with its code', () => {
    const problem = new ProblemDocument(
      { detail: 'Example does not exist', status: 404 },
      { code: 'EXAMPLE_DOES_NOT_EXIST' },
    );

    assert.equal(problem.status, 404);
    assert.equal(problem.detail, 'Example does not exist');
    assert.equal(
      (problem as unknown as { code: string }).code,
      'EXAMPLE_DOES_NOT_EXIST',
    );
  });
});
