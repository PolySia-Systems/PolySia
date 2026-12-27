"""Verify elapsed-header, per-read and stop budgets in the installed launch mode."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.client import HTTPConnection
import json
from select import select
import socket
import subprocess
import sys
from time import monotonic, sleep
import unittest

from tests.qa_database import database_enabled


@unittest.skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires installed Linux test database")
class InstalledSocket(unittest.TestCase):
    def test_deadlines_and_shutdown_drain(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            address = sock.getsockname()
        with subprocess.Popen(
            [sys.executable, "-m", "tests.socket_fixture", str(address[1])],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        ) as server:
            try:
                until = monotonic() + 20
                while True:
                    try:
                        with socket.create_connection(address, timeout=0.2):
                            break
                    except OSError:
                        if monotonic() > until or server.poll() is not None:
                            self.fail("Server failed to start")
                        sleep(0.05)

                def stall(case):
                    with socket.create_connection(address, timeout=7) as peer:
                        start = monotonic()
                        if case == "body":
                            peer.sendall(
                                b"POST /api/settings HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n"
                                b"Content-Type: application/json\r\nContent-Length: 42\r\n\r\n{"
                            )
                        else:
                            peer.sendall(b"GET /health HTTP/1.1\r\nHost: localhost\r\nX-Partial: ")
                            if case == "progress":
                                for _ in range(3):
                                    sleep(1)
                                    peer.sendall(b"a")
                        first = peer.recv(256)
                        self.assertTrue(3.7 < monotonic() - start < 5.2)
                        self.assertTrue(first.startswith(b"HTTP/1.1 408") if case == "body" else not first)

                from polysia.api.owner import issue
                target, code = issue()
                origin = "http://127.0.0.1:" + str(address[1])
                with_session = HTTPConnection(*address, timeout=8)
                with_session.request("POST", "/api/sign-in", json.dumps(dict(installation=target, code=code)),
                                     {"Origin": origin, "Content-Type": "application/json"})
                signed = with_session.getresponse()
                self.assertEqual(signed.status, 200)
                bearer = json.load(signed)["bearer"]
                with_session.close()
                authorization = {"Origin": origin, "Authorization": "Bearer " + bearer,
                                 "X-PolySia-Installation": target}

                def download():
                    session = HTTPConnection(*address, timeout=8)
                    session.request(
                        "POST",
                        "/operations/backup",
                        body=b"",
                        headers=authorization,
                    )
                    return session, session.getresponse()

                stalled, first = download()
                try:
                    self.assertEqual(first.status, 200)
                    blocked = monotonic()
                    with ThreadPoolExecutor(3) as pool:
                        list(pool.map(stall, ("header", "progress", "body")))
                    while True:
                        session, response = download()
                        if response.status == 200:
                            break
                        self.assertEqual(response.status, 409)
                        response.read()
                        session.close()
                        self.assertLess(monotonic() - blocked, 14)
                        sleep(0.5)
                    self.assertGreater(monotonic() - blocked, 9.5)
                    # Explicitly drop the new transfer before it completes.
                    response.close()
                    session.close()
                finally:
                    first.close()
                    stalled.close()
                until = monotonic() + 4
                while True:
                    session, response = download()
                    if response.status == 200:
                        break
                    self.assertEqual(response.status, 409)
                    response.read()
                    session.close()
                    self.assertLess(monotonic(), until)
                    sleep(0.2)
                try:
                    size = int(response.getheader("Content-Length"))
                    digest = sha256()
                    count = 0
                    started = monotonic()
                    while chunk := response.read(512 * 1024):
                        count += len(chunk)
                        digest.update(chunk)
                        sleep(0.14)
                    self.assertEqual(count, size)
                    self.assertGreater(monotonic() - started, 4)
                    self.assertEqual(digest.hexdigest(), response.getheader("X-Backup-SHA256"))
                finally:
                    session.close()
                with socket.create_connection(address, timeout=9) as peer:
                    peer.sendall(
                        (f"GET /api/workspace HTTP/1.1\r\nHost: {origin[7:]}\r\nConnection: close\r\n"
                         f"Authorization: Bearer {bearer}\r\nX-PolySia-Installation: {target}\r\n\r\n").encode()
                    )
                    self.assertTrue(select([server.stdout], [], [], 6)[0])
                    self.assertEqual(server.stdout.readline().strip(), "reading")
                    start = monotonic()
                    server.terminate()
                    reply = peer.makefile("rb").read().decode()
                    output, log = server.communicate(timeout=8)
                    self.assertLess(monotonic() - start, 8)
                    self.assertTrue(reply.startswith("HTTP/1.1 200"), reply[:120])
                    event = next(json.loads(line) for line in log.splitlines() if '"workspace"' in line)
                    self.assertIn(event["reference"], output)
                    self.assertIn("x-polysia-reference: " + event["reference"], reply.lower())
                    self.assertEqual(event["reason"], "ok")
            finally:
                if server.poll() is None:
                    server.kill()
