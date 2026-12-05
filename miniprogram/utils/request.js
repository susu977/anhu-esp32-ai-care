// utils/request.js
// 统一封装 wx.request
const iotStore = require('./iot-store.js');
const iotConfig = require('./iot-config.js');
const iot = require('./iot-service.js');
//
// ====== 渐进式对接说明 ======
// 可选业务后端示例: https://your-backend.example/xiaozhi
// 后端 application.yml: server.port=8002, servlet.context-path=/xiaozhi
//
// 已启用真实后端的接口（走 wx.request）：
//   GET  /device/bind/{agentId}               获取已绑定设备列表
//   POST /device/bind/{agentId}/{deviceCode}  绑定设备
//
// 继续走 mock 的接口（后端暂未提供或格式未对齐）：
//   /api/wxlogin            微信登录（后端不支持）
//   /api/getContacts        紧急联系人（本地存储）
//   /api/saveContacts       保存联系人（本地存储）
//   /api/getAlarmList       从 MQTT 本机事件缓存读取
//   /api/getAlarmDetail     从 MQTT 本机事件缓存读取
//   /api/markAlarmRead      MQTT 硬件确认后更新告警记录
//   /api/getRemindList      提醒列表（后端无此功能）
//   /api/saveRemind         保存提醒（后端无此功能）
//   /api/deleteRemind       删除提醒（后端无此功能）
//
// ★ 后端格式排查：若真实请求对不上，打开开发者工具 Console 查看
//   [REQUEST] 和 [RESPONSE] 日志，确认后端返回的字段名/结构
//
// 开发者工具需勾选：不校验合法域名 + 不校验 TLS 版本

const baseURL = 'https://your-backend.example/xiaozhi';
const TIMEOUT = 10000;

// ====== 走真实后端的接口前缀 ======
// 已启用：/device/bind/ 相关接口走后端 (虾哥 Spring Boot)
const REAL_API_PREFIXES = [
  '/device/bind/'
];

// ====== 【MOCK 模拟接口返回】 ======
// 后端暂未提供的接口走这里

// mock 状态追踪：记录被标记为"已处理"的告警 id，使 mock 链路也能正确反映状态变更
const _mockHandledAlarmIds = new Set();

