// pages/contacts/contacts.js
const { get, post } = require('../../utils/request.js');

// 三个固定联系人位：定义好 key、默认名称、图标
const CONTACT_DEFS = [
  { key: 'community', label: '社区工作人员', icon: '🏘️', nameKey: 'communityName', phoneKey: 'communityPhone', required: true  },
  { key: 'family',    label: '老人子女',     icon: '👨‍👩‍👧', nameKey: 'familyName',    phoneKey: 'familyPhone',    required: true  },
  { key: 'emergency', label: '紧急救援',     icon: '🚑', nameKey: 'emergencyName', phoneKey: 'emergencyPhone', required: false, systemDefault: true, defaultPhone: '120' }
];

Page({
  data: {
    // ---- 设备上下文 ----
    deviceId: '',          // 有值时：按设备维度存；空时：全局默认
    elderName: '',         // 老人姓名（用于标题）
    scopeLabel: '全局',    // 显示用："全局" 或 "王奶奶"

    loading: true,
    contacts: [],          // 渲染用的联系人数组
    showModal: false,
    currentEdit: null,
    formName: '',
    formPhone: ''
  },

  onLoad(query) {
    const openid = wx.getStorageSync('openid');
    if (!openid) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }

    const deviceId = query && query.deviceId ? String(query.deviceId) : '';
    const elderName = query && query.elderName ? decodeURIComponent(query.elderName) : '';
    const scopeLabel = elderName ? elderName : '全局';

    this.setData({ deviceId, elderName, scopeLabel });

    // 动态设置导航栏标题
    if (elderName) {
      wx.setNavigationBarTitle({ title: elderName + ' · 紧急联系人' });
    } else {
      wx.setNavigationBarTitle({ title: '紧急联系人' });
    }

    this.fetchContacts();
  },

  onShow() {
    if (wx.getStorageSync('openid')) {
      this.fetchContacts();
    }
  },

  /** 拉取联系人配置（带 deviceId 从 storage 分组读） */
  fetchContacts() {
    this.setData({ loading: true });
    const { deviceId } = this.data;

    const params = {};
    if (deviceId) params.deviceId = deviceId;

    get('/api/getContacts', params)
      .then((res) => {
        const saved = (res && res.data) || {};
        const contacts = CONTACT_DEFS.map((def) => {
          const defaultName = def.systemDefault ? '紧急救援' : def.label;
          return {
            key: def.key,
            label: def.label,
            icon: def.icon,
            name: saved[def.nameKey] || defaultName,
            phone: saved[def.phoneKey] || def.defaultPhone || '',
            required: !!def.required,
            systemDefault: !!def.systemDefault,
            nameKey: def.nameKey,
            phoneKey: def.phoneKey,
            configured: !!(saved[def.phoneKey] || def.defaultPhone)
          };
        });
        this.setData({ loading: false, contacts });
      })
      .catch(() => {
        this.setData({ loading: false });
        wx.showToast({ title: '获取联系人失败', icon: 'none' });
      });
  },

  /** 点击某一行，打开编辑弹窗 */
  onTapContact(e) {
    const idx = e.currentTarget.dataset.index;
    const contact = this.data.contacts[idx];
    this.setData({
      showModal: true,
      currentEdit: contact,
      formName: contact.name,
      formPhone: contact.phone
    });
  },

  closeModal() {
    this.setData({ showModal: false, currentEdit: null, formName: '', formPhone: '' });
  },

  onNameInput(e) {
    this.setData({ formName: e.detail.value });
  },

  onPhoneInput(e) {
    this.setData({ formPhone: e.detail.value });
  },

  /** 提交保存，payload 携带 deviceId */
  onSubmit() {
    const { currentEdit, formName, formPhone, deviceId } = this.data;
    if (!currentEdit) return;

    if (currentEdit.required && !formPhone.trim()) {
      wx.showToast({ title: '请填写联系电话', icon: 'none' });
      return;
    }
    if (formPhone && !/^[\d\s\-+]{5,20}$/.test(formPhone.trim())) {
      wx.showToast({ title: '电话格式不正确', icon: 'none' });
      return;
    }

    const payload = {};
    const all = {};
    this.data.contacts.forEach((c) => {
      all[c.nameKey] = c.name;
      all[c.phoneKey] = c.phone;
    });
    all[currentEdit.nameKey] = formName.trim();
    all[currentEdit.phoneKey] = formPhone.trim();
    Object.assign(payload, all);

    // 关键：携带 deviceId，让 mock 按设备分组存储
    if (deviceId) payload.deviceId = deviceId;

    wx.showLoading({ title: '保存中...', mask: true });
    post('/api/saveContacts', payload)
      .then((res) => {
        wx.hideLoading();
        if (res.code === 0) {
          wx.showToast({ title: res.msg || '保存成功', icon: 'success' });
          this.closeModal();
          this.fetchContacts();
        } else {
          wx.showToast({ title: res.msg || '保存失败', icon: 'none' });
        }
      })
      .catch(() => wx.hideLoading());
  },

  /** 一键电话拨打 */
  onTestCall(e) {
    const idx = e.currentTarget.dataset.index;
    const contact = this.data.contacts[idx];
    if (!contact.phone) {
      wx.showToast({ title: '尚未配置电话', icon: 'none' });
      return;
    }
    wx.makePhoneCall({
      phoneNumber: contact.phone,
      fail: () => {}
    });
  }
});
