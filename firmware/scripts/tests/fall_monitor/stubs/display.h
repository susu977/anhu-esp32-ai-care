#pragma once
#include <string>
class Display {
public:
    std::string notification;
    void ShowNotification(const char* text, int = 3000) { notification = text; }
};
