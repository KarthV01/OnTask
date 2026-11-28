import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { handler } from './handler.mjs';
import { fetchTasks } from './providers.mjs';

const domainName = 'test.execute-api.us-east-1.amazonaws.com';
const extensionRedirect = 'https://' + 'a'.repeat(32) + '.chromiumapp.org/integration';

function request(routeKey, { sub, provider = 'google', queryStringParameters, body } = {}) {
  return {
    routeKey,
    pathParameters: { provider },
    requestContext: { domainName, authorizer: sub && { jwt: { claims: { sub, token_use: 'access' } } } },
    queryStringParameters,
    body: body && JSON.stringify(body),
  };
}

test('provider linking consumes state once and binds the receipt to its originating account and flow', async t => {
  process.env.INTEGRATIONS_EXTENSION_REDIRECT = extensionRedirect;
  const records = new Map();
  const mockDynamo = t.mock.method(DynamoDBDocumentClient.prototype, 'send', async ({ input }) => {
    if (input.TransactItems) {
      for (const write of input.TransactItems) {
        if (write.Put) records.set(write.Put.Item.pk, write.Put.Item);
        if (!write.Update) continue;
        const update = write.Update;
        const current = records.get(update.Key.pk) ?? {};
        if (update.ConditionExpression) {
          assert.equal(update.ConditionExpression, 'pendingFlow = :flow');
          assert.equal(current.pendingFlow, update.ExpressionAttributeValues[':flow']);
          records.set(update.Key.pk, { tokens: update.ExpressionAttributeValues[':tokens'] });
        } else {
          records.set(update.Key.pk, { pendingFlow: update.ExpressionAttributeValues[':flow'] });
        }
      }
      if (input.TransactItems[0].Delete) records.delete(input.TransactItems[0].Delete.Key.pk);
      return {};
    }
    if (input.Item) {
      records.set(input.Item.pk, input.Item);
      return {};
    }
    const item = records.get(input.Key.pk);
    if (!input.ReturnValues) return { Item: item };
    assert.equal(input.ConditionExpression, 'provider = :provider AND expiresAt > :now');
    if (item?.provider !== input.ExpressionAttributeValues[':provider']) {
      throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' });
    }
    records.delete(input.Key.pk);
    return { Attributes: item };
  });
  t.mock.method(SecretsManagerClient.prototype, 'send', async () => ({
    SecretString: JSON.stringify({ googleClientId: 'google-id', googleClientSecret: 'secret' }),
  }));

  const connectRoute = 'POST /integrations/{provider}/connect';
  const callbackRoute = 'GET /integrations/{provider}/callback';
  const completeRoute = 'POST /integrations/{provider}/complete';
  assert.equal((await handler(request(connectRoute))).statusCode, 401);
  assert.equal(mockDynamo.mock.callCount(), 0);

  const start = await handler(request(connectRoute, { sub: 'alice' }));
  assert.equal(start.statusCode, 200);
  const authorize = new URL(JSON.parse(start.body).authorizationUrl);
  const state = authorize.searchParams.get('state');
  const callback = authorize.searchParams.get('redirect_uri');
  assert.equal(callback, 'https://' + domainName + '/integrations/google/callback');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');

  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(body.get('redirect_uri'), callback);
    const challenge = createHash('sha256').update(body.get('code_verifier')).digest('base64url');
    assert.equal(challenge, authorize.searchParams.get('code_challenge'));
    return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
  });
  const callbackInput = { queryStringParameters: { state, code: 'provider-code' } };
  assert.equal((await handler(request(callbackRoute, { ...callbackInput, provider: 'notion' }))).statusCode, 400);
  const returned = await handler(request(callbackRoute, callbackInput));
  assert.equal(returned.statusCode, 303);
  const location = new URL(returned.headers.Location);
  assert.equal(location.origin + location.pathname, extensionRedirect);
  assert.equal((await handler(request(callbackRoute, callbackInput))).statusCode, 400);

  const body = { receipt: location.searchParams.get('receipt') };
  assert.equal((await handler(request(completeRoute, { sub: 'bob', body }))).statusCode, 409);
  assert.equal((await handler(request(completeRoute, { sub: 'alice', body }))).statusCode, 200);
  assert.equal((await handler(request(completeRoute, { sub: 'alice', body }))).statusCode, 409);
  assert.equal(JSON.parse((await handler(request('GET /integrations', { sub: 'alice' }))).body).google, true);
  assert.equal(JSON.parse((await handler(request('GET /integrations', { sub: 'bob' }))).body).google, false);
});

test('Calendar import omits canceled events and preserves date-only deadlines', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events');
    assert.equal(url.searchParams.get('fields'), 'nextPageToken,items(id,status,summary,start(date,dateTime))');
    return Response.json({ items: [
      { id: 'one', summary: ' Plan ', start: { date: '2026-12-01' } },
      { id: 'two', summary: 'Skip', status: 'cancelled' },
    ] });
  });
  assert.deepEqual(await fetchTasks('google', 'token'), [
    { id: 'google:one', title: 'Plan', deadline: '2026-12-01' },
  ]);
});

test('Notion imports only shared task-source rows and requests the task columns', async t => {
  t.mock.method(globalThis, 'fetch', async (input, { body, headers }) => {
    const url = new URL(input);
    assert.equal(headers['Notion-Version'], '2026-03-11');
    if (url.pathname === '/v1/search') {
      assert.equal(JSON.parse(body).filter.value, 'data_source');
      return Response.json({ results: [
        { object: 'data_source', id: 'notes', properties: { Name: { type: 'title' }, Date: { type: 'date' } } },
        { object: 'data_source', id: 'tasks', properties: {
          Name: { type: 'title' }, 'Due date': { type: 'date' }, Status: { type: 'status' }, Memo: { type: 'rich_text' },
        } },
      ] });
    }
    assert.equal(url.pathname, '/v1/data_sources/tasks/query');
    assert.deepEqual(url.searchParams.getAll('filter_properties'), ['Name', 'Due date', 'Status']);
    const row = (id, status) => ({
      object: 'page',
      id,
      properties: {
        Name: { title: [{ plain_text: 'Draft' }, { plain_text: ' summary' }] },
        'Due date': { date: { start: '2026-12-01T12:00:00-05:00' } },
        Status: { status: { name: status } },
      },
    });
    return Response.json({ results: [row('open', 'In progress'), row('finished', 'Done')] });
  });
  assert.deepEqual(await fetchTasks('notion', 'token'), [
    { id: 'notion:open', title: 'Draft summary', deadline: '2026-12-01T17:00:00.000Z' },
  ]);
});
