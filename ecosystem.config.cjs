module.exports = {
  apps: [{
    name: 'nexo',
    script: 'index.js',
    cwd: __dirname,
    instances: 1, // never run two copies on one WhatsApp session
    autorestart: true,
    restart_delay: 5000,
    max_restarts: 20,
    stop_exit_codes: [78, 79], // logged out / session replaced: needs a human
    max_memory_restart: '500M',
    kill_timeout: 12000,
    time: true,
    env: { NODE_ENV: 'production' },
  }],
};
