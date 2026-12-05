import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  deadLetterTopicName,
  withDefaultDeliveryPolicy,
} from '../../../src/pubsub/defaultSubscriptionPolicy';

const service = { topicPrefix: 'stg', subscriptionId: 'orders' };

void describe('default subscription policy - unit', () => {
  void it('names one dead letter topic per service', () => {
    assert.equal(deadLetterTopicName('stg', 'orders'), 'stg-dlq-orders');
  });

  void it('adds both policies when no option is given', () => {
    assert.deepEqual(withDefaultDeliveryPolicy(undefined, service), {
      deadLetterPolicy: {
        deadLetterTopic: 'stg-dlq-orders',
        maxDeliveryAttempts: 10,
      },
      retryPolicy: {
        minimumBackoff: { seconds: 10 },
        maximumBackoff: { seconds: 600 },
      },
    });
  });

  void it('keeps the other options', () => {
    const options = withDefaultDeliveryPolicy(
      { ackDeadlineSeconds: 30, watchdog: { enabled: false } },
      service,
    );

    assert.equal(options.ackDeadlineSeconds, 30);
    assert.deepEqual(options.watchdog, { enabled: false });
    assert.equal(options.deadLetterPolicy?.maxDeliveryAttempts, 10);
  });

  void it('replaces each default with the field given', () => {
    const deadLetterPolicy = {
      deadLetterTopic: 'other',
      maxDeliveryAttempts: 5,
    };

    assert.deepEqual(
      withDefaultDeliveryPolicy({ deadLetterPolicy }, service).deadLetterPolicy,
      deadLetterPolicy,
    );
  });

  void it('keeps the default of a field that the policy given leaves out', () => {
    const options = withDefaultDeliveryPolicy(
      {
        deadLetterPolicy: { maxDeliveryAttempts: 5 },
        retryPolicy: { minimumBackoff: { seconds: 1 } },
      },
      service,
    );

    assert.deepEqual(options.deadLetterPolicy, {
      deadLetterTopic: 'stg-dlq-orders',
      maxDeliveryAttempts: 5,
    });
    assert.deepEqual(options.retryPolicy, {
      minimumBackoff: { seconds: 1 },
      maximumBackoff: { seconds: 600 },
    });
  });
});
