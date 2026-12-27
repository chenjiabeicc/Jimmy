# 后室 · 368寝室

[在线试玩](https://backrooms-404-jimmy.onrender.com/) · 手机横屏与电脑互通

一个可以独立运行的四人合作恐怖逃生网页。手机与电脑可以混合联机，游戏不需要 ChatGPT 账号、模型 API 或任何 AI 服务。

这份项目包含完整前端、联机服务器和数据库实现。前端使用 React、Three.js 和 Vite；服务器使用原生 Node.js HTTP 与 SQLite。探索场景和环境音效由代码生成，菜单使用随项目提供的原创场景图片。构建后的游戏资源都由同一个服务器提供。

## 四个人怎么玩

一人打开网页、填写呼号并建立小队，把邀请链接或六位房间码发给其他三人。其他人加入并准备后，房主开始。也支持一人先练习。

七分钟内启动三台发电机，再找到出口撤离。冲刺会消耗体力并引来怪物；队友倒地后，靠近并互动可以救援。每局重新生成地图。

- 手机：建议横屏；左侧摇杆移动，右侧滑动观察，右下角分别是冲刺与互动按钮。支持上下观察，可用右上角按钮尝试全屏；浏览器不支持时可以直接继续玩。
- 电脑：WASD 移动，鼠标拖动或方向键转向，Shift 冲刺，E 互动；双击画面可锁定鼠标。
- 房间内置实时语音。点击「开启语音」可收听；点击麦克风并允许浏览器权限后，可以与同房室友实时讲话。大厅、探索与结算共用同一个频道。手机切到后台会自动关麦，回来后手动重新开启。
- 建议使用耳机，避免同寝室多台设备的扬声器互相回授。关闭麦克风会释放录音设备；收听按钮可以独立静音队友。
- 菜单打开时联机探索仍然继续，角色不会获得暂停保护。

跨网络联机需要把服务器部署到大家都能访问的公网地址。`localhost` 只代表当前设备，不能把本机的 `localhost` 链接发给异地朋友。

## 房间通讯

语音通过当前游戏服务器转发，只有持有有效房间身份的玩家能进入对应频道；不同房间相互隔离。客户端采用 HTTPS/WSS，与室友不在同一网络也可使用。无需额外的语音账号、TURN 服务器或付费服务。

界面只保留语音开关与队友讲话状态，不显示文字聊天面板。麦克风默认关闭，只有点击开启后才请求权限。声音以 16 kHz 单声道 PCM 分包实时转发，服务器不保存录音。离开房间即断开通讯。公网麦克风需要 HTTPS；本机 localhost 可用于开发。

当前服务器按单实例运行。若以后扩容多个实例，需要共享房间存储和通讯转发，不能只提高实例数量。

## 本地独立运行

安装 Node.js 22.13.0 或更高版本及 npm；推荐使用 Node.js 24。进入本项目目录后执行：

```sh
npm ci
npm run build
npm start
```

打开 [本机游戏入口](http://localhost:3000)。服务器默认监听 `0.0.0.0:3000`，因此同一局域网的其他设备也可以访问这台电脑的局域网 IP 加端口 3000；主机需保持运行，并允许该端口的入站连接。

构建生成 `dist/client/` 与 `dist/server.mjs`。服务器同时托管网页、`/api/game` 与 `/api/comms` WebSocket 通讯，因此无需另外启动前端服务，也不需要外部数据库账号。不要只上传 `dist/client` 到纯静态托管平台，那样四人联机接口不会运行。

默认房间数据库是 `data/rooms.sqlite`。保留 `data/` 可以在普通主机上重启后恢复尚未过期的房间；房间本身六小时后过期。不要把 `data/`、数据库副本或环境配置文件上传到公开代码仓库。

可配置的环境变量：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 监听端口；云平台设置的值会被直接使用 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | SQLite 数据存放目录 |
| `STATIC_DIR` | 构建目录下的 `client` | 通常无需修改 |
| `PUBLIC_ORIGIN` | 未设置 | 可选，限制为指定网页来源，例如 `https://game.example.com` |

使用反向代理时，应保留请求的 `Host`。如配置 `PUBLIC_ORIGIN`，必须与玩家实际访问的协议、域名及端口一致，否则浏览器的游戏操作会被拒绝。

## 免费部署到 Render

项目已附 `render.yaml`，指定一个 **Free Node Web Service**，不创建付费磁盘或额外数据库。配置文件本身不代表网站已经部署。

1. 把本目录中的项目文件放在一个 Git 仓库根目录，保留 `package-lock.json` 和 `render.yaml`，排除 `node_modules/`、`dist/`、`data/`。
2. 登录 Render，创建 Blueprint，连接该仓库并选择 `render.yaml`。
3. 检查配置中的服务计划为 **Free**，再开始部署。构建命令是 `npm ci --include=dev && npm run typecheck && npm run build`，启动命令是 `npm start`，健康检查路径是 `/healthz`。
4. 等待平台显示部署成功，再打开它实际提供的 `onrender.com` 地址，并测试创建房间。
5. 以后更新代码后，在 Render 中手动触发部署。配置关闭了自动部署，避免每次提交都打断正在进行的游戏。

这些字段遵循 [Render Blueprint 配置文档](https://render.com/docs/blueprint-spec)。配置选择 Node.js `24` LTS 主版本，由 Render 解析该主版本下可用的版本，与 Docker 的主版本保持一致；版本设置方式见 [Render Node.js 文档](https://render.com/docs/node-version)。

免费方案有两点会直接影响玩游戏：没有入站流量约十五分钟后会休眠，再次访问通常需要约一分钟唤醒；服务休眠、重启或重新部署时，本地 SQLite 文件会丢失，原房间不能恢复，大家需要重新建房。免费服务没有持久磁盘，适合随时开新局的试玩；平台免费额度仍以账号页面为准。[Render 免费服务说明](https://render.com/docs/free)

## Docker 运行

已经安装 Docker 与 Docker Compose 时，可在本目录执行：

```sh
docker compose up --build -d
```

然后打开 `http://localhost:3000`。现有 `compose.yaml` 把 `game-data` 命名卷挂载到容器内 `/app/data`，普通容器重建后房间数据仍在该卷中。`docker compose down` 停止服务；不要使用 `docker compose down -v`，除非你确定要一并删除房间数据。

现有 Dockerfile 采用 Node.js 24，构建时执行类型检查和生产构建，运行时使用非 root 用户，只带入构建产物。部署到公网主机时，把域名通过 HTTPS 反向代理指向 3000 端口即可；玩家不需要安装 Docker。

## 开发和验证

先构建并启动 Node 服务器，再在第二个终端运行 `npm run dev`，可以获得 Vite 热更新。开发网页默认在 `http://127.0.0.1:5174`，其 `/api` 请求转发到本机 3000 端口。

```sh
npm run typecheck
npm test
npm run build
npm run test:server
npm run test:comms
npm run test:voice
```

`test-server.mjs` 在临时 3101 端口启动独立测试进程，验证四玩家联机、重启恢复、静态文件访问与请求校验，然后清理测试数据。已有服务器运行时，可额外执行 `npm run test:api`；其默认地址为 `http://127.0.0.1:3000`，可用 `TEST_BASE_URL` 指向其他测试部署。

语音使用浏览器 AudioWorklet 处理，服务端使用 WebSocket 中转；实现参考 [MDN AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) 与 [Render WebSocket 文档](https://render.com/docs/websocket)。
