import type { SubscriptionOptions } from '@emmett-community/emmett-google-pubsub';

/** Delivery attempts of a message before Pub/Sub moves it to the dead letter topic. */
export const DEFAULT_MAX_DELIVERY_ATTEMPTS = 10;

/** Backoff between two deliveries of a message that failed, in seconds. */
export const DEFAULT_MINIMUM_BACKOFF_SECONDS = 10;
export const DEFAULT_MAXIMUM_BACKOFF_SECONDS = 600;

/**
 * Name of the dead letter topic of a service: one topic for all its subscriptions, named after
 * the topic prefix and the subscription id of the service.
 */
export const deadLetterTopicName = (
  topicPrefix: string,
  subscriptionId: string,
): string => `${topicPrefix}-dlq-${subscriptionId}`;

/**
 * Gives every subscription of the service a dead letter policy and a retry policy, so a message
 * that keeps failing is delivered again with a growing wait and then set aside, instead of being
 * redelivered at once until it expires. A field given in `options` replaces the default of that
 * field, and the other fields keep their defaults.
 */
export const withDefaultDeliveryPolicy = (
  options: SubscriptionOptions | undefined,
  service: { topicPrefix: string; subscriptionId: string },
): SubscriptionOptions => ({
  ...options,
  deadLetterPolicy: {
    deadLetterTopic: deadLetterTopicName(
      service.topicPrefix,
      service.subscriptionId,
    ),
    maxDeliveryAttempts: DEFAULT_MAX_DELIVERY_ATTEMPTS,
    ...options?.deadLetterPolicy,
  },
  retryPolicy: {
    minimumBackoff: { seconds: DEFAULT_MINIMUM_BACKOFF_SECONDS },
    maximumBackoff: { seconds: DEFAULT_MAXIMUM_BACKOFF_SECONDS },
    ...options?.retryPolicy,
  },
});
