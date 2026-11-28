import json
import os
import unittest
from unittest.mock import Mock, patch

from botocore.exceptions import ClientError

from classifier.handler import handler


class ClassifierTests(unittest.TestCase):
    def setUp(self):
        self.context = {
            'current_task': 'Study computer architecture',
            'deadline_hours': 18,
            'page_category': 'reference',
            'page_title': 'Cache coherence',
            'strictness': 'medium',
        }
        self.event = {
            'body': json.dumps(self.context),
            'requestContext': {'authorizer': {'jwt': {'claims': {
                'sub': 'user-a', 'token_use': 'access',
            }}}},
        }
        self.dynamodb = Mock()
        self.bedrock = Mock()
        clients = {'dynamodb': self.dynamodb, 'bedrock-runtime': self.bedrock}
        self.enterContext(patch('classifier.handler.aws_client', side_effect=clients.__getitem__))
        self.enterContext(patch.dict(os.environ, {
            'BEDROCK_MODEL_ARN': 'model-arn',
            'CLASSIFIER_RATE_TABLE': 'rate-table',
            'CLASSIFIER_REQUESTS_PER_MINUTE': '12',
        }))

    def model_returns(self, verdict):
        self.bedrock.converse.return_value = {
            'stopReason': 'end_turn',
            'output': {'message': {'content': [{'text': json.dumps(verdict)}]}},
        }

    def test_returns_valid_verdict_and_sends_only_classification_context(self):
        verdict = {'decision': 'ALLOW', 'confidence': 0.92, 'reason': 'The topic supports the task.'}
        self.model_returns(verdict)

        actual = handler(self.event, None)

        self.assertEqual(actual['statusCode'], 200)
        self.assertEqual(json.loads(actual['body']), verdict)
        call = self.bedrock.converse.call_args.kwargs
        self.assertEqual(call['modelId'], 'model-arn')
        self.assertEqual(json.loads(call['messages'][0]['content'][0]['text']), self.context)
        self.assertNotIn('user-a', str(self.dynamodb.update_item.call_args.kwargs['Key']))

    def test_requires_access_token_claims(self):
        self.event['requestContext']['authorizer']['jwt']['claims']['token_use'] = 'id'

        self.assertEqual(handler(self.event, None)['statusCode'], 401)
        self.dynamodb.update_item.assert_not_called()
        self.bedrock.converse.assert_not_called()

    def test_luna_profile_requests_strict_schema_and_disables_reasoning(self):
        profile = 'arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.openai.gpt-6-luna'
        self.model_returns({'decision': 'UNCERTAIN', 'confidence': 0.4, 'reason': 'The title is ambiguous.'})

        with patch.dict(os.environ, {'BEDROCK_MODEL_ARN': profile}):
            self.assertEqual(handler(self.event, None)['statusCode'], 200)

        call = self.bedrock.converse.call_args.kwargs
        self.assertEqual(call['modelId'], profile)
        self.assertEqual(call['inferenceConfig'], {'maxTokens': 200})
        self.assertEqual(call['additionalModelRequestFields']['reasoning'], {'effort': 'none'})
        self.assertIs(call['additionalModelRequestFields']['text']['format']['strict'], True)
        output = call['outputConfig']['textFormat']
        self.assertEqual(output['type'], 'json_schema')
        schema = json.loads(output['structure']['jsonSchema']['schema'])
        self.assertEqual(schema['required'], ['decision', 'confidence', 'reason'])
        self.assertEqual(schema['properties']['decision']['enum'], ['ALLOW', 'BLOCK', 'UNCERTAIN'])
        self.assertIs(schema['additionalProperties'], False)

    def test_rejects_additional_fields_before_invoking_dependencies(self):
        self.event['body'] = json.dumps({**self.context, 'page_url': 'https://example.com/'})

        self.assertEqual(handler(self.event, None)['statusCode'], 400)
        self.dynamodb.update_item.assert_not_called()
        self.bedrock.converse.assert_not_called()

    def test_quota_exceeded_returns_rate_limit_without_model_invocation(self):
        self.dynamodb.update_item.side_effect = ClientError(
            {'Error': {'Code': 'ConditionalCheckFailedException'}}, 'UpdateItem',
        )

        actual = handler(self.event, None)

        self.assertEqual(actual['statusCode'], 429)
        self.assertIn('retry-after', actual['headers'])
        self.bedrock.converse.assert_not_called()

    def test_rejects_model_output_with_invalid_confidence(self):
        for confidence in (float('nan'), True, 1.01):
            with self.subTest(confidence=confidence):
                self.model_returns({'decision': 'BLOCK', 'confidence': confidence, 'reason': 'Distraction.'})

                with self.assertLogs('classifier.handler', level='WARNING') as logs:
                    actual = handler(self.event, None)

                self.assertEqual(actual['statusCode'], 502)
                self.assertEqual(logs.output, ['WARNING:classifier.handler:Classification failed'])
