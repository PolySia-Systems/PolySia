import contextlib
from datetime import datetime, timedelta, timezone
from email.message import Message
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1] / "tools"))
import readonly_orders as orders
import readonly_store as vault


SIGNER, WALLET = ("0x" + value * 40 for value in ("1","2"))


def page(rows, cursor=""):
    return {"data":rows,"next_cursor":cursor}


def order(ident="one", maker=WALLET):
    return {"id":ident,"status":"LIVE","maker_address":maker,"owner":"must-never-appear-in-receipts"}


class Reading(unittest.TestCase):
    def test_bad_arguments_are_redacted(self):
        misplaced = secrets.token_urlsafe(24)
        for args in (["store",misplaced],[misplaced]):
            output = StringIO()
            with (patch.object(sys,"argv",["readonly_orders.py",*args]),contextlib.redirect_stdout(output),
                  contextlib.redirect_stderr(output),self.assertRaises(SystemExit) as failure):
                orders.main()
            self.assertEqual(failure.exception.code,2)
            self.assertNotIn(misplaced,output.getvalue())

    def collect(self, *pages):
        with patch.object(orders,"private_page",side_effect=pages):
            return orders.collect(SIGNER,WALLET,bytearray(secrets.token_urlsafe(24),"ascii"))

    def test_terminal_empty_and_newest_first_page_overlap(self):
        empty = self.collect(page([],"more"),page([]))
        self.assertEqual((empty["coverage"],empty["reason"],empty["pages_verified"],empty["unique_orders_seen"]),
                         ("complete","empty",2,0))
        report = self.collect(page([order()],"opaque"),page([order(),order("two")]))
        self.assertEqual((report["reason"],report["unique_orders_seen"]),("matching_makers",2))
        self.assertNotIn("must-never",json.dumps(report))

    def test_partial_and_unknown_never_claim_complete(self):
        for responses,reason,count in (
                ([page([],"a"),page([],"a")],"repeated_cursor",0),
                ([page([order()],str(i)) for i in range(orders.MAX_PAGES)],"page_limit",1),
                ([page([],"a"),orders.ObservationError("authentication_rejected",401)],"authentication_rejected",0),
                ([page([order()],"a"),orders.ObservationError("provider_unavailable",503)],"provider_unavailable",1)):
            with self.subTest(reason=reason):
                result = self.collect(*responses)
                self.assertEqual((result["coverage"],result["reason"],result["unique_orders_seen"]),("partial",reason,count))
        for body in ({"data":[]},page([],None),page([None]),page([{"id":""}]),[order()]):
            result = self.collect(body)
            self.assertEqual((result["coverage"],result["unique_orders_seen"]),("unverified",None))
        switched = self.collect(page([order()],"b"),page([order("two",SIGNER)]))
        self.assertEqual((switched["reason"],switched["unique_orders_seen"]),("maker_mismatch",None))
        for invalid in (dict(order(),status="FILLED"), {"id":"two","maker_address":WALLET}):
            result = self.collect(page([invalid]))
            self.assertEqual((result["coverage"],result["reason"],result["unique_orders_seen"]),
                             ("unverified","non_live_or_missing_status",None))
            result = self.collect(page([order()],"next"),page([invalid]))
            self.assertEqual((result["coverage"],result["unique_orders_seen"]),("partial",1))

    def test_pinned_private_request_and_status_handling(self):
        key = bytearray(secrets.token_urlsafe(24),"ascii")
        for status,reason in ((302,"unexpected_http_status"),(400,"invalid_request"),(401,"authentication_rejected"),
                              (403,"access_forbidden"),(422,"request_rejected"),(429,"rate_limited"),(503,"provider_unavailable")):
            with self.subTest(status=status), patch.object(orders,"HTTPSConnection") as constructor:
                conn = constructor.return_value
                response = conn.getresponse.return_value
                response.status = status
                with self.assertRaises(orders.ObservationError) as caught:
                    orders.private_page(SIGNER,key,"https://other.invalid/?x&part")
                self.assertEqual((caught.exception.reason,caught.exception.status),(reason,status))
                self.assertEqual(constructor.call_count,1)
                self.assertEqual(constructor.call_args.args,("clob.polymarket.com",443))
                self.assertIsNone(constructor.call_args.kwargs["context"].keylog_filename)
                self.assertEqual(conn.request.call_args.args,("GET","/data/wallet-open-orders?cursor=https%3A%2F%2Fother.invalid%2F%3Fx%26part"))
                self.assertEqual(conn.request.call_args.kwargs["headers"],{"POLY_ADDRESS":SIGNER,"POLY_READONLY_API_KEY":key,
                                                                          "Cache-Control":"no-store, no-cache","Accept":"application/json"})
                response.read1.assert_not_called()
                conn.close.assert_called_once()

    def test_bounded_success_response(self):
        response = Mock(status=200,headers=Message())
        response.headers.add_header("Content-Type","application/json")
        connection = Mock()
        connection.getresponse.return_value = response
        response.read1 = BytesIO(b'{"data":[],"next_cursor":""}').read1
        self.assertEqual(orders.request(connection,"/",{},128),page([]))
        response.read1 = BytesIO(b"x"*33).read1
        with self.assertRaises(orders.ObservationError) as bad:
            orders.request(connection,"/",{},32)
        self.assertEqual(bad.exception.reason,"response_limit")
        response.read1 = BytesIO(b'{"data":[{}],"data":[],"next_cursor":""}').read1
        with self.assertRaises(orders.ObservationError) as ambiguous:
            orders.request(connection,"/",{},256)
        self.assertEqual(ambiguous.exception.reason,"incompatible_response")
        response.headers.add_header("Content-Length","10")
        response.read1 = BytesIO(b'{}').read1
        with self.assertRaises(orders.ObservationError) as short:
            orders.request(connection,"/",{},32)
        self.assertEqual(short.exception.reason,"incomplete_response")
        response.headers.add_header("Age","180")
        with self.assertRaises(orders.ObservationError) as cached:
            orders.request(connection,"/",{"POLY_READONLY_API_KEY":""},32)
        self.assertEqual(cached.exception.reason,"cached_response")

    def test_local_identity_gates_private_key(self):
        now = datetime.now(timezone.utc)
        identity = dict(wallet_type="DEPOSIT_WALLET",trading_wallet=WALLET,access="view_only",
                        source="Polymarket Gamma public profile",stale=False,observed_at=now.isoformat())
        health = dict(application="polysia",environment="polysia-dev",mode="shadow",live_enabled=False,ready=True)
        with patch.object(orders,"request",side_effect=[health,identity]) as public:
            self.assertEqual(orders.verify_identity(SIGNER,WALLET),now.isoformat())
            self.assertEqual(public.call_args.args[1],"/api/resolve-wallet?address="+SIGNER)
            self.assertEqual(public.call_args.args[2],{})
        for change in ({"stale":True},{"trading_wallet":SIGNER},{"wallet_type":"SAFE"},{"source":"other"},
                       {"observed_at":(now-timedelta(seconds=61)).isoformat()},{"observed_at":"invalid"}):
            with patch.object(orders,"request",side_effect=[health,dict(identity,**change)]), self.assertRaises(orders.ObservationError):
                orders.verify_identity(SIGNER,WALLET)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/vault.KEY_FILE).touch()
            with (patch.object(vault,"directory",return_value=root),patch.object(vault,"check_private"),
                  patch.object(orders,"read_reference",return_value=(SIGNER,WALLET)),patch.object(vault,"load") as decrypt,
                  patch.object(orders,"verify_identity",side_effect=orders.ObservationError("deposit_wallet_unverified")),
                  self.assertRaises(orders.ObservationError)):
                orders.run("observe")
            decrypt.assert_not_called()


