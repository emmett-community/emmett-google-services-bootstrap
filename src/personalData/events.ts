import type { PersonalDataDeclaration } from '@my-f-startup/google-firestore-crypto-shredding';

/**
 * The declaration an event carries in `metadata.personalData`: whose data it holds and which
 * fields of its data are personal.
 */
export const personalDataOf = (
  event: unknown,
): PersonalDataDeclaration | undefined =>
  (event as { metadata?: { personalData?: PersonalDataDeclaration } }).metadata
    ?.personalData;

/**
 * The data and metadata of a message as they leave the service: without the personal fields and
 * without their declaration.
 */
export const withoutPersonalData = <Data>(message: {
  data: Data;
  metadata?: Record<string, unknown>;
}): { data: Data; metadata: Record<string, unknown> } => {
  const declaration = personalDataOf(message);
  const metadata = { ...message.metadata };
  delete metadata.personalData;

  if (!declaration) return { data: message.data, metadata };

  const data = { ...(message.data as Record<string, unknown>) };
  for (const field of declaration.fields) delete data[field];
  return { data: data as Data, metadata };
};
