// Claude provider. PDFs and images go in as native document/image blocks, so
// scanned contracts and phone photos of nameplates need no OCR stage.
// Structured output (output_config.format) constrains the reply to the schema;
// zod still validates, because a refusal or max_tokens stop returns something else.

import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { activeSchema, parseExtraction, hintsText, ExtractionError } from './common.js';

let client;
const getClient = () => (client ??= new Anthropic({ apiKey: config.anthropicApiKey || undefined }));

export const claudeAvailable = () => Boolean(config.anthropicApiKey);

export async function extractWithClaude(buf, mime, hints = {}) {
  const content = [];
  if (mime === 'application/pdf') {
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } });
  } else if (/^image\/(png|jpeg|webp|gif)$/.test(mime)) {
    content.push({ type: 'image', source: { type: 'base64', media_type: mime, data: buf.toString('base64') } });
  } else {
    content.push({ type: 'document', source: { type: 'text', media_type: 'text/plain', data: buf.toString('utf8') } });
  }
  content.push({ type: 'text', text: hintsText(hints) });

  const active = await activeSchema();
  const response = await getClient().beta.messages.create({
    model: config.claudeModel,
    max_tokens: 16000,
    // If the primary model declines, the API re-runs the request on a fallback
    // model inside the same call instead of failing the document.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: config.claudeEffort, format: { type: 'json_schema', schema: active.jsonSchema } },
    system: active.prompt,
    messages: [{ role: 'user', content }],
  });

  if (response.stop_reason === 'refusal') {
    throw new ExtractionError(`Model declined (${response.stop_details?.category ?? 'unspecified'})`, 'refusal');
  }
  if (response.stop_reason === 'max_tokens') throw new ExtractionError('Extraction truncated at max_tokens', 'truncated');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { extraction: parseExtraction(text, active.schema), model: `claude:${response.model}`, usage: response.usage };
}
