const config = require('./iot-config.js');
const MqttClient = require('./mqtt-client.js');
const store = require('./iot-store.js');

let client = null;
let activeDeviceId = '';
let alarms = [];
let ready = false;
let presence = { online: false, receivedAt: 0 };
const pending = {};
const listeners = [];

function deviceId() {
  return wx.getStorageSync('iotDeviceId') || config.defaultDeviceId;
}

function baseTopic() {
  return `${config.topicRoot}/${deviceId()}`;
}

function configured() {
  return config.username && config.password
    && !config.username.startsWith('REPLACE_')
    && !config.password.startsWith('REPLACE_');
}

function connect() {
  if (!configured()) {
    console.warn('[IoT] 请先填写 utils/iot-config.js 中的 EMQX APP 账号和密码');
    return;
  }
  const id = deviceId();
  if (!/^[A-Za-z0-9_.:-]+$/.test(id)) {
    notify('error', new Error('设备编号只能包含字母、数字、下划线、点、冒号和短横线'));
    return;
  }
  if (client && activeDeviceId === id) {
    client.connect();
    return;
  }
  if (client) client.close();
  rejectPending('已切换设备');
  ready = false;
  alarms = [];
  presence = { online: false, receivedAt: 0 };
  activeDeviceId = id;
  client = new MqttClient({
    url: config.url,
    username: config.username,
    password: config.password,
    keepAlive: config.keepAlive,
    clientId: `anhu-app-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  });
  const current = client;
  const prefix = `${config.topicRoot}/${id}`;
  current.on('connect', () => {
    if (client !== current) return;
    ready = false;
    Promise.all([
      current.subscribe(`${prefix}/events/#`, 1),
      current.subscribe(`${prefix}/state/#`, 1),
      current.subscribe(`${prefix}/replies/#`, 1)
    ]).then(() => {
      if (client !== current || !current.connected) return;
      ready = true;
      notify('connection', { connected: true });
      queryAlarms().catch((error) => notify('error', error));
    }).catch((error) => {
      if (client === current) notify('error', error);
    });
  });
  current.on('close', () => {
    if (client !== current) return;
    ready = false;
    rejectPending('消息连接已断开，请重新操作');
    notify('connection', { connected: false });
  });
  current.on('error', (error) => {
    if (client !== current) return;
    console.error('[IoT MQTT]', error);
    notify('error', error);
  });
  current.on('message', (topic, text) => {
    if (client === current) handleMessage(topic, text);
  });
  current.connect();
}

function disconnect() {
  ready = false;
  rejectPending('消息连接已关闭');
  if (client) client.close();
}

function rejectPending(message) {
  Object.keys(pending).forEach((id) => {
    clearTimeout(pending[id].timer);
    pending[id].reject(new Error(message));
    delete pending[id];
  });
}

function handleMessage(topic, text) {
  let payload;
  try { payload = JSON.parse(text); } catch (_) { return; }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  if (!topic.startsWith(baseTopic() + '/')) return;
  if (payload.device_id && payload.device_id !== deviceId()) return;
  if (topic.endsWith('/events/fall')) {
    const alert = store.addFall(payload);
    if (alert) notify('fall', alert);
  } else if (topic.includes('/replies/')) {
    const task = pending[payload.request_id];
    if (task) {
      clearTimeout(task.timer);
      delete pending[payload.request_id];
      if (payload.ok) task.resolve(payload);
      else task.reject(new Error(payload.message || '设备执行失败'));
    }
    if (payload.data && Array.isArray(payload.data.alarms)) applyAlarmState(payload.data);
  } else if (topic.endsWith('/state/alarms')) {
    applyAlarmState(payload);
  } else if (topic.endsWith('/state/presence')) {
    const age = Date.now() / 1000 - Number(payload.timestamp || 0);
    presence = { online: payload.status === 'online' && age >= -30 && age < 90, receivedAt: Date.now() };
    notify('presence', presence);
  }
}

function applyAlarmState(state) {
  if (!Array.isArray(state.alarms)) return;
  alarms = (state.alarms || []).map((alarm) => ({
    id: alarm.id,
    time: alarm.local_time ? alarm.local_time.slice(11, 16) : '--:--',
    content: alarm.custom_text || ({ 0: '普通闹钟', 1: '起床提醒', 2: '吃药提醒' }[alarm.type] || '提醒'),
    repeatDaily: !!alarm.repeat_daily,
    targetTime: alarm.local_time || ''
  }));
  notify('alarms', alarms.slice());
}

function request(action, data = {}) {
  return new Promise((resolve, reject) => {
    if (!client || !client.connected || !ready) {
      reject(new Error(configured() ? '设备消息服务未连接' : '请先配置 EMQX APP 账号'));
      return;
    }
    const requestId = `app-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const timer = setTimeout(() => {
      delete pending[requestId];
      reject(new Error('设备响应超时，请确认终端在线'));
    }, 10000);
    pending[requestId] = { resolve, reject, timer };
    try {
      client.publish(`${baseTopic()}/commands`, JSON.stringify({
        ...data, request_id: requestId, action, expires_at: Math.floor(Date.now() / 1000) + 10
      }), 1);
    } catch (error) {
      clearTimeout(timer);
      delete pending[requestId];
      reject(error);
    }
  });
}

function queryAlarms() { return request('query_alarms'); }
function acknowledgeAlert(id) {
  const alert = store.detail(id);
  if (!alert || !alert.eventId) return Promise.reject(new Error('告警记录不存在，请刷新'));
  if (alert.deviceId !== deviceId()) return Promise.reject(new Error('请先选择该告警对应的设备'));
  return request('acknowledge_fall', { event_id: alert.eventId }).then((reply) => {
    store.markHandled(id, true);
    notify('fall', store.detail(id));
    return reply;
  }).catch((error) => {
    if (error.message === 'Unknown action') throw new Error('请先烧录支持远程确认的新版固件');
    if (error.message.includes('Active fall alert changed')) throw new Error('设备有新的告警，请刷新并处理最新告警');
    throw error;
  });
}
function setAlarm(time, content, repeatDaily = false) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return Promise.reject(new Error('提醒时间无效'));
  if (typeof content !== 'string' || !content.trim()) return Promise.reject(new Error('请填写提醒内容'));
  const byteLength = (encodeURIComponent(content).match(/%[0-9A-F]{2}|[^%]/g) || []).length;
  if (byteLength > 31) return Promise.reject(new Error('提醒内容最多31字节，约10个汉字'));
  const parts = time.split(':').map(Number);
  return request('set_alarm', { hour: parts[0], minute: parts[1], second: 0, content, repeat_daily: repeatDaily });
}
function deleteAlarm(alarmId) { return request('delete_alarm', { alarm_id: Number(alarmId) }); }
function getAlarms() { return alarms.slice(); }
function status() {
  return { connected: ready, online: ready && presence.online && Date.now() - presence.receivedAt < 90000, deviceId: deviceId() };
}

function on(callback) {
  listeners.push(callback);
  return () => {
    const index = listeners.indexOf(callback);
    if (index >= 0) listeners.splice(index, 1);
  };
}

function notify(type, data) {
  listeners.slice().forEach((callback) => {
    try { callback(type, data); } catch (error) { console.error('[IoT listener]', error); }
  });
}

module.exports = { connect, disconnect, configured, deviceId, queryAlarms, acknowledgeAlert, setAlarm, deleteAlarm, getAlarms, status, on };
