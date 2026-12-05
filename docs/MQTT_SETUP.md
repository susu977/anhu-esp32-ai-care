# EMQX / MQTT 连接与联调

ESP32 保留小智语音服务连接，另建业务 MQTT 连接。EMQX 负责转发设备事件与小程序命令，不代替小智语音服务。MQTTX 用于模拟客户端和观察消息。

## 连接参数

| 客户端 | 协议 | 地址 |
|---|---|---|
| ESP32 | MQTT over TLS | EMQX 主机名，端口 `8883` |
| 微信小程序 | MQTT over WSS | `wss://你的EMQX主机名:8084/mqtt` |
| MQTTX | MQTT over TLS | EMQX 主机名，端口 `8883`，启用 SSL/TLS |

设备、APP 使用独立认证账号，例如 `device_user`、`app_user`，分别设置自己的密码。客户端 ID 必须唯一。设备编号默认 `xiaozhi-001`，须与固件和小程序设置一致。

## 授权、订阅与发布

以下为 EMQX 授权规则，不是待发布消息的主题列表。

| 用户 | 操作 | 主题 |
|---|---|---|
| `device_user` | 订阅 | `anhu/v1/devices/xiaozhi-001/commands` |
| `device_user` | 发布 | `anhu/v1/devices/xiaozhi-001/events/#` |
| `device_user` | 发布 | `anhu/v1/devices/xiaozhi-001/state/#` |
| `device_user` | 发布 | `anhu/v1/devices/xiaozhi-001/replies/#` |
| `app_user` | 发布 | `anhu/v1/devices/xiaozhi-001/commands` |
| `app_user` | 订阅 | `anhu/v1/devices/xiaozhi-001/events/#` |
| `app_user` | 订阅 | `anhu/v1/devices/xiaozhi-001/state/#` |
| `app_user` | 订阅 | `anhu/v1/devices/xiaozhi-001/replies/#` |

`#` 是授权/订阅通配符：订阅 `events/#` 能收到发布到 `events/fall` 的消息；实际发布主题不带 `#`。不同账号之间的隔离仍需服务端规则保证。

## 业务主题

共同前缀：`anhu/v1/devices/{device_id}/`。

| 后缀 | 方向 | 内容 |
|---|---|---|
| `commands` | APP → 设备 | 查询、设置、删除、停止闹钟，确认跌倒 |
| `replies/{request_id}` | 设备 → APP | 命令执行成功/失败回执 |
| `events/fall` | 设备 → APP | 跌倒、手动求助、本地取消、远程确认 |
| `state/alarms` | 设备 → APP | 闹钟列表、当前响铃状态与校时状态 |
| `state/presence` | 设备 → APP | 在线心跳和离线遗嘱 |

命令、回执和事件使用 QoS 1；命令不启用 Retain。在线状态使用 Retain 和遗嘱。设备缓存最近 64 个请求回执，用相同 `request_id` 重试可避免同次开机内的重复执行。

## 消息示例

向 `anhu/v1/devices/xiaozhi-001/commands` 发布以下 JSON。MQTTX 每次新操作使用新的 `request_id`；下面未带过期字段的消息适合人工联调，APP 自动附带当前 Unix 秒数加 10 秒的 `expires_at`。

查询闹钟：

```json
{"request_id":"mqttx-query-001","action":"query_alarms"}
```

新建每日闹钟（北京时间，内容最多31 UTF-8字节）：

```json
{"request_id":"mqttx-set-001","action":"set_alarm","hour":8,"minute":0,"second":0,"content":"吃降压药","repeat_daily":true}
```

删除闹钟：

```json
{"request_id":"mqttx-delete-001","action":"delete_alarm","alarm_id":1}
```

确认跌倒并停止该次提示；`event_id` 必须从实际硬件事件原样复制：

```json
{"request_id":"mqttx-ack-001","action":"acknowledge_fall","event_id":"复制该次硬件event_id"}
```

硬件成功回执（主题 `replies/mqttx-ack-001`）：

```json
{"request_id":"mqttx-ack-001","device_id":"xiaozhi-001","ok":true,"message":"fall alert acknowledged; reminder stopped"}
```

固件还会在 `events/fall` 上报 `fall_acknowledged`，以 `related_event_id` 指向原告警。收到该事件的前台小程序可以同步更新同一条记录。旧告警不能停止新告警。`stop_alarm` 用于普通闹钟，不用于解除跌倒提示。

用 MQTTX 的设备账号模拟求助，在 `anhu/v1/devices/xiaozhi-001/events/fall` 发布：

```json
{"device_id":"xiaozhi-001","event_id":"mqttx-help-001","event":"manual_help"}
```

这可验证小程序接收/展示，但实际停止硬件需使用硬件生成的事件编号。

## 手动验收

1. 配置账号和授权，在 MQTTX 验证订阅和收发。
2. 配置并手动编译烧录固件，EMQX 应显示 `anhu-device-xiaozhi-001`，串口显示 `BusinessMqtt: Connected and subscribed: .../commands`。
3. 配置并打开小程序，EMQX 出现 `anhu-app-...` 客户端。开发工具/真机域名配置见[小程序说明](../miniprogram/README.md)。
4. 长按硬件 BOOT 触发求助；APP 确认安全后，设备停止跌倒提示并返回成功。无需人为摔倒测试通信。
5. 新建几分钟后的中文提醒，观察设备确认、到点响铃和删除结果。

用户已完成真实硬件上报跌倒、小程序接收的联调，并确认最新 `build-idf554` 固件可运行；APP 硬件确认链路、旧事件保护及输入表单有本地模拟回归测试。实际部署仍应复测传感器位置、误报、网络中断和两端交互。

小程序关闭后不持续接收，事件历史在本机，设备内存队列掉电不保留。要实现离线通知、持久历史、真实身份与多用户授权，需要增加后端消费者、数据库和微信订阅消息服务。