function mockApi(url, method, data) {
  // 告警页面直接读取 MQTT 收到并落入本机缓存的真实摔倒事件。
  if (url === '/api/getAlarmList') {
    return Promise.resolve({ code: 0, list: iotStore.list(data && data.deviceId) });
  }
  if (url === '/api/markAlarmRead') {
    return iot.acknowledgeAlert(data && data.id).then(() => ({ code: 0, msg: '已确认，设备提醒已停止' }));
  }
  if (url === '/api/getAlarmDetail') {
    const item = iotStore.detail(data && data.id);
    if (!item) return Promise.resolve({ code: 1, data: null });
    return Promise.resolve({
      code: 0,
      data: Object.assign({}, item, {
        elderName: '',
        location: '设备 ' + item.deviceId,
        locationLngLat: null,
        linkageStatus: { communityNotified: false, communityDispatched: false, familyNotified: false, ambulanceCalled: false },
        contacts: (wx.getStorageSync('emergencyContacts') || {})[String(item.deviceId)] || {}
      })
    });
  }
  return new Promise((resolve) => {
    setTimeout(() => {
      switch (url) {
        case '/api/wxlogin': {
          // data 参数：{ code, role }
          // role 可选 'community'（社区工作人员）或 'family'（子女）
          const role = data && data.role === 'family' ? 'family' : 'community';
          const openid = role === 'family' ? 'o_family_123456' : 'o_community_123456';
          const agentId = role === 'family' ? 2 : 1;
          resolve({
            code: 0,
            openid,
            agentId,
            role,
            username: role === 'family' ? '张女士（子女）' : '李主任（社区）'
          });
          break;
        }

        // ==== 绑定设备 & 设备信息（接口路径已改为后端格式 /device/bind/）====
        // mock 用 url.indexOf 判断，不写死 case
        // POST /device/bind/{agentId}/{deviceCode}
        // GET  /device/bind/{agentId}
        // 这里靠下方 default 统一处理

        // ==== 告警历史（后端无此功能，继续 mock）====
        case '/api/getAlarmList': {
          const rawList = [
            { id: 1, time: '2026-09-04 09:12', type: '跌倒告警', level: 'high',   handled: false },
            { id: 2, time: '2026-09-03 22:03', type: '长时间未动', level: 'mid',    handled: true },
            { id: 3, time: '2026-09-03 14:47', type: '烟雾检测',   level: 'high',   handled: false },
            { id: 4, time: '2026-09-02 07:21', type: '起身提醒',   level: 'low',    handled: true }
          ];
          // 状态同步：覆盖已被标记处理的 id
          const list = rawList.map(item => ({
            ...item,
            handled: _mockHandledAlarmIds.has(item.id) ? true : item.handled
          }));
          resolve({ code: 0, list });
          break;
        }
        case '/api/markAlarmRead': {
          if (data && data.id) _mockHandledAlarmIds.add(data.id);
          resolve({ code: 0, msg: '已标记确认' });
          break;
        }

        // ==== 告警详情（按 deviceId 读取对应老人的联系人）====
        case '/api/getAlarmDetail': {
          const alarmId = data.id;
          // mock 告警：deviceId 分别对应社区的 4 台设备
          const mockDetails = {
            1: {
              id: 1, deviceId: 1, elderName: '王奶奶',
              type: '跌倒告警', level: 'high',
              time: '2026-09-04 09:12:35',
              location: '阳光社区3号楼201室·客厅',
              locationLngLat: [116.397428, 39.90923],
              desc: '设备加速度计检测到姿态异常，疑似跌倒。',
              linkageStatus: {
                communityNotified: true, communityDispatched: true,
                familyNotified: true, ambulanceCalled: false
              },
              handled: false
            },
            2: {
              id: 2, deviceId: 2, elderName: '李爷爷',
              type: '长时间未动', level: 'mid',
              time: '2026-09-03 22:03:11',
              location: '阳光社区5号楼103室·卧室',
              locationLngLat: [116.400123, 39.911234],
              desc: '设备长时间未检测到明显活动，可能存在异常。',
              linkageStatus: {
                communityNotified: true, communityDispatched: false,
                familyNotified: true, ambulanceCalled: false
              },
              handled: true
            },
            3: {
              id: 3, deviceId: 1, elderName: '王奶奶',
              type: '烟雾检测', level: 'high',
              time: '2026-09-03 14:47:22',
              location: '阳光社区3号楼201室·厨房',
              locationLngLat: [116.397428, 39.90923],
              desc: '厨房区域烟雾浓度超标，疑似锅具未关火引发油烟或火情。',
              linkageStatus: {
                communityNotified: true, communityDispatched: true,
                familyNotified: true, ambulanceCalled: false
              },
              handled: false
            },
            4: {
              id: 4, deviceId: 3, elderName: '赵阿姨',
              type: '起身提醒', level: 'low',
              time: '2026-09-02 07:21:00',
              location: '阳光社区7号楼305室·卧室',
              locationLngLat: [116.403456, 39.913456],
              desc: '检测到老人已起床活动，属于正常起居行为。',
              linkageStatus: {
                communityNotified: false, communityDispatched: false,
                familyNotified: false, ambulanceCalled: false
              },
              handled: true
            }
          };
          const detail = mockDetails[alarmId] || mockDetails[1];
          const finalHandled = _mockHandledAlarmIds.has(alarmId) ? true : detail.handled;

          // 按 deviceId 从 storage 读取该老人的联系人
          const storage = wx.getStorageSync('emergencyContacts') || {};
          const contacts = storage[String(detail.deviceId)] || {};
          // 没配置过 → 返回空对象让前端显示"未设置"
          const finalContacts = Object.keys(contacts).length > 0 ? contacts : {};

          resolve({ code: 0, data: Object.assign({}, detail, { handled: finalHandled, contacts: finalContacts }) });
          break;
        }

        // ==== 提醒管理（后端无此功能，继续 mock）====
        case '/api/getRemindList':
          resolve({
            code: 0,
            list: [
              { id: 1, time: '08:00', content: '吃降压药' },
              { id: 2, time: '12:30', content: '饭后散步30分钟' },
              { id: 3, time: '22:00', content: '睡前泡脚' }
            ]
          });
          break;
        case '/api/saveRemind':
          resolve({ code: 0, msg: '提醒保存成功' });
          break;
        case '/api/deleteRemind':
          resolve({ code: 0, msg: '提醒已删除' });
          break;

        // ==== 紧急联系人管理（按 deviceId 分组存储）====
        // storage key: 'emergencyContacts', 结构：{ '1': {...}, '2': {...}, ... }
        case '/api/getContacts': {
          // 旧数据迁移：如果 storage 是扁平结构（没有数字 key），自动迁移到 'default'
          let storage = wx.getStorageSync('emergencyContacts') || {};
          const keys = Object.keys(storage);
          const hasNumberKeys = keys.some((k) => /^\d+$/.test(k));
          if (!hasNumberKeys && keys.length > 0) {
            // 扁平 → 迁移到 'default'
            storage = { default: storage };
            wx.setStorageSync('emergencyContacts', storage);
          }

          const deviceId = data && data.deviceId ? String(data.deviceId) : 'default';
          const perDevice = storage[deviceId] || {};

          const defaultContacts = {
            communityName: '社区工作人员',
            communityPhone: '',
            familyName: '老人子女',
            familyPhone: '',
            emergencyPhone: '120'
          };
          const merged = Object.assign({}, defaultContacts, perDevice);
          resolve({ code: 0, data: merged });
          break;
        }
        case '/api/saveContacts': {
          const dataToSave = data || {};
          const deviceId = dataToSave.deviceId ? String(dataToSave.deviceId) : 'default';
          const allowedKeys = ['communityName', 'communityPhone', 'familyName', 'familyPhone', 'emergencyPhone'];
          const cleaned = {};
          for (const k of allowedKeys) {
            if (dataToSave[k] !== undefined && dataToSave[k] !== null) {
              cleaned[k] = dataToSave[k];
            }
          }
          // 读当前 storage → 写入对应 deviceId 分组
          const storage = wx.getStorageSync('emergencyContacts') || {};
          storage[deviceId] = cleaned;
          wx.setStorageSync('emergencyContacts', storage);
          resolve({ code: 0, msg: '联系人保存成功', data: cleaned });
          break;
        }

        default:
          // 兼容 /device/bind/{agentId} 和 /device/bind/{agentId}/{deviceCode}
          if (url.indexOf('/device/bind/') === 0) {
            // 带 deviceCode 的是绑定请求
            if (url.split('/').length >= 5 && url.split('/')[4]) {
              // POST /device/bind/{agentId}/{deviceCode} → 绑定设备成功
              resolve({ code: 0, msg: '设备绑定成功' });
            } else {
              // GET /device/bind/{agentId} → 返回已绑定设备列表
              // 解析 agentId：url.split('/')[3]
              const aid = parseInt(url.split('/')[3], 10);
              let list;
              if (aid === 1) {
                // 社区账号：返回多个设备，附带未处理告警数
                list = [
                  { id: 1, name: '小智AI-001', elderName: '王奶奶', online: true,  unhandledAlarmCount: 2, location: '阳光社区3号楼201' },
                  { id: 2, name: '小智AI-002', elderName: '李爷爷', online: true,  unhandledAlarmCount: 0, location: '阳光社区5号楼103' },
                  { id: 3, name: '小智AI-003', elderName: '赵阿姨', online: false, unhandledAlarmCount: 1, location: '阳光社区7号楼305' },
                  { id: 4, name: '小智AI-004', elderName: '刘大爷', online: true,  unhandledAlarmCount: 0, location: '阳光社区1号楼402' }
                ];
              } else {
                // 子女账号：只返回自家老人的单设备
                list = [
                  { id: 1, name: '小智AI-001', elderName: '王奶奶（母亲）', online: true, unhandledAlarmCount: 1, location: '阳光社区3号楼201' }
                ];
              }
              resolve({ code: 0, list });
            }
          } else {
            resolve({ code: 0, data: null });
          }
      }
    }, 400);
  });
}

