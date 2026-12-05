# [Co] 语音闹钟系统：代码定位、修改与验收

这份说明对应 bread-compact-wifi / ESP32-S3。代码中新加说明使用 `[Co]` 标记，表示 Codex 添加。类名、变量名和协议字段不加标记。

## 1. 从哪里读代码

| 要理解或修改什么 | 文件 / 搜索入口 |
| --- | --- |
| 闹钟结构体、枚举和公开接口 | `main/alarm_manager.h`：`Alarm`、`AlarmType`、`AlarmState` |
| 相对和绝对时间计算 | `main/alarm_manager.cc`：`SetAlarm()` |
| NVS 保存与重启恢复 | 同上：`SaveLocked()`、`LoadLocked()` |
| 下一只闹钟的调度 | 同上：`ArmLocked()`、`TimerCallback()` |
| 响铃、播报、自动停止 | 同上：`TickLocked()`、`StopLocked()` |
| MCP 工具完整注册 | 同上：`RegisterMcpTools()`；在板级 `InitializeTools()` 中调用 |
| 非阻塞蜂鸣器驱动 | `main/my_buzzer/my_buzzer.h/.cc` |
| ASR 停止短语、TTS 完成事件 | `main/application.cc`：搜索 `HandleVoiceInput`、`OnTtsStopped` |
| 云端朗读适配和停止音频 | 同上：`Speak()`、`StopAlarmSpeech()` |
| UTC 与时区的边界 | `main/ota.cc` 中 `settimeofday`；管理器 `Init()` 中 `TZ` |

旧的 `[t]` 单闹钟调度已迁移到 AlarmManager，避免两个定时器同时操作蜂鸣器。旧的 `alarm` / `alarm_cancel` JSON 入口仍兼容，但转发到新管理器。旧 NVS namespace `alarm` 中有效的单闹钟会在成功对时后迁移一次。

## 2. 时间、断电与冲突规则

- 系统时间戳保存 UTC，`TZ=CST-8` 表示北京时间；POSIX 时区符号和通常说的 UTC+8 相反。
- `3 分钟后` 保存 `time(nullptr) + 3 * 60`。
- `7:30` 使用 `localtime_r` 取得今天，再设置小时、分钟、秒，经过 `mktime` 转回 UTC；如果今天已过，增加一天。
- 每次设置和删除都会更新最近一次定时器。任务每 250ms 复核时间，应对 SNTP 向前/向后校时。
- 必须首次 SNTP 成功后才能设置新闹钟；没有网络、无法首次对时会明确返回错误，不把 1970 年当成当前时间。
- 断电期间仍然计入相对闹钟的目标时间；本设备没有带电池 RTC 时，重启后必须联网对时才能判断何时触发。
- 逾期不超过 60 秒的闹钟允许补响；逾期超过 60 秒的一次性闹钟移除，每日闹钟顺延到下一次，不会在联网后把几天前的提醒全部补响。
- 相同 `target_time` 覆盖旧闹钟，保留 ID；相对闹钟保留秒级时间，所以相隔几秒设置的“3分钟后”是不同闹钟。
- 同时到期的多个闹钟按序处理，一次只响一只；等待期间逾期超过 60 秒的会按上述策略跳过。
- 最多保存 32 只。自定义文本是 `char[32]`，最多 31 个 UTF-8 字节，通常可容纳 10 个汉字；超长直接报错，不截断汉字。
- NVS 使用 `alarms_v1/data`，存带版本的 JSON，更新成功 commit 后才替换内存列表；不会每 250ms 写 Flash。
- 不要用 `volatile bool` 作为并发同步；管理器使用 mutex，SNTP 状态使用 atomic。

## 3. 状态机

```text
IDLE
  └─ 目标时间到达 → RINGING_BUZZER
       ├─ NORMAL：持续鸣响，最多 60 秒
       └─ WAKEUP / MEDICINE / CUSTOM：蜂鸣 5 秒 → SPEAKING
            └─ 请求云端朗读 → 收到 tts.stop → 等本地队列排空
                 └─ 等 3 秒 → 再请求朗读

任何活动状态
  └─ 收到 / 停止 / 别吵了，或 self.alarm.stop，或超时 → IDLE
```

