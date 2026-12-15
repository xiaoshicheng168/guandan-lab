#!/usr/bin/env python3
"""Exercise Handler with BytesIO requests; never bind or start a server."""
import ast
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import socket
import tempfile
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('guandan_static_server', PROJECT / 'server.py')
module = importlib.util.module_from_spec(spec)


class NoSocketHandler:
    def setup(self):
        self.rfile = BytesIO(self.request)
        self.wfile = BytesIO()

    def finish(self):
        pass

    def log_message(self, *args):
        pass


checks = []


def check(name, condition):
    if not condition:
        raise AssertionError(name)
    checks.append(name)


with patch.object(socket, 'socket', side_effect=AssertionError('Socket creation is forbidden during offline checks')):
    spec.loader.exec_module(module)

    class OfflineHandler(NoSocketHandler, module.Handler):
        pass

    def request(path, method='GET'):
        handler = OfflineHandler(f'{method} {path} HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n'.encode('ascii'), ('127.0.0.1', 0), object(), directory=str(module.ROOT))
        head, body = handler.wfile.getvalue().split(b'\r\n\r\n', 1)
        lines = head.decode('iso-8859-1').split('\r\n')
        headers = dict(line.split(': ', 1) for line in lines[1:])
        return int(lines[0].split(' ')[1]), headers, body

    check('fixed loopback host and 8766 port', module.HOST == '127.0.0.1' and module.PORT == 8766)
    check('root isolated to Guandan-Lab', module.ROOT == PROJECT)
    tree = ast.parse((PROJECT / 'server.py').read_text())
    bindings = [node for node in ast.walk(tree) if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'ThreadingHTTPServer']
    check('only fixed HOST/PORT used for server construction', len(bindings) == 1 and ast.unparse(bindings[0].args[0]) == '(HOST, PORT)')
    status, headers, body = request('/')
    check('index response is 200 with exact file bytes', status == 200 and body == (PROJECT / 'index.html').read_bytes())
    check('nosniff header', headers['X-Content-Type-Options'] == 'nosniff')
    check('no-store cache header', headers['Cache-Control'] == 'no-store')
    check('no-referrer header', headers['Referrer-Policy'] == 'no-referrer')
    poker_tree = ast.parse((PROJECT.parent / 'Poker-Lab/server.py').read_text())
    poker_csp = next(node.args[1].value for node in ast.walk(poker_tree) if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == 'send_header' and len(node.args) == 2 and isinstance(node.args[0], ast.Constant) and node.args[0].value == 'Content-Security-Policy')
    check('CSP matches Poker-Lab policy', headers['Content-Security-Policy'] == poker_csp)
    status, headers, body = request('/js/app.js')
    check('ES module served with JavaScript MIME', status == 200 and headers['Content-type'].startswith('text/javascript'))
    status, headers, body = request('/', 'HEAD')
    check('HEAD sends headers without body', status == 200 and not body)
    for path in ['/.env', '/js/.hidden', '/%2eenv', '/%2e%2e/Poker-Lab/index.html', '/js/../index.html', '/js/', '/tests/']:
        status, headers, _ = request(path)
        check(f'403 for {path}', status == 403)
        check(f'security headers preserved for {path}', headers['X-Content-Type-Options'] == 'nosniff' and headers['Content-Security-Policy'] == poker_csp)
    status, _, _ = request('/not-a-file.txt')
    check('missing files return 404', status == 404)
    original_root = module.ROOT
    with tempfile.TemporaryDirectory(prefix='guandan-g0-paths-') as fixture:
        base = Path(fixture)
        module.ROOT = (base / 'root').resolve()
        module.ROOT.mkdir()
        outside = base / 'outside.txt'
        outside.write_text('must never be served')
        (module.ROOT / 'escape.txt').symlink_to(outside)
        (module.ROOT / '.private').write_text('must never be served')
        (module.ROOT / 'alias.txt').symlink_to(module.ROOT / '.private')
        (module.ROOT / 'visible.txt').write_text('allowed')
        (module.ROOT / 'normal.txt').symlink_to(module.ROOT / 'visible.txt')
        (module.ROOT / 'empty').mkdir()
        check('fixture regular file remains accessible', request('/visible.txt')[0] == 200)
        check('symlink inside root remains accessible', request('/normal.txt')[2] == b'allowed')
        check('symlink outside root returns 403', request('/escape.txt')[0] == 403)
        check('alias to hidden file returns 403', request('/alias.txt')[0] == 403)
        check('directory listing returns 403', request('/empty/')[0] == 403)
    module.ROOT = original_root

print(json.dumps({'passed': len(checks), 'checks': checks, 'httpServerStarted': False, 'socketsOpened': 0}, ensure_ascii=False))
