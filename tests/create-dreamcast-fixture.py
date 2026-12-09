#!/usr/bin/env python3
"""Original SH-4 Dreamcast direct-framebuffer test, without proprietary BIOS or ROM.

Build a minimal little-endian ELF32 executable for Flycast's Reios ELF loader.
The program programs video registers and continuously fills the first half of a
640x480 RGB565 framebuffer green and the second half magenta. No SDK required.
"""
import argparse
import struct
from pathlib import Path

ENTRY = 0x8C010000
FILE_OFFSET = 0x1000
WIDTH, HEIGHT = 640, 480


def program():
    code = []
    literals = []
    loads = []

    def emit(word):
        assert 0 <= word <= 0xFFFF
        code.append(word)

    def literal(register, value):
        if value not in literals:
            literals.append(value)
        loads.append((len(code), register, literals.index(value)))
        emit(0)

    def store(address, value):
        literal(1, address)
        literal(0, value)
        emit(0x2102)  # mov.l r0,@r1

    def branch(target, opcode, bits):
        disp = target - len(code) - 2
        assert -(1 << (bits - 1)) <= disp < (1 << (bits - 1))
        emit(opcode | (disp & ((1 << bits) - 1)))

    # Dreamcast PVR2: progressive 640x480, RGB565, 27 MHz pixel clock.
    # Register fields correspond to Flycast core/hw/pvr/pvr_regs.h.
    # Blank during setup; both framebuffer starts at VRAM offset zero.
    store(0xA05F80E8, 8)
    registers = {
        0x44: 0x00800004,  # FB_R_CTRL: disabled, RGB565, full pixel clock
        0x50: 0,          # FB_R_SOF1
        0x54: 0,          # FB_R_SOF2
        0x5C: (1 << 20) | ((HEIGHT - 1) << 10) | (WIDTH // 2 - 1),
        0xCC: (21 << 16) | 520,  # SPG_VBLANK_INT
        0xD0: 0x100,      # SPG_CONTROL: progressive
        0xD4: (126 << 16) | 837,
        0xD8: (524 << 16) | 857,
        0xDC: (36 << 16) | 516,
        0xE8: 0,          # VO_CONTROL: unblank, no pixel doubling
        0xEC: 172,
        0xF0: (40 << 16) | 40,
        0xF4: 0x400,      # SCALER_CTL
    }
    for offset, value in registers.items():
        store(0xA05F8000 + offset, value)
    store(0xA05F8044, 0x00800005)  # Enable scanout.

    # A5000000 is the linear 32-bit VRAM window. Each store writes two pixels.
    repeat = len(code)
    literal(1, 0xA5000000)
    for color in (0x07E007E0, 0xF81FF81F):
        literal(0, color)
        literal(2, WIDTH * HEIGHT // 4)
        loop = len(code)
        emit(0x2102)  # mov.l r0,@r1
        emit(0x7104)  # add #4,r1
        emit(0x4210)  # dt r2
        branch(loop, 0x8B00, 8)  # bf loop, no delay slot
    # An independent execution witness in guest main RAM, outside the ELF.
    # Write only after both pixel loops have actually completed.
    store(0x8C020000, 0x52504443)
    branch(repeat, 0xA000, 12)  # bra repeat
    emit(0x0009)  # nop, delay slot

    if len(code) % 2:
        emit(0x0009)
    pool = len(code) * 2
    for index, register, literal_index in loads:
        # SH4 MOV.L @(disp,PC),Rn uses (PC+4)&~3 and unsigned word displacement.
        distance = pool + 4 * literal_index - ((index * 2 + 4) & ~3)
        assert distance >= 0 and distance % 4 == 0 and distance // 4 <= 255
        code[index] = 0xD000 | (register << 8) | (distance // 4)
    return struct.pack(f"<{len(code)}H", *code) + struct.pack(f"<{len(literals)}I", *literals)


def elf():
    payload = program()
    ident = b"\x7fELF" + bytes((1, 1, 1, 0)) + bytes(8)
    # ELF32, ET_EXEC, EM_SH, SH4 flags; one PT_LOAD, no section table.
    header = struct.pack("<16sHHIIIIIHHHHHH", ident, 2, 42, 1, ENTRY, 52, 0, 9,
                         52, 32, 1, 0, 0, 0)
    segment = struct.pack("<IIIIIIII", 1, FILE_OFFSET, ENTRY, ENTRY,
                          len(payload), len(payload), 7, 0x1000)
    return (header + segment).ljust(FILE_OFFSET, b"\0") + payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    data = elf()
    with args.output.open("xb") as file:
        file.write(data)
    print(f"Generated original Dreamcast SH4 ELF: {args.output} ({len(data)} bytes)")


if __name__ == "__main__":
    main()
