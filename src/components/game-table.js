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
    header.append(createElement("span", "game-table__title", game.info));
    if (winners.length > 1) header.append(createElement("span", "game-table__rank", "并列"));
    const entries = createElement("div", "game-table__entries");
    card.dataset.winners = winners.length;
    for (const player of winners) {
      const entry = createElement("div", "game-table__entry");
      entry.style.setProperty("--team-color", player.teamColor);
      const points = createElement("strong", "game-table__points", player.score.toLocaleString("zh-CN"));
      points.append(createElement("small", "game-table__unit", "点"));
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

  // 以小尺寸扫描透明留白，同队只测一次，原图仍用于高清导出。
  function fitCalendarLogos(images) {
    const canvas = document.createElement("canvas");
    const size = 160;
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const boxes = new Map();
    for (const image of images) {
      if (!image.naturalWidth) continue;
      if (!boxes.has(image.src)) {
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(image, 0, 0, size, size);
        const pixels = ctx.getImageData(0, 0, size, size).data;
        let left = size, top = size, right = 0, bottom = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (pixels[(y * size + x) * 4 + 3] < 12) continue;
            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x + 1);
            bottom = Math.max(bottom, y + 1);
          }
        }
        const inset = [top, size - right, size - bottom, left]
            .map(value => Math.max(0, value - 2) * 100 / size + "%");
        boxes.set(image.src, right ? `inset(${inset.join(" ")})` : "none");
      }
      image.style.setProperty("object-view-box", boxes.get(image.src));
    }
  }

  function createCalendar(month, games, teams) {
    const teamInfo = new Map(teams.map(team => [team.name, team]));
    const [year, number] = month.split("-").map(Number);
    const first = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
    const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
    const days = new Map();
    games.forEach((game, index) => {
      const match = game.info.match(/(\d+)月\s*(\d+)日/) || game.labelx?.match(/(\d+)\/(\d+)/);
      if (!match || Number(match[1]) !== number || +match[2] < 1 || +match[2] > count) return;
      const day = Number(match[2]);
      if (!days.has(day)) days.set(day, { totals: new Map() });
      const record = days.get(day);
      record.last = index;
      for (const { team, teamPoint } of game.players) {
        // 以十分之一 PT 累计，避免浮点误差破坏并列判定。
        record.totals.set(team, (record.totals.get(team) || 0) + Math.round(teamPoint * 10));
      }
    });

    const panel = createElement("section", "calendar");
    const header = createElement("header", "panel-header");
    header.append(createElement("h2", "", "赛事日历"), createElement("time", "calendar__month", month));
    const grid = createElement("div", "calendar__grid");
    panel.append(header, grid);
    for (const name of "一二三四五") grid.append(createElement("span", "calendar__weekday", name));
    // 月初落在周末时从下周一开始，避免空出一整行。
    const start = first >= 5 ? 8 - first : 1 - first;
    const weeks = Math.ceil((count - start + 1) / 7);
    grid.style.gridTemplateRows = `24px repeat(${weeks}, minmax(0, 1fr))`;
    const stamps = [];
    const images = [];
    for (let i = 0; i < weeks * 7; i++) {
      if (i % 7 >= 5) continue;
      const day = start + i;
      const cell = createElement("div", "calendar__day");
      grid.append(cell);
      if (day < 1 || day > count) continue;
      cell.append(createElement("span", "calendar__date", day));
      const record = days.get(day);
      if (!record) continue;
      cell.classList.add("calendar__day--match");
      const stamp = createElement("div", "calendar__stamp");
      const best = Math.max(...record.totals.values());
      for (const [team, points] of record.totals) {
        if (points !== best) continue;
        const logo = createImage("calendar__logo", "icons", team);
        images.push(logo);
        const { color, shortName } = teamInfo.get(team);
        const badge = createElement("div", "calendar__team");
        badge.style.setProperty("--team-color", color);
        badge.append(createElement("strong", "calendar__name", shortName), logo);
        stamp.append(badge);
      }
      const columns = Math.ceil(Math.sqrt(stamp.childElementCount));
      if (columns > 1) stamp.classList.add("calendar__stamp--tie");
      stamp.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      cell.append(stamp);
      stamps.push({ stamp, after: record.last + 1 });
    }

    function render(state, opacity) {
      panel.hidden = state.phase === "overview" || state.phase === "restart-hold";
      panel.style.opacity = String(state.entranceProgress * opacity);
      for (const { stamp, after } of stamps) {
        const elapsed = state.cycleElapsed - state.introDuration - after * state.gameDuration;
        stamp.hidden = elapsed < 0;
        // 使用绝对播放时间，让跳帧、倒放和视频导出得到相同的落印效果。
        const t = Math.max(0, Math.min(1, elapsed / 420));
        const drop = Math.max(0, 1 - t / 0.58);
        const scale = 1 + 1.05 * drop ** 2 - 0.12 * Math.sin(Math.PI * t) ** 4;
        stamp.style.opacity = String(Math.min(1, t * 3));
        stamp.style.transform = `scale(${scale}) rotate(${-15 * drop}deg)`;
        stamp.style.zIndex = t > 0 && t < 1 ? "2" : "1";
      }
    }
    return { panel, images, render };
  }

  function createGameTable(root, teamTableSlot, games, config, month, teams) {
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
    const calendar = createCalendar(month, games, teams);
    root.after(calendar.panel);
    const images = cards.flatMap(card => Array.from(card.querySelectorAll("img")));
    const ready = Promise.all(images.concat(calendar.images).map(image => ScoreResources.prepareImage(image)))
        .then(() => fitCalendarLogos(calendar.images));
    const track = createElement("div", "game-table__track");
    root.replaceChildren(track);

    // 慢速贯穿每场，额外的快速位移只在换场时叠加。预留末场刹停距离。
    const slowSpeed = (1 - fastDistanceRatio) / (1 - fastTimeRatio);
    const stopDistance = slowSpeed * stopTimeRatio / 2;
    const pitch = 100 / (visibleCards + stopDistance);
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
      calendar.panel.hidden = true;
      teamTableSlot.hidden = true;
    }

    function render(state) {
      const overview = state.phase === "overview" || state.phase === "restart-hold";
      const index = state.tableCompletedGame;
      root.hidden = overview || index < 0;
      teamTableSlot.hidden = !overview;
      const fade = state.tableLayoutProgress;
      const opacity = 1 - fade * fade * (3 - 2 * fade);
      calendar.render(state, opacity);
      if (root.hidden) {
        if (current !== -1) clearCards();
        return;
      }

      if (current !== index) {
        // 仅保留最近的场次，同一选手连续获胜也有独立的图片节点。
        track.replaceChildren(...cards.slice(Math.max(0, index + 1 - visibleCards), index + 1).reverse());
        current = index;
      }
      const time = (state.cycleElapsed - state.introDuration) / state.gameDuration - index;
      const offset = (distance(time) - 1 + gapRatio) * pitch;
      track.style.transform = `translate3d(0, ${offset}%, 0)`;
      root.style.opacity = String(opacity);
    }

    return Object.freeze({
      ready, render, reset,
      destroy() {
        reset();
        calendar.panel.remove();
        cards.length = 0;
        root.replaceChildren();
      }
    });
  }

  global.GameTable = Object.freeze({ createGameTable });
}(globalThis));
