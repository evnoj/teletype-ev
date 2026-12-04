# changes from upstream
## from branch: keyboard-mods
branch `keyboard-mods` has modifications to the keyboard input handling, to suit my desired ergonomics

## bindings
### text editing
- ctrl+h: move cursor left
- ctrl+l: move cursor right
- ctrl+b: move left by one word
- ctrl+w: move right by one word
- ctrl+backspace: delete from cursor to beginning of word

### edit mode
- ctrl+/: toggle line comment
- ctrl+j: line down
- ctrl+k: line up

### tracker mode
- h: move left
- j: move down
- k: move up
- l: move right
- ctrl+h: move to the very left
- ctrl+j: move a page down 
- ctrl+k: move a page up
- ctrl+l: move to the very right

### live mode
- ctrl+j: history next
- ctrl+k: history previous

# teletype

monome eurorack module

http://monome.org/docs/teletype

## Directories

- `src`: source code for the teletype algorithm
- `module`: `main.c` and additional code for the Eurorack module (e.g. IO and UI)
- `tests`: algorithm tests, plus end-to-end tests of the module (`tests/e2e`)
- `harness`: emulator test harness (submodule), with two backends: the firmware
  built for the host against mock hardware, and the real AVR32 binary in an
  instruction-level emulator
- `simulator`: a (very) simple teletype command parser and simulator
- `docs`: files used to generate the teletype manual

## Building

See the [libavr32 repo][libavr32] for more detailed instructions. You will also need `ragel` installed and on the path, see below.

