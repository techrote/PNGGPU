"""Independent decoded-timestamp audit for the bounded legacy CFR exporter.

Does not establish source-to-output pixel identity, VFR export, or GPU speed.
"""
import argparse
import json
import math
import subprocess


def require(condition, message):
    if not condition:
        raise ValueError(message)


def probe(path, selector):
    entries = ('stream=width,height,sample_rate,time_base:'
               'frame=best_effort_timestamp_time,nb_samples')
    command = ['ffprobe', '-v', 'error', '-select_streams', selector,
               '-show_streams', '-show_frames', '-show_entries', entries,
               '-of', 'json', str(path)]
    result = subprocess.run(command, capture_output=True, text=True,
                            timeout=40, check=True)
    require(not result.stderr.strip(), f'Decoder reported an error: {result.stderr[:1000]}')
    return json.loads(result.stdout)


def timestamps(frames):
    result = [float(f['best_effort_timestamp_time']) for f in frames]
    require(all(math.isfinite(t) for t in result), 'Non-finite presentation timestamp')
    require(all(b > a for a, b in zip(result, result[1:])),
            'Decoded presentation timestamps are not strictly increasing')
    return result


def video_timing(path, count, fps):
    data = probe(path, 'v:0')
    require(len(data.get('streams', [])) == 1, 'Expected one selected video stream')
    stream = data['streams'][0]
    pts = timestamps(data.get('frames', []))
    require(len(pts) == count, f'Decoded video frame count {len(pts)} != {count}')
    relative = [t - pts[0] for t in pts]
    cadence_error = max(abs(t - i / fps) for i, t in enumerate(relative))
    require(cadence_error <= .001, f'Not CFR within 1 ms: error {cadence_error:.6f}s')
    return {'decodedFrames': count, 'firstPts': pts[0], 'lastPts': pts[-1],
            'relativePts': relative, 'maxCfrErrorSeconds': cadence_error,
            'width': stream['width'], 'height': stream['height'],
            'timeBase': stream['time_base']}


def audio_timing(path, video_start):
    data = probe(path, 'a:0')
    streams, frames = data.get('streams', []), data.get('frames', [])
    if not streams:
        require(not frames, 'Audio frames without a selected audio stream')
        return None
    require(len(streams) == 1 and bool(frames), 'Audio stream has no decoded frames')
    rate = int(streams[0]['sample_rate'])
    require(0 < rate <= 384000, 'Unsupported audio sample rate')
    pts = timestamps(frames)
    lengths = [int(f['nb_samples']) / rate for f in frames]
    require(all(n > 0 for n in lengths), 'Invalid decoded audio frame length')
    gaps = [b - (a + n) for a, n, b in zip(pts, lengths, pts[1:])]
    return {'decodedFrames': len(pts), 'sampleRate': rate,
            'startRelativeToVideo': pts[0] - video_start,
            'endRelativeToVideo': pts[-1] + lengths[-1] - video_start,
            'maxAbsInternalGapSeconds': max(map(abs, gaps), default=0),
            'decodedSampleDurationSeconds': sum(lengths)}


def audit_cfr_pair(source, output, count, fps=30):
    require(type(count) is int and 1 <= count <= 720, 'Expected 1–720 video frames')
    require(fps == 30, 'This verifier is restricted to the legacy 30 FPS campaign')
    src, dst = video_timing(source, count, fps), video_timing(output, count, fps)
    error = max(abs(a - b) for a, b in zip(src['relativePts'], dst['relativePts']))
    require(error <= .001, 'Source and output presentation timelines differ by over 1 ms')
    sa, da = audio_timing(source, src['firstPts']), audio_timing(output, dst['firstPts'])
    require((sa is None) == (da is None), 'Selected audio presence differs')
    if sa is not None:
        for key in ('startRelativeToVideo', 'endRelativeToVideo'):
            require(abs(sa[key] - da[key]) < .15, f'Decoded audio {key} differs by 150 ms or more')
        require(abs(da['endRelativeToVideo'] - count / fps) < .15,
                'Decoded output audio end is not aligned with nominal video end')
    return {'schema': 'pnggpu-decoded-cfr-audit-v1', 'passed': True,
            'sourceVideo': src, 'outputVideo': dst, 'sourceAudio': sa,
            'outputAudio': da, 'maxTimelineDifferenceSeconds': error,
            'scope': 'Decoded frame count and normalized PTS, selected audio coverage. '
                     'Not a VFR exporter, pixel identity test, or sample-exact audio comparison.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source')
    parser.add_argument('output')
    parser.add_argument('frames', type=int)
    args = parser.parse_args()
    print(json.dumps(audit_cfr_pair(args.source, args.output, args.frames), indent=2))


if __name__ == '__main__':
    main()
