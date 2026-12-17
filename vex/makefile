# Adapted from the official VEX V5 empty project template; see vex/README.md.
VERBOSE = 0
include vex/mkenv.mk

# Clang supports C++17; the V5 standard library is older. Keep JSON's
# documented C++11 library compatibility mode and use experimental string_view.
CXX_FLAGS := $(filter-out -std=gnu++11,$(CXX_FLAGS)) -std=gnu++17 -DPLC_VEX_LEGACY_STDLIB -DJSON_HAS_CPP_11 -D_GLIBCXX_USE_C99=1
# The SDK linker script defaults to a 1 MiB heap, too small for a 1 MiB
# JSON document plus bounded parser/program storage. Use its supported symbols.
LNK_FLAGS := --defsym=_HEAP_SIZE=0x1000000 --defsym=_STACK_SIZE=0x10000 $(LNK_FLAGS)
# VS Code Build/Download uses the embedded bench program by default.
ifeq ($(PROGRAM_SOURCE),sd)
BUILD = build/sd
CXX_FLAGS += -DPLC_PROGRAM_FROM_SD
else
EMBEDDED_PROGRAM = tests/fixtures/latch.vex-plc.json
ifeq ($(PROGRAM_SOURCE),compact)
BUILD = build/compact
EMBEDDED_FLAGS = -DPLC_COMPACT_PROGRAM
endif
endif

INC_F = include ../runtime/include ../runtime/third_party
INC += $(addprefix -I,$(INC_F))
# Sort so link order, and the binary, do not depend on the filesystem.
SRC_C = $(sort $(wildcard src/*.cpp))
OBJ = $(patsubst src/%.cpp,$(BUILD)/app/%.o,$(SRC_C))
OBJ += $(BUILD)/runtime/interpreter.o $(BUILD)/runtime/loader.o
ifdef EMBEDDED_PROGRAM
OBJ += $(BUILD)/app/embedded_program.o
endif
SRC_H = $(wildcard include/plc_vex/*.hpp) $(wildcard ../runtime/include/plc/*.hpp)
SRC_A = makefile

all: $(BUILD)/$(PROJECT).bin

$(BUILD)/app/%.o: src/%.cpp $(SRC_H) makefile
	$(Q)$(MKDIR)
	$(Q)$(CXX) $(CXX_FLAGS) $(INC) -MMD -MP -c -o $@ $<

$(BUILD)/runtime/%.o: ../runtime/src/%.cpp $(SRC_H) makefile
	$(Q)$(MKDIR)
	$(Q)$(CXX) $(CXX_FLAGS) $(INC) -MMD -MP -c -o $@ $<

ifdef EMBEDDED_PROGRAM
$(BUILD)/app/embedded_program.o: src/embedded_program.S $(EMBEDDED_PROGRAM) makefile
	$(Q)$(MKDIR)
	$(Q)$(CC) $(CFLAGS_CL) $(CFLAGS_V7) $(EMBEDDED_FLAGS) -DPLC_PROGRAM_FILE='"$(EMBEDDED_PROGRAM)"' -c -o $@ $<
endif

-include $(OBJ:.o=.d)
include vex/mkrules.mk
