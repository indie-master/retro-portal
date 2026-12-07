#!/usr/bin/env python3
"""Build original, BIOS-free PS1 test discs. The tiny MIPS program paints green."""
import argparse
import hashlib
from functools import lru_cache
from pathlib import Path
import struct
import subprocess
import zlib

SECTOR = 2048
SECTORS = 4096
FRAME = 2352
FORMAT = "MODE2/2352"


def both(value, size):
    return value.to_bytes(size, "little") + value.to_bytes(size, "big")


def directory_entry(name, start, size, is_directory=False):
    entry = bytearray(33 + len(name) + (len(name) % 2 == 0))
    entry[0] = len(entry)
    entry[2:10] = both(start, 4)
    entry[10:18] = both(size, 4)
    entry[18:25] = bytes([125, 1, 1, 0, 0, 0, 0])
    entry[25] = 2 if is_directory else 0
    entry[28:32] = both(1, 2)
    entry[32] = len(name)
    entry[33:33 + len(name)] = name
    return entry


def executable():
    gp0, gp1 = 0x1810, 0x1814
    commands = [
        (gp1, 0), (gp1, 0x03000000), (gp1, 0x08000001),
        (gp1, 0x06C60260), (gp1, 0x07042018),
        (gp0, 0x0254B428), (gp0, 0), (gp0, 0x00F00140),
    ]
    instructions = [0x3C081F80]  # lui $t0, 0x1f80 (hardware register base)
    for port, word in commands:
        instructions.extend([
            0x3C090000 | (word >> 16),  # lui $t1, upper bits
            0x35290000 | (word & 0xFFFF),  # ori $t1, $t1, lower bits
            0xAD090000 | port,  # sw $t1, port($t0)
        ])
    instructions.extend([0x1000FFFF, 0])  # branch to self, then nop
    header = bytearray(SECTOR)
    header[:8] = b"PS-X EXE"
    struct.pack_into("<IIII", header, 0x10, 0x80010000, 0, 0x80010000, SECTOR)
    struct.pack_into("<I", header, 0x30, 0x801FFF00)
    code = struct.pack(f"<{len(instructions)}I", *instructions)
    return bytes(header) + code.ljust(SECTOR, b"\0")


def iso_sectors():
    boot = b"BOOT = cdrom:\\RP00.EXE;1\r\nTCB = 4\r\nEVENT = 10\r\nSTACK = 801FFF00\r\n"
    program = executable()
    root = directory_entry(b"\0", 20, SECTOR, True)
    pvd = bytearray(SECTOR)
    pvd[:7] = b"\x01CD001\x01"
    pvd[8:40] = b"PLAYSTATION".ljust(32)
    pvd[40:72] = b"RETRO_PORTAL_SMOKE".ljust(32)
    pvd[80:88] = both(SECTORS, 4)
    pvd[120:124] = both(1, 2)
    pvd[124:128] = both(1, 2)
    pvd[128:132] = both(SECTOR, 2)
    pvd[132:140] = both(10, 4)
    struct.pack_into("<I", pvd, 140, 18)
    struct.pack_into(">I", pvd, 148, 19)
    pvd[156:190] = root
    pvd[881] = 1  # File structure version

    sectors = {
        16: bytes(pvd),
        17: b"\xffCD001\x01",
        18: struct.pack("<BBIHBB", 1, 0, 20, 1, 0, 0),
        19: struct.pack(">BBIHBB", 1, 0, 20, 1, 0, 0),
        20: bytes(root + directory_entry(b"\x01", 20, SECTOR, True)
                  + directory_entry(b"SYSTEM.CNF;1", 21, len(boot))
                  + directory_entry(b"RP00.EXE;1", 22, len(program))),
        21: boot,
        22: program[:SECTOR],
        23: program[SECTOR:],
    }
    for i in range(SECTORS):
        if i >= 32:
            # Payload outside the ISO files keeps both formats larger than
            # one range, including PBP when the blocks are compressed.
            yield hashlib.shake_128(i.to_bytes(4, "little")).digest(SECTOR)
        else:
            yield sectors.get(i, b"").ljust(SECTOR, b"\0")


