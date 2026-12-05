// app.js
const iot = require('./utils/iot-service.js');

App({
  globalData: {
    userInfo: null,
    role: '',           // 'community' 或 'family'
    username: '',
    openid: '',
    agentId: null
  },

  onLaunch() {
    // 启动时把 storage 里的登录信息同步到 globalData，方便后续页面直接取
    this.globalData.role = wx.getStorageSync('role') || '';
    this.globalData.username = wx.getStorageSync('username') || '';
    this.globalData.openid = wx.getStorageSync('openid') || '';
    this.globalData.agentId = wx.getStorageSync('agentId') || null;
  },

  onShow() {
    iot.connect();
  },

  onHide() {
    // 微信会挂起后台小程序；回到前台时自动重连并查询设备状态。
    iot.disconnect();
  },

  /** 登录成功后统一更新 storage + globalData */
  setLoginInfo(info) {
    const { openid, agentId, role, username } = info;
    wx.setStorageSync('openid', openid);
    wx.setStorageSync('agentId', agentId);
    wx.setStorageSync('role', role);
    wx.setStorageSync('username', username || '');
    Object.assign(this.globalData, { openid, agentId, role, username: username || '' });
  },

  /** 退出登录：清 storage + 清 globalData */
  clearLoginInfo() {
    wx.removeStorageSync('openid');
    wx.removeStorageSync('agentId');
    wx.removeStorageSync('role');
    wx.removeStorageSync('username');
    Object.assign(this.globalData, { openid: '', agentId: null, role: '', username: '' });
  }
});
