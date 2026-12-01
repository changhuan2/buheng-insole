# 步衡 · 双鞋蓝牙用户网页

适用于安卓 Chrome 的静态网页：左右鞋独立 BLE 连接、压力读数、测试提醒、反馈和本机历史。无需网站用户账号。设备需运行配套 BLE 程序，当前没有已验证的自动摔倒识别。

## GitHub Pages 发布

1. 创建公开仓库（例如 buheng-insole），把本文件夹内的文件上传到仓库根目录。index.html 应直接位于根目录。
2. Settings → Pages → Source: Deploy from a branch → Branch: main，Folder: /(root) → Save。
3. 等待发布完成，使用 Pages 页面实际显示的 Visit site 地址；不要把仓库地址当作网页地址。
4. 确认地址为 HTTPS。手机使用安卓 Chrome 打开，用户访问网页不需要 GitHub/ChatGPT 账号；蓝牙选择仍需用户主动点击并授权。

## 数据与迁移

联系人和历史只保存在当前浏览器、当前网站地址的 localStorage。换到新域名后旧域名记录不会自动搬过来；需要保留的旧记录请先在旧网站导出。
网页没有云端求救或自动联系家属功能，锁屏和后台不保证继续接收。首次加载需要网络，无 service worker 离线缓存。
所有脚本和图片均在本目录，无 ChatGPT 登录代码或外部 CDN 依赖。BLE UUID 保持不变，迁移无需重刷 ESP32。

电脑调试可使用 Python 静态服务器。手机真实 BLE 测试须通过 HTTPS 顶层页面；手机访问普通电脑局域网 HTTP 地址或双击本地 HTML 不能替代 HTTPS 部署。

## 文件

index.html 页面；style.css 样式；config.js BLE 参数；core.js 协议与事件；pair.js 双鞋状态；ble.js 蓝牙连接；app.js 操作流程；manifest.webmanifest 和 icon.svg 桌面入口资源。

GitHub Pages 和用户所在地网络之间的可达性需要手机实测；公开访问并不代表所有网络都必然可达。
