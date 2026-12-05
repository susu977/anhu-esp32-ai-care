// pages/index/index.js
const app = getApp();
const { get } = require('../../utils/request.js');
const iot = require('../../utils/iot-service.js');

Page({
  data: {
    // ---- 角色 & 用户信息 ----
    role: '',              // 'community' 或 'family'
    username: '',
    roleLabel: '',         // 角色中文

    // ---- 设备数据 ----
    loading: true,
    deviceList: [],        // 社区端：多设备；子女端：单设备数组
    singleDevice: null,    // 子女端直接取第一个

    // ---- 统计 ----
    unhandledTotal: 0,     // 未处理告警总数
    onlineCount: 0,        // 在线设备数（社区端）
    messageStatus: '消息服务未连接'
  },

  onLoad() {
    const openid = wx.getStorageSync('openid');
    const agentId = wx.getStorageSync('agentId');
    const role = wx.getStorageSync('role');

    if (!openid || !agentId) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }

    const roleLabel = role === 'community' ? '社区工作人员' : '子女/家属';
    this.setData({
      role,
      username: wx.getStorageSync('username') || '',
      roleLabel
    });

    this.fetchDevices();
    this.unsubscribeIot = iot.on((type, data) => {
      if (['connection', 'presence', 'fall'].includes(type)) this.fetchDevices();
      if (type === 'fall' && !data.deviceCancelled && !data.handled) {
        wx.showToast({ title: data.type + '，请查看告警记录', icon: 'none', duration: 3000 });
      }
    });
  },

  onUnload() { if (this.unsubscribeIot) this.unsubscribeIot(); },

  onShow() {
    if (wx.getStorageSync('openid') && wx.getStorageSync('agentId')) {
      this.fetchDevices();
    }
  },

  /** 拉取设备列表 */
  fetchDevices() {
    const status = iot.status();
    this.setData({ messageStatus: !iot.configured() ? '请先配置消息服务账号' : status.connected ? (status.online ? '消息服务已连接 · 设备在线' : '消息服务已连接 · 等待设备') : '消息服务连接中' });
    const agentId = wx.getStorageSync('agentId');
    this.setData({ loading: true });

    get('/device/bind/' + agentId)
      .then((res) => {
        this.setData({ loading: false });

        let list = [];
        if (Array.isArray(res)) {
          list = res;
        } else if (res && Array.isArray(res.data)) {
          list = res.data;
        } else if (res && Array.isArray(res.list)) {
          list = res.list;
        }

        // 预处理设备数据：加 onlineDotClass / onlineStatusText 等派生字段
        list = list.map(d => ({
          ...d,
          onlineDotClass: d.online ? 'dot-online' : 'dot-offline',
          onlineStatusText: d.online ? '在线' : '离线'
        }));

        const onlineCount = list.filter(d => d.online).length;
        const unhandledTotal = list.reduce((sum, d) => sum + (d.unhandledAlarmCount || 0), 0);

        this.setData({
          deviceList: list,
          singleDevice: list.length > 0 ? list[0] : null,
          onlineCount,
          unhandledTotal
        });
      })
      .catch((err) => {
        this.setData({ loading: false, deviceList: [], singleDevice: null });
        console.error('[index] 获取设备信息失败:', err);
        wx.showToast({ title: '获取设备信息失败（后端可能未启动）', icon: 'none', duration: 2500 });
      });
  },

  // ========== 导航 ==========

  goBindDevice() {
    wx.navigateTo({ url: '/pages/bindDevice/bindDevice' });
  },

  goAlarmList() {
    wx.navigateTo({ url: '/pages/alarmList/alarmList' });
  },

  goAlarmDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/alarmDetail/alarmDetail?id=' + id });
  },

  goRemind() {
    wx.navigateTo({ url: '/pages/remind/remind' });
  },

  goContacts(e) {
    // 两种调用路径：
    // 1) 快捷功能区入口：无 dataset
    // 2) 设备卡片内按钮：带 data-device-id / data-elder-name
    if (e && e.currentTarget && e.currentTarget.dataset) {
      const { deviceId, elderName } = e.currentTarget.dataset;
      if (deviceId) {
        const name = elderName ? encodeURIComponent(elderName) : '';
        wx.navigateTo({ url: '/pages/contacts/contacts?deviceId=' + deviceId + '&elderName=' + name });
        return;
      }
    }
    wx.navigateTo({ url: '/pages/contacts/contacts' });
  },

  /** 点击设备卡片，跳告警列表并预过滤 */
  goDeviceAlarms(e) {
    const deviceId = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/alarmList/alarmList?deviceId=' + deviceId });
  },

  onLogout() {
    wx.showModal({
      title: '提示',
      content: '确定要退出登录吗？',
      success: (res) => {
        if (res.confirm) {
          app.clearLoginInfo();
          wx.reLaunch({ url: '/pages/login/login' });
        }
      }
    });
  }
});
