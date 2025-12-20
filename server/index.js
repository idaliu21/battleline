const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');
const battleline = require('./battleline');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// 提供静态文件服务（前端页面）
app.use(express.static(path.join(__dirname, '../client')));

// Ping 端点：用于保持服务器活跃（防止因无 HTTP 流量而休眠）
app.get('/ping', (req, res) => {
  res.json({ status: 'ok', timestamp: Date.now() });
});

// 房间管理系统
const rooms = new Map(); // roomId -> Room对象
const users = new Map(); // socketId -> User对象
const MIN_EMPTY_ROOMS = 5; // 最少空房间数量
const SYSTEM_HOST_ID = 'SYSTEM'; // 系统创建的空房间的hostId
const DISCONNECT_GRACE_MS = 30_000;

// 房间类
class Room {
  constructor(id, hostId, name = '', password = '', system = false) {
    this.id = id;
    this.hostId = hostId; // (legacy) 房主的socketId（仅用于兼容旧逻辑）
    this.hostToken = null; // 房主 token（用于断线重连）
    this.name = name;
    this.password = password;
    this.system = system; // 是否为系统生成的“保底空房间”
    this.players = new Set(); // 在线 socketId 集合（用于广播/统计在线）
    this.seatTokens = [null, null]; // seat 0/1 的 token（占座，即使离线也保留一段时间）
    this.seatSockets = [null, null]; // seat 0/1 当前在线 socketId（可为 null）
    this.disconnectTimers = new Map(); // token -> timeoutId
    this.game = null; // Battle Line 牌局状态（MVP）
    this.createdAt = Date.now();
  }

  isFull() {
    return this.getPlayerCount() >= 2;
  }

  isEmpty() {
    return this.getPlayerCount() === 0;
  }

  getPlayerCount() {
    return this.seatTokens.filter(Boolean).length;
  }

  isHostToken(token) {
    return !!token && this.hostToken === token;
  }

  transferHostToken(newHostToken) {
    this.hostToken = newHostToken || null;
  }

  toPublicInfo() {
    return {
      id: this.id,
      name: this.name,
      playerCount: this.getPlayerCount(),
      maxPlayers: 2,
      isFull: this.isFull(),
      hasPassword: this.password !== ''
    };
  }
}

function generateToken() {
  // Node >= 14.17 has randomUUID; fallback just in case
  return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
}

// 生成唯一房间ID
function generateRoomId() {
  return Math.random().toString(36).substring(2, 9).toUpperCase();
}

// 获取房间列表（公开信息）
function getRoomsList() {
  return Array.from(rooms.values()).map(room => room.toPublicInfo());
}

// 统计空房间数量
function getEmptyRoomsCount() {
  let count = 0;
  for (const room of rooms.values()) {
    if (room.isEmpty()) {
      count++;
    }
  }
  return count;
}

// 确保至少有MIN_EMPTY_ROOMS个空房间
function ensureMinEmptyRooms() {
  const emptyCount = getEmptyRoomsCount();
  const needed = MIN_EMPTY_ROOMS - emptyCount;
  
  if (needed > 0) {
    console.log(`需要创建 ${needed} 个空房间（当前空房间数: ${emptyCount}）`);
    for (let i = 0; i < needed; i++) {
      let roomId = generateRoomId();
      // 确保房间ID唯一
      while (rooms.has(roomId)) {
        roomId = generateRoomId();
      }
      const room = new Room(roomId, SYSTEM_HOST_ID, '', '', true);
      rooms.set(roomId, room);
      console.log(`创建系统空房间: ${roomId}`);
    }
    // 只有在有已连接的客户端时才广播更新房间列表
    if (io.engine.clientsCount > 0) {
      io.emit('rooms-list', getRoomsList());
    }
  }
}

