// pages/alarmDetail/alarmDetail.js
const { get, post } = require('../../utils/request.js');
const iot = require('../../utils/iot-service.js');

// 险情等级映射
const LEVEL_MAP = {
  high: { text: '高危',   className: 'level-high',   bannerClass: 'banner-danger' },
  mid:  { text: '中危',   className: 'level-mid',    bannerClass: 'banner-warn'  },
  low:  { text: '低危',   className: 'level-low',    bannerClass: 'banner-safe'  }
};

Page({
  data: {
    alarmId: null,
    loading: true,

    // ---- 设备 ID（用于跳转远程协助）----
    deviceId: null,

    // ---- 告警基础信息（预处理后，供 WXML 直接绑定）----
    type: '',
    levelText: '',
    levelClass: '',
    bannerClass: '',
    time: '',
    location: '',
    locationLngLat: null,
    desc: '',
    deviceAcknowledged: false,
    deviceCancelled: false,
    processing: false,
    handled: false,
    handledText: '',

    // ---- 联动进度 ----
    linkageSteps: [],   // [{ label, done, icon }]

    // ---- 紧急联系人 ----
    contacts: {
      communityName: '',
      communityPhone: '',
      familyName: '',
      familyPhone: '',
      emergencyPhone: '120'
    },
    contactsConfigured: false,  // 是否已配置社区/子女电话

    // ---- 应急处理建议 ----
    suggestion: ''
  },

  onLoad(query) {
    const id = parseInt(query.id, 10);
    if (!id) {
      wx.showToast({ title: '参数错误', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 1500);
      return;
    }
    this.setData({ alarmId: id });
    this.unsubscribeIot = iot.on((type, alert) => {
      if (type === 'fall' && alert.id === this.data.alarmId) this.fetchDetail(this.data.alarmId);
    });
    this.fetchDetail(id);
  },

  onUnload() { if (this.unsubscribeIot) this.unsubscribeIot(); },

  /** 从子页（如联系人配置页）返回时刷新数据 */
  onShow() {
    if (this.data.alarmId) {
      this.fetchDetail(this.data.alarmId);
    }
  },

  /** 获取告警详情 */
  fetchDetail(id) {
    this.setData({ loading: true });
    get('/api/getAlarmDetail', { id })
      .then((res) => {
        this.setData({ loading: false });
        if (res.code !== 0 || !res.data) {
          wx.showToast({ title: '获取详情失败', icon: 'none' });
          return;
        }
        this.applyDetail(res.data);
      })
      .catch(() => {
        this.setData({ loading: false });
        wx.showToast({ title: '网络异常', icon: 'none' });
      });
  },

  /** 把后端返回的原始 data 预处理成 WXML 友好的结构 */
  applyDetail(raw) {
    const levelCfg = LEVEL_MAP[raw.level] || LEVEL_MAP.low;

    // 构建联动进度步骤数组
    const ls = raw.linkageStatus || {};
    const linkageSteps = [
      { label: '社区已通知',       done: !!ls.communityNotified,   icon: ls.communityNotified   ? '✅' : '⏳' },
      { label: '社区工作人员已出动', done: !!ls.communityDispatched, icon: ls.communityDispatched ? '✅' : '⏳' },
      { label: '子女已通知',       done: !!ls.familyNotified,      icon: ls.familyNotified      ? '✅' : '⏳' },
      { label: '急救车已调度',     done: !!ls.ambulanceCalled,     icon: ls.ambulanceCalled     ? '✅' : '⏳' }
    ];

    // 应急处理建议（按告警类型给出不同指引）
    const suggestion = this.buildSuggestion(raw);

    // 联系人：后端（或 storage）可能返回完整字段或只有 phone
    const rawContacts = raw.contacts || {};
    const contacts = {
      communityName:   rawContacts.communityName   || '社区工作人员',
      communityPhone:  rawContacts.communityPhone  || '',
      familyName:      rawContacts.familyName      || '老人子女',
      familyPhone:     rawContacts.familyPhone     || '',
      emergencyPhone:  rawContacts.emergencyPhone  || '120'
    };
    // 社区或子女至少有一个配了，就算"已配置"
    const contactsConfigured = !!(contacts.communityPhone || contacts.familyPhone);

    this.setData({
      type: raw.type || '未知告警',
      levelText: levelCfg.text,
      levelClass: levelCfg.className,
      bannerClass: levelCfg.bannerClass,
      time: raw.time || '',
      location: raw.location || '位置未知',
      locationLngLat: raw.locationLngLat || null,
      desc: raw.desc || '',
      deviceAcknowledged: !!raw.deviceAcknowledged,
      deviceCancelled: !!raw.deviceCancelled,
      handled: !!raw.handled,
      handledText: raw.handled ? '已处理' : '待确认',
      linkageSteps,
      contacts,
      contactsConfigured,
      suggestion,
      deviceId: raw.deviceId || null
    });

    // 设置导航栏标题为告警类型
    wx.setNavigationBarTitle({ title: raw.type || '告警详情' });
  },

  /** 按告警类型生成应急处理建议 */
  buildSuggestion(raw) {
    const type = (raw.type || '').trim();
    const level = raw.level;
    const base = '请保持冷静，先确认老人意识状态和呼吸情况，不要急于移动伤员。';
    const tips = {
      '跌倒告警': [
        base,
        '如老人意识清醒：先询问疼痛部位，检查是否有外伤、出血或畸形。',
        '如疑似骨折：不要搬动老人，用软物垫在身下保暖，等待医护人员。',
        '如老人意识不清：立即拨打120急救电话，清理口鼻异物，保持呼吸道通畅。',
        '密切观察呼吸和脉搏，必要时进行心肺复苏。'
      ],
      '烟雾检测': [
        '立即关闭燃气/电源，打开门窗通风。',
        '用湿毛巾捂住口鼻，弯腰低姿撤离。',
        '若火情较大，迅速拨打119，撤离到安全区域等待救援。'
      ],
      '长时间未动': [
        base,
        '轻声呼唤老人，观察是否有回应或身体微动。',
        '若长时间无回应，应立即安排人员上门查看或远程对讲确认。'
      ],
      '起身提醒': [
        '老人已正常起床活动，注意观察今日状态即可。'
      ]
    };
    const arr = tips[type] || [base, '具体情况请联系现场工作人员处理。'];
    // 高危且未处理时，建议前加⚠️
    const prefix = (level === 'high' && !raw.handled) ? '⚠️ 紧急处理建议\n' : '';
    return prefix + arr.join('\n');
  },

  // ========== 用户操作 ==========

  /** 拨打社区电话 */
  callCommunity() {
    const phone = this.data.contacts.communityPhone;
    if (!phone) {
      this.promptGoContacts('社区工作人员电话尚未配置');
      return;
    }
    this.callPhone(phone, '社区工作人员');
  },

  /** 拨打子女电话 */
  callFamily() {
    const phone = this.data.contacts.familyPhone;
    if (!phone) {
      this.promptGoContacts('老人子女电话尚未配置');
      return;
    }
    this.callPhone(phone, '老人子女');
  },

  /** 拨打紧急电话（120/119） */
  callEmergency() {
    this.callPhone(this.data.contacts.emergencyPhone || '120', '紧急救援');
  },

  /** 未配置联系人时弹窗引导 */
  promptGoContacts(msg) {
    wx.showModal({
      title: '提示',
      content: msg + '，是否前往紧急联系人页面配置？',
      confirmText: '去配置',
      cancelText: '稍后',
      success: (res) => {
        if (res.confirm) {
          wx.navigateTo({ url: '/pages/contacts/contacts' });
        }
      }
    });
  },

  /** 跳转到紧急联系人配置页（给 WXML "去配置"按钮调用） */
  goContacts() {
    // 带上 deviceId，让联系人页按设备分组存
    const deviceId = this.data.deviceId;
    if (deviceId) {
      wx.navigateTo({ url: '/pages/contacts/contacts?deviceId=' + deviceId });
    } else {
      wx.navigateTo({ url: '/pages/contacts/contacts' });
    }
  },

  /** 通用拨打电话 */
  callPhone(phone, label) {
    if (!phone) {
      wx.showToast({ title: label + '未设置', icon: 'none' });
      return;
    }
    // mock 数据中可能是脱敏号码如 138-****-8888，这种无法拨打
    if (phone.indexOf('*') >= 0) {
      wx.showModal({
        title: label,
        content: '当前为演示数据，号码已脱敏。\n真实环境下将拨打：' + phone,
        showCancel: false,
        confirmText: '知道了'
      });
      return;
    }
    wx.makePhoneCall({
      phoneNumber: phone,
      fail: () => wx.showToast({ title: '取消拨打', icon: 'none' })
    });
  },

  /** 在地图中打开事发位置 */
  openLocation() {
    const { locationLngLat, location } = this.data;
    if (!locationLngLat || locationLngLat.length < 2) {
      wx.showToast({ title: '暂无位置信息', icon: 'none' });
      return;
    }
    wx.openLocation({
      latitude: locationLngLat[1],
      longitude: locationLngLat[0],
      name: location,
      address: location,
      fail: () => wx.showToast({ title: '打开地图失败', icon: 'none' })
    });
  },

  /** 标记告警为安全/已处理 */
  markSafe() {
    if (this.data.processing) return;
    wx.showModal({
      title: '确认标记',
      content: '确认老人目前安全？确认后将停止该次跌倒或求助提醒。',
      confirmColor: '#52C41A',
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ processing: true });
        wx.showLoading({ title: '等待设备确认', mask: true });
        const openid = wx.getStorageSync('openid');
        post('/api/markAlarmRead', { openid, id: this.data.alarmId })
          .then((res2) => {
            wx.hideLoading();
            if (res2.code === 0) {
              wx.showToast({ title: res2.msg || '已标记安全', icon: 'success' });
              // 刷新详情（重新拉取以更新联动状态）
              this.fetchDetail(this.data.alarmId);
            } else {
              wx.showToast({ title: res2.msg || '操作失败', icon: 'none' });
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
  }
});
