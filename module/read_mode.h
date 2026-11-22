#ifndef _READ_MODE_H_
#define _READ_MODE_H_

#include <stdbool.h>
#include <stdint.h>

void set_read_mode(void);
void set_read_mode_scene(uint8_t scene);
bool read_mode_has_scene(void);
void toggle_read_view(void);
void process_read_keys(uint8_t key, uint8_t mod_key, bool is_held_key);
uint8_t screen_refresh_read(void);

#endif