Alternatively, if you have Docker installed, you can quickly get
building with a [Docker image](https://github.com/Dewb/monome-build)
that has all the dependencies set up:

```bash
git clone --recursive --config core.autocrlf=input https://github.com/monome/teletype
docker run --rm -it -v"$(pwd)/teletype":/target dewb/monome-build bash
make
```

The reasoning behind these options:

```
git
  --recursive                   # clone libavr32 and unity submodules
  --config core.autocrlf=input  # if on Windows, avoid adding CRLF line endings that can break compile scripts

docker
  --rm                          # delete the container after exiting it
  -it                           # keep stdin attached, allocate tty
  -v"$(pwd)/teletype":/target  # mount the ./teletype directory at /target inside the container
```

**Make sure that the `libavr32` submodule is correctly checked out**

```bash
cd module
make clean
make
./flash.sh
```

## Tests

To run the tests:

```bash
cd tests
make clean  # only needed if you've built the module code
make test
```

In the case of line ending issues `make test` may fail, in this case
`make tests && ./tests` might work better.

### End-to-end tests

`tests/e2e` holds behavior tests that run the whole firmware, unmodified, in an
emulator. They type on the keyboard, read the screen, send triggers, and measure CV
and TR outputs on virtual time, through the TypeScript API of the
[avr32-emulator-harness](harness/README.md) submodule.

```bash
mise run test          # build what is needed, then run tests/e2e/*.test.ts
```

You need [mise](https://mise.jdx.dev), node 24 or later, make, and a container
tool. Containers are run with `docker` unless you say otherwise in a
`mise.local.toml` (gitignored):

```toml
[env]
CONTAINER_TOOL = "podman"
```

The first run builds the harness image, which takes a minute or two.

#### How it fits together

The harness runs built firmware and never builds it. This repo builds what the
harness needs into `build/harness/` (gitignored), with make so that rebuilds are
incremental, and the tests expect to find it there:

- `build/harness/teletype.native`: the firmware compiled for Linux against the
  harness's mock hardware (`make harness-native`, rules from `harness/harness.mk`).
- `build/harness/teletype.elf`: the real AVR32 firmware, the same build you flash
  (`make harness-elf`, which runs `module/Makefile` in the toolchain container).
- `build/harness/.image`: the id of the harness image (`make harness-image`).

The mise tasks wrap those targets:

- `mise run test`: build the native binary and run the tests on it. Seconds. Use
  while iterating.
- `mise run test:avr32`: build the ELF and run the same tests on the real binary. A
  few minutes. Use to confirm.
- `mise run build`: build both artifacts without testing.
- `mise run harness -- ARGS`: the harness CLI, e.g.
  `mise run harness -- start teletype`.
- `mise run harness:down`: stop this checkout's harness container.
- `mise run perf`: instruction counts for `tests/perf/busy-scene.ts`.

To run a subset, call node directly once the artifacts exist:
`node --test tests/e2e/live.test.ts` (add `AVR32_HARNESS_BACKEND=avr32` for the real
binary).

`tests/e2e/i2c-realistic.test.ts` tests teletype as an i2c leader on a bus that
behaves like the wire (`{ i2c: "realistic" }`, see the harness README and
`harness/avr32emu/I2C.md`): byte timing, an empty bus, stuck lines, and two
teletypes arbitrating. It needs the real firmware's TWI driver, so it only runs
under `mise run test:avr32`; on the native backend one test checks that the
mode is refused. Tests marked "(finding)" assert what the firmware does today
where that is a bug (`harness/avr32emu/BUGS.md`, "i2c"); the `todo` next to
them says what it should do.

`tests/e2e/i2c-whimsical.test.ts` runs teletype with Just Friends and W/ running
their own firmware: the vendor images on the harness's models of their boards.
It checks that the JF and W/ ops do on the module what they say, on both kinds
of bus, and records two findings about the bus. It is skipped unless
`build/harness/justfriends.elf` and `wslash.elf` exist; those artifacts are
packed from the images by `harness/tools/pack-arm-image.mjs`
(`harness/armemu/README.md`), which this repo does not do because it does not
hold the images.

#### Two emulators

The same tests and commands run on either of the harness's backends:

- **native** (the default) runs `teletype.native`. It is fast, a few seconds for the
  whole suite, and is what you want while writing code or tests.
- **avr32** runs `teletype.elf`, the binary you would flash, in an
  instruction-level emulator of the AT32UC3B0512 (`harness/avr32emu/`). It is much
  slower but behaves like the hardware: real boot and instruction timing,
  interrupts that preempt the main loop, the firmware's own 1001.6 Hz tick, and CPU
  exceptions where the native build would quietly carry on or crash the host
  process.

Use avr32 to confirm a native result, to chase a timing or memory bug, or as a pass
before flashing. Both backends should agree. Where they legitimately differ is
timing, so a test that samples exactly at a poll edge can pass on one and fail on
the other:

- boot takes the firmware's real init time, about 1.5 s of virtual time, so
  absolute timestamps and `TIME` are offset by it
- the tick is the firmware's own 1001.6 Hz rather than an ideal 1 kHz
- input is seen at the firmware's next poll: 47 ms for the keyboard, 20 ms for a
  grid or arc, 50 ms for the front button

Advance a little past the poll before asserting, rather than assuming an input
takes effect at once. `harness/avr32emu/BUGS.md` lists firmware bugs that only the
avr32 backend shows, with steps to reproduce them on hardware.

#### Exploring by hand, or from a script

Each checkout gets its own harness container, started on first use. Instances
(running modules) persist in it between commands:

```bash
H="mise run harness --"
$H start teletype           # boots a teletype; add --backend avr32 for the real binary
$H run "CV 1 V 5" "TR.P 2"  # type commands in live mode
$H screen                   # decoded screen text (--png FILE for an image)
$H state                    # CV volts, TR states, mode
$H log --type cv,tr         # timestamped output changes
$H stop
```

For anything with loops or waits, write a short TypeScript file against the same
API the tests use and run it with `node`; see "Scripting" in `harness/README.md`.

## Ragel

The [Ragel state machine compiler][ragel] is required to build the firmware. It needs to be installed and on the path:

```bash
brew install ragel  # Homebrew (OSX)
apt install ragel   # Debian / Ubuntu / WSL (Windows 10)
pacman -Sy ragel    # Arch Linux / MSYS2 (Windows)
```

Version 6.9 is known to work.

See section 6.3 in the Ragel manual for information on the `=>` scanner constructor used.

## Adding a new `OP` or `MOD` (a.k.a. `PRE`)

If you want to add a new `OP` or `MOD`, please create the relevant `tele_op_t` or `tele_mod_t` in the `src/ops` directory. You will then need to reference it in the following places:

- `src/ops/op.c`: add a reference to your struct to the relevant table, `tele_ops` or `tele_mods`. Ideally grouped with other ops from the same file.
- `src/ops/op_enum.h`: please run `python3 utils/op_enums.py` to generate this file.
- `src/match_token.rl`: add an entry to the Ragel list to match the token to the struct. Again, please try to keep the order in the list sensible.
- `module/config.mk`: add a reference to any added .c files in the CSRCS list.
- `tests/Makefile`: add a reference to any added .c files in /src, replacing ".c" with ".o", in the tests: recipe.
- `simulator/Makefile`: add a reference to any added .c files in /src, replacing ".c" with ".o", in the OBJS list.

There is a test that checks to see if the above have all been entered correctly. (See above to run tests.)

## Code Formatting

To format the code using `clang-format`, run `make format` in the project's root directory. This will _only_ format code that has not been commited, it will format _both_ staged and unstaged code.

To format all the code in this repo, run `make format-all`.

[libavr32]: https://github.com/monome/libavr32
[ragel]: http://www.colm.net/open-source/ragel/

## Documentation

In order to build the documentation you will need Python 3.6 or greater, [Pandoc][], as well as the Python libraries specified in the [`requirements.pip`][requirements.pip] file. In addition, to generate the PDF output you will also require [TexLive][], [TinyTeX][], or [MacTex][].

On macOS the dependencies aside from TinyTeX can be installed with `brew`.

```bash
brew install python3
brew install pandoc
cd utils
pip3 install -r requirements.pip
```

To install TinyTeX on macOS, as well as the `titlesec` package that pandoc needs, do the following.
```bash
curl -sL "https://yihui.org/tinytex/install-bin-unix.sh" | sh
tlmgr install titlesec
fmtutil-sys -all
```
As opposed to TeXLive or MacTeX, TinyTeX is "only" a 105MB install.
(Note: `fmtutil-sys` will produce copious output.)

On Linux I would suggest using [`virtualenv`][virtualenv] to install all the Python dependencies (including those in the [`requirements.pip`][requirements.pip] file), and to ensure that the `python3` binary is version 3.6 or greater instead of the default of your distro.

[virtualenv]: https://virtualenv.pypa.io/en/stable/

To generate the documentation:

```bash
cd docs
make               # build both teletype.pdf and teletype.html
make teletype.pdf  # build just teletype.pdf (requires TexLive or MacTex)
make teletype.html # build just teletype.html
```

[requirements.pip]: utils/requirements.pip
[Pandoc]: http://pandoc.org/
[TinyTeX]: https://yihui.org/tinytex/
[TexLive]: https://www.tug.org/texlive/
[MacTex]: https://www.tug.org/mactex/

## Making a Release

To create a `teletype.zip` file containing:

 - `teletype.hex`
 - `flash.sh`
 - `update_firmware.command`
 - `teletype.pdf`

Run `make release` in the project's root directory
