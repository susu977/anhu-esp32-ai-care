// pages/bindDevice/bindDevice.js
const { post } = require('../../utils/request.js');
const iot = require('../../utils/iot-service.js');

Page({
  data: {
    deviceId: ''
  },

  onLoad() {
    const openid = wx.getStorageSync('openid');
    const agentId = wx.getStorageSync('agentId');
    if (!openid || !agentId) {
      wx.reLaunch({ url: '/pages/login/login' });
    }
  },

  onInput(e) {
    this.setData({ deviceId: e.detail.value.trim() });
  },

  onBind() {
    const deviceCode = this.data.deviceId;
    if (!deviceCode) {
      wx.showToast({ title: '请输入设备编号', icon: 'none' });
      return;
    }

    const agentId = wx.getStorageSync('agentId');

    // ==== 真实后端：POST /device/bind/{agentId}/{deviceCode} ====
    // 后端路径参数，不是 body 参数！
    // 后端返回样例（需联调确认）：
    //   成功：可能 { code: 200, msg: "绑定成功" } 或直接空 body 表示成功
    //   失败：{ code: 500, msg: "设备已被绑定" }
    //
    // 开发工具请勾选"不校验合法域名"
    wx.showLoading({ title: '绑定中...', mask: true });

    // 接口路径：POST /xiaozhi/device/bind/{agentId}/{deviceCode}
    post('/device/bind/' + agentId + '/' + deviceCode)
      .then((res) => {
        wx.hideLoading();
        // 后端返回格式可能是 { code: 200, msg } 或直接空对象/字符串
        // 这里做兼容：只要不是明确的错误响应就算成功
        const isOk = !res
          || res.code === 0
          || res.code === 200
          || res.code === undefined;

        if (isOk) {
          wx.setStorageSync('iotDeviceId', deviceCode);
          iot.connect();
          wx.showToast({
            title: res && res.msg ? res.msg : '设备绑定成功',
            icon: 'success',
            duration: 1500
          });
          setTimeout(() => {
            wx.reLaunch({ url: '/pages/index/index' });
          }, 800);
        } else {
          wx.showToast({
            title: res && res.msg ? res.msg : '绑定失败',
            icon: 'none'
          });
        }
      })
      .catch((err) => {
        wx.hideLoading();
        console.error('[bindDevice] 绑定请求失败:', err);
        wx.showToast({ title: '绑定请求失败，请检查后端服务', icon: 'none' });
      });
  }
});
