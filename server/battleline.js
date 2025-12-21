const crypto = require('crypto');

// Battle Line (MVP): 仅部队牌，无战术牌；夺旗判定：双方该旗帜都满 3 张才判定

const COLORS = [
  { key: 'R', name: '红', css: 'red' },
  { key: 'B', name: '蓝', css: 'blue' },
  { key: 'G', name: '绿', css: 'green' },
  { key: 'Y', name: '黄', css: 'yellow' },
  { key: 'P', name: '紫', css: 'purple' },
  { key: 'O', name: '橙', css: 'orange' }
];

function createTroopDeck() {
  const deck = [];
  for (const c of COLORS) {
    for (let v = 1; v <= 10; v++) {
      deck.push({
        id: crypto.randomUUID(),
        type: 'troop',
        color: c.key,
        value: v
      });
    }
  }
  return deck;
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function colorMeta(colorKey) {
  return COLORS.find(c => c.key === colorKey) || { key: colorKey, name: colorKey, css: 'gray' };
}

function isConsecutive(valuesSortedAsc) {
  return valuesSortedAsc.length === 3 &&
    valuesSortedAsc[0] + 1 === valuesSortedAsc[1] &&
    valuesSortedAsc[1] + 1 === valuesSortedAsc[2];
}

// 返回 { rank, name, sum, high, tiebreak }
// rank 越大越强
function evaluateFormation(cards) {
  if (!cards || cards.length !== 3) {
    return { rank: 0, name: '未满', sum: 0, high: 0, tiebreak: '' };
  }

  const values = cards.map(c => c.value).slice().sort((a, b) => a - b);
  const sum = values.reduce((a, b) => a + b, 0);
  const high = values[2];
  const colors = cards.map(c => c.color);
  const allSameColor = colors.every(c => c === colors[0]);
  const allSameValue = values[0] === values[1] && values[1] === values[2];
  const consecutive = isConsecutive(values);

  // 5: 楔形阵 (同色连续)
  if (allSameColor && consecutive) {
    return { rank: 5, name: '楔形阵', sum, high, tiebreak: `5-${sum}-${high}` };
  }
  // 4: 方阵 (同数字)
  if (allSameValue) {
    return { rank: 4, name: '方阵', sum, high, tiebreak: `4-${sum}-${high}` };
  }
  // 3: 营队 (同色)
  if (allSameColor) {
    return { rank: 3, name: '营队', sum, high, tiebreak: `3-${sum}-${high}` };
  }
  // 2: 散兵 (异色连续数字 / 连续即可)
  if (consecutive) {
    return { rank: 2, name: '散兵', sum, high, tiebreak: `2-${sum}-${high}` };
  }
  // 1: 乌合之众
  return { rank: 1, name: '乌合之众', sum, high, tiebreak: `1-${sum}-${high}` };
}

function compareFormations(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.sum !== b.sum) return a.sum - b.sum;
  if (a.high !== b.high) return a.high - b.high;
  return 0;
}

function createEmptyBoard() {
  return Array.from({ length: 9 }).map(() => ({
    cards: [[], []], // [seat0Cards, seat1Cards]
    claimedBy: null, // 0 | 1 | null
    lastPlayedBy: null // 0 | 1 | null
  }));
}

function createNewGame() {
  const deck = shuffleInPlace(createTroopDeck());
  const hands = [[], []];
  for (let i = 0; i < 7; i++) {
    hands[0].push(deck.pop());
    hands[1].push(deck.pop());
  }

  return {
    startedAt: Date.now(),
    over: false,
    winner: null,
    turn: Math.random() < 0.5 ? 0 : 1,
    pendingConfirm: false, // 是否等待当前玩家确认出牌
    deck,
    hands,
    board: createEmptyBoard(),
    log: []
  };
}

function checkWin(game) {
  const claimed = game.board.map(f => f.claimedBy);
  const count0 = claimed.filter(x => x === 0).length;
  const count1 = claimed.filter(x => x === 1).length;
  if (count0 >= 5) return 0;
  if (count1 >= 5) return 1;

  // 3 连旗
  for (let i = 0; i <= 6; i++) {
    const a = claimed[i];
    if (a !== null && a === claimed[i + 1] && a === claimed[i + 2]) return a;
  }
  return null;
}

function cardToText(card) {
  const c = colorMeta(card.color);
  return `${c.name}-${card.value}`;
}

