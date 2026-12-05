const ALERT_KEY = 'iotFallAlerts';

function all() {
  const value = wx.getStorageSync(ALERT_KEY);
  return Array.isArray(value) ? value : [];
}

function save(items) {
  wx.setStorageSync(ALERT_KEY, items.slice(0, 100));
}

function formatTime(timestamp) {
  const date = new Date((Number.isFinite(timestamp) && timestamp > 1700000000 ? timestamp : Math.floor(Date.now() / 1000)) * 1000);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function addFall(payload) {
  if (!payload || typeof payload.device_id !== 'string') return null;
  if (payload.event === 'fall_cancelled' || payload.event === 'fall_acknowledged') {
    const items = all();
    const acknowledged = payload.event === 'fall_acknowledged';
    if (acknowledged && !payload.related_event_id) return null;
    const latest = items.find((item) => item.deviceId === payload.device_id &&
      (payload.related_event_id ? item.eventId === payload.related_event_id : !item.deviceCancelled));
    if (latest && (payload.related_event_id || !payload.timestamp || !latest.raw || payload.timestamp >= latest.raw.timestamp)) {
      if (acknowledged) {
        latest.handled = true;
        latest.deviceAcknowledged = true;
      } else if (!latest.deviceCancelled) {
        latest.deviceCancelled = true;
        latest.desc += ' 设备端已取消本地提醒，请核实老人情况。';
      }
      save(items);
      return latest;
    }
    return null;
  }
  if (!['fall_detected', 'manual_help'].includes(payload.event) || typeof payload.event_id !== 'string') return null;
  const items = all();
  if (payload.event_id && items.some((item) => item.eventId === payload.event_id)) return null;
  const id = Math.max(Date.now(), ...items.map((item) => Number(item.id) + 1));
  const manual = payload.event === 'manual_help';
  const item = {
    id,
    eventId: payload.event_id || String(id),
    deviceId: payload.device_id,
    type: manual ? '手动求助' : '跌倒告警',
    level: 'high',
    handled: false,
    time: formatTime(payload.timestamp),
    desc: manual ? '老人通过设备发起了紧急求助。' : `设备检测到疑似摔倒（峰值 ${Number(payload.peak_g || 0).toFixed(2)}g，姿态变化 ${Number(payload.angle_deg || 0).toFixed(0)}°）。`,
    raw: payload
  };
  items.unshift(item);
  save(items);
  return item;
}

function list(deviceId) {
  return all().filter((item) => !deviceId || String(item.deviceId) === String(deviceId));
}

function detail(id) {
  return all().find((item) => String(item.id) === String(id));
}

function markHandled(id, deviceAcknowledged = false) {
  const items = all();
  const item = items.find((entry) => String(entry.id) === String(id));
  if (item) {
    item.handled = true;
    if (deviceAcknowledged) item.deviceAcknowledged = true;
  }
  save(items);
  return !!item;
}

module.exports = { addFall, list, detail, markHandled };
