#ifndef _COMMAND_H_
#define _COMMAND_H_

#include <stdbool.h>
#include <stdint.h>

#define COMMAND_MAX_LENGTH 16

typedef enum {
    NUMBER,
    XNUMBER,
    BNUMBER,
    RNUMBER,
    OP,
    MOD,
    PRE_SEP,
    SUB_SEP
} tele_word_t;

typedef struct {
    tele_word_t tag;
    int16_t value;
} tele_data_t;

typedef struct {
    uint8_t length;
    int8_t separator;
    tele_data_t data[COMMAND_MAX_LENGTH];
    bool comment;
    // 0 if no `//`, else 1 + length of the text after it; the text is stored
    // right-aligned in the unused tail of data[]
    uint8_t comment_len;
} tele_command_t;

#define COMMAND_PRINT_MAX 31

static inline uint8_t command_comment_room(const tele_command_t *c) {
    return (COMMAND_MAX_LENGTH - c->length) * sizeof(tele_data_t);
}

static inline uint8_t command_comment_text_len(const tele_command_t *c) {
    return c->comment_len ? c->comment_len - 1 : 0;
}

static inline char *command_comment_text(tele_command_t *c) {
    return (char *)c->data + sizeof(c->data) - command_comment_text_len(c);
}

static inline bool command_is_empty(const tele_command_t *c) {
    return c->length == 0 && c->comment_len == 0;
}

void copy_command(tele_command_t *dst, const tele_command_t *src);
void copy_post_command(tele_command_t *dst, const tele_command_t *src);
void print_command(const tele_command_t *c, char *out);

#endif