普通闹钟使用 `BeepFor(60000)`，在这 60 秒内是持续低电平，不是周期滴滴声。这比只调用 `StartContinuousBeep()` 多一层驱动定时器保护，即使主任务繁忙也能关闭蜂鸣器。`StopAlarm()` 会调用驱动 `Stop()` 并使排队的旧播报请求失效。

任务使用 `esp_timer_get_time()` 计 5秒 / 3秒 / 60秒，SNTP 校时不会把安全期限延长。专用任务通过通知等待，不在 MCP 回调或 esp_timer 回调内循环等待。MCP 保存 NVS 仍有短暂 Flash 操作开销，但不会等待响铃结束。

## 4. 蜂鸣器接口

```cpp
// [Co] 这些调用立即返回，不阻塞当前任务等待声音结束。
buzzer->BeepFor(5000);
buzzer->StartContinuousBeep();
buzzer->Stop();
```

`BeepFor` 重复调用会重新计时；`StartContinuousBeep` 会取消自动关闭；`Stop` 拉高 GPIO14 并取消定时器。驱动内部以锁保护电平、`is_on_` 和关闭截止时间，旧回调不能关掉刚启动的新一次鸣响。

兼容保留的 `Beep()` 仍然阻塞，闹钟模块完全不使用它。不要在中断里调用这些使用 mutex 的接口，也不要在驱动外直接写 GPIO14。

## 5. MCP 调用示例

以下对象是 `tools/call` 的 `params`，通过现有 WebSocket 的 `type:mcp` 包裹发送；不是另一条 MCP 连接。

绝对时间包含 `hour`、`minute`、`second`。用户未说秒时必须传 `second:0`；用户说出秒时，必须传对应的 `second`。相对时间由 `duration_minutes` 和 `duration_seconds` 相加组成，支持“10 秒后”和“1 分 30 秒后”。

```json
{"name":"self.alarm.set","arguments":{"is_relative":true,"duration_minutes":3,"duration_seconds":0,"type":"normal"}}
```

```json
{"name":"self.alarm.set","arguments":{"hour":7,"minute":30,"second":0,"type":"wakeup","repeat_daily":true}}
```

```json
{"name":"self.alarm.set","arguments":{"hour":20,"minute":0,"second":0,"type":"medicine"}}
```

```json
{"name":"self.alarm.set","arguments":{"is_relative":true,"duration_minutes":10,"duration_seconds":0,"type":"custom","custom_text":"该买票了"}}
```

查询 `self.alarm.query` 和停止 `self.alarm.stop` 没有参数；删除示例：

```json
{"name":"self.alarm.delete","arguments":{"hour":7,"minute":30}}
```

查询返回列表里有 UTC `target_time` 和可直接阅读的 `local_time`，类型数字依次为 0普通、1起床、2吃药、3自定义，状态数字依次为 0空闲、1蜂鸣、2播报。删除会匹配所有该本地时分的未来闹钟（不同日期也匹配）；停止只结束本次响铃，不删除其他未来闹钟。每日重复仅允许用于绝对时间。

## 6. TTS 接口的重要限制

当前工程原本没有 `Application::Speak()`，设备协议也没有已证实支持的“直接读这段文字”接口。新增 `Speak()` 是**云端文本请求适配**：使用现有 `listen / detect / text` 消息，把“请只朗读以下提醒文本……”发送到云端。这个消息在原项目用于唤醒文本，不能据此保证官方托管服务器会将任意文本交给 LLM/TTS，更不能保证逐字朗读。

因此，固件的定时、NVS、蜂鸣器与停止状态机可以独立工作；完整语音循环需要验证你的服务器确实接受这种文本输入。若不接受，应修改 `Application::Speak()`，调用你的服务器提供的真实文本 TTS 接口。不能仅在固件中添加一个方法名就补齐云端能力。当前 20 秒没收到完成事件会安全停止，并记录 `TTS completion timeout`，避免堆积请求。

重复播报等待 `tts.stop` 加本地音频队列排空；现有协议没有每次 TTS 的请求 ID，所以其他聊天与闹钟共用 TTS 流时无法严格区分每一段完成事件。若需要严格隔离，服务端应增加关联 ID，再修改 `OnTtsStopped()` 匹配当前闹钟播报。停止后的迟到 TTS 会丢弃，直到下一次非停止语音输入或新播报请求。

