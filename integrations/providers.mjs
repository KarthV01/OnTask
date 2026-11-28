import { setTimeout as delay } from 'node:timers/promises';

const notionVersion = '2026-03-11';
const pageLimit = 5;
const pageSize = 50;

export const providers = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    params: {
      scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
      access_type: 'offline',
      prompt: 'consent',
    },
  },
  notion: {
    authorize: 'https://api.notion.com/v1/oauth/authorize',
    token: 'https://api.notion.com/v1/oauth/token',
    params: { owner: 'user' },
  },
};

export class ProviderError extends Error {
  constructor(status, invalidGrant = false, retryAfter = null) {
    super('The integration provider could not complete the request.');
    this.status = status;
    this.invalidGrant = invalidGrant;
    this.retryAfter = retryAfter;
  }
}

async function providerRequest(url, options, signal) {
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const retryAfter = response.headers.get('Retry-After');
    throw new ProviderError(response.status, body.error === 'invalid_grant' || body.code === 'invalid_grant', retryAfter);
  }
  return response.json();
}

export async function fetchTokens(provider, { clientId, clientSecret }, fields, signal) {
  const params = provider === 'google'
    ? { body: new URLSearchParams({ ...fields, client_id: clientId, client_secret: clientSecret }) }
    : {
      headers: {
        Authorization: 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64'),
        'Content-Type': 'application/json',
        'Notion-Version': notionVersion,
      },
      body: JSON.stringify(fields),
    };
  const tokens = await providerRequest(providers[provider].token, { method: 'POST', ...params }, signal);
  if (typeof tokens.access_token !== 'string' || !tokens.access_token) {
    throw new ProviderError(502);
  }
  return tokens;
}

function deadline(value) {
  // Preserve date-only deadlines for the local task model to interpret in the user's time zone.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return value;
  const timestamp = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

async function googleTasks(accessToken, signal) {
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  const now = Date.now();
  url.search = new URLSearchParams({
    timeMin: new Date(now).toISOString(),
    timeMax: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(pageSize),
    fields: 'nextPageToken,items(id,status,summary,start(date,dateTime))',
  });
  const tasks = [];
  for (let page = 0; page < pageLimit; page++) {
    const data = await providerRequest(url, { headers: { Authorization: 'Bearer ' + accessToken } }, signal);
    for (const event of data.items ?? []) {
      const title = event.summary?.trim();
      if (!title || !event.id || event.status === 'cancelled') continue;
      tasks.push({
        id: 'google:' + event.id,
        title,
        deadline: deadline(event.start?.dateTime ?? event.start?.date),
      });
    }
    if (!data.nextPageToken) break;
    url.searchParams.set('pageToken', data.nextPageToken);
  }
  return tasks;
}

const dueFields = ['due', 'due date', 'deadline', 'date'];
const doneFields = ['done', 'completed', 'complete'];
const closedStatuses = new Set(['done', 'complete', 'completed', 'canceled', 'cancelled', 'archived']);

function taskColumns(source) {
  const columns = Object.entries(source.properties ?? {});
  const named = (name, types) => columns.find(([key, value]) => key.trim().toLowerCase() === name && types.includes(value.type));
  const title = columns.find(([, value]) => value.type === 'title')?.[0];
  const due = dueFields.map(name => named(name, ['date'])).find(Boolean)?.[0];
  const status = named('status', ['status', 'select'])?.[0];
  const done = doneFields.map(name => named(name, ['checkbox'])).find(Boolean)?.[0];
  if (!title || ((!due || due.trim().toLowerCase() === 'date') && !status && !done)) return;
  return { title, due, status, done };
}

function notionTask(page, columns) {
  if (page.object !== 'page' || page.in_trash || page.archived || !page.id || !page.properties) return;
  const due = page.properties[columns.due]?.date;
  const status = page.properties[columns.status];
  const statusName = status?.status?.name ?? status?.select?.name;
  if (page.properties[columns.done]?.checkbox || closedStatuses.has(statusName?.trim().toLowerCase())) return;
  const titleProperty = page.properties[columns.title];
  const title = titleProperty?.title?.map(part => part.plain_text ?? '').join('').trim();
  if (!title) return;
  return {
    id: 'notion:' + page.id,
    title,
    deadline: deadline(due?.end ?? due?.start),
  };
}

async function notionTasks(accessToken, signal) {
  const headers = {
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json',
    'Notion-Version': notionVersion,
  };
  const post = async (url, body) => {
    const options = { method: 'POST', headers, body: JSON.stringify(body) };
    try {
      return await providerRequest(url, options, signal);
    } catch (error) {
      const retryAfter = Number(error.retryAfter ?? 1);
      if (error.status !== 429 || !Number.isFinite(retryAfter) || retryAfter < 0 || retryAfter > 3) throw error;
      await delay(retryAfter * 1000, undefined, { signal });
      return providerRequest(url, options, signal);
    }
  };
  const search = await post('https://api.notion.com/v1/search', {
    filter: { property: 'object', value: 'data_source' },
    sort: { direction: 'descending', timestamp: 'last_edited_time' },
    page_size: pageSize,
  });
  const sources = (search.results ?? []).flatMap(source => {
    if (source.object !== 'data_source' || source.in_trash || !source.id) return [];
    const columns = taskColumns(source);
    return columns ? [{ id: source.id, columns }] : [];
  }).slice(0, pageLimit);
  const tasks = new Map();
  for (const { id, columns } of sources) {
    const query = new URL('https://api.notion.com/v1/data_sources/' + encodeURIComponent(id) + '/query');
    for (const column of Object.values(columns)) {
      if (column) query.searchParams.append('filter_properties', column);
    }
    let cursor;
    for (let page = 0; page < 2; page++) {
      const data = await post(query, {
        result_type: 'page',
        sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
        page_size: pageSize,
        start_cursor: cursor,
      });
      for (const entry of data.results ?? []) {
        const task = notionTask(entry, columns);
        if (task) tasks.set(task.id, task);
      }
      if (!data.has_more || !data.next_cursor) break;
      cursor = data.next_cursor;
    }
  }
  return [...tasks.values()];
}

export function fetchTasks(provider, accessToken, signal) {
  return provider === 'google' ? googleTasks(accessToken, signal) : notionTasks(accessToken, signal);
}
