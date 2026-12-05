const assert = require('node:assert/strict');
const MqttClient = require('../utils/mqtt-client');

const storage = new Map();
const sockets = [];
global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  connectSocket() {
    const socket = { sent: [], handlers: {},
      send({ data }) { this.sent.push(Buffer.from(data)); },
      close() { if (this.handlers.close) this.handlers.close(); }
    };
    for (const name of ['Open', 'Close', 'Error', 'Message']) {
      socket['on' + name] = (callback) => { socket.handlers[name.toLowerCase()] = callback; };
    }
    sockets.push(socket);
    return socket;
  }
};

function frame(header, body) {
  let count = body.length;
  const length = [];
  do {
    let part = count % 128;
    count = Math.floor(count / 128);
    if (count) part |= 128;
    length.push(part);
  } while (count);
  return Buffer.concat([Buffer.from([header, ...length]), Buffer.from(body)]);
}

function feed(client, bytes) {
  client.consume(Uint8Array.from(bytes).buffer);
}

function publishTo(socket, topic, payload) {
  const name = Buffer.from(topic);
  const body = Buffer.concat([Buffer.from([name.length >> 8, name.length & 255]), name, Buffer.from(JSON.stringify(payload))]);
  socket.handlers.message({ data: Uint8Array.from(frame(0x30, body)).buffer });
}

function lastCommand(socket) {
  const data = socket.sent.filter((entry) => entry[0] === 0x32).at(-1);
  const text = data.toString('utf8');
  return JSON.parse(text.slice(text.indexOf('{')));
}

function replyTo(socket, config, command, payload) {
  publishTo(socket, `${config.topicRoot}/${config.defaultDeviceId}/replies/${command.request_id}`,
    { request_id: command.request_id, ...payload });
}

