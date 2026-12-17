// Link the exact JSON bytes into read-only memory. The packaged layout is:
// marker, capacity, program size, project size, then the shared data area with
// the program first and the editor project after it. The Brain ignores the project.
.section .rodata.plc_program,"a",%progbits
.balign 4
#ifndef PLC_COMPACT_PROGRAM
.ascii "VEXPLC_PAYLOAD_V2"
.word 1048576
#endif
.global plc_embedded_program_size
plc_embedded_program_size:
.word .Lprogram_end - plc_embedded_program
#ifndef PLC_COMPACT_PROGRAM
.word 0
#endif
.global plc_embedded_program
plc_embedded_program:
.incbin PLC_PROGRAM_FILE
.Lprogram_end:

// Reserve the complete shared data area. A negative size fails assembly.
#ifndef PLC_COMPACT_PROGRAM
.space 1048576 - (.Lprogram_end - plc_embedded_program)
#endif
