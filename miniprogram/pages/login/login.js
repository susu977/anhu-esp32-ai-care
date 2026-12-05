// pages/login/login.js
const app = getApp();
const { post } = require('../../utils/request.js');

Page({
  data: {
    selectedRole: '',  // 'community' 或 'family'
    agreeProtocol: false
  },

  onLoad() {
    // 已登录直接跳首页
    if (wx.getStorageSync('openid') && wx.getStorageSync('agentId')) {
      wx.reLaunch({ url: '/pages/index/index' });
    }
  },

  // 选择角色
  selectRole(e) {
    const role = e.currentTarget.dataset.role;
    this.setData({ selectedRole: role });
  },

  // 切换协议同意
  toggleAgree() {
    this.setData({ agreeProtocol: !this.data.agreeProtocol });
  },

  // 微信登录
  onWxLogin() {
    const { selectedRole, agreeProtocol } = this.data;

    if (!selectedRole) {
      wx.showToast({ title: '请先选择您的身份', icon: 'none' });
      return;
    }
    if (!agreeProtocol) {
      wx.showToast({ title: '请先阅读并同意用户协议', icon: 'none' });
      return;
    }

    wx.showLoading({ title: '登录中...', mask: true });

    // 用 code 换取登录态（mock），带上 role 参数区分角色
    // 注：真实后端应该是账号密码登录（POST /xiaozhi/user/login），后端根据账号返回 role
    post('/api/wxlogin', { code: 'mock_wx_code_' + Date.now(), role: selectedRole })
      .then((res) => {
        wx.hideLoading();
        if (res.code === 0 && res.openid) {
          // 用 app.js 的统一方法保存
          app.setLoginInfo({
            openid: res.openid,
            agentId: res.agentId,
            role: res.role,
            username: res.username
          });
          wx.showToast({ title: '登录成功', icon: 'success', duration: 1200 });
          setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 800);
        } else {
          wx.showToast({ title: res.msg || '登录失败', icon: 'none' });
        }
      })
      .catch(() => {
        wx.hideLoading();
        wx.showToast({ title: '登录失败，请重试', icon: 'none' });
      });
  }
});
