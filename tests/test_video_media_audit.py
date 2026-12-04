"""Host-only tests; independent actual FFmpeg smoke is separately recorded."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from video_media_audit import audit_cfr_pair, timestamps


def video(values):
    return {'streams': [{'width': 160, 'height': 96, 'time_base': '1/15360'}],
            'frames': [{'best_effort_timestamp_time': str(v)} for v in values]}


def audio(start=0):
    return {'streams': [{'sample_rate': '48000'}],
            'frames': [{'best_effort_timestamp_time': str(start + i / 30), 'nb_samples': 1600}
                       for i in range(3)]}


class MediaAuditTests(unittest.TestCase):
    def setUp(self):
        self.good = video([0, 1/30, 2/30])

    def test_complete(self):
        with patch('video_media_audit.probe', side_effect=[self.good, self.good, audio(), audio()]):
            result = audit_cfr_pair('source', 'output', 3)
        self.assertTrue(result['passed'])
        self.assertEqual(result['outputVideo']['decodedFrames'], 3)
        self.assertEqual(result['maxTimelineDifferenceSeconds'], 0)

    def test_truncated(self):
        with patch('video_media_audit.probe', side_effect=[self.good, video([0, 1/30])]):
            with self.assertRaisesRegex(ValueError, 'frame count'):
                audit_cfr_pair('source', 'output', 3)

    def test_wrong_cadence(self):
        with patch('video_media_audit.probe', side_effect=[self.good, video([0, .02, .08])]):
            with self.assertRaisesRegex(ValueError, 'Not CFR'):
                audit_cfr_pair('source', 'output', 3)

    def test_audio_missing(self):
        with patch('video_media_audit.probe', side_effect=[self.good, self.good, audio(), {'streams': []}]):
            with self.assertRaisesRegex(ValueError, 'audio presence'):
                audit_cfr_pair('source', 'output', 3)

    def test_audio_offset(self):
        with patch('video_media_audit.probe', side_effect=[self.good, self.good, audio(), audio(.2)]):
            with self.assertRaisesRegex(ValueError, 'startRelativeToVideo'):
                audit_cfr_pair('source', 'output', 3)

    def test_duplicate_pts(self):
        with self.assertRaisesRegex(ValueError, 'strictly increasing'):
            timestamps([{'best_effort_timestamp_time': '0'}] * 2)


if __name__ == '__main__':
    unittest.main()