function playCard(game, seat, cardId, flagIndex) {
  if (game.over) return { ok: false, error: '游戏已结束' };
  if (seat !== game.turn) return { ok: false, error: '还没轮到你' };
  if (game.pendingConfirm) return { ok: false, error: '请先确认上一张出牌' };
  if (flagIndex < 0 || flagIndex >= 9) return { ok: false, error: '旗帜编号错误' };

  const flag = game.board[flagIndex];
  if (flag.claimedBy !== null) return { ok: false, error: '该旗帜已被夺取' };
  if (flag.cards[seat].length >= 3) return { ok: false, error: '该旗帜己方已满 3 张' };

  const hand = game.hands[seat];
  const idx = hand.findIndex(c => c.id === cardId);
  if (idx === -1) return { ok: false, error: '手牌不存在' };

  const [card] = hand.splice(idx, 1);
  flag.cards[seat].push(card);
  flag.lastPlayedBy = seat;

  // 判定夺旗：双方都满 3 张
  if (flag.cards[0].length === 3 && flag.cards[1].length === 3 && flag.claimedBy === null) {
    const f0 = evaluateFormation(flag.cards[0]);
    const f1 = evaluateFormation(flag.cards[1]);
    const cmp = compareFormations(f0, f1);
    if (cmp > 0) flag.claimedBy = 0;
    else if (cmp < 0) flag.claimedBy = 1;
    else {
      // 平手：由最后出牌者获胜（MVP tie-break）
      flag.claimedBy = flag.lastPlayedBy;
    }
  }

  // 摸牌：从部队牌堆摸 1 张，尽量保持 7 张
  if (game.deck.length > 0) {
    const drawn = game.deck.pop();
    game.hands[seat].push(drawn);
    // 对手不应看到具体摸到哪张；由服务端视图裁剪
  }

  // 胜负判定
  const winner = checkWin(game);
  if (winner !== null) {
    game.over = true;
    game.winner = winner;
    game.pendingConfirm = false;
  } else {
    // 不立即换手，等待确认
    game.pendingConfirm = true;
  }

  return { ok: true, placedCard: card };
}

function confirmPlay(game, seat) {
  if (game.over) return { ok: false, error: '游戏已结束' };
  if (!game.pendingConfirm) return { ok: false, error: '当前无需确认' };
  if (seat !== game.turn) return { ok: false, error: '还没轮到你确认' };

  game.pendingConfirm = false;
  game.turn = seat === 0 ? 1 : 0;
  return { ok: true };
}

// 获取所有已公开的牌（仅包括所有旗帜上已出的牌，不包括任何手牌）
function getPublicCards(game) {
  const visible = new Set();
  const key = (c) => `${c.color}-${c.value}`;
  
  // 只统计所有旗帜上已出的牌（这是唯一公开的信息）
  for (const flag of game.board) {
    for (const cards of flag.cards) {
      for (const card of cards) {
        visible.add(key(card));
      }
    }
  }
  
  return visible;
}

