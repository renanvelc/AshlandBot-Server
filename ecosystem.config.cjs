module.exports = {
  apps: [
    {
      name: "AshlandBot",
      script: "./dist/index.js",
      cwd: __dirname,
      interpreter: "node",
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "500M",
      restart_delay: 5000,
      env: {
        NODE_ENV: "production",
        APP_ENV: "production",
        SQLITE_DB_PATH: "./data/ashlandbot.sqlite"
      }
    }
  ]
};
