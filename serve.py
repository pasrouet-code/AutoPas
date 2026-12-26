#!/usr/bin/env python3
"""Serveur de développement AutoPas.

Par défaut : HTTPS sur toutes les interfaces (port 8443), avec un certificat
auto-signé généré dans .cert/ et valable pour localhost + l'IP locale du Mac.
Le HTTPS est obligatoire pour accéder au micro et aux capteurs depuis le
smartphone.

    python3 serve.py            # https://<ip-du-mac>:8443
    python3 serve.py --http     # http://localhost:8000 (tests sur le Mac)
"""
import argparse
import functools
import http.server
import os
import socket
import ssl
import subprocess

ROOT = os.path.dirname(os.path.abspath(__file__))
CERT_DIR = os.path.join(ROOT, ".cert")


def local_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # aucun paquet envoyé (UDP)
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def ensure_cert(ip: str) -> tuple[str, str]:
    os.makedirs(CERT_DIR, exist_ok=True)
    cert = os.path.join(CERT_DIR, "cert.pem")
    key = os.path.join(CERT_DIR, "key.pem")
    ip_file = os.path.join(CERT_DIR, "ip.txt")
    old_ip = open(ip_file).read().strip() if os.path.exists(ip_file) else None
    if not (os.path.exists(cert) and os.path.exists(key)) or old_ip != ip:
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", key, "-out", cert, "-days", "825",
                "-subj", "/CN=AutoPas dev",
                "-addext", f"subjectAltName=DNS:localhost,IP:127.0.0.1,IP:{ip}",
            ],
            check=True,
            capture_output=True,
        )
        with open(ip_file, "w") as f:
            f.write(ip)
    return cert, key


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".webmanifest": "application/manifest+json",
        ".svg": "image/svg+xml",
        ".wav": "audio/wav",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--http", action="store_true", help="HTTP simple sur localhost")
    p.add_argument("--port", type=int)
    a = p.parse_args()

    handler = functools.partial(Handler, directory=ROOT)
    if a.http:
        port = a.port or 8000
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
        print(f"AutoPas : http://localhost:{port}/")
    else:
        port = a.port or 8443
        ip = local_ip()
        cert, key = ensure_cert(ip)
        srv = http.server.ThreadingHTTPServer(("0.0.0.0", port), handler)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert, key)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        print(f"AutoPas : https://{ip}:{port}/  (et https://localhost:{port}/)")
        print("Sur le téléphone : accepter l'avertissement de certificat la première fois.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
