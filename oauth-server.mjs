import { createServer } from 'node:http';
import { loadEnvFile } from 'node:process';
import { createOAuthHandler } from './oauth.mjs';

try {
  loadEnvFile(new URL('./.env', import.meta.url));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const origin = process.env.OAUTH_ORIGIN || 'http://localhost:3000';
const port = Number(process.env.OAUTH_PORT || new URL(origin).port || 3000);
const handleOAuth = createOAuthHandler({
  origin,
  // The local scaffold verifies the exchange and then discards the tokens.
  onAuthorized: async () => {},
});

createServer(async (req, res) => {
  try {
    if (await handleOAuth(req, res)) return;
    if (req.method === 'GET' && req.url === '/auth/complete') {
      res.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
      }).end('Authorization callback complete. You can close this tab.');
      return;
    }
    res.writeHead(404).end();
  } catch {
    res.writeHead(400).end('Invalid request.');
  }
}).listen(port, 'localhost', () => console.log('OAuth scaffold listening on port ' + port));