@unittest.skipUnless(sys.platform == "win32","CurrentUser DPAPI and Windows ACL qualification")
class WindowsStore(unittest.TestCase):
    def test_real_dpapi_reference_binding_and_failure_redaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # Only modify an OS-created disposable test directory.
            acl = """
$ErrorActionPreference='Stop'
$id=[Security.Principal.WindowsIdentity]::GetCurrent().User
$icacls=Join-Path $env:SystemRoot 'System32/icacls.exe'
& $icacls $env:POLYSIA_TEST_PRIVATE /setowner ("*" + $id.Value)
if ($LASTEXITCODE) { exit 1 }
& $icacls $env:POLYSIA_TEST_PRIVATE /inheritance:r /grant:r ("*" + $id.Value + ":(OI)(CI)F")
if ($LASTEXITCODE) { exit 1 }
& $icacls $env:POLYSIA_TEST_PRIVATE /remove:g '*S-1-5-32-544'
exit $LASTEXITCODE
"""
            windows_ps = Path(os.environ["SystemRoot"])/"System32/WindowsPowerShell/v1.0"
            subprocess.run([windows_ps/"powershell.exe","-NoProfile","-NonInteractive","-Command",acl],
                           env=dict(os.environ, PSModulePath=str(windows_ps/"Modules"),POLYSIA_TEST_PRIVATE=str(root)),
                           check=True,capture_output=True)
            (root/"account.json").write_text(json.dumps({"trading_wallet":WALLET,"label":"fixture"}))
            (root/"owner-signer.json").write_text(json.dumps({"signer":SIGNER}))
            fake = secrets.token_urlsafe(24)
            output = StringIO()
            with (patch.object(vault,"directory",return_value=root),patch.object(sys.stdin,"isatty",return_value=True),
                  patch.object(vault.getpass,"getpass",return_value=fake),contextlib.redirect_stdout(output)):
                self.assertEqual(orders.run("store"),{"status":"stored"})
                encrypted = (root/vault.KEY_FILE).read_bytes()
                self.assertNotIn(fake.encode(),encrypted)
                with self.assertRaises(FileExistsError):
                    orders.run("store")
                self.assertEqual((root/vault.KEY_FILE).read_bytes(),encrypted)
                def check_key(_signer,_wallet,key):
                    self.assertTrue(secrets.compare_digest(key,fake.encode()))
                    return {"coverage":"complete","reason":"empty","unique_orders_seen":0}
                with patch.object(orders,"verify_identity",return_value="fixture"),patch.object(orders,"collect",side_effect=check_key):
                    self.assertEqual(orders.run("observe")["reason"],"empty")
                    (root/"owner-signer.json").write_text(json.dumps({"signer":"0x"+"3"*40}))
                    with self.assertRaises(ValueError):
                        orders.run("observe")
                self.assertNotIn(fake,output.getvalue())


if __name__ == "__main__":
    unittest.main()
