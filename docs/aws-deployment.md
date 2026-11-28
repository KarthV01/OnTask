# OnTask deployment on AWS

OnTask runs as a Manifest V3 extension. Tasks, settings, focus time, reminders, the decision cache, and enforcement live in the browser. The extension works without an account in local-only mode. Cloud classification and provider connections use a serverless API on AWS.

## Deploy the API

1. Build and load the unpacked extension once to get the extension ID from `chrome://extensions`. For a shared pilot, use the Chrome Web Store public key to keep that ID stable across installations. [Chrome manifest key](https://developer.chrome.com/docs/extensions/reference/manifest/key)
2. Choose the AWS region, an available Cognito domain prefix, and the ARN of a Converse-compatible Bedrock model or inference profile enabled for the AWS account. For a cross-region profile, include the supporting resource ARNs in `BedrockProfileResourceArns`. [Bedrock model availability](https://docs.aws.amazon.com/bedrock/latest/userguide/foundation-models-reference.html)
3. Create an AWS Secrets Manager secret in that region with the provider credentials shown below. Use the default Secrets Manager key unless you also update the Lambda role for your customer-managed key.
4. Run `sam validate --lint`, `sam build`, and `sam deploy --guided` from the repository root. Provide `BedrockModelArn`, `ExtensionId`, `CognitoDomainPrefix`, and `IntegrationsSecretArn`. The deploy command needs AWS credentials with access to the target account. The classifier uses its IAM role to invoke Bedrock.
5. Register the API's provider callback URLs in Google Cloud and Notion. Enable the Calendar API, use a Google web OAuth client and add pilot test users if the Google app is in testing. Give the Notion integration read capabilities and share the relevant content when connecting. If you update the OAuth client credentials after registering callbacks, update the Secrets Manager value.

For public Google OAuth verification, map an API Gateway custom domain you own and set `IntegrationsCallbackBase` to its HTTPS base URL. Host the app description and privacy policy on your verified domain. [Google OAuth verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance)

Keep account-level Bedrock model invocation logging disabled in the deployment region if inference inputs and outputs should stay out of AWS logs. The OnTask stack does not change that account-wide setting.

### GPT-6 Luna

In `us-east-1`, look up the US inference profile and its destination models.

```powershell
aws bedrock get-inference-profile --region us-east-1 --inference-profile-identifier us.openai.gpt-6-luna
```

Use `inferenceProfileArn` as `BedrockModelArn` and the comma-separated `models[].modelArn` values as `BedrockProfileResourceArns`. Luna uses strict structured output. Initial schema compilation can take about 90 seconds, and Bedrock caches the schema for 24 hours. Warm it with synthetic input before a live smoke test using Python 3.13 and AWS credentials allowed to invoke the profile.

```powershell
python -m pip install -r classifier/requirements.txt
python -m classifier.warmup <PROFILE_ARN>
```

The extension lets ambiguous pages through when cloud classification times out. [GPT-6 Luna on Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-openai-gpt-6-luna.html) · [Bedrock structured outputs](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html)

Secrets Manager JSON keys

```json
{
  "googleClientId": "",
  "googleClientSecret": "",
  "notionClientId": "",
  "notionClientSecret": ""
}
```

Provider callbacks

| Provider | URL |
| --- | --- |
| Google Calendar | `<API URL>/integrations/google/callback` |
| Notion | `<API URL>/integrations/notion/callback` |

## Configure the extension build

Save the following values in `browser-extension/.env.local` and rebuild. These are public build settings.

```dotenv
VITE_ONTASK_API_URL=
VITE_ONTASK_COGNITO_DOMAIN=
VITE_ONTASK_COGNITO_CLIENT_ID=
VITE_ONTASK_EXTENSION_PUBLIC_KEY=
```

Use the `OnTaskApiUrl`, `CognitoDomainUrl`, and `CognitoClientId` stack outputs for the first three values. The optional public key pins the extension ID. Keep provider credentials and signing private keys out of the extension's environment and bundle.

## Smoke test

1. Build the extension, load it unpacked, and add a known domain to the manual block list. Confirm a new visit redirects, then clear the list and confirm the site loads.
2. Create and activate a task. With cloud classification off, confirm a productive title stays open. With strictness set to high, open an unrelated social page and confirm the contextual blocked page offers a timed override.
3. Sign in via the extension. Turn on cloud classification and inspect the payload preview before visiting an ambiguous page. Confirm the request contains the five previewed fields and that a repeat visit can reuse a cached decision. Turn cloud classification off and confirm there are no more classifier requests.
4. Connect Google Calendar and Notion independently, import a test task from each, and disconnect each provider. Confirm previously imported local tasks remain available.
