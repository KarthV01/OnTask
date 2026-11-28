import hmac
import json
import logging
import os
import re

from agent import generate_text


def response(status, **body):
    return {
        'statusCode': status,
        'headers': {'content-type': 'application/json', 'cache-control': 'no-store'},
        'body': json.dumps(body),
    }


def handler(event, _context):
    if event.get('requestContext', {}).get('http', {}).get('method') != 'POST':
        return response(405, error='Use POST.')

    token = os.environ.get('ONTASK_AGENT_TOKEN', '')
    authorization = (event.get('headers') or {}).get('authorization', '')
    if not token or not hmac.compare_digest(authorization.encode(), f'Bearer {token}'.encode()):
        return response(401, error='Unauthorized.')

    body = event.get('body')
    if event.get('isBase64Encoded') or not isinstance(body, str) or len(body) > 1024:
        return response(400, error='Invalid request body.')
    try:
        payload = json.loads(body)
    except ValueError:
        return response(400, error='Invalid JSON.')
    if not isinstance(payload, dict) or payload.get('hardCheck') != 'failed':
        return response(400, error='An explicit hard-check failure is required.')

    hostname = payload.get('hostname')
    if not isinstance(hostname, str) or len(hostname) > 253 or not re.fullmatch(r'[a-z0-9.\-:\[\]]+', hostname):
        return response(400, error='Invalid hostname.')

    try:
        result = generate_text(
            f'A browser productivity hard check failed for hostname {hostname}. '
            'Give a brief assessment of whether the site is likely to be distracting. '
            'Say when the hostname alone is insufficient.',
            timeout=23,
        )
    except RuntimeError as error:
        logging.getLogger(__name__).error('Agent request failed: %s', error)
        return response(502, error='Agent request failed.')

    return response(200, result=result)
