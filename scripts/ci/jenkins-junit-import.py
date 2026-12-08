#!/usr/bin/env python3
"""Usage: python3 jenkins-junit-import.py ARCHIVE OUTPUT_DIRECTORY.

Read Docker's uncompressed worker report tar and publish fresh JUnit XML only.
The trusted caller supplies a new output directory under an existing host directory.
"""

import argparse
from collections import Counter
import math
import os
from pathlib import Path
import re
import stat
import sys
import tarfile
import tempfile
import unicodedata
from xml.etree import ElementTree
from xml.parsers import expat


MAX_ARCHIVE_BYTES = 128 * 1024 * 1024  # The worker applies the same cap.
MAX_ARCHIVE_HEADERS = 50_000
MAX_METADATA_BYTES = 64 * 1024
MAX_REPORT_BYTES = 8 * 1024 * 1024
MAX_TOTAL_REPORT_BYTES = 32 * 1024 * 1024
MAX_REPORTS = 256
MAX_CASES = 50_000
MAX_XML_DEPTH = 32
MAX_XML_ELEMENTS = 150_000
MAX_LABEL = 512
MAX_DETAIL = 4096
READ_CHUNK = 64 * 1024

REPORT_PATH = re.compile(
    r"(?:\./)?junit/([a-z0-9]+(?:-[a-z0-9]+)*)/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\.xml"
)
SUITE_TAGS = {"testsuites", "testsuite"}
OUTCOME_TAGS = {"failure", "error", "skipped"}
SENSITIVE_ASSIGNMENT = re.compile(
    r"(?i)\b(authorization|proxy-authorization|set-cookie|cookie|x-api-key|api[_-]?key|"
    r"(?:access[_-]?|refresh[_-]?|id[_-]?|session[_-]?|(?:x-)?auth[_-]?)token|"
    r"session[_-]?id|password|(?:client[_-]?)?secret)"
    r"[\"']?[ \t]*[:=]\s*[^\n]+"
)
CREDENTIAL_VALUE = re.compile(
    r"(?i)\b(?:bearer|basic)[ \t]+[A-Za-z0-9._~+/=-]+|"
    r"(?<=://)[^\s/@]+@|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+"
)


class ImportFailure(Exception):
    """A static diagnostic safe to print in the Jenkins build log."""


class WorkerTarInfo(tarfile.TarInfo):
    @classmethod
    def fromtarfile(cls, archive):
        # tarfile resolves extension headers recursively before returning a member.
        depth = getattr(archive, "worker_header_depth", 0)
        count = getattr(archive, "worker_header_count", 0) + 1
        if depth >= 8 or count > MAX_ARCHIVE_HEADERS:
            raise ImportFailure("Archive header limit exceeded.")
        archive.worker_header_depth = depth + 1
        archive.worker_header_count = count
        try:
            return super().fromtarfile(archive)
        finally:
            archive.worker_header_depth = depth

    def _proc_member(self, archive):
        if not 0 <= self.size <= MAX_ARCHIVE_BYTES:
            raise ImportFailure("Invalid archive member size.")
        if self.type == tarfile.XGLTYPE:
            raise ImportFailure("Global archive headers are unsupported.")
        if self.type in (
            tarfile.XHDTYPE, tarfile.SOLARIS_XHDTYPE,
            tarfile.GNUTYPE_LONGNAME, tarfile.GNUTYPE_LONGLINK,
        ) and self.size > MAX_METADATA_BYTES:
            raise ImportFailure("Archive metadata limit exceeded.")
        return super()._proc_member(archive)

    def _reject_sparse(self, *_args):
        raise ImportFailure("Sparse archive members are unsupported.")

    _proc_sparse = _reject_sparse
    _proc_gnusparse_00 = _reject_sparse
    _proc_gnusparse_01 = _reject_sparse
    _proc_gnusparse_10 = _reject_sparse


def clean_text(value, limit, multiline=False):
    value = "".join(
        char for char in value[:limit * 2]
        if char in "\n\t" or unicodedata.category(char) not in {"Cc", "Cf"}
    )
    value = SENSITIVE_ASSIGNMENT.sub(r"\1=[redacted]", value)
    value = CREDENTIAL_VALUE.sub("[redacted]", value)
    if not multiline:
        value = " ".join(value.split())
    return value.strip()[:limit]


