"""Windows CurrentUser DPAPI storage for the dedicated CLOB read-only credential."""

import ctypes
from ctypes import wintypes
import getpass
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile


KEY_FILE = "clob-readonly.dpapi"


def directory():
    if sys.platform != "win32":
        raise ValueError("Windows laptop required.")
    # Get the actual Windows profile directory independent of shell overrides.
    value = ctypes.create_unicode_buffer(260)
    if ctypes.windll.shell32.SHGetFolderPathW(None, 28, None, 0, value):
        raise ValueError("Windows profile unavailable.")
    return Path(value.value) / "PolySia" / "private"


def check_private(root, *, with_key):
    """Verify ownership and the effective allow-list without reading any file contents."""
    files = ("account.json", "owner-signer.json", KEY_FILE) if with_key else ("account.json", "owner-signer.json")
    for path in (root.parent, root, *(root / name for name in files)):
        if path.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Unexpected reparse point.")
    if not root.is_dir() or any(not (root / name).is_file() for name in files):
        raise ValueError("Missing operator reference.")
    script = """
$ErrorActionPreference = 'Stop'
$id = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$sid = [Security.Principal.SecurityIdentifier]
$allowed = @($id, 'S-1-5-18')
$paths = @($env:POLYSIA_CHECK_DIR)
foreach ($name in $env:POLYSIA_CHECK_NAMES.Split(';')) { $paths += Join-Path $env:POLYSIA_CHECK_DIR $name }
foreach ($p in $paths) {
    $acl = Get-Acl -LiteralPath $p
    if ($acl.GetOwner($sid).Value -notin $allowed) { exit 1 }
    $rules = @($acl.GetAccessRules($true, $true, $sid))
    if (!$rules.Count) { exit 1 }
    foreach ($r in $rules) {
        if ($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin $allowed) { exit 1 }
    }
}
"""
    powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    try:
        result = subprocess.run([powershell,"-NoLogo","-NoProfile","-NonInteractive","-Command",script],
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=10, env=dict(os.environ, PSModulePath=str(powershell.parent / "Modules"),
                                                     POLYSIA_CHECK_DIR=str(root), POLYSIA_CHECK_NAMES=";".join(files)))
    except subprocess.TimeoutExpired:
        raise ValueError("Access check unavailable.") from None
    if result.returncode:
        raise ValueError("Untrusted access to the private directory or references.")


class Blob(ctypes.Structure):
    _fields_ = [("size",wintypes.DWORD), ("data",ctypes.c_void_p)]


def dpapi(data, binding, *, encrypt):
    # Bind the ciphertext to both public references as DPAPI optional entropy.
    src_buf = (ctypes.c_char * len(data)).from_buffer(data)
    source = Blob(len(data), ctypes.addressof(src_buf))
    entropy_buf = ctypes.create_string_buffer(binding)
    entropy = Blob(len(binding), ctypes.addressof(entropy_buf))
    output = Blob()
    crypt = ctypes.windll.crypt32.CryptProtectData if encrypt else ctypes.windll.crypt32.CryptUnprotectData
    if not crypt(ctypes.byref(source), None, ctypes.byref(entropy), None, None, 1, ctypes.byref(output)):
        raise ValueError("CurrentUser credential protection or reference binding failed.")
    try:
        result = bytearray(output.size)
        ctypes.memmove((ctypes.c_char * len(result)).from_buffer(result), output.data, output.size)
        return result
    finally:
        ctypes.memset(output.data, 0, output.size)
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(output.data))


def valid_key(data):
    # Reject multiline inputs, JSON credential bundles and raw Ethereum private keys.
    return (re.fullmatch(rb"[A-Za-z0-9._~+/=-]{8,256}", data) is not None
            and not re.fullmatch(rb"(?:0[xX])?[a-fA-F0-9]{64}",data))


def store(root, binding):
    if not sys.stdin.isatty() or sys.stdin is not sys.__stdin__:
        raise ValueError("Use an interactive Windows console for the masked prompt.")
    path = root / KEY_FILE
    if path.exists():
        raise FileExistsError("A local credential is already present.")
    key = bytearray(getpass.getpass("Dedicated CLOB read-only key: "), "ascii")
    try:
        if not valid_key(key):
            raise ValueError("Unexpected read-only key format.")
        encrypted = dpapi(key, binding, encrypt=True)
    finally:
        key[:] = bytes(len(key))
    fd, name = tempfile.mkstemp(dir=root, suffix=".dpapi")
    try:
        with os.fdopen(fd, "wb") as tmp:
            tmp.write(encrypted)
            tmp.flush()
            os.fsync(tmp.fileno())
        # Windows rename is atomic and refuses an existing destination.
        os.rename(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def load(root, binding):
    with (root / KEY_FILE).open("rb") as stream:
        data = bytearray(stream.read(4097))
    if not 1 <= len(data) <= 4096:
        raise ValueError("Invalid local credential.")
    key = dpapi(data, binding, encrypt=False)
    if not valid_key(key):
        key[:] = bytes(len(key))
        raise ValueError("Unexpected read-only key format.")
    return key
