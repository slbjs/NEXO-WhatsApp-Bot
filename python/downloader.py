#!/usr/bin/env python3
"""yt-dlp download service. Prints one JSON object per line on stdout.

Usage: downloader.py {info|formats|video|audio} --max-mb N [--out DIR] [--quality 720] [--audio-format mp3] -- URL
"""
import argparse
import ipaddress
import json
import os
import shutil
import socket
import sys

# ---- Network guard: refuse every non-public address, including after redirects. ----
_real_getaddrinfo = socket.getaddrinfo


def is_public(address):
    ip = ipaddress.ip_address(address.split('%')[0])
    mapped = getattr(ip, 'ipv4_mapped', None)
    ip = mapped or ip
    return ip.is_global and not ip.is_multicast


def guarded_getaddrinfo(host, port, *args, **kwargs):
    results = _real_getaddrinfo(host, port, *args, **kwargs)
    if not all(is_public(r[4][0]) for r in results):
        raise OSError('blocked: non-public network address')
    return results


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


ERRORS = [
    ('blocked: non-public', 'INVALID_URL'),
    ('unsupported url', 'UNSUPPORTED'),
    ('private', 'PRIVATE'),
    ('sign in', 'PRIVATE'),
    ('login required', 'PRIVATE'),
    ('log in', 'PRIVATE'),
    ('drm', 'DRM'),
    ('429', 'RATE_LIMIT'),
    ('rate-limit', 'RATE_LIMIT'),
    ('rate limit', 'RATE_LIMIT'),
    ('ffmpeg', 'FFMPEG'),
    ('unavailable', 'UNAVAILABLE'),
    ('not available', 'UNAVAILABLE'),
    ('404', 'UNAVAILABLE'),
    ('too large', 'TOO_LARGE'),
    ('timed out', 'NETWORK'),
    ('connection', 'NETWORK'),
    ('unable to download', 'NETWORK'),
    ('resolve', 'NETWORK'),
]


def classify(message):
    lower = message.lower()
    return next((code for needle, code in ERRORS if needle in lower), 'UNKNOWN')


class TooLarge(Exception):
    pass


class Quiet:
    def debug(self, _): pass
    def info(self, _): pass
    def warning(self, _): pass
    def error(self, message): print(message, file=sys.stderr)


def summary(info):
    size = info.get('filesize') or info.get('filesize_approx')
    if not size and info.get('requested_formats'):
        size = sum((f.get('filesize') or f.get('filesize_approx') or 0) for f in info['requested_formats'])
    return {
        'title': info.get('title') or 'Untitled',
        'duration': info.get('duration'),
        'size': size or None,
        'thumbnail': info.get('thumbnail'),
        'uploader': info.get('uploader'),
        'url': info.get('webpage_url'),
        'heights': sorted({f['height'] for f in info.get('formats') or [] if f.get('height') and f.get('vcodec') != 'none'}),
    }