def bcd(value):
    return (value // 10 << 4) + value % 10


def msf(frame):
    return bytes((bcd(frame // 4500), bcd(frame // 75 % 60), bcd(frame % 75)))


def edc_table():
    for value in range(256):
        for _ in range(8):
            value = (value >> 1) ^ (0xD8018001 if value & 1 else 0)
        yield value


EDC = list(edc_table())
FORWARD = [(i << 1) ^ (0x11D if i & 0x80 else 0) for i in range(256)]
BACKWARD = [0] * 256
for value, doubled in enumerate(FORWARD):
    BACKWARD[value ^ doubled] = value


def ecc(source, major_count, minor_count, major_mult, minor_inc):
    output = bytearray(2 * major_count)
    size = major_count * minor_count
    for major in range(major_count):
        index = (major >> 1) * major_mult + (major & 1)
        a = b = 0
        for _ in range(minor_count):
            value = source[index]
            index = (index + minor_inc) % size
            a = FORWARD[a ^ value]
            b ^= value
        a = BACKWARD[FORWARD[a] ^ b]
        output[major] = a
        output[major + major_count] = a ^ b
    return output


@lru_cache(maxsize=32)
def mode2_payload(data):
    payload = bytearray(b"\0\0\x08\0" * 2 + data)
    checksum = 0
    for value in payload:
        checksum = (checksum >> 8) ^ EDC[(checksum ^ value) & 0xFF]
    payload.extend(struct.pack("<I", checksum))
    payload.extend(ecc(b"\0" * 4 + payload, 86, 24, 2, 86))
    payload.extend(ecc(b"\0" * 4 + payload, 52, 43, 86, 88))
    return payload


def create_raw(path):
    with path.open("wb") as file:
        for i, sector in enumerate(iso_sectors()):
            file.write(b"\0" + b"\xff" * 10 + b"\0" + msf(i + 150) + b"\x02")
            file.write(mode2_payload(sector))


def create_pbp(raw, destination):
    # PSISOIMG index of raw-DEFLATE-compressed 16-sector blocks.
    block = FRAME * 16
    psar = bytearray(0x100000)
    psar[:10] = b"PSISOIMG00"

    def toc(index, track, start, address):
        offset = 0x800 + index * 10
        psar[offset:offset + 10] = bytes([0x41, 0, track]) + msf(start) + b"\0" + address

    toc(0, 0xA0, 0, b"\x01\x20\0")
    toc(1, 0xA1, 0, b"\x01\0\0")
    toc(2, 0xA2, 0, msf(SECTORS + 150))
    toc(3, 1, 0, msf(150))
    with destination.open("wb") as file, raw.open("rb") as data:
        file.write(struct.pack("<4s9I", b"\0PBP", 0x10000, *([0x40] * 8)).ljust(0x40, b"\0"))
        file.seek(0x40 + len(psar))
        offset = 0
        for i in range(SECTORS // 16):
            compressor = zlib.compressobj(1, wbits=-15)
            compressed = compressor.compress(data.read(block)) + compressor.flush()
            if len(compressed) >= block:
                raise ValueError("fixture block did not compress")
            struct.pack_into("<II", psar, 0x4000 + i * 32, offset, len(compressed))
            offset += len(compressed)
            file.write(compressed)
        file.seek(0x40)
        file.write(psar)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--chdman", default="chdman")
    args = parser.parse_args()
    args.directory.mkdir(parents=True, exist_ok=True)
    raw = args.directory / "fixture.bin"
    cue = args.directory / "fixture.cue"
    create_raw(raw)
    cue.write_text(f'FILE "{raw.name}" BINARY\n  TRACK 01 {FORMAT}\n    INDEX 01 00:00:00\n')
    subprocess.run([args.chdman, "createcd", "-c", "none", "-i", cue,
                    "-o", args.directory / "rp001-chd.chd"], check=True)
    create_pbp(raw, args.directory / "rp001-pbp.pbp")
    raw.unlink()
    cue.unlink()


if __name__ == "__main__":
    main()
