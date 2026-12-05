# 安护微信小程序

提供社区和子女入口、设备选择、跌倒/求助告警、紧急联系人和闹钟提醒，通过 MQTT over WSS 直接与 EMQX 连接。没有摄像头、录像或现场图片界面。

## 本地配置

在本目录用 PowerShell 复制模板：

```powershell
Copy-Item utils/iot-config.example.js utils/iot-config.js
Copy-Item project.config.example.json project.config.json
```

编辑 `utils/iot-config.js`：

- `url`：`wss://你的EMQX主机名:8084/mqtt`。
- `username` / `password`：APP 专用的 EMQX 账号，不能使用控制台管理员账号。
- `defaultDeviceId`：与固件设备编号一致，默认 `xiaozhi-001`。
- `localPairing: true`：设备选择保存在本机，适合单设备联调。

编辑 `project.config.json`，将模板 `touristappid` 替换为自己的微信小程序 AppID；然后在微信开发者工具导入本目录。

当前客户端为微信原生 SocketTask + MQTT 3.1.1，不需要安装或构建 npm。模板关闭域名校验以方便开发工具联调；真机与发布需要配置合法的 WSS 域名，并按微信平台要求检查 TLS。

`utils/iot-config.js`、`project.config.json` 和 `project.private.config.json` 已忽略，不提交真实密码和个人配置。生产环境应由后端完成真实登录、设备授权并签发短期 MQTT 凭证。

## 功能说明

- 登录身份仍为社区/子女演示入口，两个角色不等同于后端权限隔离。
- 前台收到的告警最多保存 100 条；收到告警时不自动停止硬件。
- 点击“确认已安全”或“标记已确认”后下发 `acknowledge_fall`，收到设备成功回执后标记已处理。已处理但未收到设备确认的旧记录保留“停止设备提醒”入口。
- 提醒默认每天按北京时间执行，内容最多 31 UTF-8 字节，约 10 个汉字。
- `localPairing: false` 时，`utils/request.js` 的 HTTP 后端地址也需要按实际服务配置。

协议与 EMQX 配置见 [MQTT_SETUP.md](../docs/MQTT_SETUP.md)。关闭小程序后的微信推送和持久告警历史需要额外后端。

## 验证

配置好本地文件后可手动执行：

```powershell
node tests/mqtt.test.js
```

测试使用模拟 WebSocket/设备回执，覆盖中文分包、QoS 1、订阅、重连、事件去重、告警处理以及提醒提交，不连接实际硬件。
