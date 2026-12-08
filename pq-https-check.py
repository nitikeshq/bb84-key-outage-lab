#!/usr/bin/env python3
"""Check one server for certificate-verified TLS 1.3 with X25519MLKEM768."""

import argparse
import ipaddress
import re
import subprocess
import sys

GROUP = "X25519MLKEM768"
DNS_LABEL = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\Z")


def endpoint(value):
    value = value.rstrip(".")
    try:
        address = ipaddress.ip_address(value)
        return str(address), True
    except ValueError:
        try:
            hostname = value.encode("idna").decode("ascii")
        except UnicodeError as error:
            raise argparse.ArgumentTypeError("Use a hostname or IP address.") from error
        if len(hostname) > 253 or not all(DNS_LABEL.fullmatch(part) for part in hostname.split(".")):
            raise argparse.ArgumentTypeError("Use a hostname or IP address without a URL, scheme or port.")
        return hostname, False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host", type=endpoint, help="hostname or IP address of a server you manage")
    parser.add_argument("--port", type=int, default=443)
    parser.add_argument("--openssl", default="openssl", help="OpenSSL executable with hybrid TLS support")
    parser.add_argument("--ca-file", help="trusted CA bundle for a private server")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")

    host, is_ip = args.host
    target = f"[{host}]" if is_ip and ":" in host else host
    command = [args.openssl, "s_client", "-connect", f"{target}:{args.port}",
               "-verify_return_error", "-tls1_3", "-groups", GROUP, "-brief"]
    command.extend(["-verify_ip", host] if is_ip else ["-servername", host, "-verify_hostname", host])
    if args.ca_file:
        command.extend(["-CAfile", args.ca_file])
    try:
        result = subprocess.run(command, input="", text=True, capture_output=True, timeout=15, check=False)
    except FileNotFoundError:
        print("OpenSSL executable unavailable. Use an OpenSSL build with X25519MLKEM768 support.", file=sys.stderr)
        return 2
    except subprocess.TimeoutExpired:
        print(f"Unverified — {target}:{args.port} did not complete the handshake within 15 seconds.", file=sys.stderr)
        return 2

    details = result.stdout + "\n" + result.stderr
    group_line = re.search(rf"^.*(?:group|key)\b.*\b{GROUP}\b.*$", details, flags=re.MULTILINE | re.IGNORECASE)
    trusted = re.search(r"^\s*(?:Verification:\s*OK|Verify return code:\s*0 \(ok\))\s*$", details, flags=re.MULTILINE)
    tls13 = re.search(r"^\s*Protocol(?: version)?\s*:\s*TLSv1\.3\s*$", details, flags=re.MULTILINE)
    if result.returncode == 0 and group_line and trusted and tls13:
        print(f"Verified {target}:{args.port} with TLS 1.3 and {GROUP}.")
        print("The server certificate passed OpenSSL verification. This check offers only the hybrid group.")
        return 0

    print(f"Unverified — a trusted {GROUP} negotiation with {target}:{args.port} could not be established.", file=sys.stderr)
    if details.strip():
        print(details.strip(), file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
