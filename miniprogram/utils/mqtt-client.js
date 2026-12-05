// 小程序原生 MQTT 3.1.1 over WebSocket 客户端。
// 覆盖本项目所需的 CONNECT、SUBSCRIBE、QoS 0/1 PUBLISH、PUBACK 和心跳。

function utf8(value) {
  const encoded = encodeURIComponent(String(value));
  const bytes = [];
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === '%') {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(encoded.charCodeAt(i));
    }
  }
  return bytes;
}

function mqttString(value) {
  const bytes = utf8(value);
  if (bytes.length > 65535) throw new Error('MQTT string is too long');
  return [bytes.length >> 8, bytes.length & 255].concat(bytes);
}

function remainingLength(length) {
  const out = [];
  do {
    let digit = length % 128;
    length = Math.floor(length / 128);
    if (length > 0) digit |= 128;
    out.push(digit);
  } while (length > 0);
  return out;
}

function packet(header, body) {
  return new Uint8Array([header].concat(remainingLength(body.length), body)).buffer;
}

function decodeText(bytes) {
  let encoded = '';
  for (let i = 0; i < bytes.length; i += 1) encoded += '%' + bytes[i].toString(16).padStart(2, '0');
  try { return decodeURIComponent(encoded); } catch (_) { return ''; }
}

class MqttClient {
  constructor(options) {
    this.options = options;
    this.socket = null;
    this.connected = false;
    this.packetId = 0;
    this.buffer = new Uint8Array(0);
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.manualClose = false;
    this.handshakeTimer = null;
    this.lastReceived = 0;
    this.inflight = new Map();
    this.subscriptions = new Map();
    this.listeners = { connect: [], close: [], message: [], error: [] };
  }

  on(name, callback) {
    if (this.listeners[name]) this.listeners[name].push(callback);
    return this;
  }

  emit(name, ...args) {
    (this.listeners[name] || []).forEach((fn) => {
      try { fn(...args); } catch (err) { console.error('[MQTT listener]', err); }
    });
  }

