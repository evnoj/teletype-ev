#include "pattern_mode.h"

// this
#include "globals.h"
#include "keyboard_helper.h"

// tables
#include "table.h"

// teletype
#include "teletype.h"
#include "teletype_io.h"

// libavr32
#include "font.h"
#include "region.h"
#include "util.h"

// asf
#include "conf_usb_host.h"  // needed in order to include "usb_protocol_hid.h"
#include "usb_protocol_hid.h"

static int16_t value_copy_buffer;
static uint8_t pattern;  // which pattern are we editting
static uint8_t base;     // base + offset determine what we are editting
static uint8_t offset;

static bool dirty;
static bool editing_number;
static int32_t edit_buffer;
static bool edit_negative;

// teletype_io.h
void tele_pattern_updated() {
    dirty = true;
}

void set_pattern_mode() {
    dirty = true;
    editing_number = false;
    edit_negative = false;
    edit_buffer = 0;
}

uint8_t get_pattern_offset() {
    return offset;
}

void set_pattern_offset(uint8_t o) {
    base = 0;
    offset = o;
    dirty = true;
}

void set_pattern_selected_value(uint8_t p, uint8_t offset) {
    pattern = p;
    base = offset;
    dirty = true;
}

void set_pattern_copy_value(int16_t value) {
    value_copy_buffer = value;
}

void pattern_up() {
    editing_number = false;
    if (base)
        base--;
    else if (offset)
        offset--;
    dirty = true;
}

void pattern_down() {
    editing_number = false;
    base++;
    if (base == 8) {
        base = 7;
        if (offset < 56) { offset++; }
    }
    dirty = true;
}

static int16_t transpose_n_value(int16_t value, int8_t interval) {
    uint8_t last_note = 127;
    if (interval > last_note) { interval = last_note; }
    else if (interval < -last_note) { interval = -last_note; }
    if (value > table_n[last_note]) {
        uint8_t idx = last_note;
        if (interval < 0) idx++;
        return table_n[(idx + interval) % (last_note + 1)];
    }
    int16_t new_value = 0;
    for (int i = 0; i <= last_note; i++) {
        if (table_n[i] >= value) {
            int8_t j = i + interval;
            if (table_n[i] > value && interval > 0)
                j--;  // quantize to lower note
            if (j > last_note) { j = j % last_note + 1; }
            else if (j < 0) { j = j + last_note + 1; }
            new_value = table_n[j];
            break;
        }
    }
    return new_value;
}

void note_nudge(int8_t semitones) {
    if (editing_number) {
        edit_buffer = transpose_n_value(edit_buffer, semitones);
    }
    else {
        int16_t pattern_val =
            ss_get_pattern_val(&scene_state, pattern, base + offset);
        int16_t new_val = transpose_n_value(pattern_val, semitones);
        ss_set_pattern_val(&scene_state, pattern, base + offset, new_val);
    }
    dirty = true;
}

static void go_to_entry(int16_t i, uint8_t *b, uint8_t *o) {
    if (i > 0) {
        *o = (i >> 3) << 3;
        *b = i & 0x7;
        int8_t delta = *b - 3;
        if ((*o + delta > 0) && (*o + delta < 56)) {
            *o += delta;
            *b = 3;
        }
    }
    else {
        *o = 0;
        *b = 0;
    }
}

bool process_pattern_nav_keys(uint8_t k, uint8_t m, const scene_pattern_t *p,
                              uint8_t *pat, uint8_t *b, uint8_t *o) {
    // <down> or j: move down
    if (match_no_mod(m, k, HID_DOWN) || match_no_mod(m, k, HID_J)) {
        (*b)++;
        if (*b == 8) {
            *b = 7;
            if (*o < 56) { (*o)++; }
        }
    }
    // alt-<down> or ctrl-j: move a page down
    else if (match_alt(m, k, HID_DOWN) || match_ctrl(m, k, HID_J)) {
        if (*o < 48)
            *o += 8;
        else {
            *o = 56;
            *b = 7;
        }
    }
    // <up> or k: move up
    else if (match_no_mod(m, k, HID_UP) || match_no_mod(m, k, HID_K)) {
        if (*b)
            (*b)--;
        else if (*o)
            (*o)--;
    }
    // alt-<up> or ctrl-k: move a page up
    else if (match_alt(m, k, HID_UP) || match_ctrl(m, k, HID_K)) {
        if (*o > 8) { *o -= 8; }
        else {
            *o = 0;
            *b = 0;
        }
    }
    // <left> or h: move left
    else if (match_no_mod(m, k, HID_LEFT) || match_no_mod(m, k, HID_H)) {
        if (*pat > 0) (*pat)--;
    }
    // alt-<left> or ctrl-h: move to the very left
    else if (match_alt(m, k, HID_LEFT) || match_ctrl(m, k, HID_H)) {
        *b = 0;
        *o = 0;
    }
    // <right> or l: move right
    else if (match_no_mod(m, k, HID_RIGHT) || match_no_mod(m, k, HID_L)) {
        if (*pat < 3) (*pat)++;
    }
    // alt-<right> or ctrl-l: move to the very right
    else if (match_alt(m, k, HID_RIGHT) || match_ctrl(m, k, HID_L)) {
        *b = 7;
        *o = 56;
    }
    // alt-l: go to current length entry
    else if (match_alt(m, k, HID_L)) { go_to_entry(p[*pat].len - 1, b, o); }
    // alt-s: go to start entry
    else if (match_alt(m, k, HID_S)) { go_to_entry(p[*pat].start, b, o); }
    // alt-e: go to end entry
    else if (match_alt(m, k, HID_E)) { go_to_entry(p[*pat].end, b, o); }
    else
        return false;
    return true;
}