async function main() {
  const client = new MqttClient({ url: 'wss://test/mqtt', clientId: 'test', username: 'user', password: 'pass', keepAlive: 60 });
  const messages = [];
  client.on('message', (...message) => messages.push(message));
  client.connect();
  const first = sockets.at(-1);
  first.handlers.open();
  assert.equal(first.sent[0][0], 0x10);
  assert.equal(first.sent[0][9], 0xc2, 'CONNECT has clean-session and credential flags');
  feed(client, [0x20, 2, 0, 0]);
  assert.equal(client.connected, true);

  const subscription = client.subscribe('device/events/#');
  const sub = first.sent.at(-1);
  feed(client, frame(0x90, [sub[2], sub[3], 1]));
  await subscription;

  const topic = Buffer.from('device/events/fall');
  const payload = JSON.stringify({ content: '吃药提醒'.repeat(24) });
  const body = Buffer.concat([Buffer.from([0, topic.length]), topic, Buffer.from([0, 7]), Buffer.from(payload)]);
  const message = frame(0x32, body);
  // A complete packet followed by an incomplete multi-byte remaining-length field.
  feed(client, Buffer.concat([frame(0xd0, []), message.subarray(0, 2)]));
  for (let cursor = 2; cursor < message.length; cursor += 7) feed(client, message.subarray(cursor, cursor + 7));
  assert.deepEqual(messages, [['device/events/fall', payload]]);
  assert.deepEqual([...first.sent.at(-1)], [0x40, 2, 0, 7], 'QoS1 incoming message acknowledged');

  client.publish('device/commands', '{"content":"吃药"}', 1);
  assert.equal(client.inflight.size, 1);
  const packetId = [...client.inflight.keys()][0];
  feed(client, frame(0x40, [packetId >> 8, packetId & 255]));
  assert.equal(client.inflight.size, 0, 'PUBACK removes outgoing message');

  const denied = client.subscribe('forbidden/#');
  const deniedFrame = first.sent.at(-1);
  feed(client, frame(0x90, [deniedFrame[2], deniedFrame[3], 0x80]));
  await assert.rejects(denied, /拒绝订阅/);

  client.close();
  client.connect();
  const second = sockets.at(-1);
  first.handlers.close();
  assert.equal(client.socket, second, 'late close cannot clear replacement socket');
  client.close();

  const store = require('../utils/iot-store');
  const event = { device_id: 'xiaozhi-001', event_id: 'fall-001', event: 'fall_detected', timestamp: 1800000000, peak_g: 2.8, angle_deg: 80 };
  assert.ok(store.addFall(event));
  assert.equal(store.addFall(event), null, 'MQTT duplicate is ignored');
  assert.equal(store.addFall({ ...event, event: 'other', event_id: 'other' }), null);
  assert.equal(store.list('other-device').length, 0);
  store.addFall({ device_id: event.device_id, event: 'fall_cancelled', timestamp: 1800000010 });
  assert.equal(store.list()[0].deviceCancelled, true);
  assert.equal(store.list()[0].handled, false, 'local cancel is not caregiver acknowledgement');
  assert.equal(store.markHandled(store.list()[0].id), true);

  const config = require('../utils/iot-config');
  config.username = 'test-user'; config.password = 'test-password';
  const service = require('../utils/iot-service');
  service.connect();
  const appSocket = sockets.at(-1);
  appSocket.handlers.open();
  appSocket.handlers.message({ data: Uint8Array.from([0x20, 2, 0, 0]).buffer });
  assert.equal(service.status().connected, false, 'wait for SUBACK before declaring ready');
  const subFrames = appSocket.sent.filter((entry) => entry[0] === 0x82);
  for (const entry of subFrames) {
    appSocket.handlers.message({ data: Uint8Array.from(frame(0x90, [entry[2], entry[3], 1])).buffer });
  }
  await new Promise(setImmediate);
  assert.equal(service.status().connected, true);
  const commandFrame = appSocket.sent.find((entry) => entry[0] === 0x32);
  assert.ok(commandFrame, 'query runs only after reply subscription is acknowledged');
  const commandText = commandFrame.toString('utf8');
  const query = JSON.parse(commandText.slice(commandText.indexOf('{')));
  assert.equal(query.action, 'query_alarms');
  assert.ok(query.expires_at > Date.now() / 1000);

  const responseTopic = Buffer.from(`${config.topicRoot}/${config.defaultDeviceId}/replies/${query.request_id}`);
  const response = Buffer.from(JSON.stringify({ request_id: query.request_id, ok: true, data: { alarms: [] } }));
  appSocket.handlers.message({ data: Uint8Array.from(frame(0x30, Buffer.concat([Buffer.from([0, responseTopic.length]), responseTopic, response]))).buffer });
  await new Promise(setImmediate);
  await assert.rejects(service.setAlarm('25:00', '吃药'), /时间/);
  await assert.rejects(service.setAlarm('08:00', '药'.repeat(11)), /31字节/);

  const api = require('../utils/request');
  const active = store.addFall({ ...event, event_id: 'fall-active' });
  const acknowledgement = api.post('/api/markAlarmRead', { id: active.id });
  const ack = lastCommand(appSocket);
  assert.equal(ack.action, 'acknowledge_fall');
  assert.equal(ack.event_id, active.eventId);
  assert.equal(store.detail(active.id).handled, false, 'do not mark handled before device reply');
  replyTo(appSocket, config, ack, { ok: true });
  assert.equal((await acknowledgement).code, 0);
  assert.equal(store.detail(active.id).deviceAcknowledged, true);

  const failed = store.addFall({ ...event, event_id: 'fall-failed' });
  const rejected = api.post('/api/markAlarmRead', { id: failed.id });
  const rejection = assert.rejects(rejected, /最新告警/);
  replyTo(appSocket, config, lastCommand(appSocket), { ok: false, message: 'Active fall alert changed; refresh and handle the latest alert' });
  await rejection;
  assert.equal(store.detail(failed.id).handled, false, 'failed hardware command must not mark handled');
  publishTo(appSocket, `${config.topicRoot}/${config.defaultDeviceId}/events/fall`, {
    device_id: config.defaultDeviceId, event: 'fall_acknowledged', related_event_id: active.eventId
  });
  assert.equal(store.detail(failed.id).handled, false, 'other client acknowledgement only updates its matching event');

  // Existing locally handled alerts can retry stopping the hardware.
  store.markHandled(failed.id);
  const retry = service.acknowledgeAlert(failed.id);
  assert.equal(lastCommand(appSocket).event_id, failed.eventId);
  replyTo(appSocket, config, lastCommand(appSocket), { ok: true });
  await retry;
  assert.equal(store.detail(failed.id).deviceAcknowledged, true);

  const remote = store.addFall({ ...event, event_id: 'fall-other-client' });
  publishTo(appSocket, `${config.topicRoot}/${config.defaultDeviceId}/events/fall`, {
    device_id: config.defaultDeviceId, event: 'fall_acknowledged'
  });
  assert.equal(store.detail(remote.id).handled, false, 'uncorrelated remote message must not mark arbitrary alert');
  publishTo(appSocket, `${config.topicRoot}/${config.defaultDeviceId}/events/fall`, {
    device_id: config.defaultDeviceId, event: 'fall_acknowledged', related_event_id: remote.eventId
  });
  assert.equal(store.detail(remote.id).handled, true, 'other client hardware acknowledgement updates the same alert');

  // Exercise the reminder Page handlers through a successful device response.
  let reminder;
  global.Page = (options) => { reminder = options; };
  require('../pages/remind/remind');
  reminder.data = { ...reminder.data };
  reminder.setData = (update) => Object.assign(reminder.data, update);
  const toasts = [];
  wx.showLoading = () => {};
  wx.hideLoading = () => {};
  wx.showToast = (options) => toasts.push(options.title);
  reminder.openForm();
  reminder.onFormTap();
  reminder.onContentInput({ detail: { value: '吃降压药' } });
  reminder.onTimeChange({ detail: { value: '09:30' } });
  assert.equal(reminder.data.showForm, true);
  reminder.onSubmit();
  const alarm = lastCommand(appSocket);
  assert.equal(alarm.action, 'set_alarm');
  assert.equal(alarm.content, '吃降压药');
  assert.equal(alarm.hour, 9);
  assert.equal(alarm.minute, 30);
  assert.equal(alarm.repeat_daily, true);
  assert.equal(reminder.data.saving, true);
  replyTo(appSocket, config, alarm, { ok: true, data: { alarm_id: 3 } });
  await new Promise(setImmediate);
  assert.ok(toasts.includes('已同步到设备'));
  assert.equal(reminder.data.showForm, false);
  const refresh = lastCommand(appSocket);
  replyTo(appSocket, config, refresh, { ok: true, data: { alarms: [{ id: 3, local_time: '2026-12-06 09:30:00', custom_text: '吃降压药', repeat_daily: true }] } });
  await new Promise(setImmediate);
  assert.equal(reminder.data.list[0].content, '吃降压药');
  reminder.openForm();
  reminder.onContentInput({ detail: { value: '睡前吃药' } });
  reminder.onSubmit();
  replyTo(appSocket, config, lastCommand(appSocket), { ok: false, message: 'SNTP time not synchronized' });
  await new Promise(setImmediate);
  assert.equal(reminder.data.showForm, true, 'device failure keeps reminder form open');
  assert.equal(reminder.data.content, '睡前吃药', 'device failure preserves typed content');
  assert.equal(reminder.data.saving, false);
  service.disconnect();
  console.log('PASS: MQTT protocol, event correlation, hardware acknowledgement before handling, legacy alert retry and reminder creation');
}

main().catch((error) => { console.error(error); process.exit(1); });
