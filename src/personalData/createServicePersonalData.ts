import type { Firestore } from '@google-cloud/firestore';
import {
  cloudKmsKeyWrapper,
  createFirestorePersonalData,
  type KeyWrapper,
  type PersonalData,
} from '@my-f-startup/google-firestore-crypto-shredding';
import { fakeKeyWrapper } from '@my-f-startup/google-firestore-crypto-shredding/testing';
import type { Logger, ResolvedPersonalDataConfig } from '../types/config';

export type ServicePersonalData = {
  personalData: PersonalData;
  /** Closes the Cloud KMS client, when one was created. */
  close?: () => Promise<void>;
};

// Imported only by services that use personal data, since the client loads gRPC
const createKmsClient = async () => {
  const kms = await import('@google-cloud/kms');
  // Imported from an ES module, the classes of this CommonJS package may only be on `default`
  const Client =
    kms.KeyManagementServiceClient ??
    (kms as unknown as { default: typeof kms }).default
      .KeyManagementServiceClient;
  return new Client();
};

/**
 * Encryption of the personal data of a service. Without a Cloud KMS key, which the configuration
 * only allows against the Firestore emulator, the keys are wrapped by a fake that protects nothing.
 */
export const createServicePersonalData = async (options: {
  firestore: Firestore;
  config: ResolvedPersonalDataConfig;
  keyWrapper?: KeyWrapper;
  logger?: Logger;
}): Promise<ServicePersonalData> => {
  const { firestore, config, logger } = options;
  let { keyWrapper } = options;
  let close: ServicePersonalData['close'];

  if (!keyWrapper && config.kmsKeyName) {
    const client = await createKmsClient();
    keyWrapper = cloudKmsKeyWrapper({ client, keyName: config.kmsKeyName });
    close = () => client.close();
  }

  if (!keyWrapper) {
    logger?.warn(
      {},
      'Personal data keys are wrapped by a fake that protects nothing: for the emulator only',
    );
    keyWrapper = fakeKeyWrapper();
  }

  return {
    personalData: createFirestorePersonalData({
      firestore,
      collection: config.collection,
      keyWrapper,
    }),
    close,
  };
};