`Speak()` 不在内部连接网络，只提交到已打开的语音通道。闹钟触发时会通过框架的 `StartListening()` 请求建立通道；原框架的建链流程仍可能短暂等待网络，蜂鸣器独立计时不会受其影响。

设备只能拦截云端已经返回的 ASR 文本，无法在离线状态直接识别“收到”。闹钟 TTS 期间启用 realtime 上传，需要服务端支持；麦克风若受到蜂鸣器/喇叭干扰，必须通过 AEC、音量和结构隔离改善，软件无法保证嘈杂环境的识别率。即便识别失败，60秒上限仍能结束警报。

## 7. 服务端角色设定示例

```text
用户要求设置、查询、删除闹钟时，使用 self.alarm 对应工具，不要只口头答应。
“几分钟后”设 is_relative=true，“几点几分”使用北京时间 hour/minute。
起床用 wakeup，吃药用 medicine，其他任务用 custom 并填写简短中文提醒。
用户明确说“收到”“停止”“别吵了”要求解除提醒时，立刻调用 self.alarm.stop，不再生成回答。
收到“请只朗读以下提醒文本，不调用工具、不添加任何内容：”开头的设备文本时，仅读出冒号后的原文。
```

不要写“只要有闹钟在响就调用 stop”，否则模型可能在触发提醒时主动关闭它。角色设定也不能保证云端不发任何回复，设备端增加 ASR 拦截、abort 和迟到 TTS 抑制用于降低这个问题。

## 8. 小白验收步骤

1. 在 ESP-IDF 终端执行 `idf.py build`，再执行 `idf.py -p COMx flash monitor`。
2. 看启动日志：四个 `MCP: Add tool: self.alarm.*`、`Alarm: Ready`，联网后应出现 `Alarm: SNTP synchronized (UTC)`。
3. 先设置“1分钟后普通闹钟”，用 query 查看 `local_time`。未对时出现错误是预期行为，应先检查网络和 NTP UDP123 访问。
4. 到点看到 `Triggered ... RINGING_BUZZER`，GPIO14 应为低电平。说“收到”，确认 `Stopped; state=IDLE` 和 GPIO14 高电平。停止时应仍可继续普通聊天。
5. 不发停止命令，验证普通闹钟最多鸣响60秒，期间查询工具能正常响应。
6. 设置起床、吃药、自定义闹钟，确认先响5秒；看 `Alarm speech requested`，再看云端 `<<` 文本。如果请求日志有、`<<` 没有，优先检查服务端文本入口而非 GPIO。
7. 验证每次播完间隔约3秒，没有多个播报叠加；等待未响应的警报最多60秒。如果出现20秒超时日志，核对服务端 `tts.stop` 与音频队列。
8. 设置两分钟后的闹钟，断电重启并联网对时，再 query；确认 ID、目标时间和文本恢复。
9. 同时设置普通与每日闹钟，测试覆盖、delete 和 stop 的区别；自定义文本输入超过31字节应得到明确错误。
10. 将以上过程连续执行数轮，观察 heap 日志、Guru Meditation、abort、看门狗以及网络断开情况。尚未上板实测前不能把编译通过等同于语音全链路通过。

## 9. 想改变行为时改哪里

- 改最长响铃：`TickLocked()` 中的 `60 * kSecond` 和普通闹钟 `BeepFor(60000)` 要一起修改。
- 改前置蜂鸣：`BeepFor(5000)` 和 `next_speech_us_` 的 `5 * kSecond` 一起修改。
- 改播报间隔：`next_speech_us_ = monotonic + 3 * kSecond`。
- 改固定话术：`TickLocked()` 中 `WAKEUP`、`MEDICINE` 对应字符串。
- 增加停止短语：`HandleVoiceInput()` 的短语列表；当前仅匹配完整短语和结尾标点，避免“不要停止”误停。
- 增大自定义文本：同时修改 `Alarm::custom_text`、加载校验、MCP 描述和存储长度限制。
- 改时区：修改 `Init()` 的 TZ；持久化 UTC 不变，但每日闹钟重新解释为该时区的本地时分。
