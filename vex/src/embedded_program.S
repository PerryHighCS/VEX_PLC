// Link the exact JSON bytes into read-only memory.
.section .rodata.plc_program,"a",%progbits
.balign 4
#ifndef PLC_COMPACT_PROGRAM
.ascii "VEXPLC_PAYLOAD_V1"
.word 1048576
#endif
.global plc_embedded_program_size
plc_embedded_program_size:
.word .Lprogram_end - plc_embedded_program
.global plc_embedded_program
plc_embedded_program:
.incbin PLC_PROGRAM_FILE
.Lprogram_end:

// Reserve the complete IR file limit. A negative size fails assembly.
#ifndef PLC_COMPACT_PROGRAM
.space 1048576 - (.Lprogram_end - plc_embedded_program)
#endif
