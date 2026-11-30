# TVBox 2（自建版）备份仓库

自用 Electron 影视聚合客户端的源码与恢复备份。仅作异地备份，不对外分发。

## 内容

- `src/main.js` 主进程（采集站请求、分类聚合、演员索引、配置读写）
- `src/preload.js` IPC 暴露
- `src/renderer/` 界面 index.html / app.js / style.css / vendor/hls.min.js
- `package.json` `package-lock.json` 依赖（electron 33.4.11、hls.js）
- `data/config.json` 站点与界面配置（含当前 9 个采集站地址）
- `tvbox2-backup-YYYYMMDD.zip` 可直接解压使用的完整源码包

## 恢复（新机器）

1. 装 Node 18+，解压 zip 到任意目录
2. `npm install`
3. `npx electron .` 直接运行
4. 或做便携版：取 electron 33.4.11 便携包，把 resources\app 换成本项目，双击 exe

数据目录为 exe 同级 `data\`，把 `config.json` 放进去即自动读取。
演员索引 `data\actor-index.json` 约 9MB，未纳入仓库，首次启动后到「设置 → 演员索引」点「从头重建」即可再生。

## 说明

采集站接口来自第三方公开 API，本项目仅本地聚合展示。仓库保持 private，请勿公开。