// Socket.io 连接处理
io.on('connection', (socket) => {
  console.log('新用户连接:', socket.id);
  
  users.set(socket.id, {
    socketId: socket.id,
    roomId: null,
    isHost: false,
    token: null,
    seat: null
  });

  // 确保有足够的空房间
  ensureMinEmptyRooms();
  
  // 发送房间列表
  const roomsList = getRoomsList();
  console.log(`向用户 ${socket.id} 发送房间列表，共 ${roomsList.length} 个房间`);
  socket.emit('rooms-list', roomsList);

  // 主动拉取房间列表（客户端可能会错过连接瞬间的 rooms-list）
  socket.on('get-rooms-list', () => {
    ensureMinEmptyRooms();
    const list = getRoomsList();
    console.log(`收到 get-rooms-list 请求：向用户 ${socket.id} 返回 ${list.length} 个房间`);
    socket.emit('rooms-list', list);
  });

  // 加入房间（支持 token 断线重连）
  socket.on('join-room', (data) => {
    const { roomId, password, token: clientToken } = data || {};
    const user = users.get(socket.id);

    if (!user) {
      socket.emit('join-room-error', { message: '用户信息不存在' });
      return;
    }
    if (!roomId) {
      socket.emit('join-room-error', { message: 'roomId 不能为空' });
      return;
    }

    // 如果用户已经在房间中，先显式离开
    if (user.roomId) {
      leaveRoom(socket.id, { explicit: true, disconnected: false });
    }

    let room = rooms.get(roomId);
    if (!room) {
      room = new Room(roomId, socket.id);
      rooms.set(roomId, room);
      console.log(`创建新房间: ${roomId}, 创建者: ${socket.id}`);
    } else {
      const isReconnectAttempt = typeof clientToken === 'string' && !!clientToken && room.seatTokens.includes(clientToken);
      // 只有“非 token 重连”才校验密码；重连不应被密码卡住
      if (!isReconnectAttempt && room.password && room.password !== (password || '')) {
        socket.emit('join-room-error', { message: '密码错误' });
        return;
      }
    }

    // 分配 seat：优先 token 重连，其次占空位
    let seat = -1;
    let token = typeof clientToken === 'string' ? clientToken : '';

    if (token && room.seatTokens.includes(token)) {
      seat = room.seatTokens.indexOf(token);
    } else {
      seat = room.seatTokens.findIndex(t => !t);
      if (seat === -1) {
        socket.emit('join-room-error', { message: '房间已满' });
        return;
      }
      token = generateToken();
      room.seatTokens[seat] = token;
    }

    // 取消该 token 的断线清理
    const oldTimer = room.disconnectTimers.get(token);
    if (oldTimer) {
      clearTimeout(oldTimer);
      room.disconnectTimers.delete(token);
    }

    room.seatSockets[seat] = socket.id;
    room.players.add(socket.id);

    // 第一个占座的人为房主
    if (!room.hostToken) {
      room.transferHostToken(token);
    }

    user.roomId = roomId;
    user.token = token;
    user.seat = seat;
    user.isHost = room.isHostToken(token);

    socket.join(roomId);

    const isNewHost = user.isHost && !room.name;
    const hostSeat = room.seatTokens.indexOf(room.hostToken);

    socket.emit('join-room-success', {
      roomId,
      token,
      seat,
      isHost: user.isHost,
      isNewHost,
      roomInfo: {
        id: room.id,
        name: room.name,
        hasPassword: room.password !== '',
        playerCount: room.getPlayerCount(),
        hostSeat
      }
    });

    socket.to(roomId).emit('player-joined', {
      playerCount: room.getPlayerCount(),
      seat
    });

    // 2 人齐了自动开局（MVP）
    if (!room.game && room.getPlayerCount() === 2) {
      room.game = battleline.createNewGame();
      room.game.log.push({ t: Date.now(), msg: `牌局开始：玩家A vs 玩家B，先手：${room.game.turn === 0 ? 'A' : 'B'}` });
    }

    // 推送牌局状态（如已开局）
    if (room.game) {
      socket.emit('game:state', {
        seat,
        ...battleline.getGameViewForSeat(room.game, seat)
      });
      // 同步给对手（如果对手在线且这是开局瞬间）
      const oppSeat = seat === 0 ? 1 : 0;
      const oppSocket = room.seatSockets[oppSeat];
      if (oppSocket) {
        io.to(oppSocket).emit('game:state', {
          seat: oppSeat,
          ...battleline.getGameViewForSeat(room.game, oppSeat)
        });
      }
    }

    io.emit('rooms-list', getRoomsList());
    ensureMinEmptyRooms();

    console.log(`用户 ${socket.id} 加入房间 ${roomId}, seat=${seat}, isHost=${user.isHost}`);
  });

  // 拉取牌局状态
  socket.on('game:getState', () => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) return;
    const room = rooms.get(user.roomId);
    if (!room || !room.game) return;
    socket.emit('game:state', {
      seat: user.seat,
      ...battleline.getGameViewForSeat(room.game, user.seat)
    });
  });

  // 出牌
  socket.on('game:playCard', (data) => {
    const { cardId, flagIndex } = data || {};
    const user = users.get(socket.id);
    if (!user || !user.roomId) {
      socket.emit('game:error', { message: '未加入房间' });
      return;
    }
    const room = rooms.get(user.roomId);
    if (!room || !room.game) {
      socket.emit('game:error', { message: '牌局未开始' });
      return;
    }
    if (!room.seatSockets[0] || !room.seatSockets[1]) {
      socket.emit('game:error', { message: '等待双方都在线后再开始' });
      return;
    }

    const result = battleline.playCard(room.game, user.seat, cardId, Number(flagIndex));
    if (!result.ok) {
      socket.emit('game:error', { message: result.error });
      return;
    }

    const placed = result.placedCard;
    room.game.log.push({
      t: Date.now(),
      msg: `玩家${user.seat === 0 ? 'A' : 'B'} 在旗帜 ${Number(flagIndex) + 1} 放置了 ${battleline.cardToText(placed)}`
    });
    if (room.game.over) {
      room.game.log.push({ t: Date.now(), msg: `游戏结束：胜者 玩家${room.game.winner === 0 ? 'A' : 'B'}` });
    }

    for (const s of [0, 1]) {
      const sid = room.seatSockets[s];
      if (sid) {
        io.to(sid).emit('game:state', {
          seat: s,
          ...battleline.getGameViewForSeat(room.game, s)
        });
      }
    }
  });

  // 确认出牌（切换回合）
  socket.on('game:confirmPlay', () => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) {
      socket.emit('game:error', { message: '未加入房间' });
      return;
    }
    const room = rooms.get(user.roomId);
    if (!room || !room.game) {
      socket.emit('game:error', { message: '牌局未开始' });
      return;
    }

    const result = battleline.confirmPlay(room.game, user.seat);
    if (!result.ok) {
      socket.emit('game:error', { message: result.error });
      return;
    }

    room.game.log.push({
      t: Date.now(),
      msg: `玩家${user.seat === 0 ? 'A' : 'B'} 确认出牌，轮到玩家${room.game.turn === 0 ? 'A' : 'B'}`
    });

    for (const s of [0, 1]) {
      const sid = room.seatSockets[s];
      if (sid) {
        io.to(sid).emit('game:state', {
          seat: s,
          ...battleline.getGameViewForSeat(room.game, s)
        });
      }
    }
  });

  // 提前夺旗
  socket.on('game:claimFlag', (data) => {
    const { flagIndex } = data || {};
    const user = users.get(socket.id);
    if (!user || !user.roomId) {
      socket.emit('game:error', { message: '未加入房间' });
      return;
    }
    const room = rooms.get(user.roomId);
    if (!room || !room.game) {
      socket.emit('game:error', { message: '牌局未开始' });
      return;
    }
    if (user.seat !== room.game.turn) {
      socket.emit('game:error', { message: '只能在你的回合夺旗' });
      return;
    }

    const result = battleline.claimFlagEarly(room.game, user.seat, Number(flagIndex));
    if (!result.ok) {
      socket.emit('game:claimFlag-result', { 
        flagIndex: Number(flagIndex),
        success: false, 
        message: result.error || result.reason || '无法夺旗' 
      });
      return;
    }

    if (result.claimed) {
      room.game.log.push({
        t: Date.now(),
        msg: `玩家${user.seat === 0 ? 'A' : 'B'} 提前夺取了旗帜 ${Number(flagIndex) + 1}`
      });
      if (room.game.over) {
        room.game.log.push({ t: Date.now(), msg: `游戏结束：胜者 玩家${room.game.winner === 0 ? 'A' : 'B'}` });
      }
      
      for (const s of [0, 1]) {
        const sid = room.seatSockets[s];
        if (sid) {
          io.to(sid).emit('game:state', {
            seat: s,
            ...battleline.getGameViewForSeat(room.game, s)
          });
        }
      }
      
      socket.emit('game:claimFlag-result', { 
        flagIndex: Number(flagIndex),
        success: true, 
        message: '夺旗成功！' 
      });
    } else {
      socket.emit('game:claimFlag-result', { 
        flagIndex: Number(flagIndex),
        success: false, 
        message: result.reason || '无法夺旗' 
      });
    }
  });

  // 设置房间信息（房主）
  socket.on('set-room-info', (data) => {
    const { roomId, name, password } = data;
    const user = users.get(socket.id);
    const room = rooms.get(roomId);

    if (!room || !user || user.roomId !== roomId) {
      socket.emit('set-room-info-error', { message: '房间不存在或您不在该房间' });
      return;
    }

    if (!room.isHostToken(user.token)) {
      socket.emit('set-room-info-error', { message: '只有房主可以设置房间信息' });
      return;
    }

    room.name = name || '';
    room.password = password || '';

    // 通知房间内所有玩家
    io.to(roomId).emit('room-info-updated', {
      name: room.name,
      hasPassword: room.password !== ''
    });

    // 广播更新房间列表
    io.emit('rooms-list', getRoomsList());

    socket.emit('set-room-info-success', {
      name: room.name,
      hasPassword: room.password !== ''
    });

    console.log(`房间 ${roomId} 信息已更新: 名称=${name}, 有密码=${!!password}`);
  });

  // 离开房间
  socket.on('leave-room', () => {
    leaveRoom(socket.id, { explicit: true, disconnected: false });
  });

  // 获取当前房间信息
  socket.on('get-room-info', () => {
    const user = users.get(socket.id);
    if (!user || !user.roomId) {
      socket.emit('room-info', null);
      return;
    }

    const room = rooms.get(user.roomId);
    if (!room) {
      socket.emit('room-info', null);
      return;
    }

    socket.emit('room-info', {
      id: room.id,
      name: room.name,
      hasPassword: room.password !== '',
      playerCount: room.getPlayerCount(),
      isHost: room.isHostToken(user.token),
      hostSeat: room.seatTokens.indexOf(room.hostToken)
    });
  });

  // 断开连接
  socket.on('disconnect', () => {
    console.log('用户断开连接:', socket.id);
    leaveRoom(socket.id, { explicit: false, disconnected: true });
    users.delete(socket.id);
  });
});

