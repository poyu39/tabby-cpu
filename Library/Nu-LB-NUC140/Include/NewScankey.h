#ifndef NEW_SCANKEY_H
#define NEW_SCANKEY_H

#include <stdint.h>

extern volatile uint8_t KEY_FLAG;
extern volatile uint8_t IS_PRESSED;

// 連發間隔為 0 時停用連發。
extern void init_keypad_INT(uint8_t long_press_delay, uint8_t long_press_repeat_interval);
extern uint8_t read_keypad_INT(uint8_t *held_key);

#endif
