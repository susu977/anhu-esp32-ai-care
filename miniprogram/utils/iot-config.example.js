// Copy this file to iot-config.js, then enter your own connection credentials.
// iot-config.js is ignored by Git. Never commit real passwords.
module.exports = {
  url: 'wss://YOUR_EMQX_HOST:8084/mqtt',
  username: 'REPLACE_WITH_APP_USERNAME',
  password: 'REPLACE_WITH_APP_PASSWORD',
  defaultDeviceId: 'xiaozhi-001',
  topicRoot: 'anhu/v1/devices',
  keepAlive: 60,
  localPairing: true
};
