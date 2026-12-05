#pragma once
#include <cstdint>
struct Mpu6050Data {
    int16_t raw[6]{};
    float accel_x = 0, accel_y = 0, accel_z = 1;
    float gyro_x = 0, gyro_y = 0, gyro_z = 0;
};
class MyMpu6050 {
public:
    bool ReadGyroConfig(uint8_t&) { return true; }
    bool ReadAccelConfig(uint8_t&) { return true; }
    bool ReadData(Mpu6050Data&) { return false; }
};
