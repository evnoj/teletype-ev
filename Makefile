.PHONY: release format \
	clean clean-docs clean-module clean-simulator clean-tests clean-zip

release: teletype.zip

clean: clean-docs clean-module clean-simulator clean-tests

clean-docs:
	cd docs && make clean && cd ..

clean-module:
	cd module && make clean && cd ..

clean-simulator:
	cd simulator && make clean && cd ..

clean-tests:
	cd tests && make clean && cd ..

clean-zip:
	rm -f teletype.zip

teletype.zip: clean-zip
	cd module && make && cd .. && \
	cd docs && make && cd .. && \
	zip -j teletype.zip \
		module/teletype.hex \
		module/flash.sh \
		module/update_firmware.command \
		docs/teletype.pdf \
		docs/teletype.html \
		docs/cheatsheet/cheatsheet.pdf

format:
	git-clang-format -f --style=file main

format-all:
	find . -type f -name "*.c" -o -name "*.h" | xargs clang-format -style=file -i

################################################################################
# Emulator test harness (see README: End-to-end tests).
#
# The harness runs built files and never builds them; these targets make what
# it needs, in $(HARNESS_ARTIFACTS):
#   harness-native   teletype.native, this firmware compiled for Linux against
#                    the harness's mock hardware (rules in harness/harness.mk)
#   harness-elf      teletype.elf, the real firmware, built by the AVR32
#                    toolchain container exactly as for flashing
# Both are incremental. Normally run through mise (mise run test).

# the docker-compatible CLI to run containers with; set yours in mise.local.toml
CONTAINER_TOOL ?= docker
HARNESS_ARTIFACTS ?= build/harness
HARNESS_MODULE := teletype
HARNESS_VERSION ?= $(shell git describe --always --dirty --exclude '*' 2>/dev/null | tr '[a-z]' '[A-Z]')
# the AVR32 cross toolchain
FIRMWARE_IMAGE ?= docker.io/dewb/monome-build

-include harness/harness.mk

# module/Makefile derives the version from ../.git/HEAD and ../.git/index. In
# a linked git worktree .git is a file, so those don't exist: --old-file lets
# make accept that, and mounting the main checkout at its own path (rather
# than /target) lets git inside the container follow the worktree's gitdir.
# The stale version file is removed because --old-file would keep it.
GIT_MAIN := $(patsubst %/.git,%,$(shell git rev-parse --path-format=absolute --git-common-dir 2>/dev/null))
ifeq ($(GIT_MAIN),$(CURDIR))
FIRMWARE_MOUNT := -v "$(CURDIR)":/target
FIRMWARE_MAKE := make
else
FIRMWARE_MOUNT := -v "$(GIT_MAIN)":"$(GIT_MAIN)" -w "$(CURDIR)"
FIRMWARE_MAKE := rm -f gitversion.c; make -o ../.git/HEAD -o ../.git/index
endif

harness-elf: $(HARNESS_IMAGE_FILE)
	$(CONTAINER_TOOL) run --rm $(FIRMWARE_MOUNT) $(FIRMWARE_IMAGE) "cd module; $(FIRMWARE_MAKE)"
	@cmp -s module/teletype.elf $(HARNESS_ARTIFACTS)/teletype.elf || cp module/teletype.elf $(HARNESS_ARTIFACTS)/teletype.elf

.PHONY: harness-elf
