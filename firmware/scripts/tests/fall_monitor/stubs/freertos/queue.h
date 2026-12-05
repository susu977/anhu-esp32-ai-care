#pragma once
using QueueHandle_t = void*;
inline QueueHandle_t xQueueCreate(int, unsigned) { return reinterpret_cast<void*>(1); }
inline void vQueueDelete(QueueHandle_t) {}
inline int xQueueSend(QueueHandle_t, const void*, int) { return 1; }
inline int xQueueReceive(QueueHandle_t, void*, int) { return 0; }
