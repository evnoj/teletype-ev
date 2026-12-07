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
#   harness-image    the harness's container image (also from harness.mk)
#   harness-elf      teletype.elf, the real firmware, built by the AVR32
#                    toolchain container exactly as for flashing
# Both are incremental. Normally run through mise (mise run test).

# the docker-compatible CLI to run containers with; set yours in mise.local.toml
CONTAINER_TOOL ?= docker
# where the harness is and where built files go; a repo that tests several
# modules together sets both to its own
HARNESS_DIR ?= harness
HARNESS_ARTIFACTS ?= build/harness
HARNESS_MODULE := teletype
HARNESS_VERSION ?= $(shell git describe --always --dirty --exclude '*' 2>/dev/null | tr '[a-z]' '[A-Z]')
# the AVR32 cross toolchain
FIRMWARE_IMAGE ?= docker.io/dewb/monome-build

-include $(HARNESS_DIR)/harness.mk

# module/Makefile derives the version from ../.git/HEAD and ../.git/index, and
# runs git. In a plain checkout mounting it at /target is enough. In a linked
# worktree or a submodule, .git is a file pointing at a git directory
# elsewhere: there the checkout and that git directory are mounted at their
# own paths so git still works in the container, and --old-file lets make
# accept the two missing prerequisites. The stale version file is removed
# because --old-file would keep it.
GIT_COMMON := $(shell git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
ifeq ($(GIT_COMMON),$(CURDIR)/.git)
FIRMWARE_MOUNT := -v "$(CURDIR)":/target
FIRMWARE_MAKE := make
else
FIRMWARE_MOUNT := -v "$(CURDIR)":"$(CURDIR)" -v "$(GIT_COMMON)":"$(GIT_COMMON)" -w "$(CURDIR)"
FIRMWARE_MAKE := rm -f gitversion.c; make -o ../.git/HEAD -o ../.git/index
endif

harness-elf: $(HARNESS_IMAGE_FILE)
	@mkdir -p $(HARNESS_ARTIFACTS)
	$(CONTAINER_TOOL) run --rm $(FIRMWARE_MOUNT) $(FIRMWARE_IMAGE) "cd module; $(FIRMWARE_MAKE)"
	@cmp -s module/teletype.elf $(HARNESS_ARTIFACTS)/teletype.elf || cp module/teletype.elf $(HARNESS_ARTIFACTS)/teletype.elf

.PHONY: harness-elf
