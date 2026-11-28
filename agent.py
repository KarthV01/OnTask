import argparse
import json
import os
import re
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from dotenv import load_dotenv


def generate_text(prompt: str, *, timeout: float = 60) -> str:
    """Send a prompt to the model configured for OnTask."""
    load_dotenv(Path(__file__).with_name('.env'))
    token = os.environ.get('AWS_BEARER_TOKEN_BEDROCK', '').strip()
    model = os.environ.get('BEDROCK_MODEL_ID', '').strip()
    region = os.environ.get('AWS_REGION', 'us-east-1').strip()

    if not token or not model:
        raise RuntimeError('Set AWS_BEARER_TOKEN_BEDROCK and BEDROCK_MODEL_ID in .env.')
    if not re.fullmatch(r'[a-z]{2}(?:-[a-z]+)+-\d+', region):
        raise RuntimeError('AWS_REGION must be an AWS region code, such as us-east-1.')

    request = Request(
        f'https://bedrock-runtime.{region}.amazonaws.com/openai/v1/chat/completions',
        data=json.dumps({
            'model': model,
            'messages': [{'role': 'user', 'content': prompt}],
        }).encode('utf-8'),
        headers={'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'},
        method='POST',
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            result = json.load(response)
    except HTTPError as error:
        raise RuntimeError(f'Bedrock request failed (HTTP {error.code}).') from error
    except (URLError, TimeoutError) as error:
        raise RuntimeError('Could not reach Bedrock.') from error
    except ValueError as error:
        raise RuntimeError('Bedrock returned invalid JSON.') from error

    try:
        content = result['choices'][0]['message']['content']
    except (KeyError, IndexError, TypeError):
        content = None
    if not isinstance(content, str) or not content.strip():
        raise RuntimeError('Bedrock returned no text.')
    return content


def main() -> int:
    parser = argparse.ArgumentParser(description='Send a prompt to the configured Bedrock model.')
    parser.add_argument('prompt', nargs='+', help='Prompt to send to the model')
    args = parser.parse_args()
    try:
        print(generate_text(' '.join(args.prompt)))
    except RuntimeError as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
