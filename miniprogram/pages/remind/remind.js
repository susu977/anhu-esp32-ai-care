// pages/remind/remind.js
const iot = require('../../utils/iot-service.js');

Page({
  data: {
    list: [],
    loading: true,
    showForm: false,
    time: '08:00',
    content: '',
    saving: false
  },

  onLoad() {
    const openid = wx.getStorageSync('openid');
    if (!openid) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.unsubscribeIot = iot.on((type, data) => {
      if (type === 'alarms') this.setData({ loading: false, list: data });
    });
    iot.connect();
    this.fetchList();
  },

  onUnload() {
    if (this.unsubscribeIot) this.unsubscribeIot();
  },

  fetchList() {
    this.setData({ loading: true });
    const cached = iot.getAlarms();
    if (cached.length) this.setData({ loading: false, list: cached });
    iot.queryAlarms()
      .then(() => this.setData({ loading: false, list: iot.getAlarms() }))
      .catch((error) => {
        this.setData({ loading: false });
        wx.showToast({ title: error.message || '获取设备闹钟失败', icon: 'none' });
      });
  },

  // 打开/关闭新增表单
  openForm() {
    this.setData({ showForm: true, time: '08:00', content: '' });
  },
  closeForm() {
    if (this.data.saving) return;
    this.setData({ showForm: false });
  },

  // Explicit handler keeps taps inside the card away from the backdrop.
  onFormTap() {},

  // 时间选择
  onTimeChange(e) {
    this.setData({ time: e.detail.value });
  },

  // 内容输入
  onContentInput(e) {
    this.setData({ content: e.detail.value });
  },

  onContentBlur(e) {
    this.setData({ content: e.detail.value });
  },

  // 提交新增
  onSubmit() {
    if (this.data.saving) return;
    const { time } = this.data;
    const content = this.data.content.trim();
    if (!content) {
      wx.showToast({ title: '请填写提醒内容', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    wx.showLoading({ title: '保存中...', mask: true });
    iot.setAlarm(time, content, true)
      .then(() => {
        wx.hideLoading();
        wx.showToast({ title: '已同步到设备', icon: 'success' });
        this.setData({ showForm: false, list: iot.getAlarms() });
        this.fetchList();
      })
      .catch((error) => {
        wx.hideLoading();
        wx.showToast({ title: error.message || '保存失败', icon: 'none' });
      })
      .finally(() => {
        this.setData({ saving: false });
      });
  },

  // 删除
  onDelete(e) {
    const { id } = e.currentTarget.dataset;
    wx.showModal({
      title: '确认删除',
      content: '删除后无法恢复，确定要删除吗？',
      success: (res) => {
        if (!res.confirm) return;
        iot.deleteAlarm(id)
          .then(() => iot.queryAlarms())
          .then(() => {
            this.setData({ list: iot.getAlarms() });
            wx.showToast({ title: '提醒已删除', icon: 'success' });
          })
          .catch((error) => wx.showToast({ title: error.message || '删除失败', icon: 'none' }));
      }
    });
  }
});
