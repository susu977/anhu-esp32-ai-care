# 安护硬件终端

基于小智 AI 的 ESP32-S3 固件，增加闹钟、MPU6050/MPU6500 跌倒检测、蜂鸣器和独立 EMQX 业务 MQTT。原小智语音协议连接保持独立。

## 硬件与接线

本项目使用 `bread-compact-wifi`，16 MB Flash、128×32 SSD1306 OLED；当前配置保留原工程的 ESP32-S3 PSRAM 参数，需按实际板卡核对。

| 功能 | GPIO |
|---|---|
| MPU6050/MPU6500 SDA / SCL | 8 / 9 |
| OLED SDA / SCL | 41 / 42 |
| 蜂鸣器（低电平有效） | 14 |
| BOOT | 0 |
| 音量加 / 音量减 | 40 / 39 |
| 麦克风 WS / SCK / DIN | 4 / 5 / 6 |
| 扬声器 DOUT / BCLK / LRCK | 7 / 15 / 16 |

完整定义在 [config.h](main/boards/bread-compact-wifi/config.h)。长按 BOOT 发起求助，双击音量减取消本地跌倒提示；APP 的确认安全命令停止对应事件的跌倒提示。

## 手动配置、编译和烧录

先安装并激活 **ESP-IDF 5.5.4**，再在本目录运行。SDK、编译器与 `managed_components/` 均通过 ESP-IDF 安装或下载，不包含在仓库中。

```powershell
idf.py --version
idf.py -B build-idf554 set-target esp32s3
idf.py -B build-idf554 menuconfig
```

本仓库在 `sdkconfig.defaults.esp32s3` 中添加了当前开发板、OLED、中文和业务 MQTT 默认项。在 `Xiaozhi Assistant -> Anhu Business MQTT` 配置：

| 选项 | 内容 |
|---|---|
| Enable EMQX business MQTT | 启用 |
| EMQX hostname | 自己的 EMQX 主机名，无协议头 |
| MQTT TLS port | `8883` |
| Device username / Device password | 设备认证账号与密码 |
| Device code used by APP binding | 默认 `xiaozhi-001`，与小程序一致 |

保存后手动执行：

```powershell
idf.py -B build-idf554 build
idf.py -B build-idf554 -p COM4 flash monitor
```

将 `COM4` 换为实际串口；退出日志监视按 Ctrl+]。无需执行 `erase-flash`，正常烧录保留 NVS 数据。不要上传生成的 `sdkconfig`，其中可能包含 MQTT 密码。

首次克隆时组件会按 `dependencies.lock` 下载。根 CMakeLists.txt 修正了部分预编译库遇到 Windows 空格路径时的引用，不需要迁移原工程。

## 模块

| 路径 | 用途 |
|---|---|
| `main/business_mqtt.*` | TLS MQTT、事件上报、命令处理、回执及去重 |
| `main/alarm_manager.*` | 闹钟调度、校时、NVS 持久化和 MCP 工具 |
| `main/boards/bread-compact-wifi/fall_detector.*` | 跌倒判定 |
| `main/boards/bread-compact-wifi/fall_monitor.*` | 采样、本地提示、事件编号和远程确认 |
| `main/my_MPU6050/` | 运动传感器驱动 |
| `main/my_buzzer/` | 蜂鸣器控制 |

疑似跌倒进入原有待确认状态即上报，不代表医学确认。远程确认只解除跌倒/求助提示，不改变独立闹钟通道。协议见 [MQTT_SETUP.md](../docs/MQTT_SETUP.md)。

## 验证记录

本地已使用 ESP-IDF 5.5.4 编译、烧录，用户确认 `build-idf554` 运行稳定。跌倒停止逻辑有主机回归测试 `scripts/tests/fall_monitor/test.cc`，模拟 GPIO/MQTT/任务边界；不替代实际硬件功能验证。上传整理阶段未自动编译、烧录或运行硬件。

保留[上游 README](README.upstream.md)及 [MIT 许可证](LICENSE)。