void process_pattern_keys(uint8_t k, uint8_t m, bool is_held_key) {
    if (process_pattern_nav_keys(k, m, ss_patterns_ptr(&scene_state), &pattern,
                                 &base, &offset)) {
        editing_number = false;
        dirty = true;
    }
    // [: decrement by 1
    else if (match_no_mod(m, k, HID_OPEN_BRACKET)) {
        if (editing_number) {
            if (edit_buffer == INT16_MIN)
                edit_buffer = INT16_MAX;
            else
                edit_buffer -= 1;
            dirty = true;
        }
        else {
            int16_t v =
                ss_get_pattern_val(&scene_state, pattern, base + offset);
            if (v == INT16_MIN)
                ss_set_pattern_val(&scene_state, pattern, base + offset,
                                   INT16_MAX);
            else
                ss_set_pattern_val(&scene_state, pattern, base + offset, v - 1);
            dirty = true;
        }
    }
    // ]: increment by 1
    else if (match_no_mod(m, k, HID_CLOSE_BRACKET)) {
        if (editing_number) {
            if (edit_buffer == INT16_MAX)
                edit_buffer = INT16_MIN;
            else
                edit_buffer += 1;
            dirty = true;
        }
        else {
            int16_t v =
                ss_get_pattern_val(&scene_state, pattern, base + offset);
            if (v == INT16_MAX)
                ss_set_pattern_val(&scene_state, pattern, base + offset,
                                   INT16_MIN);
            else
                ss_set_pattern_val(&scene_state, pattern, base + offset, v + 1);
            dirty = true;
        }
    }
    // alt-[: decrement by 1 semitone
    else if (match_alt(m, k, HID_OPEN_BRACKET)) { note_nudge(-1); }
    // alt-]: increment by 1 semitone
    else if (match_alt(m, k, HID_CLOSE_BRACKET)) { note_nudge(1); }
    // ctrl-[: decrement by a fifth (7 semitones)
    else if (match_ctrl(m, k, HID_OPEN_BRACKET)) { note_nudge(-7); }
    // ctrl-]: increment by a fifth (7 semitones)
    else if (match_ctrl(m, k, HID_CLOSE_BRACKET)) { note_nudge(7); }
    // sh-[: decrement by 1 octave
    else if (match_shift(m, k, HID_OPEN_BRACKET)) { note_nudge(-12); }
    // sh-]: increment by 1 octave
    else if (match_shift(m, k, HID_CLOSE_BRACKET)) { note_nudge(12); }
    // alt-<0-9>: transpose up by numeric semitones
    else if (mod_only_alt(m) && k >= HID_1 && k <= HID_0) {
        uint8_t n = (k - HID_1 + 1);  // convert HID numbers to decimal,
                                      // leave 0 = 10 semitones
        if (n == 1) n = 11;  // 1 = 11 semitones since we already have alt-[ ]
        note_nudge(n);
    }
    // sh-alt-<0-9>: transpose down by numeric semitones
    else if (mod_only_shift_alt(m) && k >= HID_1 && k <= HID_0) {
        uint8_t n = (k - HID_1 + 1);  // convert HID numbers to decimal,
                                      // leave 0 = 10 semitones
        if (n == 1) n = 11;  // 1 = 11 semitones since we already have alt-[ ]
        note_nudge(-n);
    }
    // <backspace>: delete a digit
    else if (match_no_mod(m, k, HID_BACKSPACE)) {
        if (editing_number)
            edit_buffer /= 10;
        else {
            editing_number = true;
            edit_buffer =
                ss_get_pattern_val(&scene_state, pattern, base + offset) / 10;
        }
        dirty = true;
    }
    // shift-<backspace>: delete an entry, shift numbers up
    else if (match_shift(m, k, HID_BACKSPACE)) {
        editing_number = false;
        for (size_t i = base + offset; i < 63; i++) {
            int16_t v = ss_get_pattern_val(&scene_state, pattern, i + 1);
            ss_set_pattern_val(&scene_state, pattern, i, v);
        }

        uint16_t l = ss_get_pattern_len(&scene_state, pattern);
        if (l > base + offset) ss_set_pattern_len(&scene_state, pattern, l - 1);
        dirty = true;
    }
    // <enter>: commit edit, extend pattern length
    else if (match_no_mod(m, k, HID_ENTER)) {
        // commit an edit if active
        if (editing_number) {
            ss_set_pattern_val(&scene_state, pattern, base + offset,
                               edit_buffer);
            editing_number = false;
            edit_negative = false;
        }
        uint16_t l = ss_get_pattern_len(&scene_state, pattern);
        if (base + offset == l && l < 64)
            ss_set_pattern_len(&scene_state, pattern, l + 1);
        dirty = true;
    }
    // shift-<enter>: duplicate entry and shift downwards (increase length only
    // if on the entry immediately after the current length)
    else if (match_shift(m, k, HID_ENTER)) {
        // commit an edit before duplication
        if (editing_number) {
            ss_set_pattern_val(&scene_state, pattern, base + offset,
                               edit_buffer);
            editing_number = false;
            edit_negative = false;
        }
        for (int i = 63; i > base + offset; i--) {
            int16_t v = ss_get_pattern_val(&scene_state, pattern, i - 1);
            ss_set_pattern_val(&scene_state, pattern, i, v);
        }
        uint16_t l = ss_get_pattern_len(&scene_state, pattern);
        if (base + offset == l && l < 64) {
            ss_set_pattern_len(&scene_state, pattern, l + 1);
        }
        dirty = true;
    }
    // alt-x: cut value (n.b. ctrl-x not supported)
    else if (match_alt(m, k, HID_X)) {
        editing_number = false;
        value_copy_buffer =
            ss_get_pattern_val(&scene_state, pattern, base + offset);
        for (int i = base + offset; i < 63; i++) {
            int16_t v = ss_get_pattern_val(&scene_state, pattern, i + 1);
            ss_set_pattern_val(&scene_state, pattern, i, v);
        }

        uint16_t l = ss_get_pattern_len(&scene_state, pattern);
        if (l > base + offset) {
            ss_set_pattern_len(&scene_state, pattern, l - 1);
        }
        dirty = true;
    }
    // alt-c: copy value (n.b. ctrl-c not supported)
    else if (match_alt(m, k, HID_C)) {
        if (editing_number)
            value_copy_buffer = edit_buffer;
        else
            value_copy_buffer =
                ss_get_pattern_val(&scene_state, pattern, base + offset);
    }
    // alt-v: paste value (n.b. ctrl-v not supported)
    else if (match_alt(m, k, HID_V)) {
        editing_number = false;
        ss_set_pattern_val(&scene_state, pattern, base + offset,
                           value_copy_buffer);
        dirty = true;
    }
    // shift-alt-v: insert value
    else if (match_shift_alt(m, k, HID_V)) {
        editing_number = false;
        for (int i = 63; i > base + offset; i--) {
            int16_t v = ss_get_pattern_val(&scene_state, pattern, i - 1);
            ss_set_pattern_val(&scene_state, pattern, i, v);
        }
        uint16_t l = ss_get_pattern_len(&scene_state, pattern);
        if (l >= base + offset && l < 63) {
            ss_set_pattern_len(&scene_state, pattern, l + 1);
        }
        ss_set_pattern_val(&scene_state, pattern, base + offset,
                           value_copy_buffer);
        dirty = true;
    }
    // shift-l: set length to current position
    else if (match_shift(m, k, HID_L)) {
        editing_number = false;
        ss_set_pattern_len(&scene_state, pattern, base + offset + 1);
        dirty = true;
    }
    // shift-s: set start to current position
    else if (match_shift(m, k, HID_S)) {
        editing_number = false;
        ss_set_pattern_start(&scene_state, pattern, offset + base);
        dirty = true;
    }
    // shift-e: set end to current position
    else if (match_shift(m, k, HID_E)) {
        editing_number = false;
        ss_set_pattern_end(&scene_state, pattern, offset + base);
        dirty = true;
    }
    // -: negate value
    else if (match_no_mod(m, k, HID_UNDERSCORE)) {
        int16_t v = ss_get_pattern_val(&scene_state, pattern, base + offset);
        if (v == 0 && !editing_number) {
            editing_number = true;
            edit_buffer = 0;
        }
        if (editing_number) {
            if (edit_buffer == 0)
                edit_negative = !edit_negative;
            else
                edit_buffer *= -1;
        }
        else { ss_set_pattern_val(&scene_state, pattern, base + offset, -v); }
        dirty = true;
    }
    // <space>: toggle non-zero to zero, and zero to 1
    else if (match_no_mod(m, k, HID_SPACEBAR)) {
        editing_number = false;
        if (ss_get_pattern_val(&scene_state, pattern, base + offset))
            ss_set_pattern_val(&scene_state, pattern, base + offset, 0);
        else
            ss_set_pattern_val(&scene_state, pattern, base + offset, 1);
        dirty = true;
    }
    else if (match_shift(m, k, HID_2)) {
        turtle_set_shown(&scene_state.turtle,
                         !turtle_get_shown(&scene_state.turtle));
        dirty = true;
    }
    // 0-9: numeric entry
    else if (no_mod(m) && k >= HID_1 && k <= HID_0) {
        if (!editing_number) {
            editing_number = true;
            edit_buffer = 0;
        }
        uint8_t n = (k - HID_1 + 1) % 10;  // convert HID numbers to decimal,
                                           // taking care of HID_0
        uint32_t old_buffer = edit_buffer;

        edit_buffer *= 10;
        if (edit_buffer == 0) { edit_buffer = n; }
        else if (edit_buffer < 0) {
            edit_buffer -= n;
            if (edit_buffer < INT16_MIN) edit_buffer = old_buffer;
        }
        else {
            edit_buffer += n;
            if (edit_buffer > INT16_MAX) edit_buffer = old_buffer;
        }
        if (edit_negative && edit_buffer != 0) {
            edit_negative = false;
            edit_buffer *= -1;
        }
        dirty = true;
    }
    if (!editing_number) edit_negative = false;
}