  connect() {
    if (this.socket || this.connected) return;
    this.manualClose = false;
    clearTimeout(this.reconnectTimer);
    this.buffer = new Uint8Array(0);
    this.inflight.clear();
    this.subscriptions.clear();
    const socket = wx.connectSocket({
      url: this.options.url,
      protocols: ['mqtt'],
      tcpNoDelay: true,
      timeout: 10000
    });
    this.socket = socket;
    this.handshakeTimer = setTimeout(() => {
      if (this.socket === socket && !this.connected) {
        this.emit('error', new Error('MQTT 连接握手超时'));
        socket.close();
      }
    }, 12000);
    socket.onOpen(() => { if (this.socket === socket) this.sendConnect(); });
    socket.onMessage((event) => { if (this.socket === socket) this.consume(event.data); });
    socket.onError((error) => {
      if (this.socket !== socket) return;
      this.emit('error', error);
      socket.close();
    });
    socket.onClose(() => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.connected = false;
      clearTimeout(this.handshakeTimer);
      this.rejectSubscriptions(new Error('MQTT 连接已断开'));
      this.inflight.clear();
      this.stopPing();
      this.emit('close');
      if (!this.manualClose) this.scheduleReconnect();
    });
  }

  close() {
    this.manualClose = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.handshakeTimer);
    this.stopPing();
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    this.buffer = new Uint8Array(0);
    this.inflight.clear();
    this.rejectSubscriptions(new Error('MQTT 连接已关闭'));
    if (socket) socket.close({ code: 1000, reason: 'app hide' });
    this.emit('close');
  }

  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), 5000);
  }

  sendConnect() {
    const keepAlive = this.options.keepAlive || 60;
    let flags = 0x02; // clean session
    let payload = mqttString(this.options.clientId);
    if (this.options.username) {
      flags |= 0x80;
      payload = payload.concat(mqttString(this.options.username));
    }
    if (this.options.password) {
      flags |= 0x40;
      payload = payload.concat(mqttString(this.options.password));
    }
    const variable = mqttString('MQTT').concat([4, flags, keepAlive >> 8, keepAlive & 255]);
    this.send(packet(0x10, variable.concat(payload)));
  }

  subscribe(topic, qos = 1) {
    if (!this.connected) return Promise.reject(new Error('MQTT 未连接'));
    const id = this.nextPacketId();
    const body = [id >> 8, id & 255].concat(mqttString(topic), [qos]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.subscriptions.delete(id);
        reject(new Error('MQTT 订阅超时: ' + topic));
      }, 10000);
      this.subscriptions.set(id, { resolve, reject, timer });
      this.send(packet(0x82, body));
    });
  }

  publish(topic, value, qos = 1) {
    if (!this.connected) throw new Error('MQTT 未连接');
    if (qos !== 0 && qos !== 1) throw new Error('仅支持 QoS 0/1');
    let body = mqttString(topic);
    let id = 0;
    if (qos > 0) {
      id = this.nextPacketId();
      body = body.concat([id >> 8, id & 255]);
    }
    body = body.concat(utf8(value));
    const data = packet(qos > 0 ? 0x32 : 0x30, body);
    if (qos) this.inflight.set(id, { data, sentAt: Date.now(), attempts: 1 });
    this.send(data);
  }

  nextPacketId() {
    do { this.packetId = this.packetId % 65535 + 1; }
    while (this.inflight.has(this.packetId) || this.subscriptions.has(this.packetId));
    return this.packetId;
  }

  send(data) {
    if (!this.socket) throw new Error('WebSocket 未连接');
    this.socket.send({ data, fail: (error) => {
      this.emit('error', error);
      if (this.socket) this.socket.close();
    } });
  }

  consume(data) {
    let incoming;
    if (data instanceof ArrayBuffer) incoming = new Uint8Array(data);
    else if (data && data.data instanceof ArrayBuffer) incoming = new Uint8Array(data.data);
    else return;
    const merged = new Uint8Array(this.buffer.length + incoming.length);
    merged.set(this.buffer);
    merged.set(incoming, this.buffer.length);
    this.buffer = merged;
    if (merged.length > 262144) {
      this.emit('error', new Error('MQTT 消息超出限制'));
      if (this.socket) this.socket.close();
      this.buffer = new Uint8Array(0);
      return;
    }

    let offset = 0;
    while (offset + 2 <= this.buffer.length) {
      let multiplier = 1;
      let length = 0;
      let pos = offset + 1;
      let digit;
      do {
        if (pos >= this.buffer.length) { this.buffer = this.buffer.slice(offset); return; }
        digit = this.buffer[pos++];
        length += (digit & 127) * multiplier;
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128 * 128) {
          this.emit('error', new Error('非法 MQTT 剩余长度'));
          return;
        }
      } while (digit & 128);
      if (pos + length > this.buffer.length) break;
      this.lastReceived = Date.now();
      this.handlePacket(this.buffer[offset], this.buffer.slice(pos, pos + length));
      offset = pos + length;
    }
    this.buffer = this.buffer.slice(offset);
  }

  handlePacket(header, body) {
    const type = header >> 4;
    if (type === 2) {
      if (body.length < 2 || body[1] !== 0) {
        this.emit('error', new Error('EMQX 拒绝连接，返回码 ' + (body[1] || -1)));
        if (this.socket) this.socket.close();
        return;
      }
      this.connected = true;
      clearTimeout(this.handshakeTimer);
      this.startPing();
      this.emit('connect');
      return;
    }
    if (type === 9 && body.length >= 3) {
      const id = body[0] * 256 + body[1];
      const task = this.subscriptions.get(id);
      if (task) {
        clearTimeout(task.timer);
        this.subscriptions.delete(id);
        if (body[2] === 0x80) task.reject(new Error('EMQX 拒绝订阅，请检查主题授权'));
        else task.resolve();
      }
      return;
    }
    if (type === 4 && body.length === 2) {
      this.inflight.delete(body[0] * 256 + body[1]);
      return;
    }
    if (type !== 3 || body.length < 2) return;
    const topicLength = body[0] * 256 + body[1];
    if (body.length < 2 + topicLength) return;
    const topic = decodeText(body.slice(2, 2 + topicLength));
    const qos = (header >> 1) & 3;
    let cursor = 2 + topicLength;
    let id = 0;
    if (qos > 0) {
      if (body.length < cursor + 2) return;
      id = body[cursor] * 256 + body[cursor + 1];
      cursor += 2;
    }
    const message = decodeText(body.slice(cursor));
    this.emit('message', topic, message);
    if (qos === 1) this.send(packet(0x40, [id >> 8, id & 255]));
  }

  startPing() {
    this.stopPing();
    this.lastReceived = Date.now();
    this.lastPing = 0;
    this.pingTimer = setInterval(() => {
      if (!this.connected) return;
      const now = Date.now();
      if (now - this.lastReceived > (this.options.keepAlive || 60) * 1500) {
        this.emit('error', new Error('MQTT 心跳超时'));
        if (this.socket) this.socket.close();
        return;
      }
      this.inflight.forEach((message) => {
        if (now - message.sentAt < 3000) return;
        if (message.attempts >= 3) {
          if (this.socket) this.socket.close();
          return;
        }
        const retry = new Uint8Array(message.data.slice(0));
        retry[0] |= 0x08; // DUP, same packet identifier and request_id.
        this.send(retry.buffer);
        message.sentAt = now;
        message.attempts += 1;
      });
      if (now - this.lastPing >= (this.options.keepAlive || 60) * 750) {
        this.send(packet(0xc0, []));
        this.lastPing = now;
      }
    }, 3000);
  }

  rejectSubscriptions(error) {
    this.subscriptions.forEach((task) => { clearTimeout(task.timer); task.reject(error); });
    this.subscriptions.clear();
  }

  stopPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
}

module.exports = MqttClient;
