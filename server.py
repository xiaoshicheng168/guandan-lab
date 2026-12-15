#!/usr/bin/env python3
"""Guandan-Lab: Python standard-library static server, loopback only."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
HOST = '127.0.0.1'
PORT = 8766
CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'none'"


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript',
        '.svg': 'image/svg+xml',
        '.md': 'text/markdown; charset=utf-8',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy', CSP)
        super().end_headers()

    def send_head(self):
        path = unquote(urlsplit(self.path).path)
        if any(part.startswith('.') for part in path.split('/') if part):
            self.send_error(403, 'Hidden paths are not served')
            return None
        resolved = Path(self.translate_path(self.path)).resolve()
        if not resolved.is_relative_to(ROOT):
            self.send_error(403, 'Outside Guandan-Lab')
            return None
        if any(part.startswith('.') for part in resolved.relative_to(ROOT).parts):
            self.send_error(403, 'Hidden paths are not served')
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(403, 'Directory listing is disabled')
        return None


def main():
    try:
        server = ThreadingHTTPServer((HOST, PORT), partial(Handler, directory=str(ROOT)))
    except OSError as exc:
        raise SystemExit(f'启动失败：{exc}\n请检查 8766 端口是否已被占用。') from exc
    print(f'掼蛋-Lab G0 · 规则入门\n目录：{ROOT}\n地址：http://{HOST}:{PORT}/\n按 Ctrl+C 停止服务。', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n掼蛋-Lab 服务已停止。', flush=True)
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