void process_pattern_knob(uint16_t knob, uint8_t m) {
    if (mod_only_ctrl_alt(m)) {
        ss_set_pattern_val(&scene_state, pattern, base + offset, knob >> 7);
        dirty = true;
    }
    else if (mod_only_shift_ctrl(m)) {
        ss_set_pattern_val(&scene_state, pattern, base + offset, knob >> 2);
        dirty = true;
    }
}

void draw_patterns(const scene_pattern_t *p, uint8_t offset,
                   bool show_playhead) {
    char s[32];
    for (uint8_t y = 0; y < 8; y++) {
        region_fill(&line[y], 0);
        itoa(y + offset, s, 10);
        font_string_region_clip_right(&line[y], s, 4, 0, 0x1, 0);

        for (uint8_t x = 0; x < 4; x++) {
            uint8_t a = 1;
            if (p[x].len > y + offset) a = 6;

            itoa(p[x].val[y + offset], s, 10);
            font_string_region_clip_right(&line[y], s, (x + 1) * 30 + 4, 0, a,
                                          0);

            if (y + offset >= p[x].start) {
                if (y + offset <= p[x].end) {
                    for (uint8_t i = 0; i < 8; i += 2) {
                        line[y].data[i * 128 + (x + 1) * 30 + 6] = 1;
                    }
                }
            }

            if (show_playhead && y + offset == p[x].idx) {
                line[y].data[2 * 128 + (x + 1) * 30 + 6] = 11;
                line[y].data[3 * 128 + (x + 1) * 30 + 6] = 11;
                line[y].data[4 * 128 + (x + 1) * 30 + 6] = 11;
            }
        }
    }

    for (uint8_t y = 0; y < 64; y += 2) {
        line[y >> 3].data[(y & 0x7) * 128 + 8] = 1;
    }

    for (uint8_t y = 0; y < 8; y++) {
        line[(offset + y) >> 3].data[((offset + y) & 0x7) * 128 + 8] = 6;
    }
}

