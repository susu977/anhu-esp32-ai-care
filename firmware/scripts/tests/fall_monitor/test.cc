// Compile the production monitor with fake GPIO/network/task boundaries.
// g++ -std=c++17 -I scripts/tests/fall_monitor/stubs 
//     scripts/tests/fall_monitor/test.cc main/boards/bread-compact-wifi/fall_detector.cc -o build/fall_ack_test.exe
#include <cassert>
#include <cstdio>
#include <cstring>
#include <functional>
#include <mutex>
#include <string>
#include <vector>
#define private public
#include "../../../main/boards/bread-compact-wifi/fall_monitor.cc"
#undef private

int main() {
    FallMonitor monitor;
    MyBuzzer buzzer;
    Display display;
    monitor.Start(nullptr, &buzzer, &display);
    auto& mqtt = BusinessMqtt::GetInstance();
    assert(mqtt.acknowledge);
    assert(!mqtt.acknowledge(""));
    monitor.Handle(FallMonitor::Action::Help, 0);
    assert(buzzer.fall_on);
    const auto first = mqtt.events.back().id;
    assert(!mqtt.acknowledge("stale-event"));
    assert(buzzer.fall_on);
    assert(mqtt.acknowledge(first));
    assert(!buzzer.fall_on && monitor.alert_start_ < 0 && !monitor.tone_);
    assert(buzzer.alarm_on); // Independent normal alarm channel is preserved.
    assert(monitor.detector_.state() == FallState::Reset);
    assert(mqtt.events.back().name == "fall_acknowledged");
    assert(mqtt.events.back().related == first);
    const auto count = mqtt.events.size();
    assert(mqtt.acknowledge(first));
    assert(mqtt.events.size() == count); // Duplicate acknowledgement is harmless.

    monitor.Handle(FallMonitor::Action::Help, 2000000);
    assert(buzzer.fall_on);
    const auto second = mqtt.events.back().id;
    assert(!mqtt.acknowledge(first)); // Old APP history cannot silence a new emergency.
    assert(buzzer.fall_on && monitor.active_event_id_ == second);
    monitor.Handle(FallMonitor::Action::Cancel, 2100000);
    assert(!buzzer.fall_on && monitor.alert_start_ < 0);
    assert(mqtt.events.back().name == "fall_cancelled");
    assert(mqtt.events.back().related == second);
    assert(mqtt.acknowledge(second)); // Device-local cancellation remains idempotent.
    puts("PASS: matching remote acknowledgement stops fall tone; stale event rejection, duplicate acknowledgement, local cancellation and independent alarm channel");
}