def build_options(args):
    limit = args.max_mb * 1024 * 1024

    def progress(status):
        done = status.get('downloaded_bytes') or 0
        if done > limit:
            raise TooLarge('file too large')
        total = status.get('total_bytes') or status.get('total_bytes_estimate')
        if status.get('status') == 'downloading' and total:
            percent = int(done * 100 / total)
            if percent >= progress.next:
                progress.next = percent - percent % 25 + 25
                emit(type='progress', percent=min(percent, 100))

    progress.next = 25
    options = {
        'quiet': True,
        'no_warnings': True,
        'logger': Quiet(),
        'noplaylist': True,
        'playlist_items': '1',
        'socket_timeout': 30,
        'retries': 3,
        'max_filesize': limit,
        'cachedir': False,
        # YouTube needs a JavaScript runtime (with the yt-dlp-ejs package) to solve player challenges.
        'js_runtimes': {'node': {}, 'deno': {}},
        'restrictfilenames': True,
        'enable_file_urls': False,
        # Native HLS keeps traffic inside this process, so the network guard applies.
        'hls_prefer_native': True,
        'external_downloader': {'default': 'native'},
        'progress_hooks': [progress],
    }
    if args.mode in ('video', 'audio'):
        options['paths'] = {'home': args.out, 'temp': args.out}
        options['outtmpl'] = {'default': 'media.%(ext)s'}
        options['writethumbnail'] = True
        post = []
        if args.mode == 'video':
            options['format'] = 'bv*+ba/b'
            options['format_sort'] = [f'res:{args.quality}', 'vcodec:h264', 'acodec:aac']
            options['merge_output_format'] = 'mp4'
            post.append({'key': 'FFmpegVideoRemuxer', 'preferedformat': 'mp4'})
        else:
            options['format'] = 'ba/b'
            post.append({'key': 'FFmpegExtractAudio', 'preferredcodec': args.audio_format, 'preferredquality': '192'})
        post.append({'key': 'FFmpegMetadata', 'add_metadata': True})
        if args.mode == 'video' or args.audio_format in ('mp3', 'm4a', 'opus'):
            post.append({'key': 'FFmpegThumbnailsConvertor', 'format': 'jpg', 'when': 'before_dl'})
            post.append({'key': 'EmbedThumbnail'})
        else:
            options['writethumbnail'] = False
        options['postprocessors'] = post
    return options


def run(args):
    import yt_dlp

    if args.mode in ('video', 'audio') and not (shutil.which('ffmpeg') and shutil.which('ffprobe')):
        emit(type='error', code='FFMPEG')
        return 1
    with yt_dlp.YoutubeDL(build_options(args)) as ydl:
        info = ydl.extract_info(args.url, download=False)
        if info.get('_type') == 'playlist':
            entries = [e for e in info.get('entries') or [] if e]
            if len(entries) != 1:
                emit(type='error', code='UNSUPPORTED')
                return 1
            info = entries[0]
        if info.get('is_live'):
            emit(type='error', code='UNSUPPORTED')
            return 1
        meta = summary(info)
        emit(type='info', **meta)
        if args.mode in ('info', 'formats'):
            return 0
        if meta['size'] and meta['size'] > args.max_mb * 1024 * 1024:
            emit(type='error', code='TOO_LARGE')
            return 1
        ydl.process_ie_result(info, download=True)

    wanted = '.mp4' if args.mode == 'video' else f'.{args.audio_format}'
    path = os.path.join(args.out, 'media' + wanted)
    if not os.path.isfile(path):
        # yt-dlp skips silently when max_filesize is exceeded.
        emit(type='error', code='TOO_LARGE' if not os.listdir(args.out) else 'UNKNOWN')
        return 1
    if os.path.getsize(path) > args.max_mb * 1024 * 1024:
        emit(type='error', code='TOO_LARGE')
        return 1
    emit(type='done', file=path, size=os.path.getsize(path))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['info', 'formats', 'video', 'audio'])
    parser.add_argument('--out')
    parser.add_argument('--max-mb', type=int, default=64)
    parser.add_argument('--quality', type=int, default=720, choices=[144, 240, 360, 480, 720, 1080, 1440, 2160])
    parser.add_argument('--audio-format', default='mp3', choices=['mp3', 'm4a', 'opus', 'wav'])
    parser.add_argument('url')
    args = parser.parse_args(argv)
    if not args.url.lower().startswith(('http://', 'https://')):
        emit(type='error', code='INVALID_URL')
        return 1
    if args.mode in ('video', 'audio') and not args.out:
        parser.error('--out is required')
    # Ignore proxy variables: a proxy would resolve names where the guard cannot see.
    for name in list(os.environ):
        if name.lower().endswith('_proxy'):
            del os.environ[name]
    socket.getaddrinfo = guarded_getaddrinfo
    try:
        return run(args)
    except TooLarge:
        emit(type='error', code='TOO_LARGE')
    except ImportError:
        emit(type='error', code='YTDLP_MISSING')
    except Exception as error:  # noqa: BLE001 - everything becomes a coded error
        print(error, file=sys.stderr)
        emit(type='error', code=classify(str(error)))
    return 1


if __name__ == '__main__':
    sys.exit(main())
