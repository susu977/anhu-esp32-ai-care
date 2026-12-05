#pragma once
#include "FreeRTOS.h"
inline int xTaskCreate(void (*)(void*), const char*, int, void*, int, void*) { return pdPASS; }
inline TickType_t xTaskGetTickCount() { return 0; }
inline void vTaskDelayUntil(TickType_t*, TickType_t) {}
