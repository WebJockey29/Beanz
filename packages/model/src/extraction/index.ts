// Bag-label extraction spec v1 (docs/MODEL.md §6 "Extraction v1"). The backend sends
// `systemPrompt` + the image + `userPrompt` (with `{{today}}` replaced by the server date,
// YYYY-MM-DD) to the vision model with `jsonSchema` as the tool input_schema / output format,
// then passes the result through `normalise(raw, { today })` to get the /api/scan shapes.

import { normalise } from './normalise';
import { SYSTEM_PROMPT, USER_PROMPT } from './prompts';
import { BEAN_EXTRACTION_SCHEMA, EXTRACTION_VERSION } from './schema';

export const BEAN_EXTRACTION = Object.freeze({
  version: EXTRACTION_VERSION,
  jsonSchema: BEAN_EXTRACTION_SCHEMA,
  systemPrompt: SYSTEM_PROMPT,
  userPrompt: USER_PROMPT,
  normalise,
});

export type {
  ExtractionExtras,
  ExtrasConfidenceKey,
  NormalisedExtraction,
  NormaliseOptions,
} from './normalise';
export { ExtractionValidationError, CHECK_THRESHOLD } from './normalise';
export { TODAY_PLACEHOLDER } from './prompts';
export type { RawExtraction, RawFields, RawFieldName, JsonSchema } from './schema';
