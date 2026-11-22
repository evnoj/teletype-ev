#include "read_mode.h"

#include <string.h>

// this
#include "edit_mode.h"
#include "flash.h"
#include "globals.h"
#include "keyboard_helper.h"
#include "pattern_mode.h"

// libavr32
#include "font.h"
#include "region.h"
#include "util.h"

// asf
#include "conf_usb_host.h"  // needed in order to include "usb_protocol_hid.h"
#include "usb_protocol_hid.h"

typedef enum { READ_VIEW_SCRIPTS, READ_VIEW_PATTERNS } read_view_t;

static uint8_t read_scene;
static bool has_scene;
static read_view_t view;
static uint8_t script;
static uint8_t line_no1, line_no2;
static uint8_t pattern;
static uint8_t base;
static uint8_t offset;
static bool dirty;

static void process_script_keys(uint8_t k, uint8_t m);
static void process_pattern_view_keys(uint8_t k, uint8_t m);

void set_read_mode() {
    dirty = true;
}

void set_read_mode_scene(uint8_t scene) {
    if (!has_scene || scene != read_scene) {
        line_no1 = line_no2 = 0;
        base = offset = 0;
    }
    read_scene = scene;
    has_scene = true;
    dirty = true;
}

bool read_mode_has_scene() {
    return has_scene;
}

void toggle_read_view() {
    if (view == READ_VIEW_SCRIPTS)
        view = READ_VIEW_PATTERNS;
    else
        view = READ_VIEW_SCRIPTS;
    dirty = true;
}

void process_read_keys(uint8_t k, uint8_t m, bool is_held_key) {
    if (view == READ_VIEW_SCRIPTS)
        process_script_keys(k, m);
    else
        process_pattern_view_keys(k, m);
}

static void process_script_keys(uint8_t k, uint8_t m) {
    uint8_t len = flash_scene_script(read_scene, script)->l;
    uint8_t last = max(1, len) - 1;

    // <down>, C-n or C-j: line down
    if (match_no_mod(m, k, HID_DOWN) || match_ctrl(m, k, HID_N) ||
        match_ctrl(m, k, HID_J)) {
        if (line_no1 < last) line_no1++;
        line_no2 = line_no1;
        dirty = true;
    }
    // <up>, C-p or C-k: line up
    else if (match_no_mod(m, k, HID_UP) || match_ctrl(m, k, HID_P) ||
             match_ctrl(m, k, HID_K)) {
        if (line_no1) line_no1--;
        line_no2 = line_no1;
        dirty = true;
    }
    // shift-<down> or C-S-n: expand selection down
    else if (match_shift(m, k, HID_DOWN) || match_shift_ctrl(m, k, HID_N)) {
        if (line_no2 < last) {
            line_no2++;
            dirty = true;
        }
    }
    // shift-<up> or C-S-p: expand selection up
    else if (match_shift(m, k, HID_UP) || match_shift_ctrl(m, k, HID_P)) {
        if (line_no2) {
            line_no2--;
            dirty = true;
        }
    }
    // [: previous script
    else if (match_no_mod(m, k, HID_OPEN_BRACKET)) {
        if (script)
            script--;
        else
            script = EDITABLE_SCRIPT_COUNT - 1;
        len = flash_scene_script(read_scene, script)->l;
        line_no1 = min(line_no1, max(1, len) - 1);
        line_no2 = line_no1;
        dirty = true;
    }
    // ]: next script
    else if (match_no_mod(m, k, HID_CLOSE_BRACKET)) {
        script++;
        if (script >= EDITABLE_SCRIPT_COUNT) script = 0;
        len = flash_scene_script(read_scene, script)->l;
        line_no1 = min(line_no1, max(1, len) - 1);
        line_no2 = line_no1;
        dirty = true;
    }
    // C-c or alt-c: copy selected lines
    else if (match_ctrl(m, k, HID_C) || match_alt(m, k, HID_C)) {
        if (line_no1 >= len) return;
        const scene_script_t *s = flash_scene_script(read_scene, script);
        copy_buffer_len = 0;
        for (u8 l = min(line_no1, line_no2); l <= max(line_no1, line_no2); l++)
            print_command(&s->c[l], copy_buffer[copy_buffer_len++]);
    }
}

static void process_pattern_view_keys(uint8_t k, uint8_t m) {
    const scene_pattern_t *p = flash_scene_patterns(read_scene);

    if (process_pattern_nav_keys(k, m, p, &pattern, &base, &offset)) {
        dirty = true;
    }
    // alt-c: copy value
    else if (match_alt(m, k, HID_C)) {
        set_pattern_copy_value(p[pattern].val[base + offset]);
    }
}

uint8_t screen_refresh_read() {
    if (!dirty) { return 0; }

    if (view == READ_VIEW_SCRIPTS) {
        draw_script_lines(flash_scene_script(read_scene, script),
                          min(line_no1, line_no2), max(line_no1, line_no2));
        region_fill(&line[6], 0);

        char prefix = script + '1';
        if (script == METRO_SCRIPT)
            prefix = 'M';
        else if (script == INIT_SCRIPT)
            prefix = 'I';

        char s[40] = { prefix, ' ', '/', 0 };
        itoa(read_scene, s + 3, 10);
        size_t len = strlen(s);
        while (len < sizeof(s) - 1) s[len++] = '/';
        s[len] = 0;

        region_fill(&line[7], 0);
        font_string_region_clip(&line[7], s, 0, 0, 0xf, 0);
    }
    else {
        const scene_pattern_t *p = flash_scene_patterns(read_scene);
        draw_patterns(p, offset, false);

        char s[32];
        itoa(p[pattern].val[base + offset], s, 10);
        font_string_region_clip_right(&line[base], s, (pattern + 1) * 30 + 4, 0,
                                      0xf, 0);

        for (uint8_t y = 0; y < 64; y++) {
            line[y >> 3].data[(y & 0x7) * 128 + 10] = 4;
        }
    }

    dirty = false;

    return 0xFF;
}
