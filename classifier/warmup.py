import argparse
import json
import sys

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from .handler import classify


def main():
    parser = argparse.ArgumentParser(description='Warm the Luna verdict schema using synthetic context.')
    parser.add_argument('model_arn', help='GPT-6 Luna system inference profile ARN')
    args = parser.parse_args()
    arn_parts = args.model_arn.split(':', 5)
    if len(arn_parts) != 6 or arn_parts[2] != 'bedrock' or not arn_parts[5].endswith('openai.gpt-6-luna'):
        parser.error('Provide a GPT-6 Luna Bedrock inference profile ARN.')

    context = {
        'current_task': 'Study geography',
        'deadline_hours': 24,
        'page_category': 'reference',
        'page_title': 'World atlas',
        'strictness': 'medium',
    }
    try:
        bedrock = boto3.client('bedrock-runtime', region_name=arn_parts[3], config=Config(
            connect_timeout=5,
            read_timeout=180,
            retries={'total_max_attempts': 1},
        ))
        print(json.dumps(classify(context, args.model_arn, bedrock)))
    except ClientError as error:
        print(f'Warm-up failed ({error.response["Error"]["Code"]}).', file=sys.stderr)
        return 1
    except (BotoCoreError, KeyError, RecursionError, TypeError, ValueError):
        print('Warm-up failed.', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