def read_duration(value):
    if len(value) > 32:
        return 0.0
    try:
        seconds = float(value)
    except ValueError:
        return 0.0
    return seconds if math.isfinite(seconds) and 0 < seconds <= 7 * 24 * 3600 else 0.0


def duration_text(seconds):
    return f"{seconds:.9f}".rstrip("0").rstrip(".")


class JUnitReport:
    def __init__(self, step, source, cases_remaining):
        self.suite = ElementTree.Element("testsuite", name=f"{step}/{source}")
        self.prefix = f"{step}/{source}/"
        self.cases_remaining = cases_remaining
        self.cases = 0
        self.elements = 0
        self.duration = 0.0
        self.outcomes = Counter()
        self.used_names = set()
        self.duplicates = Counter()
        self.stack = []
        self.case = None
        self.detail = None
        self.detail_text = []
        self.detail_length = 0

    def start(self, tag, attrs):
        self.elements += 1
        if len(self.stack) >= MAX_XML_DEPTH or self.elements > MAX_XML_ELEMENTS:
            raise ImportFailure("JUnit XML structure limit exceeded.")

        parent_tag, parent_suite = self.stack[-1] if self.stack else (None, "")
        if not self.stack and tag not in SUITE_TAGS:
            raise ImportFailure("Unsupported JUnit XML root.")

        suite_name = parent_suite
        if tag in SUITE_TAGS and (not self.stack or parent_tag in SUITE_TAGS):
            suite_name = clean_text(attrs.get("name", ""), MAX_LABEL) or parent_suite
        elif tag == "testcase" and parent_tag in SUITE_TAGS:
            self.start_case(attrs, parent_suite)
        elif tag in OUTCOME_TAGS and parent_tag == "testcase" and len(self.case) == 0:
            self.outcomes[tag] += 1
            detail_attrs = {
                attr: clean_text(attrs[attr], MAX_LABEL)
                for attr in ("message", "type") if attr in attrs
            }
            self.detail = ElementTree.SubElement(self.case, tag, detail_attrs)
        else:
            tag = None  # Ignore whole subtrees such as properties, stdio, and attachments.
        self.stack.append((tag, suite_name))

    def start_case(self, attrs, suite_name):
        self.cases += 1
        if self.cases > self.cases_remaining:
            raise ImportFailure("JUnit test case limit exceeded.")
        classname = clean_text(attrs.get("classname", ""), MAX_LABEL) or suite_name or "Tests"
        classname = self.prefix + classname
        original_name = clean_text(attrs.get("name", ""), MAX_LABEL) or "Unnamed test"
        name = original_name
        duplicate_key = (classname, original_name)
        while (classname, name) in self.used_names:
            self.duplicates[duplicate_key] += 1
            name = f"{original_name} [{self.duplicates[duplicate_key] + 1}]"
        self.used_names.add((classname, name))

        seconds = read_duration(attrs.get("time", ""))
        self.duration += seconds
        self.case = ElementTree.SubElement(
            self.suite, "testcase", name=name, classname=classname, time=duration_text(seconds),
        )

    def text(self, value):
        if self.detail is not None and self.stack[-1][0] in OUTCOME_TAGS:
            chunk = value[:MAX_DETAIL * 2 - self.detail_length]
            if chunk:
                self.detail_text.append(chunk)
                self.detail_length += len(chunk)

    def end(self, _tag):
        tag, _suite_name = self.stack.pop()
        if tag in OUTCOME_TAGS:
            self.detail.text = clean_text("".join(self.detail_text), MAX_DETAIL, multiline=True)
            self.detail = None
            self.detail_text.clear()
            self.detail_length = 0
        elif tag == "testcase":
            self.case = None

    def parse(self, stream):
        parser = expat.ParserCreate(namespace_separator="}")
        parser.StartDoctypeDeclHandler = reject_xml_entities
        parser.EntityDeclHandler = reject_xml_entities
        parser.ExternalEntityRefHandler = reject_xml_entities
        parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
        parser.StartElementHandler = self.start
        parser.CharacterDataHandler = self.text
        parser.EndElementHandler = self.end
        try:
            # The tar member size is checked before opening this stream.
            parser.Parse(stream.read(), True)
        except (expat.ExpatError, LookupError, ValueError):
            raise ImportFailure("Invalid JUnit XML.") from None

        self.suite.attrib.update(
            tests=str(self.cases), failures=str(self.outcomes["failure"]),
            errors=str(self.outcomes["error"]), skipped=str(self.outcomes["skipped"]),
            time=duration_text(self.duration),
        )