// 离开房间的通用函数（支持断线宽限）
function leaveRoom(socketId, opts = { explicit: true, disconnected: false }) {
  const user = users.get(socketId);
  if (!user || !user.roomId) {
    return;
  }

  const room = rooms.get(user.roomId);
  if (!room) {
    return;
  }

  const seat = typeof user.seat === 'number' ? user.seat : -1;
  const token = user.token;

  // 断线：仅下线，不立刻清占座（给重连用）
  if (opts.disconnected && !opts.explicit) {
    if (seat >= 0 && room.seatSockets[seat] === socketId) room.seatSockets[seat] = null;
    room.players.delete(socketId);

    if (token) {
      const existing = room.disconnectTimers.get(token);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        const s = room.seatTokens.indexOf(token);
        if (s !== -1 && !room.seatSockets[s]) {
          console.log(`断线超时，清理占座 token=${token} room=${room.id} seat=${s}`);
          // 直接清占座并走显式离开流程（不依赖真实 socketId）
          room.seatTokens[s] = null;
          // 如果房主离开，转移房主
          if (room.isHostToken(token)) {
            const otherToken = room.seatTokens.find(Boolean) || null;
            room.transferHostToken(otherToken);
            io.to(room.id).emit('host-changed', { newHostSeat: otherToken ? room.seatTokens.indexOf(otherToken) : -1 });
          }
          if (room.isEmpty()) {
            if (room.system) {
              room.transferHostToken(null);
              room.name = '';
              room.password = '';
              room.game = null;
              room.createdAt = Date.now();
              console.log(`系统房间 ${room.id} 已重置为空房间`);
            } else {
              rooms.delete(room.id);
              console.log(`房间 ${room.id} 已删除（空房间）`);
            }
          }
          io.to(room.id).emit('player-left', { playerCount: room.getPlayerCount(), seat: s });
          io.emit('rooms-list', getRoomsList());
          ensureMinEmptyRooms();
        }
        room.disconnectTimers.delete(token);
      }, DISCONNECT_GRACE_MS);
      room.disconnectTimers.set(token, timer);
    }

    io.to(room.id).emit('player-left', { playerCount: room.getPlayerCount(), seat });
    io.emit('rooms-list', getRoomsList());
    return;
  }

  // 显式离开：清占座
  if (seat >= 0 && token && room.seatTokens[seat] === token) {
    room.seatTokens[seat] = null;
    if (room.seatSockets[seat] === socketId) room.seatSockets[seat] = null;
  }
  room.players.delete(socketId);

  // 房主转移
  if (room.isHostToken(token)) {
    const otherToken = room.seatTokens.find(Boolean) || null;
    room.transferHostToken(otherToken);
    io.to(room.id).emit('host-changed', { newHostSeat: otherToken ? room.seatTokens.indexOf(otherToken) : -1 });
    const newHostSeat = otherToken ? room.seatTokens.indexOf(otherToken) : -1;
    const newHostSocket = newHostSeat >= 0 ? room.seatSockets[newHostSeat] : null;
    if (newHostSocket) io.to(newHostSocket).emit('become-host', { message: '您已成为房主' });

    if (!otherToken && room.system) {
      room.name = '';
      room.password = '';
    }
  }

  // 房间没人：系统重置；普通删除
  if (room.isEmpty()) {
    if (room.system) {
      room.transferHostToken(null);
      room.name = '';
      room.password = '';
      room.game = null;
      room.createdAt = Date.now();
      console.log(`系统房间 ${room.id} 已重置为空房间`);
    } else {
      rooms.delete(room.id);
      console.log(`房间 ${room.id} 已删除（空房间）`);
    }
  }

  io.to(room.id).emit('player-left', { playerCount: room.getPlayerCount(), seat });

  user.roomId = null;
  user.isHost = false;
  user.token = null;
  user.seat = null;

  io.emit('rooms-list', getRoomsList());
  ensureMinEmptyRooms();
}

// 定时清理空房间（可选，防止内存泄漏）
// 注意：系统房间不会被清理，只清理用户创建的空房间
setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of rooms.entries()) {
    // 只清理用户创建的空房间，不清理系统房间
    if (room.isEmpty() && room.hostId !== SYSTEM_HOST_ID && now - room.createdAt > 3600000) {
      rooms.delete(roomId);
      console.log(`清理用户创建的空房间: ${roomId}`);
    }
  }
  // 确保最少空房间数
  ensureMinEmptyRooms();
}, 60000); // 每分钟检查一次

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`服务器运行在 http://localhost:${PORT}`);
  console.log(`大厅页面: http://localhost:${PORT}/lobby.html`);
  // 服务器启动时创建初始空房间
  ensureMinEmptyRooms();
  console.log(`已创建 ${MIN_EMPTY_ROOMS} 个初始空房间`);
});
