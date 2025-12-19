# Battle Line 线上对战桌游

这是一个基于 Node.js 和 Socket.io 实现的线上对战桌游 Battle Line 的房间管理系统。

## 项目结构

```
test1216/
├── server/
│   └── index.js          # 后端服务器代码（房间管理系统）
├── client/
│   ├── lobby.html        # 游戏大厅（房间列表）
│   ├── game-room.html    # 游戏房间界面
│   ├── user-a.html       # （旧文件，可删除）
│   └── user-b.html       # （旧文件，可删除）
├── package.json          # 项目依赖配置
└── README.md            # 项目说明文档
```

## 功能说明

### 游戏大厅
- 显示所有可用房间列表
- 每个房间显示：名称、ID、人数、是否有密码
- 点击房间卡片加入房间
- 如果房间有密码，会弹出密码输入框

### 游戏房间
- 显示房间信息和自己的身份（房主/玩家）
- 显示当前房间人数（最多2人）
- **房主功能**：
  - 首次进入空房间时，弹出设置窗口设置房间名称和密码
  - 在游戏界面中可以随时修改房间名称和密码
- **房间管理**：
  - 房主退出后，如果房间为空则自动删除
  - 如果房间还有其他人，另一人自动成为房主
- 可以随时离开房间返回大厅

## 安装步骤

1. 安装依赖：
```bash
npm install
```

## 运行项目

1. 启动服务器：
```bash
npm start
```

或者使用开发模式（自动重启）：
```bash
npm run dev
```

2. 在浏览器中打开：
   - 大厅页面: http://localhost:3000/lobby.html

## 使用流程

1. 打开大厅页面，查看所有房间
2. 点击任意房间卡片加入房间（如果房间已满则无法加入）
3. 如果房间有密码，输入密码后加入
4. 进入游戏房间后：
   - 如果是第一个进入的，会成为房主，需要设置房间名称和密码
   - 可以看到自己的身份（房主/玩家）和房间人数
   - 房主可以随时修改房间信息
5. 点击"离开房间"返回大厅

## 技术栈

- **后端**: Node.js + Express + Socket.io
- **前端**: HTML + CSS + JavaScript + Socket.io Client

## 房间系统说明

### 房间状态
- **空房间**: 0人，可以被加入
- **等待中**: 1人，等待另一个玩家
- **已满**: 2人，无法再加入

### 房间属性
- **房间ID**: 自动生成的唯一标识符
- **房间名称**: 房主可以设置
- **房间密码**: 可选，房主可以设置
- **房主**: 第一个进入房间的玩家

### Socket.io 事件

#### 客户端 → 服务器
- `join-room`: 加入房间 `{ roomId, password }`
- `leave-room`: 离开房间
- `set-room-info`: 设置房间信息（房主） `{ roomId, name, password }`
- `get-room-info`: 获取当前房间信息

#### 服务器 → 客户端
- `rooms-list`: 房间列表更新 `Array<Room>`
- `join-room-success`: 加入房间成功 `{ roomId, isHost, isNewHost, roomInfo }`
- `join-room-error`: 加入房间失败 `{ message }`
- `room-info`: 房间信息 `{ id, name, hasPassword, playerCount, isHost }`
- `room-info-updated`: 房间信息已更新 `{ name, hasPassword }`
- `player-joined`: 玩家加入 `{ playerCount, playerId }`
- `player-left`: 玩家离开 `{ playerCount, playerId }`
- `become-host`: 成为房主 `{ message }`
- `host-changed`: 房主变更 `{ newHostId }`
- `set-room-info-success`: 设置房间信息成功 `{ name, hasPassword }`
- `set-room-info-error`: 设置房间信息失败 `{ message }`

## 开发计划

当前实现的功能：
- ✅ 房间管理系统
- ✅ 大厅页面和房间列表
- ✅ 加入/离开房间
- ✅ 房主设置房间信息
- ✅ 房主退出后自动转移或清理房间

待实现的功能：
- ⏳ 游戏逻辑（Battle Line 具体玩法）
- ⏳ 游戏界面和交互
- ⏳ 玩家准备状态
- ⏳ 游戏状态同步

## 注意事项

- 房间最大人数限制为2人
- 空房间会在1小时后自动清理（防止内存泄漏）
- 如果房间有密码，必须输入正确密码才能加入
- 房主退出后，如果房间还有玩家，另一玩家自动成为房主
