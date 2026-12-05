"""Runs the real yt-dlp + FFmpeg pipeline against a local file server.

The network guard is installed by main(), so run() is called directly here;
the guard itself is checked separately below.
"""
import argparse
import contextlib
import functools
import http.server
import io
import json
import os
import subprocess
import sys
import tempfile
import threading

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'python'))
import downloader  # noqa: E402


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def call(fn, *args):
    buffer = io.StringIO()
    with contextlib.redirect_stdout(buffer):
        fn(*args)
    return [json.loads(line) for line in buffer.getvalue().splitlines() if line.startswith('{')]


with tempfile.TemporaryDirectory() as root:
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=15',
                    '-f', 'lavfi', '-i', 'sine=duration=2', '-pix_fmt', 'yuv420p', '-shortest',
                    os.path.join(root, 'clip.mp4')], check=True)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=root))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/clip.mp4'
    os.environ.pop('http_proxy', None)
    os.environ.pop('HTTP_PROXY', None)
    os.environ['no_proxy'] = '127.0.0.1'

    for mode, fmt in [('video', 'mp3'), ('audio', 'mp3'), ('audio', 'm4a'), ('audio', 'opus'), ('audio', 'wav')]:
        out = tempfile.mkdtemp(dir=root)
        args = argparse.Namespace(mode=mode, url=url, out=out, max_mb=64, quality=720, audio_format=fmt)
        events = call(downloader.run, args)
        assert events[-1]['type'] == 'done', (mode, fmt, events)
        print('ok', mode, fmt if mode == 'audio' else 'mp4', events[-1]['size'])

    # The guard must refuse loopback when used through the command line entry point.
    events = call(downloader.main, ['info', '--', url])
    assert events[-1] == {'type': 'error', 'code': 'INVALID_URL'}, events
    server.shutdown()
print('ALL OK')
