# OnTask

## Amazon Bedrock setup

Use Node.js 22 or later. In the project root, create `.env` if it does not already exist and paste your Amazon Bedrock API key after `AWS_BEARER_TOKEN_BEDROCK=`.

```dotenv
AWS_BEARER_TOKEN_BEDROCK=
AWS_REGION=us-east-1
BEDROCK_MODEL_ID=google.gemma-3-4b-it
```

The key comes from the [Amazon Bedrock API keys console](https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html). Git ignores `.env`. For deployment, set the same variables in the server environment.

Run a smoke test from the project root.

```sh
node bedrock.mjs "Reply with a short greeting."
```

Use the shared client from server-side code to reuse the same model settings and credentials.

```js
import { generateText } from './bedrock.mjs';

const reply = await generateText('Summarize my tasks for today.');
```

The default is [Gemma 3 4B IT in US East (N. Virginia)](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-google-gemma-3-4b-it.html). If you change the model ID, choose a model that supports Chat Completions on `bedrock-runtime` in your region.
