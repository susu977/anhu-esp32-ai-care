#pragma once
class MyBuzzer {
public:
    bool fall_on = false;
    bool alarm_on = true;
    void SetFallAlert(bool on) { fall_on = on; }
};