// 判断一个 URL 是否应该走真实后端
function shouldUseRealApi(url) {
  for (let i = 0; i < REAL_API_PREFIXES.length; i++) {
    if (url.indexOf(REAL_API_PREFIXES[i]) === 0) {
      return true;
    }
  }
  return false;
}

function request(options) {
  const { url, method = 'GET', data = {}, header = {}, showError = true } = options;

  // MQTT 联调阶段无需依赖原来局域网中的 Spring Boot。这里是本机配对，
  // 不是云端所有权绑定；正式使用时改为后端校验并签发设备权限。
  if (iotConfig.localPairing && url.startsWith('/device/bind/')) {
    const code = url.split('/')[4];
    if (method === 'POST') {
      if (!code || !/^[A-Za-z0-9_.:-]+$/.test(code)) {
        return Promise.resolve({ code: 1, msg: '设备编号格式无效' });
      }
      wx.setStorageSync('iotDeviceId', code);
      iot.connect();
      return Promise.resolve({ code: 0, msg: '本机已选择设备' });
    }
    const id = iot.deviceId();
    return Promise.resolve({ code: 0, list: [{
      id, name: '小智AI ' + id, elderName: '已配对设备',
      online: iot.status().online,
      unhandledAlarmCount: iotStore.list(id).filter((item) => !item.handled).length,
      location: '位置未设置'
    }] });
  }

  // ====== 混合模式：能走真实后端的走真实，否则走 mock ======
  if (!shouldUseRealApi(url)) {
    return mockApi(url, method, data);
  }

  // ====== 真实后端模式（wx.request）======
  const fullUrl = baseURL + url;
  console.log('[REQUEST]', method, fullUrl, data);

  return new Promise((resolve, reject) => {
    wx.request({
      url: fullUrl,
      method,
      data,
      header: Object.assign({
        'content-type': 'application/json'
      }, header),
      timeout: TIMEOUT,
      success(res) {
        console.log('[RESPONSE]', method, url, 'status=', res.statusCode, 'data=', res.data);
        if (res.statusCode === 200) {
          // 兼容常见后端格式：
          //   格式 A: { code: 0, msg: "", data: {...} }      —— 标准 Spring Boot
          //   格式 B: { code: 200, data: [...] }             —— 列表场景
          //   格式 C: 直接返回业务对象 {...}                   —— 无 code 包装
          //   格式 D: { success: true, data: {...} }          —— 另一种常见封装
          resolve(res.data);
        } else {
          if (showError) {
            wx.showToast({
              title: '请求失败(' + res.statusCode + ')',
              icon: 'none',
              duration: 2000
            });
          }
          reject(res);
        }
      },
      fail(err) {
        console.error('[REQUEST FAIL]', method, fullUrl, err);
        if (showError) {
          wx.showToast({
            title: '网络异常，请稍后重试',
            icon: 'none',
            duration: 2000
          });
        }
        reject(err);
      }
    });
  });
}

// 快捷方法
const get = (url, data, options = {}) => request(Object.assign({ url, method: 'GET', data }, options));
const post = (url, data, options = {}) => request(Object.assign({ url, method: 'POST', data }, options));

module.exports = {
  baseURL,
  request,
  get,
  post
};
