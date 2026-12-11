#!/usr/bin/env python3
"""Static server for development: like `python -m http.server`, but tells the
browser not to cache, so edited modules are never mixed with stale ones."""

import http.server
import sys

class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
print(f'http://localhost:{port}')
http.server.ThreadingHTTPServer(('', port), NoCacheHandler).serve_forever()
