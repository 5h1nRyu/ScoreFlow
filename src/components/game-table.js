(function exposeGameTable(global) {
  "use strict";

  function createElement(tagName, className, text) {
    const element = document.createElement(tagName);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function createImage(className, folder, name) {
    const image = createElement("img", className);
    image.alt = folder === "icons" ? name : "";
    image.src = `assets/images/${folder}/${encodeURIComponent(name)}.png`;
    return image;
  }

  function createCard(game) {
    const top = Math.max(...game.players.map(player => player.score));
    const winners = game.players.filter(player => player.score === top);
    const card = createElement("article", "game-table__card");
    const header = createElement("header", "game-table__header");
    header.append(
        createElement("span", "game-table__title", game.info),
        createElement("span", "game-table__rank", winners.length > 1 ? "并列一位" : "一位")
    );
    const entries = createElement("div", "game-table__entries");
    card.dataset.winners = winners.length;
    for (const player of winners) {
      const entry = createElement("div", "game-table__entry");
      entry.style.setProperty("--team-color", player.teamColor);
      const points = createElement("strong", "game-table__points",
          (player.teamPoint > 0 ? "+" : "") + player.teamPoint.toFixed(1));
      points.append(createElement("small", "game-table__unit", "PT"));
      entry.append(
          createImage("game-table__logo", "icons", player.team),
          createElement("strong", "game-table__name", player.name),
          points,
          createImage("game-table__portrait", "players", player.name)
      );
      entries.append(entry);
    }
    card.append(header, entries);
    return card;
  }

  // 对平滑加速、匀速、平滑减速三段速度积分，首尾附加速度和加速度均为零。
  function fastProgress(t) {
    const rise = 0.25;
    const fall = 0.375;
    const area = 1 - (rise + fall) / 2;
    const ramp = x => x ** 3 * (1 - x / 2);
    if (t < rise) return rise * ramp(t / rise) / area;
    if (t < 1 - fall) return (t - rise / 2) / area;
    if (t < 1) return 1 - fall * ramp((1 - t) / fall) / area;
    return 1;
  }

  function createGameTable(root, teamTableSlot, games, config) {
    if (!(root instanceof HTMLElement) || !(teamTableSlot instanceof HTMLElement)) {
      throw new Error("game-table 需要有效的挂载元素");
    }
    if (!Array.isArray(games) || !games.length) throw new Error("game-table 缺少比赛数据");
    const { visibleCards, gapRatio, fastTimeRatio, fastDistanceRatio, stopTimeRatio } = config;
    if (!Number.isInteger(visibleCards) || visibleCards < 1) throw new Error("gameTable.visibleCards 必须为正整数");
    for (const key of ["gapRatio", "fastTimeRatio", "fastDistanceRatio", "stopTimeRatio"]) {
      const value = config[key];
      if (!Number.isFinite(value) || value >= 1 || (key === "gapRatio" ? value < 0 : value <= 0)) {
        throw new Error(`gameTable.${key} 必须小于 1 且为正数，间距可以为 0`);
      }
    }
    if (fastDistanceRatio <= fastTimeRatio) throw new Error("快速阶段的位移比例必须大于时长比例");

    const cards = games.map(createCard);
    const ready = Promise.all(cards.flatMap(card => Array.from(card.querySelectorAll("img"),
        image => ScoreResources.prepareImage(image))));
    const track = createElement("div", "game-table__track");
    root.replaceChildren(track);

    // 慢速贯穿每场，额外的快速位移只在换场时叠加。预留末场刹停距离。
    const slowSpeed = (1 - fastDistanceRatio) / (1 - fastTimeRatio);
    const stopDistance = slowSpeed * stopTimeRatio / 2;
    const pitch = 100 / (visibleCards + stopDistance);
    const historySize = visibleCards + Number(stopDistance > gapRatio);
    track.style.gridAutoRows = `${pitch * (1 - gapRatio)}%`;
    track.style.rowGap = `${pitch * gapRatio}%`;
    let current = -1;

    function distance(time) {
      if (time <= 1) {
        return slowSpeed * time + (1 - slowSpeed) * fastProgress(time / fastTimeRatio);
      }
      const t = Math.min(1, (time - 1) / stopTimeRatio);
      return 1 + stopDistance * (2 * t - 2 * t ** 3 + t ** 4);
    }

    function clearCards() {
      current = -1;
      track.replaceChildren();
      track.style.transform = "none";
      root.style.opacity = "0";
    }

    function reset() {
      clearCards();
      root.hidden = true;
      teamTableSlot.hidden = true;
    }

    function render(state) {
      const overview = state.phase === "overview" || state.phase === "restart-hold";
      const index = state.tableCompletedGame;
      root.hidden = overview || index < 0;
      teamTableSlot.hidden = !overview;
      if (root.hidden) {
        if (current !== -1) clearCards();
        return;
      }

      if (current !== index) {
        // 只挂载可见区及下方即将离开的卡片，同一选手连续获胜也有独立的图片节点。
        track.replaceChildren(...cards.slice(Math.max(0, index - historySize), index + 1).reverse());
        current = index;
      }
      const time = (state.cycleElapsed - state.introDuration) / state.gameDuration - index;
      const offset = (distance(time) - 1 + gapRatio) * pitch;
      track.style.transform = `translate3d(0, ${offset}%, 0)`;
      const fade = state.tableLayoutProgress;
      root.style.opacity = String(1 - fade * fade * (3 - 2 * fade));
    }

    return Object.freeze({
      ready, render, reset,
      destroy() {
        reset();
        cards.length = 0;
        root.replaceChildren();
      }
    });
  }

  global.GameTable = Object.freeze({ createGameTable });
}(globalThis));
