#pragma once
#include <functional>
#include <string>
#include <vector>
class BusinessMqtt {
public:
    struct Event { std::string name, id, related; };
    std::vector<Event> events;
    std::function<bool(const std::string&)> acknowledge;
    static BusinessMqtt& GetInstance() { static BusinessMqtt mqtt; return mqtt; }
    void SetFallAcknowledger(std::function<bool(const std::string&)> fn) { acknowledge = std::move(fn); }
    std::string PublishFallEvent(const char* name, float, float, float, const std::string& related = "") {
        const std::string id = "event-" + std::to_string(events.size());
        events.push_back({name, id, related});
        return id;
    }
};
