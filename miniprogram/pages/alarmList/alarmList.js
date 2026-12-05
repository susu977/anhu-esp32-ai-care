// pages/alarmList/alarmList.js
const { get, post } = require('../../utils/request.js');
const iot = require('../../utils/iot-service.js');

Page({
  data: {
    list: [],
    loading: true,
    processing: false
  },

  onLoad(options) {
    const openid = wx.getStorageSync('openid');
    if (!openid) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.deviceId = options && options.deviceId ? options.deviceId : '';
    this.unsubscribeIot = iot.on((type) => {
      if (type === 'fall') this.fetchList();
    });
    this.fetchList();
  },

  onUnload() {
    if (this.unsubscribeIot) this.unsubscribeIot();
  },

  onShow() {
    if (wx.getStorageSync('openid')) {
      this.fetchList();
    }
  },

  fetchList() {
    const openid = wx.getStorageSync('openid');
    this.setData({ loading: true });

    // ==== GET /api/getAlarmList ====
    // 请求参数：openid
    // 后端返回样例：
    // {
    //   "code": 0,
    //   "list": [
    //     { "id": 1, "time": "2026-08-29 09:12", "type": "跌倒告警", "level": "high", "handled": false }
    //   ]
    // }
    get('/api/getAlarmList', { openid, deviceId: this.deviceId })
      .then((res) => {
        let list = res.code === 0 ? (res.list || []) : [];
        // 预处理：给每项加上 levelText（险情等级中文）
        list = list.map(item => {
          const levelTextMap = { high: '高危', mid: '中危', low: '低危' };
          return Object.assign({}, item, {
            levelText: levelTextMap[item.level] || '未知'
          });
        });
        this.setData({ loading: false, list });
      })
      .catch(() => {
        this.setData({ loading: false });
        wx.showToast({ title: '获取告警列表失败', icon: 'none' });
      });
  },

  // 点击跳转到告警详情
  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/alarmDetail/alarmDetail?id=' + id });
  },

  // 标记已确认
  onMarkRead(e) {
    if (this.data.processing) return;
    const { id } = e.currentTarget.dataset;
    this.setData({ processing: true });
    wx.showLoading({ title: '等待设备确认', mask: true });

    // ==== POST /api/markAlarmRead ====
    // 请求参数：{ openid, id }
    // 后端返回样例：{ "code": 0, "msg": "已标记确认" }
    const openid = wx.getStorageSync('openid');
    post('/api/markAlarmRead', { openid, id })
      .then((res) => {
        wx.hideLoading();
        if (res.code === 0) {
          this.fetchList();
          wx.showToast({ title: res.msg || '已标记确认', icon: 'success' });
        } else {
          wx.showToast({ title: res.msg || '操作失败', icon: 'none' });
        }
      })
      .catch((error) => {
        wx.hideLoading();
        wx.showToast({ title: error.message || '设备确认失败，请重试', icon: 'none' });
      })
      .finally(() => {
        this.setData({ processing: false });
      });
  }
});
