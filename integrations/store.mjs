import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, DeleteCommand, GetCommand, PutCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const secretsManager = new SecretsManagerClient({});
const table = () => ({ TableName: process.env.INTEGRATIONS_TABLE });
const stateKey = state => ({ pk: 'state#' + state });
const receiptKey = receipt => ({ pk: 'receipt#' + receipt });
const linkKey = (sub, provider) => ({ pk: 'link#' + sub + '#' + provider });
let secretCache;

export async function credentials(provider) {
  if (!secretCache || secretCache.expiresAt < Date.now()) {
    const result = await secretsManager.send(new GetSecretValueCommand({
      SecretId: process.env.INTEGRATIONS_SECRET_ARN,
    }));
    secretCache = { value: JSON.parse(result.SecretString), expiresAt: Date.now() + 60_000 };
  }
  const clientId = secretCache.value[provider + 'ClientId'];
  const clientSecret = secretCache.value[provider + 'ClientSecret'];
  if (!clientId || !clientSecret) throw new Error('Provider credentials are missing.');
  return { clientId, clientSecret };
}

export async function beginLink({ sub, provider, flow, state, expiresAt, redirectUri, verifier }) {
  await db.send(new TransactWriteCommand({
    TransactItems: [
      {
        Put: {
          ...table(),
          Item: { ...stateKey(state), sub, provider, flow, expiresAt, redirectUri, verifier },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
      {
        Update: {
          ...table(),
          Key: linkKey(sub, provider),
          UpdateExpression: 'SET pendingFlow = :flow',
          ExpressionAttributeValues: { ':flow': flow },
        },
      },
    ],
  }));
}

export async function takeState(state, provider, now) {
  const result = await db.send(new DeleteCommand({
    ...table(),
    Key: stateKey(state),
    ConditionExpression: 'provider = :provider AND expiresAt > :now',
    ExpressionAttributeValues: { ':provider': provider, ':now': now },
    ReturnValues: 'ALL_OLD',
  }));
  return result.Attributes;
}

export async function saveReceipt(receipt, { sub, provider, flow, expiresAt }, tokens) {
  await db.send(new PutCommand({
    ...table(),
    Item: { ...receiptKey(receipt), sub, provider, flow, expiresAt, tokens },
    ConditionExpression: 'attribute_not_exists(pk)',
  }));
}

export async function completeLink(sub, provider, receipt, now) {
  const { Item: pending } = await db.send(new GetCommand({
    ...table(),
    Key: receiptKey(receipt),
    ConsistentRead: true,
  }));
  if (pending?.sub !== sub || pending.provider !== provider || pending.expiresAt <= now) return false;

  await db.send(new TransactWriteCommand({
    TransactItems: [
      {
        Delete: {
          ...table(),
          Key: receiptKey(receipt),
          ConditionExpression: 'attribute_exists(pk)',
        },
      },
      {
        Update: {
          ...table(),
          Key: linkKey(sub, provider),
          ConditionExpression: 'pendingFlow = :flow',
          UpdateExpression: 'SET tokens = :tokens, revision = :flow REMOVE pendingFlow, refreshOwner, refreshUntil',
          ExpressionAttributeValues: { ':tokens': pending.tokens, ':flow': pending.flow },
        },
      },
    ],
  }));
  return true;
}

export async function findLink(sub, provider) {
  const { Item } = await db.send(new GetCommand({
    ...table(),
    Key: linkKey(sub, provider),
    ConsistentRead: true,
  }));
  return Item;
}

export async function disconnect(sub, provider) {
  await db.send(new DeleteCommand({ ...table(), Key: linkKey(sub, provider) }));
}

export async function acquireRefresh(sub, provider, revision, owner, now) {
  await db.send(new UpdateCommand({
    ...table(),
    Key: linkKey(sub, provider),
    ConditionExpression: 'revision = :revision AND (attribute_not_exists(refreshUntil) OR refreshUntil < :now)',
    UpdateExpression: 'SET refreshOwner = :owner, refreshUntil = :until',
    ExpressionAttributeValues: {
      ':revision': revision, ':owner': owner, ':now': now, ':until': now + 25,
    },
  }));
}

export async function finishRefresh(sub, provider, owner, update) {
  const expression = update === undefined
    ? 'REMOVE refreshOwner, refreshUntil'
    : update === null
      ? 'REMOVE tokens, revision, refreshOwner, refreshUntil'
      : 'SET tokens = :tokens, revision = :owner REMOVE refreshOwner, refreshUntil';
  await db.send(new UpdateCommand({
    ...table(),
    Key: linkKey(sub, provider),
    ConditionExpression: 'refreshOwner = :owner',
    UpdateExpression: expression,
    ExpressionAttributeValues: update ? { ':owner': owner, ':tokens': update } : { ':owner': owner },
  }));
}

export function conditionFailed(error) {
  return error.name === 'ConditionalCheckFailedException'
    || error.CancellationReasons?.some(reason => reason.Code === 'ConditionalCheckFailed');
}