// 检查对方是否已经无法获胜（提前夺旗判定）
function canClaimFlagEarly(game, seat, flagIndex) {
  const flag = game.board[flagIndex];
  if (flag.claimedBy !== null) return { ok: false, error: '该旗帜已被夺取' };
  if (flag.cards[seat].length !== 3) return { ok: false, error: '己方必须在该旗帜放满 3 张牌才能夺旗' };
  
  const oppSeat = seat === 0 ? 1 : 0;
  const myCards = flag.cards[seat];
  const oppCards = flag.cards[oppSeat];
  
  // 对方已满3张，应由自动判定处理，不应走提前夺旗
  if (oppCards.length === 3) {
    return { ok: false, error: '双方都满3张时自动判定，无需手动夺旗' };
  }
  
  // 评估己方阵型
  const myFormation = evaluateFormation(myCards);
  
  // 获取所有已公开的牌（仅旗帜上的牌，不包括任何手牌）
  const publicCards = getPublicCards(game);
  const allCards = createTroopDeck(); // 所有60张牌
  // 未公开的牌（可能在牌堆或任何玩家的手牌中）
  const possibleCards = allCards.filter(c => !publicCards.has(`${c.color}-${c.value}`));
  
  // 对方需要补齐的牌数
  const need = 3 - oppCards.length;
  if (need <= 0) return { ok: false, error: '对方已满3张，应自动判定' };
  
  // 如果未公开的牌数量不足，对方无法补齐，可以夺旗
  if (possibleCards.length < need) {
    return { ok: true, canClaim: true };
  }
  
  // 生成所有可能的补牌组合（从可能的牌中选need张）
  // 优化：如果需要生成的组合太多，使用更智能的检查方法
  function combinations(arr, k) {
    if (k === 0) return [[]];
    if (k > arr.length) return [];
    if (k === arr.length) return [arr];
    // 如果组合数太大（超过10000），返回空数组，改用其他方法检查
    const maxCombinations = 10000;
    const count = (n, k) => {
      if (k > n) return 0;
      if (k === 0 || k === n) return 1;
      let result = 1;
      for (let i = 0; i < k; i++) {
        result = result * (n - i) / (i + 1);
      }
      return result;
    };
    if (count(arr.length, k) > maxCombinations) {
      return null; // 返回null表示组合数太多，需要改用其他方法
    }
    const [first, ...rest] = arr;
    const withFirst = combinations(rest, k - 1).map(c => [first, ...c]);
    const withoutFirst = combinations(rest, k);
    return [...withFirst, ...withoutFirst];
  }
  
  const possibleCompletions = combinations(possibleCards, need);
  let bestOppFormation = null;
  
  if (possibleCompletions === null) {
    // 组合数太多，使用启发式方法：只检查可能形成最强阵型的组合
    // 如果己方是楔形阵，对手要赢也必须形成更强的楔形阵
    if (myFormation.rank === 5) {
      // 己方是楔形阵，对手要赢需要形成更强的楔形阵（更高点数或更大和）
      // 检查每种颜色是否还能组成更强的连续数字组合
      const colorGroups = {};
      for (const card of possibleCards) {
        if (!colorGroups[card.color]) colorGroups[card.color] = [];
        colorGroups[card.color].push(card.value);
      }
      
      for (const color in colorGroups) {
        const values = [...new Set(colorGroups[color])].sort((a, b) => a - b);
        // 检查是否能形成3张连续的组合，且比己方的更强
        for (let i = 0; i <= values.length - 3; i++) {
          const seq = [values[i], values[i+1], values[i+2]];
          if (seq[0] + 1 === seq[1] && seq[1] + 1 === seq[2]) {
            // 找到了一个可能的连续组合
            const testCards = seq.map(v => ({ color, value: v, type: 'troop', id: `temp-${color}-${v}` }));
            const formation = evaluateFormation(testCards);
            if (compareFormations(myFormation, formation) < 0) {
              bestOppFormation = formation;
              break;
            }
          }
        }
        if (bestOppFormation && compareFormations(myFormation, bestOppFormation) < 0) break;
      }
      
      // 如果没找到更强的楔形阵，检查其他可能的最强阵型（方阵）
      if (!bestOppFormation || compareFormations(myFormation, bestOppFormation) >= 0) {
        const valueGroups = {};
        for (const card of possibleCards) {
          if (!valueGroups[card.value]) valueGroups[card.value] = [];
          valueGroups[card.value].push(card);
        }
        for (const value in valueGroups) {
          if (valueGroups[value].length >= 3) {
            const testCards = valueGroups[value].slice(0, 3);
            const formation = evaluateFormation(testCards);
            if (!bestOppFormation || compareFormations(bestOppFormation, formation) < 0) {
              bestOppFormation = formation;
            }
          }
        }
      }
    } else {
      // 己方不是楔形阵，对手可能形成任何阵型
      // 简化处理：假设对手可能形成最强的阵型（楔形阵或方阵）
      // 实际应该检查所有可能，但为了性能，我们保守一点
      return { ok: true, canClaim: false, reason: '组合数过多，无法精确判定，建议等待对方出牌' };
    }
  } else {
    // 组合数可接受，完整检查所有可能
    for (const completion of possibleCompletions) {
      const completeCards = [...oppCards, ...completion];
      const formation = evaluateFormation(completeCards);
      
      if (!bestOppFormation || compareFormations(bestOppFormation, formation) < 0) {
        bestOppFormation = formation;
      }
    }
  }
  
  // 如果对方无法组成任何组合（牌不够），或最强阵型也无法获胜，则可以夺旗
  if (!bestOppFormation) {
    // 对方无法补齐，可以夺旗
    return { ok: true, canClaim: true };
  }
  
  // 比较：如果己方阵型 > 对方最强可能阵型，则可以夺旗
  const cmp = compareFormations(myFormation, bestOppFormation);
  if (cmp > 0) {
    return { ok: true, canClaim: true, myFormation, bestOppFormation };
  } else {
    return { ok: true, canClaim: false, reason: `对方仍有可能组成 ${bestOppFormation.name}，无法提前夺旗` };
  }
}

// 执行提前夺旗
function claimFlagEarly(game, seat, flagIndex) {
  const result = canClaimFlagEarly(game, seat, flagIndex);
  if (!result.ok) return result;
  if (!result.canClaim) return result;
  
  const flag = game.board[flagIndex];
  flag.claimedBy = seat;
  
  // 胜负判定
  const winner = checkWin(game);
  if (winner !== null) {
    game.over = true;
    game.winner = winner;
    game.pendingConfirm = false;
  }
  
  return { ok: true, claimed: true };
}

function getGameViewForSeat(game, seat) {
  const you = seat;
  const opp = seat === 0 ? 1 : 0;
  return {
    over: game.over,
    winner: game.winner,
    turn: game.turn,
    pendingConfirm: game.pendingConfirm,
    deckCount: game.deck.length,
    hand: game.hands[you].map(c => ({ id: c.id, type: c.type, color: c.color, value: c.value })),
    opponentHandCount: game.hands[opp].length,
    board: game.board.map(f => ({
      cards: [
        f.cards[0].map(c => ({ id: c.id, type: c.type, color: c.color, value: c.value })),
        f.cards[1].map(c => ({ id: c.id, type: c.type, color: c.color, value: c.value }))
      ],
      claimedBy: f.claimedBy,
      lastPlayedBy: f.lastPlayedBy
    })),
    log: game.log.slice(-200) // 防止无限增长
  };
}

module.exports = {
  COLORS,
  colorMeta,
  cardToText,
  createNewGame,
  playCard,
  confirmPlay,
  canClaimFlagEarly,
  claimFlagEarly,
  getGameViewForSeat,
  evaluateFormation
};


