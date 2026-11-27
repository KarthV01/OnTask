import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

try {
  loadEnvFile(new URL('./.env', import.meta.url));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

export async function generateText(prompt) {
  const token = process.env.AWS_BEARER_TOKEN_BEDROCK?.trim();
  if (!token) throw new Error('Set AWS_BEARER_TOKEN_BEDROCK in the root .env file.');

  const region = process.env.AWS_REGION || 'us-east-1';
  if (!/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(region)) {
    throw new Error('AWS_REGION must be an AWS region code, such as us-east-1.');
  }
  const model = process.env.BEDROCK_MODEL_ID || 'google.gemma-3-4b-it';
  const endpoint = `https://bedrock-runtime.${region}.amazonaws.com/openai/v1/chat/completions`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) throw new Error(`Bedrock request failed (HTTP ${response.status}).`);
  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('Bedrock returned no text.');
  return content;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const prompt = process.argv.slice(2).join(' ') || 'Reply with a short greeting.';
  try {
    console.log(await generateText(prompt));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
