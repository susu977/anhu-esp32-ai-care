#pragma once
#include <cstdint>
using TickType_t = uint32_t;
constexpr int pdTRUE = 1, pdPASS = 1;
constexpr int configTICK_RATE_HZ = 1000;
#define pdMS_TO_TICKS(ms) (ms)