def reject_xml_entities(*_args):
    raise ImportFailure("DTD and entity declarations are unsupported in JUnit XML.")


def open_archive(path, flags):
    return os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK)


def archive_reports(path, output):
    seen = set()
    total_bytes = 0
    total_cases = 0
    reports = 0
    rejected = 0
    with open(path, "rb", opener=open_archive) as raw:
        archive_stat = os.fstat(raw.fileno())
        if not stat.S_ISREG(archive_stat.st_mode) or not 0 < archive_stat.st_size <= MAX_ARCHIVE_BYTES:
            raise ImportFailure("Expected an uncompressed regular archive within 128 MiB.")

        with tarfile.open(fileobj=raw, mode="r:", tarinfo=WorkerTarInfo) as archive:
            while member := archive.next():
                # No link resolution or later lookup requires retaining parsed metadata.
                archive.members.clear()
                if (not 0 <= member.offset_data <= archive.offset <= archive_stat.st_size
                        or member.size < 0):
                    raise ImportFailure("Invalid archive member bounds.")
                if member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE) or member.sparse is not None:
                    continue
                if len(member.name) > 200:
                    continue
                match = REPORT_PATH.fullmatch(member.name)
                if match is None:
                    continue
                step, source = match.groups()
                if len(step) > 64 or ".." in source or source.endswith("."):
                    continue
                key = (step, source)
                if key in seen:
                    raise ImportFailure("Duplicate JUnit report source.")
                seen.add(key)
                if len(seen) > MAX_REPORTS:
                    raise ImportFailure("Aggregate JUnit size or count limit exceeded.")

                rejection_prefix = f"Rejected JUnit report {step}/{source}.xml."
                if member.size > MAX_REPORT_BYTES:
                    rejected += 1
                    print(f"{rejection_prefix} JUnit report size limit exceeded.", file=sys.stderr)
                    continue

                total_bytes += member.size
                if total_bytes > MAX_TOTAL_REPORT_BYTES:
                    raise ImportFailure("Aggregate JUnit size or count limit exceeded.")

                report = JUnitReport(step, source, MAX_CASES - total_cases)
                try:
                    with archive.extractfile(member) as stream:
                        report.parse(stream)
                except ImportFailure as error:
                    rejected += 1
                    print(f"{rejection_prefix} {error}", file=sys.stderr)
                    continue

                reports += 1
                total_cases += report.cases
                destination = output / f"report-{reports:04}.xml"
                ElementTree.ElementTree(report.suite).write(destination, encoding="utf-8", xml_declaration=True)

            # tarfile can stop after an invalid header or a single zero block.
            raw.seek(archive.offset)
            if raw.read(2 * tarfile.BLOCKSIZE) != b"\0" * (2 * tarfile.BLOCKSIZE):
                raise ImportFailure("Invalid or truncated archive end.")
            padding_left = archive_stat.st_size - raw.tell()
            while padding_left > 0:
                pad = raw.read(min(READ_CHUNK, padding_left))
                if not pad or pad.strip(b"\0"):
                    raise ImportFailure("Unexpected data after archive end.")
                padding_left -= len(pad)

    return reports, total_cases, rejected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output_directory", type=Path)
    args = parser.parse_args()

    output = args.output_directory
    try:
        if output.exists() or output.is_symlink():
            raise ImportFailure("The output directory must be new.")
        with tempfile.TemporaryDirectory(prefix=".junit-import-", dir=output.parent) as temporary:
            staged_output = Path(temporary) / "reports"
            staged_output.mkdir(mode=0o700)
            reports, cases, rejected = archive_reports(args.archive, staged_output)
            if reports or not rejected:
                staged_output.rename(output)
    except ImportFailure as error:
        print(f"JUnit import failed. {error}", file=sys.stderr)
        return 1
    except (OSError, tarfile.TarError, ValueError, OverflowError):
        print("JUnit import failed while reading the archive or writing results.", file=sys.stderr)
        return 1

    print(f"JUnit import saved {reports} report(s) with {cases} test case(s).")
    return int(rejected > 0)


if __name__ == "__main__":
    sys.exit(main())