uint8_t screen_refresh_pattern() {
    if (!dirty) { return 0; }

    draw_patterns(ss_patterns_ptr(&scene_state), offset, true);

    char s[32];
    if (editing_number) {
        font_string_region_clip_right(&line[base], "      ",
                                      (pattern + 1) * 30 + 4, 0, 0xf, 0);
        if (edit_negative && edit_buffer == 0)
            font_string_region_clip_right(&line[base], "    -0",
                                          (pattern + 1) * 30 + 4, 0, 0xf, 0);
        else {
            itoa(edit_buffer, s, 10);
            font_string_region_clip_right(&line[base], s,
                                          (pattern + 1) * 30 + 4, 0, 0xf, 0);
        }
    }
    else {
        itoa(ss_get_pattern_val(&scene_state, pattern, base + offset), s, 10);
        font_string_region_clip_right(&line[base], s, (pattern + 1) * 30 + 4, 0,
                                      0xf, 0);
    }

    if (scene_state.turtle.shown) {
        int16_t y = turtle_get_y(&scene_state.turtle);
        int16_t x = turtle_get_x(&scene_state.turtle);
        if (y >= offset && y < offset + 8) {
            font_string_region_clip_right(&line[y - offset], "<",
                                          (x + 1) * 30 + 9, 0, 0xf, 0);
        }
    }

    dirty = false;

    return 0xFF;
}
